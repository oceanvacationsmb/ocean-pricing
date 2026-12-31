const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../lock-browser-extension/background.js'), 'utf8');

function fixture() {
  const state = { enabled: true, allLocks: true, collectorKey: 'PRIVATE_UPLOAD_KEY', status: 'Previous upload', lastSuccess: '2026-12-30T12:00:00Z' };
  let listener; const uploads = [], schedules = [];
  const chrome = {
    storage: { local: { setAccessLevel() {}, async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, state[key]])); }, async set(values) { Object.assign(state, values); } } },
    alarms: { create(name, options) { schedules.push({ name, ...options }); }, onAlarm: { addListener() {} } },
    runtime: { id: 'reader', onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener(fn) { listener = fn; } }, getURL: name => 'chrome-extension://reader/' + name, getManifest: () => ({ version: '0.4.0' }) },
    action: { async setBadgeText() {} }, tabs: { async query() { return [{ id: 1 }]; }, async reload() {} }
  };
  vm.runInNewContext(source, { chrome, URL, Date, Set, Object, Array, Number, Error, AbortSignal,
    fetch: async (url, options) => { uploads.push(JSON.parse(options.body)); return { ok: true }; } });
  return { state, uploads, schedules, send: (message, sender) => new Promise(resolve => listener(message, sender, resolve)) };
}
const calendar = { id: 'reader', url: 'https://oceanvacationsmb.github.io/-shared_calendar-/calendar_all/' };
const guesty = { id: 'reader', tab: { id: 1 }, url: 'https://app.guesty.com/integrations/guesty-locks-manager/locks/linked' };

test('worker initialization replaces the old alarm with a two-hour schedule', () => {
  const f = fixture();
  assert.equal(f.schedules.length, 1);
  assert.equal(f.schedules[0].name, 'refresh-locks');
  assert.equal(f.schedules[0].periodInMinutes, 120);
  assert.equal(f.uploads.length, 0);
});

test('calendar can read safe collector diagnostics but never stored credentials', async () => {
  const f = fixture();
  const status = await f.send({ type: 'collectorStatus' }, calendar);
  assert.equal(status.ok, true); assert.equal(status.version, '0.4.0');
  assert.equal(JSON.stringify(status).includes('PRIVATE_UPLOAD_KEY'), false);
  assert.equal((await f.send({ type: 'collectorStatus' }, { ...calendar, url: 'https://other.example/' })).ok, false);
});

test('collection failures preserve last-success time and report allowlisted messages', async () => {
  const f = fixture(), previous = f.state.lastSuccess;
  await f.send({ type: 'collectionError', code: 'partial_collection', details: 'PRIVATE' }, guesty);
  assert.equal(f.state.collectionFailed, true); assert.match(f.state.status, /partial lock list/);
  assert.equal(f.state.status.includes('PRIVATE'), false); assert.equal(f.state.lastSuccess, previous);
  assert.equal(f.uploads.length, 0);
  await f.send({ type: 'collectionError', code: 'unlinked_lock' }, { ...guesty, url: 'https://other.example/' });
  assert.match(f.state.status, /partial lock list/);
});

test('valid multi-listing observations upload and clear the old error state', async () => {
  const f = fixture();
  await f.send({ type: 'collectionError', code: 'ambiguous_listing' }, guesty);
  const result = await f.send({ type: 'readings', capturedAt: new Date().toISOString(), locks: [
    { listingId: 'old', batteryPercent: 90, online: true }, { listingId: 'new', batteryPercent: 90, online: true }
  ] }, guesty);
  assert.equal(result.ok, true); assert.equal(f.state.collectionFailed, false);
  assert.equal(f.uploads[0].locks.length, 2); assert.equal(JSON.stringify(f.uploads).includes('PRIVATE_UPLOAD_KEY'), false);
});
