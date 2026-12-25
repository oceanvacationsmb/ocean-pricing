const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const delay = require('node:timers/promises').setTimeout;
const DAY = 86400000;
const AUTH = 'authentication';
const unavailable = () => Object.assign(new Error('Guesty authorization storage unavailable. No new token will be requested.'),{status:503});

// The existing private repository is checked by GitHubStore.load before listen.
// A separate file avoids conflicts with pricing data and never enters exports.
class RemoteState {
  constructor(remote){ this.remote = remote; }
  async read(name) {
    const f = await this.remote.call('/contents/'+name+'?ref='+encodeURIComponent(this.remote.branch),{allowMissing:true,headers:{'Cache-Control':'no-cache'}});
    if (!f) return {};
    if (!f.sha || !f.content) throw unavailable();
    return {version:f.sha, value:Buffer.from(f.content,'base64')};
  }
  async swap(name, version, value) {
    try {
      await this.remote.call('/contents/'+name,{method:'PUT',body:JSON.stringify({
        message:'Update encrypted connector state',branch:this.remote.branch,
        content:value.toString('base64'),...(version ? {sha:version} : {})
      })});
      return true;
    } catch(e) { if(e.conflict) return false; throw e; }
  }
}

// For a shared persistent filesystem, publish a fully written revision by
// exclusive hard link. A stalled writer cannot replace a later revision.
class DiskState {
  constructor(directory){ this.directory = directory; }
  async read(name) {
    const revisions = (await fs.readdir(this.directory)).filter(f=>f.startsWith(name+'.') && /^\d+$/.test(f.slice(name.length+1)));
    const version = Math.max(0,...revisions.map(f=>Number(f.slice(name.length+1))));
    if(!version) return {};
    return {version,value:await fs.readFile(path.join(this.directory,name+'.'+version))};
  }
  async swap(name, version=0, value) {
    const prefix=path.join(this.directory,name+'.');
    const temp=prefix+crypto.randomUUID();
    await fs.writeFile(temp,value,{flag:'wx',mode:0o600});
    try { await fs.link(temp,prefix+(version+1)); }
    catch(e){ if(e.code==='EEXIST')return false; throw e; }
    finally { await fs.unlink(temp); }
    // Keep revision names as fencing markers for a delayed writer. Only
    // the latest two revisions need their encrypted content.
    if(version>1)await fs.truncate(prefix+(version-1),0).catch(()=>{});
    return true;
  }
}

function limited(kind, until, now=Date.now()){
  const retryAfterSeconds=Math.max(0,Math.ceil((until-now)/1000));
  return Object.assign(new Error('Guesty rate limit reached ('+kind+'). Wait '+retryAfterSeconds+' seconds before trying again. No automatic retry was made.'),
    {status:429,retryAfterSeconds,retryAt:new Date(until).toISOString()});
}

class GuestyState {
  constructor(storage,id,secret,log=console.info){
    this.storage=storage;
    this.name='guesty-state-'+crypto.createHash('sha256').update(id).digest('hex').slice(0,32);
    this.key=crypto.hkdfSync('sha256',Buffer.from(secret),Buffer.from(id),'guesty-token-store-v1',32);
    this.log=log;
  }
  event(stage, fields) {
    try { this.log(JSON.stringify({connector:'guesty',stage,...fields})); } catch {}
  }
  encode(data){
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv('aes-256-gcm',this.key,iv);
    const body=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),body]);
  }
  async load(){
    try {
      const {version,value}=await this.storage.read(this.name);
      if(!version && !value)return {data:{attempts:[],issued:[],pauses:{}}};
      const cipher=crypto.createDecipheriv('aes-256-gcm',this.key,value.subarray(0,12));
      cipher.setAuthTag(value.subarray(12,28));
      return {version,data:JSON.parse(Buffer.concat([cipher.update(value.subarray(28)),cipher.final()]))};
    } catch {this.event('state_read_failed',{});throw unavailable();}
  }
  async update(change){
    for(let i=0;i<6;i++){
      const {version,data}=await this.load();
      const result=change(data);
      if(!result.save)return result;
      try {if(await this.storage.swap(this.name,version,this.encode(data)))return result;}
      catch {this.event('state_write_failed',{});throw unavailable();}
      await delay(40+Math.random()*100);
    }
    throw unavailable();
  }
  async pause(kind,until){
    await this.update(data=>{
      data.pauses[kind]=Math.max(data.pauses[kind]||0,until);
      return {save:true};
    });
    this.event('rate_limited',{kind,status:429,retryAt:new Date(until).toISOString()});
  }
  async checkApi(){
    const {data}=await this.load();
    if(data.pauses.API>Date.now())throw limited('API',data.pauses.API);
  }
  async rejectedTwice(value){
    await this.update(data=>{
      if(data.token?.value!==value)return {};
      delete data.token;
      data.pauses[AUTH]=Math.max(data.pauses[AUTH]||0, Date.now()+3600000);
      return {save:true};
    });
    this.event('repeated_unauthorized',{status:401});
  }
  async token(issue,rejected){
    const owner=crypto.randomUUID();
    const deadline=Date.now()+35000;
    for(;;){
      const claim=await this.update(data=>{
        const now=Date.now();
        if(data.token && data.token.value!==rejected && data.token.expires>now+60000)return {token:data.token};
        if(data.pauses[AUTH]>now)throw limited(AUTH,data.pauses[AUTH]);
        if(data.lease?.until>now)return {busy:true};
        data.attempts=data.attempts.filter(t=>t>now-DAY);
        data.issued=data.issued.filter(t=>t>now-DAY);
        if(data.attempts.length>=5){
          this.event('token_budget_exhausted',{attempts24h:5,issued24h:data.issued.length});
          throw limited(AUTH,data.attempts[0]+DAY);
        }
        data.attempts.push(now);
        data.lease={owner,until:now+120000};
        delete data.token;
        return {save:true,count:data.attempts.length,until:data.lease.until};
      });
      if(claim.token)return claim.token;
      if(!claim.busy){
        this.event('token_attempt',{attempts24h:claim.count});
        let token, error;
        try {token=await issue(claim.until);}
        catch(e){error=e;}
        const saved=await this.update(data=>{
          if(data.lease?.owner!==owner)throw unavailable();
          delete data.lease;
          if(error){
            const until=error.status===429 && error.retryAt ? Date.parse(error.retryAt) : Date.now()+60000;
            data.pauses[AUTH]=Math.max(until,data.pauses[AUTH]||0);
          } else {
            data.token=token;
            data.issued.push(Date.now());
          }
          return {save:true,count:data.issued.length};
        });
        this.event(error?'token_failed':'token_issued',{issued24h:saved.count,status:error?.status|| (error?503:200),retryAt:error?.retryAt});
        if(error)throw error;
        return token;
      }
      if(Date.now()>=deadline)throw unavailable();
      await delay(400+Math.random()*300);
    }
  }
}
module.exports={RemoteState,DiskState,GuestyState,limited};
