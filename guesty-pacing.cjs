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
  return null;
}

class GuestyPacing {
  pauses = new Map();
  reads = new Map();

  until(url) {
    const until=this.pauses.get(scope(url));
    return until>Date.now()?new Date(until).toISOString():null;
  }

  check(url, response) {
    const key = scope(url);
    const now = Date.now();
    if (response?.status === 429) {
      const header = name => response.headers?.get?.(name);
      const delays = [delaySeconds(header('retry-after'),now)];
      for (const name of ['ratelimit-reset','x-ratelimit-reset','x-ratelimit-reset-day']) {
        const raw = header(name);
        if (!raw) continue;
        const n = Number(raw);
        if (/^\d+$/.test(raw) && n>=1e9) {
          const reset = n>=1e12 ? n : n*1000;
          if (Number.isFinite(new Date(reset).getTime())) delays.push(Math.max(0,(reset-now)/1000));
        } else delays.push(delaySeconds(raw,now));
      }
      const valid = delays.filter(x=>x!=null);
      const seconds = valid.length ? Math.max(...valid) : key.endsWith('/token') ? 86400 : 5;
      this.pauses.set(key, now + 1000 * seconds);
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
