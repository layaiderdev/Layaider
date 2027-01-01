(function(){
'use strict';
const paths={
 layers:'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
 desktop:'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2M12 17v4m-5 0h10',
 tablet:'M6 2h12q2 0 2 2v16q0 2-2 2H6q-2 0-2-2V4q0-2 2-2M12 19h.01',
 phone:'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2M11 18.8h2',
 palette:'M13 2a10 10 0 1 0-1 20c1.7 0 2.3-1.5 1.5-3-1.2-2 0-3.7 2.1-3.7H18a4 4 0 0 0 4-4.2A9.5 9.5 0 0 0 13 2z M6.2 11h.5 M9 6.5h.5 M14 6h.5 M18 9.8h.5',
 doc:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 12h8 M8 16h5',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 repo:'M4 19V5q0-2 2-2h14v14H6a2 2 0 0 0 0 4h14M19 17v4M9 3v8l2.5-2 2.5 2V3',
 git:'M6 3v12m3 3a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0zM18 9q0 9-9 9',
 sync:'M3 10a9 9 0 0 1 15-5l3 3M21 3v5h-5M21 14a9 9 0 0 1-15 5l-3-3M3 21v-5h5',
 folder:'M2 7V5a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
 terminal:'M3 5l7 7-7 7M13 19h8',
 server:'M3 3h18v7H3zM3 14h18v7H3z M7 6.5h.1 M7 17.5h.1',
 more:'M5 12h.01M12 12h.01M19 12h.01',
 settings:'M4 5h11m4 0h1M4 12h1m4 0h11M4 19h9m4 0h3 M15 3h4v4h-4zM5 10h4v4H5zM13 17h4v4h-4z',
 user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
 search:'M18 10.5a7.5 7.5 0 1 0-15 0 7.5 7.5 0 1 0 15 0z M16 16l5 5',
 bell:'M4 17c-1 0-1-1 0-2 1.3-1.5 1.7-3 1.7-6a6.3 6.3 0 1 1 12.6 0c0 3 .4 4.5 1.7 6 1 1 1 2 0 2zM10 20q2 3 4 0',
 chev:'M6 9l6 6 6-6',right:'M9 6l6 6-6 6',x:'M6 6l12 12M6 18L18 6',check:'M4 12l5 5L20 6',
 checked:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M7.5 12l3 3 6-6',
 plus:'M5 12h14M12 5v14',
 upload:'M6 18a5 5 0 0 1-1-9.8 7.4 7.4 0 0 1 14 1.5A4.25 4.25 0 0 1 18 18M12 21V10m-3.5 3.5L12 10l3.5 3.5',
 down:'M6 18h-1a5 5 0 0 1 0-9.8 7.4 7.4 0 0 1 14 1.5A4.25 4.25 0 0 1 18 18M12 10v11m-3.5-3.5L12 21l3.5-3.5',
 archive:'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
 history:'M3 11a9 9 0 1 1 2.6 7.5M3 4v7h6M12 7v5l3 2',
 warn:'M10 4Q12 1 14 4L22 18Q23 21 20 21H4Q1 21 2 18zM12 9v5m0 3h.01',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v5m0-9h.01',
 code:'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
 activity:'M2 13h5l3-10 4 18 3-8h5',
 cpu:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 19v3m6-3v3',
 data:'M20 6a8 3 0 1 1-16 0 8 3 0 1 1 16 0zM4 6v12a8 3 0 1 0 16 0V6M4 12a8 3 0 1 0 16 0',
 commit:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0zM2 12h5m10 0h5',
 link:'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
 spark:'M10 4q1 9 9 9-8 1-9 9-1-8-9-9 8 0 9-9zM19 2v6m-3-3h6',
 pick:'M15 9 4 20l-2 1 1-4L14 6M11 4l8 8m-6-6 4-4a3 3 0 0 1 4 4l-4 4z',
 reset:'M3 4v6h6M3 10a9 9 0 1 1 2 8',
 menu:'M3 6h18M3 12h18M3 18h18',
 close:'M6 6l12 12M6 18L18 6'
}
const I=(name,size=20)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(name==='more'?4:1.8)+'" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
// Original illustrations. All painted surfaces inherit from the editable palette.
function harbour(){
let seed=837,rand=()=>((seed=16807*seed%2147483647)-1)/2147483646
let waves=Array.from({length:75},()=>`M${~~(rand()*565)+150} ${152+~~(rand()*72)}h${2+~~(rand()*28)}`).join(' ')
let trees='',pine=(x,y,h,f)=>{trees+=`<path transform="translate(${x} ${y}) scale(${h/40})" fill="var(--${f})" d="M0-40l5 14-2-1 4 10-3-1 6 13-9-2V0h-2v-7l-9 2 6-13-3 1 4-10-2 1Z"/>`}
for(let x=0;x<102;x+=4)pine(x+610,158-x*.32,13+rand()*(15+x*.32),'ridge')
for(let x=0;x<78;x+=5)pine(x+636,168-x*.4,20+rand()*(19+x*.63),'ink')
return `<svg class="scenery" viewBox="0 0 700 220" preserveAspectRatio="none" aria-hidden="true">
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="var(--sky)"/><stop offset=".7" stop-color="var(--haze)"/></linearGradient>
<linearGradient id="sea" x2=".15" y2="1"><stop stop-color="var(--foam)"/><stop offset="1" stop-color="var(--water)"/></linearGradient>
<linearGradient id="fade"><stop stop-color="var(--banner)"/><stop offset="1" stop-color="var(--banner)" stop-opacity="0"/></linearGradient></defs>
<rect width="700" height="220" fill="url(#sky)"/>
<circle cx="419" cy="91" r="45" fill="var(--sun)"/>
<g fill="var(--cloud)" opacity=".81"><path d="M101 76h253q-8-5-27-5-7-11-24-9-22-26-51-5-22-2-32 14zM440 81h108l-15-5-9-1q-13-12-29-2l-6-1-7 4zM541 42h162V12q-30 0-52 17-20-6-29 6zM304 108l106-3-7-3-42-1q-9-7-20-2z"/></g>
<path fill="var(--far)" d="M0 160V72l121 12 43-8 51 19 7-1 50 19 39-4 12 4 40 8 20-3 15 4 40 4 44-16 11 2 26-8 21 5 75-41 16 2 54-19 15 8v108z"/>
<path fill="var(--mid)" d="M0 160V92l78-12 51 24 64-1 37 13 39 3 58 16 41-1 69 14 46-13 23 1 39-12 20-1 78-25 57-23v101z"/>
<path fill="var(--ridge)" d="M0 158v-42l96-7 57 12 42-1 23 12 39-1 12 6 27 2 34 8 40 4z"/>
<path fill="url(#sea)" d="M0 149h700v71H0z"/>
<g stroke="var(--cloud)" fill="none" stroke-linecap="round"><path opacity=".55" d="${waves}"/><path stroke-width="2" d="M375 151h75m-82 4h36m8 2h23m-40 4h17m5 4h24m-53 6h39m-12 3h32m-71 7h27m8 6h12m-40 9h39m-10 7h25"/></g>
<g transform="translate(531 35)">
<path d="M-10 93-6 25H7l8 70" fill="var(--cloud)"/><path d="M1 25H7l8 70H2z" fill="var(--far)"/>
<path fill="var(--roof)" d="M-8 52l1-12H9l1 12zM-11 15 0 6l11 9z"/>
<path fill="var(--ink)" d="M-12 24h24v4h-24zM-1 8V0h2v8zM-8 15H8v10H-8zM-3 33h3v4h-3zm-1 26h3v6h-3zm-1 13h3v6h-3z"/>
<path fill="var(--sun)" d="M-5 17h4v6h-4zM1 17h4v6H1z"/>
<path d="M-12 25v-6h24v6" fill="none" stroke="var(--ink)" stroke-width="1.3"/>
<path fill="var(--cloud)" d="M12 91V74h31v17z"/><path fill="var(--roof)" d="M9 75l9-10h18l10 10z"/>
<path fill="var(--ink)" d="M17 78h4v7h-4zm10 0h4v7h-4zm9 0h4v7h-4z"/></g>
<path fill="var(--ridge)" d="M441 159l29-13 20-14 19-5 10-7 13 2 19-4 23 3 29 9 66-23 31-2v54z"/>
<path fill="var(--grass)" d="M470 146l23-16 13-2 12-9 17 1 19-5 38 7 17 8-60-1-32 8-8-2z"/>
<path d="M423 162l26-6 13-8 17 1 14-8 18 2 23-11 19-1 19-2 37 12 45-23 46 31v19z" fill="var(--deep)"/>
<path d="M463 148h17l-25 10zm29-7 19 1-33 12zm58-11 29 2-18 7-41 5z" fill="var(--mid)"/>
<path d="M426 164h99m-84 4h46m77 14h30m-9 8h-32" stroke="var(--foam)" stroke-width="2"/>
${trees}
<path d="M502 220l10-8 36-8 23-18 43-11 28-19 28-8 30-30v102z" fill="var(--ink)"/>
<path d="M515 211l60-28 36-9 26-20 40-8-33 15-31 28-24 1-10 6z" fill="var(--ridge)"/>
<path fill="var(--cloud)" d="M339 148v29h-17zM342 155v22h11z"/><path d="M320 179h36l-5 4h-25z" fill="var(--ink)"/>
<path stroke="var(--deep)" fill="none" stroke-linecap="round" stroke-width="1.7" d="M348 37q7-2 11 4 2-7 9-8M385 58q5 0 8 3 1-5 6-6M465 48q6 0 8 4 1-5 6-5"/>
<rect width="309" height="220" fill="url(#fade)"/></svg>`}

if (document.documentElement.hasAttribute('data-desk')) {
  window.HarbourArt = {icon:I,landscape:harbour};
  return;
}
const id=name=>document.getElementById(name);
const slot=id('repoSlot'),switcher=document.querySelector('.repobar-wrap'),drawerNode=id('drawer');
const home = () => document.body.dataset.view==='status';
let pending=null, generation=0, lastReading='', nextRead=0, running=false;
let syncInfo=null, lastPaths=[], fileKey='', refreshTimer;
const text=(node,value)=>{if(node.textContent!==value)node.textContent=value};
const label=(node,symbol,caption)=>{
 const key=symbol+' '+caption;
 if(node.dataset.label!==key){node.dataset.label=key;node.innerHTML=I(symbol,18)+'<span></span>';node.lastElementChild.textContent=caption}
};
const branchName=g=>g.branch||'No branch';
const syncLabel=s=>{
 if(!s || !s.repo)return 'Repository not selected';
 if(s.conflict)return 'Resolve conflicts';
 if(!s.remote)return s.hasCommits?'No remote':'No commits or remote';
 if(!s.hasCommits)return s.tracking?'Ready for first pull':'No commits yet';
 if(s.unrelated)return 'Unrelated histories';
 if(!s.tracking)return 'No tracking branch';
 if(s.behind&&s.ahead)return s.ahead+' ahead · '+s.behind+' behind';
 if(s.behind)return s.behind+' behind';
 if(s.ahead)return s.ahead+' commit'+(s.ahead===1?'':'s')+' ahead';
 return 'Up to date at last fetch';
};
function paintSummary(s){
 syncInfo=s;const a=id('homeAction'),b=id('homeAlt'), repo=!!s?.repo;
 a.disabled=b.disabled=false;
 text(id('homeLabel'),repo?'Active repository':'Workspace');
 text(id('homeBranch'),repo?branchName(s):'Get started');
 text(id('homeBranchState'),repo?syncLabel(s):'Choose a local folder or clone');
 const set=(node,action,symbol,str)=>{node.dataset.action=action;label(node,symbol,str)};
 if(!repo){set(a,'clone','down','Clone from GitHub');set(b,'repos','repo','Local repo')}
 else {
  if(s.conflict||s.unrelated||(s.ahead&&s.behind))set(a,'sync','sync','Review sync');
  else if(!s.remote)set(a,'setup','link','GitHub setup');
  else if(!s.hasCommits&&s.tracking)set(a,'populate','down','Preview first pull');
  else if(!s.hasCommits)set(a,'changes','commit','First commit');
  else if(s.behind)set(a,'pull','down','Preview pull');
  else if((s.ahead||!s.tracking)&&needsPublishAccount(s))set(a,'account','link','Choose account');
  else if(s.ahead||!s.tracking)set(a,'push','upload','Preview push');
  else set(a,'sync','sync','View sync');
  if(s.remote)set(b,'fetch','sync','Fetch');else set(b,'changes','git','Changes')
 }
 const badge=id('accountBadge'),conn=s?.connectionLabel||s?.preferredLabel;
 badge.title=conn?'Connections · '+conn:'GitHub connections';
 badge.setAttribute('aria-label',badge.title);
 if(conn)text(badge.firstElementChild,Array.from(conn).slice(0,2).join('').toUpperCase());
 else badge.firstElementChild.innerHTML=I('link',19);
}
function fileSummary(changes,repo){
 const map=new Map(),host=id('homeFiles');
 for(const state of ['modified','staged','untracked']){
  for(let f of changes?.[state]||[]){
   const item=typeof f==='string'?{file:f}:f;
   if(!item.file)continue;
   const previous=map.get(item.file);
   map.set(item.file,{...item,state:previous?'Partial':state==='staged'?'Staged':state==='untracked'?'New':'Changed'});
  }
 }
 const all=[...map.values()],counts=[id('homeCount')];
 counts.forEach(n=>{n.hidden=!repo||!changes?.repo||(!all.length&&n.id==='navChanges');text(n,String(all.length))});
 text(id('homeStaged'),repo&&changes?.repo?(changes.staged||[]).length+' staged':'');
 id('homeReview').textContent=repo?'Review changes':'Manage repositories';
 id('homeReview').dataset.gitTab=repo?'changes':'repos';
 document.querySelector('#homeChanges header button').hidden=!repo;
 const key=JSON.stringify([REPO_CACHE.active,repo,changes?.repo,all.slice(0,3)]);
 if(key===fileKey)return;
 fileKey=key;
 host.replaceChildren();lastPaths=[];
 if(!repo||!changes?.repo||!all.length){
  const state=document.createElement('div');state.className='hla-empty';
  state.innerHTML=I(repo&&changes?.repo?'checked':'repo',26);
  const line=document.createElement('strong');
  line.textContent=!repo?'No active repository':!changes?.repo?'Could not load changes':'Working tree clean';
  state.append(line);
  if(!repo){
   const help=document.createElement('span');help.textContent='Cloning creates a local Git repository, even if GitHub is empty.';state.append(help);
   const create=document.createElement('button');create.textContent='Create on GitHub';create.dataset.action='create';state.append(create);
  }
  host.append(state);return
 }
 all.slice(0,3).forEach(({file,add,del,state},i)=>{
  lastPaths.push(file);
  const node=document.createElement('button'),parts=file.split('/'),name=parts.pop(),ext=name.split('.').pop().toLowerCase();
  node.className='hla-file';node.dataset.fileIndex=i;node.title=file+' · '+state;
  const symbol=['js','mjs','ts','css','py','html','json'].includes(ext)?ext==='css'?'#':ext==='html'?'<>' :ext==='json'?'{}':ext==='mjs'?'JS':ext.toUpperCase():'';
  node.innerHTML='<span class="hla-type"></span><span class="hla-path"><strong></strong><small></small></span><span class="hla-add"></span><span class="hla-del"></span>'+I('right',16);
  node.firstElementChild.dataset.ext=ext;
  if(symbol)node.firstElementChild.textContent=symbol;else node.firstElementChild.innerHTML=I('doc',21);
  node.querySelector('strong').textContent=name;
  node.querySelector('small').textContent=(parts.length?parts.join('/')+'/ · ':'')+state;
  if(Number.isInteger(add)&&state!=='Partial'){node.children[2].textContent='+'+add;node.children[3].textContent='−'+del}
  host.append(node)
 });
}
function invalidate(){
 generation++;running=false;lastReading='';fileKey='';nextRead=0;syncInfo=null;lastPaths=[];pending=null;
 id('accountBadge').firstElementChild.innerHTML=I('link',19);
 id('accountBadge').title='GitHub connections';id('accountBadge').setAttribute('aria-label','GitHub connections');
 id('navChanges').hidden=true;id('homeCount').hidden=true;id('homeMeters').textContent='Checking system…';
 id('homeFiles').textContent='Checking changes…';id('homeStaged').textContent='';
 id('homeBranch').textContent='Checking…';id('homeBranchState').textContent='';
 id('homeAction').disabled=id('homeAlt').disabled=true;
 if(home())requestSummary()
}
async function requestSummary(){
 if(!home()||running||document.hidden||!window.REPO_CACHE||(!window._lastStatus&&!REPO_CACHE.active&&!REPO_CACHE.loaded))return;
 running=true;
 const run=++generation,active=REPO_CACHE.active;
 const read=url=>repoFetch(url).then(r=>r.ok?r.json():null).catch(()=>null);
 const [s,files]=await Promise.all([read('/api/sync/status'),read('/api/git/changes')]);
 if(run!==generation)return;
 running=false;
 if(!home()||active!==REPO_CACHE.active)return;
 if(!s||s.error||s.repo&&!active){
  id('homeBranch').textContent='Status unavailable';id('homeBranchState').textContent='';
  id('homeFiles').textContent='Could not refresh the repository. Try again.';id('navChanges').hidden=id('homeCount').hidden=true;id('homeStaged').textContent='';
  fileKey='';syncInfo=null;
  label(id('homeAction'),'sync','Retry');id('homeAction').dataset.action='retry';id('homeAction').disabled=false;
  label(id('homeAlt'),'repo','Repositories');id('homeAlt').dataset.action='repos';id('homeAlt').disabled=false;
  return;
 }
 paintSummary(s);fileSummary(files,s.repo);nextRead=Date.now()+12000;
}
function metric(label,value,ratio,token){
 const node=document.createElement('div');
 node.innerHTML='<span></span><strong></strong><div class="hla-level"><i></i></div>';
 node.firstChild.textContent=label;node.children[1].textContent=value;
 const bar=node.querySelector('i');bar.style.background='var(--chart-'+token+')';
 bar.style.width=(Number.isFinite(ratio)?Math.max(0,Math.min(100,100*ratio)):0)+'%';return node
}
function status(d){
 const s=d.system||{},g=d.git||{},disk=d.disk||{},load=s.load?.[0];
 text(id('hostLabel'),d.aider?.active?'Aider running':'Server online');
 id('homeMeters').replaceChildren(
  metric('Load · 1 min',load==null?'—':String(load),load/s.cpus,'load'),
  metric('Memory',s.memTotal?fmtBytes(s.memUsed)+' / '+fmtBytes(s.memTotal):'—',s.memUsed/s.memTotal,'mem'),
  metric('Storage',disk.total?fmtBytes(disk.used)+' / '+fmtBytes(disk.total):'—',disk.used/disk.total,'disk'));
 if(!home())return;
 const signature=JSON.stringify([d.activeRepo,g.branch,g.ahead,g.behind,g.staged,g.modified,g.untracked,g.last?.hash]);
 if(signature!==lastReading||Date.now()>=nextRead){lastReading=signature;requestSummary()}
}
function goGit(tab,path){
 if(tab==='repos'){location.hash='repos';return}
 const context=REPO_CACHE.active;
 document.querySelector('.gtab[data-gtab="'+tab+'"]').click();
 if(path){
  const target=id('gitFiles');
  const obs=new MutationObserver(()=>{
   obs.disconnect();
   if(context!==REPO_CACHE.active||location.hash!=='#git')return;
   const row=Array.from(target.querySelectorAll('.funit')).find(u=>decodeURIComponent(u.dataset.file)===path);
   const opener=row?.querySelector('.fmain');
   if(opener){id('reviewFiles').open=true;opener.focus({preventScroll:true});opener.click();row.scrollIntoView({block:'center'})}
  });
  obs.observe(target,{childList:true});setTimeout(()=>obs.disconnect(),7500);
 }
 location.hash='git';
}
async function doAction(b){
 const action=b.dataset.action;
 if(action==='retry'){requestSummary();return}
 if(action==='changes'){goGit('changes');return}
 if(action==='repos'||action==='sync'){location.hash=action;return}
 if(action==='fetch'){
  if(!syncInfo?.repoPath||!REPO_CACHE.active)return;
  b.disabled=true;const epoch=repoEpoch,repo=syncInfo.repoPath;label(b,'sync','Fetching…');
  try{
   const j=await syncPost('fetch',{expectedRepo:repo},true);
   if(epoch===repoEpoch){syncToast(j?.ok?'Fetch complete':j?.output||'Fetch failed',!!j?.ok);requestSummary();poll()}
  }finally{if(epoch===repoEpoch){b.disabled=false;label(b,'sync','Fetch')}}
  return
 }
 pending={action,path:REPO_CACHE.active};location.hash='sync'
}
function chooseGithub(action,connection,path,slug){
 if(path&&path!==REPO_CACHE.active){syncToast('Repository changed. Select the repository again.',false);return}
 pending={action,connection,slug,path:REPO_CACHE.active};location.hash='sync';
}
function syncReady(s){
 if(!pending||location.hash!=='#sync')return;
 const intent=pending;pending=null;
 if(intent.path!==REPO_CACHE.active||!s)return;
 if(intent.action==='account'){
  id('syncStatus').querySelector('[data-next="account"]')?.click();return
 }
 if(['setup','clone','create'].includes(intent.action)){
  const panel=id('githubSetup'),task=id('ghTask');
  if(!panel||!task)return;
  panel.open=true;task.value='github-'+intent.action;task.dispatchEvent(new Event('change'));
  if(intent.action==='clone')id('ghUrl').value=intent.slug||'';
  if(intent.connection!=null)id('ghConnection').value=String(intent.connection);
  if(intent.action==='setup'){panel.scrollIntoView({block:'start'});id('ghConnection').focus({preventScroll:true});return}
  panel.scrollIntoView({block:'start'});task.focus({preventScroll:true});return
 }
 const button=id(intent.action+'Btn');
 if(button&&!button.disabled)button.click();
}
function onPage(page){
 const was=document.body.dataset.view;
 document.body.dataset.view=page;
 document.title=id('pageTitle').textContent+' · Layaider';
 id('repoList').hidden=true;
 if(switcher.nextElementSibling!==id('pageTitle'))id('pageTitle').before(switcher);
 document.querySelectorAll('a.nav-item').forEach(a=>{
  if(a.hash==='#'+page)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')
 });
 if(page!=='sync')pending=null;
 if(page==='status'){clearTimeout(refreshTimer);refreshTimer=setTimeout(requestSummary,0)}
 if(was!==page){window.scrollTo(0,0);id('pageTitle').focus({preventScroll:true})}
}
document.querySelector('.hla-art').innerHTML=harbour();
for(const key of ['repoCloneBtn','repoCreateBtn'])id(key).onclick=e=>doAction(e.currentTarget);
id('dockInbox').onclick=()=>notifTogglePanel(true);
id('drawerClose').onclick=()=>openDrawer(false);
id('dockMore').onclick=()=>openDrawer(true);
id('colourBtn').onclick=()=>HarbourColours.open();
drawerNode.addEventListener('click',e=>{if(e.target.closest('a'))openDrawer(false)});
document.querySelector('.hla-grid').addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 if(b.dataset.gitTab)goGit(b.dataset.gitTab);
 else if(b.dataset.fileIndex!==undefined)goGit('changes',lastPaths[Number(b.dataset.fileIndex)]);
 else if(b.dataset.action)doAction(b)
});
document.addEventListener('layaider:repochange',invalidate);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)requestSummary()});
const screen=matchMedia('(min-width: 761px)');
screen.addEventListener('change',()=>openDrawer(false));
new MutationObserver(()=>id('repoBtn').setAttribute('aria-expanded',String(!id('repoList').hidden))).observe(id('repoList'),{attributes:true,attributeFilter:['hidden']});
if(window.ResizeObserver){
 const reflow=new ResizeObserver(()=>{if(typeof setStickyOffsets==='function')setStickyOffsets()});
 reflow.observe(document.querySelector('.bar'));reflow.observe(switcher)
}
window.HarbourArt={icon:I,landscape:harbour};
window.Harbour={status,onPage,chooseGithub,syncReady,requestSummary};
})();

