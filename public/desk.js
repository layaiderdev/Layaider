/* Harbour workspace. Signed assets use a dedicated port. The browser has server access only. */
(() => {
'use strict';
const desktop=document.documentElement.hasAttribute('data-desktop');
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
const guidance=window.LayaGuidance;
const hint = (t,w=false) => '<div class="hint'+(w?' alert':'')+'">'+E(t)+guidance.markup(t,ident())+'</div>';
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
    const timed=readOps.has(op)||op==='api'&&(!args.body||args.path==='attention'||args.path==='update/check');
    if(opLabels[op]&&op!=='overview'&&op!=='updates')stage(opLabels[op],op==='pick'?'Waiting for you':'Processing');
    const timer=timed?setTimeout(()=>{requests.delete(id);reject(Error('Read timed out. Try refreshing the view.'))},op==='overview'||args.path==='attention'?110000:60000):0;
    requests.set(id,{resolve,reject,timer});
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
const keys = {phone:'Phone',server:desktop?'This PC':'Server'};
let backNavigation=false,context=null,gitTab='Changes',lastCopy='',activeDraft='',navigationTrail=[];
const setContext=(s,c)=>{
  context={...s,key:ident(),pending:c.reviewCount??c.staged.length+c.modified.length+c.untracked.length};
  const key=ident(),r=overview.get(key)||{};
  overview.set(key,{...r,branch:s.branch,changes:context.pending,
    sync:only(key)||!s.remote?'':r.moved?'Fetch to compare':s.operation?'Resolve conflicts':syncLabel(s)});
};
const gitTabs=['Changes','History','Branches','Stashes','Recovery'];
function selectTab(name){
  if(!gitTabs.includes(name))return;
  gitTab=name;
  page.querySelectorAll('[data-git-tab]').forEach(el=>el.hidden=el.dataset.gitTab!==name);
  page.querySelectorAll('[data-act=gitTab]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.arg===name)));
}
function gitSections(changes,past,branches,stashes,advanced=''){
  const sections=[changes,
    card('Commit history','<input type="search" placeholder="Search commits, authors or IDs" aria-label="Search commits" id="historyFilter">'+past+
      actions(btn('workbench','Compare revisions','','compare'))),
    card('Branches',branches),card('Stashes',stashes),
    card('Recovery',small('Review a snapshot, commit or stash before restoring individual files.')+
      actions(btn('workbench','Review backups','primary','recovery'),btn('workbench','Compare and restore','','history'),advanced))];
  return '<div class="git-tabs" aria-label="Git views">'+gitTabs.map(t=>btn('gitTab',t,'',t)).join('')+'</div>'+
    sections.map((html,i)=>'<div data-git-tab="'+gitTabs[i]+'"'+(i?' hidden':'')+'>'+html+'</div>').join('');
}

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
  if(stagedBundle){const {workspace,ticket}=stagedBundle;stagedBundle=null;rpc('cancelBundle',{workspace,ticket}).catch(()=>{});}
  saveDraft();activeDraft='';pendingOverride=null;
  if(modal.open)modal.close();
  modal.replaceChildren();
  creation=null;
  if(plan||gitApproval){gitApproval=null;plan=null;rpc('cancelPlan').catch(()=>{});}
}
function dialog(title,html,footer=''){
  saveDraft();activeDraft='';activeDraft=draftKey();modal.innerHTML='<div><div class="head"><h2 id="modalTitle">'+E(title)+'</h2>'+icon('close','Close','x')+'</div>'+html+
    '<div id="dialogError" role="alert" hidden></div></div>'+(footer?'<footer>'+footer+'</footer>':'');
  for(const notice of modal.querySelectorAll('.hint')){
    const t=notice.textContent;
    const fields=/open other copies & access/i.test(t)?[['Other copies & access',$('relatedCopies')]]:
      /enter a name or a full server path|choose a new folder under/i.test(t)?[['Server folder',$('svc-path')]]:
      /save a login for setup/i.test(t)?[['Server connection',$('svc-account')]]:[];
    if(fields.length&&fields[0][1]){notice.querySelector('.la-guide')?.remove();guidance.local(notice,fields)}
  }
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
  const field=$('message')||$('svc-message');if(field&&!field.value)field.value=drafts.get(draftKey())||'';
}
function toast(text,undo=false,scope=ident(),guides){
  clearTimeout(toastTimer);
  const links=guidance.markup(text,scope,guides);
  $('toast').innerHTML=E(text)+links+(undo?btn('undo','Undo','link'):'');
  $('toast').hidden=false;
  const expire=()=>{
    if($('toast').matches(':focus-within,:hover')){toastTimer=setTimeout(expire,1200);return;}
    $('toast').hidden=true;undoNote=null;
  };
  toastTimer=setTimeout(expire,links?12000:undo?6500:4000);
}
function notify(text,sourceName,scope=ident(),guides){
  notes.unshift({id:Date.now()+'-'+serial,when:Date.now(),text,scope,guides,repo:sourceName||(selected?keys[selected.kind]+' · '+title():'Layaider'),read:false});
  save('notes',notes=notes.slice(0,75));chrome();toast(text,false,scope,guides);
}
function showError(e){
  const text=e.message||String(e);
  if(text==='Cancelled')return;
  if(modal.open&&$('dialogError')){
    const error=$('dialogError');
    error.hidden=false;error.innerHTML=hint(text,true);
    const fields=[
      [/enter a commit message|nonempty commit message|keep the message to/i,['message','svc-message']],
      [/choose a (?:saved account|github profile) or public access/i,['svc-account']],
      [/use owner\/repository/i,['svc-url']],
      [/choose a project folder|new local folder for the clone/i,['svc-path']],
      [/choose a new name|stash name|branch name/i,['project','cloneName','newName','ref','svc-branch']],
      [/use the full commit id/i,['svc-hash']],
      [/at least one repository|one working copy/i,['filterCopies','groupCopies','relatedCopies']],
      [/enter (?:owner\/(?:repository|name)|a github repository url)/i,['remote','svc-repository','svc-url']],
      [/confirm the exact local branch/i,['confirmBranch']],
      [/confirm the (?:exact )?destination/i,['confirmRemote']],
      [/separate backup branch|different stash name|select a branch first/i,['ref','publishAs','svc-ref']],
      [/new (?:phone )?folder|review the folder name/i,['cloneName','newName','bundleFolder','project','svc-path']],
      [/commit author and email/i,['author','email']],
      [/authentication or commit identity/i,['applyLogin','applyAuthor']],
      [/enable replacement/i,['replaceBindings']],
      [/check the label, name and email/i,['mergeLabel','mergeAuthor','mergeEmail']],
      [/choose a connection again|select a saved connection or add a token/i,['phoneAccount','token']],
      [/enter a github token/i,['token']],
      [/select an existing phone project/i,['phoneCopy']],
      [/select a connected server project/i,['serverCopy']],
      [/folder name does not match/i,['eraseName']],
      [/path readable by this service/i,['servicePath']],
      [/enter a port/i,['port']]
    ];
    const ids=e.field?[e.field]:fields.find(([rx])=>rx.test(text))?.[1]||[];
    const controls=ids.map($).filter(f=>f&&modal.contains(f)&&!f.closest('[hidden]'));
    if(/select at least one section|select files to transfer|choose files|select ignored files|select at least one repository/i.test(text)){
      const first=modal.querySelector(/repository/i.test(text)?'[data-binding]:not([hidden]) input:not(:disabled)':'input[type=checkbox]:not(:disabled)');
      if(first)controls.push(first);
    }
    if(controls.length){
      error.querySelector('.la-guide')?.remove();
      guidance.local(error,controls.map(f=>['Go to '+(f.labels?.[0]?.firstChild?.textContent.trim().slice(0,44)||'selection'),f]));
    }
    $('dialogError').scrollIntoView({block:'nearest'});
  }else dialog('Couldn’t finish',hint(text,true),btn('close','Close'));
}
const activity=window.LayaActivity, inFlight=new Set(),drafts=new Map();
let foreground=null,updateJob=null,updateStart=0,rendered='',lastDelay=0;
const locationName=()=>selected?keys[selected.kind]+' · '+title():'Layaider';
const draftKey=()=>activeDraft||JSON.stringify([ident(),isPhone()?summary?.branch:context?.branch||server.active]);
const saveDraft=()=>{const el=$('message')||$('svc-message');if(el)drafts.set(draftKey(),el.value)};
const labels={'tx-panel':'Reading Termux setup','tx-auto':'Preparing server setup','tx-test':'Testing command access','tx-confirm':'Applying approved Termux settings','tx-file':'Checking Termux properties',refresh:'Refreshing workspace',profiles:'Loading accounts',wireReview:'Reviewing GitHub',wireApply:'Updating Git',
 commitPush:'Committing files',commitPull:'Committing files',makeCommit:'Committing files',saveAssignments:'Assigning repositories',
 finishMerge:'Saving connection',verifyLogin:'Verifying GitHub account',decision:'Updating working files',save:'Saving file',saveAccount:'Saving account',apply:'Applying reviewed changes',makeDuplicate:'Copying repository',
 ref:'Updating Git reference',ackRecovery:'Confirming recovery',
 'svc-confirm':'Applying reviewed action','svc-preview':'Comparing commits','svc-fetch':'Fetching Git data',
 'svc-decision':'Reviewing files',import:'Importing files',bundle:'Exporting bundle',connect:'Connecting to service',
 serviceRelease:'Checking release',serviceZip:'Saving service archive',openFile:'Opening file',compareRun:'Comparing files'};
const writeActions=new Set(['makeCommit','commitPush','commitPull','saveAssignments','finishMerge','decision',
 'lifeApply','bundleRestore','applyService','save','createRemote','wireApply','svc-confirm','svc-operation','import','clearPhone','useAccount','forgetAccount',
 'makeDuplicate','create','unlink','authorSave','apply','saveAccount','ref','ackRecovery']);
const readOps=new Set(['summary','overview','accounts','directory','links','updates','diff','read','reviewFile','accountFor']);
const opLabels={summary:'Reading working files',directory:'Reading folders',accounts:'Reading saved connections',links:'Reading repository links',
 gitReview:'Checking remote history',gitApply:'Applying reviewed Git action',pick:'Choose a file or folder',commit:'Recording selected changes',fileDecision:'Saving file decisions',review:'Preparing review',saveAccount:'Verifying connection',mergeAccounts:'Saving merged profile',useAccount:'Assigning connection'};
function stage(label,state){
 if(foreground&&label)foreground.step(label,state);
}
function noteAt(text,location,scope,guides){notify(text,location||'Layaider',scope,guides)}
activity.configure({note:noteAt,developer:()=>load('workspaceDev',false),visit:j=>{
 if(busy||modal.open||document.querySelector('dialog[open]'))return toast('Finish the current action first.');
 if(j.scope&&ident()!==j.scope){
  if(!catalogue().some(x=>keyOf(x)===j.scope))return toast('This copy is unavailable.');
  if(editor)return toast('Close the editor to switch repositories.');
  return run(()=>act('jump-'+(['git','sync','files'].includes(j.route)?j.route:'git'),j.scope));
 }
 run(()=>navigate(j.route));
}});
async function run(fn,action='',route=''){
 if(busy){toast('An action is in progress. Open Activity for details.');return}
 busy=true;page.setAttribute('aria-busy','true');
 const writing=writeActions.has(action);
 const label=route?'Opening '+(nav[route]?.[0]||'workspace'):labels[action]||(!booted?'Opening Layaider':'Updating workspace');
 const job=foreground=activity.start(label,{page:true,type:route?'Page loading':label,scope:ident(),location:locationName(),route:route||current,recover:writing,quiet:!action||!!route});
 const timer=setTimeout(()=>{if(modal.open)modal.classList.add('pending');activity.paint()},240);
 try{await fn();job.finish('Completed','')}
 catch(e){
   // Keep only known navigation IDs in task history. Raw errors may include
   // paths, filenames and other private data.
   job.guides=guidance.options(e.message);
   job.finish(/^Cancelled/.test(e.message)?'Cancelled':'Failed',job.guides.length?'Review the available options.':'Review the result before retrying.');
   showError(e);
 }
 finally{
  clearTimeout(timer);foreground=null;busy=false;page.removeAttribute('aria-busy');modal.classList.remove('pending');
  const next=pendingNavigation;pendingNavigation='';
  if(next&&!modal.open&&!editor&&!document.querySelector('dialog[open]'))run(()=>guidance.parse(next)?returnGuide(guidance.parse(next)):navigate(next),'',next);
 }
}
function backgroundSync(task,phone,action='push'){
 const key=ident(),label=locationName(),ctx={...server},location=selected.path,scope=dir.workspace;
 required(!inFlight.has(key),'A transfer is already in progress for this copy.');
 const job=activity.start(action==='clone'?'Cloning repository':'Pushing commits',{type:'Git transfer',scope:key,location:label,route:'sync',recover:true});
 inFlight.add(key);
 job.step('Sending the reviewed request');
 const work=task();
 // The reviewed request now owns its ticket. Never send cancelPlan for it.
 gitApproval=null;close();
 void (async()=>{
  let sent=false;
  try{
   await work;sent=true;job.step('Checking local tracking state');
   if(phone){
    const v=await rpc('overview',{workspace:scope,project:location,online:false});
    overview.delete(key);
    updateRow(key,v,false,true);
   }else{
    const data=await apiAt(ctx,'attention',{mode:'local',path:location});
    const v=data.repos.find(x=>x.path===location);if(!v)throw Error('Refresh required');
    updateRow(key,v,false,false);
   }
   job.finish('Completed','Push confirmed · tracking refreshed');
  }catch(e){
   job.finish(sent?'Needs attention':'Unknown',sent?'Push completed. Refresh the repository status.':'Verify the branch on GitHub before retrying. No automatic retry.');
   overview.set(key,{...overview.get(key),issue:'Verify the push result',sync:'Check GitHub'});
   if(!sent&&key===ident()&&!modal.open&&!busy)showError(e);
  }finally{
   inFlight.delete(key);refreshMarkers();
   if(key===ident()&&!busy&&!modal.open&&!editor&&!document.querySelector('dialog[open]')&&['git','sync','home'].includes(current))run(()=>reload());
  }
 })();
}
function menu(open){document.body.classList.toggle('menu',open);$('veil').hidden=!open;}
const overview=new Map();
let serverRelease=null;
const only=key=>key.startsWith('phone|')?load('only.'+key,false):overview.get(key)?.localOnly??load('only.'+key,false);
const updateKey=()=>desktop?'windows:'+location.origin:'desk.updates.'+number;
const updateTag=()=>[window.windowsUpdateTag,window.pairedUpdate?'Chrome':'',app.available,serverRelease?.newer?serverRelease.tag:''].filter(Boolean).join('/');
function flagged(r,tab){
 const key=keyOf(r),row=overview.get(key);
 return row&&!LayaFlags.muted(key,tab==='git'?'Git':'Sync')&&(tab==='git'?row.changes:!only(key)&&row.sync);
}
async function serverVersion(manual=false){
 if(desktop||!active())return;
 const snap={...server};
 const result=await apiAt(snap,'update/check',{manual}).catch(()=>({error:'Release check unavailable. Retry or open Server settings.'}));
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
document.addEventListener('windows-version',()=>refreshMarkers());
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
let scanTask=null,lastScan='',scanQueue=[];
const timestamp=v=>v?new Date(v*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'';
function scanOptions(){
 return '<div class="la-scan">'+(native?btn('scanScope','Check phone','','phone'):'')+
  (active()?btn('scanScope','Check server','','server'):'')+btn('checkLocal','Local only','link')+
  '<small>Check all contacts GitHub. Results are reused for one minute. Optional hourly checks are per copy. Local only reads this device and connected workspaces.</small></div>';
}
function quickCheck(){
 const s=overview.get(ident());
 return actions(btn('checkCopy','Check GitHub now','','', 'sync',!!only(ident())))+
   '<small id="copyCheck" role="status">'+E(only(ident())?'Local only · automatic checks off':s?.checkText||'Read this branch without pulling files.')+'</small>';
}
function syncLabel(r){
 return r.action||(r.ahead&&r.behind?'Diverged':r.ahead?r.ahead+' ahead':r.behind?r.behind+' behind':r.fetch?'Fetch':'');
}
function updateRow(key,r,live,phone){
 const prior=overview.get(key)||{};
 const issue=r.retryAt?'Paused until '+timestamp(r.retryAt):r.issue||'';
 const stamp=r.checked?' · '+timestamp(r.checked):'';
 const budget=r.remaining!=null?' · '+r.remaining+' API requests left'+(r.reset?' until '+timestamp(r.reset):''):'';
 const detail=r.localOnly||phone&&only(key)?'Local only':phone&&!r.linked?'No remote':
  r.checking?'Checking GitHub…':issue||(r.reused?'Recent result':phone?live?'Compared with GitHub':'Local check':r.source||'Local check');
 const checkText=detail+stamp+budget;
 const moved=!!(!phone?r.fetch:phone&&r.linked&&!only(key)&&r.tracked&&
   (r.moved||prior.moved&&(!live||!!issue)&&(!r.remoteHead||r.remoteHead===prior.lastFetched)));
 const sync=phone?(only(key)||!r.linked?'':moved?'Fetch to compare':r.tracked?gitCounts(r):live&&r.moved?'GitHub changed':live&&!issue?'':prior.sync||''):syncLabel(r);
 overview.set(key,{...prior,changes:r.changes,localOnly:r.localOnly,sync,issue:detail,checkText,moved,
   lastFetched:r.remoteHead||prior.lastFetched,branch:r.branch});
 if(phone&&key===ident()&&summary&&(!r.branch||summary.branch===r.branch)&&$('phoneStatus')&&!!prior.moved!==moved){
   const wasOpen=$('phoneStatus').querySelector('details')?.open;
   $('phoneStatus').outerHTML=phoneStatus();
   const detail=$('phoneStatus').querySelector('details');if(detail)detail.open=!!wasOpen;
   if(current==='sync'&&!modal.open&&!busy)void run(()=>reload(false));
 }
 if(ident()===key&&$('trackingAdvice'))$('trackingAdvice').textContent=sync;
 if(ident()===key&&$('copyCheck'))$('copyCheck').textContent=checkText;
 return checkText;
}
function paintScan(note,rows=false){
 lastScan=note;
 if($('checkNote'))$('checkNote').textContent=note;
 refreshMarkers();
 if(rows&&current==='repos'&&$('repoList')&&!$('repoList').contains(document.activeElement)){
  const opened=new Set([...$('repoList').querySelectorAll('details[open]')].map(d=>d.parentElement.querySelector('[data-act=choose]')?.dataset.arg));
  $('repoList').innerHTML=repoRows()||small('No matching repositories.');
  for(const d of $('repoList').querySelectorAll('details'))if(opened.has(d.parentElement.querySelector('[data-act=choose]')?.dataset.arg))d.open=true;
 }
}
function enqueueScan(live=true,scope='all'){
 if(scanTask){
  if(live&&(!scanTask.live||scanTask.key!==scope)&&!scanQueue.some(x=>x.key===scope)){
   const job=activity.start('Repository check',{type:'GitHub checks',route:'repos',status:'Queued',detail:'Waiting for the current scan'});
   job.cancel=()=>{scanQueue=scanQueue.filter(x=>x.job!==job);job.finish('Cancelled')};
   scanQueue.push({key:scope,job});
  }else if(live)activity.open();
  return;
 }
 void checkProjects(live,scope);
}
async function checkProjects(live,scope='all',queued){
 const ctx={...server},site=dir.workspace,one=scope.includes('|'),st=one?catalogue().find(r=>keyOf(r)===scope):null;
 let stop=false,finished=0,failed=0,paused=0;
 const job=queued||activity.start(live?'Checking GitHub':'Checking local changes',{type:live?'GitHub checks':'Local checks',
   route:'repos',location:st?keys[st.kind]+' · '+leaf(st.path):scope==='all'?'All repositories':keys[scope],
   scope:st?scope:'',quiet:!live,recover:live});
 scanTask={key:scope,job,live};job.cancel=()=>{stop=true;job.step('Finishing current check','Stopping')};
 job.retry=()=>{if(!one||catalogue().some(r=>keyOf(r)===scope))enqueueScan(live,scope)};
 const results=job.results;
 try{
  const copies=catalogue().filter(r=>(scope==='all'||scope===r.kind||scope===keyOf(r))&&(r.kind==='phone'||active()));
  const total=copies.length;
  if(one&&!total)throw Error('Working copy unavailable');
  let remoteRows;
  for(const r of copies){
   if(stop)break;
   const key=keyOf(r),label=keys[r.kind]+' · '+leaf(r.path),phone=r.kind==='phone';
   const note=finished+' of '+total+' · '+label;
   paintScan(note);job.step(note,'Processing',finished,total);
   try{
    if(inFlight.has(key))throw Error('Busy');
    let v;
    if(phone){
     if(dir.workspace!==site)throw Error('Folder changed');
     v=await rpc('overview',{workspace:site,project:r.path,online:live&&!only(key)});
    }else{
     if(ctx.boot!==server.boot||ctx.port!==server.port)throw Error('Service changed');
     if(live){
      if(!ctx.scopedCheck)throw Error('Update service');
      let attempts=0;
      do{
       const out=await apiAt(ctx,'attention',{mode:attempts?'local':'refresh',path:r.path});
       v=out.repos.find(x=>x.path===r.path);
       if(!v)throw Error('Missing');
       if(!v.checking)break;
       if(++attempts>25)throw Error('Unconfirmed');
       job.step(note+' · waiting for GitHub','Waiting for service',finished,total);
       await new Promise(resolve=>setTimeout(resolve,Math.min(4000,attempts*750)));
      }while(true);
     }else{
      remoteRows??=(await apiAt(ctx,'attention',{mode:'local'})).repos;
      v=remoteRows.find(x=>x.path===r.path);
      if(!v)throw Error('Missing');
     }
    }
    if(dir.workspace!==site&&phone||!phone&&(ctx.port!==server.port||ctx.boot!==server.boot))throw Error('Changed');
    if(live)save('lastAuto.'+key,Date.now());
    if(v.retryAt)paused++;
    else if(v.issue&&!v.moved&&!v.localOnly)failed++;
    results.push(label+' · '+updateRow(key,v,live,phone));
   }catch(error){
    failed++;
    const msg=error.message==='Update service'?'Update the service for scoped checks':error.message==='Busy'?'Busy · check again after sync':'Check unavailable · last known result';
    results.push(label+' · '+msg);
    overview.set(key,{...overview.get(key),issue:msg,checkText:msg});
    if(key===ident()&&$('copyCheck'))$('copyCheck').textContent=msg;
   }
   finished++;
   if(total>1&&live)paintScan(finished+' of '+total,true);
  }
  const summary=(stop?'Stopped · ':'')+finished+' of '+total+' checked'+(paused?' · '+paused+' paused':'')+(failed?' · '+failed+' unavailable':'')+' · '+timestamp(Date.now()/1000);
  job.done=finished;job.total=total;
  job.finish(stop?'Cancelled':failed?'Needs attention':paused?'Paused':'Completed',summary);
  paintScan(summary,true);
  if(!busy&&!editor&&!modal.open&&['home','sync'].includes(current)&&!page.contains(document.activeElement))await reload(false);
 }catch{
  job.finish('Failed','Check the service or working copy and retry.');paintScan('Check interrupted. See Activity.');
 }finally{
  scanTask=null;
  const next=scanQueue.shift();if(next)void checkProjects(true,next.key,next.job);
 }
}
function chrome(){
  if(!active())serverRelease=null;
  const access=availability();
  const rail='<div class="brand">'+I('layers',28)+' Layaider</div>'+actions(btn('command','Find actions','link'),ready()?btn('lifeManage','Manage copy','link'):'')+navigation.sidebar(access,current)+
    '<small id="version">Harbour · '+E(app.version||server.version||'')+'</small>';
  if($('rail')._menu!==rail){
    const focus=document.activeElement?.closest('#rail [data-route]')?.dataset.route;
    $('rail').innerHTML=rail;$('rail')._menu=rail;
    if(focus)$('rail').querySelector('[data-route="'+focus+'"]')?.focus({preventScroll:true});
  }
  $('routeTitle').textContent=nav[current][0];
  $('routeTitle').title='Find actions';
  $('routeTitle').onclick=()=>{if(!busy)commandMenu()};
  $('tabs').innerHTML=navigation.dock(access,current);
  refreshMarkers();
  $('menu').innerHTML=I('menu');
  $('switcher').innerHTML=I(selected?(isPhone()?'phone':'server'):'repo',17)+'<b>'+E(title())+'</b>'+(selected?source(selected):'')+I('chev',14);
  const unread=notes.filter(n=>!n.read).length;
  $('tools').innerHTML=icon('command','Find actions · Ctrl K','search')+'<button id="colourBtn" class="icon" data-act="colours" aria-label="Colours">'+I('palette')+'</button>'+
    '<button class="icon" data-act="profiles" aria-label="GitHub profiles">'+I('user')+'</button><button class="icon" data-go="inbox" aria-label="Notifications">'+I('bell')+(unread?'<span class="count">'+unread+'</span>':'')+'</button>'+icon('refresh','Refresh','reset');
  activity.mount();
  const avatar=$('tools').querySelector('[data-act=profiles]');
  if(avatar)$('tools').append(avatar);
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
  if(ctx.copyVersion){
    const scoped=!!ctx.active&&/^(git\/|files\/|sync\/|status$|workcopy|scan$)/.test(path);
    ctx={...ctx,scoped,active:scoped?ctx.active:ctx.global};
    if(!scoped&&body&&'expectedRepo' in body&&['repo/init','repo'].includes(path))body={...body,expectedRepo:ctx.active};
  }
  if(path.startsWith('git/'))stage('Reading repository state');
  if(path==='sync/status')stage('Reading branch and upstream');
  if(path==='sync/preview')stage('Comparing the remote branch');
  if(path==='sync/apply')stage('Applying the reviewed sync');
  if(native)return rpc('api',{...ctx,path,body});
  const headers={Accept:'application/json'};
  if(ctx.scoped)headers['X-Layaider-Copy']='1';
  if(ctx.boot){headers['X-Layaider-Boot']=ctx.boot;headers['X-Layaider-Repo']=encodeURIComponent(ctx.active);}
  const init={headers,cache:'no-store',redirect:'error'};
  if(body!==undefined){headers['Content-Type']='application/json';init.body=JSON.stringify(body);init.method='POST';}
  if((body===undefined||['attention','update/check'].includes(path))&&AbortSignal.timeout)init.signal=AbortSignal.timeout(90000);
  const response=await fetch('/api/'+path,init);
  const data=await response.json();
  required(response.ok&&data.ok!==false,data.reason||data.output||data.error||'Request declined.');
  return data;
}
function availability(){
  return {phone:native,enabled,online,compatible,status,active:online?server.active:'',working:!!ready(),serverCopy:!!ready()&&!isPhone()};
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
  if(key==='accounts')required(active()&&status?.capabilities?.panelVersion,'Connect a compatible server first.');
  if(online&&enabled)await probe(true);
  const gate=navigation.state(key,availability());
  if(key==='accounts')required(active()&&status?.capabilities?.panelVersion,'Reconnect to the server.');
  if(!gate.open&&!(key==='live'&&allowShell&&gate.label==='Check Aider'))return accessInfo(key);
  if(navigation.forRepo.includes(key)&&!same(old,server))return accessInfo(key);
  if((navigation.forRepo.includes(key)||['aider','live'].includes(key))&&server.copyVersion&&server.active!==server.global){
    required(server.active,'Select a working copy first.');
    return dialog('Shared service context',row('Selected here',server.active)+row('Shared service',server.global||'None')+
      hint('This tool uses the shared repository. Other clients can be affected if you change it. Files, Git and Sync work independently here.'),
      btn('sharedRepo','Change shared repository','',''+server.active)+btn('close','Keep separate','primary'));
  }
  const tab=nav[key][2];
  if(native)return rpc('advanced',{port:number,tab,panel:true});
  const url='/?panel=1#'+tab;
  if(parent!==window){
    return dialog('Open service tools',small('Advanced tools open in the local service window.')+
      '<a class="open-service" target="_blank" rel="noopener noreferrer" href="'+E(url)+'">Open '+E(nav[key][0])+'</a>');
  }
  location.assign(url);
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
  return head('More','Select an unavailable tool to see its requirements.',go('services','Check connections','','activity'))+
    actions(go('devices'),go('updates','Installation & updates'),btn('lifeList','Recovery bin'),ready()?btn('lifeManage','Manage copy'):'')+
    card('Accounts',actions(btn('profiles','GitHub accounts'),vaultButton('Layaider account & devices'),ready()?(isPhone()?btn('authorEdit','Commit identity'):btn('svc-identity','Commit identity')):''))+
    card('Manage',actions(go('updates'),go('settings'),go('inbox'),btn('activityPrefs','Activity'),go('services')))+
    group('Assistant',navigation.groups[1][1],aider?'Aider is running.':online?'Configure Aider before launching a session.':'Requires a Layaider service.')+
    group('Services',navigation.groups[2][1].filter(k=>k!=='bashrc'||status?.capabilities?.usesBashrc),online?'Connected to '+(native?'127.0.0.1:'+number:location.host):enabled?'Server unavailable':'Connection off')+
    card('Setup & recovery','<p>Install optional services, check this device, configure startup and restore backups.</p>'+
      actions(btn('guide','Open setup','primary'),btn('guide','Health & backups','','health')));
}
function service(ctx){
  return window.ServiceDesk({gitSections,syncView,setContext,muted:()=>only(ident()),quickCheck,backgroundSync,clearDraft,fold,copyStatus,load,save,small,afterCommit:async()=>{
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
  if(editorDirty()&&!confirm('Discard unsaved edits before switching repositories?'))throw Error('Cancelled. Your draft is still open.');
  selected=save('selected',r);context=null;summary=null;folder='';editor=null;
  if(!r)return;
  save('recent',[ident(),...load('recent',[]).filter(k=>k!==ident())].slice(0,24));
}
let scopedPath;
async function probe(heartbeat=false){
  clearTimeout(healthTimer);
  const seq=++healthSeq,port=number;
  if(!enabled){scopedPath=undefined;online=false;waiting=false;status=null;checked=0;aider=null;bound=null;compatible=false;chrome();return;}
  waiting=true;if(!online)chrome();
  try{
    const p=await apiAt({port},'ping');
    const ctx={port,termuxSetup:p.termuxSetup===true,active:p.activeRepo||'',boot:String(p.boot||''),version:p.version};
    ctx.lifecycle=p.lifecycle===1;ctx.reviewPaths=p.reviewPaths===true;ctx.scopedCheck=p.scopedCheck===true;ctx.global=ctx.active;ctx.copyVersion=p.copyVersion||0;
    if(ctx.copyVersion)ctx.active=scopedPath??(selected?.kind==='server'&&selected.site===String(port)?selected.path:ctx.global);
    required(p.ok===true&&p.version&&p.boot,'Unrecognised server.');
    const modern=!!ctx.boot&&p.unifiedVersion>=1;
    const scan=modern&&(!heartbeat||!same(server,ctx)||!online||Date.now()-lastCatalogue>90000);
    const [repos,details]=modern?await Promise.all([
      scan?apiAt({port},'repos').catch(()=>null):null,apiAt(ctx.copyVersion?ctx:{port},'status').catch(()=>null)]):[null,null];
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
      if(ctx.global&&!cached.some(r=>r.path===ctx.global))cached.unshift({path:ctx.global});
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
    if(ctx.copyVersion)scopedPath=path;
    else{
      if(!confirm('Older service. Change the shared server selection for all clients to '+path+'?'))return;
      await apiAt(ctx,'repo',{path});
    }
    await probe();
  }
  required(active()&&server.boot===ctx.boot&&server.active===path&&(!ctx.copyVersion||status),'The server could not confirm the selected repository.');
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
    (active()?small(server.active?'Current working copy · '+server.active:'No server repository selected.'):'')+serviceActions()+actions(native&&!online?btn('launchService','Start server','primary'):'',go('updates','Installation & updates')));
}
if(native)window.phoneVault={
 call:rpc,
 async projects(live){
  await directory();required(!folderError,'Check phone storage.');
  const list=[];
  for(const name of dir.folders){
   const ref=phoneRef(name,null),key=keyOf({kind:'phone',site:dir.workspace,path:name});
   if(only(key))continue;
   const s=await rpc('overview',{...ref,online:live});
   if(s.linked)list.push({...s,name,path:key,source:s.issue?'Unknown':live?'GitHub branch':'Local check',checked:live&&!s.issue?s.checked||0:0});
  }
  if(active()){
   const ctx={...server};
   let reports=await apiAt(ctx,'attention',{mode:live?'refresh':'local'});
   for(let poll=0;live&&poll<6&&reports.repos.some(r=>r.checking);poll++){
     await new Promise(ok=>setTimeout(ok,1500));
     reports=await apiAt(ctx,'attention',{mode:'local'});
   }
   for(const r of reports.repos)if(!r.localOnly&&r.slug)list.push({...r,serverPath:r.path,name:leaf(r.path),
     path:keyOf({kind:'server',site:ctx.port,path:r.path}),source:'Server · '+(r.source||'Last check')});
  }
  return list
 },
 async visit(name,slug,branch,serverPath){
  if(serverPath)return select(serverPath,'sync');
  await directory();
  if(name){await choosePhone(name,'sync');return}
  if(!dir.label){await navigate('repos');return}
  await navigate('repos');await hub('get','',slug);if($('ref'))$('ref').value=branch||'';
 }
};
function services(){
  return (desktop?'<div id="windowsHost"></div>':'')+head('Layaider servers','Host access and optional services.',txButton()+btn('refresh','Recheck','','','reset'))+
    grid(serverInfo()+card('GitHub',row(githubCheck?'Last checked '+new Date(githubCheck).toLocaleTimeString():'Check a repository in Sync',github||'No account checked this session.','','link')+
      actions(btn('profiles','Accounts & working copies','primary'),go('sync','Open Sync'),active()?btn('advancedAccounts','Server profiles','link'):''))+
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
      working?go('git','Git','','git'):go('services','Connections'),working?btn('lifeManage','Manage copy'):'',go('devices'),txButton(),go('updates','Updates'))+'</div></div>';
  if(!working)return hero+card('Repositories',actions(btn('projectActions','Add repository','primary'),go('repos','View all'),btn('profiles','GitHub accounts')))+
    (desktop?'<div id="windowsHost"></div>':'')+(!load('setupSeen',false)?card('Get started',small('Use a local project or set up optional services.')+actions(btn('guide','Open setup','primary'),btn('hideGuide','Dismiss','link'))):'')+commonTools()+grid(native&&!dir.label?setupPhone():card('Working copies',repoRows(true)||small('No repositories yet.'),go('repos','View all','link')),serverInfo())+browserOption();
  const s=phone?phoneModel():context?.key===ident()?context:null;
  const state=s?{...s,only:only(ident())}:{};
  const [next,label]=s?navigation.recommendation(state):['unknown','Check status'];
  const pending=s?.pending||0,local=next==='local',needsSync=!local&&next!=='current';
  const recommended=pending&&!['resolve','unrelated'].includes(next)?'git':needsSync?'sync':'files';
  const currentTask=card('Current work',row(pending?pending+' pending changes':s?'Working copy clean':'Status unavailable',
    s?[s.branch,s.connectionLabel||phone&&phoneProfiles.find(c=>c.id===s.account)?.label,label].filter(Boolean).join(' · '):locationText(),
    go(recommended,recommended==='git'?'Review changes':recommended==='files'?'Open files':label,'primary'))+
    actions(go('files','Files'),go('git','Git'),go('sync','Sync'),btn('profiles','Account'),btn('lifeManage','Manage copy'),go('devices'),go('updates'))+
    fold('Review workspace',toolStrip()+actions(btn('branchMenu','Branches'),btn('activityPrefs','Activity'),go('updates','Updates'))));
  const attention=projectItems().filter(item=>flagged(item.project,'git')||flagged(item.project,'sync'));
  const others=card('Across repositories',attention.slice(0,6).map(item=>row(item.title,item.detail,
    btn(flagged(item.project,'git')?'jump-git':'jump-sync',flagged(item.project,'git')?'Review':'Sync','link',item.key))).join('')||
    small(lastScan||'Check repositories to refresh their status.'),btn('checkProjects','Check all','link'));
  return grid(currentTask+(load('homeQueue',true)?others:''),(load('homeRecent',true)?card('Recent repositories',repoRows(true)||small('Open a repository to see it here.'),go('repos','View all','link')):'')+
    fold('Services & setup',serverInfo()+actions(go('tools','More'),btn('guide','Setup guide'))+browserOption()))+
    (desktop?'<div id="windowsHost"></div>':'');
}
const LC=window.LayaControls;
function projectItems(){
  const recent=load('recent',[]),pins=load('pins',[]);
  return catalogue().map(r=>{
    const key=keyOf(r),state=overview.get(key)||{},current=key===ident(),pin=pins.includes(key);
    return {key,project:r,title:(pin?'★ ':'')+leaf(r.path),current,pin,off:r.kind==='server'&&!active(),
      sub:keys[r.kind]+' · '+(r.branch||(current&&isPhone()?summary?.branch:'')||'')+' '+(r.kind==='phone'?dir.label:r.path),
      detail:[copyLabel(linksByKey.get(key)||{}),labelFor(overview.get(key))].filter(Boolean).join(' · '),rank:pin?-2:recent.includes(key)?recent.indexOf(key):100,
      groups:['All',keys[r.kind],pin?'Pinned':'',recent.includes(key)?'Recent':'',state.changes?'Review':'',state.sync?'Sync':'',
        (state.issue&&/error|failed|unavailable|check the|denied|missing/i.test(state.issue))?'Issues':'']};
  }).sort((a,b)=>a.rank-b.rank||a.title.localeCompare(b.title));
}
function repoRows(recentOnly=false){
  return projectItems().filter(i=>recentOnly||i.groups.includes(filter)&&[i.title,i.sub,i.detail].join(' ').toLowerCase().includes(query.toLowerCase()))
    .slice(0,recentOnly?4:Infinity).map(i=>{
      const {key,project:r,current:chosen,pin,off}=i;
      return `<article class="lc-project"><div class="la-repo-row"><button class="plain grow" data-act="choose" data-arg="${E(key)}">
        <span class="marker">${I(r.kind)}</span><span class="grow"><b>${E(leaf(r.path))} ${chosen?'✓':''}</b>
        <small>${E([keys[r.kind],r.branch,off?'Offline':linksByKey.get(key)?.saved?.login?'@'+linksByKey.get(key).saved.login:''].filter(Boolean).join(' · '))}</small></span></button>
        ${recentOnly?'':btn('lifeManage','Manage','link',key)+btn('copyProfile','Account','link',key)+
          '<button class="icon star" aria-label="'+(pin?'Unpin':'Pin')+'" data-act="pin" data-arg="'+E(key)+'">'+(pin?'★':'☆')+'</button>'}</div>
        ${recentOnly?'':'<p class="la-mini">'+E(labelFor(overview.get(key))||'Check status')+'</p><details><summary>Details &amp; actions</summary>'+small(leaf(r.path))+small(i.sub)+small(i.detail)+small(overview.get(key)?.checkText||'')+
        (!only(key)&&!off?btn('checkCopy','Check GitHub now','link',key):'')+
        actions(...['files','git','sync'].map(k=>btn('jump-'+k,nav[k][0],'',key)),chosen?btn('workbench','Compare','','compare')+btn('workbench','Backups','','recovery'):'',
        r.kind==='phone'?btn('duplicate','Duplicate','link',r.path):toolLink('serverRepos','Manage on server'),btn('only',only(key)?'Resume sync':linksByKey.get(key)?.slug?'Pause sync':'Set local only','',key),btn('reminders','Reminders','',key))+'</details>'}</article>`;
    }).join('');
}
function linkedGroups(){
  const groups=new Map();
  for(const r of linksByKey.values()){
    if(!r.slug)continue;
    const name=r.slug.toLowerCase();
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name).push(r);
  }
  const matches=[...groups.values()].filter(rows=>rows.length>1);
  if(!matches.length)return '';
  return '<details class="card" open><summary>Projects with multiple copies · '+matches.length+'</summary>'+
    small('Grouped by owner and repository name. Each copy keeps its own branch, account and pending changes.')+
    matches.map(rows=>card(rows[0].slug,rows.map(r=>row(keys[r.kind]+' · '+leaf(r.path),
       [r.ref,r.saved?.label,labelFor(overview.get(r.key))].filter(Boolean).join(' · '),
       actions(btn('choose','Open','link',r.key),btn('jump-git','Git','link',r.key),btn('jump-sync','Sync','link',r.key)))).join(''))).join('')+'</details>';
}
function repos(){
  const buttons=[btn('profiles','GitHub accounts')];
  buttons.push('<button data-vault>Account &amp; devices</button>');
  buttons.push(btn('projectActions','Add repository'));
  const filters=['All','Pinned','Recent','Review','Sync','Issues',...(native?['Phone']:[]),keys.server];
  return '<div class="lc-head"><h1>Repositories</h1>'+btn('projectActions','＋ Add')+btn('checkProjects','Check all','primary')+'</div>'+
    actions(btn('lifeList','Recovery bin'),go('devices'),native&&dir.label?btn('openBundle','Import Git bundle'):'',native&&dir.label&&active()?btn('compare','Compare copies'):'')+fold('Check by location',scanOptions())+(native&&!dir.label?setupPhone():'')+linkedGroups()+
    LC.toolbar('repos','<input id="findRepo" type="search" aria-label="Find a project" placeholder="Find a project" value="'+E(query)+'"><select aria-label="Filter repositories" id="repoFilter">'+opts(filters.map(k=>[k,k]))+'</select>')+
    '<small id="checkNote" role="status">'+E(lastScan)+'</small><div id="repoList" class="lc-list">'+(repoRows()||small('No matching repositories.'))+'</div>'+
    fold('Manage repositories',actions(...buttons,btn('checkLocal','Local changes'))+
      small('GitHub checks read branch tips. Use file exchange to compare individual files.')+
      check('followWork','Open the recommended task when selecting a project',load('followWork',false)))+
    fold('Services & setup',grid(serverInfo(),copyTools()));
}
async function pickProject(){
  await directory();
  await readDirectory();
  const actOn=(id,arg)=>()=>run(()=>act(id,arg));
  LC.switcher(projectItems(),(item,destination)=>run(()=>act(destination?'jump-'+destination:'choose',item.key)),[
    ['manage','Manage',()=>run(()=>navigate('repos'))],
    ['accounts','Accounts',actOn('profiles')],
    ['add','＋ Add or clone',actOn('projectActions')],
    ['refresh','Refresh',actOn('refresh')]
  ],$('switcher'));
}
function workbench(tab,file='',ref='',spotlight=''){
  required(ready(),'Select a working copy first.');
  const key=ident(),phone=isPhone(),copy=phone?phoneRef(selected.path,null):{...bound};
  const check=()=>required(ready()&&ident()===key&&(phone||same(copy,server)),'Working copy changed. Reopen repository tools.');
  return LC.inspect({name:locationText(),phone,tab,file,ref,spotlight,
    call:async args=>{check();return phone?rpc('controls',{...copy,...args}):apiAt(copy,'git/workbench',{...args,expectedRepo:copy.active})},
    refresh:async()=>{check();overview.delete(key);await reload()},
    edit:path=>run(async()=>{check();await navigate('files');await openFile(path)})});
}
function toolStrip(){
  return '<div class="lc-desk">'+[['files','Manage files'],['compare','Compare'],['history','History'],['recovery','Recovery']].map(([id,label])=>btn('workbench',label,'',id)).join('')+'</div>';
}
function history(list){
  return list.map(([sha,msg,author,seconds])=>'<div data-commit class="history"><code>'+E(short(sha))+'</code><h3>'+E(msg)+'</h3>'+small(author+' · '+new Date(+seconds*1000).toLocaleString())+btn('compareCommit','Compare / restore','link',sha)+'</div>').join('');
}
function choices(rows,all=false,commit=false){
  const ordinary=[],ignored=[],omitted=commit?leftOut():new Set();
  rows.forEach((r,i)=>{
    const target=r.ignored?ignored:ordinary;
    target.push('<div class="row"><label class="check grow"><input class="pick" type="checkbox" value="'+i+'" '+
      (r.ignored?'data-ignored="true"':all&&!omitted.has(r.path)?'checked':'')+'><span>'+E(r.path)+small(r.kind+' · '+size(r.size)+(r.ignored?' · '+r.ignored:''))+'</span></label>'+
      (commit?'<b id="choice-'+i+'">'+(r.ignored?'Ignored':omitted.has(r.path)?'Leave':'Commit')+'</b>':badge(r.kind,r.kind==='Add'?'':'warn'))+'</div>'+(commit?fileOptions(r,i):''));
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


function fold(title,body,open=false){
  return '<details class="la-fold"'+(open?' open':'')+'><summary>'+E(title)+'</summary><div>'+body+'</div></details>';
}
const decisionKey=()=>JSON.stringify([ident(),summary.branch]);
const leftOut=()=>new Set(load('leave.'+decisionKey(),[]));
const stopped=()=>new Set(load('stop.'+decisionKey(),[]));
function rememberSelection(){
  const omitted=new Set();
  const rows=changeRows();
  page.querySelectorAll('.pick:not([data-ignored])').forEach(c=>{
    if(!c.checked)omitted.add(rows[c.value].path);
    const label=$('choice-'+c.value);
    if(label)label.textContent=c.checked?'Commit':'Leave';
  });
  save('leave.'+decisionKey(),[...omitted]);
  const overrides=page.querySelectorAll('.pick[data-ignored]:checked').length;
  if($('counts'))$('counts').textContent=(summary.changes.length-omitted.size+overrides)+' to commit · '+omitted.size+' left for later · '+(summary.ignored.length-overrides)+' ignored'+(overrides?' · '+overrides+' overrides':'');
}
function fileOptions(r,i){
  const individual=(name,label)=>btn('decision',label,'link',name+'|'+i);
  return '<div class="la-tools">'+actions(btn('diff','Compare','link',i),
    r.ignored?'':btn('toggleFile','Commit / Leave','link',i),
    r.kind==='Add'&&!r.ignored&&r.path!=='.gitignore'?individual('ignore','Ignore'):'')+
    fold('All file options',actions(btn('fileHistory','History','link',i),btn('fileCompare','Restore from history','link',i),
      r.ignored?'':individual('stash','Stash')+individual('discard','Discard with backup'),
      r.kind==='Add'&&!r.ignored&&r.path!=='.gitignore'?individual('folder','Ignore folder')+individual('extension','Ignore extension'):'',
      r.stop?individual('undoStop','Cancel removal'):r.kind==='Replace'&&r.path!=='.gitignore'?individual('untrack','Stop tracking'):''))+'</div>';
}
async function decidePhone(arg){
  const [op,i]=arg.split('|'),rows=changeRows();
  const paths=i!=null?[rows[+i].path]:picks(page,rows);
  required(paths.length,'Select files first.');
  const stop=stopped();
  if(op==='undoStop'){
    paths.forEach(x=>stop.delete(x));save('stop.'+decisionKey(),[...stop]);
    await reload();return toast('Removal cancelled. Review the pending .gitignore rule.');
  }
  const label={ignore:'Ignore files in .gitignore',folder:'Ignore entire parent folders',extension:'Ignore these extensions in all folders',stash:'Stash selected edits',discard:'Discard changes after making a recovery stash',untrack:'Keep files on disk and queue removal from Git with ignore rules'}[op];
  required(label,'Choose a file action.');
  if(!confirm(label+'?\n'+paths.slice(0,15).join('\n')+(paths.length>15?'\n… '+paths.length+' paths':'')))return;
  const result=await rpc('fileDecision',{...phoneRef(),decision:op,paths});
  if(op==='untrack'){
    paths.forEach(x=>stop.add(x));save('stop.'+decisionKey(),[...stop]);
  }
  await reload();notify(result.stash?'Recovery stash saved · '+result.stash:'Review the pending changes to .gitignore.');
}
function copyStatus({branch,account,author,pending,staged,stashes,ahead,behind,remote,issue,moved}){
  const model=isPhone()?phoneModel():(context?.key===ident()?context:{remote,hasCommits:true,ahead,behind});
  moved=moved??overview.get(ident())?.moved;
  const counts=model.empty&&!moved?'Empty at setup':moved||ahead==null||behind==null?'Fetch to compare':ahead+' ahead · '+behind+' behind';
  const next=issue?'Review required':navigation.recommendation({...model,moved,only:only(ident())})[1];
  return '<section class="la-summary">'+actions(btn('branchMenu',branch||'Branches','link','','git'),btn('profiles',account||'Choose account','link'),
    go('git',pending+' pending'),go('sync',only(ident())?(remote?'Paused':'Local only'):remote?counts:'Connect GitHub'))+
    fold('Repository status · '+next,row('Location',locationText(),btn('pickProject','Switch','link'))+
      row('Commit author',author||'Choose author',isPhone()?btn('authorEdit','Edit','link'):btn('svc-identity','Edit','link'))+
      row('Working files',staged+' '+(isPhone()?'selected':'staged')+' · '+stashes+' stashes',go('git','Review'))+
      row('GitHub',remote||'Unlinked',go('sync','Sync'))+(issue?hint(issue,true):'')+
      fold('All workspace tools',toolStrip()+actions(btn('profiles','Accounts'),go('repos','Repositories'),go('services','Connections'),go('updates','Updates'))))+'</section>';
}
function needsFetch(){
 const row=overview.get(ident());
 return row?.moved&&!only(ident())&&(!row.branch||row.branch===summary.branch);
}
function phoneStatus(){
  const c=phoneProfiles.find(x=>x.id===summary.account),p=authorFor(c),omitted=leftOut();
  return '<div id="phoneStatus">'+copyStatus({moved:needsFetch(),branch:summary.branch,account:c&&'@'+c.login,author:[p.author,p.email].filter(Boolean).join(' · '),
    pending:summary.changes.length,staged:summary.changes.filter(r=>!omitted.has(r.path)).length,stashes:summary.stashes.length,
    ahead:summary.ahead,behind:summary.behind,remote:summary.remote,issue:summary.recovery})+'</div>';
}
function phoneGit(){
  const s=summary,review=phoneReview(s.changes),omitted=leftOut();
  const count=s.changes.filter(r=>!omitted.has(r.path)).length;
  const buttons=actions(btn('commit','Review commit · '+count,'primary','','commit',!count),
    s.remote&&!only(ident())?btn('commitThenPush','Commit & review push','','','',!count):'',
    s.head&&s.changes.length?btn('stash','Stash all'):'',s.remote&&s.head&&!only(ident())?btn('wire','Push existing commits','link','push'):'');
  const reviewList=fold('Review files · '+count+' selected · '+s.ignored.length+' ignored',
    pickTools()+small('Checked files go into this commit. Uncheck to leave edits for later.')+
    actions(btn('decision','Stash selected','','stash'),btn('decision','Ignore selected new files','','ignore'))+
    fold('All bulk actions',actions(btn('decision','Ignore folders','','folder'),btn('decision','Ignore extensions','','extension'),
      btn('decision','Stop tracking','','untrack'),btn('decision','Discard with backup','','discard')))+choices(changeRows(),true,true));
  const changes=card('Changes','<small id="counts">'+count+' to commit · '+(s.changes.length-count)+' left for later · '+s.ignored.length+' ignored</small>'+
    (changeRows().length?buttons+reviewList:small('Working copy is clean.'))+
    fold('File integrity · '+FileReview.summary(review.report),actions(btn('phoneReview','Review working files')))+
      fold('All Git actions',actions(btn('profiles','GitHub account'),btn('authorEdit','Commit identity'),btn('workbench','Compare','','compare'),go('files','Files'),go('sync','Sync'))));
  const branches=s.branches.map(r=>row(r,r===s.branch?'Current':'',r===s.branch?I('check'):actions(btn('switch','Switch','link',r),btn('merge','Merge','link',r)),'git')).join('')+
    (!s.head?hint('Commit first to create branches.'):actions(btn('branch','New branch')));
  const stashes=s.stashes.map(r=>row(r,'',btn('restore','Review restore','link',r),'archive')).join('')||small('No saved changes.');
  return phoneStatus()+gitSections(changes,history(s.history)||small('No commits yet.'),branches,
    stashes+actions(s.head&&s.changes.length?btn('stash','Stash all'):''),s.head?btn('bundle','Export Git bundle'):'');
}
let gitInput,gitApproval;
function phoneModel(){
  const s=summary;
  return {...s,hasCommits:!!s.head,tracking:s.link?.tracked&&!!s.last,
    empty:s.link?.tracked&&!s.last&&s.link?.localBranch===s.branch, pending:s.changes.length,
    moved:needsFetch(),url:s.remote};
}
function phoneSync(){
  return phoneStatus()+syncView(phoneModel(),phoneIdentity(),
    fold('Backup & transfer',actions(btn('bundle','Export Git bundle','','','git',!summary.head),
    btn('import','Import files','','existing','folder'),btn('export','Export ZIP'),btn('openBundle','Import Git bundle'))+copyTools()));
}
function syncView(state,identity,extra){
  const phone=isPhone(),pause=only(ident()),s={...state,only:pause,moved:state.moved??overview.get(ident())?.moved};
  const [next,label]=navigation.recommendation(s);
  const linked=!!s.remote,blocked=s.operation||s.conflict||s.embedded;
  const set=phone?btn('wire','Connect GitHub','primary','fetch'):btn('svc-setup','Connect GitHub','primary');
  const create=phone?btn('hub','Create on GitHub','','create'):btn('svc-createRemote','Create on GitHub');
  const setup=actions(set,create,btn('profiles','Choose account'),btn('only','Local only','link',ident()));
  const op=(code,title,style='')=>{
    if(phone)return btn('wire',title,style,({safe:'rebase',publish:'checkpoint',populate:'pull'})[code]||code);
    return code==='fetch'?btn('svc-fetch',title,style):btn('svc-preview',title,style,code);
  };
  const ab=s.moved||s.ahead==null||s.behind==null?'':s.ahead+' outgoing · '+s.behind+' incoming';
  const caption=[s.url||s.remote,phone?s.ref:s.tracking||s.targetBranch].filter(Boolean).join(' · ');
  const pending=s.pending?small(s.pending+' uncommitted file'+(s.pending===1?' stays':'s stay')+' here when you push existing commits.'):'';
  const alternative=linked&&!blocked&&s.hasCommits&&!s.unrelated;
  const incoming=phone?'':actions(btn('svc-incoming','Incoming'),btn('svc-outgoing','Outgoing'));
  const options=actions(op('safe','Safe rebase'),op('park','Stash & pull'),op('merge','Merge'),
    s.pending?(phone?btn('syncCommit','Commit & review rebase')+btn('syncPush','Commit & review push'):
      btn('svc-next','Commit & review rebase','','safe')+btn('svc-next','Commit & review push','','push')):'');
  const details=fold('Review sync',small('Fetch updates the comparison. Pull changes files. Push sends committed work.')+
    (alternative?incoming+options+small('Safe rebase restores pending edits after replaying commits. Stash & pull leaves edits in the stash.'):'')+identity);
  const advanced=fold('All sync actions',
    actions(btn('profiles','Choose account'),phone?btn('wire','Edit destination','','fetch'):btn('svc-setup','Edit destination'),
      btn('branchMenu','Branches'),phone?op('sibling','Clone alongside'):btn('svc-clone','Clone alongside'),
      alternative?op('publish','Push to another branch'):'',phone?'':go('serverSync','Advanced Sync'))+
    (linked?check('automaticBranch','Check this copy hourly while Layaider is open',load('check.'+ident(),false)):'')+
    (linked?actions(btn('only','Pause sync','',ident()),phone?btn('unlink','Disconnect'):btn('svc-disconnect','Disconnect')):'')+
    (alternative?fold('Replace working files',small('Review outgoing commits and the recovery checkpoint first.')+actions(op('replace','Replace local with remote','warn'))):'')+
    (phone&&linked?fold('File exchange · legacy',small('File exchange can create a separate GitHub commit.')+actions(btn('hub','Receive files','','pull'),btn('hub','Publish files','','push'))):'')+extra);
  let body='';
  if(next==='local')body=small(linked?'Checks and reminders are paused. The destination is retained.':'No GitHub sync is required.')+
      actions(btn('only',linked?'Resume sync':'Enable GitHub setup','primary',ident()));
  else if(next==='sibling')body=hint('This folder already has separate Git history. Choose another folder or use the server.',true)+actions(op('sibling',label,'primary'));
  else if(next==='resolve')body=hint('Resolve and stage conflicts before continuing.',true)+actions(go('git','Review conflicts','primary'),
    s.operation?btn('svc-operation','Continue','','continue')+btn('svc-operation','Abort','warn','abort'):'');
  else if(next==='unrelated')body=hint('These branches have separate histories. Clone alongside, then compare files.',true)+actions(btn('svc-clone','Clone alongside','primary'));
  else if(!linked)body=small('Link an existing or empty repository, create one on GitHub, or keep this copy local.')+setup;
  else{
    const pull=s.hasCommits?'pull':'populate';
    const main=next==='reconcile'?actions(op('safe','Review rebase','primary'),op('merge','Review merge')):
      next==='current'?small('No transfers pending.'):next==='git'?actions(go(s.pending?'git':'files',label,'primary')):actions(op(next,label,'primary'));
    body=main+pending+actions(
      next!=='fetch'?op('fetch','Fetch'):'',
      next!==pull&&!s.empty?op(pull,'Review pull'):'',
      s.hasCommits&&next!=='push'?op('push','Review push'):'',
      !s.hasCommits&&next!=='git'?go(s.pending?'git':'files',s.pending?'Review first commit':'Add files'):'')+
      quickCheck()+'<small id="trackingAdvice">'+E(overview.get(ident())?.sync||'')+'</small>';
  }
  return card(label,small(caption||locationText())+small(ab)+body+
    (!pause&&!blocked?details+advanced:''))+(pause||blocked?extra:'');
}
async function gitDialog(action,chosen='',remote=''){
  const checkpoint=action==='checkpoint';
  const sibling=action==='sibling',clone=sibling||action==='clone';
  const s=action==='clone'?{}:summary;
  const accounts=phoneProfiles=await rpc('accounts');
  const id=chosen||s.account||(action==='clone'?load('defaultPhone',''):'');
  const target=remote||s.remote||'';
  gitInput={workspace:dir.workspace,project:clone?'':selected.path,action:clone?'clone':checkpoint?'push':action,checkpoint,source:sibling?selected.path:''};
  dialog(({checkpoint:'Push to another branch',rebase:'Safe rebase',park:'Stash & pull',replace:'Replace local with GitHub',sibling:'Clone alongside',clone:'Clone to phone',fetch:'Fetch & link',push:'Push commits',pull:'Pull commits',merge:'Merge histories'})[action],
    (clone?small('Creates a new working copy with Git history. Empty repositories are supported.'):row(locationText(),s.branch+' · '+(short(s.head)||'No commits')))+
    '<label class="field">GitHub account<select id="phoneAccount">'+opts([['','Public read'],...accounts.map(c=>[c.id,c.label+' · @'+c.login]),['new','Add a connection…']])+'</select></label>'+
    '<div id="addPhoneToken">'+newToken()+'</div>'+
    field('remote','GitHub repository',target,'text','owner/repository or GitHub HTTPS URL')+
    field('ref','Remote branch',remote||checkpoint?'':s.link?.tracked&&s.link.localBranch!==s.branch?s.branch:s.ref||'','text','GitHub default')+
    (clone?field('cloneName','New folder',sibling?selected.path+'-git':'','text','Defaults to repository name'):'')+
    (sibling?check('overlay','Overlay eligible files from '+selected.path+' as uncommitted changes',false)+small('No local deletions are applied. Review missing files separately.'):'')+
    (action==='replace'?hint('This replaces the selected local branch and files after a recovery checkpoint. Review outgoing commits first.',true):'')+
    (action==='rebase'?hint('Replay local commits on GitHub’s branch, then restore pending edits. Commit IDs change. Only rebase unpublished work.'): '')+
    (['merge','rebase'].includes(action)?profile():'')+
    small(checkpoint?'Choose a separate branch. This keeps the current account and upstream unchanged.':'Confirmation saves this account and upstream for the copy. Review the remote branch before continuing.'),
    btn('wireReview','Check & review','primary'));
  const picker=$('phoneAccount');
  picker.value=accounts.some(c=>c.id===id)?id:'';
  picker.onchange=()=>{$('addPhoneToken').hidden=picker.value!=='new';if(picker.value!=='new')$('token').value='';};
  picker.onchange();
}
async function gitReview(){
  let account=value('phoneAccount');
  const remote=value('remote').trim().replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'').replace(/\.git$/i,'');
  required(/^[\w.-]+\/[\w.-]+$/.test(remote),'Enter owner/repository or a GitHub HTTPS URL.');
  const a={...gitInput,remote,ref:value('ref').trim()};
  if(a.checkpoint)required(a.ref,'Enter a separate backup branch.');
  if(a.action==='clone')a.project=value('cloneName').trim()||remote.split('/')[1];
  if(a.source&&!$('overlay').checked)a.source='';
  if(['merge','rebase'].includes(a.action))Object.assign(a,readProfile());
  if(account==='new'){
    const c=await storeAccount('');account=c.id;
    $('phoneAccount').add(new Option(c.label+' · @'+c.login,c.id));$('phoneAccount').value=c.id;$('phoneAccount').onchange();
  }
  const r=await rpc('gitReview',{...a,account});
  github=r.login||'Public';githubCheck=Date.now();
  gitApproval={...a,ticket:r.ticket,remote:r.remote,protected:r.protected.length};
  const files=(title,list)=>'<details><summary>'+E(title)+' · '+list.length+'</summary>'+list.map(x=>row(x.path,x.kind+' · '+size(x.size))).join('')+'</details>';
  const commits=(title,list,total)=>!list?.length?'':'<details><summary>'+E(title)+' · '+list.length+' of '+total+'</summary>'+
    list.map(([sha,subject,author])=>row(subject,short(sha)+' · '+author)).join('')+'</details>';
  const labels={rebase:'Rebase & restore',park:'Stash & pull',replace:'Back up & replace',clone:'Create clone',pull:'Fast-forward',merge:'Create merge commit',fetch:'Save upstream & fetch',push:'Publish commits'};
  const unrelated=r.head&&r.tip&&!r.common;
  dialog('Review '+a.action,row('Phone · '+a.project,r.localBranch+' · '+(short(r.head)||'Empty'))+
    row(r.remote+' · '+r.branch,(short(r.tip)||'New branch')+' · '+(r.login?'@'+r.login:'Public read'))+
    hint(r.ahead+' ahead · '+r.behind+' behind'+(unrelated?' · Unrelated histories. Clone alongside before combining files.':''),!!unrelated)+
    (a.action==='push'?hint('Publishes all '+r.ahead+' outgoing commits, including earlier changes and deletions. Uncommitted files stay here.'+(!r.tip?' This creates a remote branch.':''),!r.tip):'')+
    (a.checkpoint?small('Your usual sync branch and account will stay selected.'):'')+
    (a.action==='fetch'?small('Only the tracking ref and connection will change. The list compares the two committed trees.'): '')+
    (a.action==='replace'?hint('Your current branch will point to the remote commit. Local changes will be saved separately.',true)+field('confirmRemote','Type '+r.remote+' to replace this copy'):'')+
    (r.dirty?hint(a.action==='rebase'?'Replay pending edits and keep a safety stash.':'Pending edits will be kept in a separate stash.'): '')+
    (a.action==='rebase'&&r.ahead?hint('Rewriting '+r.ahead+' local commits. Original authors are retained. Only proceed with unpublished commits.',true):'')+
    (a.author?row('Committer',a.author+' · '+a.email):'')+
    commits('Outgoing commits',r.outgoing,r.ahead)+commits('Incoming commits',r.incoming,r.behind)+
    files(a.action==='push'?'Net changes on GitHub':'File changes',r.files)+
    (a.source?files('Uncommitted overlay',r.overlay):'')+
    (r.protected.length?hint('Protected paths occur in outgoing history. Removing them in a later commit still publishes earlier versions. Cancel if any secrets were committed.',true)+
      r.protected.map(p=>row(p)).join('')+field('confirmRemote','Type '+r.remote+' to acknowledge protected history'):''),
    btn('close','Cancel')+btn('wireApply',labels[a.action],'primary'));
}
async function gitApply(){
  const a=gitApproval;
  const confirmRemote=a.protected||a.action==='replace'?value('confirmRemote'):'';
  required(!a.protected&&a.action!=='replace'||confirmRemote===a.remote,'Confirm the exact destination.');
  if(a.protected&&!confirm('Publish the listed protected paths in history to '+a.remote+'?'))return;
  const request=()=>rpc('gitApply',{ticket:a.ticket,workspace:a.workspace,confirmRemote});
  if(a.action==='push')return backgroundSync(request,true);
  if(a.action==='clone'){
    const target=keyOf({kind:'phone',site:a.workspace,path:a.project}),was=ident(),view=current;
    required(!inFlight.has(target),'This clone is already running.');
    const job=activity.start('Cloning repository',{type:'Git transfer',scope:target,location:'Phone · '+a.project,route:'repos',recover:true});
    inFlight.add(target);job.step('Receiving the reviewed repository');
    const work=request();gitApproval=null;close();
    void (async()=>{
      try{
        await work;
        job.step('Checking the phone folder');
        if(dir.workspace===a.workspace)await directory();
        if(dir.workspace!==a.workspace||!dir.folders.includes(a.project)){
          job.finish('Needs attention','Check the destination folder before cloning again.');return;
        }
        job.finish('Completed','Clone confirmed');
        if(ident()===was&&current===view&&!busy&&!editor&&!document.querySelector('dialog[open]')){
          run(()=>choosePhone(a.project,a.source?'git':'sync'));
        }else notify('Clone ready · '+a.project,'Phone');
      }catch(e){
        job.finish('Unknown','Check the phone folder before trying again.');
        if(ident()===was&&current===view&&!busy&&!document.querySelector('dialog[open]'))showError(e);
      }finally{inFlight.delete(target)}
    })();
    return;
  }
  const r=await request();
  const key=keyOf({kind:'phone',site:a.workspace,path:a.project});
  overview.delete(key);close();
  await choosePhone(a.project,a.source?'git':'sync');
  const v=await rpc('overview',phoneRef(a.project,null));
  overview.set(key,{changes:v.changes,sync:only(key)?'':gitCounts(v)});
  await reload(false);
  notify(a.action+' complete · '+r.remote+' / '+r.ref+' · '+(short(r.last)||'Empty'));
}
function gitCounts(v){
  return v.moved?'Fetch to compare':v.tracked?[v.ahead?v.ahead+' ahead':'',v.behind?v.behind+' behind':''].filter(Boolean).join(' · '):
    [v.different?v.different+' different':'',v.remoteOnly?v.remoteOnly+' only on GitHub':''].filter(Boolean).join(' · ');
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
  entries=entries.filter(f=>f.name.toLowerCase()!=='.git');
  entries.sort((a,b)=>Number(!!b.dir)-Number(!!a.dir)||a.name.localeCompare(b.name));
  return head('Files',locationText(),actions(btn('file','New file','primary','','plus'),isPhone()?btn('import','Import','','existing','down'):toolLink('serverFiles','File tools')))+
    '<input type="search" id="filterFiles" aria-label="Filter files" placeholder="Filter this folder">'+
    fold('Review files',actions(go('git','Review changes'),btn('workbench','File history','','history'))+
      fold('All file options',actions(btn('workbench','Copy, move or delete','','files'),btn('workbench','Restore files','','recovery'))))+
    card('/'+folder,(folder?btn('folder','↑ Parent folder','link',folder.split('/').slice(0,-1).join('/')):'')+
      (entries.map(x=>'<div class="row" data-folder-row><button class="plain grow" data-act="'+(x.dir?'folder':'file')+'" data-arg="'+E(x.path)+'"><span class="marker">'+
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
  editor={target,path,revision,phone,original:text,raw:text,copy:ident()};
  page.innerHTML='<section>'+head(path||'New file',locationText(),source(selected))+
    '<div class="card">'+(!path?field('filename','Relative path',folder?folder+'/':''):'')+
    '<textarea id="editor" aria-label="File contents" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea><div id="editHint"></div>'+
    actions(btn('save','Save file','primary'),btn('discard','Close'),!phone?btn('verify','Check server'):go('git','Git'))+'</div></section>';
  LC.editorTools($('editor'));
  $('editor').value=text;editor.original=value('editor');window.scrollTo(0,0);
}
function editorDirty(){
  return !!editor&&(!$('editor')||value('editor')!==editor.original||(!editor.path&&$('filename')&&value('filename').trim()!==''));
}
window.addEventListener('beforeunload',e=>{if(editorDirty()){e.preventDefault();e.returnValue=true}});
async function saveFile(){
  const {target,path,revision,phone}=editor;
  required(editor.copy===ident()&&$('editor'),'Reopen the original copy before saving.');
  const name=path||value('filename').trim(),raw=editor.raw;
  let text=value('editor');
  if(path&&text===editor.original)return toast('No changes to save.');
  if(/\r(?!\n)/.test(raw)||(/\r\n/.test(raw)&&/(^|[^\r])\n/.test(raw))){
    if(!confirm('This file has mixed or legacy line endings. Convert the edited file to LF? Cancel keeps your draft open.'))return;
  }else if(raw.includes('\r\n'))text=text.replace(/\n/g,'\r\n');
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
let phoneProfiles=[],directoryState,linksByKey=new Map();
function phoneIdentity(){
  const c=phoneProfiles.find(x=>x.id===summary.account);
  const p=authorFor(c);
  return row(c?c.label+' · @'+c.login:summary.account?'Connection removed':'Choose an account',
    p.email?'Commit as '+p.author+' · '+p.email:'Set an author before committing',
    btn('profiles',c?'Change':'Choose','link'))+actions(btn('authorEdit','Commit identity','link'));
}
function identityOf(c){
  const login=c?.login||c?.username||'';
  return {author:c?.name||login,email:c?.email||(c?.githubId&&login?c.githubId+'+'+login+'@users.noreply.github.com':'')};
}
function authorFor(c){
  return load('profile.'+ident(),null)||identityOf(c);
}
function profile(){
  const c=phoneProfiles.find(x=>x.id===summary?.account),p=authorFor(c);
  return (c?row('GitHub · @'+c.login,c.githubId?'Verified account':'Verify for GitHub’s private commit email',c.githubId?btn('authorFill','Use profile','link'):''):'')+
    field('author','Commit author',p.author||'')+field('email','Commit email',p.email||'','email')+
    check('rememberAuthor','Save as an override for this copy',!!load('profile.'+ident(),null))+
    small('The author and email are public in published commits. Leave unchecked for this commit only.');
}
function readProfile(){
  const author=value('author').trim(),email=value('email').trim();
  required(author&&email,'Enter a commit author and email.');
  if($('rememberAuthor')?.checked)save('profile.'+ident(),{author,email});
  return {author,email};
}
async function readDirectory(){
  const ctx={...server},list=catalogue(),issues=[];
  const library=ctx.copyVersion?{...ctx,active:ctx.global}:ctx;
  const safe=async(p,msg,d)=>{try{return await p;}catch(e){issues.push(msg+' · '+e.message);return d;}};
  const [phone,links,profiles,targets]=await Promise.all([
    native?safe(rpc('accounts'),'Phone accounts',[]):[],
    native&&dir.label?safe(rpc('links',{workspace:dir.workspace}),'Phone links',[]):[],
    active()?safe(apiAt(library,'sync/connection-list',{}),'Server accounts',{}):{},
    active()?safe(apiAt(library,'sync/targets-all',{}),'Server links',{}):{}
  ]);
  phoneProfiles=phone;
  const accounts=[...phone.map(c=>({...c,kind:'phone'})),...(profiles.connections||[]).filter(c=>c.host?.toLowerCase()==='github.com')
    .map(c=>({...c,kind:'server',login:c.username}))];
  const copies=list.map(r=>{
    const phone=r.kind==='phone',x=phone?links.find(l=>l.project===r.path):targets.repos?.[r.path];
    const t=x?.default,account=phone?x?.account??'':t?.connectionId??x?.preferredId??null;
    const saved=accounts.find(c=>c.kind===r.kind&&c.id===account);
    const slug=phone?x?.remote:t?.host==='github.com'?t.owner+'/'+t.repo:'';
    return {...r,key:keyOf(r),slug,account,t,saved,ref:phone?x?.ref:t?.branch,repoId:x?.repoId,
      available:phone?!!x:active()&&!!targets.repos&&(ctx.copyVersion||ctx.active===r.path)};
  });
  linksByKey=new Map(copies.map(r=>[r.key,r]));
  return {accounts,copies,issues,ctx};
}
function copyLabel(r){
  return [r.slug,r.ref,r.saved?'@'+(r.saved.login||r.saved.label):r.account?'Missing connection':''].filter(Boolean).join(' · ');
}
const connectionKey=c=>c.kind+'|'+(c.kind==='server'?number:'')+'|'+c.id;
function matchesLogin(x,c){
  return !!x.githubId&&x.githubId===c.githubId;
}
function mergeMatches(d,c){
  return d.accounts.filter(x=>x!==c&&x.kind===c.kind&&matchesLogin(x,c)&&
    (c.kind==='phone'||x.method==='https'&&c.method==='https'));
}
function vaultButton(text='Restore from vault'){
  return '<button data-vault class="link">'+E(text)+'</button>';
}
function repairButtons(kind){
  return actions(kind==='phone'?btn('editAccount','Add phone connection'):active()?btn('advancedAccounts','Manage server profiles'):go('services','Reconnect server'),
    native&&kind==='server'?small('Restore server credentials in the server dashboard.'):vaultButton());
}
async function accountsView(focus=ident()){
  await directory();
  const d=directoryState=await readDirectory();
  d.focus=focus;
  const groups=new Map();
  d.accounts.forEach((c,i)=>{
    const key=c.githubId?'github:'+c.githubId:connectionKey(c);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(i);
  });
  const accountCard=indices=>{
    const first=d.accounts[indices[0]],id=first.githubId;
    return card('@'+(first.login||first.label),small(id?'Verified GitHub ID '+id:'Verify to match credentials across locations')+indices.map(i=>{
      const c=d.accounts[i],phone=c.kind==='phone',matched=d.copies.filter(r=>r.saved===c),canMerge=mergeMatches(d,c).length;
      const archived=load('foldProfile.'+connectionKey(c),false);
      const entry=row(c.label,keys[c.kind]+' · '+(c.method||'https')+' · '+matched.length+' assigned'+((phone?load('defaultPhone','')===c.id:load('defaultServer.'+number,null)===c.id)?' · Clone default':''))+
        actions(btn('assign','Assign repositories','primary',i),btn('verifyLogin','Verify','',i))+
        fold('Repositories & profile',matched.map(x=>row(leaf(x.path),x.path,btn('assignCopy','Change','link',x.key))).join('')+
          small(identityOf(c).email||'No default commit email')+
          actions(phone?(dir.label?btn('clonePhone','Clone on phone','',c.id):'')+btn('defaultLogin','Set clone default','link',i):
            btn('svc-clone',desktop?'Clone on this PC':'Clone on server','',c.id)+btn('serverDefault','Set clone default','link',c.id))+
          fold('All connection options',actions(canMerge?btn('mergeStart','Review merge','',i):'',
            phone?btn('editAccount','Replace token','link',c.id)+btn('forgetAccount','Forget','link',c.id):btn('advancedAccounts','Edit on server'),
            btn('foldProfile',archived?'Show in main list':'Collapse profile','link',i))+
            small(canMerge?'Combine chosen fields into one connection. Originals remain available.':'Merge requires two verified profiles for the same GitHub ID in this location. Server merges require HTTPS tokens.')));
      return archived?fold(c.label+' · saved original',entry):entry;
    }).join(''));
  };
  const rows=d.copies.slice().sort((a,b)=>Number(b.key===focus)-Number(a.key===focus)||(a.slug||'').localeCompare(b.slug||''));
  const activeCopy=rows.find(r=>r.key===ident());
  const quick=activeCopy?row(leaf(activeCopy.path),keys[activeCopy.kind]+' · '+(activeCopy.saved?.label||'No account selected'),
    btn('assignCopy','Switch account','primary',activeCopy.key))+actions(
    ready()?(isPhone()?btn('authorEdit','Commit identity'):btn('svc-identity','Commit identity')):'',go('sync','Sync')):'';
  dialog('GitHub accounts',quick+small('Choose an account for one repository, or assign one profile to several repositories.')+
    d.issues.map(x=>hint(x,true)).join('')+
    (!active()&&native?small('Server offline. Cached repositories stay visible. Reconnect for server access.'):'')+
    (rows.length?fold('Choose by repository · '+rows.length,rows.map(r=>
      row(leaf(r.path)+(r.key===ident()?' ✓':''),keys[r.kind]+' · '+(copyLabel(r)||r.path),btn('assignCopy',r.available?'Choose account':'View access','link',r.key))).join(''),!!focus&&focus!==ident()):'')+
    ([...groups.values()].map(accountCard).join('')||hint('No GitHub profile available here. Add or restore a connection below.'))+
    actions(go('services','Connections'),vaultButton('Account & devices'),active()?btn('advancedAccounts','Server profiles'):''),
    (native?btn('editAccount','Add phone account','primary'):'')+(active()?btn('advancedAccounts',desktop?'Add or edit account':'Server accounts',''):'')+btn('close','Done'));
}
function assignDialog(index,key){
  const d=directoryState;
  const c=d.accounts[index];
  if(!c){
    const r=d.copies.find(x=>x.key===key);
    required(r,'Refresh repositories first.');
    const here=d.accounts.some(x=>x.kind===r.kind);
    const list=d.accounts.map((x,i)=>{
      const same=x.kind===r.kind;
      const matches=d.accounts.filter(y=>y.kind===r.kind&&matchesLogin(x,y));
      const local=same?x:matches.length===1?matches[0]:null;
      const note=!r.available?'Reconnect or update this location':same?x.method||'HTTPS':local?'Use saved '+local.label:
          matches.length?'Choose the matching credential above':'Restore or add this profile on '+keys[r.kind];
      return row(x.label+' · @'+(x.login||'?'),keys[x.kind]+' · '+note,
        r.available&&local?btn('assignSingle',local===r.saved?'Selected':'Use','',d.accounts.indexOf(local)):badge('Unavailable'));
    }).join('');
    return dialog('Account for '+leaf(r.path),row(keys[r.kind],r.path)+
      (!here?hint('No saved GitHub credential on '+keys[r.kind]+'. Add or restore one to enable assignment.'): '')+list+repairButtons(r.kind)+
      (r.kind==='phone'&&r.account?btn('clearPhone','Clear selection','link'):''),
      btn('profiles','All accounts'));
  }
  d.index=index;
  const other=d.accounts.filter(x=>x.kind!==c.kind&&matchesLogin(x,c));
  d.chosen={[c.kind]:c};
  if(other.length===1)d.chosen[other[0].kind]=other[0];
  const p=identityOf(c);
  d.rows=d.copies.map((r,i)=>{
    const dest=d.chosen[r.kind],replace=r.account!=null&&r.account!==''&&dest?.id!==r.account;
    const reason=!r.available?'Reconnect, check folder access or update the service':
      !dest?(other.length>1?'Choose one of the matching '+keys[r.kind]+' profiles directly':'Restore the credential on '+keys[r.kind]):
      r.t&&r.t.method&&r.t.method!==dest.method?'Change transport in Sync first':'';
    const owner=r.slug?.split('/')[0]?.toLowerCase()===c.login?.toLowerCase();
    return {r,i,replace,dest,reason,owner};
  }).filter(x=>!key||key===x.r.key);
  const entries=d.rows.map(({r,i,replace,dest,reason})=>
    '<div class="la-copy" data-binding="'+i+'"><label class="check"><input type="checkbox" id="copy-'+i+'" '+(reason?'disabled':(key||r.key===d.focus)&&!replace?'checked':'')+'>'+
    '<span><b>'+E(leaf(r.path))+'</b> '+badge(keys[r.kind])+'<small>'+E(r.path)+' · '+E(r.slug||'No remote')+'</small><small>'+E(reason||
    (r.saved?.label||(r.account?'Missing credential':'Unassigned'))+' → '+dest.label)+'</small></span></label></div>').join('');
  dialog('Assign repositories',row(c.label,'@'+(c.login||'?')+' · '+keys[c.kind])+
    (key?'':field('filterCopies','Find repositories','','search','Name, path, owner or account')+
      '<label class="field">Show<select id="groupCopies">'+opts(['All','Assigned','Unassigned','Assigned elsewhere','Phone','Server','Offline','Requires credentials'].map(x=>[x,x]))+'</select></label>'+
      actions(...['All visible','Unassigned','Matching owner','Invert','Clear'].map(x=>btn('assignBulk',x,'link',x))))+
    (entries||hint('No repositories yet. Add or clone a repository first.'))+
    '<div id="assignCount" role="status"></div>'+
    (key||d.rows.some(x=>x.replace)?check('replaceBindings','Allow replacing existing associations',false):'')+
    fold('Author & defaults',check('applyLogin','Use this authentication for selected copies',true)+
      (p.author&&p.email?check('applyAuthor','Also set commit author to '+p.author+' <'+p.email+'>',false):small('Verify for a suggested author.'))+
      (d.chosen.phone?check('assignDefault','Default for phone clones',false):'')+
      (d.chosen.server?check('serverDefault','Default for server clones on this client',false):'')+
      fold('Other copies & access',check('relatedCopies','Include available copies with the same GitHub destination',false)+
        small('Each location uses its own credential. No file changes, remote changes or secret transfers.')+repairButtons(c.kind)))+
    (d.rows.some(x=>x.reason)?hint('Unavailable repositories remain listed. Open Other copies & access for setup options.'):''),
    btn('profiles','Back')+btn('reviewAssignments','Review assignments','primary'));
  for(const id of ['filterCopies','groupCopies','replaceBindings','relatedCopies'])if($(id))$(id).oninput=()=>refreshAssignment();
  d.rows.forEach(({i})=>$('copy-'+i).onchange=()=>refreshAssignment());
  refreshAssignment();
}
function refreshAssignment(bulk){
  const d=directoryState;
  const filter=$('filterCopies')?.value.toLowerCase()||'',group=$('groupCopies')?.value||'All';
  for(const {r,i,reason,owner,replace,dest} of d.rows){
    const box=$('copy-'+i);
    const visible=[r.path,copyLabel(r),r.saved?.label].join(' ').toLowerCase().includes(filter)&&
      [keys[r.kind],'All',r.account?replace?'Assigned elsewhere':'Assigned':'Unassigned',!r.available?'Offline':'',!dest?'Requires credentials':''].includes(group);
    box.closest('.la-copy').hidden=!visible;
    if(!reason&&visible&&bulk)box.checked=bulk==='Invert'?!box.checked:bulk==='All visible'||bulk==='Matching owner'&&owner||bulk==='Unassigned'&&!r.account;
  }
  const picked=d.rows.filter(x=>$('copy-'+x.i).checked&&!x.reason);
  const slugs=new Set(picked.map(x=>x.r.slug?.toLowerCase()).filter(Boolean));
  d.pending=d.rows.filter(x=>!x.reason&&(picked.includes(x)||$('relatedCopies')?.checked&&slugs.has(x.r.slug?.toLowerCase())));
  $('assignCount').textContent=d.pending.length+' selected across all filters · '+d.pending.filter(x=>x.replace).length+' replacements';
}
function reviewAssignments(){
  const d=directoryState;
  refreshAssignment();
  required(d.pending.length,'Select at least one repository.');
  d.options={auth:$('applyLogin').checked,author:!!$('applyAuthor')?.checked,phone:$('assignDefault')?.checked,server:$('serverDefault')?.checked};
  required(d.options.auth||d.options.author,'Select authentication or commit identity.');
  required(!d.options.auth||!d.pending.some(x=>x.replace)||$('replaceBindings')?.checked,'Enable replacement of existing associations to continue.');
  const p=identityOf(d.accounts[d.index]);
  dialog('Review '+d.pending.length+' assignments',d.pending.map(({r,dest})=>
    row(r.path,keys[r.kind]+' · '+(d.options.auth?(r.saved?.label||'Unassigned')+' → '+dest.label:'Keep authentication'))).join('')+
    hint(d.options.author?'Set author to '+p.author+' <'+p.email+'>':'Keep author overrides. Copies using profile defaults follow the assigned profile.')+
    small([d.options.phone?'Set phone clone default':'',d.options.server?'Set server clone default':''].filter(Boolean).join(' · ')),
    btn('profiles','Cancel')+btn('saveAssignments','Apply assignments','primary'));
}
let mergeDraft;
function mergeStart(index){
  const d=directoryState,c=d.accounts[index],matches=mergeMatches(d,c);
  required(matches.length,'Verify two connections for the same GitHub ID.');
  const candidates=matches.map(x=>[d.accounts.indexOf(x),x.label]);
  dialog('Review account merge',row('Primary · '+c.label,'@'+c.login+' · GitHub ID '+c.githubId)+
    '<label class="field">Combine with<select id="mergeOther">'+opts(candidates)+'</select></label><div id="mergeFields"></div>'+
    hint('Creates a separate combined profile. Both original credentials stay encrypted. Review repository assignments after saving.'),
    btn('profiles','Cancel')+btn('reviewMerge','Review merge','primary',index));
  const fill=()=>{
    const other=d.accounts[+value('mergeOther')],pair=[c,other];
    const selector=(id,label,options)=>'<label class="field">'+E(label)+'<select id="'+id+'">'+opts(options)+'</select></label>';
    const authors=pair.map(x=>({...identityOf(x),from:x.label}));
    for(const r of d.copies.filter(x=>x.kind==='phone'&&c.kind==='phone'&&(!x.account||pair.includes(x.saved)))){
      const p=load('profile.'+r.key,null);
      if(p?.author&&p?.email)authors.push({...p,from:'Phone author · '+r.path});
    }
    $('mergeFields').innerHTML=field('mergeLabel','New connection name',(c.label+' combined').slice(0,60))+
      selector('mergeCredential','Use token from',pair.map((x,i)=>[i,x.label+' · @'+x.login]))+
      selector('mergeAuthor','Author name from',authors.map(x=>[x.author,x.from+' · '+x.author]))+
      selector('mergeEmail','Commit email from',authors.map(x=>[x.email,x.from+' · '+x.email]))+
      small('Token permissions follow the selected token. The login and numeric ID must match.');
  };
  $('mergeOther').onchange=fill;fill();
}
function reviewMerge(i){
  const d=directoryState,x=d.accounts[i],y=d.accounts[+value('mergeOther')],token=[x,y][+value('mergeCredential')];
  required(matchesLogin(x,y)&&x.kind===y.kind&&x!==y,'Verify matching connections.');
  const spec={primary:x.id,secondary:y.id,credential:token.id,label:value('mergeLabel').trim(),author:value('mergeAuthor'),email:value('mergeEmail'),
    firstRevision:x.revision,secondRevision:y.revision};
  required(spec.label&&spec.author&&spec.email,'Check the label, name and email.');
  mergeDraft={spec,x,y,ctx:d.ctx};
  dialog('Confirm new profile',row(spec.label,'@'+x.login+' · '+keys[x.kind])+row('Token from',token.label)+
    row('Commit as',spec.author+' <'+spec.email+'>')+small('Current assignments and both originals remain available.')+
    check('collapseMerged','Collapse the originals in the profile list',false),
    btn('profiles','Cancel')+btn('finishMerge','Save & select repositories','primary'));
}
async function finishMerge(){
  const {spec,x,y,ctx}=mergeDraft;
  const fresh=x.kind==='phone'?await rpc('mergeAccounts',spec):await apiAt(ctx,'sync/merge-profiles',spec);
  if($('collapseMerged').checked)for(const c of [x,y])save('foldProfile.'+connectionKey(c),true);
  await accountsView('');
  const d=directoryState,i=d.accounts.findIndex(c=>c.kind===x.kind&&c.id===fresh.id);
  required(i>=0,'Profile saved. Refresh to see it.');
  assignDialog(i);
  for(const {r,i,reason} of d.rows)if(!reason&&r.kind===x.kind&&[x.id,y.id].includes(r.account))$('copy-'+i).checked=true;
  refreshAssignment();
  notify('Combined profile saved. Review repository replacements.');
}
async function applyAssignments(){
  const d=directoryState,c=d.accounts[d.index],useIdentity=d.options.author,p=identityOf(c);
  const items=d.pending.map(x=>x.r);
  required(items.length,'Choose at least one working copy.');
  const results=[];
  for(const r of items){
    const c=d.chosen[r.kind];
    let applied=false;
    try{
      required(c.kind===r.kind,'Choose a matching location.');
      if(r.kind==='phone'){
        if(d.options.auth)await rpc('useAccount',{workspace:r.site,project:r.path,account:c.id,previous:r.account,revisionId:c.revision});
        applied=d.options.auth;
        if(useIdentity)save('profile.'+r.key,p);
      }else{
        required(active()&&same(server,d.ctx),'Server changed. Review again.');
        const ctx={...d.ctx,active:r.path};
        if(d.options.auth&&ctx.copyVersion)await apiAt(ctx,'sync/assign-profile',{...r.t,expectedRepo:r.path,connectionId:c.id,previous:r.account,revision:c.revision});
        else if(d.options.auth)await apiAt(ctx,'sync/prefer-connection',{expectedRepo:r.path,connectionId:c.id,previous:r.account});
        applied=d.options.auth;
        if(useIdentity)await apiAt(ctx,'sync/identity',{expectedRepo:r.path,name:p.author,email:p.email,scope:'repo'});
      }
      overview.delete(r.key);
      results.push(row(r.path,(d.options.auth?'Saved · '+c.label:'Kept login')+(useIdentity?' · author updated':'')));
    }catch(e){results.push(row(r.path,(applied?'Account saved. Check author. ':'Unchanged. ')+e.message));}
  }
  githubCheck=0;
  if(d.options.phone)save('defaultPhone',d.chosen.phone.id);
  if(d.options.server)save('defaultServer.'+number,d.chosen.server.id);
  await reload();dialog('Assignment results',results.join(''),btn('profiles','Accounts')+btn('close','Done','primary'));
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
  if(action==='get')return gitDialog('clone',chosen,remote);
  if(action==='connect')return gitDialog('fetch',chosen,remote);
  const saved=await rpc('accounts');
  const fresh=action==='create';
  const linked=chosen||(action==='get'?'':summary.account);
  const use=saved.some(c=>c.id===linked)?linked:'';
  const write=['push','create'].includes(action);
  const choice=use||(linked?'missing':!saved.length&&write?'new':'');
  dialog(verbs[action],(action==='create'?hint('Creates an empty private repository under your own account. You’ll confirm the name first.'):small(locationText()))+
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
  if(a.boot)required(active()&&(a.scoped?a.boot===server.boot&&a.port===server.port:same(a,server)),'The server changed. Compare the copies again.');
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
    hint('Review one direction at a time. This transfers working files only.')+
    check('pair','Remember this pair',!!paired),
    btn('compareRun','To phone','','toPhone','down',!cached.length)+btn('compareRun','To server','primary','toServer','upload',!cached.length));
  const chosen=!isPhone()&&ready()?selected.path:paired?.port===number?paired.path:server.active;
  if(cached.some(x=>x.path===chosen))$('serverCopy').value=chosen;
}
async function compareRun(action){
  const project=value('phoneCopy'),path=value('serverCopy'),pair=$('pair').checked;
  required(project||action==='toPhone','Select an existing phone project to copy to the server.');
  required(active()&&path,'Select a connected server project.');
  if(path!==server.active&&!server.copyVersion){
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
  await present('review',{...phoneRef(project,details),...server,active:path,scoped:!!server.copyVersion,action},path);
}
const levels=['Standard','Review','All actions'];
const level=()=>load('level.'+current,null)||load('level','Standard');
const panelName=node=>node.querySelector(':scope>summary')?.textContent.split(' · ')[0].trim();
function rememberable(){
  return [...page.querySelectorAll('details.la-fold')].filter(el=>/^(Review files|All (Git|file|sync|bulk|workspace) actions|All bulk actions|Review sync|Review workspace|Manage repositories|Branches & identity|Repository status|Backup & transfer|Check by location|Services & setup|All workspace tools|File integrity|All file options)/.test(panelName(el)||'')&&!el.closest('.la-change,.la-tools'));
}
function applyLevel(force=false){
  const name=level(),state=load('rememberFolds',true)?load('folds.'+current,{}):{};
  page.querySelectorAll('[data-act=level]').forEach(b=>b.setAttribute('aria-pressed',String(name===b.dataset.arg)));
  for(const el of rememberable()){
    const k=panelName(el);
    const open=name==='All actions'||name==='Review'&&/^(Review|Check by location)/.test(k);
    el.open=!force&&Object.hasOwn(state,k)?state[k]:open;
    el.dataset.pref=String(el.open);
  }
}
page.addEventListener('toggle',e=>{
  const node=e.target;
  if(node.dataset?.pref===undefined||node.dataset.pref===String(node.open)||!page.contains(node))return;
  node.dataset.pref=String(node.open);
  if(load('rememberFolds',true))save('folds.'+current,{...load('folds.'+current,{}),[panelName(node)]:node.open});
},true);
// All operations stay bound to the reviewed folder, workspace and server boot.
let life=null,stagedBundle=null;
async function openBundle(){
  close();
  const workspace=dir.workspace;
  const b=await rpc('pick',{kind:'openBundle',workspace});
  stagedBundle={...b,workspace};
  dialog('Restore Git bundle',row(b.branch+' · '+short(b.head),b.files+' files · '+size(b.bytes)+' · '+b.stashes+' stashes')+
    small('Branches · '+b.branches.join(', '))+field('bundleFolder','New phone folder')+
    hint('Creates an independent local copy with its committed history. No GitHub credentials are copied. Only import bundles you trust. History may contain private files.'),
    btn('close','Cancel')+btn('bundleRestore','Restore new copy','primary'));
}
async function bundleRestore(){
  required(stagedBundle&&stagedBundle.workspace===dir.workspace,'Review the bundle again.');
  const {workspace,ticket,head}=stagedBundle;
  const name=await rpc('restoreBundle',{workspace,ticket,head,name:value('bundleFolder').trim()});
  stagedBundle=null;close();await choosePhone(name,'git');
}

const locations=()=>[...(native&&dir.label?['phone']:[]),...(active()?['server']:[])];
function targetFor(kind){
  return {kind,site:kind==='phone'?dir.workspace:String(number),ctx:{...server}};
}
async function lifecycle(target,body){
  required(!inFlight.size,'Wait for active transfers to finish.');
  if(target.kind==='phone'){
    required(target.site===dir.workspace,'Phone storage changed. Review the folder again.');
    return rpc('lifecycle',{...body,workspace:target.site});
  }
  required(active()&&target.ctx.boot===server.boot&&target.ctx.port===server.port,'Reconnect and review the selected service.');
  required(target.ctx.lifecycle,'Update the server from Installation & updates to manage copies here.');
  return apiAt(target.ctx,'repo/lifecycle',body);
}
const removal={
  forget:['Forget','Hide this working copy from scans. Keep files, Git history and remote repositories.'],
  deinit:['Deinitialise Git','Keep working files, including .gitignore. Move the local history into recovery. A new history can start in this folder.'],
  archive:['Remove local copy','Move this folder and its Git history into recovery on this device. This frees the original name.'],
  restore:['Restore','Put the original copy back. A conflicting folder or newer Git history will stop the restore.'],
  purge:['Delete permanently','Erase this recovery item permanently. This cannot be undone.']
};
function manageLocation(t,path){return keys[t.kind]+' · '+(t.kind==='phone'?dir.label+'/':'')+path;}
async function manageCopy(key){
  const r=catalogue().find(x=>keyOf(x)===key);
  required(r&&locations().includes(r.kind),'Reconnect this copy first.');
  required(!editorDirty(),'Save your open file before managing this copy.');
  const t=targetFor(r.kind);
  required(t.site===r.site,'The repository location changed.');
  if(t.kind==='server'&&!t.ctx.lifecycle)return dialog('Update the server',hint('This service predates recovery and removal controls. Phone copies remain available.'),go('updates','Installation & updates','primary'));
  const m=await lifecycle(t,{path:r.path,operation:'review'});
  life={t,m,key};
  const phone=t.kind==='phone';
  const links=linksByKey.get(key);
  const buttons=['forget','deinit',...(m.canMove?['archive']:[])].map(k=>
    '<div class="manage-option">'+btn('lifeChoice',removal[k][0],k==='forget'?'':'warn',k)+small(removal[k][1])+'</div>').join('');
  dialog('Manage copy',row(manageLocation(t,m.path),[m.branch,m.branches+' branches',m.stashes+' stashes'].join(' · '))+
    hint(m.pending+' pending · '+m.ignored+' ignored · '+(m.outgoing<0?'unpublished commits unknown':m.outgoing+(phone?' outgoing on this branch':' commits outside remote-tracking refs')))+
    small('Based on local information. Check other branches, remote destinations and backups before removing anything.')+
    actions(btn('jump-git','Git','',key),btn('jump-sync','Sync','',key),btn('copyProfile','Account','',key),
      btn('only',only(key)?'Resume sync':links?.slug?'Pause sync':'Local only','',key),
      phone?btn('lifeExport','Export ZIP','','export')+btn('lifeExport','Export Git bundle','','bundle','',!m.head):btn('guide','Backups','','health'))+
    buttons+(!m.canMove?small(phone?'Full removal requires a writable Android Documents folder with rename and delete support.':'Move whole folders only from the top level of your Git workspace.'):'')+
    actions(btn('lifeList','Recovery bin'),!phone?toolLink('serverRepos','Server repositories'):''));
}
async function recoveryBin(){
  const lists=await Promise.all(locations().map(async kind=>{
    const t=targetFor(kind);
    try{
      const res=await lifecycle(t,{operation:'list'});
      return card(keys[kind],res.items.sort((a,b)=>b.time-a.time).map(x=>
        row(x.path,removal[x.kind][0]+' · '+new Date(x.time).toLocaleString(),
          actions(...(x.kind==='forget'?['restore']:['restore','purge']).map(op=>
            btn('lifeRecover',op==='restore'?'Restore':'Erase',op==='restore'?'':'warn',[kind,op,x.id].join('|')))))).join('')||small('Nothing to recover.'));
    }catch(e){return card(keys[kind],hint(e.message+' Check the service version.',true));}
  }));
  dialog('Recovery bin',small('Only connected locations appear here. Recovery items remain on their original device until restored or permanently deleted.')+
    (lists.join('')||actions(go('services','Connect server'),go('settings','Choose storage'))));
}
async function lifeAction(name,arg){
  if(name==='lifeManage')return manageCopy(arg||ident());
  if(name==='lifeList')return recoveryBin();
  if(name==='lifeExport'){
    const {m,t}=life;
    const fresh=await rpc('summary',{workspace:t.site,project:m.path});
    await rpc('pick',{...phoneRef(m.path,fresh),name:m.path,kind:arg});
    return toast('Export saved.');
  }
  if(name==='lifeRecover'){
    const [kind,op,id]=arg.split('|'),t=targetFor(kind);
    const m=await lifecycle(t,{operation:'inspect',id});
    life={t,m,id};
    arg=op;
  }
  required(life,'Review the repository again.');
  const {m,t,id,key}=life;
  if(name!=='lifeApply'){
    life.op=arg;
    const what=m.kind==='archive'?'working files and local history':m.kind==='forget'?'hidden entry':'detached Git history and its local recovery data';
    return dialog(removal[arg][0]+'?',row(manageLocation(t,m.path),id?'Selected item · '+what:m.pending+' pending · '+m.stashes+' stashes')+
      hint(removal[arg][1],arg==='purge')+small('GitHub, other devices and independently exported backups stay unchanged.')+
      (arg==='purge'?field('eraseName','Type the folder name to erase '+what):''),
      btn('close','Cancel')+btn('lifeApply',removal[arg][0],arg==='restore'?'primary':'warn'));
  }
  const op=life.op;
  const confirmName=op==='purge'?value('eraseName'):'';
  if(op==='purge')required(confirmName===leaf(m.path),'The folder name does not match.');
  await lifecycle(t,{operation:op,ticket:m.ticket,id,path:m.path,confirm:confirmName});
  life=null;
  if(key){
    overview.delete(key);linksByKey.delete(key);
    if(key===ident()){remember(null);bound=null;scopedPath=undefined;}
    if(op!=='forget'){
      for(const k of Object.keys(localStorage)){
        if(['desk.stop.','desk.decisions.'].some(p=>k.startsWith(p)&&k.slice(p.length).startsWith('['+JSON.stringify(key)+',')))localStorage.removeItem(k);
      }
      for(const k of drafts.keys())if(k.startsWith('['+JSON.stringify(key)+','))drafts.delete(k);
      for(const prefix of ['only.','check.'])localStorage.removeItem('desk.'+prefix+key);
      const pairs=load('pairs',{});delete pairs[key];for(const k of Object.keys(pairs))if(pairs[k]?.other===key)delete pairs[k];save('pairs',pairs);
    }
  }
  close();
  if(t.kind==='server')await probe();
  await directory();
  await navigate('repos');
  notify(removal[op][0]+' complete · '+leaf(m.path),keys[t.kind]);
}

function commandMenu(){
  const routes=navigation.groups.flatMap(([group,list])=>list).filter(k=>k!=='bashrc'||status?.capabilities?.usesBashrc);
  const fav=load('favorites',['repos','git','sync']);
  const commands=[...new Set([...fav.filter(k=>routes.includes(k)),...routes])].map(k=>
    '<div data-command class="row">'+go(k,nav[k][0],'grow')+btn('favorite',fav.includes(k)?'★':'☆','link',k)+'</div>').join('');
  dialog('Find actions','<input type="search" id="findCommand" aria-label="Find action" placeholder="Search actions and pages">'+
    actions(btn('pickProject','Switch repository'),btn('projectActions','Add repository'),btn('profiles','Accounts'))+
    actions(btn('lifeList','Recovery bin'),btn('guide','Service setup','','config'),btn('guide','Startup & repair','','startup'),'<button data-vault="Repositories">Device reports</button>')+
    (ready()?actions(btn('lifeManage','Manage copy · Deinitialise Git'),btn('revealSync','Fetch · Pull · Push · Rebase · Disconnect'),
      btn('revealGit','Stage · Ignore · Leave · Stash'),...gitTabs.map(t=>btn('openGit',t,'',t)))+toolStrip():'')+commands);
  $('findCommand').focus();
  const rows=[...modal.querySelectorAll('[data-command],.actions button')];
  $('findCommand').oninput=()=>rows.forEach(r=>r.hidden=!r.textContent.toLowerCase().includes(value('findCommand').toLowerCase()));
}
function orderRows(){
  return navigation.main.map((k,i)=>row(nav[k][0],'',actions(btn('navUp','Move up','link',k,'',!i),
    btn('navDown','Move down','link',k,'',i===navigation.main.length-1)))).join('');
}
function settings(){
  const scale=load('scale',100);
  return head('Settings','Display preferences apply across this workspace.')+
    grid(colours.cardHTML()+card('Display','<label class="field">Text size · <span id="scaleValue">'+scale+'%</span>'+
      '<input id="scale" type="range" min="85" max="130" step="5" value="'+scale+'"></label>'+'<label class="field">Display density<select id="density">'+opts(['Comfortable','Standard','Compact'].map(x=>[x,x]))+'</select></label>'+
      '<label class="field">Default controls<select id="defaultLevel">'+opts(levels.map(x=>[x,x]))+'</select></label>'+
      check('rememberFolds','Remember expanded sections',load('rememberFolds',true))+
      fold('Home & navigation',check('homeQueue','Show work across repositories',load('homeQueue',true))+
        check('homeRecent','Show recent repositories',load('homeRecent',true))+
        small('Move items to change the sidebar and phone tab order on this device.')+
        '<div id="navOrder">'+orderRows()+'</div>')+
      actions(btn('command','Find actions · Ctrl K'),btn('resetView','Use defaults on all pages')))+
      (native&&active()?card('Share a theme','<p>Apply a theme saved on the connected server or send a new copy there.</p>'+actions(btn('transferTheme','Server themes'))):''),
      card('Activity',small('Manage task visibility, history and completion alerts.')+actions(btn('activityPrefs','Muted activities & preferences'),btn('refresh','Refresh workspace')))+card('Developer',check('workspaceDev','Workspace diagnostics',load('workspaceDev',false))+
       (load('workspaceDev',false)?hint(['App '+(app.version||'web'),'Service '+(server.version||'offline'),innerWidth+' × '+innerHeight,
        'Theme '+document.documentElement.dataset.palette,dir.folders.length+' phone projects',cached.length+' server copies',navigator.onLine?'Online':'Offline'].join(' · '))+
        actions(toolLink('dev','Service diagnostics')):small('Show build, display, connection and workspace details.')))+
      (native?setupPhone():'')+serverInfo()+actions(toolLink('serviceSettings','Server settings'))+(native?card('App & recovery',actions(go('updates','Updates'),btn('recovery','Recovery tools'))):''));
}
function display(){
  document.documentElement.style.setProperty('--base',(load('scale',100)*.16)+'px');
  document.documentElement.dataset.density=load('density',load('compact',false)?'Compact':'Standard').toLowerCase();
}
let servicePlan=null,checkingRestart=false;
const startupId=p=>JSON.stringify([p.platform,p.install,p.port]);
function startupChoice(p){
  const saved=load('startup',{});
  return saved.id===startupId(p)?saved.mode:'never';
}
const txMark=p=>'# Layaider '+p.platform+' '+p.install+' '+p.port;
const txMatches=(p,d)=>!!d&&d.platform===p.platform&&d.installFolder===p.install&&d.port===p.port;
const txAutomatic=m=>['auto','check','maintain'].includes(m);
const txWarning='External access applies to all apps with Android’s Termux command permission. Those apps can run commands and read private Termux files. Only grant it to apps you trust.';
const txButton=()=>native?btn('tx-panel','Server setup'):'';
let txCodeSession=null,txTimer;
function txOff(){
  save('verifiedLauncher','');save('startup',{mode:'never'});save('txPending',null);
}
function txChoice(p,id){
  const mode=startupChoice(p);
  const choices=[['never','Leave server alone'],['ask','Offer to start'],['auto','Start if stopped'],
    ['check','Start and check stable releases'],['maintain','Start and prepare an update for review']];
  return '<label class="field">When opening Layaider<select id="'+id+'">'+choices.map(([k,text])=>
    '<option value="'+k+'"'+(k===mode?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>'+
    small('Automatic start needs a verified launcher. Release checks use the cache. Preparing a new stable release downloads files. You approve installation separately.');
}
async function txPanel(test=false,message=''){
  const p=SetupGuide.profile(number),state=await rpc('termuxState');
  let result=null,issue='',info=null;
  if(test&&state.installed&&state.granted){
    try{stage('Testing Termux access');result=await rpc('termuxTest')}
    catch(e){issue=e.message;}
  }
  if(test&&number===p.port&&enabled)await probe();
  if(active())info=await apiAt(server,'update/status').catch(()=>null);
  const matches=active()&&txMatches(p,info),canApprove=matches&&server.termuxSetup&&p.platform==='termux';
  const good=result&&result.start===txMark(p)&&result.maintain===txMark(p);
  const verified=good&&matches;
  if(verified){save('verifiedLauncher',startupId(p));save('txPending',null);}
  else if(!state.granted||!state.installed||result&&result.start!==txMark(p))txOff();
  const previous=!test&&state.granted&&load('verifiedLauncher','')===startupId(p);
  const status=verified?'Verified · server and launchers match':!state.installed?'Install Termux first':
    !state.granted?'Android permission required':issue?'Command access unavailable':previous?'Previously verified · test again to refresh':!result?'Ready to test':
    !good?'Command access works · check launchers':!matches?'Launchers match · verify the server':'Ready';
  const desc=p.platform+' · ~/'+p.install+' · 127.0.0.1:'+p.port;
  const detail=v=>v===txMark(p)?'Matches profile':v==='legacy'?'Older launcher · repair to verify':v==='missing'?'Missing':'Different profile';
  const permission=state.installed&&!state.granted?btn('tx-allow','Allow and test')+btn('tx-settings','Android permissions'):'';
  const repair=btn('tx-command','Copy setup or repair command','','setup');
  const files=actions(btn('tx-file','Enable via file','','enable'),btn('tx-file','Disable via file','','disable'),state.backup?btn('tx-file','Restore picker backup','','restore'):'');
  const direct=canApprove?actions(btn('tx-server','Repair via server','','setup'),btn('tx-server','Disable via server','','disable'),btn('tx-server','Restore via server','','restore')):'';
  dialog('Server setup','<div id="txPanel">'+row(status,desc)+
    (message?hint(message):'')+(issue?hint(issue,true):'')+
    (!state.installed?actions(btn('tx-install','Get Termux','primary'),btn('tx-panel','Check again')):
    actions(!verified&&!previous?btn('tx-auto','Set up automatically','primary'):'',permission,state.granted?btn('tx-test','Test access',!verified&&!previous?'':'primary'):'',
      btn('tx-terminal','Open Termux'),!matches?btn('tx-start',online?'Connect saved profile':'Start server',good?'primary':''):'')+
    (!verified&&!previous?small('Automatic setup asks for Android permission, then uses a compatible running server or prepares one command to paste in regular Termux. Return here for a check.'):'')+
    row('Termux installed',state.granted?'Android command permission granted':'Android command permission off')+
    (result?row('Start launcher',detail(result.start))+row('Maintenance launcher',detail(result.maintain))+
      row('Termux packages',['python','git','tmux'].map(k=>k+(result[k]?' ✓':' missing')).join(' · ')):'')+
    row(matches?'Server connected · '+server.version:online?'Different or unverified server':'Server disconnected',
      matches?'Installation folder and port match.':online?'Check the installation details before changing launchers.':'Phone repositories remain available offline.')+
    actions(btn('guide','Configure profile','','config'),active()?btn('serviceDetails','Installation details'):'',active()&&!matches&&info?.installFolder?btn('matchService','Use running installation'):'')+
    txChoice(p,'txMode')+
    (active()?actions(btn('tx-check','Check stable releases'),serverRelease?.newer?btn('previewService','Review stable update','primary','stable'):'')+
      (serverRelease?small(serverRelease.ok?'Installed '+serverRelease.current+' · Stable '+serverRelease.tag+(serverRelease.newer?' · Update available':' · Up to date'):serverRelease.error):''):'')+
    fold('Repair and alternative setup',small('The setup command installs or repairs both private launchers. A running native Termux server can repair these with a code from its foreground terminal.')+
      actions(previous||verified?btn('tx-auto','Repair automatically'):'',repair,btn('guide','Step-by-step guide','','startup'))+direct+
      small('To change only external access, select the existing .termux/termux.properties in the Termux document provider. If hidden or unavailable, use a command instead.')+files+
      actions(btn('tx-command','Enable only','','enable'),btn('tx-command','Disable for all apps','','disable'),btn('tx-command','Restore previous settings','','restore'))+
      small('Restore uses the last backup made by that method. Later settings edits block restore. Server files and launchers stay installed.'),!!issue)+
    fold('Stop automatic access',actions(btn('tx-off','Stop automatic startup'),btn('tx-settings','Android permissions'))+
      small('Revoke Run commands in Termux for Layaider in Android permissions. To disable all clients, use Disable for all apps under Repair. Neither option stops an already running server.'))+
    hint(txWarning,true))+'</div>',btn('close','Done'));
}
async function txCommand(p,action){
  const script=SetupGuide.automatic(p,await rpc('termuxHelper'),action);
  const label={setup:'Set up or repair',restore:'Restore last settings',enable:'Enable external apps',disable:'Disable external apps'}[action];
  dialog(label,row(p.platform+' · ~/'+p.install,'127.0.0.1:'+p.port)+
    hint(action==='disable'?'This turns off external commands for every Termux client.':txWarning,true)+
    (action==='setup'?small('Installs missing packages and a verified stable service if absent. Keeps existing code and config. Replaces both launchers and maintenance tools, enables external commands and starts the server if the port is free. Continue only with a trusted installation.'+
      (p.platform==='debian'?' An existing Debian installation in proot-distro is required.':'')+
      ' Backups are under ~/.local/state/layaider-integration.'):'')+
    '<p>Paste once into a regular Termux shell outside Debian. Use a new shell tab if another process is running. Press Enter and wait for the result. Switch back here to verify.</p>'+
    '<textarea id="txText" readonly rows="5" aria-label="Setup command">'+E(script)+'</textarea>',
    btn('tx-panel','Back')+btn('tx-copy','Copy and open Termux','primary',action));
}
async function txApproval(p,operation){
  const ctx={...server};
  required(active()&&ctx.termuxSetup&&p.platform==='termux'&&txMatches(p,await apiAt(ctx,'update/status')),'Match the running installation or use the setup command.');
  const answer=await apiAt(ctx,'termux-setup',{operation});
  required(answer.waiting,'Use the setup command in regular Termux.');
  txCodeSession={ctx,operation};
  dialog('Approve in Termux',hint(operation==='disable'?'Disable external commands for every Termux client.':txWarning,true)+
    row(operation==='setup'?'Enable external apps and repair both launchers':operation==='restore'?'Restore the previous Termux settings':'Disable external apps','~/'+p.install+' · '+p.port)+
    small('Read the eight digits in the terminal running Layaider. The code expires after two minutes and works once. If the terminal is unavailable, use the setup command.')+
    '<label class="field">Approval code<input id="txCode" inputmode="numeric" autocomplete="off" maxlength="8"></label>'+
    actions(btn('tx-terminal','Open Termux'),btn('tx-command','Use command instead','',operation)),
    btn('tx-panel','Cancel')+btn('tx-confirm','Apply change','primary'));
}
async function txAction(name,arg){
  const p=SetupGuide.profile(number);
  switch(name){
    case 'tx-panel':return txPanel();
    case 'tx-test':return txPanel(true);
    case 'tx-install':return rpc('guideLink',{link:'termux'});
    case 'tx-terminal':return rpc('openTermux');
    case 'tx-settings':save('txPending',{id:startupId(p),at:Date.now(),action:'permission'});return rpc('termuxSettings');
    case 'tx-off':txOff();return txPanel(false,'Automatic startup is off. Use Android permissions to revoke access.');
    case 'tx-check':await serverVersion(true);return txPanel();
    case 'tx-start':close();await connectStartup(p);return txPanel(true);
    case 'tx-file':{
      if(!confirm('Select only .termux/termux.properties to '+arg+' Termux settings. '+txWarning))return;
      const message=await rpc('termuxFile',{action:arg});
      if(arg!=='enable')txOff();
      return txPanel(arg==='enable',message);
    }
    case 'tx-allow':await rpc('termuxAllow');return txPanel(true);
    case 'tx-auto':{
      const state=await rpc('termuxState');
      if(!state.granted){
        if(!confirm('Allow Layaider to run commands in Termux? '+txWarning))return;
        await rpc('termuxAllow');
      }
      if(!active()&&number===p.port&&enabled)await probe();
      if(active()&&server.termuxSetup&&txMatches(p,await apiAt(server,'update/status').catch(()=>null))){
        try{return await txApproval(p,'setup')}catch(e){toast(e.message)}
      }
      return txCommand(p,'setup');
    }
    case 'tx-command':return txCommand(p,arg);
    case 'tx-copy':{
      const area=$('txText');
      required(area,'Review the setup command first.');
      area.focus();area.select();area.setSelectionRange(0,area.value.length);
      if(!document.execCommand('copy'))await navigator.clipboard.writeText(area.value);
      if(['restore','disable'].includes(arg))txOff();
      save('txPending',{id:startupId(p),at:Date.now(),action:arg});
      dialog('Return after running the command',small('Paste in regular Termux and press Enter. Return here to check the result.'),btn('tx-panel','Back')+btn('tx-test','Test access','primary'));
      return rpc('openTermux');
    }
    case 'tx-server':return txApproval(p,arg);
    case 'tx-confirm':{
      const s=txCodeSession;
      required(s&&same(s.ctx,server)&&active(),'Server changed. Request a new approval.');
      const code=value('txCode').trim();required(/^\d{8}$/.test(code),'Enter all eight digits.');
      $('txCode').value='';txCodeSession=null;
      const answer=await apiAt(s.ctx,'termux-setup',{operation:s.operation,code});
      if(s.operation!=='setup')txOff();
      return txPanel(s.operation==='setup',answer.message);
    }
  }
}
function txResume(){
  if(!native||!booted||document.hidden)return;
  clearTimeout(txTimer);
  txTimer=setTimeout(()=>{
    const due=load('txPending',null),p=SetupGuide.profile(number);
    if(!due||document.hidden)return;
    if(busy)return txResume();
    save('txPending',null);
    if(Date.now()-due.at>30*60000||due.id!==startupId(p))return;
    if(modal.open&&!$('txPanel')&&!modal.querySelector('[data-act="tx-test"]'))return;
    run(async()=>{
      if(due.action==='setup'){
        if(!enabled&&!online&&selected?.kind!=='server'&&p.port!==number){
          number=save('port',p.port);cached=load('servers.'+number,[]);bound=null;scopedPath=undefined;serverRelease=null;
        }
        if(p.port===number)enabled=save('enabled',true);
      }
      const verify=['setup','enable','permission'].includes(due.action);
      await txPanel(verify,verify?'Review the access and server checks below.':'Confirm the result in Termux. Automatic startup is off.');
    },'tx-test');
  },650);
}

function phoneService(){
  const p=SetupGuide.profile(number),mode=startupChoice(p);
  const profile=(p.platform==='debian'?'Debian in Termux':'Termux')+' · ~/'+p.install+' · 127.0.0.1:'+p.port;
  return row('Saved startup target',profile)+
    (number!==p.port?hint('The dashboard is using port '+number+'. Check the profile before starting.',true):'')+
    actions(!online?btn('launchService','Start server','primary')+btn('connect','Reconnect'):'',
      btn('guide','Configure','','config'),btn('guide','Install launchers','','startup'))+
    txChoice(p,'openService')+
    actions(btn('maintainService','Open updater in Termux'),btn('serviceZip','Save matching ZIP'),btn('guide','Setup guide'))+
    small('Install the launchers once in Termux. The updater offers stable releases, local ZIP or folder, and rollback. Saving the APK’s ZIP alone leaves the service unchanged.');
}
function serviceUpdateCard(){
  const state=load('serviceResult.'+number,'');
  return card('Layaider server',row(active()?'Running · '+server.version:online?'Older service':'Connection unavailable',
      (native?'127.0.0.1:'+number:location.host)+(native&&active()?(server.version===app.version?' · Matches APK':' · Different from APK'):''))
    +(state?hint(state):'')+serverVersionUI()+
    (active()?actions(btn('previewService','Review stable update','primary','stable'),btn('localService','ZIP or folder'),
      btn('serviceDetails','Installation details'),toolLink('serviceSettings','Server settings')):
      online?actions(btn('legacy','Existing server controls')):'')+
    (native?phoneService():''));
}
const sleepService=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function connectStartup(p,automatic=false){
  required(!inFlight.size,'Wait for current transfers to finish.');
  required(!editorDirty(),'Save the open file first.');
  if(!automatic&&!confirm('Connect to '+p.platform+' · ~/'+p.install+' on port '+p.port+'? If stopped, run the private ~/.local/bin/layaider-start launcher. Only continue if you installed it.'))return;
  if(p.port!==number){bound=null;scopedPath=undefined;cached=load('servers.'+p.port,[]);serverRelease=null;}
  number=save('port',p.port);enabled=save('enabled',true);
  await probe();
  const launched=!online;
  let launch;
  if(!online){
    if(automatic==='auto')required(load('verifiedLauncher','')===startupId(p),'Start this profile manually once before enabling automatic launch.');
    stage('Starting Layaider in Termux');
    launch=await rpc('startTermuxService',{automatic:automatic==='auto',expected:txMark(p)});
    for(let n=0;n<10&&!online;n++){
      await sleepService(500+Math.min(1800,n*300));await probe();
    }
  }
  required(online,'Start was requested. Check the launcher, port and ~/.local/state/layaider.log in Termux.');
  if(active()){
    const details=await apiAt(server,'update/status').catch(()=>null);
    if(details?.installFolder===p.install&&details.platform===p.platform&&details.port===p.port){
      if(launched&&automatic!=='auto'){
        if(launch?.marker===txMark(p))save('verifiedLauncher',startupId(p));
        else save('verifiedLauncher','');
      }
    }
    else{
      save('verifiedLauncher','');
      save('startup',{mode:'never'});
      notify('Connected, but the service could not confirm the startup profile. Check Installation details. Automatic start is off.');
    }
    await serverVersion();
  }
  await reload();toast('Connected to Layaider '+server.version);
}
async function startupCheck(){
  const p=SetupGuide.profile(number),mode=startupChoice(p);
  if(busy||document.hidden||modal.open||document.querySelector('dialog[open]'))return;
  if(txAutomatic(mode)&&load('verifiedLauncher','')===startupId(p)&&p.port===number){
    return run(async()=>{
      if(!online)await connectStartup(p,'auto');
      else if(active()&&mode!=='auto')await serverVersion();
      if(mode==='maintain'&&active()&&serverRelease?.ok&&serverRelease.newer&&!editorDirty()&&!modal.open&&
         !inFlight.size&&!document.hidden&&txMatches(p,await apiAt(server,'update/status'))){
        await previewService('stable');
      }
    },'launchService');
  }
  if(mode!=='ask'||online)return;
  if(p.port===number&&enabled){await probe();if(online||busy||modal.open)return;}
  dialog('Start Layaider server?',row(p.platform+' · ~/'+p.install,'127.0.0.1:'+p.port)+
      small('Start only your installed private Termux launcher. Phone repositories also work offline.'),
      btn('close','Stay offline')+txButton()+btn('startupApproved','Start server','primary'));
}
async function inspectService(){
  const info=await apiAt(server,'update/status'),p=native?SetupGuide.profile(number):null;
  const matches=p&&info.installFolder===p.install&&info.platform===p.platform&&info.port===p.port;
  dialog('Installation details',row(info.environment,info.version+' · '+(info.port||number))+
    row('Running installation',info.installPath||'Location unavailable on this service')+
    row('Git workspace',info.workspace||'Check server settings')+row('Last maintenance',info.message||info.phase||'No recent job')+
    (p?hint(matches?'Profile matches this installation.':'The saved startup profile is different or cannot be checked. Regenerate the launchers after changing it.',!matches):''),
    (native?btn('guide','Configure profile','','config')+(info.installFolder&&!matches?btn('matchService','Use running installation'):''):'')+
    btn('close','Close'));
}
async function previewService(source){
  required(active()&&!desktop,'Connect to the Python service first.');
  required(!inFlight.size&&!checkingRestart,'Wait for other operations to finish.');
  const ctx={...server};
  const path=source==='local'?value('servicePath').trim():'';
  required(source==='stable'||path,'Enter a path readable by this service.');
  stage('Validating update files');
  const result=await apiAt(ctx,'update/preview',{source,path});
  required(result.ok&&result.job&&result.files?.length&&same(ctx,server),'The installation changed. Check again.');
  servicePlan={ctx,result};
  dialog('Review server update',row(result.source,result.installPath||'Current installation · '+ctx.port)+
      hint('Back up, install and restart this service. Finish Aider and save open files first. Your APK is installed separately.')+
      '<details><summary>'+result.files.length+' file changes</summary><ul>'+result.files.map(f=>'<li>'+E(f)+'</li>').join('')+'</ul></details>',
    btn('close','Cancel')+btn('applyService','Install and restart','primary'));
}
async function watchService(job,portNo,oldBoot){
  checkingRestart=true;
  const note='serviceResult.'+portNo;
  const task=activity.start('Verifying server restart',{type:'Service update',location:'Port '+portNo,route:'updates',recover:true});
  let message='Restart unconfirmed. Open Installation details to check maintenance status.',success=false;
  try{
    for(let n=0;n<40;n++){
      await sleepService(n<8?1200:3000);
      if(portNo!==number||!enabled)break;
      try{
        const ping=await apiAt({port:portNo},'ping');
        const result=await apiAt({port:portNo},'update/status');
        if(result.job!==job||!['installed','rolled-back','failed'].includes(result.phase))continue;
        success=result.phase==='installed'&&String(ping.boot)!==oldBoot&&ping.version===result.version;
        if(result.phase==='installed'&&!success)continue;
        message=(success?'Verified v'+ping.version+' · ':'')+(result.message||result.phase);break;
      }catch(_){}
    }
    save(note,message);
    if(portNo===number){
      serverRelease=null;await probe();notify(message,'Layaider server');
      if(current==='updates'&&!modal.open)await reload();
    }
  }finally{checkingRestart=false;task.finish(success?'Completed':'Check server',message);}
}
async function applyService(){
  required(servicePlan&&same(servicePlan.ctx,server)&&active()&&!inFlight.size,'Review the update again.');
  const {ctx,result}=servicePlan;servicePlan=null;
  const reply=await apiAt(ctx,'update/apply',{job:result.job});
  required(reply.ok&&reply.job===result.job,'The server could not confirm this installation.');
  save('serviceResult.'+number,'Installer started. Waiting for a verified restart.');
  close();watchService(reply.job,number,ctx.boot).catch(showError);await reload(false);
}
function updates(){
  if(desktop)return head('Updates','Published releases only.')+'<div id="windowsUpdate"></div>'+
    (parent!==window?card('Chrome app',actions(btn('chromeUpdate','Check Chrome updates'))):'');
  if(!native)return head('Installation & updates')+serviceUpdateCard();
  return head('Updates','Published releases only. Android asks before installing.',txButton())+grid(
    card('Layaider for Android',row('Installed · '+app.version,app.repo,app.available?badge(app.available):'','phone')+
      hint(app.status||'Check GitHub for a newer release.')+
      check('automatic','Check automatically',app.automatic)+
      actions(btn('check','Check now','','','sync',app.busy),app.available?btn(app.downloaded?'install':'download',app.downloaded?'Install update':'Download APK','primary','','down',app.busy):'')),
    serviceUpdateCard());
}
async function refreshUpdates(op='updates',args={}){
  clearTimeout(updateTimer);
  const before=app.available;
  try{app=await rpc(op,args)}
  catch(err){
    updateJob?.finish('Unknown','Open Updates to check the result.');updateJob=null;throw err;
  }
  if(app.busy){
    if(!updateJob){
      updateStart=Date.now();
      updateJob=activity.start(app.total?'Downloading Android update':(op==='install'||app.installPhase==='waiting')?'Android installer':'Checking Android updates',
         {type:'Android updates',route:'updates',recover:!!app.total||app.installPhase==='waiting',location:'Phone'});
    }
    const n=Number(app.received)||0,total=Number(app.total)||0,ms=Date.now()-updateStart;
    const eta=n&&n<total&&ms>2500?' · about '+Math.ceil((total-n)*ms/n/1000)+'s left':'';
    updateJob.step(total?(n>=total?'Verifying installer':Math.floor(n*100/total)+'% downloaded'+eta):'Waiting for Android','Processing',n,total);
  }else if(updateJob){
    const outcome=({cancelled:'Cancelled',unknown:'Unknown',failed:'Failed',installed:'Completed'})[app.installPhase];
    updateJob.finish(outcome||(app.failed?'Failed':'Completed'),outcome?app.status:app.failed?'See Updates for details.':app.downloaded?'APK verified':'Check finished');
    updateJob=null;
  }
  refreshMarkers();
  if(before!==app.available&&app.available)notify('Release '+app.available+' is available.');
  if(current==='updates'&&!modal.open&&!document.querySelector('dialog[open]'))page.innerHTML='<section>'+updates()+'</section>';
  if(app.busy)updateTimer=setTimeout(()=>refreshUpdates().catch(showError),1300);
}
function noticeScope(n){
  if(n.scope!=null)return n.scope;
  // Earlier releases persisted just a display label, sometimes shared by
  // several working copies. Never guess between same-named repositories.
  const matches=catalogue().filter(r=>keys[r.kind]+' · '+leaf(r.path)===n.repo);
  return matches.length===1&&keyOf(matches[0])===ident()?ident():'unknown';
}
function inbox(){
  return head('Notifications','Activity on this device.',actions(btn('readAll','Mark all read'),btn('clearNotes','Clear')))+
    (notes.length?notes.map((n,i)=>'<div class="note" data-note="'+i+'"><div class="head"><div class="grow">'+
      (!n.read?'<i class="dot on"></i> ':'')+'<b>'+E(n.repo)+'</b>'+small(new Date(n.when).toLocaleString())+'</div>'+
      icon('dismissNote','Dismiss','x',i)+'</div><p>'+E(n.text)+'</p>'+guidance.markup(n.text,noticeScope(n),n.guides)+'</div>').join(''):hint('You’re all caught up.'));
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
const keyOfView=()=>JSON.stringify([current,ident()]);
function clearDraft(){const el=$('message')||$('svc-message');if(el)el.value='';drafts.delete(draftKey())}
async function reload(read=true){
  // Account and header refreshes must not destroy the active text area, cursor or undo history.
  if(editor&&$('editor')){chrome();return}
  const view=keyOfView(),expanded=rendered===view?[...page.querySelectorAll('details[open]>summary')].map(x=>x.textContent.split(' · ')[0]):[];
  const scroll=rendered===view?window.scrollY:0;
  chrome();
  let html;
  try{
    if(['home','repos','settings','services'].includes(current)&&read)await directory();
    if(read&&current==='repos')await readDirectory();
    if(['files','git','sync'].includes(current)&&!ready()){
      html=head(nav[current][0],locationText())+hint(selected?'This copy is unavailable or needs to be selected again. Open it from Repositories to continue.':'Choose a phone or server working copy first.')+
        actions(go('repos','Repositories','primary'),go('services','Connections'));
    }else{
      if(['home','git','files','sync'].includes(current)&&isPhone()&&ready()&&(read||!summary)){
        summary=await rpc('summary',phoneRef(selected.path,null));
        const queue=stopped();
        for(const path of queue){
          const f=summary.files.find(x=>x.path===path&&x.tracked);
          if(!f){queue.delete(path);continue;}
          const old=summary.changes.find(x=>x.path===path);
          if(!old&&summary.ignored.some(x=>x.path===path))continue;
          const row=old||{path,integrity:{prior:f.size}};
          Object.assign(row,{stop:true,kind:'Remove',size:0,integrity:{...row.integrity,issue:'removed',version:'remove-'+summary.head}});
          if(!old)summary.changes.push(row);
        }
        save('stop.'+decisionKey(),[...queue]);
        if(summary.upstream){summary.ref=summary.upstream;summary.last=summary.tip;summary.link.localBranch=summary.branch;}
        if(['home','git','sync'].includes(current))phoneProfiles=await rpc('accounts');
      }
      if(current==='home'&&ready()&&!isPhone()){
        const snap=bound;
        try{
          const [s,c]=await Promise.all([apiAt(snap,'sync/status'),apiAt(snap,'git/changes')]);
          if(same(snap,bound)&&s.repo&&c.repo)setContext(s,c);
        }catch{context=null;}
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
  }catch(e){foreground?.finish('Failed','Refresh the page to retry.');html=head(nav[current][0],locationText())+hint(e.message,true)+actions(btn('refresh','Try again'),go('repos','Repositories'),go('settings','Settings'));}
  if(view!==keyOfView())return;
  rendered=view;
  if(ready()&&isPhone()&&summary&&['home','files','git','sync'].includes(current)){
    const item=overview.get(ident())||{};
    overview.set(ident(),{...item,changes:summary.changes.length});
  }
  const manageBar=ready()&&['git','files','sync'].includes(current)?'<div class="copy-tools">'+small(locationText())+btn('lifeManage','Manage copy','link')+'</div>':'';
  page.innerHTML='<section>'+manageBar+((ready()&&current==='files')?toolStrip():'')+(ready()&&isPhone()&&summary?.recovery?hint(summary.recovery,true)+actions(btn('workbench','Review backups','','recovery'),btn('ackRecovery','Mark reviewed')):'')+html+'</section>';
  if(current==='repos'&&$('repoFilter')){$('repoFilter').value=filter;LC.layout(page.firstElementChild,'repos');}
  if(lastCopy!==ident()){lastCopy=ident();gitTab='Changes';}
  if(current==='git'){selectTab(gitTab);if(isPhone())updatePicks();}
  if(current==='settings'){
    colours.wire();
    if($('density'))$('density').value=load('density',load('compact',false)?'Compact':'Standard');
    if($('defaultLevel'))$('defaultLevel').value=load('level','Standard');
  }
  document.dispatchEvent(new Event('desk-render'));
  for(const node of page.querySelectorAll('details>summary'))if(expanded.includes(node.textContent.split(' · ')[0]))node.parentElement.open=true;
  if(page.querySelector('details.la-fold')&&['git','home','sync','repos','files'].includes(current)){
    const bar=document.createElement('div');bar.className='levels';bar.setAttribute('aria-label','Detail level');
    bar.innerHTML=levels.map(t=>btn('level',t,'',t)).join('');
    page.firstElementChild.prepend(bar);applyLevel();
  }
  if(scroll)window.scrollTo(0,scroll);
  if(['repos','home'].includes(current)&&read&&catalogue().some(r=>!overview.has(keyOf(r))))setTimeout(()=>{
    if(['repos','home'].includes(current)&&!scanTask&&!modal.open&&!$('findRepo')?.matches(':focus'))enqueueScan(false);
  },350);
  chrome();
}
// Preserve the original copy when a notification outlives a repository switch.
// Only direct taps in this workspace may follow a stored copy key. Links from
// service panels can only focus the currently selected server copy.
function lostCopy(){
  dialog('Check the working copy',small('The original repository is unavailable or the selection changed. Select the intended copy and check its current status.'),go('repos','Choose repository','primary'));
}
async function followGuide(id,scope,origin=null,external=false){
  const [label,route,selector,tab]=guidance.targets[id];
  if(route==='editor'&&editor){close();guidance.reveal(page,selector);return;}
  const owner=origin?.closest('dialog');
  if(route==='activity'){activity.open();return;}
  if(route==='current'||route==='editor'){
    if(owner&&guidance.reveal(owner,'[data-lc=refresh],[data-job=check],[data-job=connect],[data-act=refresh]'))return;
    if(owner&&owner!==modal)owner.close();
    if(modal.open)close();
    menu(false);guidance.reveal(document,'#tools [data-act=refresh]');return;
  }
  if(owner&&owner!==modal)owner.close();
  const scoped=['git','files','sync'].includes(route)||id==='account';
  if(scoped&&native&&(!dir.workspace||!ready()))await directory();
  const key=scoped&&scope?scope:ident();
  if(scoped&&scope&&key!==ident()){
    if(external||!catalogue().some(r=>keyOf(r)===key)||editor)return lostCopy();
    if(route==='accounts'){
      await accountsView(key);
      const account=[...modal.querySelectorAll('[data-act=assignCopy]')].find(el=>el.dataset.arg===key);
      if(account)guidance.highlight(account);else lostCopy();
      return;
    }
    await act('jump-'+route,key);
  }else await navigate(route);
  const root=route==='accounts'?modal:page;
  if(route==='accounts'?!modal.open:current!==route||modal.open||editor){
    if(modal.open&&route!=='accounts')guidance.reveal(modal,'[data-go=repos],[data-go=services],[data-act=retryTool]');
    return;
  }
  if(scoped&&route!=='accounts'&&(!ready()||key!==ident())){
    guidance.reveal(page,'[data-go=repos],[data-go=services]');return;
  }
  if(tab)selectTab(tab);
  if(id==='move'||id==='copy'){
    if(page.querySelector(selector))return workbench('files','','',id);
  }
  if(id==='rebase'&&guidance.reveal(root,'details [data-act=wire][data-arg=rebase],details [data-act=svc-preview][data-arg=safe]'))return;
  if(guidance.reveal(root,selector))return;
  // A newer state may have removed a control. Surface the prerequisite without
  // offering a force action or repeating a stale operation.
  const unavailable=document.createElement('div');
  unavailable.className='hint alert';unavailable.setAttribute('role','status');
  const paused=route==='sync'&&only(ident());
  unavailable.textContent=label+' isn’t available for this copy right now. '+
    (paused?'Sync is paused for this copy.':route==='git'?'Check the selected files and current Git state.':
      route==='sync'?'Check the destination, branch and current sync status.':'Check this page for the current requirements.');
  (root.querySelector('section')||root.firstElementChild||root).prepend(unavailable);
  if(!guidance.reveal(root,paused?'[data-act=only]':'[data-go=git][class=primary],[data-act=svc-setup],[data-act=refresh]'))guidance.highlight(unavailable);
}
guidance.bind((id,key,button)=>{
  $('toast').hidden=true;
  if(id==='activity')return activity.open();
  run(()=>followGuide(id,key,button));
});
async function returnGuide({id,repo}){
  const route=guidance.targets[id][1];
  if(['git','sync','files'].includes(route)||id==='account'){
    if(!selected||isPhone()||repo==='none'||guidance.stamp(selected.path)!==repo)return lostCopy();
  }
  await followGuide(id,ident(),null,true);
}

async function navigate(key){
  guidance.clear();
  if(!Object.prototype.hasOwnProperty.call(nav,key))return;
  if(key==='devices'){
    menu(false);close();
    const open=document.createElement('button');open.dataset.vault='Devices';open.hidden=true;
    document.body.append(open);open.click();open.remove();return;
  }
  if(key==='accounts'){menu(false);return accountsView();}
  if(navigation.isTool(key)){
    menu(false);close();
    if(!navigation.state(key,availability()).open)return accessInfo(key);
    return enterPanel(key);
  }
  if(!navigation.state(key,availability()).open&&!editor){
    menu(false);close();return accessInfo(key);
  }
  if(editorDirty()&&!window.confirm('Discard unsaved edits in this file?'))return;
  menu(false);close();editor=null;
  if(current!==key){
    if(!backNavigation&&booted){navigationTrail.push({key:current,copy:ident(),tab:gitTab,folder,query,y:scrollY});navigationTrail=navigationTrail.slice(-30);}
    folder='';query='';gitTab='Changes';
  }else if(key==='git')gitTab='Changes';
  current=key;
  if(rendered!==keyOfView()){
    chrome();
    page.innerHTML='<section>'+head(nav[key][0],selected?locationText():'Layaider')+'<div class="la-loading" role="status">Loading '+E(nav[key][0])+'…<i></i><i></i><i></i></div></section>';
    window.scrollTo(0,0);
  }
  await reload();window.scrollTo(0,0);
}
let themeContext;
async function act(name,arg){
  if(native&&name.startsWith('tx-'))return txAction(name,arg);
  if(name==='openBundle')return openBundle();
  if(name==='bundleRestore')return bundleRestore();
  if(name.startsWith('life')){menu(false);return lifeAction(name,arg);}
  if(name==='svc-account')return accountsView();
  if(name==='svc-clone'&&!arg)arg=load('defaultServer.'+number,'');
  if(name.startsWith('svc-')){
    if(['svc-clone','svc-new','svc-existing','svc-createRemote','svc-account'].includes(name)){
      if(!active())throw Error('Connect the service before continuing.');
      svc=service({...server});
    }
    const result=await svc.action(name,arg);
    if(name==='svc-fetch'&&ready()&&!isPhone()){
      const currentState=overview.get(ident())||{};
      overview.set(ident(),{...currentState,moved:false});
      await reload();
    }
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
    case 'launchService':return connectStartup(SetupGuide.profile(number));
    case 'startupApproved':close();return connectStartup(SetupGuide.profile(number),'approved');
    case 'serviceDetails':return inspectService();
    case 'matchService':{
      const actual=await apiAt(server,'update/status');
      SetupGuide.match(actual);save('startup',{mode:'never'});close();await reload(false);
      return notify('Saved the running profile. Regenerate both launchers in Install launchers before starting automatically.');
    }
    case 'maintainService':
      if(!confirm('Open the installed ~/.local/bin/layaider-maintain launcher? Finish Aider and stop the server before approving maintenance in Termux.'))return;
      await rpc('maintainTermux',{expected:txMark(SetupGuide.profile(number))});return toast('Check Termux for the maintenance menu.');
    case 'localService':return dialog('Update from ZIP or folder',field('servicePath','Path on the service host')+small('Use only trusted Layaider sources. Local code runs with the privileges of this service.'),btn('close','Cancel')+btn('previewService','Review files','primary','local'));
    case 'previewService':return previewService(arg);
    case 'applyService':return applyService();
    case 'gitTab':return selectTab(arg);
    case 'branchMenu':
      if(current!=='git'){await navigate('git');if(current!=='git')return;}
      return selectTab('Branches');
    case 'chromeUpdate':parent.postMessage({type:'layaider-show-chrome-updates'},'https://layaiderdev.github.io');return;
    case 'sharedRepo':{
      const snap={...server};
      await probe();
      required(active()&&same(snap,server)&&snap.global===server.global&&arg===server.active,'Server selection changed. Review again.');
      if(!confirm('Set the shared repository to '+arg+' for all clients?'))return;
      await apiAt(server,'repo',{path:arg});await probe();
      required(server.global===arg,'Shared service selection changed. Review again.');
      close();await reload();return toast('Shared repository changed. Reopen the tool when ready.');
    }
    case 'navUp':case 'navDown':{
      const list=navigation.main,i=list.indexOf(arg),j=i+(name==='navUp'?-1:1);
      if(i<0||j<0||j>=list.length)return;
      [list[i],list[j]]=[list[j],list[i]];
      save('order',list);$('navOrder').innerHTML=orderRows();chrome();return;
    }
    case 'resetView':
      for(const k of navigation.main){save('level.'+k,null);save('folds.'+k,{});}
      return toast('All pages follow the default controls.');
    case 'level':{
      if(!['Standard','Review','All actions'].includes(arg))return;
      save('level.'+current,arg);save('folds.'+current,{});return applyLevel(true);
    }
    case 'favorite':{
      const list=load('favorites',['repos','git','sync']);save('favorites',list.includes(arg)?list.filter(k=>k!==arg):[arg,...list]);return commandMenu();
    }
    case 'revealSync':case 'revealGit':{
      const pageKey=name==='revealSync'?'sync':'git';
      await navigate(pageKey);
      if(current!==pageKey)return;
      for(const d of page.querySelectorAll('details.la-fold'))d.open=true;
      return;
    }
    case 'openGit':await navigate('git');if(current==='git')selectTab(arg);return;
    case 'command':menu(false);return commandMenu();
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
    case 'port':scopedPath=undefined;return dialog('Local server',field('port','Port on this phone',number,'number')+small('Use the port printed by Layaider at startup.'),btn('setPort','Connect','primary'));
    case 'setPort':{
      const portNo=Number(value('port'));required(Number.isInteger(portNo)&&portNo>0&&portNo<=65535,'Enter a port from 1 to 65535.');
      if(number!==portNo)save('startup',{mode:'never'});serverRelease=null;number=save('port',portNo);cached=load('servers.'+number,[]);bound=null;close();return act('connect');
    }
    case 'off':save('startup',{mode:'never'});enabled=save('enabled',false);await probe();return reload();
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
    case 'profiles':return accountsView();
    case 'phoneAccounts':return accountsView(arg?keyOf({kind:'phone',site:dir.workspace,path:arg}):ident());
    case 'copyProfile':{
      await directory();directoryState=await readDirectory();directoryState.single=arg;
      return assignDialog(-1,arg);
    }
    case 'advancedAccounts':close();return enterPanel('accounts');
    case 'reviewAssignments':return reviewAssignments();
    case 'serverCompare':return workbench('compare',arg);
    case 'fileHistory':return workbench('history',changeRows()[+arg].path);
    case 'fileCompare':return workbench('compare',changeRows()[+arg].path);
    case 'mergeStart':return mergeStart(+arg);
    case 'reviewMerge':return reviewMerge(+arg);
    case 'finishMerge':return finishMerge();
    case 'foldProfile':{
      const key='foldProfile.'+connectionKey(directoryState.accounts[+arg]);save(key,!load(key,false));return accountsView();
    }
    case 'assignBulk':return refreshAssignment(arg);
    case 'assign':return assignDialog(+arg);
    case 'assignCopy':directoryState.single=arg;return assignDialog(-1,arg);
    case 'assignSingle':return assignDialog(+arg,directoryState.single);
    case 'saveAssignments':return applyAssignments();
    case 'clearPhone':{
      const d=directoryState,r=d.copies.find(x=>x.key===d.single);
      await rpc('useAccount',{workspace:r.site,project:r.path,previous:r.account,account:''});
      overview.delete(r.key);await reload();return accountsView(r.key);
    }
    case 'serverDefault':save('defaultServer.'+number,Number(arg));return accountsView();
    case 'defaultLogin':save('defaultPhone',directoryState.accounts[+arg].id);return accountsView();
    case 'verifyLogin':{
      const c=directoryState.accounts[+arg];
      if(c.kind==='phone')await rpc('verifyAccount',{account:c.id});
      else await apiAt(directoryState.ctx,'sync/verify-profile',{connectionId:c.id});
      await reload();return accountsView();
    }
    case 'authorEdit':return dialog('Commit identity',profile(),btn('authorReset','Follow account')+btn('authorSave','Save override','primary'));
    case 'authorFill':{
      const p=identityOf(phoneProfiles.find(c=>c.id===summary.account));
      $('author').value=p.author;$('email').value=p.email;return;
    }
    case 'authorReset':save('profile.'+ident(),null);close();return reload();
    case 'authorSave':save('profile.'+ident(),readProfile());close();return reload();
    case 'wire':return gitDialog(arg);
    case 'wireReview':return gitReview();
    case 'wireApply':return gitApply();
    case 'reminders':return LayaFlags.manage(arg,catalogue().find(r=>keyOf(r)===arg)?.path||title(),['Git','Sync'],refreshMarkers);
    case 'updateReminders':return LayaFlags.manage(updateKey(),'App and service',['Updates'],refreshMarkers,updateTag());
    case 'serviceRelease':await serverVersion(true);return reload(false);
    case 'only':{
      if(modal.open)close();
      const r=catalogue().find(r=>keyOf(r)===arg);required(r,'Choose the repository again.');
      const enabled=!only(arg);
      if(r.kind==='phone')save('only.'+arg,enabled);
      else {required(active(),'Connect this server first.');await apiAt(server,'attention',{mode:'localOnly',path:r.path,enabled})}
      save('only.'+arg,enabled);
      overview.set(arg,{...overview.get(arg),sync:'',localOnly:enabled,moved:false});
      await reload(false);enqueueScan(false,arg);
      return toast(enabled?'Remote checks paused. Local Git stays available.':'Sync enabled. Check all to refresh.');
    }
    case 'pickProject':return pickProject();
    case 'workbench':return workbench(arg);
    case 'compareFile':return workbench('compare',arg);
    case 'compareCommit':return workbench('compare','',arg);
    case 'projectActions':{
      if(editorDirty())return toast('Save or close the current draft first.');
      if(editor)await navigate('repos');
      const currentCopy=ready()?card('Current working copy',row(title(),locationText())+
        actions(go('sync','Connect to GitHub'),isPhone()?btn('hub','Create on GitHub','','create'):btn('svc-createRemote','Create on GitHub'),
          btn('workbench','Restore backup','','recovery'),isPhone()?btn('import','Import ZIP or folder','','existing'):'')):'';
      return dialog('Add repository',small('Choose a location. Cloning creates another independent working copy.')+
        (native&&dir.label?card('This phone',actions(btn('new','Create repository'),btn('hub','Clone from GitHub','primary','get'),
          btn('import','Import ZIP or folder','','new'),btn('openBundle','Import Git bundle'),go('settings','Use existing folder'))):native?setupPhone():'')+
        (active()?card(keys.server,actions(btn('svc-new','Create or initialise'),btn('svc-existing','Open existing'),
          btn('svc-clone','Clone from GitHub','primary'),btn('svc-createRemote','Create on GitHub'))):hint('Start the service to access its folders.'))+currentCopy);
    }
    case 'duplicate':return dialog('Duplicate working files',row(arg,dir.label)+hint('Creates a new phone folder without private files, ignored untracked files, accounts or Git history.')+field('duplicateName','New folder',arg+'-copy'),btn('makeDuplicate','Create copy','primary',arg));
    case 'makeDuplicate':{
      const name=value('duplicateName').trim();
      await rpc('duplicate',{...phoneRef(arg,null),name});
      close();return choosePhone(name,'repos');
    }
    case 'checkProjects':return enqueueScan(true);
    case 'scanScope':return enqueueScan(true,arg);
    case 'checkCopy':return enqueueScan(true,arg||ident());
    case 'activityPrefs':return activity.open(true);
    case 'checkLocal':return enqueueScan(false);
    case 'jump-files':case 'jump-git':case 'jump-sync':case 'choose':case 'pin':{
      const dest=name.startsWith('jump-')?name.slice(5):name==='choose'&&!load('followWork',false)?current:'';

      const r=catalogue().find(r=>keyOf(r)===arg);
      required(r,'Repository list changed. Refresh the list.');
      if(name==='pin'){
        const pins=load('pins',[]);save('pins',pins.includes(arg)?pins.filter(k=>k!==arg):[arg,...pins]);
        return reload(false);
      }
      if(r.kind==='phone')return choosePhone(r.path,dest);
      if(!active())return navigate('services');
      if(!server.copyVersion&&server.active!==r.path&&server.active){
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
    case 'ackRecovery':await rpc('ackRecovery',{...phoneRef(),notice:summary.recovery});return reload();
    case 'toggleFile':{
      const box=page.querySelector('.pick[value="'+Number(arg)+'"]');box.checked=!box.checked;return updatePicks();
    }
    case 'decision':return decidePhone(arg);
    case 'syncCommit':case 'syncPush':
      await navigate('git');return act(name==='syncPush'?'commitThenPush':'commitThenPull');
    case 'commitThenPush':case 'commitThenPull':case 'commit':{
      const paths=picks(page,changeRows());required(paths.length,'Select files to commit.');
      const stoppedFiles=paths.filter(x=>stopped().has(x));
      return dialog('Commit on '+summary.branch,fold(paths.length+' selected files',paths.map(f=>row(f)).join(''))+(stoppedFiles.length?hint('Remove from tracking, keep on disk · '+stoppedFiles.join(', '),true):'')+small(locationText())+field('message','Commit message')+profile()+'<details><summary>'+paths.length+' files selected</summary>'+paths.map(p=>row(p)).join('')+'</details>',
        (name==='commitThenPull'?btn('commitPull','Commit & review rebase','primary'):only(ident())?'':btn('commitPush','Commit & review push',name==='commitThenPush'?'primary':''))+btn('makeCommit',changeRows().some(r=>r.ignored&&paths.includes(r.path))?'Review ignore override':'Commit '+paths.length+' files','primary'));
    }
    case 'ignoreNext':return pendingOverride?.();
    case 'commitPull':case 'commitPush':case 'makeCommit':{
      const fields={...phoneRef(),...readProfile(),message:value('message').trim(),paths:picks(page,changeRows())};
      required(fields.message,'Enter a commit message.');
      const marked=new Set(fields.paths);
      fields.untrack=fields.paths.filter(x=>stopped().has(x));
      fields.integrityConfirm=await phoneReview(changeRows().filter(r=>marked.has(r.path)),null,'Commit').open();
      if(fields.integrityConfirm===false)return;
      return confirmIgnored(changeRows(),fields,'Commit on '+summary.branch,async reviewed=>{
        const sha=await rpc('commit',reviewed);clearDraft();
        save('stop.'+decisionKey(),[...stopped()].filter(x=>!marked.has(x)));
        const local=only(ident())||!summary.remote;
        overview.set(ident(),{changes:0,sync:local?'':'Review phone changes for GitHub'});
        close();await navigate(name!=='makeCommit'?'sync':local?'git':'sync');
        if(name==='commitPull'){notify('Committed '+short(sha)+' locally.');return gitDialog('rebase');}
        if(name==='commitPush'){notify('Committed '+short(sha)+' locally.');return gitDialog('push');}
        return notify('Committed '+short(sha)+' on this phone.'+(local?'':' Review Sync before publishing.'));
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
      return SetupGuide.open({native,app,number,tab:arg,rpc,serverSetup:native?()=>run(()=>txPanel(),'tx-panel'):null,
        check:async()=>{if(enabled)await probe(true);required(active(),'Connect the Layaider service first, then check again.');return apiAt({...server},'maintenance');},
        connect:async port=>{if(native){number=save('port',port);enabled=save('enabled',true);}await probe();await reload();return active();},
        post:body=>apiAt({...server},'maintenance',body)});
    case 'clonePhone':return hub('get',arg);
    case 'editAccount':{
      const c=arg&&(await rpc('accounts')).find(x=>x.id===arg);
      return dialog(c?'Replace token for @'+c.login:'Add phone connection',newToken(),btn('saveAccount','Verify and save','primary',arg));
    }
    case 'saveAccount':
      await storeAccount(arg);return accountsView(directoryState?.focus);
    case 'forgetAccount':
      if(!window.confirm('Remove this connection from every phone repository that uses it?'))return;
      await rpc('forgetAccount',{account:arg});githubCheck=0;await reload();return accountsView(directoryState?.focus);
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
  if(busy&&el.dataset.go&&!modal.open&&!editor){pendingNavigation=el.dataset.go;toast('Opening '+(nav[pendingNavigation]?.[0]||'page')+' after the current action.');return;}
  const action=el.dataset.act||'';
  if(inFlight.size&&(/^(saveAssignments|useAccount|forgetAccount|editAccount|clearPhone|setPort|off|legacy|advancedAccounts)$/.test(action)||
    inFlight.has(ident())&&!el.dataset.go&&!/^(close|menu|dismiss|refresh|choose|pickProject|jump-|profiles|checkCopy|assign|assignCopy|assignSingle|copyProfile|diff|fileHistory|fileCompare|phoneReview|folder|openFile|all|none|toggleFile|colours|reminders|projectActions|scanScope|checkProjects|checkLocal|activityPrefs)$/.test(action)&&!action.startsWith('jump-'))){
   return toast('This copy is syncing. Open Activity for details.');
  }
  run(()=>el.dataset.go?navigate(el.dataset.go):act(el.dataset.act,el.dataset.arg||''),action,el.dataset.go||'');
});
document.addEventListener('change',e=>{
 if(!native||!['openService','txMode'].includes(e.target.id))return;
 const p=SetupGuide.profile(number),mode=e.target.value,prior=startupChoice(p);
 if(txAutomatic(mode)&&(load('verifiedLauncher','')!==startupId(p)||p.port!==number)){
   e.target.value=prior;return toast('Start and verify this profile manually first.');
 }
 if(txAutomatic(mode)&&!confirm('Allow Layaider to run your installed Termux launcher on app open when this service is stopped? Automatic update preparation may download files. Installation still requires approval.')){
   e.target.value=prior;return;
 }
 save('startup',{mode,id:startupId(p)});if($('openService'))$('openService').value=mode;toast('Startup preference saved.');
});
function updatePicks(){
  const commit=page.querySelector('[data-act=commit]');if(!commit||!isPhone())return;
  const n=page.querySelectorAll('.pick:checked').length;
  const node=page.querySelector('.pick')?.closest('details:not(.ignore-list)')?.querySelector('summary');
  if(node)node.textContent='Review files · '+n+' selected · '+summary.ignored.length+' ignored';
  commit.disabled=!n;commit.textContent='Review commit · '+n;
  const push=page.querySelector('[data-act=commitThenPush]');if(push)push.disabled=!n;
  rememberSelection();
}
document.addEventListener('input',e=>{
  if(['message','svc-message'].includes(e.target.id))saveDraft();
  if(e.target.matches('#page .pick')&&current==='git')updatePicks();
  if(e.target.id==='filterFiles')page.querySelectorAll('[data-folder-row]').forEach(item=>item.hidden=!item.querySelector('b').textContent.toLowerCase().includes(e.target.value.trim().toLowerCase()));
  if(e.target.id==='historyFilter')page.querySelectorAll('[data-commit]').forEach(item=>item.hidden=!item.textContent.toLowerCase().includes(e.target.value.trim().toLowerCase()));
  if(e.target.id==='findRepo'){query=e.target.value;$('repoList').innerHTML=repoRows()||small('No matching repositories.');}
  if(e.target.id==='scale'){save('scale',Number(e.target.value));$('scaleValue').textContent=e.target.value+'%';display();}
});
document.addEventListener('change',e=>{
  if(e.target.hasAttribute('data-work-file'))svc?.selectReview();
  if(e.target.id==='followWork')save('followWork',e.target.checked);
  if(e.target.id==='repoFilter'){filter=e.target.value;$('repoList').innerHTML=repoRows()||small('No matching repositories.');}
  if(e.target.id==='workspaceDev'){save('workspaceDev',e.target.checked);run(()=>reload(false));}
  if(['homeQueue','homeRecent'].includes(e.target.id))save(e.target.id,e.target.checked);
  if(e.target.id==='density'){save('density',e.target.value);display();}
  if(e.target.id==='defaultLevel')save('level',e.target.value);
  if(e.target.id==='rememberFolds')save('rememberFolds',e.target.checked);
  if(e.target.id==='automaticBranch'){save('check.'+ident(),e.target.checked);save('lastAuto.'+ident(),Date.now());}
  if(e.target.id==='automatic')run(()=>refreshUpdates('automatic',{enabled:e.target.checked}));
});
modal.addEventListener('cancel',e=>{e.preventDefault();if(!busy)close();});
window.deskBack=()=>{
  const jobs=document.querySelector('.la-activity[open]');if(jobs){jobs.close();return true;}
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
  if(current==='git'&&gitTab!=='Changes'){selectTab('Changes');return true;}
  while(navigationTrail.length){
    const prev=navigationTrail.pop();
    if(prev.copy!==ident()||prev.key===current||!navigation.state(prev.key,availability()).open)continue;
    run(async()=>{
      backNavigation=true;
      try{await navigate(prev.key);folder=prev.folder;query=prev.query;gitTab=prev.tab;await reload(false);window.scrollTo(0,prev.y);}
      finally{backNavigation=false}
    });
    return true;
  }
  if(current==='home')return false;
  run(()=>navigate('home'));return true;
};
document.addEventListener('keydown',e=>{
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!busy&&!document.querySelector('dialog[open]')){e.preventDefault();return commandMenu();}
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
  if(!native||enabled&&selected?.kind==='server'){
    await probe();
    if(active()&&server.active&&(!selected||selected.kind==='server'&&selected.path===server.active)){
      bound={...server};svc=service(bound);remember({kind:'server',path:server.active,site:String(number)});
    }
  }
  const initial=native?firstRoute:desktop&&new URLSearchParams(location.search).has('windowsUpdates')?'updates':window.pairedRoute||location.hash.slice(1);
  if(initial==='status')current='home';
  if(initial&&Object.prototype.hasOwnProperty.call(nav,initial)&&!navigation.isTool(initial))current=initial;
  if(!native&&location.hash)window.history.replaceState(null,'',location.pathname);
  if(!native&&Object.hasOwn(nav,initial)&&navigation.isTool(initial))firstRoute=initial;
  if(current==='devices')current='home';
  await reload();booted=true;
  if(initial==='devices')await navigate('devices');
  if(guidance.parse(initial))await returnGuide(guidance.parse(initial));
  if(native){if(load('txPending',null))txResume();else setTimeout(()=>startupCheck().catch(showError),450);}
  if(activity.interrupted)enqueueScan(false);
  if(active()&&!(native&&['check','maintain'].includes(startupChoice(SetupGuide.profile(number)))))serverVersion();
  setInterval(()=>{if(active()&&!document.hidden)serverVersion()},86400000);
  setInterval(()=>{if(!document.hidden&&!busy){
    if(native)refreshUpdates().catch(()=>{});
    if(active()&&!serverRelease)serverVersion();
  }},90000);
  setInterval(()=>{
    if(document.hidden)return;
    refreshMarkers();
    if(busy||scanTask||!navigator.onLine||modal.open||inFlight.size)return;
    for(const r of catalogue()){
      const k=keyOf(r);
      if(!load('check.'+k,false)||only(k)||r.kind==='server'&&!active())continue;
      if(Date.now()-load('lastAuto.'+k,0)<3600000)continue;
      save('lastAuto.'+k,Date.now());enqueueScan(true,k);break;
    }
  },60000);
  if(firstRoute&&!guidance.parse(firstRoute)&&firstRoute!==current)setTimeout(()=>run(()=>navigate(firstRoute)),0);
  if(native&&enabled)setTimeout(background,0);
}
window.deskReturn=key=>{
  const guide=guidance.parse(key);
  if(!guide&&(!Object.prototype.hasOwnProperty.call(nav,key)||navigation.isTool(key)))return;
  if(!booted){firstRoute=key;return;}
  // Explicit route names only. A server page cannot issue operations through this path.
  if(busy){pendingNavigation=key;return;}
  run(async()=>{if(enabled)await probe();if(guide)return returnGuide(guide);await navigate(key);});
};
window.addEventListener('desk-resume',txResume);
document.addEventListener('visibilitychange',()=>{
  txResume();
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
      clearTimeout(r.timer);requests.delete(msg.id);
      if(msg.error)r.reject(Error(msg.error));else r.resolve(msg.result);
    };
    port.start();
    run(start);
  });
}else run(start);
})();
