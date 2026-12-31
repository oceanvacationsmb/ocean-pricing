const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCalendarDirectory } = require('../calendar-directory.cjs');
test('supplemental calendar directory reads only active requested identity and caches without pricing changes', async () => {
  let calls = 0;
  const route = createCalendarDirectory({ async guestyGet() { calls++; return { results: [
    { _id: 'new-property-id', nickname: 'GCSSB - 120B-14', active: true, address: { city: 'Surfside Beach', street: 'PRIVATE' }, prices: 'PRIVATE' },
    { _id: 'excluded', nickname: 'Other', active: true },
    { _id: 'inactive', nickname: '120B-14', active: false }
  ] }; } });
  async function call() {
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); } };
    await route({ method: 'GET' }, res, new URL('https://example.com/api/calendar-properties')); return res;
  }
  const result = await call(); assert.equal(result.status, 200);
  assert.deepEqual(result.body.properties, [{ listingId: 'new-property-id', nickname: 'GCSSB - 120B-14', city: 'Surfside Beach' }]);
  assert.equal(JSON.stringify(result.body).includes('PRIVATE'), false);
  await call(); assert.equal(calls, 1);
});

async function readDirectory(rows) {
  const route = createCalendarDirectory({ async guestyGet() { return { results: rows }; } });
  const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); } };
  await route({ method: 'GET' }, res, new URL('https://example.com/api/calendar-properties'));
  return res;
}

test('400ANEW is a separate verified listing without requiring any reservation', async () => {
  const result = await readDirectory([
    { _id: 'old-id', nickname: 'NMB - 400A', active: true },
    { _id: 'new-id', nickname: 'NMB - 400ANEW ', active: true, address: { city: 'North Myrtle Beach' } },
    { _id: 'surfside-id', nickname: 'GCSSB - 120B-14', active: true }
  ]);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.properties.map(p => p.listingId).sort(), ['new-id', 'surfside-id']);
  assert.equal(result.body.properties.some(p => p.listingId === 'old-id'), false);
  assert.equal(result.body.missingProperties, undefined);
});

test('an unavailable supplemental listing does not hide another verified listing', async () => {
  const result = await readDirectory([
    { _id: 'surfside-id', nickname: 'GCSSB - 120B-14', active: true },
    { _id: 'disabled-id', nickname: 'NMB - 400ANEW', active: true, pms: { active: false } }
  ]);
  assert.equal(result.status, 200);
  assert.equal(result.body.properties.length, 1);
  assert.deepEqual(result.body.missingProperties, ['400ANEW']);
});

test('ambiguous identities and an entirely missing directory fail safely', async () => {
  const duplicate = await readDirectory([
    { _id: 'one', nickname: 'NMB - 400ANEW', active: true },
    { _id: 'two', nickname: 'NMB - 400ANEW', active: true }
  ]);
  assert.equal(duplicate.status, 502);
  assert.equal((await readDirectory([{ _id: 'old', nickname: 'NMB - 400A', active: true }])).status, 502);
});

test('a server restart retains verified listings during an upstream outage without retrying every request', async () => {
  const properties = [{ listingId: 'surfside-id', nickname: 'GCSSB - 120B-14', city: 'Surfside Beach' }];
  let lookups = 0;
  const store = { data: { calendarPropertyDirectory: { verifiedAt: '2026-12-30T12:00:00Z', properties } }, save() { throw Error('No write on failed upstream read'); }, async flush() {} };
  const route = createCalendarDirectory({ async guestyGet() { lookups++; throw Object.assign(Error('Unavailable'), { status: 429 }); } }, store);
  async function call() {
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); } };
    await route({ method: 'GET' }, res, new URL('https://example.com/api/calendar-properties')); return res;
  }
  const result = await call();
  assert.equal(result.status, 200);
  assert.equal(result.body.stale, true);
  assert.equal(result.body.verifiedAt, '2026-12-30T12:00:00Z');
  assert.deepEqual(result.body.properties, properties);
  await call(); assert.equal(lookups, 1);
});

test('successful reads save only verified directory fields in the existing backend store', async () => {
  let saves = 0, flushes = 0;
  const store = { data: { properties: ['UNCHANGED'] }, save() { saves++; }, async flush() { flushes++; } };
  const route = createCalendarDirectory({ async guestyGet() { return { results: [{ _id: 'new-id', nickname: 'NMB - 400ANEW', active: true, address: { city: 'North Myrtle Beach', street: 'PRIVATE' }, accessCode: 'SECRET' }] }; } }, store);
  const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); } };
  await route({ method: 'GET' }, res, new URL('https://example.com/api/calendar-properties'));
  assert.equal(res.status, 200); assert.equal(res.body.stale, false);
  assert.equal(saves, 1); assert.equal(flushes, 1);
  assert.deepEqual(store.data.properties, ['UNCHANGED']);
  assert.deepEqual(store.data.calendarPropertyDirectory.properties, [{ listingId: 'new-id', nickname: 'NMB - 400ANEW', city: 'North Myrtle Beach' }]);
  assert.equal(JSON.stringify(store.data).includes('SECRET'), false);
  assert.equal(JSON.stringify(store.data).includes('PRIVATE'), false);
});

test('without a saved directory an outage fails honestly and repeated requests do not hammer Guesty', async () => {
  let lookups = 0;
  const route = createCalendarDirectory({ async guestyGet() { lookups++; throw Object.assign(Error('Unavailable'), { status: 429 }); } });
  for (let i = 0; i < 2; i++) {
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); } };
    await route({ method: 'GET' }, res, new URL('https://example.com/api/calendar-properties'));
    assert.equal(res.status, 502); assert.equal(res.body.upstreamStatus, 429);
  }
  assert.equal(lookups, 1);
});
