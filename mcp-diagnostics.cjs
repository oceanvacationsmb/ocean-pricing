const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const context = new AsyncLocalStorage();

// Use fixed labels and numeric status codes only. Never log headers, arguments,
// upstream bodies, error text, or URLs (they may contain conversation IDs).
function diagnostics(log = record => console.info(JSON.stringify(record))) {
  return (req, res, next) => {
    const route = ['/mcp', '/token', '/register'].includes(req.path) ? req.path :
      req.path.startsWith('/.well-known/') ? 'discovery' : null;
    if (!route) return next();
    const id = randomUUID();
    const report = fields => {
      try { log({ connector: 'guesty', id, route, ...fields }); } catch { /* logging must not affect delivery */ }
    };
    report({ stage: 'received' });
    if (route === '/token') {
      const json = res.json;
      const safeCodes = new Set(['invalid_request', 'invalid_client', 'invalid_grant', 'invalid_scope',
        'unsupported_grant_type', 'unauthorized_client', 'server_error', 'temporarily_unavailable']);
      res.json = function (body) {
        if (safeCodes.has(body?.error)) report({ stage: 'oauth_error', code: body.error });
        return json.call(this, body);
      };
    }
    res.once('finish', () => report({ stage: 'response', status: res.statusCode }));
    res.once('close', () => { if (!res.writableFinished) report({ stage: 'disconnected' }); });
    context.run(report, next);
  };
}

function guestyResponse(url, response) {
  const report = context.getStore();
  if (!report) return;
  const stage = url.includes('/oauth2/token') ? 'guesty_token' : 'guesty_api';
  const status = response?.status;
  report({ stage, status: Number.isInteger(status) ? status : null,
    challenge: response?.headers?.get?.('cf-mitigated') === 'challenge' });
}

function toolEvent(tool, stage, status) {
  context.getStore()?.({ tool, stage, status: Number.isInteger(status) ? status : undefined });
}
module.exports = { diagnostics, guestyResponse, toolEvent };
