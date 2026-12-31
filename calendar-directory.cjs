const names = ['120B-14', '400ANEW'];
const normalize = value => String(value || '').replace(/^(?:GCSSB|GC|SSB|NMB|MB|MI)\s*-\s*/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();

function createCalendarDirectory(providers, store) {
  let cached, expires = 0, pending, loaded = false, verifiedAt, stale = false, lastError;
  function restoreSaved() {
    if (loaded) return;
    loaded = true;
    const saved = store?.data.calendarPropertyDirectory;
    if (!saved || !Number.isFinite(Date.parse(saved.verifiedAt)) || !Array.isArray(saved.properties)) return;
    const rows = saved.properties;
    if (!rows.length || rows.some(row => !row || typeof row.listingId !== 'string' || !row.listingId || typeof row.nickname !== 'string' || !names.some(name => normalize(name) === normalize(row.nickname))) || new Set(rows.map(row => row.listingId)).size !== rows.length) return;
    cached = rows.map(row => ({ listingId: row.listingId, nickname: row.nickname, city: typeof row.city === 'string' ? row.city : '' }));
    verifiedAt = saved.verifiedAt;
    stale = true;
  }
  async function read() {
    const matches = new Map();
    const candidates = [];
    for (let skip = 0; skip < 10000; skip += 100) {
      const query = new URLSearchParams({ active: 'true', limit: '100', skip: String(skip), fields: '_id nickname active pms.active address.city' });
      const result = await providers.guestyGet('/listings?' + query);
      const rows = Array.isArray(result) ? result : result.results;
      if (!Array.isArray(rows)) throw Error('Guesty listing directory is unavailable.');
      for (const row of rows) {
        if (/120/.test(String(row.nickname || ''))) candidates.push({ listingId: String(row._id || ''), nickname: String(row.nickname || ''), active: row.active === true });
        if (row.active !== true || row.pms?.active === false) continue;
        const wanted = names.find(name => normalize(name) === normalize(row.nickname));
        if (!wanted) continue;
        if (!row._id || matches.has(wanted)) throw Object.assign(Error('Calendar property identity is missing or ambiguous.'), { directoryReason: 'ambiguous_identity' });
        matches.set(wanted, { listingId: String(row._id), nickname: row.nickname, city: row.address?.city || '' });
      }
      if (rows.length < 100) break;
    }
    if (!matches.size) {
      const error = Error('The requested calendar property was not found in active Guesty listings.');
      error.directoryReason = 'listing_name_not_found'; error.candidates = candidates;
      throw error;
    }
    cached = [...matches.values()]; verifiedAt = new Date().toISOString(); stale = false;
    if (store) {
      store.data.calendarPropertyDirectory = { verifiedAt, properties: cached };
      store.save();
      await store.flush();
    }
    expires = Date.now() + 300000;
    return cached;
  }
  return async (req, res, url) => {
    if (url.pathname !== '/api/calendar-properties') return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'GET') { res.writeHead(405); res.end(JSON.stringify({ ok: false })); return true; }
    restoreSaved();
    try {
      if (!cached || expires < Date.now()) {
        if (!pending && expires >= Date.now() && lastError) throw lastError;
        if (!pending) pending = read().then(() => { lastError = null; }).catch(error => {
          lastError = error; expires = Date.now() + 60000;
          if (!cached || error.directoryReason) throw error;
          stale = true;
        }).finally(() => { pending = null; });
        await pending;
      }
      if (lastError?.directoryReason) throw lastError;
      const missingProperties = names.filter(name => !cached.some(row => normalize(row.nickname) === normalize(name)));
      res.writeHead(200); res.end(JSON.stringify({ ok: true, properties: cached, verifiedAt, stale,
        ...(stale ? { warning: 'Guesty directory is temporarily unavailable. Showing the last verified property list.' } : {}),
        ...(missingProperties.length ? { missingProperties } : {}) }));
    } catch (error) {
      res.writeHead(502); res.end(JSON.stringify({ ok: false, message: 'Guesty calendar property directory could not be verified.',
        reason: error.directoryReason || 'upstream_request_failed', ...(error.status ? { upstreamStatus: error.status } : {}),
        ...(error.candidates ? { candidates: error.candidates } : {}) }));
    }
    return true;
  };
}
module.exports = { createCalendarDirectory };
