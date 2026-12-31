const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calendarLockReadings } = require('../calendar-lock-links.cjs');
const oldId = '68db1aa7aae7e80013b094d9';
const newId = '6b35b69ca2429800e45cfc6a';

test('400ANEW displays the same observed lock without changing the collected inventory', () => {
  const source = Object.freeze({ listingId: oldId, propertyName: 'NMB - 400A', batteryPercent: 42, batteryStatus: 'good', online: false });
  const input = Object.freeze([source]);
  const result = calendarLockReadings(input);
  assert.equal(input.length, 1);
  assert.equal(result[0], source);
  assert.deepEqual(result[1], { ...source, listingId: newId, propertyName: 'NMB - 400ANEW', propertyKey: 'nmb400anew', sourceListingId: oldId });
});

test('a direct 400ANEW observation always takes precedence', () => {
  const direct = { listingId: newId, batteryPercent: 77, online: true };
  const result = calendarLockReadings([{ listingId: oldId, batteryPercent: 42, online: false }, direct]);
  assert.equal(result.length, 2);
  assert.equal(result.find(row => row.listingId === newId), direct);
});

test('no name guessing, invented readings, or conversion of unknown values', () => {
  assert.deepEqual(calendarLockReadings([]), []);
  assert.equal(calendarLockReadings([{ listingId: 'unrelated', propertyName: '400A' }]).length, 1);
  const result = calendarLockReadings([{ listingId: oldId, batteryPercent: null, batteryStatus: 'unknown', online: null }]);
  assert.equal(result[1].batteryPercent, null);
  assert.equal(result[1].online, null);
});
