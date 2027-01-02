/* Encrypted account view. Only ever load with the installed workspace / local service. */
(()=>{
'use strict';
const C=window.LayaCrypt,cloud='https://layaider.themaptable.com/api';
const android=location.origin==='https://appassets.androidplatform.net';
const phone=()=>window.phoneVault, service=location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname);
const fmt=t=>t?new Date(t).toLocaleString():'unknown';
const fp=id=>id.slice(0,16).match(/.{1,4}/g).join(' ');
let session,device,root,state,info,pending,tab='Overview',busy=false,db,dbName='layaider.account.v1';
const el=(tag,text,cls)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!=null)x.textContent=text;return x};
const dialog=el('dialog'),main=el('div',null,'lv-main'),status=el('div'),top=el('div',null,'lv-top');
dialog.id='lv';dialog.setAttribute('aria-label','Layaider account and devices');status.setAttribute('role','status');
dialog.append(top,main,status);document.body.append(dialog);
const say=t=>{
 status.textContent=t;
 if(!t||!window.LayaGuidance)return;
 const find=pattern=>[...main.querySelectorAll('button')].find(b=>pattern.test(b.textContent));
 const fields=/enter your email address and a device label/i.test(t)?[['Email address',main.querySelector('input[type=email]')],['Device label',main.querySelector('input[type=text]')]]:
   /enter six digits/i.test(t)?[['Authenticator code',main.querySelector('input[inputmode=numeric]')]]:
   /refresh|reload before/i.test(t)?[['Refresh',find(/^Refresh|^Retry/)]]:
   /reopen the vault|sign in again/i.test(t)?[['Verify again',find(/Verify again|Verify email|Sign in|Retry/)]]:
   /check devices/i.test(t)?[['Devices',find(/^Devices$/)]]:[];
 LayaGuidance.local(status,fields);
 if(!status.querySelector('.la-guide'))status.insertAdjacentHTML('beforeend',LayaGuidance.markup(t));
};
function fail(t){throw Error(t)}
function close(){dialog.close()}
function btn(text,fn,style=''){
 const x=el('button',text,style?'lv-'+style:'');x.type='button';x.onclick=()=>work(fn);return x
}
function row(...items){const r=el('div',null,'lv-row');r.append(...items);return r}
function panel(title,desc=''){
 const s=el('section');s.append(el('h2',title));if(desc)s.append(el('small',desc));main.append(s);return s
}
function field(s,title,type='text',value=''){
 const l=el('label',title),x=el('input');x.type=type;x.autocomplete='off';x.spellcheck=false;x.value=value;
 l.append(x);s.append(l);return x
}
function show(title='Account & devices'){
 top.replaceChildren(el('strong',title),btn('Close',close));main.replaceChildren();dialog.scrollTop=0;say('')
}
function confirmText(t){return window.confirm(t)}
let storedBox=null;
function clear(){storedBox=null;root=state=info=pending=session=device=null;main.replaceChildren();say('')}
dialog.onclose=()=>{if(!updating)clear()};
dialog.oncancel=e=>{if(busy)e.preventDefault()};
async function work(fn){
 if(busy)return;busy=true;say('Working…');main.inert=true;
 try{await window.LayaActivity.track('Account & vault',fn,{type:'Vault',page:true});if(status.textContent==='Working…')say('')}
 catch(e){say(e.name==='TimeoutError'?'Connection timed out. Refresh before trying again.':e.message||'Could not complete request.')}
 finally{main.inert=false;busy=false}
}
async function post(url,data){
 const headers={'Content-Type':'application/json'};
 if(url!==cloud)headers['X-Layaider-Vault']='1';
 const r=await fetch(url,{method:'POST',headers,body:JSON.stringify(data),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(60000)});
 let obj;try{obj=await r.json()}catch{fail('This operation needs an updated local service.')}
 if(!r.ok||obj.error)throw Object.assign(Error(obj.error||'Check account access and try again.'),{status:r.status});return obj
}
async function api(op,more={}){
 try{return await post(cloud,{op,uid:session.uid,token:session.token,version:info?.version,...more})}
 catch(e){
  if(e.message.includes('expired or revoked')){
   root=info=state=null;show();panel('Sign in required','If this device was removed, forget it here and start a new sign-in.').append(btn('Verify again',()=>signin(true)),btn('Remove local session',forget))
  }
  throw e
 }
}
async function store(key,val){
 if(!db)db=await new Promise((ok,no)=>{
  const req=indexedDB.open(dbName,1);req.onupgradeneeded=()=>req.result.createObjectStore('keys');
  req.onsuccess=()=>ok(req.result);req.onerror=()=>no(Error('Cannot access protected local storage.'))
 });
 return new Promise((ok,no)=>{
  const tx=db.transaction('keys',val===undefined?'readonly':'readwrite'),os=tx.objectStore('keys');
  const r=os.get(key);
  if(val!==undefined)r.onsuccess=()=>{
   if((r.result?.box??null)!==storedBox){tx.abort();return}
   if(val===null)os.delete(key);else os.put(val,key)
  };
  tx.oncomplete=()=>{storedBox=(val===undefined?r.result:val)?.box??null;ok(r.result)};
  tx.onabort=()=>no(Error('Device storage changed or unavailable. Reopen the vault before trying again.'))
 })
}
async function persist(next=session){
 const k=await C.localKey();
 await store('current',{k,device,box:await C.seal(k,{...next,high:Math.max(next.high||0,info?.version||0)},device.id)});
}
async function restore(){
 const v=await store('current');if(!v)return;
 device=v.device;session=await C.open(v.k,v.box,device.id);
 if(session.candidate)await finishRenewal()
}
async function finishRenewal(){
 const {candidate,...next}=session;
 try{
  await post(cloud,{op:'activate',uid:session.uid,id:device.id,token:candidate});
  next.token=candidate
 }catch(e){
  // Only an explicit rejection means the candidate cannot be used.
  // A transport error leaves both sealed on disk for retry.
  if(e.status!==401)throw e
 }
 await persist(next);session=next;
 if(session.token!==candidate)fail('Renewal expired or device removed. Reopen the vault to verify again.')
}
function theme(){return {palette:localStorage.getItem('layaider_theme_v2'),system:localStorage.getItem('layaider_theme_v2.system'),follow:localStorage.getItem('lc.follow'),remote:localStorage.getItem('layaider.remoteChecks')}}
function addEvent(action){state.events=[{action,at:Date.now(),id:device.id},...(state.events||[])].slice(0,75)}
async function save(action,op='save',more={}){
 addEvent(action);
 const data=await C.seal(await C.aes(C.dec(root)),state,info.uid+'/'+(info.version+1));
 try{
  info=await api(op,{data,...more});session.high=info.version;await persist()
 }catch(e){state=root=null;show();panel('Refresh required','Another device may have updated the vault. Reload before making more changes.').append(btn('Refresh',refresh));throw e}
}
async function init(){
 root=C.key();
 const name=pending?.name||device.name;
 state={members:{[device.id]:name},credentials:[],reports:{},events:[]};
 addEvent('Created vault');
 info=await api('init',{box:await C.wrap(root,info.uid,device),data:await C.seal(await C.aes(C.dec(root)),state,info.uid+'/1')});
 session.high=1;await persist()
}
async function unlock(){
 if(info.id!==device.id||info.uid!==session.uid)fail('Different account or device. Please sign in again.');
 if(info.version<(session.high||0))fail('This vault revision is older than your last verified copy.');
 if(!info.version){await init()}
 if(!info.box){state=root=null;return}
 root=await C.unwrap(info.box,info.uid,device);
 state=await C.open(await C.aes(C.dec(root)),info.data,info.uid+'/'+info.version);
 if(!state.members||!Array.isArray(state.credentials))fail('Unsupported vault format.');
 session.high=info.version;await persist()
}
async function refresh(){
 info=await api('read');await unlock();pending=null;
 if(!info.box)return waiting();
 if(!state.members[device.id]&&!info.due){
  state.members[device.id]=device.name;await save('Registered device')
 }
 render()
}
function startPage(){
 show();
 if(tab==='Devices')panel('Trusted devices','Sign in with email and your authenticator, then approve this device from a trusted one. Wi-Fi access alone gives no permissions. Local work remains available.');
 const s=panel('Optional encrypted account','Use an email link and an authenticator app. Local Git keeps working without an account. Cloud features are experimental. Test with disposable credentials first.');
 if(!service&&!android||!window.isSecureContext||!crypto.subtle){
  s.append(el('p','Open the installed Android app or this service on localhost or 127.0.0.1 to manage the vault.'));roadmap();return
 }
 s.append(btn('Sign in or create account',()=>signin(false),'primary'),btn('Lost access · request deletion',destroyPage));
 if(service)s.append(btn('Manage paired browsers',browsers));
 s.append(el('small','No account recovery. If you lose every trusted device and skip the optional backup key, your existing vault cannot be unlocked.'));roadmap()
}
function signin(again){
 show();const s=panel(again?'Verify this device again':'Sign in or create account','Only the requesting app receives the session. You may open the email in a different browser.');
 const email=field(s,'Email address','email',again?session.email:'');
 email.readOnly=again;
 const name=field(s,'Device label','text',again?device.name:android?'Android phone':'Desktop');
 name.readOnly=again;
 s.append(btn('Send email link',async()=>{
  if(!email.validity.valid||!email.value||!name.value.trim())fail('Enter your email address and a device label.');
  const response=await post(cloud,{op:'start',email:email.value.trim()});
  pending={...response,email:email.value.trim().toLowerCase(),name:name.value.trim().slice(0,60),again};checkEmail()
 },'primary'),btn('Back',()=>again&&state?render():again?launch():startPage()))
}
function checkEmail(){
 show();const s=panel('Confirm the link in your email','When prompted in that browser enter this request number. Do not share it. Valid for ten minutes.');
 s.append(el('code',pending.code),btn('I confirmed the email',async()=>{
  const p=await post(cloud,{op:'poll',id:pending.id,poll:pending.poll});
  if(!p.confirmed)fail('Email confirmation is still pending.');
  authCode(p.seed)
 },'primary'),btn('Start over',()=>signin(pending.again)))
}
function authCode(seed){
 show();const s=panel(seed?'Set up your authenticator':'Two-step verification','Use a six-digit time-based code. Never send a code or setup key to anyone.');
 if(seed){
  const uri='otpauth://totp/Layaider:'+encodeURIComponent(pending.email)+'?secret='+seed+'&issuer=Layaider&algorithm=SHA1&digits=6&period=30';
  const qr=new window.VaultQR(0,1);qr.addData(uri);qr.make();
  const canvas=el('canvas'),n=qr.getModuleCount();canvas.width=canvas.height=6*(n+8);
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='black';
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(qr.isDark(i,j))ctx.fillRect(24+j*6,24+i*6,6,6);
  s.append(canvas,el('small','Scan the QR in your authenticator or enter this setup key manually. No bypass codes or support resets.'),el('code',seed))
 }
 const entry=field(s,'Authenticator code');entry.inputMode='numeric';entry.maxLength=6;
 s.append(btn('Verify and continue',async()=>{
  if(!/^\d{6}$/.test(entry.value))fail('Enter six digits.');
  const p=pending, dev=p.again?device:{...await C.pair(),name:p.name};
  if(p.again){
   const reply=await post(cloud,{op:'renew',id:p.id,poll:p.poll,totp:entry.value,pub:dev.pub,previous:session.token});
   entry.value='';
   if(!reply.pending||reply.uid!==session.uid||reply.id!==dev.id||!reply.token)fail('The account service needs an update. Keep this device signed in.');
   const next={...session,candidate:reply.token};
   await persist(next);session=next;
   await finishRenewal();tab='Security';return refresh()
  }
  const reply=await post(cloud,{op:'login',id:p.id,poll:p.poll,totp:entry.value,pub:dev.pub});
  entry.value='';device=dev;session={uid:reply.uid,token:reply.token,email:p.email,high:0};info=reply;
  await persist();show();await unlock();pending=null;
  if(!state)return waiting();
  tab=reply.initial?'Security':'Overview';render()
 },'primary'),btn('Start over',()=>signin(pending.again)))
}
function waiting(){
 show();const s=panel('Signed in · vault locked','On a trusted device open Account & devices → Devices → Refresh. Compare the fingerprint below before approving this device.');
 s.append(el('code',fp(device.id)),btn('Check approval',refresh,'primary'));
 if(info.backup){
  const input=field(s,'Optional vault backup key','password');
  s.append(btn('Unlock on this device',async()=>{
   const b=await C.backup(input.value.trim(),info.uid);
   const k=await C.open(b.key,info.backup,info.uid+'/backup');input.value='';
   await api('join',{proof:b.proof,box:await C.wrap(k,info.uid,device)});await refresh()
  }))
 }
 if(info.due)s.append(el('p','Deletion pending · '+fmt(info.due)));
 else s.append(btn('Lost every vault key · erase and start over',()=>erase('reset'),'danger'));
 s.append(btn('Verify again',()=>signin(true)),btn('Remove local session',forget))
}
function displayKey(title,key,desc){
 show();const p=panel(title,desc);p.append(el('code',key),btn('I stored this safely',()=>render(),'primary'))
}
async function securityCode(type){
 const code=C.key(),backup=type==='backup';
 if(!confirmText('Replace any previous '+(backup?'vault backup key':'destruction code')+'? Store this separately from your email.'))return;
 if(backup){
  const k=await C.backup(code,info.uid);
  info=await api('backup',{box:await C.seal(k.key,root,info.uid+'/backup'),proof:k.proof})
 }else info=await api('eraseCode',{digest:await C.digest(code)});
 displayKey(backup?'Save your vault backup key':'Save your destruction code',code,backup?
 'Shown once. Unlocks encrypted vault data after email and authenticator verification. Cannot reset sign-in.':'Shown once. Can request account deletion without signing in. Cannot reveal data. Keep it separate from the backup key.')
}
function destroyPage(){
 show();const s=panel('Deletion only','Anyone with this code can request deletion. No data is revealed. A trusted device can cancel within 72 hours. Local repositories and GitHub credentials at GitHub are unaffected.');
 const email=field(s,'Account email','email'),code=field(s,'Destruction code','password');
 s.append(btn('Request permanent deletion',async()=>{
  if(prompt('Permanently erase the cloud account after 72 hours? Type ERASE.')!=='ERASE')return;
  const r=await post(cloud,{op:'destroy',email:email.value,code:code.value.trim()});startPage();say('Deletion due '+fmt(r.due))
 },'danger'),btn('Back',startPage))
}
async function erase(op){
 if(prompt('Permanently delete all cloud credentials, account and device registrations in 72 hours? Type ERASE. GitHub and working folders stay unchanged.')!=='ERASE')return;
 info=await api(op,{confirm:'ERASE'});state?render():waiting()
}
async function forget(){
 if(!confirmText('Remove this device key and session? If it is your last device you need a saved backup key to unlock again. Local GitHub tokens remain on this device.'))return;
 let confirmed=false;
 try{if(navigator.onLine!==false)confirmed=(await api('signout')).ok===true}catch{}

 if(session&&device){localStorage.removeItem(scheduleKey());localStorage.removeItem(scheduleKey()+'.last')}
 try{await store('current',null)}finally{clear();startPage()}
 say(confirmed?'Local key removed. Cloud sign-out confirmed.':'Local key removed. Cloud sign-out unconfirmed. Check Devices from another trusted session and remove this registration if it remains.')
}
function security(){
 const s=panel('No account recovery','New devices require email and your authenticator. Device approval or a saved backup key unlocks existing data. Security changes need fresh verification within five minutes.');
 s.append(btn('Verify email and authenticator again',()=>signin(true),'primary'),
 btn((info.backup?'Replace':'Create')+' optional backup key',()=>securityCode('backup')),
 btn((info.hasDestroy?'Replace':'Create')+' destruction code',()=>securityCode('eraseCode')),
 btn((info.inactive?'Disable':'Enable')+' inactivity deletion',async()=>{
  if(!confirmText(info.inactive?'Disable automatic deletion?':'After 24 months without activity, allow deletion after a 30-day email notice?'))return;
  info=await api('retention',{enabled:!info.inactive});render()
 }));
 panel('Remove cloud account','A 72-hour cancellation window applies. Encrypted database backups can remain for the provider retention period. Offline copies and GitHub tokens must be removed separately.').append(btn('Schedule permanent deletion',()=>erase('delete'),'danger'))
}
async function browsers(){
 show('Paired browsers');
 panel('Local Windows service','These pairings are independent of your cloud account. Removing one stops future launch tickets. Close any already open dashboard separately.').append(btn('Back',()=>state?render():startPage()));
 const r=await post('/desktop/browsers',{});
 for(const v of r.items){
  const p=panel(v.label,v.created?'Paired '+fmt(v.created*1000):'Earlier installation');
  p.append(row(btn('Rename',async()=>{
   const label=prompt('Browser profile name',v.label);if(label?.trim()){await post('/desktop/browsers',{id:v.id,label});await browsers()}
  }),btn('Remove',async()=>{if(confirmText('Unpair '+v.label+'?')){await post('/desktop/browsers',{id:v.id,remove:true});await browsers()}},'danger')))
 }
 if(!r.items.length)panel('No browsers paired','Use Desktop setup to issue a new pairing code.')
}
function devices(){
 panel('Trusted devices','Approval gives access to this account’s encrypted vault. Sharing a network grants no access. LAN discovery and direct Git transfers are off.').append(row(btn('Repository reports',()=>{tab='Repositories';render()}),btn('Share repository status',()=>publishReport())));

 panel('This device · '+device.name,'Only approve a request when its fingerprint matches the other screen.').append(el('code',fp(device.id)));
 for(const d of info.devices){
  if(d.id===device.id)continue;
  const name=state.members[d.id],s=panel(name||'New device',fmt(d.created)+' · '+(d.trusted?'Key granted':'Awaiting approval'));
  s.append(el('code',fp(d.id)));
  if(!d.trusted)s.append(btn('Approve matching device',async()=>{
   if(prompt('Enter the first eight fingerprint characters from the new device, without spaces.')!==d.id.slice(0,8))return;
   info=await api('approve',{box:await C.wrap(root,info.uid,d),target:d.id});await refresh()
  },'primary'));
  s.append(btn('Revoke & rotate vault key',async()=>{
   if(!confirmText('Remove this device, discard all pending approvals and revoke your backup key? Set up a new backup afterwards. Previously copied tokens must also be revoked on GitHub.'))return;
   const next=C.key(),boxes={};
   for(const other of info.devices.filter(x=>x.id!==d.id&&x.trusted)){
    if(!state.members[other.id])fail('Wait for the other device to finish setup or revoke it first.');
    boxes[other.id]=await C.wrap(next,info.uid,other)
   }
   delete state.members[d.id];delete state.reports[d.id];root=next;
   await save('Revoked a device and rotated vault key','rotate',{target:d.id,boxes});render()
  },'danger'))
 }
 if(service)panel('Windows pairing').append(btn('Manage local browsers',browsers))
}
async function connection(op,fields={}){
 if(!android)return post('/api/account-connection',{op,...fields});
 const {id,item}=fields;
 if(op==='list')return {items:await phone().call('accounts')};
 if(op==='export')return phone().call('vaultExport',{account:id});
 if(op==='verify')return phone().call('vaultVerify',item);
 if(op==='restore')return phone().call('saveAccount',{account:'',token:item.token,label:item.label,author:item.name,email:item.email,expectedId:item.githubId});
}
async function backupCredential(item){
 if(!item.login||!item.token||!item.githubId)fail('Missing verified GitHub identity.');
 const old=state.credentials.find(c=>c.githubId===item.githubId&&c.label===item.label);
 if(!confirmText((old?'Replace':'Add')+' encrypted token for @'+item.login+' · '+item.label+'? All trusted devices can decrypt it.'))return;
 if(old)Object.assign(old,item);else state.credentials.push({...item,ref:C.key()});
 await save('Saved a verified GitHub connection');render()
}
function credentials(){
 const s=panel('Encrypted GitHub connections','Only back up credentials you choose. All devices granted vault access can read them. Removing a cloud copy cannot revoke a token on GitHub.');
 s.append(row(btn('Choose a saved connection',async()=>{
  const {items}=await connection('list');
  if(!items.length)fail('No saved GitHub tokens on this host.');
  const p=panel('Choose one to verify and encrypt','Approval is required for each token.');
  for(const c of items)p.append(btn(c.label+' · '+(c.login||c.username||'Verify login'),async()=>backupCredential(await connection('export',{id:c.id}))));
  p.scrollIntoView()
 }),btn('Add token',()=>{
  const p=panel('Verify with GitHub','This device checks the identity directly with GitHub.');
  const label=field(p,'Label'),token=field(p,'GitHub token','password');
  p.append(btn('Verify and encrypt',async()=>{
   const item={label:label.value.trim(),token:token.value.trim()};token.value='';
   await backupCredential(await connection('verify',{item}))
  },'primary'));p.scrollIntoView()
 })));
 for(const c of state.credentials){
  const p=panel(c.label,'@'+c.login+' · GitHub ID '+c.githubId);
  p.append(row(btn('Restore here',async()=>{
   const label=prompt('Restore as a new local connection after verifying the GitHub identity. Choose a unique name.',c.label);
   if(!label?.trim())return;
   await connection('restore',{item:{...c,label:label.trim()}});say('Verified and saved locally. Choose the account for your repository in Connections.')
  },'primary'),btn('Remove cloud copy',async()=>{
   if(!confirmText('Remove '+c.label+' from all future vault syncs?'))return;
   state.credentials=state.credentials.filter(t=>t!==c);await save('Removed encrypted credential');render()
  },'danger')))
 }
}
async function repos(live){
 if(android)return phone().projects(live);
 let r=await post('/api/attention',{mode:live?'refresh':'local'});
 for(let i=0;live&&i<10&&r.repos.some(x=>x.checking);i++){
  await new Promise(ok=>setTimeout(ok,850));r=await post('/api/attention',{mode:'local'})
 }
 return r.repos
}
function describe(r){
 const s=[r.changes+' local changes'];
 if(r.conflict)s.push('conflicts');
 if(r.issue)s.push(r.issue);
 else if(r.checking||r.stale)s.push('remote status uncertain');
 else if(!r.tracked&&r.different!=null)s.push(r.different+' different',r.remoteOnly+' only on GitHub');
 else if(r.ahead!=null&&r.behind!=null)s.push(r.ahead+' ahead',r.behind+' behind');
 else s.push(r.action||'comparison unavailable');
 return s.join(' · ')
}
async function publishReport(automatic=false){
 if(!automatic&&!confirmText('Check GitHub and encrypt a report of linked working copies, branch names, account labels, commit IDs and counts? No files, local paths or local-only projects will be uploaded.'))return;
 const list=await repos(!automatic),accounts=(await connection('list')).items,rows=[];
 for(const r of list){
  if(r.localOnly||!r.slug)continue;
  const user=accounts.find(c=>c.id===r.account);
  rows.push({slug:r.slug,repoId:r.repoId||'',branch:r.remoteBranch||r.branch,localBranch:r.branch,head:r.head,remoteHead:r.remoteHead,
   account:user?.label||'',copy:await C.digest(info.uid+'/'+r.path),name:String(r.name||r.slug).split(/[\\/]/).pop(),report:describe(r),source:r.source,checked:r.checked})
 }
 state.reports[device.id]={rows,time:Date.now()};
 await save('Shared repository status · '+rows.length+' copies');if(!automatic)render()
}
async function visit(item,copy){
 const list=(await repos(false)).filter(r=>r.slug&&!r.localOnly);
 const matches=list.filter(x=>x.slug.toLowerCase()===item.slug.toLowerCase()&&(!x.repoId||!item.repoId||String(x.repoId)===String(item.repoId)));
 let r;
 if(copy)for(const x of matches){if(await C.digest(info.uid+'/'+x.path)===copy)r=x}
 else if(matches.length===1)r=matches[0];
 if(copy&&!r)fail('This folder changed. Refresh its report first.');
 if(matches.length>1&&!r){const p=panel('Select a copy here');for(const x of matches)p.append(btn(x.path,async()=>visit(item,await C.digest(info.uid+'/'+x.path))));return}
 if(!r&&list.some(x=>x.slug.toLowerCase()===item.slug.toLowerCase()))fail('Repository identity changed. Review the remote manually.');
 if(!r&&!confirmText('Open Clone here for '+item.slug+'? Check the branch, destination and GitHub login before downloading.'))return;
 close();
 if(android)return phone().visit(r?.name,item.slug,item.branch,r?.serverPath);
 if(r)return window.switchRepo(r.path,'sync');
 window.Harbour.chooseGithub('clone',null,null,item.slug)
}
function scheduleKey(){return 'lv.period.'+session.uid+'.'+device.id}
function scheduleControls(){
 const s=panel('Refresh schedule','Optional scheduled reports share local status and the last known tracking data while this dashboard is visible. Use Check GitHub for a live comparison.');
 const menu=row();
 for(const minutes of [0,15,30,60]){
  const b=btn(minutes?minutes+' min':'Manual',()=>{
   if(minutes&&!confirmText('Periodically share encrypted local status while this dashboard is visible? GitHub will not be contacted.'))return;
   localStorage.setItem(scheduleKey(),String(minutes));localStorage.setItem(scheduleKey()+'.last','0');render()
  });
  b.setAttribute('aria-pressed',String(Number(localStorage.getItem(scheduleKey()))===minutes));menu.append(b)
 }
 s.append(menu)
}
let updating=false;
async function timedReport(){
 if(busy||updating||dialog.open||document.hidden||!navigator.onLine||(!android&&!service))return;
 updating=true;
 try{
  await restore();if(!session)return;
  const id=scheduleKey(),minutes=Number(localStorage.getItem(id));
  if(![15,30,60].includes(minutes)||Date.now()-Number(localStorage.getItem(id+'.last'))<minutes*60000)return;
  localStorage.setItem(id+'.last',String(Date.now()));
  info=await api('read');if(!info.box||info.due)return;
  await unlock();if(!state||!state.members[device.id])return;
  await window.LayaActivity.track('Sharing device status',()=>publishReport(true),{type:'Scheduled reports',quiet:true});
 }catch{ /* Keep the old report and its timestamp. No automatic conflict overwrite. */ }
 finally{clear();updating=false}
}
setInterval(()=>{if(!document.hidden&&db)timedReport()},60000);
if((service||android)&&crypto.subtle)setTimeout(timedReport,6000);
function projects(){
 panel('Repository catalogue','Reports are snapshots. Refresh on each device after working. Local-only repositories are excluded. An offline copy can have newer changes.').append(btn('Check GitHub & share this device’s status',publishReport,'primary'));
 scheduleControls();
 const groups=new Map();
 for(const [id,data] of Object.entries(state.reports)){
  for(const r of data.rows){
   const k=r.repoId||r.slug.toLowerCase();if(!groups.has(k))groups.set(k,[]);
   groups.get(k).push({...r,id,time:data.time})
  }
 }
 const q=field(main,'Filter repository or branch');
 for(const group of groups.values()){
  const s=panel(group[0].slug,group.length+' reported copies');
  for(const r of group){
   const mine=r.id===device.id;
   s.append(el('h3',(mine?'Here':state.members[r.id]||'Other device')+' · '+r.name+' / '+r.branch),
    el('p',r.report),el('small','Scanned '+fmt(r.time)+' · '+(Date.now()-r.time>15*60000?'Stale report · ':'')+(r.source||'Local')+' · GitHub check '+fmt((r.checked||0)*1000)),
    el('small',[r.account,r.localBranch?'Local '+r.localBranch:'',r.head?'Local '+r.head.slice(0,9):'',r.remoteHead?'Remote '+r.remoteHead.slice(0,9):''].filter(Boolean).join(' · ')),
    btn(mine?'Open Sync here':'Find local copy or clone here',()=>visit(r,mine?r.copy:null)))
  }
 }
 q.oninput=()=>main.querySelectorAll('section:not(:first-child)').forEach(x=>x.style.display=x.textContent.toLowerCase().includes(q.value.toLowerCase())?'':'none');
 roadmap()
}
function roadmap(){
 panel('Device transfers · Planned','Direct Git transfers are on the roadmap. Publish work from the source device to GitHub, then preview a pull or clone here. Uncommitted files stay on the source device. Integrated provider sign-in is planned separately.')
}
function overview(){
 panel(device.name,session.email+' · '+info.devices.filter(x=>x.trusted).length+' trusted devices · '+state.credentials.length+' encrypted connections · revision '+info.version)
 .append(row(btn('Refresh vault',refresh),btn('Share repository status',()=>{tab='Repositories';return publishReport()},'primary')));
 const pref=panel('Appearance','Save your current theme, custom colours, navigation and remote-check preferences. This does not change local repository paths.');
 pref.append(btn('Back up appearance',async()=>{state.theme=theme();await save('Saved appearance');say('Appearance saved.')}));
 if(state.theme)pref.append(btn('Apply saved appearance',()=>{
  if(!confirmText('Apply saved colours, navigation and GitHub check preferences and reload? Save any open edits first.'))return;
  for(const [k,v] of [['layaider_theme_v2',state.theme.palette],['layaider_theme_v2.system',state.theme.system],['lc.follow',state.theme.follow],['layaider.remoteChecks',state.theme.remote]])v==null?localStorage.removeItem(k):localStorage.setItem(k,v);
  location.reload()
 }));
 const log=panel('Vault activity','Latest 75 encrypted entries');
 const q=field(log,'Find an action'),list=el('div');log.append(list);
 q.oninput=()=>list.replaceChildren(...state.events.filter(x=>x.action.toLowerCase().includes(q.value.toLowerCase())).map(x=>el('small',fmt(x.at)+' · '+(state.members[x.id]||'Removed device')+' · '+x.action)));
 q.oninput();roadmap()
}
function render(){
 show();const nav=row();
 for(const label of ['Overview','Devices','Repositories','Credentials','Security']){
  const item=btn(label,()=>{tab=label;render()});item.setAttribute('aria-pressed',String(tab===label));nav.append(item)
 }
 main.append(row(btn('Refresh',refresh),btn('Sign out & remove local key',forget)),nav);
 if(info.due){
  panel('Deletion pending · '+fmt(info.due),'Cloud writes are paused. Confirm both factors before cancellation.').append(btn('Verify again',()=>signin(true)),btn('Cancel deletion',async()=>{info=await api('cancel');render()}));return
 }
 if(info.devices.some(x=>!x.trusted))panel('Device awaiting approval','Check Devices before approving. Only accept matching fingerprints.');
 ({Overview:overview,Devices:devices,Repositories:projects,Credentials:credentials,Security:security})[tab]()
}
async function launch(){
 clear();show();if(!dialog.open)dialog.showModal();
 if(!android&&!service)return startPage();
 try{await restore()}catch(e){
  panel('Device session needs attention','Reconnect and retry to finish verification. Keep your local key.').append(btn('Retry',launch),btn('Remove local session',forget));
  throw e
 }
 if(!session)return startPage();
 const p=panel('Checking this device','Sign in again if the session expired. Local repositories remain available offline.');
 p.append(btn('Verify again',()=>signin(true)),btn('Remove local session',forget));
 await refresh()
}
document.addEventListener('click',e=>{
 if(e.target.closest('[data-vault]')){
  const target=e.target.closest('[data-vault]').dataset.vault;
  tab=['Devices','Repositories','Security'].includes(target)?target:'Overview';
  e.preventDefault();
  if(updating){if(!dialog.open){show();dialog.showModal();panel('Comparing repositories','The automatic check is finishing. Your vault will open shortly.')}
   const timer=setInterval(()=>{if(!updating){clearInterval(timer);if(dialog.open)work(launch)}},400);return}
  work(launch)
 }
});
})();
