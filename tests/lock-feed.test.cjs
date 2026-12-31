const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLockFeed } = require('../lock-feed.cjs');

test('400ANEW mapping preserves observation time and does not change completeness checks', async () => {
  const id = '68db1aa7aae7e80013b094d9';
  const feed = createLockFeed({ store: { data: { properties: [{ id, name: 'NMB - 400A' }] } },
    env: { EXTENSION_KEY: 'upload', CALENDAR_KEY: 'staff', LOCK_EXPECTED_LISTING_IDS: 'all', LOCK_EXPECTED_COUNT: '1' } });
  async function call(method, input) {
    const req = { method, headers: { authorization: 'Bearer ' + (method === 'GET' ? 'staff' : 'upload') }, async *[Symbol.asyncIterator]() { yield JSON.stringify(input); } };
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); } };
    await feed(req, res, new URL('https://example.com/api/lock-feed')); return res;
  }
  for (const age of [2000, 1000]) {
    const capturedAt = new Date(Date.now() - age).toISOString();
    const saved = await call('POST', { complete: true, capturedAt, locks: [{ listingId: id, batteryPercent: 42, online: true }] });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.count, 1);
    const result = await call('GET');
    assert.equal(result.body.capturedAt, capturedAt);
    assert.equal(result.body.locks.length, 2);
    assert.equal(result.body.locks[1].sourceListingId, id);
  }
});
test('confirmed 400A replacement satisfies inventory without accepting unrelated missing locks', async () => {
  const old = '68db1aa7aae7e80013b094d9', replacement = '6b35b69ca2429800e45cfc6a';
  const properties = [{ id: old, name: '400A' }, { id: replacement, name: '400ANEW' }, { id: 'other', name: 'Other property' }];
  const feed = createLockFeed({ store: { data: { properties } }, env: { EXTENSION_KEY: 'upload', CALENDAR_KEY: 'view', LOCK_EXPECTED_LISTING_IDS: 'all', LOCK_EXPECTED_COUNT: '2' } });
  async function call(ids, age) {
    const input = { complete: true, capturedAt: new Date(Date.now() - age).toISOString(), locks: ids.map(listingId => ({ listingId, online: true, batteryPercent: 80 })) };
    const req = { method: 'POST', headers: { authorization: 'Bearer upload' }, async *[Symbol.asyncIterator]() { yield JSON.stringify(input); } };
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); } };
    await feed(req, res, new URL('https://example.com/api/lock-feed')); return res;
  }
  assert.equal((await call([old, 'other'], 4000)).status, 200);
  assert.equal((await call([replacement, 'other'], 3000)).status, 200);
  assert.equal((await call([old, replacement, 'other'], 2000)).status, 200);
  assert.equal((await call([replacement, 'other'], 1000)).status, 200);
  const incomplete = await call([replacement], 0);
  assert.equal(incomplete.status, 400);
  assert.deepEqual(incomplete.body.missingProperties, ['Other property']);
  assert.equal(incomplete.body.minimumCount, 2);
});

test('lock-only properties are verified with Guesty without changing pricing catalog', async () => {
  const id = '68db1a47ccc0790022ab80c6';
  const properties = [];
  let lookups = 0;
  const feed = createLockFeed({ store: { data: { properties } }, providers: { async guestyGet(path) { lookups++; assert.ok(path.startsWith('/listings/' + id + '?')); return { _id: id, nickname: 'GCSSB - 113B-13N', code: 'NEVER_COPY' }; } }, env: { EXTENSION_KEY: 'upload', CALENDAR_KEY: 'staff', LOCK_EXPECTED_LISTING_IDS: 'all', LOCK_EXPECTED_COUNT: '1' } });
  async function call(method, input) {
    const req = { method, headers: { authorization: 'Bearer ' + (method === 'GET' ? 'staff' : 'upload') }, async *[Symbol.asyncIterator]() { yield JSON.stringify(input); } };
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); } };
    await feed(req, res, new URL('https://example.com/api/lock-feed')); return res;
  }
  const locks = [{ listingId: id, batteryPercent: 94, online: true }];
  assert.equal((await call('POST', { complete: true, capturedAt: new Date(Date.now() - 2000).toISOString(), locks })).status, 200);
  assert.equal((await call('POST', { complete: true, capturedAt: new Date(Date.now() - 1000).toISOString(), locks })).status, 200);
  assert.equal(lookups, 1);
  assert.equal(properties.length, 0);
  const result = await call('GET');
  assert.equal(result.body.locks[0].propertyName, 'GCSSB - 113B-13N');
  assert.equal(JSON.stringify(result.body).includes('NEVER_COPY'), false);
  assert.equal((await call('POST', { complete: true, capturedAt: new Date().toISOString(), locks: [...locks, ...locks] })).status, 400);
});
test('clear key names take precedence while legacy names remain supported', async () => {
  const feed = createLockFeed({ store: { data: { properties: [] } }, env: { EXTENSION_KEY: 'new-upload', CALENDAR_KEY: 'new-view', LOCK_VIEW_KEY: 'old-view' } });
  async function call(key) {
    const req = { method: 'GET', headers: { authorization: 'Bearer ' + key } };
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end() {} };
    await feed(req, res, new URL('https://example.com/api/lock-feed')); return res.status;
  }
  assert.equal(await call('new-view'), 200);
  assert.equal(await call('old-view'), 401);
  assert.equal(await call('new-upload'), 401);
});
test('all-lock mode requires complete inventory and retains last good collection', async () => {
  const properties = Array.from({ length: 26 }, (_, i) => ({ id: String(i), name: 'Property ' + i }));
  const feed = createLockFeed({ store: { data: { properties } }, env: { LOCK_COLLECTOR_KEY: 'upload', LOCK_VIEW_KEY: 'staff', LOCK_EXPECTED_LISTING_IDS: 'all' } });
  async function call(method, input) {
    const req = { method, headers: { authorization: 'Bearer ' + (method === 'GET' ? 'staff' : 'upload') }, async *[Symbol.asyncIterator]() { yield JSON.stringify(input); } };
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); } };
    await feed(req, res, new URL('https://example.com/api/lock-feed')); return res;
  }
  const locks = properties.map(p => ({ listingId: p.id, batteryPercent: 94, online: true }));
  const capturedAt = new Date(Date.now() - 1000).toISOString();
  assert.equal((await call('POST', { complete: true, capturedAt, locks: locks.slice(0, 1) })).status, 400);
  assert.equal((await call('POST', { complete: true, capturedAt, locks })).status, 200);
  assert.equal((await call('POST', { complete: true, capturedAt: new Date().toISOString(), locks: locks.slice(0, 25) })).status, 400);
  assert.equal((await call('GET')).body.locks.length, 26);
});
test('private lock feed isolates credentials, validates complete scope, and never persists to GitHub', async () => {
  const feed = createLockFeed({ store: { data: { properties: [{ id: 'one', name: '113' }] }, save() { throw Error('Must not persist'); } }, env: { LOCK_COLLECTOR_KEY: 'upload', LOCK_VIEW_KEY: 'staff', LOCK_EXPECTED_LISTING_IDS: 'one' } });
  async function call(method, key, input, origin) {
    const req = { method, headers: { authorization: 'Bearer ' + key, ...(origin ? { origin } : {}) }, async *[Symbol.asyncIterator]() { yield JSON.stringify(input); } };
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(text) { this.body = text ? JSON.parse(text) : null; } };
    await feed(req, res, new URL('https://example.com/api/lock-feed'));
    return res;
  }
  const payload = { complete: true, capturedAt: new Date().toISOString(), locks: [{ listingId: 'one', batteryPercent: 94, online: true, code: 'NEVER_COPY' }] };
  assert.equal((await call('GET', 'upload')).status, 401);
  assert.equal((await call('POST', 'staff', payload)).status, 401);
  assert.equal((await call('GET', 'staff', null, 'https://evil.example')).status, 403);
  assert.equal((await call('POST', 'upload', { ...payload, complete: false })).status, 400);
  assert.equal((await call('POST', 'upload', payload)).status, 200);
  const result = await call('GET', 'staff');
  assert.equal(result.body.locks[0].batteryPercent, 94);
  assert.equal(result.body.locks[0].code, undefined);
  assert.equal(result.body.stale, false);
  assert.equal((await call('POST', 'upload', payload)).status, 409);
  assert.equal((await call('POST', 'upload', { ...payload, locks: [{ listingId: 'unknown', online: false }] })).status, 400);
  assert.equal((await call('GET', 'staff')).body.locks[0].online, true);
});

test('encrypted private backup restores a complete feed after restart and rejects rollback', async t => {
  const {Store} = require('../core.cjs');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'locks-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const store = new Store(dir);
  store.data.properties = [{id:'one',name:'One'}];
  let saved;
  store.remote = {save(data){saved = structuredClone(data)}, async flush(){}};
  const env = {EXTENSION_KEY:'test-upload', CALENDAR_KEY:'test-view', LOCK_EXPECTED_LISTING_IDS:'one'};
  let feed = createLockFeed({store,env});
  async function request(input) {
    const req = {method:input?'POST':'GET',headers:{authorization:'Bearer '+(input?env.EXTENSION_KEY:env.CALENDAR_KEY)},async *[Symbol.asyncIterator](){yield JSON.stringify(input)}};
    const res = {writeHead(s){this.status=s},end(body){this.body=JSON.parse(body)}};
    await feed(req,res,new URL('https://example.org/api/lock-feed'));
    return res;
  }
  const batch = {complete:true,capturedAt:new Date(Date.now()-5000).toISOString(),locks:[{listingId:'one',online:true,batteryPercent:72}]};
  assert.equal((await request(batch)).status,200);
  assert.ok(saved.sealedLockFeed);
  assert.doesNotMatch(JSON.stringify(saved),/batteryPercent|test-upload|test-view/);
  assert.equal(store.backup().sealedLockFeed,undefined);
  feed = createLockFeed({store,env});
  store.data = structuredClone(saved);
  assert.equal((await request()).body.capturedAt,batch.capturedAt);
  assert.equal((await request(batch)).status,409);
  store.remote.flush = async()=>{throw Error('unavailable')};
  assert.equal((await request({...batch,capturedAt:new Date().toISOString()})).status,503);
  assert.equal((await request()).body.locks[0].batteryPercent,72);
  store.data.sealedLockFeed='corrupt';
  feed = createLockFeed({store,env});
  assert.equal((await request()).body.locks.length,0);
});
