// One provider instance serves the connected account. Separate token and
// resource limits so one service cannot unnecessarily pause another.
function scope(url) {
  const {origin, pathname} = new URL(url);
  return origin + (pathname === '/oauth2/token' ? '/oauth2/token' : '/api');
}

function delaySeconds(header, now) {
  const value = header?.trim() || '';
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    if (Number.isFinite(new Date(now + seconds * 1000).getTime())) return seconds;
  } else if (value.endsWith('GMT')) {
    const date = Date.parse(value);
    if (Number.isFinite(date)) return Math.max(0, (date-now)/1000);
  }
  return 5;
}

class GuestyPacing {
  pauses = new Map();
  reads = new Map();

  check(url, response) {
    const key = scope(url);
    const now = Date.now();
    if (response?.status === 429) {
      this.pauses.set(key, now + 1000 * delaySeconds(response.headers?.get?.('retry-after'), now));
    }
    const until = this.pauses.get(key);
    if (until === undefined) return;
    if (until <= now) {
      this.pauses.delete(key);
      if (!response) return;
    }
    const retryAfterSeconds = Math.max(0, Math.ceil((until-now)/1000));
    const kind = key.endsWith('/token') ? 'authentication' : 'API';
    throw Object.assign(new Error('Guesty rate limit reached (' + kind + '). Wait ' +
      retryAfterSeconds + ' seconds before trying again. No automatic retry was made.'), {
      status:429, retryAfterSeconds, retryAt:new Date(until).toISOString()
    });
  }

  async read(path, load) {
    let pending = this.reads.get(path);
    if (!pending) {
      pending = load();
      this.reads.set(path, pending);
    }
    try { return structuredClone(await pending); }
    finally { if (this.reads.get(path) === pending) this.reads.delete(path); }
  }
}
module.exports = {GuestyPacing};
