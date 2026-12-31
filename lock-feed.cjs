const { snapshot, authorized } = require('./agent-api.cjs');
const { calendarLockReadings, lockInventoryIdentity } = require('./calendar-lock-links.cjs');

const crypto = require('node:crypto');

// Bind recovery to the uploader and inventory scope. Never store the keys or
// plaintext readings in the pricing backup or expose this field via /api/backup.
function recoveryKey(uploadKey, env) {
  return crypto.createHmac('sha256', uploadKey).update(JSON.stringify([
    'lock-feed-v1', env.LOCK_EXPECTED_LISTING_IDS, env.LOCK_EXPECTED_COUNT
  ])).digest();
}
function seal(readings, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(readings)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}
function restore(encoded, key) {
  const bytes = Buffer.from(encoded, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
}

function createLockFeed({ store, providers, env = process.env }) {
  let latest = null;
  let loaded = false;
  let saving = false;
  const lockProperties = new Map();
  return async (req, res, url) => {
    if (url.pathname !== '/api/lock-feed') return false;
    const origin = req.headers.origin;
    const allowed = (env.CALENDAR_ORIGIN || 'https://oceanvacationsmb.github.io').split(',').map(x => x.trim());
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(data));
      return true;
    };
    if (origin && !allowed.includes(origin) && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return send(403, { error: 'Origin not allowed.' });
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      return send(204, undefined);
    }
    if (!['GET', 'POST'].includes(req.method)) return send(405, { error: 'Method not allowed.' });
    const uploadKey = env.EXTENSION_KEY || env.LOCK_COLLECTOR_KEY;
    const viewKey = env.CALENDAR_KEY || env.LOCK_VIEW_KEY;
    if (!authorized(req, req.method === 'POST' ? uploadKey : viewKey)) return send(401, { error: 'Lock access key not accepted.' });
    // Remote storage loads after createLockFeed, before the first request.
    const key = uploadKey && recoveryKey(uploadKey, env);
    if (!loaded && key) {
      loaded = true;
      if (store.data.sealedLockFeed) {
        try { latest = restore(store.data.sealedLockFeed, key); }
        catch { console.warn('Lock cache unavailable. Waiting for a complete collection.'); }
      }
    }
    if (req.method === 'GET') return send(200, {
      ok: true, capturedAt: latest?.capturedAt || null, locks: calendarLockReadings(latest?.locks || []),
      source: 'guesty-browser-collector', stale: !latest || Date.now() - Date.parse(latest.capturedAt) > 3600000,
      warning: latest ? null : 'Waiting for a complete collection.'
    });
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 100000) return send(413, { error: 'Payload too large.' });
      }
      const input = JSON.parse(raw);
      if (input.complete !== true || !Array.isArray(input.locks) || input.locks.length > 200) return send(400, { error: 'A complete lock collection is required.' });
      if (Date.now() - Date.parse(input.capturedAt) > 300000) return send(400, { error: 'Collection is too old.' });
      const catalog = new Map(store.data.properties.map(property => [property.id, property]));
      const ids = new Set();
      for (const lock of input.locks) {
        if (typeof lock.listingId !== 'string' || ids.has(lock.listingId)) return send(400, { error: 'Use unique known Guesty listing IDs.' });
        ids.add(lock.listingId);
        if (catalog.has(lock.listingId)) continue;
        if (!lockProperties.has(lock.listingId)) {
          if (!/^[a-f0-9]{24}$/i.test(lock.listingId) || !providers?.guestyGet) return send(400, { error: 'Use unique known Guesty listing IDs.' });
          // Verify lock-only properties through Guesty, without importing them into pricing.
          const listing = await providers.guestyGet('/listings/' + lock.listingId + '?fields=_id%20nickname%20title');
          if (String(listing?._id || listing?.id) !== lock.listingId) return send(400, { error: 'Use unique known Guesty listing IDs.' });
          lockProperties.set(lock.listingId, { id: lock.listingId, name: String(listing.nickname || listing.title || lock.listingId).slice(0, 200) });
        }
        catalog.set(lock.listingId, lockProperties.get(lock.listingId));
      }
      const next = snapshot(input, [...catalog.values()]);
      if (saving) return send(503, { error: 'Another collection is being saved.' });
      if (latest && Date.parse(next.capturedAt) <= Date.parse(latest.capturedAt)) return send(409, { error: 'Older readings were rejected.' });
      const expected = String(env.LOCK_EXPECTED_LISTING_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
      if (expected.length === 1 && expected[0] === 'all') {
        const minimum = Number(env.LOCK_EXPECTED_COUNT || 26);
        const identities = new Set(next.locks.map(lock => lockInventoryIdentity(lock.listingId)));
        const missing = (latest?.locks || []).filter(old => !identities.has(lockInventoryIdentity(old.listingId)));
        if (!Number.isInteger(minimum) || minimum < 1 || next.locks.length < minimum || missing.length) return send(400, {
          error: 'Incomplete lock collection. Previous readings were kept.',
          receivedCount: next.locks.length,
          minimumCount: Number.isInteger(minimum) && minimum > 0 ? minimum : null,
          missingProperties: missing.map(lock => String(lock.propertyName || lock.listingId).slice(0, 200)).slice(0, 20)
        });
      } else if (!expected.length || expected.some(id => !next.locks.some(lock => lock.listingId === id)) || next.locks.some(lock => !expected.includes(lock.listingId))) return send(400, { error: 'Collection does not match the configured test properties.' });
      const batch = { ...next, source: 'guesty-browser-collector' };
      if (store.save && store.flush) {
        const previous = store.data.sealedLockFeed;
        saving = true;
        try {
          store.data.sealedLockFeed = seal(batch, key);
          store.save();
          await store.flush();
        } catch {
          store.data.sealedLockFeed = previous;
          try { store.save(); await store.flush(); } catch { /* Keep the previous in-memory batch. */ }
          return send(503, { error: 'Could not save lock readings.' });
        } finally { saving = false; }
      }
      latest = batch;
      return send(200, { ok: true, count: latest.locks.length, capturedAt: latest.capturedAt });
    } catch (error) {
      return send(error.status || 400, { error: error.status ? error.message : 'Invalid lock collection.' });
    }
  };
}
module.exports = { createLockFeed };
