'use strict';
const $ = id => document.getElementById(id);
const statusText = text => { $('state').textContent = text; };
const repo = 'layaiderdev/Layaider';
let installEvent, activeTab = 'status', pulse, waiting, attempt = 0;
function palette(theme){
  const peer = $('dashboard');
  if(peer.hasAttribute('src'))peer.contentWindow.postMessage({type:'layaider-palette',theme},new URL(peer.src).origin);
}
window.addEventListener('message',e=>{
  const peer=$('dashboard');
  if(!peer.hasAttribute('src')||e.source!==peer.contentWindow||e.origin!==new URL(peer.src).origin)return;
  if(e.data?.type==='layaider-stopped'){
    setSession(false);
    statusText('Desktop server stopped. Use Start server for this window to reconnect.');
    $('wake').focus();
    return;
  }
  if(e.data?.type==='layaider-restarted'){
    connect(activeTab);
    return;
  }
  if(e.data?.type==='layaider-palette-change'){
    try {HarbourColours.apply(e.data.theme);} catch {}
    return;
  }
  if(e.data?.type!=='layaider-ready')return;
  clearTimeout(waiting);
  $('session-state').textContent='Connected to this PC · port '+new URL(peer.src).port;
  palette(HarbourColours.snapshot('Desktop'));
});
const key = 'layaider-desktop-pair-v1';
window.DesktopPalette = {
  changed:palette,
  named:async(route,body)=>{
    const store='layaider-desktop-themes';
    let themes=JSON.parse(localStorage.getItem(store)||'[]');
    if(body){
      themes=themes.filter(t=>t.name!==body.name);
      if(body.op==='save'){HarbourColours.check(body);themes.push(body);}
      localStorage.setItem(store,JSON.stringify(themes));
    }
    if(route){const name=new URL(route,location.origin).searchParams.get('name');return {theme:themes.find(t=>t.name===name)};}
    return {themes};
  }
};
// The PC stores a verifier. Only this browser profile can reopen its pairing.
function transaction(mode,action){
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('layaider-pairing',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('secrets');
    open.onerror=open.onblocked=()=>reject(Error('Pairing storage unavailable.'));
    open.onsuccess=()=>{
      const db=open.result;
      try{
        const tx=db.transaction('secrets',mode), req=action(tx.objectStore('secrets'));
        tx.oncomplete=()=>resolve(req.result);
        tx.onabort=tx.onerror=()=>reject(Error('Could not access browser storage.'));
      }catch(e){reject(e);}finally{db.close();}
    };
  });
}
const binding=port=>new TextEncoder().encode('layaider-pair-v1|127.0.0.1|'+port);
async function protect({port,token}){
  if(!Number.isInteger(port)||port<1||port>65535||!token)throw Error('Invalid pairing.');
  const secret=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:binding(port)},secret,new TextEncoder().encode(token));
  await transaction('readwrite',s=>s.put({port,secret,iv,encrypted},'pc'));
}
async function saved(){
  const data=await transaction('readonly',s=>s.get('pc'));
  if(!data)return null;
  const {port,secret,iv,encrypted}=data;
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:binding(port)},secret,encrypted);
  return {port,token:new TextDecoder().decode(plain)};
}
function pairButtons(port){
  $('wake').hidden=$('forget').hidden=!port;
  if(port)$('pair').elements.port.value=port;
}
function storageError(){
  statusText('Cannot open encrypted pairing. Allow browser storage on this site, then pair again.');
  pairForm();
}
async function restorePair(){
  const legacy=localStorage.getItem(key);
  if(legacy){
    try{await protect(JSON.parse(legacy));}finally{localStorage.removeItem(key);}
  }
  pairButtons((await saved())?.port);
}
function setSession(on){
  $('home').hidden = on;
  $('session').hidden = !on;
  clearInterval(pulse);clearTimeout(waiting);
  if(!on){$('dashboard').removeAttribute('src');attempt++;}
}
function pairForm(){ $('pair-box').open = true; $('pair-box').scrollIntoView({block:'center'}); }
async function post(port, route, value){
  const response = await fetch('http://127.0.0.1:' + port + '/desktop/' + route,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({value}),
    mode:'cors',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(5000)});
  if(!response.ok){const err=new Error('The pairing has expired or the code is incorrect. Request a new code.');err.status=response.status;throw err;}
  return response.json();
}
async function describe(error){
  if(error.status)return error.message;
  for(const name of ['loopback-network','local-network-access']){
    try{if((await navigator.permissions.query({name})).state==='denied')return 'Chrome blocked access to this PC. Allow the local connection in site settings, then reconnect.';}catch{}
  }
  return 'Could not reach the desktop server. Check that it is running, verify its port and allow Chrome access to this PC. You can also open the separate window.';
}
async function connect(tab = 'status'){
  activeTab = tab;
  const connection = await saved().catch(storageError);
  if(connection===undefined)return;
  if(!connection){statusText('Get a pairing code from the desktop installer to open this tool here.');pairForm();return;}
  const request = ++attempt;
  statusText('Connecting to this PC…');
  try{
    const {ticket} = await post(connection.port,'ticket',connection.token);
    if(request!==attempt)return;
    setSession(true);
    $('session-state').textContent='Opening dashboard…';
    waiting=setTimeout(()=>{setSession(false);statusText('The dashboard could not open inside Chrome. Allow access to this PC, or use Start in a separate window.');},15000);
    $('dashboard').src='http://127.0.0.1:'+connection.port+'/?desktopTicket='+encodeURIComponent(ticket)+'#'+tab;
    pulse=setInterval(async()=>{
      try{if(!document.hidden)await post(connection.port,'status',connection.token);}
      catch(e){if(request!==attempt)return;setSession(false);statusText(await describe(e));}
    },20000);
  }catch(e){if(request!==attempt)return;statusText(await describe(e));pairForm();}
}
$('theme').onclick=()=>window.HarbourColours.open();
$('back').onclick=()=>{setSession(false);statusText('Disconnected from this view. The server is still running.');};
$('connect').onclick=()=>connect();
$('wake').onclick=async()=>{
  const target=await saved().catch(storageError); if(!target)return;
  const request=++attempt;
  statusText('Waiting for Windows to start Layaider…');
  for(let i=0;i<12 && request===attempt;i++){
    await new Promise(done=>setTimeout(done,1000));
    try{await post(target.port,'status',target.token);if(request===attempt)await connect(activeTab);return;}
    catch(e){if(e.status){statusText(await describe(e));pairForm();return;}}
  }
  if(request===attempt)statusText('Start request timed out. Open Desktop setup to check the address and port.');
};
$('existing').onclick=()=>{$('address-box').open=true;$('address').elements.url.focus();};
$('address').elements.url.value=localStorage.getItem('layaider-server-url') || 'http://127.0.0.1:7070';
$('address').onsubmit=e=>{
  e.preventDefault();let u;
  try{u=new URL(e.target.elements.url.value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error();}
  catch{statusText('Enter an HTTP or HTTPS dashboard address.');return;}
  localStorage.setItem('layaider-server-url',u.href);window.open(u.href,'_blank','noopener,noreferrer');
};
const pairingReady=restorePair().catch(storageError);
$('forget').onclick=async()=>{
  await pairingReady;
  setSession(false);
  try{
    localStorage.removeItem(key);
    await transaction('readwrite',s=>s.delete('pc'));
    pairButtons(null);statusText('Browser connection forgotten.');
  }catch{storageError();}
};
$('pair').onsubmit=async e=>{
  e.preventDefault();const form=e.target, port=Number(form.elements.port.value);
  try{
    const {token}=await post(port,'pair',form.elements.code.value.trim());
    form.elements.code.value='';
    await pairingReady;
    try{await protect({port,token});}catch{return storageError();}
    pairButtons(port);
    await connect(activeTab);
  }catch(error){statusText(await describe(error));}
};
for(const tool of document.querySelectorAll('[data-tool]'))tool.onclick=()=>{
  $('tool-note').textContent=tool.dataset.tool==='live'?'Aider needs a running desktop server, an Aider installation and a configured blueprint.':'Connect your desktop server to work on repositories in its workspace.';
  connect(tool.dataset.tool);
};
function installedLabel(){
  $('install').disabled=true;
  $('install').textContent='Installed';
  $('install-note').textContent='Layaider Desktop · use your app launcher to reopen this dashboard.';
}
window.addEventListener('beforeinstallprompt',e=>{
  e.preventDefault();installEvent=e;
  $('install').disabled=false;
  $('install').textContent='Install Layaider';
  $('install-note').textContent='Available on this device · recommended for quick access and offline browsing.';
});
window.addEventListener('appinstalled',()=>{installEvent=null;installedLabel();});
$('install').onclick=async()=>{
  if(!installEvent){$('install-note').textContent='In Chrome, check the address bar or menu for Install Layaider. If it is already installed, open it from your apps.';return;}
  const event=installEvent;installEvent=null;
  try{
    await event.prompt();
    const {outcome}=await event.userChoice;
    if(outcome==='accepted')installedLabel();
    else $('install-note').textContent='You can install later from the Chrome menu.';
  }catch{$('install-note').textContent='Try the install option in the Chrome menu.';}
};
if(matchMedia('(display-mode: standalone)').matches)installedLabel();
async function downloads(){
  try{
    const r=await fetch('https://api.github.com/repos/'+repo+'/releases/latest',{signal:AbortSignal.timeout(5000)});
    if(!r.ok)return;
    const release=await r.json(),tag=release.tag_name;
    if(release.draft||release.prerelease||!/^v\d{4}\.\d{2}\.\d{2}\.\d+$/.test(tag))return;
    const name='Layaider-Windows-x64-'+tag+'.exe';
    if(release.assets.some(a=>a.name===name)){
      $('download').href='https://github.com/'+repo+'/releases/download/'+tag+'/'+name;
      $('download').textContent='Download Windows installer';
      $('release-note').textContent='Unsigned Windows x64 installer · '+tag;
    }else $('release-note').textContent='This stable release has no Windows installer yet.';
  }catch{}
}
downloads();
$('browse').onclick=async()=>{
  if(!window.showDirectoryPicker){$('tool-note').textContent='Folder browsing needs desktop Chrome or Edge.';return;}
  try{
    const root=await showDirectoryPicker({mode:'read'});
    async function list(dir,parents){
      const files=$('files');files.replaceChildren();$('tool-note').textContent=[...parents,dir].map(x=>x.name).join(' / ');
      const entries=[];for await(const item of dir.values())if(item.name!=='.git')entries.push(item);
      const add=(label,fn)=>{const b=document.createElement('button');b.textContent=label;b.onclick=()=>Promise.resolve(fn()).catch(e=>{$('tool-note').textContent=e.message;});files.append(b);};
      if(parents.length)add('← Up',()=>list(parents.at(-1),parents.slice(0,-1)));
      for(const item of entries.sort((a,b)=>a.kind.localeCompare(b.kind)||a.name.localeCompare(b.name))){
        add(item.name+(item.kind==='directory'?'/':''),async()=>{
          if(item.kind==='directory')return list(item,[...parents,dir]);
          const f=await item.getFile(),text=await f.slice(0,65536).text();
          files.querySelector('pre')?.remove();const pre=document.createElement('pre');
          pre.textContent=text.includes('\u0000')?'Binary file · '+f.size+' bytes':text+(f.size>65536?'\n… preview limited to 64 KiB':'');files.append(pre);
        });
      }
    }
    await list(root,[]);
  }catch(e){if(e.name!=='AbortError')$('tool-note').textContent=e.message;}
};
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).catch(()=>{
  const warning=document.createElement('small');
  warning.className='note';
  warning.textContent='Offline caching is unavailable. Keep an internet connection to open this page.';
  $('install-note').after(warning);
});
