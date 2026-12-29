const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCalendarDirectory } = require('../calendar-directory.cjs');
test('supplemental calendar directory reads only active requested identity and caches without pricing changes', async () => {
  let calls = 0;
  const route = createCalendarDirectory({ async guestyGet() { calls++; return { results: [
    { _id: 'new-property-id', nickname: 'NMB - 120-14', active: true, address: { city: 'North Myrtle Beach', street: 'PRIVATE' }, prices: 'PRIVATE' },
    { _id: 'excluded', nickname: 'Other', active: true },
    { _id: 'inactive', nickname: '120-14', active: false }
  ] }; } });
  async function call() {
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); } };
    await route({ method: 'GET' }, res, new URL('https://example.com/api/calendar-properties')); return res;
  }
  const result = await call(); assert.equal(result.status, 200);
  assert.deepEqual(result.body.properties, [{ listingId: 'new-property-id', nickname: 'NMB - 120-14', city: 'North Myrtle Beach' }]);
  assert.equal(JSON.stringify(result.body).includes('PRIVATE'), false);
  await call(); assert.equal(calls, 1);
});
