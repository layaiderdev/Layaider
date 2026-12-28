/* Harbour workspace. Signed assets use a dedicated port. The browser has server access only. */
(() => {
'use strict';
const native = location.origin === 'https://appassets.androidplatform.net';
const $ = id => document.getElementById(id);
const E = v => String(v == null ? '' : v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const I = HarbourArt.icon;
const load = (k,d) => {try{return JSON.parse(localStorage.getItem('desk.'+k)) ?? d;}catch(_){return d;}};
function save(k,v){localStorage.setItem('desk.'+k,JSON.stringify(v));return v;}
function required(test,msg){if(!test) throw Error(msg);}
const value = id => $(id).value;
const btn = (act,label,style='',arg='',icon='',disabled=false) =>
  '<button data-act="'+E(act)+'" data-arg="'+E(arg)+'" class="'+E(style)+'"'+(disabled?' disabled':'')+'>'+(icon?I(icon,18):'')+E(label)+'</button>';
const icon = (act,label,id,arg='') => '<button class="icon" data-act="'+E(act)+'" data-arg="'+E(arg)+'" aria-label="'+E(label)+'" title="'+E(label)+'">'+I(id)+'</button>';
const actions = (...b) => '<div class="actions">'+b.join('')+'</div>';
const field = (id,label,initial='',type='text',placeholder='') => '<label class="field">'+E(label)+'<input autocomplete="off" spellcheck="false" id="'+E(id)+'" value="'+E(initial)+'" type="'+E(type)+'" placeholder="'+E(placeholder)+'"></label>';
const check = (id,label,yes) => '<label class="check"><input type="checkbox" id="'+E(id)+'" '+(yes?'checked':'')+'>'+E(label)+'</label>';
const badge = (text,cls='') => '<span class="badge '+E(cls)+'">'+E(text)+'</span>';
const hint = (t,w=false) => '<div class="hint'+(w?' alert':'')+'">'+E(t)+'</div>';
const head = (title,sub='',extra='') => '<div class="head"><div><h1>'+E(title)+'</h1>'+(sub?'<small>'+E(sub)+'</small>':'')+'</div>'+extra+'</div>';
const card = (title,body,extra='') => '<div class="card"><div class="head"><h2>'+E(title)+'</h2>'+extra+'</div>'+body+'</div>';
const row = (title,sub='',extra='',img='') => '<div class="row">'+(img?'<span class="marker">'+I(img)+'</span>':'')+'<div class="grow"><b>'+E(title)+'</b><small>'+E(sub)+'</small></div>'+extra+'</div>';
const grid = (...b) => '<div class="grid">'+b.map(x=>'<div class="stack">'+x+'</div>').join('')+'</div>';
const small = t => '<small>'+E(t)+'</small>';
const short = h => String(h||'').slice(0,8);
const size = n => n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
const leaf = path => path.split(/[\\/]/).filter(Boolean).pop()||path;
const opts = list => list.map(([v,s])=>'<option value="'+E(v)+'">'+E(s)+'</option>').join('');
let serial=0,port,themeTimer;
const requests=new Map();
function rpc(op,args={}){
  return new Promise((resolve,reject)=>{
    required(port,'The Android workspace is unavailable.');
    const id=++serial;
    requests.set(id,{resolve,reject});
    try{port.postMessage(JSON.stringify({id,op,args}));}catch(err){requests.delete(id);reject(err);}
  });
}
const colours = window.HarbourColours;
if(native) window.DeskTheme={
  changed(d){
    clearTimeout(themeTimer);
    themeTimer=setTimeout(()=>{if(port)rpc('theme',{colours:d.tokens,preset:d.preset,overrides:d.overrides}).catch(showError);},125);
  },
  async named(url,body){
    let themes=load('themes',[]);
    if(url){return {theme:themes.find(t=>t.name===new URLSearchParams(url.split('?')[1]).get('name'))};}
    if(body){
      const filtered=themes.filter(t=>t.name!==body.name);
      if(body.op==='save'){
        required(filtered.length===themes.length||body.replace,'A theme with this name already exists.');
        required(filtered.length<60,'Export or delete a saved theme first.');
        filtered.push({...body,op:undefined,replace:undefined});
      }
      themes=save('themes',filtered);
    }
    return {themes};
  },
  import:()=>rpc('pick',{kind:'readJSON'}),
  export:d=>rpc('pick',{kind:'saveJSON',document:d,name:d.name})
};
const navigation=window.DeskNav,nav=navigation.items;
let status=null,checked=0,firstRoute='',waiting=false;
const modal=$('modal'), page=$('page');
let current='home',pendingNavigation='',busy=false,booted=false,filter='All',query='',folder='',editor=null,plan=null,creation=null;
let dir={folders:[],label:''},folderError='',summary=null,app={},selected=load('selected',null);
let enabled=!native||load('enabled',false),number=load('port',0),online=false,compatible=false,server={},aider=null,healthTimer,healthSeq=0,failures=0;
let lastCatalogue=0,cached=[],bound=null,svc=null,github='',githubCheck=0,updateTimer,toastTimer,notes=load('notes',[]),undoNote=null;
const keys = {phone:'Phone',server:'Server'};
const isPhone=()=>selected?.kind==='phone';
const keyOf=r=>r.kind+'|'+r.site+'|'+r.path;
const ident=()=>selected?keyOf(selected):'';
const same=(a,b)=>a&&b&&a.port===b.port&&a.boot===b.boot&&a.active===b.active;
const active=()=>enabled&&online&&compatible;
const ready=()=>selected&&(isPhone()?selected.site===dir.workspace&&dir.folders.includes(selected.path):
  active()&&same(bound,server)&&selected.path===bound.active&&selected.site===String(number));
const title=()=>selected?leaf(selected.path):'Repositories';
const source=r=>badge(keys[r.kind],r.kind);
const phoneRef=(project=selected?.path||'',s=summary)=>({workspace:dir.workspace,project,revision:s?.revision,head:s?.head,branch:s?.branch});
const locationText=()=>selected?keys[selected.kind]+'  ·  '+(isPhone()?dir.label+'/':'')+selected.path:'Choose a working copy';
const go=(key,label=nav[key][0],style='',img='')=>'<button class="'+style+'" data-go="'+key+'">'+(img?I(img,18):'')+E(label)+'</button>';
function close(){
  pendingOverride=null;
  if(modal.open)modal.close();
  modal.replaceChildren();
  creation=null;
  if(plan){plan=null;rpc('cancelPlan').catch(()=>{});}
}
function dialog(title,html,footer=''){
  modal.innerHTML='<div><div class="head"><h2 id="modalTitle">'+E(title)+'</h2>'+icon('close','Close','x')+'</div>'+html+
    '<div id="dialogError" role="alert" hidden></div></div>'+(footer?'<footer>'+footer+'</footer>':'');
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
function toast(text,undo=false){
  clearTimeout(toastTimer);
  $('toast').innerHTML=E(text)+(undo?btn('undo','Undo','link'):'');
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>{$('toast').hidden=true;undoNote=null;},undo?6500:4000);
}
function notify(text){
  notes.unshift({id:Date.now()+'-'+serial,when:Date.now(),text,repo:selected?keys[selected.kind]+' · '+title():'Layaider',read:false});
  save('notes',notes=notes.slice(0,75));chrome();toast(text);
}
function showError(e){
  const text=e.message||String(e);
  if(text==='Cancelled')return;
  if(modal.open&&$('dialogError')){
    $('dialogError').hidden=false;$('dialogError').innerHTML=hint(text,true);$('dialogError').scrollIntoView({block:'nearest'});
  }else dialog('Couldn’t finish',hint(text,true),btn('close','Close'));
}
async function run(fn){
  if(busy)return;
  busy=true;page.setAttribute('aria-busy','true');
  const timer=setTimeout(()=>{$('busy').textContent='Working…';$('busy').hidden=false;
    if(modal.open)modal.classList.add('pending');},240);
  try{await fn();}catch(e){showError(e);}
  finally{
    clearTimeout(timer);busy=false;page.removeAttribute('aria-busy');
    $('busy').hidden=true;modal.classList.remove('pending');
    // A tap during a slow refresh may navigate, but can never repeat a write.
    const next=pendingNavigation;pendingNavigation='';
    if(next&&!modal.open&&!editor&&!document.querySelector('dialog[open]'))run(()=>navigate(next));
  }
}
function menu(open){document.body.classList.toggle('menu',open);$('veil').hidden=!open;}
const overview=new Map();
let serverRelease=null;
const only=key=>key.startsWith('phone|')?load('only.'+key,false):overview.get(key)?.localOnly;
const updateKey=()=> 'desk.updates.'+number;
const updateTag=()=>[app.available,serverRelease?.newer?serverRelease.tag:''].filter(Boolean).join('/');
function flagged(r,tab){
 const key=keyOf(r),row=overview.get(key);
 return row&&!LayaFlags.muted(key,tab==='git'?'Git':'Sync')&&(tab==='git'?row.changes:!only(key)&&row.sync);
}
async function serverVersion(){
 if(!active())return;
 const snap={...server};
 const result=await apiAt(snap,'update/check',{}).catch(()=>({error:'Release check unavailable. Retry or open Server settings.'}));
 if(same(snap,server)){serverRelease=result;refreshMarkers();if(current==='updates'&&!modal.open)page.innerHTML='<section>'+updates()+'</section>'}
}
function serverVersionUI(){
 const info=serverRelease;
 return (active()?hint(info?.ok?info.environment+' · '+info.current+' · GitHub '+info.tag+(info.newer?' · Update available':' · No newer release'):info?.error||'Check the service against stable GitHub releases.'):'')+
   actions(active()?btn('serviceRelease','Check server'):'',btn('updateReminders','Update reminders'));
}
const flyout=document.createElement('aside');
flyout.id='projectFlyout';flyout.hidden=true;
document.body.append(flyout);
let flyTimer;
const hideSoon=()=>{clearTimeout(flyTimer);flyTimer=setTimeout(()=>{flyout.hidden=true;},250);};
flyout.onpointerenter=()=>clearTimeout(flyTimer);
flyout.onpointerleave=hideSoon;
flyout.onclick=()=>{flyout.hidden=true;};
document.addEventListener('keydown',event=>{if(event.key==='Escape')flyout.hidden=true;});
document.addEventListener('pointerdown',event=>{if(!flyout.contains(event.target))flyout.hidden=true;});
function openQueue(node,tab){
  const rows=catalogue().filter(r=>flagged(r,tab));
  if(!rows.length)return;
  clearTimeout(flyTimer);
  flyout.innerHTML='<strong>'+E(nav[tab][0])+' · '+rows.length+'</strong>'+rows.map(r=>
    btn('jump-'+tab,keys[r.kind]+' · '+leaf(r.path)+' · '+labelFor(overview.get(keyOf(r))),'',keyOf(r))).join('');
  flyout.hidden=false;
  const pos=node.getBoundingClientRect();
  flyout.style.top=Math.max(5,Math.min(innerHeight-flyout.offsetHeight-6,pos.top))+'px';
  flyout.style.left=Math.min(innerWidth-flyout.offsetWidth-6,pos.right+4)+'px';
}
function labelFor(r){
  if(!r)return '';
  return [r.changes?r.changes+' to review':'',r.sync,r.issue].filter(Boolean).join(' · ');
}
function refreshMarkers(){
  for(const tab of ['git','sync','updates']){
    const count=tab==='updates'?(updateTag()&&!LayaFlags.muted(updateKey(),'Updates',updateTag())?1:0):catalogue().filter(r=>flagged(r,tab)).length;
    document.querySelectorAll('[data-route="'+tab+'"]').forEach(node=>{
      node.onpointerenter=e=>{if(tab!=='updates'&&e.pointerType==='mouse')openQueue(node,tab);};
      node.onpointerleave=hideSoon;
      node.querySelector('.repo-number')?.remove();
      if(!count)return;
      const n=document.createElement('b');n.className='repo-number';n.textContent=count;
      n.setAttribute('aria-label',count+' repositories pending');node.append(n);
    });
  }
}
async function checkProjects(live,serverOnly=false){
  await directory();
  if(active()){
    try{
      const data=await apiAt(server,'attention',{mode:live?'refresh':'local'});
      for(const r of data.repos){
        const sync=r.action||(r.ahead&&r.behind?'Diverged':r.ahead?r.ahead+' ahead':r.behind?r.behind+' behind':r.fetch?'Fetch':'');
        overview.set(keyOf({kind:'server',site:number,path:r.path}),{changes:r.changes,localOnly:r.localOnly,sync,issue:r.checking?'Checking GitHub…':r.issue||r.source});
      }
      if(data.repos.some(r=>r.checking))setTimeout(()=>{if(!busy&&current==='repos')run(()=>checkProjects(false,true));},4000);
    }catch{for(const r of catalogue().filter(x=>x.kind==='server'))overview.set(keyOf(r),{issue:'Check the matching server version'});}
  }
  if(!serverOnly)for(const r of catalogue().filter(x=>x.kind==='phone')){
    const key=keyOf(r);
    if($('checkNote'))$('checkNote').textContent='Checking '+r.path;
    try{
      const v=await rpc('overview',{...phoneRef(r.path,null),online:live&&!only(key)});
      const sync=only(key)||!v.linked?'':live?v.issue?'Check GitHub again':[v.moved?'GitHub changed':'',v.different?v.different+' different': '',v.remoteOnly?v.remoteOnly+' only on GitHub':''].filter(Boolean).join(' · '):overview.get(key)?.sync||'';
      overview.set(key,{changes:v.changes,sync,issue:v.issue||(only(key)?'Local only':!v.linked?'No remote':live?'Compared just now':'Local check · remote status may be stale')});
    }catch{overview.set(key,{issue:'Folder unavailable'});}
  }
  await reload(false);
  if($('checkNote'))$('checkNote').textContent='Checked '+new Date().toLocaleTimeString();
}
function chrome(){
  if(!active())serverRelease=null;
  const access=availability();
  const rail='<div class="brand">'+I('layers',28)+' Layaider</div>'+navigation.sidebar(access,current)+
    '<small id="version">Harbour · '+E(app.version||server.version||'')+'</small>';
  if($('rail')._menu!==rail){
    const focus=document.activeElement?.closest('#rail [data-route]')?.dataset.route;
    $('rail').innerHTML=rail;$('rail')._menu=rail;
    if(focus)$('rail').querySelector('[data-route="'+focus+'"]')?.focus({preventScroll:true});
  }
  $('tabs').innerHTML=navigation.dock(access,current);
  refreshMarkers();
  $('menu').innerHTML=I('menu');
  $('switcher').innerHTML=I(selected?(isPhone()?'phone':'server'):'repo',17)+'<b>'+E(title())+'</b>'+(selected?source(selected):'')+I('chev',14);
  const unread=notes.filter(n=>!n.read).length;
  $('tools').innerHTML='<button id="colourBtn" class="icon" data-act="colours" aria-label="Colours">'+I('palette')+'</button>'+
    '<button class="icon" data-act="profiles" aria-label="GitHub profiles">'+I('link')+'</button><button class="icon" data-go="inbox" aria-label="Notifications">'+I('bell')+(unread?'<span class="count">'+unread+'</span>':'')+'</button>'+icon('refresh','Refresh','reset');
  const pill=(name,state,cls,route='services')=>'<button data-go="'+route+'"><i class="dot '+cls+'"></i>'+name+' '+E(state)+'</button>';
  const recent=githubCheck&&Date.now()-githubCheck<300000;
  if($('serverReadings')){
    const next=readings();
    if($('serverReadings').innerHTML!==next)$('serverReadings').innerHTML=next;
  }
  $('connections').innerHTML=pill('Server',!enabled?'off':!online?(waiting?'checking':'offline'):!compatible?'older':!status?'partial':'on',active()&&status?'on':enabled?'wait':'')+
    pill('Aider',!online||aider==null?'—':aider?'on':'off',online&&aider?'on':'','aider')+
    pill('GitHub',!navigator.onLine?'offline':recent?'checked':'—',navigator.onLine&&recent?'on':'',selected?'sync':'services');
}
async function apiAt(ctx,path,body){
  if(native)return rpc('api',{...ctx,path,body});
  const headers={Accept:'application/json'};
  if(ctx.boot){headers['X-Layaider-Boot']=ctx.boot;headers['X-Layaider-Repo']=encodeURIComponent(ctx.active);}
  const init={headers,cache:'no-store',redirect:'error'};
  if(body!==undefined){headers['Content-Type']='application/json';init.body=JSON.stringify(body);init.method='POST';}
  const response=await fetch('/api/'+path,init);
  const data=await response.json();
  required(response.ok&&data.ok!==false,data.reason||data.output||data.error||'Request declined.');
  return data;
}
function availability(){
  return {enabled,online,compatible,status,active:online?server.active:'',working:!!ready(),serverCopy:!!ready()&&!isPhone()};
}
function accessInfo(key){
  const s=availability(),state=navigation.state(key,s);
  const jump=[];
  if(!navigation.isTool(key)&&key!=='services')jump.push(go('repos','Choose repository','primary'));
  else if(!active()||!status?.capabilities?.panelVersion){
    if(!enabled||!online||!status)jump.push(btn('retryTool',enabled?'Check again':'Connect','primary',key));
    if(online&&(!compatible||status&&!status.capabilities?.panelVersion)){
      if(native)jump.push(go('updates','Service update','primary'));
      jump.push(btn('legacy','Existing server controls'));
    }
    jump.push(go('services','Connections'));
  }else{
    if(navigation.forRepo.includes(key)&&(!s.serverCopy||status.capabilities.repo===false))jump.push(go('repos','Choose server copy'));
    if(key==='live'&&!aider)jump.push(go('aider','Aider setup'));
    if(key==='dev')jump.push(go('serviceSettings','Server settings'));
    if(key==='live'&&state.label==='Check Aider')jump.push(btn('shellCheck','Check in Live'));
    if(key!=='services')jump.push(go('services','All checks'));
    if(state.open&&navigation.isTool(key))jump.push(go(key,'Open '+nav[key][0],'primary'));
    else jump.push(btn('retryTool','Recheck','primary',key));
  }
  jump.push(btn('guide','Setup guide'));
  dialog(key==='services'?'Service checks':nav[key][0]+' requirements',navigation.details(key,s),jump.join(''));
}
async function enterPanel(key,allowShell=false){
  const old=server;
  if(online&&enabled)await probe(true);
  const gate=navigation.state(key,availability());
  if(!gate.open&&!(key==='live'&&allowShell&&gate.label==='Check Aider'))return accessInfo(key);
  if(navigation.forRepo.includes(key)&&!same(old,server))return accessInfo(key);
  const tab=nav[key][2];
  if(native)return rpc('advanced',{port:number,tab,panel:true});
  location.assign('/?panel=1#'+tab);
}
function toolLink(key,label){
  const a=navigation.state(key,availability());
  return go(key,label,a.open?'link':'link access-off');
}
function group(title,list,about){
  return '<section class="access-section"><div class="head"><div><h2>'+E(title)+'</h2><small>'+E(about)+'</small></div>'+
    btn('details','Requirements','link',list[0]==='aider'?'aider':'services')+'</div>'+navigation.tiles(list,availability())+'</section>';
}
function readings(){
  if(!active()||!status?.capabilities?.panelVersion||!status.system)return '';
  const system=status.system||{},disk=status.disk||{},load=system.load?.[0];
  const percent=(value,total)=>Number.isFinite(value)&&total>0?Math.round(100*value/total)+'%':'—';
  const cell=(label,value)=>'<span>'+small(label)+'<b>'+E(value)+'</b></span>';
  return '<button class="readings" data-go="system" aria-label="Server system details">'+
    cell('Server load · 1 min',load??'—')+cell('Memory used',percent(system.memUsed,system.memTotal))+
    cell('Storage used',percent(disk.used,disk.total))+I('right',15)+'</button>';
}
function commonTools(){
  return '<section class="access-section"><div class="head"><h2>Tools</h2>'+go('tools','All tools','link')+'</div>'+
    navigation.tiles(['aider','live','chathistory','servers','system','accounts'],availability())+
    '<div id="serverReadings">'+readings()+'</div></section>';
}
function toolsPage(){
  return head('Tools','Tap a grey tool to see what it needs.',go('services','Check connections','','activity'))+
    group('Assistant',navigation.groups[1][1],aider?'Aider is running.':online?'Configure Aider before launching a session.':'Requires a Layaider service.')+
    group('Server',navigation.groups[2][1].filter(k=>k!=='bashrc'||status?.capabilities?.usesBashrc),online?'Connected to '+(native?'127.0.0.1:'+number:location.host):enabled?'Server unavailable':'Connection off')+
    card('Setup & recovery','<p>Install optional services, check this device, configure startup and restore backups.</p>'+
      actions(btn('guide','Open setup','primary'),btn('guide','Health & backups','','health')));
}
function service(ctx){
  return window.ServiceDesk({afterCommit:async()=>{
    const key=keyOf({kind:'server',site:number,path:ctx.active});
    const data=await apiAt(ctx,'attention',{mode:'local'}).catch(()=>null);
    if(!same(ctx,server))return;
    const r=data?.repos.find(x=>x.path===ctx.active);
    if(r?.localOnly||only(key))return;
    await navigate('sync');
  },api:async(path,body)=>{
    required(active()&&same(ctx,server),'The server or its selected repository changed. Reconnect and select it again.');
    const data=await apiAt(ctx,path,body);
    if(path.startsWith('git/changes')&&same(ctx,server)&&Number.isInteger(data.reviewCount)){
      const k=keyOf({kind:'server',site:number,path:ctx.active});overview.set(k,{...overview.get(k),changes:data.reviewCount});refreshMarkers();
    }
    return data;
  },E,I,btn,card,row,actions,hint,badge,field,dialog,close,value,notify,reload,head,select,advanced:enterPanel,ctx,navigate});
}
function catalogue(){
  return (native?dir.folders.map(path=>({kind:'phone',site:dir.workspace,path})):[]).concat(cached.map(r=>({kind:'server',path:r.path,site:String(number),branch:r.branch})));
}
function remember(r){
  selected=save('selected',r);summary=null;folder='';editor=null;
  if(!r)return;
  save('recent',[ident(),...load('recent',[]).filter(k=>k!==ident())].slice(0,24));
}
async function probe(heartbeat=false){
  clearTimeout(healthTimer);
  const seq=++healthSeq,port=number;
  if(!enabled){online=false;waiting=false;status=null;checked=0;aider=null;bound=null;compatible=false;chrome();return;}
  waiting=true;if(!online)chrome();
  try{
    const p=await apiAt({port},'ping');
    const ctx={port,active:p.activeRepo||'',boot:String(p.boot||''),version:p.version};
    required(p.ok===true&&p.version&&p.boot,'Unrecognised server.');
    const modern=!!ctx.boot&&p.unifiedVersion>=1;
    const scan=modern&&(!heartbeat||!same(server,ctx)||!online||Date.now()-lastCatalogue>90000);
    const [repos,details]=modern?await Promise.all([
      scan?apiAt({port},'repos').catch(()=>null):null,apiAt({port},'status').catch(()=>null)]):[null,null];
    if(seq!==healthSeq)return;
    // Keep a reachable server distinct from incomplete or obsolete checks.
    const changed=details&&((details.boot!=null&&String(details.boot)!==ctx.boot)||
      (details.activeRepo!=null&&details.activeRepo!==ctx.active));
    status=changed?null:details;checked=Date.now();
    if(changed)bound=null;
    compatible=modern;online=true;failures=0;server=ctx;aider=status?.aider?.active;
    if(!same(bound,ctx))bound=null;
    if(scan&&Array.isArray(repos?.repos)){
      lastCatalogue=Date.now();
      cached=save('servers.'+port,(repos.repos||[]).map(r=>({path:r.path,branch:r.branch})));
      if(ctx.active&&!cached.some(r=>r.path===ctx.active))cached.unshift({path:ctx.active});
    }
  }catch(_){
    if(seq!==healthSeq)return;
    online=false;status=null;checked=Date.now();aider=null;bound=null;failures++;
  }finally{
    if(seq===healthSeq){
      waiting=false;chrome();
      if(enabled)healthTimer=setTimeout(background,Math.min(60000,12000*Math.pow(2,failures)));
    }
  }
}
async function background(){
  if(!enabled)return;
  if(document.hidden||busy||waiting){healthTimer=setTimeout(background,5000);return;}
  const fingerprint=()=>JSON.stringify([online,compatible,server.boot,server.active,aider,status?.mode,status?.capabilities,cached,!!ready()]);
  const before=fingerprint();
  await probe(true);
  if(before!==fingerprint()&&!busy&&!editor&&!modal.open&&
    !document.querySelector('#hcEditor[open],#hcPickShield')&&(['services','repos','home','tools','settings'].includes(current)||
    (selected&&!isPhone()&&!ready()&&['files','git','sync'].includes(current)))&&!document.querySelector('input:focus')){
    await run(()=>reload(false));
  }
}
async function select(path,destination){
  const was=server;
  await probe();
  required(active(),'Connect to the updated Layaider server first.');
  const ctx=server;
  required(was.port===ctx.port&&was.boot===ctx.boot,'Server restarted. Review the repository list again.');
  if(ctx.active!==path){
    required(ctx.active===was.active,'The server selection changed. Refresh and select the intended copy.');
    await apiAt(ctx,'repo',{path});
    await probe();
  }
  required(active()&&server.boot===ctx.boot&&server.active===path,'The server could not confirm the selected repository.');
  bound={...server};svc=service(bound);
  remember({kind:'server',path,site:String(number)});
  close();const row=overview.get(ident());
  let next=destination;
  if(!next){
    const files=await apiAt(server,'git/changes').catch(()=>null);
    next=(files?.reviewCount??(files?.modified?.length||files?.staged?.length||files?.untracked?.length))?'git':!row?.localOnly&&(files?.ahead||files?.behind||row?.sync)?'sync':'home';
  }
  await navigate(next);
}
async function directory(){
  if(!native)return;
  try{dir=await rpc('directory');folderError='';}catch(e){folderError=e.message;dir={folders:[],label:''};}
}
async function choosePhone(name,destination){
  await directory();required(dir.folders.includes(name),'Refresh the phone folder first.');
  remember({kind:'phone',site:dir.workspace,path:name});
  close();
  const info=await rpc('overview',phoneRef(name,null)).catch(()=>null);
  await navigate(destination||(info?.changes?'git':overview.get(ident())?.sync?'sync':'home'));
}


function setupPhone(){
  return card('Phone storage',(folderError?hint(folderError,true):'')+
    (dir.label?row(dir.label,'Working files are accessible from Android Files.','','folder'):
    '<p>Choose Documents. Layaider creates Layaider/Repositories inside it. Each project gets its own folder.</p>')+
    (dir.label?small('Export a bundle before renaming a project or clearing the app. Local history is stored separately.'):'')+
    actions(btn('storage',dir.label?'Change location':'Choose Documents','primary','standard','folder'),btn('storage','Use existing root','','direct')));
}
const serviceActions=()=>actions(btn('connect',enabled?'Reconnect':'Connect','primary','','server'),native?btn('port','Port '+number):'',
    enabled&&native?btn('off','Disconnect'):'',btn('details','Requirements','link','services'));
function serverInfo(){
  return card('Layaider server',row(native?'127.0.0.1:'+number:location.host,online?'Version '+server.version:enabled?'Unavailable · no operations queued':'Optional · phone projects work independently',
    badge(!enabled?'Off':!online?'Offline':compatible?'Connected':'Update',active()?'server':'off'),'server')+
    (online&&(!compatible||status&&!status.capabilities?.panelVersion)?hint('Update the service for direct tool access. Tap Requirements for the existing server controls.',true):'')+
    (online&&compatible&&!status?hint('Status could not be verified. Check again before using server tools.',true):'')+
    (active()?small(server.active?'Current working copy · '+server.active:'No server repository selected.'):'')+serviceActions());
}
if(native)window.phoneVault={
 call:rpc,
 async projects(live){
  await directory();required(dir.label&&!folderError,'Choose the phone repository folder first.');
  const list=[];
  for(const name of dir.folders){
   const ref=phoneRef(name,null),key=keyOf({kind:'phone',site:dir.workspace,path:name});
   if(only(key))continue;
   const s=await rpc('overview',{...ref,online:live});
   if(s.linked)list.push({...s,name,path:key,source:s.issue?'Unknown':live?'GitHub files':'Local check',checked:live&&!s.issue?Math.floor(Date.now()/1000):0});
  }
  return list
 },
 async visit(name,slug,branch){
  await directory();
  if(name){await choosePhone(name,'sync');return}
  if(!dir.label){await navigate('repos');return}
  await navigate('repos');await hub('get','',slug);if($('ref'))$('ref').value=branch||'';
 }
};
function services(){
  return '<button type="button" class="lv-open" data-vault>Account &amp; devices</button>'+head('Connections','Phone projects work independently of these services.',btn('refresh','Recheck','','','reset'))+
    grid(serverInfo()+card('GitHub',row(githubCheck?'Last checked '+new Date(githubCheck).toLocaleTimeString():'Check a repository in Sync',github||'No account checked this session.','','link')+
      (native?'<p>Android saves tokens in encrypted storage on this phone. Server connections are managed separately.</p>'+btn('phoneAccounts','Phone connections'):'')+actions(active()&&server.active?btn('svc-account','Account for '+leaf(server.active)+' · Server'):'',go('sync','Open Sync','primary'),toolLink('accounts','GitHub accounts')))+
      (native?card('Service software','<p>Save the bundled service or check for a new signed release.</p>'+actions(go('updates','Updates'),toolLink('serviceSettings','Server settings'))):''),
      card('Access checks',navigation.details('services',availability())+
        actions(toolLink('aider','Aider setup'),toolLink('live','Live'),go('tools','All tools')),checked?small('Checked '+new Date(checked).toLocaleTimeString()):''));
}
function browserOption(){
  if(!native)return '';
  return '<div class="access-browser">'+btn('browser','Open server in browser',online?'link':'link access-off','','desktop')+'</div>';
}
function copyTools(){
  if(!native||!dir.label)return '';
  const pair=load('pairs',{})[ident()];
  return card('Compare working copies','<p>Preview and copy selected files between the phone and server. Both copies keep their own Git history.</p>'+
    (pair?small('Paired with '+pair.label):'')+
    (active()?actions(btn('compare','Compare copies','primary','','layers')):actions(go('services','Connect server'))));
}
function home(){
  const working=ready(),phone=isPhone();
  const hero='<div class="hero">'+HarbourArt.landscape()+'<div><span class="eyebrow">'+
    (selected?keys[selected.kind]+' workspace':'Layaider · Harbour')+'</span><h1>'+E(selected?title():'Your workspace')+'</h1><p>'+
    E(!selected?(native?'Start on your phone or connect a server.':'Select a repository to get started.'):
    !working?'Select this working copy to resume.':phone?summary.branch+' · '+(summary.head?short(summary.head):'No commits yet'):server.active)+
    '</p>'+actions(go(selected&&working?'files':'repos',working?'Open files':'Repositories','primary',working?'folder':'repo'),
      working?go('git','Git','','git'):go('services','Connections'))+'</div></div>';
  if(!working)return hero+(!load('setupSeen',false)?card('Get started',small('Use a local project or set up optional services.')+actions(btn('guide','Open setup','primary'),btn('hideGuide','Dismiss','link'))):'')+commonTools()+grid(native&&!dir.label?setupPhone():card('Working copies',repoRows(true)||small('No repositories yet.'),go('repos','View all','link')),serverInfo())+browserOption();
  const change=phone?row(summary.changes.length+' changed '+(summary.changes.length===1?'file':'files'),summary.files.length+' files in this folder',go('git','Review','link'),'git')+
    row(summary.remote||'Connect GitHub',summary.remote?summary.ref:'Use an empty or existing repository',go('sync','Sync','link'),'sync'):
    row('Server Git','Review changes, branches and history',go('git','Review','link'),'git')+row('Remote','Review outgoing or incoming commits',go('sync','Sync','link'),'sync');
  return hero+commonTools()+grid(card('Working copy',small(locationText())+change,source(selected))+
    (phone&&summary.history.length?card('Last commit',history(summary.history.slice(0,1))):''),
    card('Quick switch',repoRows(true)||small('Open a repository to see it here.'),go('repos','View all','link'))+copyTools())+browserOption();
}
const LC=window.LayaControls;
function projectItems(){
  const recent=load('recent',[]),pins=load('pins',[]);
  return catalogue().map(r=>{
    const key=keyOf(r),state=overview.get(key)||{},current=key===ident(),pin=pins.includes(key);
    return {key,project:r,title:(pin?'★ ':'')+leaf(r.path),current,pin,off:r.kind==='server'&&!active(),
      sub:keys[r.kind]+' · '+(r.branch||(current&&isPhone()?summary?.branch:'')||'')+' '+(r.kind==='phone'?dir.label:r.path),
      detail:labelFor(overview.get(key)),rank:pin?-2:recent.includes(key)?recent.indexOf(key):100,
      groups:['All',keys[r.kind],pin?'Pinned':'',recent.includes(key)?'Recent':'',state.changes?'Review':'',state.sync?'Sync':'',
        (state.issue&&/error|failed|unavailable|check the|denied|missing/i.test(state.issue))?'Issues':'']};
  }).sort((a,b)=>a.rank-b.rank||a.title.localeCompare(b.title));
}
function repoRows(recentOnly=false){
  return projectItems().filter(i=>recentOnly||i.groups.includes(filter)&&[i.title,i.sub,i.detail].join(' ').toLowerCase().includes(query.toLowerCase()))
    .slice(0,recentOnly?4:Infinity).map(i=>{
      const {key,project:r,current:chosen,pin,off}=i;
      return `<article class="lc-project"><div><button class="plain grow" data-act="choose" data-arg="${E(key)}">
        <span class="marker">${I(r.kind)}</span><span class="grow"><b>${E(leaf(r.path))} ${chosen?'✓':''}</b>
        <small>${E(keys[r.kind]+(r.branch?' · '+r.branch:'')+' · '+(off?'Offline':i.detail||'Check status'))}</small></span></button>
        ${recentOnly?'':(r.kind==='phone'?btn('phoneAccounts','Account','link',r.path):!off&&r.path===server.active?btn('svc-account','Account','link'):'')+
          '<button class="icon star" aria-label="'+(pin?'Unpin':'Pin')+'" data-act="pin" data-arg="'+E(key)+'">'+(pin?'★':'☆')+'</button>'}</div>
        ${recentOnly?'':'<details><summary>Details &amp; actions</summary>'+small(i.sub)+
        actions(...['files','git','sync'].map(k=>btn('jump-'+k,nav[k][0],'',key)),chosen?btn('workbench','Compare','','compare')+btn('workbench','Backups','','recovery'):'',
        r.kind==='phone'?btn('duplicate','Duplicate','link',r.path):toolLink('serverRepos','Manage on server'),btn('only',only(key)?'Enable Sync reminders':'Set local only','',key),btn('reminders','Reminders','',key))+'</details>'}</article>`;
    }).join('');
}
function repos(){
  const buttons=[];
  if(native)buttons.push('<button data-vault>Account &amp; devices</button>');
  if(native&&dir.label)buttons.push(btn('new','New on phone','primary','','plus'),btn('hub','Get from GitHub','','get','down'),btn('import','Import','','new','folder'));
  if(active())buttons.push(btn('svc-new','New on server'),btn('svc-clone','Clone on server'),toolLink('serverRepos','Add existing'));
  const filters=['All','Pinned','Recent','Review','Sync','Issues',...(native?['Phone']:[]),'Server'];
  return '<div class="lc-head"><h1>Repositories</h1>'+btn('projectActions','＋ Add')+btn('checkProjects','Check all','primary')+'</div>'+
    (native&&!dir.label?setupPhone():'')+
    LC.toolbar('repos','<input id="findRepo" type="search" aria-label="Find a project" placeholder="Find a project" value="'+E(query)+'"><select aria-label="Filter repositories" id="repoFilter">'+opts(filters.map(k=>[k,k]))+'</select>')+
    '<small id="checkNote" role="status"></small><div id="repoList" class="lc-list">'+(repoRows()||small('No matching repositories.'))+'</div>'+
    card('Manage repositories',actions(...buttons,btn('checkLocal','Local changes'))+
      small('Phone checks compare files. Server checks compare commits. No changes are applied.')+
      check('followWork','Open the recommended task when selecting a project',load('followWork',false)))+
    grid(serverInfo(),copyTools());
}
async function pickProject(){
  await directory();
  const actOn=(id,arg)=>()=>run(()=>act(id,arg));
  LC.switcher(projectItems(),(item,destination)=>run(()=>act(destination?'jump-'+destination:'choose',item.key)),[
    ['manage','Manage',()=>run(()=>navigate('repos'))],
    ['add','＋ Add or clone',actOn('projectActions')],
    ['refresh','Refresh',actOn('refresh')]
  ],$('switcher'));
}
function workbench(tab,file='',ref=''){
  required(ready(),'Select a working copy first.');
  const key=ident(),phone=isPhone(),copy=phone?phoneRef(selected.path,null):{...bound};
  const check=()=>required(ready()&&ident()===key&&(phone||same(copy,server)),'Working copy changed. Reopen repository tools.');
  LC.inspect({name:locationText(),phone,tab,file,ref,
    call:async args=>{check();return phone?rpc('controls',{...copy,...args}):apiAt(copy,'git/workbench',{...args,expectedRepo:copy.active})},
    refresh:async()=>{check();overview.delete(key);await reload()},
    edit:path=>run(async()=>{check();await navigate('files');await openFile(path)})});
}
function toolStrip(){
  return '<div class="lc-desk">'+[['files','Manage files'],['compare','Compare'],['history','History'],['recovery','Recovery']].map(([id,label])=>btn('workbench',label,'',id)).join('')+'</div>';
}
function profile(){
  const p=load('profile.'+ident(),{});
  return field('author','Author name',p.author||'')+field('email','Author email',p.email||'','email')+small('Stored for this phone project. This is separate from your GitHub login.');
}
function readProfile(){
  const author=value('author').trim(),email=value('email').trim();
  required(author&&email,'Enter a commit author and email.');
  return save('profile.'+ident(),{author,email});
}
function history(list){
  return list.map(([sha,msg,author,seconds])=>'<div class="history"><code>'+E(short(sha))+'</code><h3>'+E(msg)+'</h3>'+small(author+' · '+new Date(+seconds*1000).toLocaleString())+btn('compareCommit','Compare / restore','link',sha)+'</div>').join('');
}
function choices(rows,all=false,commit=false){
  const ordinary=[],ignored=[];
  rows.forEach((r,i)=>{
    const target=r.ignored?ignored:ordinary;
    target.push('<div class="row"><label class="check grow"><input class="pick" type="checkbox" value="'+i+'" '+
      (r.ignored?'data-ignored="true"':all?'checked':'')+'><span>'+E(r.path)+small(r.kind+' · '+size(r.size)+(r.ignored?' · '+r.ignored:''))+'</span></label>'+
      (commit?btn('diff','View','link',i):badge(r.kind,r.kind==='Add'?'':'warn'))+'</div>');
  });
  return '<div class="rows">'+ordinary.join('')+'</div>'+(ignored.length?
    '<details class="ignore-list"><summary>Ignored files · '+ignored.length+'</summary>'+
    small('Select individual files to override their rules for this operation.')+ignored.join('')+'</details>':'');
}
function changeRows(){return summary.changes.concat(summary.ignored||[]);}
let pendingOverride=null;
function confirmIgnored(rows,fields,target,perform){
  const marked=new Set(fields.paths);
  const overrides=rows.filter(r=>r.ignored&&marked.has(r.path));
  if(!overrides.length)return perform(fields);
  const list=overrides.map(r=>row(r.path,r.ignored)).join('');
  const review=fields.paths.map(p=>row(p)).join('');
  pendingOverride=()=>{
    pendingOverride=()=>{pendingOverride=null;return perform({...fields,overrides:overrides.map(r=>r.path)});};
    dialog('Confirm '+target,small(fields.message)+review,btn('close','Cancel')+btn('ignoreNext',target,'primary'));
  };
  dialog('Include ignored files?',hint('These files may contain credentials or generated data. This override applies once.',true)+list,
    btn('close','Cancel')+btn('ignoreNext','Include these files'));
}
const picks=(root,rows)=>Array.from(root.querySelectorAll('.pick:checked'),n=>rows[n.value].path);
const pickTools=()=>actions(btn('all','Select all','link'),btn('none','Clear','link'));
const integrityMessages={
  empty:['critical','File emptied','A populated file is now empty or contains only whitespace.'],
  placeholder:['critical','Possible placeholder','A short note may have replaced working code.'],
  conflict:['critical','Unresolved conflict','Resolve the conflict and remove the Git markers.'],
  removed:['warning','Removed file','Check for a move or an incomplete copy.'],
  loss:['warning','Large reduction','More than 80% of the previous bytes are gone. Check the replacement.'],
  compact:['info','Likely minified','Compact code may be complete on one line. Check the library size and source.'],
  short:['review','Short source file','Small modules can be valid. Check that the code is complete.']
};
function phoneReview(rows,remote=null,gate=''){
  const ref=phoneRef(), key='integrity.'+JSON.stringify([ref.workspace,ref.project]);
  const saved=load(key,{}), previous=remote||summary;
  function scan(){
    const items=[],project=[];
    let removed=0,after=previous.priorBytes,limited=0;
    for(const row of rows){
      const meta=row.integrity;
      if(!meta)continue;
      after+=row.size-Math.max(0,meta.prior);
      if(row.kind==='Remove')removed++;
      if(meta.limited)limited++;
      if(!meta.issue)continue;
      const [level,title,why]=integrityMessages[meta.issue];
      const file=row.path,folder=file.includes('/')?file.slice(0,file.lastIndexOf('/')):'';
      const ext=(file.match(/(\.[^./]+)$/)?.[1]||'').toLowerCase();
      const id=JSON.stringify([file,meta.version]),rule=saved['file:'+file];
      let decision=rule?.id===id?rule.kind:'';
      if(!decision&&['review','info'].includes(level)&&(saved['type:'+ext]||saved['folder:'+folder]))decision='trusted';
      items.push({id,file,folder,ext,level,title,why,decision,lines:meta.lines,chars:meta.chars,
        before:meta.prior<0?null:meta.prior,after:row.kind==='Remove'?null:row.size,
        restorable:!remote&&meta.prior>=0});
    }
    if(removed>=5||(removed>=3&&removed*4>=previous.priorCount))project.push(removed+' files will be removed. Check the selection.');
    if(previous.priorBytes>=4096&&after*10<=previous.priorBytes*6)project.push('Project size drops by at least 40%. Check for missing code.');
    const order=['critical','warning','review','info'];
    items.sort((a,b)=>order.indexOf(a.level)-order.indexOf(b.level));
    return {phone:true,scope:remote?'push':gate?'staged':'phone',base:previous.head,remoteLabel:remote?remote.remote+' · '+remote.branch:'',
      checked:rows.length,items,project,before:previous.priorBytes,after,limited,token:remote?remote.ticket:ref.revision,
      critical:!!project.length||items.some(f=>f.level==='critical')};
  }
  const initial=scan();
  async function open(){
    if(gate&&!FileReview.needs(initial))return '';
    let restored=false;
    const answer=await FileReview.open(initial,async args=>{
      const kind=args.kind, f=initial.items.find(x=>x.id===args.id);
      if(kind==='scan')return {report:scan(),rules:Object.keys(saved)};
      if(kind==='details'){
        const data=args.historyOnly?{}:await rpc(remote?'pushFile':'reviewFile',{...ref,ticket:remote?.ticket,path:f.file});
        return {...data,history:summary.history.map(([id,msg,,seconds])=>[id,new Date(+seconds*1000).toLocaleDateString(),msg]),
          historyLabel:'Recent phone commits for this project'};
      }
      if(kind==='restore'){
        const result=await rpc('recoverFile',{...ref,path:f.file});
        restored=true;return {...result,restored:true};
      }
      if(kind==='forget')delete saved[args.rule];
      else if(kind==='folder'||kind==='type')saved[kind+':'+(kind==='folder'?f.folder:f.ext)]=true;
      else saved['file:'+f.file]={id:f.id,kind};
      save(key,saved);return {ok:true};
    },{gate,repo:ref.project,valid:()=>isPhone()&&ref.revision===summary?.revision&&selected.path===ref.project});
    if(!gate){
      await reload(restored);
      if(restored)notify('Restored the last phone commit. The previous copy was backed up in app storage.');
    }
    return answer;
  }
  return {report:initial,open};
}


function phoneGit(){
  const s=summary;
  const review=phoneReview(s.changes);
  const changes=card('File integrity review',hint(FileReview.summary(review.report))+
    actions(btn('phoneReview','Review working files')))+card('Changes · '+s.changes.length,changeRows().length?
    '<details><summary>Review files · '+s.changes.length+' selected · '+s.ignored.length+' ignored</summary>'+pickTools()+choices(changeRows(),true,true)+'</details>'+actions(btn('commit','Review commit','primary','','commit')):
    small('Working copy is clean.'),go('files','Files','link'));
  const branches=card('Branches',s.branches.map(r=>row(r,r===s.branch?'Current':'',r===s.branch?I('check'):actions(btn('switch','Switch','link',r),btn('merge','Merge','link',r)),'git')).join('')+
    (!s.head?small('Make a first commit on '+s.branch+' to create more branches.'):actions(btn('branch','New branch','','','plus'))));
  const stashes=card('Stashes',s.stashes.map(r=>row(r,'',btn('restore','Reapply','link',r),'archive')).join('')+
    (s.changes.length&&s.head?actions(btn('stash','Stash changes')):small('Stash pending changes after a first commit.')));
  return head('Git',locationText(),badge(s.branch))+
    grid(changes+card('Commit history',history(s.history)||small('No phone commits yet.'),btn('bundle','Export bundle','link','',null,!s.head)),
    card('GitHub',phoneIdentity())+branches+stashes+hint('Phone commits stay in app storage. Export a bundle for a Git backup. Sync publishes selected working files as a separate GitHub commit.'));
}
function phoneSync(){
  const s=summary;
  return head('Sync',locationText(),source(selected))+grid(
    card('GitHub',phoneIdentity()+row(s.remote||'Choose a repository',s.remote?s.ref+' · '+(short(s.last)||'No commits yet'):'Public or private · GitHub.com','','link')+
    (overview.get(ident())?.sync?hint(overview.get(ident()).sync):'')+
    '<p>Compare the current files with a branch. Publishing creates a separate GitHub commit. Phone commits and branches stay on this device.</p>'+
    actions(btn('hub','Review pull','','pull','down'),btn('hub','Review push','primary','push','upload'))+
    actions(btn('hub',s.remote?'Change target':'Connect','link','connect'),btn('hub','Create private repo','link','create'),s.remote?btn('unlink','Disconnect','link'):''))
    +copyTools(),
    card('Working files','<p>Review files from a ZIP or an extracted folder before replacing any work.</p>'+
      actions(btn('import','Import files','','existing','folder'),btn('export','Export ZIP','','','archive')))+
      card('Git backup','<p>Save local commit history independently of the working files.</p>'+actions(btn('bundle','Export bundle','','','git',!s.head),go('git','Open Git'))));
}
async function files(){
  let entries;
  if(isPhone()){
    const list=new Map(),prefix=folder?folder+'/':'';
    summary.files.filter(x=>x.path.startsWith(prefix)).forEach(x=>{
      const parts=x.path.slice(prefix.length).split('/');
      list.set(parts[0],{...x,name:parts[0],path:prefix+parts[0],dir:parts.length>1});
    });
    entries=[...list.values()];
  }else entries=(await apiAt(bound,'files/list?show=1&path='+encodeURIComponent(folder))).entries;
  entries.sort((a,b)=>Number(!!b.dir)-Number(!!a.dir)||a.name.localeCompare(b.name));
  return head('Files',locationText(),actions(btn('file','New file','primary','','plus'),isPhone()?btn('import','Import','','existing','down'):toolLink('serverFiles','File tools')))+
    card('/'+folder,(folder?btn('folder','↑ Parent folder','link',folder.split('/').slice(0,-1).join('/')):'')+
      (entries.map(x=>'<div class="row"><button class="plain grow" data-act="'+(x.dir?'folder':'file')+'" data-arg="'+E(x.path)+'"><span class="marker">'+
        I(x.dir?'folder':'doc')+'</span><span class="grow"><b>'+E(x.name)+'</b>'+small(x.dir?'Folder':size(x.size||0)+(x.excluded?' · ignored by phone Git':''))+'</span>'+I('right',16)+'</button>'+(!x.dir?btn('compareFile','Compare','link',x.path):'')+'</div>').join('')||small('This directory is empty.')));
}
async function openFile(path){
  const phone=isPhone(),target=phone?phoneRef():bound;
  let text='',revision='';
  if(path){
    if(phone)text=await rpc('read',{...target,path});
    else{
      const f=await apiAt(target,'files/read?path='+encodeURIComponent(path));
      required(!f.binary&&!f.truncated&&typeof f.content==='string'&&f.revision,'This file cannot be safely edited here.');
      text=f.content;revision=f.revision;
    }
  }
  editor={target,path,revision,phone,original:text};
  page.innerHTML='<section>'+head(path||'New file',locationText(),source(selected))+
    '<div class="card">'+(!path?field('filename','Relative path',folder?folder+'/':''):'')+
    '<textarea id="editor" aria-label="File contents" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea><div id="editHint"></div>'+
    actions(btn('save','Save file','primary'),btn('discard','Close'),!phone?btn('verify','Check server'):go('git','Git'))+'</div></section>';
  LC.editorTools($('editor'));
  $('editor').value=text;editor.original=value('editor');window.scrollTo(0,0);
}
async function saveFile(){
  const {target,path,revision,phone}=editor;
  const name=path||value('filename').trim(),text=value('editor');
  required(name,'Enter a relative path.');
  if(phone)await rpc('save',{...target,path:name,text,create:!path});
  else{
    required(active()&&same(server,target),'Server unavailable or changed. Your draft is still open. Check the server before saving.');
    await apiAt(target,'files/save',{path:name,content:text,revision});
  }
  editor=null;notify('Saved '+name);await reload();
}


const verbs={push:'Push to GitHub',pull:'Pull from GitHub',connect:'Connect GitHub',get:'Get from GitHub',create:'Create private repository',
  toPhone:'Copy to phone',toServer:'Copy to server',import:'Import files',switch:'Switch branch',merge:'Merge branch',stash:'Stash changes',restore:'Reapply stash'};
let phoneProfiles=[],accountContext=null;
function phoneIdentity(){
  const c=phoneProfiles.find(x=>x.id===summary.account);
  return row(c?c.label+' · @'+c.login:summary.account?'Connection removed':'No phone account',
    c?'Saved for this folder':'Choose a connection before your first push',
    btn('phoneAccounts',c?'Change account':'Choose account','link',selected.path));
}
async function phoneAccounts(project){
  if(project===undefined)project=isPhone()&&ready()?selected.path:'';
  const ref=phoneRef(project,null);
  const previous=project?await rpc('accountFor',ref):'';
  const saved=phoneProfiles=await rpc('accounts');
  accountContext={ref,previous};
  const missing=previous&&!saved.some(c=>c.id===previous);
  const picker=dir.folders.length?'<label class="field">Phone repository<select id="accountProject">'+
    opts([['','Choose a folder'],...dir.folders.map(x=>[x,x])])+'</select></label>':'';
  dialog('Phone connections',picker+
    (missing?hint('This folder’s connection was removed. Choose a replacement.',true):'')+
    hint('Select an account even before connecting GitHub. This changes no files, commit author or remote. Server connections are separate.')+
    (saved.map(c=>card(c.label+' · @'+c.login,actions(
      project&&c.id!==previous?btn('usePhone','Use for '+project,'primary',c.id):'',
      dir.label?btn('clonePhone','Clone with this account','',c.id):'',
      btn('editAccount','Replace token','link',c.id),btn('forgetAccount','Forget','link',c.id)),
      c.id===previous?badge('Selected'):'' )).join('')||small('No phone accounts saved yet.'))+
    small('Encrypted on this phone. Forgetting removes local access. Revoke the token on GitHub to disable it everywhere.'),
    (previous?btn('usePhone','Clear selection','link'):'')+btn('editAccount','Add connection','primary'));
  if(picker){
    $('accountProject').value=project;
    $('accountProject').onchange=e=>{
      const next=e.target.value;
      e.target.disabled=true;
      run(()=>phoneAccounts(next));
    };
  }
}
async function usePhone(account){
  const {ref,previous}=accountContext;
  required(ref.project&&ref.workspace===dir.workspace,'Select the phone repository again.');
  const c=phoneProfiles.find(x=>x.id===account);
  required(!account||c,'Choose an available connection.');
  await rpc('useAccount',{...ref,previous,account});
  github='';githubCheck=0;
  overview.delete(keyOf({kind:'phone',site:ref.workspace,path:ref.project}));
  close();
  await choosePhone(ref.project,'sync');
  notify(c?'Selected @'+c.login+' for '+ref.project+'.':'Cleared the account for '+ref.project+'.');
}
function newToken(){
  return field('accountName','Connection name','','text','Defaults to GitHub login')+
    field('token','Personal access token','','password','github_pat_…')+
    small('Verified with GitHub and saved with Android Keystore. For pushes grant Contents read and write for this repository.');
}
async function storeAccount(id){
  const token=value('token').trim();
  required(token,'Enter a GitHub token.');
  $('token').value='';
  return rpc('saveAccount',{account:id,token,label:value('accountName').trim()});
}
async function hub(action,chosen='',remote=''){
  const saved=await rpc('accounts');
  const fresh=['get','create'].includes(action);
  const linked=chosen||(action==='get'?'':summary.account);
  const use=saved.some(c=>c.id===linked)?linked:'';
  const write=['push','create'].includes(action);
  const choice=use||(linked?'missing':!saved.length&&write?'new':'');
  dialog(verbs[action],(action==='get'?hint('Creates a new phone folder. An empty GitHub repository is fine. Commit history stays on GitHub.'):
    action==='create'?hint('Creates an empty private repository under your own account. You’ll confirm the name first.'):small(locationText()))+
    '<label class="field">Phone connection<select id="phoneAccount"><option value="">'+(write?'Choose an account':'Public read · no token')+'</option>'+
      (linked&&!use?'<option value="missing" disabled>Connection removed · choose again</option>':'')+
      saved.map(c=>'<option value="'+E(c.id)+'">'+E(c.label)+' · @'+E(c.login)+'</option>').join('')+
      '<option value="new">Add and save a token…</option></select></label>'+
    '<div id="addPhoneToken">'+newToken()+'</div>'+
    field('remote','GitHub repository',remote||(fresh?'':summary.remote),'text','owner/name')+
    (action==='create'?'':field('ref','Branch · blank uses the default',fresh||remote?'':summary.ref,'text','main'))+
    small('Check the login and target before continuing. Connecting, cloning, pushing or pulling remembers this selection for the folder.'),
    btn('inspect',action==='create'?'Review creation':'Compare','primary',action));
  const picker=$('phoneAccount');
  picker.value=choice;
  picker.onchange=()=>{$('addPhoneToken').hidden=picker.value!=='new';if(picker.value!=='new')$('token').value='';};
  picker.onchange();
}
function importChoice(mode){
  dialog('Import working files',hint(mode==='new'?'Create a new phone folder.':'Review replacements in '+title()+'.'),
    btn('pick','Extracted folder','',mode+'-folder','folder')+btn('pick','ZIP file','primary',mode+'-zip','archive'));
}
async function present(request,args,target=''){
  const result=await rpc(request,args);
  if(result.remote){github=result.user||'Public access';githubCheck=Date.now();chrome();}
  const clean={...args};delete clean.token;
  plan={view:result,args:clean,target};
  drawPlan();
}
function drawPlan(){
  const {view:r,args:a,target}=plan,action=r.action;
  const checkout=['switch','merge','stash','restore'].includes(action),link=action==='connect',push=action==='push',fresh=!a.project;
  const text=verbs[action],canApply=checkout||link||fresh||r.rows.length>0;
  let body=row(a.project||'New phone folder',dir.label, badge('Phone'),'phone');
  if(r.remote)body+=row(r.remote,r.branch+' · '+(short(r.head)||'Empty repository'),badge(r.user?'@'+r.user:'Public'),'link');
  if(target)body+=row(target,checkout?'Local Git':'Server working copy',badge(checkout?'Phone':'Server',checkout?'':'server'));
  if(r.wrapper)body+=hint('All files are inside '+r.wrapper+'. Keep that folder or remove just the outer level.')+btn('strip','Remove outer folder','link');
  if(fresh)body+=field('newName','New phone folder',r.remote?leaf(r.remote):r.wrapper?r.wrapper.replace(/\/$/,''):target?leaf(target):'');
  if(link)body+=hint('Remember this target for this project. Files stay unchanged.');
  else if(checkout){
    body+=hint('Apply this whole change to the phone working copy. Review all removals first.',r.rows.some(x=>x.kind==='Remove'))+
      r.rows.map(x=>row(x.path,size(x.size),badge(x.kind,x.kind==='Remove'?'warn':''))).join('');
    if(['stash','merge'].includes(action))body+=profile();
  }else{
    if(push&&summary.last&&summary.last!==r.head)body+=hint('The remote revision differs from the last check. Review other devices’ work before replacing anything.',true);
    body+=hint(r.rows.length?'Only selected files will change. Replace overwrites the destination file. Other files stay in place.':
        fresh?'This creates an empty phone project.':'No files to add or replace.',r.rows.some(x=>x.kind==='Replace'));
    if(r.rows.length)body+=pickTools()+choices(r.rows);
    if(push&&canApply)body+=field('message','GitHub commit message');
  }
  dialog('Review · '+text,body,btn('close','Cancel')+(canApply?btn('apply',fresh?'Create on phone':text,'primary'):''));
}
async function applyPlan(){
  const {view:r,args:a}=plan,action=r.action,link=action==='connect';
  const fields={...a,ticket:r.ticket,paths:picks(modal,r.rows)};
  if($('newName'))fields.name=value('newName').trim();
  if($('message')){fields.message=value('message').trim();required(fields.message,'Enter a commit message.');}
  if($('author'))Object.assign(fields,readProfile());
  if(!link&&!['switch','merge','stash','restore'].includes(action)&&r.rows.length)required(fields.paths.length,'Select files to transfer.');
  if(!a.project){required(fields.name,'Enter a new folder name.');required(!dir.folders.includes(fields.name),'Choose a new folder name.');}
  if(a.boot)required(active()&&same(a,server),'The server changed. Compare the copies again.');
  const finish=async reviewed=>{
    let result;
    try{result=await rpc(link?'link':'apply',reviewed);}finally{plan=null;close();}
    if(['push','pull','connect'].includes(action)){
      if(action==='connect'&&isPhone())save('only.'+ident(),false);
      overview.delete(ident());
      if(['pull','push'].includes(action)&&r.rows.some(x=>!x.ignored&&!fields.paths.includes(x.path)))overview.set(ident(),{sync:'Review remaining files'});
    }
    if(!a.project)await choosePhone(result);
    else await reload();
    const transferred=a.boot?(' · '+(action==='toPhone'?a.active+' → '+(a.project||result):a.project+' → '+a.active)):'';
    if(['pull','push','get'].includes(action)&&isPhone()&&!only(ident())){
      const key=ident(),p=phoneRef(selected.path,null);
      rpc('overview',{...p,online:true}).then(v=>{
        if(only(key))return;
        overview.set(key,{changes:v.changes,sync:v.issue?'Check GitHub again':[v.moved?'GitHub changed':'',v.different?v.different+' different':'',v.remoteOnly?v.remoteOnly+' only on GitHub':''].filter(Boolean).join(' · '),issue:v.issue||'Compared just now'});
        refreshMarkers()
      }).catch(()=>{overview.set(key,{sync:'Recheck GitHub'});refreshMarkers()});
    }
    notify(verbs[action]+' complete'+(action==='push'?' · '+short(result):transferred));
  };
  if(action==='push'){
    const marked=new Set(fields.paths);
    fields.integrityConfirm=await phoneReview(r.rows.filter(x=>marked.has(x.path)),r,'Push').open();
    if(fields.integrityConfirm===false)return;
  }
  return action==='push'?confirmIgnored(r.rows,fields,'Push to '+r.remote+' · '+r.branch,finish):finish(fields);
}
function compare(){
  required(active(),'Connect to a server first.');
  const paired=load('pairs',{})[ident()];
  const projects=dir.folders.slice();
  const first=isPhone()&&ready()?selected.path:paired?.project;
  if(projects.includes(first))projects.splice(0,0,projects.splice(projects.indexOf(first),1)[0]);
  dialog('Compare working copies',
    '<label class="field">Phone<select id="phoneCopy">'+opts(projects.map(p=>[p,p]).concat([['','Create a new phone folder']]))+'</select></label>'+
    '<label class="field">Server<select id="serverCopy">'+opts(cached.map(r=>[r.path,r.path]))+'</select></label>'+
    hint('Opening a different server copy changes the server’s active repository. Each comparison shows a single direction. No commits are copied.')+
    check('pair','Remember this pair',!!paired),
    btn('compareRun','To phone','','toPhone','down',!cached.length)+btn('compareRun','To server','primary','toServer','upload',!cached.length));
  const chosen=!isPhone()&&ready()?selected.path:paired?.port===number?paired.path:server.active;
  if(cached.some(x=>x.path===chosen))$('serverCopy').value=chosen;
}
async function compareRun(action){
  const project=value('phoneCopy'),path=value('serverCopy'),pair=$('pair').checked;
  required(project||action==='toPhone','Select an existing phone project to copy to the server.');
  required(active()&&path,'Select a connected server project.');
  if(path!==server.active){
    const prev=server;
    if(!window.confirm('Switch the active server repository for all clients to '+path+'?'))return;
    await apiAt(prev,'repo',{path});await probe();
    required(active()&&server.boot===prev.boot&&server.active===path,'The server selection changed. Compare again.');
  }
  if(project){
    const pairs=load('pairs',{});
    const pk=keyOf({kind:'phone',site:dir.workspace,path:project}),sk=keyOf({kind:'server',site:String(number),path});
    function forget(key){const other=pairs[key]?.other;if(other&&pairs[other]?.other===key)delete pairs[other];delete pairs[key];}
    if(pair){
      forget(pk);forget(sk);
      pairs[pk]={other:sk,label:'Server · '+path,port:number,path};
      pairs[sk]={other:pk,label:'Phone · '+project,project};
    }else if(pairs[pk]?.other===sk){forget(pk);}
    save('pairs',pairs);
  }
  const details=project?await rpc('summary',phoneRef(project,null)):null;
  await present('review',{...phoneRef(project,details),...server,action},path);
}
function settings(){
  const scale=load('scale',100);
  return head('Settings','Display preferences apply across this workspace.')+
    grid(colours.cardHTML()+card('Display','<label class="field">Text size · <span id="scaleValue">'+scale+'%</span>'+
      '<input id="scale" type="range" min="85" max="130" step="5" value="'+scale+'"></label>'+check('compact','Compact layout',load('compact',false)))+
      (native&&active()?card('Share a theme','<p>Apply a theme saved on the connected server or send a new copy there.</p>'+actions(btn('transferTheme','Server themes'))):''),
      card('Developer',check('workspaceDev','Workspace diagnostics',load('workspaceDev',false))+
       (load('workspaceDev',false)?hint(['App '+(app.version||'web'),'Service '+(server.version||'offline'),innerWidth+' × '+innerHeight,
        'Theme '+document.documentElement.dataset.palette,dir.folders.length+' phone projects',cached.length+' server copies',navigator.onLine?'Online':'Offline'].join(' · '))+
        actions(toolLink('dev','Service diagnostics')):small('Show build, display, connection and workspace details.')))+
      (native?setupPhone():'')+serverInfo()+actions(toolLink('serviceSettings','Server settings'))+(native?card('App & recovery',actions(go('updates','Updates'),btn('recovery','Recovery tools'))):''));
}
function display(){
  document.documentElement.style.setProperty('--base',(load('scale',100)*.16)+'px');
  document.documentElement.dataset.density=load('compact',false)?'compact':'normal';
}
function updates(){
  if(!native)return head('Updates')+card('Server software',serverVersionUI()+small('Preview and install server updates in Server settings.')+actions(toolLink('serviceSettings','Server settings')));
  return head('Updates','Published releases only. Android asks before installing.')+grid(
    card('Layaider for Android',row('Installed · '+app.version,app.repo,app.available?badge(app.available):'','phone')+
      hint(app.status||'Check GitHub for a newer release.')+
      check('automatic','Check automatically',app.automatic)+
      actions(btn('check','Check now','','','sync',app.busy),app.available?btn(app.downloaded?'install':'download',app.downloaded?'Install update':'Download APK','primary','','down',app.busy):'')),
    card('Optional server',serverVersionUI()+'<p>The service ZIP contains the server that matches this installed app. Saving a ZIP does not replace a running service.</p>'+
      small(app.serviceStatus||'')+small(active()?'Running server · '+server.version+(app.version!==server.version?' · check compatibility':' · matching release'):'Service unreachable · installed version unknown')+
      actions(btn('guide','Stopped service updater','primary','startup'),btn('serviceZip','Save service ZIP','','','archive'),toolLink('serviceSettings','Server settings'))));
}
async function refreshUpdates(op='updates',args={}){
  clearTimeout(updateTimer);
  const before=app.available;
  app=await rpc(op,args);
  refreshMarkers();
  if(before!==app.available&&app.available)notify('Release '+app.available+' is available.');
  if(current==='updates'&&!modal.open&&!document.querySelector('dialog[open]'))page.innerHTML='<section>'+updates()+'</section>';
  if(app.busy)updateTimer=setTimeout(()=>refreshUpdates().catch(showError),1300);
}
function inbox(){
  return head('Notifications','Activity on this device.',actions(btn('readAll','Mark all read'),btn('clearNotes','Clear')))+
    (notes.length?notes.map((n,i)=>'<div class="note" data-note="'+i+'"><div class="head"><div class="grow">'+
      (!n.read?'<i class="dot on"></i> ':'')+'<b>'+E(n.repo)+'</b>'+small(new Date(n.when).toLocaleString())+'</div>'+
      icon('dismissNote','Dismiss','x',i)+'</div><p>'+E(n.text)+'</p></div>').join(''):hint('You’re all caught up.'));
}
function removeNote(index){
  const deleted=index===null?notes.splice(0):notes.splice(index,1);
  if(!deleted.length)return;
  undoNote={deleted,index:index||0};save('notes',notes);chrome();
  page.innerHTML='<section>'+inbox()+'</section>';toast(index===null?'Notifications cleared':'Dismissed',true);
}
let swipe=null;
page.addEventListener('pointerdown',e=>{
  const el=e.target.closest('.note');
  if(!el||e.target.closest('button')||!e.isPrimary)return;
  swipe={el,id:e.pointerId,x:e.clientX,y:e.clientY};
  el.setPointerCapture(e.pointerId);
});
page.addEventListener('pointermove',e=>{
  if(swipe?.id!==e.pointerId)return;
  const dx=e.clientX-swipe.x;
  if(Math.abs(dx)>Math.abs(e.clientY-swipe.y)+8)swipe.el.style.transform='translateX('+dx+'px)';
});
function endSwipe(e){
  if(swipe?.id!==e.pointerId)return;
  const {el,x,y}=swipe;swipe=null;
  el.style.transform='';
  const dx=Math.abs(e.clientX-x);
  if(e.type==='pointerup'&&dx>Math.min(95,el.offsetWidth*.28)&&dx>Math.abs(e.clientY-y)*1.6)removeNote(+el.dataset.note);
}
for(const event of ['pointerup','pointercancel','lostpointercapture'])page.addEventListener(event,endSwipe);


function diffView(before,after){
  const l=before.split('\n'),r=after.split('\n');let start=0,last=0;
  while(start<l.length&&start<r.length&&l[start]===r[start])start++;
  while(last<Math.min(l.length,r.length)-start&&l[l.length-1-last]===r[r.length-1-last])last++;
  const lines=(rows,prefix,cls)=>rows.map(x=>'<div class="'+cls+'">'+prefix+E(x)+'</div>').join('');
  return '<div class="diff">'+lines(l.slice(Math.max(0,start-3),start),'  ','')+lines(l.slice(start,l.length-last),'− ','del')+
    lines(r.slice(start,r.length-last),'+ ','add')+lines(r.slice(r.length-last,r.length-last+3),'  ','')+'</div>';
}
async function reload(read=true){
  chrome();
  let html;
  try{
    if(['home','repos','settings','services'].includes(current)&&read)await directory();
    if(['files','git','sync'].includes(current)&&!ready()){
      html=head(nav[current][0],locationText())+hint(selected?'This copy is unavailable or needs to be selected again. Open it from Repositories to continue.':'Choose a phone or server working copy first.')+
        actions(go('repos','Repositories','primary'),go('services','Connections'));
    }else{
      if(['home','git','files','sync'].includes(current)&&isPhone()&&ready()&&(read||!summary)){
        summary=await rpc('summary',phoneRef(selected.path,null));
        if(['git','sync'].includes(current))phoneProfiles=await rpc('accounts');
      }
      switch(current){
        case 'repos':html=repos();break;
        case 'files':html=await files();break;
        case 'git':html=isPhone()?phoneGit():await svc.git();break;
        case 'sync':html=isPhone()?phoneSync():await svc.sync()+copyTools();break;
        case 'services':html=services();break;
        case 'tools':html=toolsPage();break;
        case 'settings':html=settings();break;
        case 'updates':if(native)await refreshUpdates();html=updates();break;
        case 'inbox':html=inbox();break;
        default:html=home();
      }
    }
  }catch(e){html=head(nav[current][0],locationText())+hint(e.message,true)+actions(btn('refresh','Try again'),go('repos','Repositories'),go('settings','Settings'));}
  if(ready()&&isPhone()&&summary&&['home','files','git','sync'].includes(current)){
    const item=overview.get(ident())||{};
    overview.set(ident(),{...item,changes:summary.changes.length});
  }
  page.innerHTML='<section>'+((ready()&&['git','sync','files','home'].includes(current))?toolStrip():'')+html+'</section>';
  if(current==='repos'&&$('repoFilter')){$('repoFilter').value=filter;LC.layout(page.firstElementChild,'repos');}
  if(current==='git'&&isPhone())updatePicks();
  if(current==='settings')colours.wire();
  if(current==='repos'&&read&&catalogue().some(r=>!overview.has(keyOf(r))))setTimeout(()=>{
    if(current==='repos'&&!busy&&!modal.open&&!$('findRepo')?.matches(':focus'))run(()=>checkProjects(false));
  },350);
  chrome();
}
async function navigate(key){
  if(!Object.prototype.hasOwnProperty.call(nav,key))return;
  if(navigation.isTool(key)){
    menu(false);close();
    if(!navigation.state(key,availability()).open)return accessInfo(key);
    return enterPanel(key);
  }
  if(!navigation.state(key,availability()).open&&!editor){
    menu(false);close();return accessInfo(key);
  }
  if(editor&&value('editor')!==editor.original&&!window.confirm('Discard unsaved edits in this file?'))return;
  menu(false);close();editor=null;
  if(current!==key){folder='';query='';}
  current=key;
  await reload();window.scrollTo(0,0);
}
let themeContext;
async function act(name,arg){
  if(name.startsWith('svc-')){
    if(['svc-clone','svc-new','svc-account'].includes(name))svc=service({...server});
    const result=await svc.action(name,arg);
    if(active()&&ready()&&!isPhone()&&['svc-confirm','svc-fetch','svc-unstage','svc-stage'].includes(name)){
      const key=ident(),snap={...server};
      apiAt(snap,'attention',{mode:'local'}).then(data=>{
        if(!same(snap,server))return;
        const r=data.repos.find(x=>x.path===snap.active);
        if(!r)return;
        overview.set(key,{changes:r.changes,localOnly:r.localOnly,sync:r.action||(r.ahead&&r.behind?'Diverged':r.ahead?r.ahead+' ahead':r.behind?r.behind+' behind':''),issue:r.issue});
        refreshMarkers();
      }).catch(()=>{});
    }
    return result;
  }
  switch(name){
    case 'menu':return menu(true);
    case 'dismiss':return menu(false);
    case 'close':return close();
    case 'colours':return colours.open();
    case 'refresh':
      if(editor)return act('verify');
      if(enabled)await probe();
      return reload();
    case 'connect':
      enabled=save('enabled',true);await probe();await serverVersion();await reload();
      return toast(online?'Connected':'Server offline. Phone files are available.');
    case 'port':return dialog('Local server',field('port','Port on this phone',number,'number')+small('Use the port printed by Layaider at startup.'),btn('setPort','Connect','primary'));
    case 'setPort':{
      const portNo=Number(value('port'));required(Number.isInteger(portNo)&&portNo>0&&portNo<=65535,'Enter a port from 1 to 65535.');
      serverRelease=null;number=save('port',portNo);cached=load('servers.'+number,[]);bound=null;close();return act('connect');
    }
    case 'off':enabled=save('enabled',false);await probe();return reload();
    case 'details':return accessInfo(arg);
    case 'legacy':close();return native?rpc('advanced',{port:number,panel:false,tab:'status'}):location.assign('/');
    case 'shellCheck':close();return enterPanel('live',true);
    case 'retryTool':
      enabled=save('enabled',true);await probe();close();
      if(!editor)await reload(false);
      return accessInfo(arg);
    case 'browser':
      if(online)await probe(true);
      return online?rpc('browser',{port:number}):accessInfo('services');
    case 'storage':
      if(dir.label&&!window.confirm('Choose a repository root? No files will be moved. Reopen the original folder to access its local history.'))return;
      dir=await rpc('pick',{kind:arg});folderError='';if(isPhone()&&selected.site!==dir.workspace)remember(null);
      return navigate('repos');
    case 'profiles':{
      const phone=isPhone()&&ready();
      const options=phone?btn('phoneAccounts','Switch phone account','primary',selected.path):active()&&server.active?btn('svc-account','Switch server account','primary'):'';
      if(phone){
        await phoneAccounts(selected.path);
        modal.querySelector('#dialogError').before(Object.assign(document.createElement('div'),{innerHTML:actions(go('services','Connections'),go('sync','Sync'))}));
        return;
      }
      return dialog('GitHub profiles',hint(active()&&server.active?'Server · '+server.active:'Choose a connected repository to associate an account.')+actions(options,go('services','Connections'),go('sync','Sync')));
    }
    case 'reminders':return LayaFlags.manage(arg,catalogue().find(r=>keyOf(r)===arg)?.path||title(),['Git','Sync'],refreshMarkers);
    case 'updateReminders':return LayaFlags.manage(updateKey(),'App and service',['Updates'],refreshMarkers,updateTag());
    case 'serviceRelease':await serverVersion();return reload(false);
    case 'only':{
      const r=catalogue().find(r=>keyOf(r)===arg);required(r,'Choose the repository again.');
      const enabled=!only(arg);
      if(r.kind==='phone')save('only.'+arg,enabled);
      else {required(active(),'Connect this server first.');await apiAt(server,'attention',{mode:'localOnly',path:r.path,enabled})}
      overview.delete(arg);await checkProjects(false);
      return toast(enabled?'Local only. Sync reminders and automatic remote checks paused.':'Sync enabled. Check all to refresh.');
    }
    case 'pickProject':return pickProject();
    case 'workbench':return workbench(arg);
    case 'compareFile':return workbench('compare',arg);
    case 'compareCommit':return workbench('compare','',arg);
    case 'projectActions':{
      if(editor&&value('editor')!==editor.original)return toast('Save or close the current draft first.');
      if(editor)await navigate('repos');
      return dialog('Add a working copy',(native&&dir.label?card('Phone',actions(btn('new','New on phone'),btn('hub','Get from GitHub','primary','get'),btn('import','Import ZIP or folder','','new'))):native?setupPhone():'')+
        (active()?card('Server',actions(btn('svc-new','New on server'),btn('svc-clone','Clone GitHub'),toolLink('serverRepos','Add existing'))):hint('Connect the server to manage its folders.')));
    }
    case 'duplicate':return dialog('Duplicate working files',row(arg,dir.label)+hint('Creates a new phone folder without private files, ignored untracked files, accounts or Git history.')+field('duplicateName','New folder',arg+'-copy'),btn('makeDuplicate','Create copy','primary',arg));
    case 'makeDuplicate':{
      const name=value('duplicateName').trim();
      await rpc('duplicate',{...phoneRef(arg,null),name});
      close();return choosePhone(name,'repos');
    }
    case 'checkProjects':return checkProjects(true);
    case 'checkLocal':return checkProjects(false);
    case 'jump-files':case 'jump-git':case 'jump-sync':case 'choose':case 'pin':{
      const dest=name.startsWith('jump-')?name.slice(5):name==='choose'&&!load('followWork',false)?current:'';
      if(name!=='pin'&&editor&&value('editor')!==editor.original&&!window.confirm('Discard unsaved edits before switching?'))return;
      const r=catalogue().find(r=>keyOf(r)===arg);
      required(r,'Repository list changed. Refresh the list.');
      if(name==='pin'){
        const pins=load('pins',[]);save('pins',pins.includes(arg)?pins.filter(k=>k!==arg):[arg,...pins]);
        return reload(false);
      }
      if(r.kind==='phone')return choosePhone(r.path,dest);
      if(!active())return navigate('services');
      if(server.active!==r.path&&server.active){
        return dialog('Switch server repository?',row('Current',server.active)+row('Open',r.path)+hint('Other clients connected to this service also use its active repository.'),
          btn(dest?'select-'+dest:'select','Switch repository','primary',r.path));
      }
      return select(r.path,dest);
    }
    case 'select-sync':case 'select-git':case 'select-files':case 'select-home':case 'select-repos':case 'select-services':case 'select-updates':case 'select-tools':case 'select-settings':case 'select-inbox':return select(arg,name.slice(7));
    case 'select':return select(arg);
    case 'filter':filter=arg;return reload(false);
    case 'new':return dialog('New phone repository',small(dir.label)+field('project','Folder name')+small('Local Git starts on main. You can connect GitHub in Sync.'),btn('create','Create','primary'));
    case 'create':{
      const project=value('project').trim();
      await rpc('create',phoneRef(project,null));await choosePhone(project);return notify('Phone repository created.');
    }
    case 'file':return openFile(arg);
    case 'folder':folder=arg;return reload();
    case 'save':return saveFile();
    case 'discard':return navigate('files');
    case 'verify':
      if(editor.phone)return toast('Your draft is still open.');
      await probe();
      if(active()&&same(server,editor.target))bound=editor.target;
      $('editHint').innerHTML=ready()?hint('Same server and repository. Save will check for newer edits.'):hint('The server is unavailable or changed. Copy your draft before leaving.',true);
      return;
    case 'diff':{
      const path=changeRows()[arg].path;
      const d=await rpc('diff',{...phoneRef(),path});
      return dialog(path,small('Changed region · previous and working versions')+diffView(d.before,d.after));
    }
    case 'all':case 'none':
      (modal.open?modal:page).querySelectorAll('.pick').forEach(c=>{if(name==='none'||!c.hasAttribute('data-ignored'))c.checked=name==='all';});if(!modal.open)updatePicks();return;
    case 'phoneReview':return phoneReview(summary.changes).open();
    case 'commit':{
      const paths=picks(page,changeRows());required(paths.length,'Select files to commit.');
      return dialog('Commit on '+summary.branch,small(locationText())+field('message','Commit message')+profile()+'<details><summary>'+paths.length+' files selected</summary>'+paths.map(p=>row(p)).join('')+'</details>',
        btn('makeCommit',changeRows().some(r=>r.ignored&&paths.includes(r.path))?'Review ignore override':'Commit '+paths.length+' files','primary'));
    }
    case 'ignoreNext':return pendingOverride?.();
    case 'makeCommit':{
      const fields={...phoneRef(),...readProfile(),message:value('message').trim(),paths:picks(page,changeRows())};
      required(fields.message,'Enter a commit message.');
      const marked=new Set(fields.paths);
      fields.integrityConfirm=await phoneReview(changeRows().filter(r=>marked.has(r.path)),null,'Commit').open();
      if(fields.integrityConfirm===false)return;
      return confirmIgnored(changeRows(),fields,'Commit on '+summary.branch,async reviewed=>{
        const sha=await rpc('commit',reviewed);
        const local=only(ident())||!summary.remote;
        overview.set(ident(),{changes:0,sync:local?'':'Review phone changes for GitHub'});
        close();await navigate(local?'git':'sync');return notify('Committed '+short(sha)+' on this phone.'+(local?'':' Review Sync before publishing.'));
      });
    }
    case 'branch':case 'stash':
      return dialog(name==='branch'?'Create branch':'Stash changes',field('ref',name==='branch'?'New branch name':'Stash label')+
        small(name==='branch'?'This leaves '+summary.branch+' checked out.':'Review the files that will be reset to the last commit.'),
        btn('ref',name==='branch'?'Create':'Review','primary',name));
    case 'ref':{
      const ref=value('ref').trim();
      if(arg==='stash')return present('checkoutReview',{...phoneRef(),ref,action:'stash'},ref);
      await rpc('branch',{...phoneRef(),ref});close();await reload();return notify('Created '+ref+'.');
    }
    case 'switch':case 'merge':case 'restore':return present('checkoutReview',{...phoneRef(),ref:arg,action:name},arg);
    case 'export':case 'bundle':
      await rpc('pick',{...phoneRef(),kind:name,name:title()});return notify(name==='bundle'?'Git bundle saved.':'Working files exported.');
    case 'import':return importChoice(arg);
    case 'pick':{
      const [mode,kind]=arg.split('-');
      return present('pick',{...(mode==='new'?phoneRef('',null):phoneRef()),kind});
    }
    case 'strip':
      plan.view=await rpc('strip',{...plan.args,ticket:plan.view.ticket});return drawPlan();
    case 'apply':return applyPlan();
    case 'hub':return hub(arg);
    case 'hideGuide':save('setupSeen',true);return reload();
    case 'guide':save('setupSeen',true);
      close();
      return SetupGuide.open({native,app,number,tab:arg,rpc,
        check:async()=>{if(enabled)await probe(true);required(active(),'Connect the Layaider service first, then check again.');return apiAt({...server},'maintenance');},
        connect:async port=>{if(native){number=save('port',port);enabled=save('enabled',true);}await probe();await reload();return active();},
        post:body=>apiAt({...server},'maintenance',body)});
    case 'phoneAccounts':return phoneAccounts(arg||undefined);
    case 'usePhone':return usePhone(arg);
    case 'clonePhone':return hub('get',arg);
    case 'editAccount':{
      const c=arg&&(await rpc('accounts')).find(x=>x.id===arg);
      return dialog(c?'Replace token for @'+c.login:'Add phone connection',newToken(),btn('saveAccount','Verify and save','primary',arg));
    }
    case 'saveAccount':
      await storeAccount(arg);return phoneAccounts(accountContext.ref.project);
    case 'forgetAccount':
      if(!window.confirm('Remove this connection from every phone repository that uses it?'))return;
      await rpc('forgetAccount',{account:arg});githubCheck=0;await reload();return phoneAccounts(accountContext.ref.project);
    case 'inspect':{
      const remote=value('remote').trim();
      required(remote,'Enter owner/name.');
      let account=value('phoneAccount');
      required(account!=='missing','Choose a connection again.');
      if(account==='new'){
        const profile=await storeAccount('');
        account=profile.id;
        $('phoneAccount').add(new Option(profile.label+' · @'+profile.login,account));
        $('phoneAccount').value=account;
        $('phoneAccount').onchange();
        toast('Saved @'+profile.login+' on this phone.');
      }
      if(['create','push'].includes(arg))required(account,'Select a saved connection or add a token.');
      if(arg==='create'){
        creation={remote,account};
        return dialog('Create a private repository?',row(remote,$('phoneAccount').selectedOptions[0].text+' · private · empty repository','','link')+
          hint('This creates the repository on GitHub. Connect it separately after creation.'),btn('createRemote','Create on GitHub','primary'));
      }
      const args={...(arg==='get'?phoneRef('',null):phoneRef()),remote,account,ref:value('ref').trim(),action:arg==='get'?'pull':arg};
      return present('review',args);
    }
    case 'createRemote':{
      const input=creation;
      try{await rpc('createRemote',input);}finally{close();}
      notify('Created '+input.remote+' on GitHub.');
      return hub('connect',input.account,input.remote);
    }
    case 'unlink':
      if(!window.confirm('Forget the GitHub target for this phone folder?'))return;
      await rpc('unlink',phoneRef());return reload();
    case 'compare':return compare();
    case 'compareRun':return compareRun(arg);
    case 'transferTheme':{
      themeContext={...server};const {themes}=await apiAt(themeContext,'themes');
      return dialog('Server themes',themes.map(t=>row(t.name,'',btn('useTheme','Apply','link',t.name))).join('')+
        field('themeName','Save current colours under a new name'),btn('shareTheme','Save to server','primary'));
    }
    case 'useTheme':case 'shareTheme':
      required(active()&&same(themeContext,server),'Reconnect and open server themes again.');
      if(name==='useTheme')colours.apply((await apiAt(themeContext,'themes/read?name='+encodeURIComponent(arg))).theme);
      else await apiAt(themeContext,'themes',{...colours.snapshot(value('themeName').trim()),op:'save',replace:false});
      close();return toast(name==='useTheme'?'Applied on this device.':'Theme saved on server.');
    case 'recovery':return rpc('recovery');
    case 'check':case 'download':case 'install':case 'serviceZip':return refreshUpdates(name);
    case 'readAll':notes.forEach(n=>n.read=true);save('notes',notes);return reload(false);
    case 'dismissNote':return removeNote(Number(arg));
    case 'clearNotes':return removeNote(null);
    case 'undo':
      if(undoNote){notes.splice(undoNote.index,0,...undoNote.deleted);save('notes',notes);undoNote=null;$('toast').hidden=true;return reload(false);}
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-go],[data-act]');
  if(!el||el.disabled||e.defaultPrevented||el.closest('#hcEditor'))return;
  if(busy&&el.dataset.go&&!modal.open&&!editor){pendingNavigation=el.dataset.go;return;}
  run(()=>el.dataset.go?navigate(el.dataset.go):act(el.dataset.act,el.dataset.arg||''));
});
function updatePicks(){
  const commit=page.querySelector('[data-act=commit]');if(!commit||!isPhone())return;
  const n=page.querySelectorAll('.pick:checked').length;
  const node=page.querySelector('.pick')?.closest('details:not(.ignore-list)')?.querySelector('summary');
  if(node)node.textContent='Review files · '+n+' selected · '+summary.ignored.length+' ignored';
  commit.disabled=!n;
}
document.addEventListener('input',e=>{
  if(e.target.matches('#page .pick')&&current==='git')updatePicks();
  if(e.target.id==='findRepo'){query=e.target.value;$('repoList').innerHTML=repoRows()||small('No matching repositories.');}
  if(e.target.id==='scale'){save('scale',Number(e.target.value));$('scaleValue').textContent=e.target.value+'%';display();}
});
document.addEventListener('change',e=>{
  if(e.target.id==='followWork')save('followWork',e.target.checked);
  if(e.target.id==='repoFilter'){filter=e.target.value;$('repoList').innerHTML=repoRows()||small('No matching repositories.');}
  if(e.target.id==='workspaceDev'){save('workspaceDev',e.target.checked);run(()=>reload(false));}
  if(e.target.id==='compact'){save('compact',e.target.checked);display();}
  if(e.target.id==='automatic')run(()=>refreshUpdates('automatic',{enabled:e.target.checked}));
});
modal.addEventListener('cancel',e=>{e.preventDefault();if(!busy)close();});
window.deskBack=()=>{
  const top=[...document.querySelectorAll('dialog.lc-dialog[open]')].pop();if(top){top.close();return true;}
  const approval=document.querySelector('.sg-approval[open]');if(approval){approval.close();return true;}
  if($('setupGuide')?.open){$('setupGuide').close();return true;}
  const review=document.querySelector('.ir-dialog[open]');
  if(review){review.querySelector('[data-ir="cancel"]').click();return true;}
  if(busy)return true;
  if($('hcPickShield')){$('hcPickShield').querySelector('button').click();return true;}
  if($('hcEditor')?.open){$('hcClose').click();return true;}
  if(modal.open){close();return true;}
  if(document.body.classList.contains('menu')){menu(false);return true;}
  if(editor){run(()=>navigate('files'));return true;}
  if(current==='files'&&folder){run(()=>act('folder',folder.split('/').slice(0,-1).join('/')));return true;}
  if(current==='home')return false;
  run(()=>navigate('home'));return true;
};
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('hcPickShield')&&!document.querySelector('dialog[open]'))window.deskBack();
});
async function start(){
  display();
  if(native){
    app=await rpc('updates');number=number||app.port||7070;
    window.DeskTheme.changed(colours.snapshot('Active'));
    if(app.busy)updateTimer=setTimeout(()=>refreshUpdates().catch(showError),1200);
  }
  cached=load('servers.'+number,[]);
  if(!native){
    await probe();
    if(active()&&server.active&&(!selected||selected.path===server.active)){
      bound={...server};svc=service(bound);remember({kind:'server',path:server.active,site:String(number)});
    }
  }
  const initial=native?firstRoute:location.hash.slice(1);
  if(initial&&Object.prototype.hasOwnProperty.call(nav,initial)&&!navigation.isTool(initial))current=initial;
  if(!native&&location.hash)window.history.replaceState(null,'',location.pathname);
  await reload();booted=true;
  if(active())serverVersion();
  setInterval(()=>{if(active()&&!document.hidden)serverVersion()},86400000);
  setInterval(()=>{if(!document.hidden&&!busy){
    if(native)refreshUpdates().catch(()=>{});
    if(active()&&!serverRelease)serverVersion();
  }},90000);
  setInterval(()=>{if(!document.hidden)refreshMarkers()},60000);
  if(firstRoute&&firstRoute!==current)setTimeout(()=>window.deskReturn(firstRoute),0);
  if(native&&enabled)setTimeout(background,0);
}
window.deskReturn=key=>{
  if(!Object.prototype.hasOwnProperty.call(nav,key)||navigation.isTool(key))return;
  if(!booted){firstRoute=key;return;}
  // Explicit route names only. A server page cannot issue operations through this path.
  if(busy){pendingNavigation=key;return;}
  run(async()=>{if(enabled)await probe();await navigate(key);});
};
document.addEventListener('visibilitychange',()=>{
  if(document.hidden||!booted)return;
  if(enabled)setTimeout(background,200);
  if(native&&!busy)refreshUpdates().catch(showError);
});
window.addEventListener('online',chrome);
window.addEventListener('offline',chrome);
if(native){
  window.addEventListener('message',e=>{
    if(port||e.data!=='layaider-port'||!e.ports?.[0])return;
    port=e.ports[0];
    port.onmessage=event=>{
      const msg=JSON.parse(event.data),r=requests.get(msg.id);
      if(!r)return;
      requests.delete(msg.id);
      if(msg.error)r.reject(Error(msg.error));else r.resolve(msg.result);
    };
    port.start();
    run(start);
  });
}else run(start);
})();
