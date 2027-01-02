'use strict';
const $ = id => document.getElementById(id);
function siteNotice(node,text){
  node.textContent=text;
  const shortcuts=[];
  const link=(label,selector)=>shortcuts.push([label,document.querySelector(selector)]);
  if(/pair(?:ing code| your pc| again)|connect this pc/i.test(text)){
    link('Get pairing code','[href="layaider://pair"]');link('Enter code','#pair [name=code]');
  }
  if(/verify its port|check the address and port|desktop setup/i.test(text)){
    link('Desktop setup','[href="layaider://settings"]');link('Desktop port','#pair [name=port]');
  }
  if(/use start server|check that it is running/i.test(text))link('Start server','#wake');
  if(/separate window/i.test(text))link('Separate window','[href="layaider://start"]');
  if(/then reconnect/i.test(text))link('Reconnect','#connect');
  if(/enter an http/i.test(text))link('Server address','#address input');
  if(/select (?:the|a project) folder|choose a smaller|open a local folder/i.test(text))link('Open folder','#folder');
  if(/new offline project|create a browser project/i.test(text))link('New offline project','#scratch');
  if(/recent projects/i.test(text))link('Recent projects','#resume');
  if(/save a snapshot/i.test(text)){
    if($('workspace').hidden){link('Open folder','#folder');link('New project','#scratch')}
    else link('Save snapshot','#checkpoint');
  }
  LayaGuidance.local(node,shortcuts);
}
const statusText = text => siteNotice($('state'),text);
const repo = 'layaiderdev/Layaider';
let installEvent, activeTab = 'status', pulse, waiting, attempt = 0;
function palette(theme){
  const peer = $('dashboard');
  if(peer.hasAttribute('src'))peer.contentWindow.postMessage({type:'layaider-palette',theme},new URL(peer.src).origin);
}
window.addEventListener('message',e=>{
  const peer=$('dashboard');
  if(!peer.hasAttribute('src')||e.source!==peer.contentWindow||e.origin!==new URL(peer.src).origin)return;
  if(e.data?.type==='layaider-show-chrome-updates'){$('siteUpdate').click();return}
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
  window.dispatchEvent(new Event('chrome-state'));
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
  siteNotice($('tool-note'),tool.dataset.tool==='devices'?'Connect this PC to review signed-in devices. Sharing Wi-Fi alone grants no access.':tool.dataset.tool==='live'?'Aider needs a running desktop server, an Aider installation and a configured blueprint.':'Connect your desktop server to work on repositories in its workspace.');
  connect(tool.dataset.tool);
};
$('workspaceNav').onclick=async event=>{
  const key=event.target.closest('[data-section]')?.dataset.section;
  if(!key)return;
  const paired=await saved().catch(()=>null);
  if(key==='home')return $('home').scrollIntoView();
  if(paired)return connect(key);
  if(key==='repos'||key==='files'){
    $('localDesk').scrollIntoView({block:'start'});
    if(key==='repos')$('resume').click();
    else ($('workspace').hidden?$('folder'):$('filterLocal')).focus({preventScroll:true});
    return;
  }
  $('workspaceTools').scrollIntoView({block:'center'});
  if(key!=='tools'){
    siteNotice($('tool-note'),(key==='git'?'Git commits and branches':'GitHub transfers')+' require the desktop service. Pair your PC to work with Git. Offline projects support local files, snapshots, comparison and export.');
    $('pair-box').open=true;
  }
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
let downloading=false,releaseRetry=0,releaseCache;
async function downloads(manual=false){
  if(downloading)return;
  downloading=true;
  const key='la.stable.3';
  const job=window.LayaActivity.start('Checking Windows release',{page:manual,quiet:!manual});
  try{
    try{releaseCache=JSON.parse(localStorage.getItem(key))||releaseCache}catch{}
    if(releaseCache?.until>Date.now()){
      if(manual)$('release-note').textContent='GitHub paused checks until '+new Date(releaseCache.until).toLocaleTimeString();
      job.finish('Paused','GitHub cooldown');return;
    }
    let release=releaseCache?.release;
    if(!release||Date.now()-releaseCache.time>=(manual?60000:86400000)){
    const r=await fetch('https://api.github.com/repos/'+repo+'/releases/latest',{signal:AbortSignal.timeout(5000)});
    if(!r.ok){
      const wait=r.headers.get('Retry-After');
      const after=Number(wait)||Math.max(0,((Date.parse(wait)||0)-Date.now())/1000);
      const reset=r.headers.get('X-RateLimit-Remaining')==='0'?Number(r.headers.get('X-RateLimit-Reset'))*1000:0;
      const until=Math.max(reset||0,Date.now()+Math.max(60*2**Math.min(5,releaseRetry++),after)*1000);
      releaseCache={until};try{localStorage.setItem(key,JSON.stringify(releaseCache))}catch{}
      throw Error();
    }
    release=await r.json();releaseRetry=0;
    releaseCache={time:Date.now(),release:{tag_name:release.tag_name,draft:release.draft,prerelease:release.prerelease,assets:release.assets.map(x=>({name:x.name}))}};
    try{localStorage.setItem(key,JSON.stringify(releaseCache))}catch{}
    }
    const tag=release.tag_name;
    if(release.draft||release.prerelease||!/^v\d{4}\.\d{2}\.\d{2}\.\d+$/.test(tag))return;
    window.dispatchEvent(new CustomEvent('chrome-release',{detail:tag}));
    const name='Layaider-Windows-x64-'+tag+'.exe';
    if(release.assets.some(a=>a.name===name)){
      $('download').href='https://github.com/'+repo+'/releases/download/'+tag+'/'+name;
      $('download').textContent='Download Windows installer';
      $('release-note').textContent='Unsigned Windows x64 installer · '+tag;
    }else $('release-note').textContent='This stable release has no Windows installer yet.';
  }catch{job.finish('Failed','Release unavailable.');if(manual)$('release-note').textContent='Release check unavailable. Try again later.'}
  finally{job.finish();downloading=false}
}
// Local projects never send handles, paths or file contents to a server.
(()=>{
 const lc=window.LayaControls,area=$('localText'),info=$('localStatus');
 let project,files=new Map(),openPath='',initial='',busy=false;
 const dirty=()=>openPath&&area.value!==initial;
 const leave=()=>!dirty()||confirm('Discard unsaved edits to '+openPath+'?');
 const report=s=>siteNotice(info,s);
 siteNotice(info,info.textContent);
 addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue=true}});
 async function run(fn){
  if(busy)return;
  busy=true;$('localDesk').inert=true;
  try{await LayaActivity.track('Local project',fn,{page:true})}catch(e){if(e.name!=='AbortError'){report(e.message);if(document.querySelector('dialog[open]'))alert(e.message)}}
  finally{busy=false;$('localDesk').inert=false}
 }
 function db(fn,write=false){
  return new Promise((resolve,reject)=>{
   const op=indexedDB.open('Layaider.local.projects.1',1);
   op.onupgradeneeded=()=>op.result.createObjectStore('projects',{keyPath:'id'});
   op.onerror=()=>reject(op.error);
   op.onsuccess=()=>{
    const tx=op.result.transaction('projects',write?'readwrite':'readonly');
    let req;
    tx.oncomplete=()=>{op.result.close();resolve(req?.result)};
    tx.onabort=()=>{op.result.close();reject(tx.error||Error('Another window changed this project. Reopen it first.'))};
    try{req=fn(tx.objectStore('projects'),tx)}catch(e){tx.abort();reject(e)}
   };
  });
 }
 async function persist(extra={}){
  const p=project,next={...p,...extra,rev:crypto.randomUUID(),time:Date.now()};
  await db((s,tx)=>{const get=s.get(p.id);get.onsuccess=()=>{if(get.result?.rev!==p.rev)tx.abort();else s.put(next)}},true);
  project=next;
 }
 const allowed=name=>!!name&&name.length<=180&&!/^(?:\.|node_modules$|dist$|build$|__pycache__$|credentials$|keys\.list$|config\.json$|id_rsa|id_ed25519|con$|nul$|aux$|prn$)/i.test(name)&&!/[\\/:*?"<>|\x00-\x1f]|[. ]$|\.(env|pem|key|jks|p12|pfx|keystore)$/i.test(name);
 const read=async file=>{
  if(file.size>1024*1024)throw Error('File exceeds the 1 MiB text limit.');
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
  if(text.includes('\0'))throw Error('Binary file.');
  return text;
 };
 async function scan(){
  const next=new Map();let omitted=0,total=0,entries=0;
  async function walk(dir,prefix='',depth=0){
   for await(const child of dir.values()){
    if(++entries>5000)throw Error('Choose a smaller project folder (maximum 5,000 entries).');
    if(!allowed(child.name)){omitted++;continue}
    const path=prefix+child.name;
    if(child.kind==='directory'){if(depth>=20){omitted++;continue}await walk(child,path+'/',depth+1);continue}
    let text;
    try{text=await read(await child.getFile())}catch(e){if(e.name==='NotAllowedError')throw e;omitted++;continue}
    if((total+=text.length)>8000000||next.size>=1000)throw Error('Choose a smaller folder (1,000 text files or 8 million characters).');
    next.set(path,{text,handle:child});
   }
  }
  if(project.root)await walk(project.root);
  else for(const [path,text] of project.docs)next.set(path,{text});
  files=next;
  $('workspace').hidden=false;$('projectName').textContent=project.name+' · '+(project.root?'Linked folder':'Browser only');
  view(next.has(openPath)?openPath:'');draw();report(files.size+' text files · '+omitted+' skipped (hidden, protected, binary or large). Current folder contents only. Git ignore rules are not applied.');
 }
 function view(path){
   openPath=path;
   $('fileName').textContent=path||'Select a file';
   area.hidden=$('writeLocal').hidden=$('exportLocal').hidden=!path;
   area.value=files.get(path)?.text||'';initial=area.value;
   if(path)lc.editorTools(area);
   if(area.previousElementSibling?.classList.contains('lc-editor'))area.previousElementSibling.hidden=!path;
 }
 function draw(){
  const list=$('localList');list.replaceChildren();
  for(const path of [...files.keys()].sort()){
   if(!path.toLowerCase().includes($('filterLocal').value.toLowerCase()))continue;
   const b=document.createElement('button');
   b.textContent=path;b.onclick=()=>{if(path!==openPath&&leave())view(path)};list.append(b);
  }
 }
 function snapshot(label){
  return {label,time:Date.now(),data:new Map([...files].map(([k,v])=>[k,v.text]))};
 }
 async function save(path,text,create=false){
   if(new Blob([text]).size>1048576)throw Error('Save up to 1 MiB of UTF-8 text.');
   const prev=files.get(path);
   if(!create&&!prev)throw Error('Refresh and select a working file first.');
   let handle=prev?.handle;
   const backups=[snapshot('Before saving '+path),...(project.backups||[])].slice(0,5);
   if(project.root){
    if(await project.root.requestPermission({mode:'readwrite'})!=='granted')throw Error('Write access is required to save to this folder.');
    if(!create){
     const rel=await project.root.resolve(handle);
     if(rel?.join('/')!==path||await read(await handle.getFile())!==prev.text)throw Error('File changed on disk. Download your draft before refreshing.');
    }else{
     try{await project.root.getFileHandle(path);throw Error('File exists. Choose another name.')}catch(e){if(e.name!=='NotFoundError')throw e}
    }
    await persist({backups});
    if(create)handle=await project.root.getFileHandle(path,{create:true});
    const writer=await handle.createWritable();
    try{
      if(await read(await handle.getFile())!==(prev?.text??''))throw Error('File changed on disk. Save cancelled.');
      await writer.write(text);await writer.close();
    }catch(e){await writer.abort().catch(()=>{});throw e}
   }else{
     const docs=new Map(project.docs);docs.set(path,text);
     await persist({docs,backups});
   }
   files.set(path,{text,handle});view(path);draw();report('Saved '+path+' · previous state in Compare.');
 }
 async function activate(p){
   if(p.root&&await p.root.requestPermission({mode:'read'})!=='granted')throw Error('Allow read access or select the folder again.');
   const previous=project;project=p;
   try{await persist();await scan()}catch(e){project=previous;throw e}
   $('localDesk').scrollIntoView({block:'start'});
 }
 const all=()=>db(s=>s.getAll());
 $('folder').onclick=$('browse').onclick=()=>run(async()=>{
   if(!leave())return;
   if(!window.showDirectoryPicker)throw Error('Use desktop Chrome to link a disk folder. New offline project works in this browser.');
   const root=await showDirectoryPicker({mode:'read',id:'layaider-projects'});
   if(!allowed(root.name))throw Error('Select a project folder outside hidden or protected directories.');
   for(const p of await all())if(p.root&&await root.isSameEntry(p.root))return activate(p);
   return activate({id:crypto.randomUUID(),name:root.name,root});
 });
 $('scratch').onclick=()=>run(async()=>{
   if(!leave())return;
   const name=prompt('Offline project name')?.trim();if(!name)return;
   await activate({id:crypto.randomUUID(),name,docs:new Map()});
 });
 $('resume').onclick=()=>run(async()=>{
   if(!leave())return;
   const rows=(await all()).sort((a,b)=>b.time-a.time),d=lc.pop('Recent projects','Saved in this Chrome profile',true);
   const body=d.querySelector('section');body.className='lc-profiles';
   if(!rows.length)siteNotice(body,'Open a local folder or create a browser project first.');
   for(const p of rows){
     const box=document.createElement('div');box.className='lc-bar';
     box.innerHTML=lc.button('open',p.name+' · '+(p.root?'Folder':'Browser'))+lc.button('forget',p.root?'Forget folder':'Delete browser copy');
     box.append(document.createTextNode(' · Saved '+new Date(p.time).toLocaleString()));
     if(!p.root){
       const exportButton=document.createElement('button');exportButton.textContent='Export JSON';
       exportButton.onclick=async e=>{
         e.stopPropagation();
         try{
           const current=await db(s=>s.get(p.id));
           if(!current)throw Error('This project has already been removed.');
           const data=JSON.stringify(current,(_,v)=>v instanceof Map?Array.from(v):v);
           const link=document.createElement('a');
           link.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
           link.download=p.name+'.layaider.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
         }catch(error){alert(error.message)}
       };box.append(exportButton);
     }
     box.onclick=e=>run(async()=>{
       if(e.target.dataset.lc==='open'){d.close();return activate(p)}
       if(e.target.dataset.lc==='forget'&&confirm('Remove '+p.name+' and its snapshots from this browser? Browser-only files will be lost. Disk files remain.')){
        try{
          await db((s,tx)=>{
            const get=s.get(p.id);
            get.onsuccess=()=>{
              if(!get.result||get.result.rev!==p.rev){tx.abort();return}
              s.delete(p.id)
            }
          },true);
        }catch(error){
          d.close();report('Removal stopped. '+error.message);alert('Removal stopped. Reopen Recent projects to check the latest version.');return
        }
        box.remove();if(p.id===project?.id)close();
       }
     });body.append(box);
   }
 });
 function close(){view('');project=null;files.clear();$('workspace').hidden=true;report('Project closed. Reopen it from Recent projects.')}
 $('closeLocal').onclick=()=>{if(leave())close()};
 $('scanLocal').onclick=()=>run(()=>leave()&&scan());
 $('newText').onclick=()=>run(async()=>{
  if(!leave())return;
  const name=prompt('New text file in the project root')?.trim();if(!name)return;
  if(!allowed(name)||files.has(name))throw Error('Choose a new, unprotected file name.');
  await save(name,'',true);area.focus();
 });
 $('writeLocal').onclick=()=>run(async()=>{
  if(!dirty())return report('No changes to save.');
  const old=files.get(openPath).text;
  if(/\r(?!\n)/.test(old)||(/\r\n/.test(old)&&/(^|[^\r])\n/.test(old)))throw Error('Mixed line endings. Download a copy to avoid overwriting.');
  await save(openPath,old.includes('\r\n')?area.value.replace(/\n/g,'\r\n'):area.value);
 });
 $('exportLocal').onclick=()=>{
   const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([dirty()?area.value:files.get(openPath).text],{type:'text/plain'}));link.download=openPath.split('/').at(-1);link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
 };
 $('filterLocal').oninput=draw;
 $('checkpoint').onclick=()=>run(async()=>{
   if(dirty())throw Error('Save the current file first.');
   const label=prompt('Snapshot name. Keeps the five most recent named snapshots.')?.trim();if(!label)return;
   await scan();await persist({history:[snapshot(label),...(project.history||[])].slice(0,5)});report('Snapshot saved · '+label);
 });
 $('reviewLocal').onclick=()=>run(async()=>{
   if(dirty())throw Error('Save the current file before comparing.');
   await scan();
   const refs=[...(project.history||[]),...(project.backups||[])];
   if(!refs.length)return report('Save a snapshot to start comparing.');
   const d=lc.pop('Compare snapshots',project.name+' · saved version on the left, working file on the right');
   const body=d.querySelector('section');
   body.innerHTML='<div class="lc-bar"><select aria-label="Snapshot"></select>'+lc.button('same','Show all files')+'</div><div class="lc-profiles"></div><div class="lc-side"></div>';
   const choose=body.querySelector('select'),list=body.querySelector('.lc-profiles'),side=body.querySelector('.lc-side');
   refs.forEach((v,i)=>choose.add(new Option(v.label+' · '+new Date(v.time).toLocaleString(),i)));
   let same=false;
   function compare(){
     list.replaceChildren();side.replaceChildren();const ref=refs[+choose.value];
     for(const path of new Set([...ref.data.keys(),...files.keys()])){
       const a=ref.data.get(path),b=files.get(path)?.text;
       if(!same&&a===b)continue;
       const row=document.createElement('div');row.className='lc-bar';
       const can=a!==undefined&&a!==b&&(b!==undefined||!path.includes('/'));
       row.innerHTML=lc.button('view',path+' · '+(a===b?'Same':a===undefined?'Added':b===undefined?'Missing':'Changed'))+(can?lc.button('restore','Restore'):'');
       row.onclick=e=>{
        if(e.target.dataset.lc==='restore')return run(async()=>{
         if(confirm('Restore '+path+' from '+ref.label+'?')){await save(path,a,b===undefined);d.close()}
        });
        side.replaceChildren();for(const text of [a,b]){const pre=document.createElement('pre');pre.textContent=text??'(absent)';side.append(pre)}side.scrollIntoView({block:'nearest'});
       };list.append(row);
     }
     if(!list.childElementCount)list.textContent='No differences.';
   }
   choose.onchange=compare;body.querySelector('button').onclick=e=>{same=!same;e.target.textContent=same?'Differences only':'Show all files';compare()};compare();
 });
 let reg,applying=false,latest='',failure='';
 const version='v'+document.documentElement.dataset.version;
 function state(){
  const notice=reg?.waiting?'Ready to install':latest&&latest.localeCompare(version,'en',{numeric:true})>0?'New release · awaiting Pages':'';
  const active=notice&&!LayaFlags.muted('chrome','Updates',latest||'next');
  const peer=$('dashboard');
  if(peer.hasAttribute('src'))peer.contentWindow.postMessage({type:'layaider-chrome-state',flag:!!active,version},new URL(peer.src).origin);
  $('siteUpdate').classList.toggle('flagged',!!active);
  $('siteUpdate').textContent=active?'Updates · 1':'Updates';
  return notice;
 }
 async function check(){
  if(!reg)return;
  try{await reg.update();failure=''}catch{failure='Offline or unable to reach Pages.'}state();
 }
 $('siteUpdate').onclick=()=>{
  const d=lc.pop('Chrome updates','Installed dashboard · '+version,true),body=d.querySelector('section');
  body.innerHTML='<p></p><div class="lc-bar">'+lc.button('check','Check now')+lc.button('apply','Apply and reload',true)+lc.button('manage','Reminders')+'</div>';
  function display(){
   body.querySelector('p').textContent='Chrome · '+version+' · GitHub '+(latest||'unavailable')+' · '+(failure||state()||(reg?.installing?'Caching…':reg?'No waiting update':'Offline cache unavailable'));
   body.querySelector('[data-lc=apply]').disabled=!reg?.waiting;
  }
  display();const timer=setInterval(display,700);d.addEventListener('close',()=>clearInterval(timer));
  body.onclick=async e=>{
   const a=e.target.dataset.lc;
   if(a==='check'){await Promise.all([check(),downloads(true)]);display()}
   if(a==='manage')LayaFlags.manage('chrome','Chrome dashboard',['Updates'],state,latest||'next');
   if(a==='apply'&&reg?.waiting&&leave()){applying=true;reg.waiting.postMessage('apply-update')}
  };
 };
 window.addEventListener('chrome-state',state);
 window.addEventListener('chrome-release',e=>{latest=e.detail;state()});
 if('serviceWorker' in navigator){
   navigator.serviceWorker.addEventListener('controllerchange',()=>{if(applying)location.reload()});
   navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(r=>{
     reg=r;state();r.onupdatefound=()=>r.installing?.addEventListener('statechange',()=>setTimeout(state,200));
     navigator.serviceWorker.ready.then(()=>{$('install-note').textContent='Offline files ready. Install from Chrome to open Layaider in its own window.'});
     setInterval(state,60000);setInterval(check,3600000);
   }).catch(()=>{
     const note=$('install-note');
     note.textContent='Offline cache unavailable. Check site permissions in Chrome, then review Updates.';
     LayaGuidance.local(note,[['Updates',$('siteUpdate')]]);
   });
 }
})();
downloads();
