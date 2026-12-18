const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createMcpApp } = require('../mcp-server.cjs');

test('hosted connector trusts only the nearest proxy; localhost stays untrusted', () => {
  const options = { store: { data: { properties: [] } }, providers: {} };
  const local = createMcpApp(options);
  assert.equal(local.app.get('trust proxy'), false);
  const hosted = createMcpApp({ ...options, hosting: { origin: 'https://example.onrender.com', password: 'test-only' } });
  assert.equal(hosted.app.get('trust proxy'), 1);
  const trust = hosted.app.get('trust proxy fn');
  assert.equal(trust('127.0.0.1', 0), true);
  assert.equal(trust('198.51.100.2', 1), false);
});

test('forwarded token requests retain rate limits and emit only safe OAuth error codes', async t => {
  const events = [], warnings = [];
  const connector = createMcpApp({ store: { data: {}, save() {}, async flush() {} }, providers: {},
    hosting: { origin: 'https://example.onrender.com', password: 'test-only' }, diagnosticLog: record => events.push(record) });
  const server = connector.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => server.close());
  const client = await connector.auth.clientsStore.registerClient({ redirect_uris: ['https://chatgpt.com/callback'] });
  const originalError = console.error;
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': '203.0.113.7, 198.51.100.9', 'X-Forwarded-Proto': 'https' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: 'DO_NOT_LOG_THIS' })
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'invalid_grant');
    assert.ok(response.headers.has('ratelimit-policy') || response.headers.has('ratelimit-limit') || response.headers.has('ratelimit'));
    assert.ok(!warnings.some(text => text.includes('ERR_ERL_UNEXPECTED_X_FORWARDED_FOR')));
    assert.ok(events.some(e => e.stage === 'oauth_error' && e.code === 'invalid_grant'));
    assert.ok(!JSON.stringify(events).includes('DO_NOT_LOG_THIS'));
    assert.ok(!JSON.stringify(events).includes('203.0.113'));
  } finally { console.error = originalError; }
});
