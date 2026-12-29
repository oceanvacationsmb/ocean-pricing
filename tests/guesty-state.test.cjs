const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {once}=require('node:events');
const {Providers}=require('../providers.cjs');
const {GuestyState,DiskState,RemoteState}=require('../guesty-state.cjs');
const {GitHubStore}=require('../github-store.cjs');
const {createMcpApp}=require('../mcp-server.cjs');
const creds={guestyClientId:'test-private-client',guestyClientSecret:'test-private-secret'};
function disk(t){
 const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'guesty-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return new DiskState(dir);
}
function worker(storage,request){
 const p=new Providers(async(...args)=>{p.nextGuestyRequest=0;return request(...args)});
 p.configure(creds);
 p.setGuestyStorage(storage);
 return p;
}
function remoteFixture(){
 let revision,content;
 const request=async(url,options)=>{
  if(options.method==='PUT'){
   const body=JSON.parse(options.body);
   if(body.sha!==revision)return Response.json({},{status:409});
   revision=String(Number(revision||0)+1);
   content=body.content;
   return Response.json({});
  }
  return revision?Response.json({sha:revision,content}):Response.json({},{status:404});
 };
 return ()=>new RemoteState(new GitHubStore({request,repo:'org/data',token:'fake'}));
}
for(const mode of ['disk','remote'])test(mode+' workers share a single refresh and recover on restart',async t=>{
 const local=disk(t);
 const store=mode==='disk'?()=>new DiskState(local.directory):remoteFixture();
 let issued=0;
 const request=async()=>Response.json({access_token:'test-private-token-'+ ++issued,expires_in:86400});
 const workers=Array.from({length:4},()=>worker(store(),request));
 const tokens=await Promise.all(workers.map(p=>p.guestyToken()));
 assert.equal(issued,1);
 assert.equal(new Set(tokens).size,1);
 const fresh=worker(store(),request);
 assert.equal(await fresh.guestyToken(),tokens[0]);
 const record=await store().read(fresh.sharedState().name);
 assert.equal(record.value.includes('test-private'),false);
 assert.equal((await fresh.sharedState().load()).data.issued.length,1);
 const next=await Promise.all(workers.map(p=>p.guestyToken(tokens[0])));
 assert.equal(issued,2);
 assert.equal(new Set(next).size,1);
});
test('authentication backoff survives restarts, respects longer reset and expires exactly once',async t=>{
 const now=Date.UTC(2026,11,25);
 t.mock.timers.enable({apis:['Date'],now});
 const storage=disk(t);
 let calls=0;
 const request=async()=>++calls===1?new Response(null,{status:429,headers:{'retry-after':'40180','x-ratelimit-reset':String(now/1000+41000)}}):Response.json({access_token:'new'});
 await assert.rejects(worker(storage,request).guestyToken(),{status:429,retryAfterSeconds:41000});
 t.mock.timers.tick(40999000);
 await assert.rejects(worker(storage,request).guestyToken(),{status:429,retryAfterSeconds:1});
 assert.equal(calls,1);
 t.mock.timers.tick(1000);
 assert.equal(await worker(storage,request).guestyToken(),'new');
 assert.equal(calls,2);
});
test('API backoff is shared without discarding the valid token',async t=>{
 const storage=disk(t);
 let calls=0;
 const request=async()=>++calls===1?Response.json({access_token:'original'}):new Response(null,{status:429,headers:{'retry-after':'180'}});
 await assert.rejects(worker(storage,request).guestyGet('/listings'),{status:429});
 const other=worker(storage,request);
 assert.equal(await other.guestyToken(),'original');
 await assert.rejects(other.guestyGet('/reservations'),{status:429});
 assert.equal(calls,2);
});
test('rolling 24-hour budget, expiry and sanitized events',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,25)});
 const logs=[];
 const shared=new GuestyState(disk(t),creds.guestyClientId,creds.guestyClientSecret,x=>logs.push(x));
 let issued=0;
 const issue=async()=>({value:'test-private-'+ ++issued,expires:Date.now()+120000});
 for(let i=0;i<5;i++){await shared.token(issue);t.mock.timers.tick(120000);}
 await assert.rejects(shared.token(issue),{status:429});
 assert.equal(issued,5);
 assert.doesNotMatch(JSON.stringify(logs),/test-private/);
 assert.equal(JSON.parse(logs.at(-1)).issued24h,5);
 t.mock.timers.tick(86400000);
 await shared.token(issue);
 assert.equal(issued,6);
});
test('unreadable encrypted storage fails closed',async t=>{
 const storage=disk(t);
 let calls=0;
 const request=async()=>{calls++;return Response.json({access_token:'test'})};
 const p=worker(storage,request);
 await p.guestyToken();
 const other=worker(storage,request);
 other.configure({...creds,guestyClientSecret:'different'});
 await assert.rejects(other.guestyToken(),{status:503});
 assert.equal(calls,1);
});
test('read-only ChatGPT MCP calls and a direct reservation GET reuse one authorization',async t=>{
 const storage=disk(t);
 const seen=[];
 const provider=worker(storage,async(url,options)=>{
   seen.push([new URL(url).pathname,options.method,options.headers.Authorization]);
   return Response.json(url.endsWith('/oauth2/token')?{access_token:'mock-bearer'}:{results:[]});
 });
 const c=createMcpApp({store:{data:{properties:[{id:'sample'}]}},providers:provider,diagnosticLog(){}});
 const server=c.app.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>server.close());
 const key=(await c.auth.issue({client_id:'test'},['guesty:read'])).access_token;
 for(const [name,args] of [['read_inbox',{}],['read_messages',{conversationId:'example'}],['read_property',{listingId:'sample'}],['read_inbox',{}]]){
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/mcp',{
     method:'POST',headers:{Authorization:'Bearer '+key,Accept:'application/json, text/event-stream','Content-Type':'application/json'},
     body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
   });
   assert.equal(res.status,200);
   assert.ok(!(await res.json()).result.isError);
 }
 await provider.guestyGet('/reservations?limit=1');
 assert.equal(seen.length,6);
 assert.deepEqual(seen[0].slice(0,2),['/oauth2/token','POST']);
 for(const row of seen.slice(1))assert.deepEqual(row.slice(1),['GET','Bearer mock-bearer']);
});
test('repeated authorization rejection cannot spend the entire budget',async t=>{
 const storage=disk(t);
 let auth=0;
 const request=async url=>url.endsWith('/oauth2/token')?
   Response.json({access_token:'test-'+ ++auth}):new Response(null,{status:401});
 await assert.rejects(worker(storage,request).guestyGet('/listings'),{status:502});
 await assert.rejects(worker(storage,request).guestyGet('/listings'),{status:429});
 assert.equal(auth,2);
});
test('three reported authentication waits are honored without polling Guesty',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,23)});
 for(const seconds of [33367,58307,40180]){
   const storage=disk(t);
   let calls=0;
   const issue=async()=>{calls++;return new Response(null,{status:429,headers:{'Retry-After':String(seconds)}})};
   await assert.rejects(worker(storage,issue).guestyToken(),{retryAfterSeconds:seconds});
   t.mock.timers.tick(seconds*1000-1000);
   await assert.rejects(worker(storage,issue).guestyToken(),{retryAfterSeconds:1});
   assert.equal(calls,1);
 }
});
