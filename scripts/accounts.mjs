// Only authentication data and opaque envelopes belong in this Worker.
const C=crypto.subtle, enc=new TextEncoder(), b=s=>enc.encode(s), minute=60000, day=1440*minute;
const origin='https://layaider.themaptable.com', version='2027.01.02.3';
const utf=a=>new TextDecoder().decode(a);
const encode=x=>btoa(String.fromCharCode(...new Uint8Array(x))).replaceAll('/','_').replaceAll('+','-').replace(/=+$/,'');
const decode=x=>Uint8Array.from(atob(x.replaceAll('_','/').replaceAll('-','+')),c=>c.charCodeAt(0));
const rnd=n=>crypto.getRandomValues(new Uint8Array(n)), key=()=>encode(rnd(32));
const hash=async s=>encode(await C.digest('SHA-256',b(s)));
function check(test,msg='Check your sign-in or start again.',status=400){
 if(!test)throw Object.assign(new Error(msg),{safe:true,status});
}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
 let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0}
function secret(s){check(typeof s==='string'&&/^[\w-]{43}$/.test(s));return s}
function sealed(s,max=960000){check(typeof s==='string'&&s.length>=40&&s.length<=max&&/^[\w-]+$/.test(s),'Invalid encrypted record or size limit.');return s}
function emailOf(x){
 const e=String(x||'').trim().toLowerCase();
 check(e.length<255&&/^[a-z0-9][a-z0-9._%+-]*@[a-z0-9.-]+\.[a-z]{2,}$/.test(e),'Enter a valid email address.');
 const [part,domain]=e.split('@');
 if(['gmail.com','googlemail.com'].includes(domain))check(part.split('+')[0].replaceAll('.','')!==['the','map','table'].join(''),'Choose a different email address.');
 return e;
}
async function mail(e,to,subject,text){
 try{await e.MAIL.send({from:'signin@layaider.themaptable.com',to:emailOf(to),subject,text})}
 catch{check(false,'Email delivery failed. Check the sending subdomain, recipient verification and Cloudflare plan.',503)}
}
async function seedBox(env,account,value,open=false){
 const k=await C.importKey('raw',decode(secret(env.TOTP_KEY)),'AES-GCM',false,['encrypt','decrypt']);
 const buf=open?decode(value):rnd(12), iv=buf.slice(0,12);
 const opts={name:'AES-GCM',iv,additionalData:b('TOTP1/'+account)};
 if(open)return new Uint8Array(await C.decrypt(opts,k,buf.slice(12)));
 return encode([...iv,...new Uint8Array(await C.encrypt(opts,k,value))]);
}
function base32(bytes){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let v=0,n=0,s='';
 for(const c of bytes){v=v<<8|c;n+=8;while(n>=5){n-=5;s+=alphabet[(v>>>n)&31]}}return s}
export async function totp(seed,step){
 const raw=new Uint8Array(8);new DataView(raw.buffer).setBigUint64(0,BigInt(step));
 const k=await C.importKey('raw',seed,{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const mac=await C.sign('HMAC',k,raw),offset=new Uint8Array(mac)[19]&15;
 return String((new DataView(mac).getUint32(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
function stmt(e,sql,...args){return e.DB.prepare(sql).bind(...args)}
async function run(e,sql,...args){return (await stmt(e,sql,...args).run()).meta.changes}
const get=(e,sql,...args)=>stmt(e,sql,...args).first();
async function rate(e,scope,n,period=10*minute){
 const t=Math.floor(Date.now()/period),id=await hash(scope+'|'+t);
 const r=await get(e,'INSERT INTO la_rates VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET count=count+1 RETURNING count',id,(t+1)*period);
 check(r.count<=n,'Too many attempts. Try again later.',429)
}
function session(s,proof,now){return s.devices.find(x=>equal(x.auth,proof)&&x.expires>now)}
function compact(d){return {id:d.id,pub:d.pub,trusted:!!d.box,created:d.created}}
function view(u,s,d){
 const ready=!!d.box;
 return {uid:u.uid,id:d.id,version:s.v,due:u.due,reason:s.reason,expires:d.expires,box:d.box,backup:s.backup?.box,
 data:ready?s.data:undefined,devices:ready?s.devices.map(compact):[],hasDestroy:!!s.erase,inactive:s.inactive||false};
}
async function save(e,u,s,now,touch=false){
 const json=JSON.stringify(s);check(json.length<1350000,'Vault is full. Remove older records.');
 check(await run(e,'UPDATE la_users SET state=?,rev=rev+1,active=?,due=?,step=? WHERE uid=? AND rev=?',
 json,touch?now:u.active,u.due,u.step,u.uid,u.rev),'The account changed. Refresh before trying again.',409)
}
async function validPub(pub){
 check(typeof pub==='string'&&pub.length===87);
 await C.importKey('raw',decode(pub),{name:'ECDH',namedCurve:'P-256'},false,[]);return pub
}
async function processRequest(e,a,ip){
 const now=Date.now(),op=a.op;
 await rate(e,'ip/'+ip,180,minute);
 if(op==='start'){
  const email=emailOf(a.email);
  await rate(e,'mail/'+ip,10);await rate(e,'dest/'+email,4);
  const uid=(await get(e,'SELECT uid FROM la_users WHERE email=?',email))?.uid||null;
  const id=key(),link=key(),poll=key(),code=String(new DataView(rnd(4).buffer).getUint32(0)%1000000).padStart(6,'0');
  await run(e,'INSERT INTO la_login(id,email,uid,link,poll,code,seed,until_ms) VALUES(?,?,?,?,?,?,?,?)',id,email,uid,await hash(link),await hash(poll),code,uid?null:await seedBox(e,id,rnd(20)),now+10*minute);
  await mail(e,email,'Confirm your Layaider sign-in','Open this link and enter the request number shown on the device you are signing in on. It expires in 10 minutes. Never share a code or your vault key. If you did not start this, ignore this email.\n\n'+origin+'/confirm#'+link);
  return {id,poll,code};
 }
 if(op==='confirm'){
  const link=await hash(secret(a.link));await rate(e,'link/'+link,6);
  check(await run(e,'UPDATE la_login SET link=NULL WHERE link=? AND code=? AND until_ms>?',link,String(a.code),now),'Link expired, used or incorrect request number.');return {confirmed:true}
 }
 if(op==='poll'||op==='login'||op==='renew'){
  const c=await get(e,'SELECT * FROM la_login WHERE id=? AND poll=? AND until_ms>? AND attempts<6',secret(a.id),await hash(secret(a.poll)),now);
  check(c,'Request expired. Start a fresh sign-in.');
  if(op==='poll')return {confirmed:!c.link,seed:!c.link&&c.seed?base32(await seedBox(e,c.id,c.seed,true)):undefined};
  check(!c.link,'Confirm the email first.');
  await rate(e,'verify/'+c.email,10);
  check(await run(e,'UPDATE la_login SET attempts=attempts+1 WHERE id=? AND attempts<6',c.id));
  let u=await get(e,'SELECT * FROM la_users WHERE email=?',c.email);
  check((u?.uid||null)===c.uid,'Account changed. Start again.');
  const seed=u?await seedBox(e,u.uid,u.seed,true):await seedBox(e,c.id,c.seed,true);
  const t=Math.floor(now/30000);let step=-1;
  for(const k of [t-1,t,t+1])if(equal(await totp(seed,k),a.totp))step=k;
  check(step>(u?.step??-1),'Incorrect or reused authenticator code. Wait for the next code.');
  const pub=await validPub(a.pub),id=await hash(pub),token=key();
  check(await run(e,'DELETE FROM la_login WHERE id=? AND link IS NULL AND until_ms>?',c.id,now));
  const s=u?JSON.parse(u.state):{devices:[],v:0};
  s.devices=s.devices.filter(d=>d.box||d.expires>now);
  let d=s.devices.find(x=>x.id===id);
  // Renewing an existing session requires the old secret as well as both factors.
  // New browsers always register a fresh key pair.
  if(op==='renew')check(d,'Device removed. Use a fresh device identity.',401);
  if(d)check(equal(d.auth,await hash(secret(a.previous))),'Use a fresh device identity.');
  if(!d){
   check(s.devices.length<32,'Device limit reached. Remove an unused device.');
   d={id,pub,created:now};s.devices.push(d);
  }
  // Only a saved successor can be activated. A lost response leaves the previous
  // credential usable for another two-factor renewal, even after session expiry.
  if(op==='renew'){
   d.pending={auth:await hash(token),until:now+5*minute};
  }else{
   delete d.pending;
   Object.assign(d,{auth:await hash(token),fresh:now+5*minute,expires:now+(d.box?90*day:30*minute)});
  }
  if(!u){
   u={email:c.email,uid:key(),step,due:0,active:now};
   check(await run(e,'INSERT OR IGNORE INTO la_users(email,uid,seed,step,state,active) VALUES(?,?,?,?,?,?)',u.email,u.uid,await seedBox(e,u.uid,seed),step,JSON.stringify(s),now),'Account exists. Sign in again.');
  }else{
   if(s.reason==='inactive'){u.due=0;delete s.reason}
   u.step=step;await save(e,u,s,now,true)
  }
  if(op==='renew')return {uid:u.uid,id:d.id,token,pending:true};
  return {...view(u,s,d),token,initial:!s.data}
 }
 if(op==='destroy'){
  await rate(e,'destroy/'+ip,5);
  const u=await get(e,'SELECT * FROM la_users WHERE email=?',emailOf(a.email));
  const s=u&&JSON.parse(u.state);
  check(s?.erase&&equal(s.erase,await hash(secret(a.code)))&&!u.due,'Unable to authorise deletion.');
  delete s.erase;u.due=now+3*day;s.reason='deletion';
  await save(e,u,s,now);await notify(e,u,'Deletion requested. Sign in on a trusted device to cancel within 72 hours.');return {due:u.due}
 }
 const u=await get(e,'SELECT * FROM la_users WHERE uid=?',secret(a.uid));
 const s=u&&JSON.parse(u.state),proof=await hash(secret(a.token));
 if(op==='activate'){
  const device=s?.devices.find(x=>x.id===a.id);
  check(device,'Device removed.',401);
  // Retrying a lost acknowledgement must not extend freshness or expiry.
  if(equal(device.auth,proof))return {ok:true};
  const p=device.pending;
  check(p&&p.until>now&&equal(p.auth,proof),'Renewal expired. Verify again.',401);
  device.auth=p.auth;device.fresh=p.until;device.expires=now+(device.box?90*day:30*minute);
  delete device.pending;
  await save(e,u,s,now,true);return {ok:true}
 }
 const d=s&&session(s,proof,now);
 check(d,'Session expired or revoked. Sign in again.',401);
 if(op==='read')return view(u,s,d);
 const fresh=d.fresh>=now;
 if(op==='signout'){
  s.devices=s.devices.filter(x=>x!==d);
  await save(e,u,s,now);return {ok:true};
 }else if(op==='cancel'){
  check(u.due>now&&fresh&&d.box,'Confirm both factors on a trusted device to cancel.');u.due=0;delete s.reason
 }else{
  check(!u.due,'Account scheduled for deletion. Writes paused.');
  check(a.version===s.v,'Refresh this device. Another copy changed.',409);
  if(op==='reset'||op==='delete'){
   check(fresh&&a.confirm==='ERASE','Confirm both factors again before erasing.');
   if(op==='delete'){u.due=now+3*day;s.reason='deletion';delete s.erase}
   else{
    check(!d.box&&s.data,'Reset is for an inaccessible vault.');
    u.due=now+3*day;s.reason='reset';delete s.erase
   }
  }else if(op==='join'){
   check(!d.box&&s.backup&&equal(s.backup.proof,await hash(secret(a.proof))),'Invalid backup key.');
   d.box=sealed(a.box,400);d.expires=now+90*day;
  }else if(op==='init'){
   check(!s.v&&!s.data&&fresh);
   d.box=sealed(a.box,400);d.expires=now+90*day;s.v=1;s.data=sealed(a.data);
  }else{
   check(d.box,'Unlock this device first.');
   if(op==='approve'){
    const dest=s.devices.find(x=>x.id===a.target&&!x.box&&x.expires>now);
    check(dest,'Approval request expired.');dest.box=sealed(a.box,400);dest.expires=now+90*day
   }else if(op==='save'||op==='rotate'){
    if(op==='rotate'){
     check(fresh,'Verify your email and authenticator again.');
     check(d.id!==a.target&&s.devices.some(x=>x.id===a.target));
     s.devices=s.devices.filter(x=>x.id!==a.target&&x.box);
     for(const x of s.devices)x.box=sealed(a.boxes[x.id],400);
     delete s.backup
    }
    s.data=sealed(a.data);s.v++;
   }else if(op==='backup'||op==='eraseCode'||op==='retention'){
    check(fresh,'Verify your email and authenticator again.');
    if(op==='backup')s.backup={box:sealed(a.box,400),proof:await hash(secret(a.proof))};
    if(op==='eraseCode')s.erase=secret(a.digest);
    if(op==='retention')s.inactive=a.enabled===true;
   }else check(false)
  }
 }
 await save(e,u,s,now,op!=='signout');
 if(['reset','delete','rotate','join','approve','cancel','backup','eraseCode'].includes(op))await notify(e,u,
  u.due?'Deletion scheduled in 72 hours. Confirm your sign-in on a trusted device to cancel.':'Account security changed ('+op+'). Check your trusted devices.');
 return view(u,s,d)
}
async function notify(e,u,text){try{await mail(e,u.email,'Layaider security notice',text)}catch{console.warn('Account notice delivery failed')}}
async function sweep(e){
 const now=Date.now();
 await run(e,'DELETE FROM la_login WHERE until_ms<=?',now);
 await run(e,'DELETE FROM la_rates WHERE expiry<=?',now);
 const old=new Date(now);old.setUTCFullYear(old.getUTCFullYear()-2);
 const rows=(await stmt(e,'SELECT * FROM la_users WHERE (due>0 AND due<=?) OR (due=0 AND active<=? AND json_extract(state,\'$.inactive\')=1) LIMIT 20',now,old.getTime()).all()).results;
 for(const u of rows){
  if(u.due){
   await e.DB.batch([stmt(e,'DELETE FROM la_login WHERE email=?',u.email),stmt(e,'DELETE FROM la_users WHERE uid=? AND rev=? AND due<=?',u.uid,u.rev,now)]);
  }else{
   await mail(e,u.email,'Layaider inactivity notice','Sign in within 30 days to keep your encrypted Layaider account.');
   const s=JSON.parse(u.state);s.reason='inactive';u.due=now+30*day;await save(e,u,s,now)
  }
 }
}
const page=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirm Layaider</title>
<style>body{font:17px/1.5 system-ui;background:#102a40;color:white;max-width:26rem;margin:12vh auto;padding:1rem}input,button{font:inherit;padding:.7rem;border:0;border-radius:.5rem;max-width:90%;margin:.3rem 0}button{background:#8ce4cb}</style>
<h1>Layaider</h1><p>Enter the six-digit request number from the device you are signing in on. Keep your authenticator code in the app.</p>
<input aria-label="Request number" inputmode="numeric" autocomplete="off" maxlength="6"><button>Confirm sign-in</button><p role="status"></p>
<script>const link=location.hash.slice(1);history.replaceState(null,'','/confirm');document.querySelector('button').onclick=async function(){
const out=document.querySelector('[role=status]');this.disabled=true;try{const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'confirm',link,code:document.querySelector('input').value.trim()})});out.textContent=r.ok?'Email confirmed. Return to the requesting device to complete sign-in.':'Invalid or expired request. If you did not initiate it, close this page.';this.disabled=r.ok}catch{out.textContent='Connection failed. Try again.';this.disabled=false}
}</script>`;
export default {
 scheduled(_,e,ctx){ctx.waitUntil(sweep(e))},
 async fetch(req,e){
  const url=new URL(req.url),from=req.headers.get('Origin')||'';
  const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Type':'application/json','Vary':'Origin','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'"};
  if(from===origin||from==='https://appassets.androidplatform.net'||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(from)){
   headers['Access-Control-Allow-Origin']=from;headers['Access-Control-Allow-Headers']='Content-Type';headers['Access-Control-Allow-Methods']='POST, OPTIONS';
  }
  const reply=(v,status=200)=>new Response(JSON.stringify(v),{status,headers});
  try{
   if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
   if(url.pathname==='/health'){
    await get(e,'SELECT uid FROM la_users LIMIT 1');
    return reply({version,ready:!!e.TOTP_KEY&&!!e.MAIL,mode:e.ENABLED==='yes'?'enabled':'closed'})
   }
   if(url.pathname==='/confirm')return new Response(page,{headers:{...headers,'Content-Type':'text/html;charset=utf-8'}});
   check(e.ENABLED==='yes'&&e.TOTP_KEY&&e.MAIL,'Cloud accounts are not enabled on this deployment.',503);
   check(url.pathname==='/api'&&req.method==='POST'&&req.headers.get('Content-Type')==='application/json');
   check(!from||headers['Access-Control-Allow-Origin']);
   check(Number(req.headers.get('Content-Length')||0)<1450000,'Request too large.');
   const text=await req.text();check(text.length<1450000);
   return reply(await processRequest(e,JSON.parse(text),req.headers.get('CF-Connecting-IP')||'local'));
  }catch(err){return reply({error:err.safe?err.message:'Request failed. Refresh and retry.'},err.safe?err.status:500)}
 }
};
