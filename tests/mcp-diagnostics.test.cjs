const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createMcpApp } = require('../mcp-server.cjs');
const { Providers } = require('../providers.cjs');

test('read-only connector distinguishes bearer denial, Guesty failures, and local listing reads without private data', async t => {
  const events = [];
  let tokenStatus = 429, apiStatus = 403;
  const providers = new Providers(async (url, options) => {
    providers.nextGuestyRequest = 0;
    const auth = url.endsWith('/oauth2/token');
    assert.equal(options.method, auth ? 'POST' : 'GET');
    const status = auth ? tokenStatus : apiStatus;
    return Response.json(auth ? {access_token:'private-key'} : {results:['private-guest']},
      {status, headers: status === 429 ? {'cf-mitigated':'challenge'} : {}});
  });
  providers.configure({guestyClientId:'private-id', guestyClientSecret:'private-secret'});
  const c = createMcpApp({store:{data:{properties:[{id:'private-property'}]}},providers,
    diagnosticLog: record => events.push(record)});
  const server = c.app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  const token = (await c.auth.issue({client_id:'test'},['guesty:read'])).access_token;
  async function call(name, bearer = token) {
    const args = name === 'read_messages' ? {conversationId:'private-conversation'} : {};
    const res = await fetch('http://127.0.0.1:'+server.address().port+'/mcp',{
      method:'POST', headers:{Authorization:'Bearer '+bearer,Accept:'application/json, text/event-stream','Content-Type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
    });
    const data = await res.json();
    return res.status === 200 ? data.result.isError ? 'failed' : 'passed' : res.status;
  }
  assert.equal(await call('list_properties','invalid'),401);
  assert.ok(events.some(e=>e.stage==='response' && e.status===401));
  assert.equal(await call('list_properties'),'passed');
  assert.ok(!events.some(e=>e.stage.startsWith('guesty_')));
  assert.equal(await call('read_inbox'),'failed');
  assert.ok(events.some(e=>e.stage==='guesty_token' && e.status===429 && e.challenge));
  // Simulate the end of the brief no-header cooldown.
  providers.pacing.pauses.clear();
  tokenStatus = 200;
  assert.equal(await call('read_messages'),'failed');
  assert.ok(events.some(e=>e.stage==='guesty_api' && e.status===403));
  apiStatus = 200;
  assert.equal(await call('read_inbox'),'passed');
  assert.equal(await call('read_messages'),'passed');
  assert.equal(new Set(events.map(e=>e.id)).size,6);
  assert.equal(events.filter(e=>e.stage==='completed').length,3);
  assert.ok(!JSON.stringify(events).includes('private-'));
  assert.ok(!JSON.stringify(events).includes(token));
});
