const names = ['120-14'];
const normalize = value => String(value || '').replace(/^(?:GCSSB|GC|SSB|NMB|MB|MI)\s*-\s*/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();

function createCalendarDirectory(providers) {
  let cached, expires = 0, pending;
  async function read() {
    const matches = new Map();
    for (let skip = 0; skip < 10000; skip += 100) {
      const query = new URLSearchParams({ active: 'true', limit: '100', skip: String(skip), fields: '_id nickname active pms.active address.city' });
      const result = await providers.guestyGet('/listings?' + query);
      const rows = Array.isArray(result) ? result : result.results;
      if (!Array.isArray(rows)) throw Error('Guesty listing directory is unavailable.');
      for (const row of rows) {
        if (row.active !== true || row.pms?.active === false) continue;
        const wanted = names.find(name => normalize(name) === normalize(row.nickname));
        if (!wanted) continue;
        if (!row._id || matches.has(wanted)) throw Error('Calendar property identity is missing or ambiguous.');
        matches.set(wanted, { listingId: String(row._id), nickname: row.nickname, city: row.address?.city || '' });
      }
      if (rows.length < 100) break;
    }
    if (matches.size !== names.length) throw Error('The requested calendar property was not found in active Guesty listings.');
    cached = [...matches.values()]; expires = Date.now() + 300000;
    return cached;
  }
  return async (req, res, url) => {
    if (url.pathname !== '/api/calendar-properties') return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'GET') { res.writeHead(405); res.end(JSON.stringify({ ok: false })); return true; }
    try {
      if (!cached || expires < Date.now()) {
        if (!pending) pending = read().finally(() => { pending = null; });
        await pending;
      }
      res.writeHead(200); res.end(JSON.stringify({ ok: true, properties: cached }));
    } catch {
      res.writeHead(502); res.end(JSON.stringify({ ok: false, message: 'Guesty calendar property directory could not be verified.' }));
    }
    return true;
  };
}
module.exports = { createCalendarDirectory };
