const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Providers}=require('../providers.cjs');
const {GuestyPacing}=require('../guesty-pacing.cjs');
const url='https://open-api.guesty.com/v1/listings';

test('simultaneous reads share one call, then release results',async()=>{
  let calls=0;
  const provider=new Providers(async()=>{
    provider.nextGuestyRequest=0;
    return Response.json({count:++calls});
  });
  provider.token={value:'fake',expires:Date.now()+100000};
  const [a,b]=await Promise.all([provider.guestyGet('/listings'),provider.guestyGet('/listings')]);
  assert.equal(calls,1);
  a.count=9;
  assert.equal(b.count,1);
  assert.equal((await provider.guestyGet('/listings')).count,2);
});

test('queued calls stop after 429, recover at expiry and never replay writes',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,25)});
  let calls=0;
  const provider=new Providers(async()=>{
    calls++;
    return calls===1?new Response(null,{status:429,headers:{'Retry-After':'10'}}):Response.json({});
  });
  const results=await Promise.allSettled(['GET','GET','PUT'].map(method=>provider.guestyRequest(url,{method})));
  assert.equal(calls,1);
  for(const r of results)assert.equal(r.reason.retryAfterSeconds,10);
  t.mock.timers.tick(10000);
  assert.equal(calls,1);
  assert.ok((await provider.guestyRequest(url,{method:'GET'})).ok);
  assert.equal(calls,2);
});

test('HTTP dates, fallback and independent token scope',()=>{
  const pacing=new GuestyPacing();
  const date=new Date(Date.now()+90000).toUTCString();
  assert.throws(()=>pacing.check(url,new Response(null,{status:429,headers:{'Retry-After':date}})),{retryAt:new Date(date).toISOString()});
  const auth='https://open-api.guesty.com/oauth2/token';
  pacing.check(auth);
  assert.throws(()=>pacing.check(auth,new Response(null,{status:429})),{retryAfterSeconds:86400});
  assert.throws(()=>pacing.check(url),{status:429});
});
