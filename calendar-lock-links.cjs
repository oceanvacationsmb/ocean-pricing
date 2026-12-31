// User-confirmed replacement listing for the same physical 400A lock.
// This maps display readings only; reservation identities stay separate.
const links = [{
  sourceListingId: '68db1aa7aae7e80013b094d9',
  listingId: '6b35b69ca2429800e45cfc6a',
  propertyName: 'NMB - 400ANEW'
}];

function calendarLockReadings(locks) {
  const result = [...locks];
  for (const link of links) {
    if (locks.some(lock => lock.listingId === link.listingId)) continue;
    const source = locks.find(lock => lock.listingId === link.sourceListingId);
    if (!source) continue;
    result.push({ ...source, listingId: link.listingId, propertyName: link.propertyName,
      propertyKey: link.propertyName.toLowerCase().replace(/[^a-z0-9]/g, ''), sourceListingId: link.sourceListingId });
  }
  return result;
}

function lockInventoryIdentity(listingId) {
  return links.find(link => link.sourceListingId === listingId)?.listingId || listingId;
}

module.exports = { calendarLockReadings, lockInventoryIdentity };
