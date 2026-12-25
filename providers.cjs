const {GuestyState,DiskState}=require('./guesty-state.cjs');
const {GuestyPacing}=require('./guesty-pacing.cjs');
const {guestyResponse}=require('./mcp-diagnostics.cjs');
const fail=(status,message)=>Object.assign(new Error(message),{status});
const number=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value):null;
function channelLinks(p){const links={};const visit=(v,d=0)=>{if(!v||d>6)return;if(typeof v==='string'){try{const u=new URL(v);if(u.protocol!=='https:')return;if(/(^|\.)airbnb\.com$/i.test(u.hostname)&&/^\/rooms\/\d{6,22}/.test(u.pathname))links.airbnb=u.origin+u.pathname;if(/(^|\.)(vrbo\.com|homeaway\.com)$/i.test(u.hostname))links.vrbo=u.origin+u.pathname;}catch{}return;}if(typeof v==='object')for(const [k,x]of Object.entries(v))if(!/token|secret|password/i.test(k))visit(x,d+1);};visit(p.integrations);visit(p.channels);return links;}
function normalizeProperty(p){
 const links=channelLinks(p);return {channelLinks:links,airbnbListingId:links.airbnb?.match(/rooms\/(\d+)/)?.[1]||null,id:String(p._id||p.id),name:p.nickname||p.title||'Property',title:p.title||'',bedrooms:number(p.bedrooms),bathrooms:number(p.bathrooms),guests:number(p.accommodates),currency:p.prices?.currency||p.currency||null,cleaningFee:number(p.prices?.cleaningFee),address:p.address?.full||[p.address?.street,p.address?.city,p.address?.state].filter(Boolean).join(', '),location:{lat:number(p.address?.lat),lng:number(p.address?.lng)},amenities:Array.isArray(p.amenities)?p.amenities.filter(x=>typeof x==='string'):[]};
}
function normalizeGuestyCalendar(payload){
 let days=Array.isArray(payload)?payload:payload?.data?.days?.calendar||payload?.days?.calendar||payload?.data?.days||payload?.days||payload?.data?.calendar||payload?.calendar||payload?.data;
 if(days&&!Array.isArray(days)&&typeof days==='object')days=Object.entries(days).filter(([key])=>/^\d{4}-\d{2}-\d{2}$/.test(key)).map(([date,day])=>({date,...day}));
 if(!Array.isArray(days)||!days.length)throw fail(502,'Guesty returned an unrecognized or empty calendar. No rates were inferred.');
 return days.map(d=>{const date=String(d.date||d.day||'').slice(0,10);const status=String(d.status||'').toLowerCase();const hasBlocks=d.blocks&&typeof d.blocks==='object'&&!Array.isArray(d.blocks);const available=number(d.allotment)!==null?number(d.allotment)>0:status?status==='available':hasBlocks?!Object.values(d.blocks).some(value=>value===true):false;return {date,rate:number(typeof d.price==='object'?d.price?.amount:d.price),available,booked:!available,locked:Boolean(d.priceLocked||d.isPriceLocked),minNights:number(d.minNights),status:available?'available':status||'unavailable'};}).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d.date));
}
function normalizeAirROI(payload,type){
 if(!Array.isArray(payload?.results)||!payload.results.length)throw fail(502,'AirROI returned no calendar rows. Nothing was replaced.');
 if(!payload.currency||String(payload.currency).toUpperCase()!=='USD')throw fail(502,'AirROI did not confirm USD currency. Rates were not used.');
 const days=payload.results.filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d.date))).map(d=>({date:d.date,rate:number(d.rate),available:type==='calendar'&&typeof d.available==='boolean'?d.available:null,minNights:type==='calendar'?number(d.min_nights):null}));
 if(!days.length)throw fail(502,'AirROI returned no valid dates.');
 return {currency:'USD',estimated:true,days,cleaningFee:type==='calendar'?number(payload.cleaning_fee):null,shortStayCleaningFee:type==='calendar'?number(payload.short_stay_cleaning_fee):null};
}
function normalizeListingDetails(payload){
 const ratings=payload?.ratings,pricing=payload?.pricing_info,info=payload?.listing_info;if(!info||!ratings&&!pricing)throw fail(502,'AirROI returned no listing details. Saved information was kept.');
 const rating=number(ratings?.rating_overall),reviews=number(ratings?.num_reviews);
 return {days:[],name:typeof info.listing_name==='string'?info.listing_name.slice(0,160):null,rating:rating>0&&rating<=5?rating:null,reviewCount:reviews>=0?reviews:null,cleaningFee:number(pricing?.cleaning_fee),shortStayCleaningFee:number(pricing?.short_stay_cleaning_fee),extraGuestFee:number(pricing?.extra_guest_fee),currency:pricing?.currency||null,feeScope:'extra-guest-only'};
}
class Providers{
 pacing = new GuestyPacing();
 constructor(request=fetch){this.request=async(url,options)=>{try{return await request(url,options);}catch(error){const service=new URL(url).hostname.includes('guesty')?'Guesty':'AirROI';const code=error.cause?.code||error.code;if(code==='EACCES'||code==='EPERM')throw fail(502,service+' connection was blocked by Windows or the app runtime. Restart the app with network access. Saved data was kept.');if(error.name==='TimeoutError'||error.name==='AbortError')throw fail(504,service+' did not respond in time. Try again later; no automatic retry was made.');throw fail(502,'Could not connect to '+service+'. Check your internet connection and try again. Saved data was kept.');}};this.credentials={};this.token=null;this.tokenPending=null;this.guestyQueue=Promise.resolve();this.nextGuestyRequest=0;}
 configure(values){if(values.guestyClientId||values.guestyClientSecret){if(!values.guestyClientId||!values.guestyClientSecret)throw fail(400,'Enter both Guesty Client ID and Client Secret.');const changed=this.credentials.guestyClientId!==values.guestyClientId||this.credentials.guestyClientSecret!==values.guestyClientSecret;this.credentials.guestyClientId=values.guestyClientId;this.credentials.guestyClientSecret=values.guestyClientSecret;if(changed){this.state=null;this.tokenPending=null;this.token=null;this.pacing=new GuestyPacing();}}if(values.airroiKey)this.credentials.airroiKey=values.airroiKey;}
 status(){return {guesty:Boolean(this.credentials.guestyClientId&&this.credentials.guestyClientSecret),airroi:Boolean(this.credentials.airroiKey),guestyPausedUntil:this.pacing.until('https://open-api.guesty.com/v1'),guestyAuthPausedUntil:this.pacing.until('https://open-api.guesty.com/oauth2/token')};}
 disconnect(){this.state=null;this.tokenPending=null;this.pacing=new GuestyPacing();this.credentials={};this.token=null;}
 setRateLimitStore(directory){this.setGuestyStorage(new DiskState(directory));}
 setGuestyStorage(storage){this.storage=storage;this.state=null;}
 sharedState(){
  if(!this.storage||!this.credentials.guestyClientId)return null;
  return this.state??=new GuestyState(this.storage,this.credentials.guestyClientId,this.credentials.guestyClientSecret);
 }
 guestyRequest(url,options,leaseUntil){
  const state=this.sharedState();
  const auth=url.endsWith('/oauth2/token');
  const pacing=this.pacing;
  const writing=options.method!=='GET' && !url.includes('/oauth2/token');
  if(writing)pacing.reads.clear();
  const run=async()=>{
   pacing.check(url);
   const wait=this.nextGuestyRequest-Date.now();
   if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
   if(!auth && state)await state.checkApi();
   if(pacing!==this.pacing || (leaseUntil && Date.now()+31000>=leaseUntil))throw fail(503,'Guesty request expired before dispatch.');
   this.nextGuestyRequest=Date.now()+1100;
   let response;
   try{response=await this.request(url,options);}
   catch(error){guestyResponse(url,null);throw error;}
   finally{if(writing)pacing.reads.clear();}
   guestyResponse(url,response);
   if(response.status===429){
    try { pacing.check(url,response); }
    catch(error){
      if(!auth && state)await state.pause('API',Date.parse(error.retryAt));
      throw error;
    }
   }
   return response;
  };
  const result=this.guestyQueue.then(run,run);
  this.guestyQueue=result.catch(()=>{});
  return result;
 }

 async guestyToken(rejected){
  if(this.token && this.token.value!==rejected && this.token.expires>Date.now()+60000)return this.token.value;
  if(this.tokenPending)return this.tokenPending;
  if(!this.status().guesty)throw fail(400,'Connect Guesty first.');
  const state=this.sharedState(), generation=this.pacing;
  const issue=async leaseUntil=>{
    if(generation!==this.pacing)throw fail(503,'Guesty configuration changed.');
    const started=Date.now();
    const response=await this.guestyRequest('https://open-api.guesty.com/oauth2/token',{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},
      body:new URLSearchParams({grant_type:'client_credentials',scope:'open-api',client_id:this.credentials.guestyClientId,client_secret:this.credentials.guestyClientSecret}),
      signal:AbortSignal.timeout(30000)
    },leaseUntil);
    if(!response.ok)throw fail(502,'Guesty authentication failed. Check the Open API credentials and account permissions.');
    const result=await response.json();
    const lifetime=Number(result.expires_in??86400);
    if(typeof result.access_token!=='string'||!result.access_token||!Number.isFinite(lifetime)||lifetime<=60)throw fail(502,'Guesty returned an invalid token or expiration.');
    return {value:result.access_token,expires:started+Math.min(lifetime,86400)*1000};
  };
  const pending=(async()=>{
    const token=await (state?state.token(issue,rejected):issue());
    if(generation!==this.pacing)throw fail(503,'Guesty configuration changed.');
    this.token=token;
    return token.value;
  })();
  this.tokenPending=pending;
  try{return await pending;}finally{if(this.tokenPending===pending)this.tokenPending=null;}
 }
 guestyGet(path){
  return this.pacing.read(path,()=>this.loadGuesty(path));
 }
 async loadGuesty(path){
  this.pacing.check('https://open-api.guesty.com/v1'+path);
  if(!this.token||this.token.expires<=Date.now()+60000)await this.sharedState()?.checkApi();
  let token=await this.guestyToken();
  const read=()=>this.guestyRequest('https://open-api.guesty.com/v1'+path,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(45000)});
  let response=await read();
  if(response.status===401){if(this.token?.value===token)this.token=null;token=await this.guestyToken(token);response=await read();}
  if(response.status===401){
    if(this.token?.value===token)this.token=null;
    await this.sharedState()?.rejectedTwice(token);
  }
  if(!response.ok)throw fail(502,'Guesty read failed ('+response.status+'). Check permissions and try again.');
  return response.json();
 }
 async listings(){const all=[];for(let skip=0;skip<10000;){const fields='_id nickname title bedrooms bathrooms accommodates address amenities prices.currency prices.cleaningFee active pms.active integrations channels';const result=await this.guestyGet('/listings?active=true&limit=100&skip='+skip+'&fields='+encodeURIComponent(fields));const rows=Array.isArray(result)?result:result.results;if(!Array.isArray(rows))throw fail(502,'Guesty listing response was not recognized.');all.push(...rows);if(rows.length<100)break;skip+=rows.length;}return all.filter(p=>(p._id||p.id)&&p.active===true&&p.pms?.active!==false&&([0,1,3,4,5,6].includes(number(p.bedrooms))||(number(p.bedrooms)===2&&/(?:^|[^0-9])204[\s-]*2d(?:$|[^a-z0-9])/i.test(p.nickname||p.title||'')))).map(normalizeProperty);}
 async propertyDetails(id){return normalizeProperty(await this.guestyGet('/listings/'+encodeURIComponent(id)+'?fields='+encodeURIComponent('_id prices.currency prices.cleaningFee')));}
 async calendar(id,month){const [year,m]=month.split('-').map(Number);const end=new Date(Date.UTC(year,m,0)).toISOString().slice(0,10);return this.calendarRange(id,month+'-01',end);}
 async calendarRange(id,start,end){const result=await this.guestyGet('/availability-pricing/api/calendar/listings/minified/'+encodeURIComponent(id)+'?startDate='+start+'&endDate='+end+'&includeAllotment=true&view=compact');return normalizeGuestyCalendar(result);}
 async listingDetails(id){if(!this.status().airroi)throw fail(400,'Set your AirROI key in Settings first.');const response=await this.request('https://api.airroi.com/listings?listing_id='+encodeURIComponent(id)+'&currency=usd',{method:'GET',headers:{'X-API-KEY':this.credentials.airroiKey,Accept:'application/json'},signal:AbortSignal.timeout(45000)});if(!response.ok)throw fail(502,'AirROI listing details failed ('+response.status+'). No automatic retry was made.');return normalizeListingDetails(await response.json());}
 async competitorTitle(id){if(!this.status().airroi)throw fail(400,'Connect AirROI first to look up the listing title.');const response=await this.request('https://api.airroi.com/listings?listing_id='+encodeURIComponent(id)+'&currency=usd',{method:'GET',headers:{'X-API-KEY':this.credentials.airroiKey,Accept:'application/json'},signal:AbortSignal.timeout(45000)});if(!response.ok)throw fail(502,'AirROI title lookup failed ('+response.status+'). No automatic retry was made.');const data=await response.json();const name=data?.listing_info?.listing_name;if(typeof name!=='string'||!name.trim())throw fail(502,'AirROI did not return a listing title. You can enter a name manually.');return name.trim().slice(0,120);}
 async competitor(id,type){if(type==='details')return this.listingDetails(id);if(!this.status().airroi)throw fail(400,'Connect AirROI first.');const path=type==='calendar'?'calendar':'rates';const response=await this.request('https://api.airroi.com/listings/live/'+path+'?listing_id='+encodeURIComponent(id)+'&currency=usd',{method:'GET',headers:{'X-API-KEY':this.credentials.airroiKey,Accept:'application/json'},signal:AbortSignal.timeout(60000)});if(!response.ok)throw fail(502,'AirROI request failed ('+response.status+'). No automatic paid retry was made.');return normalizeAirROI(await response.json(),type);}
}
module.exports={Providers,channelLinks,normalizeProperty,normalizeGuestyCalendar,normalizeAirROI,normalizeListingDetails,fail};

