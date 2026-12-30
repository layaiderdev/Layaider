/* Counts are repositories, independent of the active copy's file count. */
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const make=(tag,txt='',cls='')=>{const e=document.createElement(tag);e.textContent=txt;e.className=cls;return e;};
const match=(a,b)=>a===b||a?.replace(/\\/g,'/')===b?.replace(/\\/g,'/');
let rows=[],pending=false,rerun,hideTimer,pollTimer,last=0,failed=false,anchor,openPage;
const current=()=>rows.find(r=>match(r.path,REPO_CACHE.active));
const action=r=>r.localOnly?'':r.action||(r.ahead&&r.behind?'Diverged · '+r.ahead+' out / '+r.behind+' in':
  r.ahead?'Push · '+r.ahead+' ahead':r.behind?'Pull · '+r.behind+' behind':r.fetch?'Refresh tracking':'');
const count=r=>r.conflict?'Resolve conflicts':r.changes?'Review '+r.changes+' change'+(r.changes===1?'':'s'):'';
const time=v=>new Date(v*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const detail=r=>[r.branch,r.target,r.remaining!=null?'GitHub budget · '+r.remaining+' left until '+time(r.reset):'',r.source==='GitHub'?(r.stale?'Stale · ':'GitHub · ')+time(r.checked):r.source,r.checking?'Checking…':r.retryAt?'Paused until '+time(r.retryAt):r.reused?'Recent result':r.issue].filter(Boolean).join(' · ');
const queue=page=>failed?[]:rows.filter(r=>!LayaFlags.muted(r.path,page==='git'?'Git':'Sync')&&(page==='git'?count(r):action(r)));
const reminders=r=>LayaFlags.manage(r.path,r.name,['Git','Sync'],paint);
function preferences(r){
 const el=make('div','','lc-bar');
 const local=button(r.localOnly?'Enable Sync reminders':'Set local only',async()=>{
    local.disabled=true;
    try{
     const res=await fetch('/api/attention',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:'localOnly',path:r.path,enabled:!r.localOnly})});
     const out=await res.json();if(!out.ok)throw Error(out.error);
     r.localOnly=out.localOnly;paint();refresh('local');
    }catch(error){alert(error.message||'Unable to save the repository preference.')}
    finally{local.disabled=false}
 });
 local.title='Keep managing local changes. Pause remote checks and sync flags. The remote stays connected.';
 el.append(local,button('Reminders',()=>reminders(r)));
 return el;
}
function go(r,page){
  close();
  if(page==='git')document.querySelector('[data-gtab="changes"]')?.click();
  if(!match(r.path,REPO_CACHE.active))return switchRepo(r.path,page);
  if(location.hash==='#'+page)route();else location.hash=page;
}
function button(label,fn){
  const b=make('button',label,'clink');
  b.type='button';b.onclick=fn;
  return b;
}
const box=make('aside','','attention-pop');
box.setAttribute('aria-label','Repository shortcuts');box.hidden=true;
document.body.append(box);
function close(){clearTimeout(hideTimer);box.hidden=true;anchor=null;}
function delay(){hideTimer=setTimeout(close,280);}
function paintList(){
  const list=queue(openPage);
  box.replaceChildren(make('strong',(openPage==='git'?'Git review':'Sync')+' · '+list.length));
  for(const r of list){
    const b=button('',()=>go(r,openPage));
    b.append(make('b',r.name),make('span',openPage==='git'?count(r):action(r)),make('small',r.path+' · '+detail(r)));
    b.classList.toggle('selected',r===current());
    box.append(b,button("Reminders · "+r.name,()=>{close();reminders(r)}));
  }
  if(!list.length)box.append(make('p',failed?'Check unavailable':pending?'Checking…':rows.some(r=>r.issue)?'Some repositories could not be checked. See Repositories.':'No pending actions'));
  box.append(button('Check all on GitHub',()=>refresh('refresh')));
}
function show(node,page){
  clearTimeout(hideTimer);anchor=node;openPage=page;
  paintList();box.hidden=false;
  const r=node.getBoundingClientRect(),gap=6;
  box.style.left=Math.max(gap,Math.min(innerWidth-box.offsetWidth-gap,r.right+gap))+'px';
  box.style.top=Math.max(gap,Math.min(innerHeight-box.offsetHeight-gap,r.top))+'px';
}
box.onpointerenter=()=>clearTimeout(hideTimer);
box.onpointerleave=delay;
document.addEventListener('pointerdown',e=>{if(!box.contains(e.target)&&!anchor?.contains(e.target))close();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!box.hidden){anchor?.focus();close();}});
window.addEventListener('resize',close);
function markers(){
  for(const page of ['git','sync']){
    const len=queue(page).length;
    document.querySelectorAll('.nav-item[href="#'+page+'"]').forEach(node=>{
      let b=node.querySelector('.attention-count');
      if(!b){
        b=make('b','','attention-count');node.append(b);
        node.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')show(node,page);});
        node.addEventListener('pointerleave',delay);
        node.addEventListener('keydown',e=>{if(e.key==='ArrowRight'){e.preventDefault();show(node,page);box.querySelector('button')?.focus();}});
        node.addEventListener('click',()=>{close();if(page==='git')document.querySelector('[data-gtab="changes"]')?.click();});
      }
      b.hidden=!len;b.textContent=String(len);
      node.setAttribute('aria-label',(page==='git'?'Git changes':'Sync')+' · '+len+' repositories pending');
      node.classList.toggle('here-pending',!!current()&&queue(page).includes(current()));
    });
  }
}
function line(el,r){
  el.replaceChildren();
  if(!r)return;
  if(count(r))el.append(button(count(r),()=>go(r,'git')));
  if(action(r))el.append(button(action(r),()=>go(r,'sync')));
  if(!action(r)&&r.ahead===0&&r.behind===0)el.append(make('strong',r.source==='GitHub'?'In sync':'Matched at last fetch'));
  el.append(make('small',detail(r)));
}
const bar=make('div','','attention-line');
$('reposBody').before(bar);
const remote=make('div','','attention-line');
document.querySelector('[data-page="sync"]').prepend(remote);
const home=make('div','','attention-line');
document.querySelector('.hla-grid').before(home);
let auto=false,scanJob=null,attempts=0;
try{auto=localStorage.getItem('layaider.remoteChecks')==='on';}catch{}
function paint(){
  markers();
  bar.replaceChildren(make('strong',queue('git').length+' to review · '+queue('sync').length+' to sync'));
  const refreshBtn=button(pending||scanJob?'Checking…':'Check all on GitHub',()=>refresh('refresh'));
  refreshBtn.disabled=pending||!!scanJob;
  const label=make('label',' Check on GitHub every 30 min (public · 60 min)');
  const cb=make('input');cb.type='checkbox';cb.checked=auto;
  cb.onchange=()=>{auto=cb.checked;try{localStorage.setItem('layaider.remoteChecks',auto?'on':'off');}catch{}refresh(auto?'auto':'local');};
  label.prepend(cb);bar.append(refreshBtn,label);
  bar.append(make('small',failed?'Refresh failed · showing previous results':(last?'Local check '+time(last)+' · ':'')+'GitHub checks read repository IDs and branch tips. Last fetch means cached Git data.'));
  document.querySelectorAll('.repo-card[data-path]').forEach(card=>{
    const r=rows.find(x=>match(x.path,decodeURIComponent(card.dataset.path)));
    let el=card.querySelector('.attention-line');
    if(!el){el=make('div','','attention-line');card.querySelector('.repo-path')?.after(el);}
    line(el,r);
    const panel=card.querySelector('details');
    panel?.querySelector('.flag-tools')?.remove();
    if(panel&&r){const tools=preferences(r);tools.classList.add('flag-tools');panel.prepend(tools)}
  });
  window.filterProjects?.();
  for(const el of [home,remote]){
    line(el,current());el.hidden=!current();
    if(current()){
      if(failed)el.append(make('small','Check failed · previous result'));
      if(el===remote)el.append(preferences(current()));
      if(el===remote&&current().fetch&&!current().localOnly)el.append(make('small','Fetch to refresh the comparison below. Preview before applying changes.'));
      if(!current().localOnly)el.append(button('Check GitHub now',()=>refresh('refresh',current()?.path)));
    }
  }
  if(!box.hidden&&!box.contains(document.activeElement))paintList();
}
async function refresh(mode='auto',path){
  if(mode==='refresh'&&(scanJob||pending)){if(scanJob)return LayaActivity.open();rerun={mode,path};return;}
  if(mode==='auto'&&scanJob)mode='local';
  if(document.hidden&&mode!=='refresh'&&!scanJob)return;
  if(pending){if(!rerun)rerun=mode;return;}
  clearTimeout(pollTimer);pending=true;
  if(!auto&&mode==='auto')mode='local';
  if(mode==='refresh'){
   attempts=0;
   scanJob=LayaActivity.start('Checking GitHub',{type:'GitHub checks',scope:path||'',location:path?path.split(/[\\/]/).pop():'Server',recover:true,retry:()=>refresh('refresh',path)});
   scanJob.path=path;
  }
  try{
    const response=await fetch('/api/attention',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode,path}),signal:AbortSignal.timeout(60000)});
    const data=await response.json();
    if(!data.ok||!Array.isArray(data.repos))throw Error();
    if(path)rows=rows.filter(x=>x.path!==path).concat(data.repos);
    else rows=data.repos;
    last=data.time;failed=false;
  }catch{failed=true;}
  finally{
    pending=false;
    if(scanJob){
     const items=rows.filter(r=>!scanJob.path||r.path===scanJob.path),n=items.filter(x=>x.checking).length;
     const paused=items.filter(x=>x.retryAt).length;
     const bad=items.filter(x=>x.issue&&!x.localOnly&&!x.retryAt).length;
     if(failed||!n||++attempts>60){
      scanJob.results=items.map(x=>x.name+' · '+detail(x));
      scanJob.finish(failed?'Failed':n?'Unknown':bad?'Needs attention':paused?'Paused':'Completed',failed||n?'Recheck the server.':items.length+' checked'+(paused?' · '+paused+' paused':'')+(bad?' · '+bad+' unavailable':''));
      scanJob=null;
     }else scanJob.step((items.length-n)+' of '+items.length+' checked','Waiting for service',items.length-n,items.length);
    }
    paint();
    if(rerun){const next=rerun;rerun=null;typeof next==='string'?refresh(next):refresh(next.mode,next.path);}
    else if(!failed&&rows.some(r=>r.checking))pollTimer=setTimeout(()=>refresh('local'),3000);
  }
}
window.LayaAttention={refresh,paint,review:(path,data)=>{
 const r=rows.find(x=>match(x.path,path));
 if(!r||!Number.isInteger(data.reviewCount))return;
 r.changes=data.reviewCount;if(!r.changes&&!data.plan?.paused)r.conflict=false;
 if(pending&&!rerun)rerun='local';
 paint();
},info:path=>{
 const r=rows.find(x=>match(x.path,path));return r?{localOnly:r.localOnly,review:count(r),sync:action(r),problem:r.issue,detail:[count(r),action(r),detail(r)].filter(Boolean).join(' · ')}:null;
},pending:path=>rows.some(r=>match(r.path,path)&&!!action(r)),
 stats:()=>({repositories:rows.length,review:queue('git').length,sync:queue('sync').length,last,failed})};
window.addEventListener('hashchange',()=>{close();if(['#repos','#git','#sync','#status'].includes(location.hash))refresh();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
document.addEventListener('layaider:repochange',()=>{paint();refresh();});
setInterval(()=>{if(!document.hidden)refresh();},300000);
refresh();
})();

(()=>{
const el=id=>document.getElementById(id);
let recent='',marked=[];
function report(){
  const s=window._lastStatus||{};
  const timings=performance.getEntriesByType('resource').filter(e=>e.initiatorType==='fetch').slice(-30);
  const times=timings.map(e=>Math.round(e.duration));
  return {version:s.version,mode:s.mode,platform:s.capabilities?.windowsSession?'Windows':s.capabilities?.termux?'Termux':'Service',
    screen:innerWidth+' × '+innerHeight,scale:devicePixelRatio,theme:document.documentElement.dataset.palette,
    online:navigator.onLine,secureContext:isSecureContext,availableTools:['git','tmux','aider','bash'].filter(k=>s.capabilities?.[k]),
    branchStatus:{staged:s.git?.staged,modified:s.git?.modified,untracked:s.git?.untracked,ahead:s.git?.ahead,behind:s.git?.behind},
    repositoryChecks:LayaAttention.stats(),recentRequests:times.length,slowestMs:Math.max(0,...times),lastLayoutCheck:recent};
}
function draw(){
  if(window._devState?.mode!=='dev')return;
  const d=report();
  el('devHealth').textContent=[d.version,d.platform,d.screen+' @ '+d.scale+'×',d.theme,
    'Tools · '+d.availableTools.join(', '),d.recentRequests+' recent requests · slowest '+d.slowestMs+' ms',
    d.repositoryChecks.review+' to review · '+d.repositoryChecks.sync+' sync actions',recent].filter(Boolean).join('\n');
}
function inspect(on){
  marked.forEach(x=>x.classList.remove('layout-flag'));marked=[];
  if(!on){el('devLayout').checked=false;el('devHealth').textContent='';return;}
  if(el('devLayout').checked){
    const root=document.querySelector('.page:not([hidden])');
    if(root){
      marked=Array.from(root.querySelectorAll('dd,td,pre,code,p,button,span,strong,summary,small,.mono'))
        .filter(x=>x.clientWidth>0&&x.scrollWidth>x.clientWidth+2&&['hidden','clip'].includes(getComputedStyle(x).overflowX));
      marked.forEach(x=>x.classList.add('layout-flag'));
      if(root.dataset.page!=='dev')recent=root.dataset.page+' · '+marked.length+' clipped results';
    }
  }
  if(location.hash==='#dev')draw();
}
el('devCopyReport').onclick=async()=>{
  if(window._devState?.mode!=='dev')return;
  const text=JSON.stringify(report(),null,2);
  try{await navigator.clipboard.writeText(text);el('devClipboard').textContent='Copied counts, tool names and display details. No paths, file contents or URLs.';}
  catch{el('devClipboard').textContent=text;}
};
el('devLayout').onchange=()=>inspect(true);
window.LayaDiagnostics={inspect,draw};
})();

(()=>{
'use strict';
const $=id=>document.getElementById(id);
const account=$('accountBadge');
account.setAttribute('aria-haspopup','dialog');
account.onclick=async event=>{
 event.preventDefault();
 const path=REPO_CACHE.active,epoch=repoEpoch,d=LayaControls.pop('GitHub profiles',path||'No active repository',true);
 d.style.margin='0';d.style.left='auto';d.style.right='8px';d.style.top=account.getBoundingClientRect().bottom+4+'px';
 const body=d.querySelector('section'),details=document.createElement('p'),list=document.createElement('div'),links=document.createElement('div');
 links.className='lc-bar';list.className='lc-profiles';
 links.innerHTML='<a href="#connections">Connections</a><a href="#sync">Sync</a><a href="#repos">Repositories</a>';
 links.onclick=()=>d.close();details.textContent='Reading saved profiles…';body.append(details,list,links);
 try{
  const [result,s]=await Promise.all([syncPost('connection-list',{},true),path?repoFetch('/api/sync/status').then(r=>r.json()):null]);
  if(epoch!==repoEpoch)throw Error('Selection changed. Reopen profiles.');
  if(!result?.connections||path&&!s?.repo)throw Error('Could not read repository accounts. Refresh Connections.');
  const id=s?.target?.connectionId??s?.preferredId,profiles=result.connections.filter(githubProfile);
  const target=s?.target,remote=target||s?.remote;
  details.textContent=(s?.branch||'')+' · '+(target?target.owner+'/'+target.repo:remote?'Existing remote':path?'Local repository':'Choose a repository to associate a profile')+' · '+profiles.length+' saved. '+(remote?'Switching checks GitHub access first.':'');
  for(const c of profiles){
    const b=document.createElement('button');b.className='clink';b.disabled=c.id===id;
    b.textContent=(b.disabled?'✓ ':'')+[c.label,c.username?'@'+c.username:'',c.method.toUpperCase(),c.hasToken?'Encrypted token':''].filter(Boolean).join(' · ');
    b.onclick=async()=>{
      if(epoch!==repoEpoch)return d.close();
      if(!path){d.close();Harbour.chooseGithub('clone',c.id);return}
      if(remote&&(target?.host?.toLowerCase()!=='github.com'||!target?.owner||!target?.repo)){
        d.close();Harbour.chooseGithub('setup',c.id,path);if(location.hash==='#sync')syncEnter();return;
      }
      const dest=remote?target.owner+'/'+target.repo+' · '+target.remoteName:path;
      const author=remote&&c.identityPref!=='git'?[c.name,c.email].filter(Boolean).join(' '):'';
      if(!confirm('Use '+c.label+' for '+dest+'?'+(remote?'\nVerify access and update this GitHub target.':'')+(author?'\nCommit identity · '+author:'')))return;
      list.inert=true;details.textContent='Applying profile…';
      try{
        const out=remote?await syncPost('github-setup',{expectedRepo:path,owner:target.owner,repo:target.repo,branch:target.branch,remoteName:target.remoteName,connectionId:c.id,makeDefault:true},true):
          await syncPost('prefer-connection',{expectedRepo:path,connectionId:c.id,previous:id??null},true);
        if(!out?.ok)throw Error(out?.error||out?.output||'Check the target in Sync.');
        if(epoch!==repoEpoch)return d.close();
        account.firstElementChild.textContent=c.label.slice(0,2).toUpperCase();
        details.textContent='Selected '+c.label+' for '+dest;
        for(const node of list.children)node.disabled=node===b;
        setTimeout(()=>d.close(),650);route();window.LayaAttention.refresh('local');
      }catch(err){details.textContent=err.message}finally{list.inert=false}
    };
    list.append(b);
  }
  if(!profiles.length)details.textContent='No GitHub profiles saved. Add one in Connections.';
 }catch(err){details.textContent=err.message}
};
if(document.documentElement.hasAttribute('data-desktop'))return;
const link=document.createElement('a'),box=document.createElement('div'),message=document.createElement('p');
link.href='#settings';link.className='nav-item';link.onclick=()=>setTimeout(()=>$('updateCard').scrollIntoView({block:'start'}),50);
document.querySelector('.hla-nav a[href="#status"]').after(link);
box.className='lc-bar';box.innerHTML=LayaControls.button('check','Check stable release')+LayaControls.button('manage','Reminders');
$('updatePath').parentElement.before(message,box);
const key='service:'+location.origin;
let stable=null;
function paint(){
 link.textContent='Updates';
 if(stable?.newer&&!LayaFlags.muted(key,'Updates',stable.tag)){
   const n=document.createElement('b');n.className='attention-count';n.textContent='1';link.append(n);
 }
}
async function check(manual=false){
 const b=box.firstChild;b.disabled=true;message.textContent='Checking GitHub…';
 try{
   const data=await updateRequest('check',{manual});
   if(!data?.ok)throw Error(data?.error||'Retry later.');
   stable=data;
   message.textContent=data.environment+' · installed '+data.current+' · GitHub '+data.tag+(data.newer?' · Update available. Preview GitHub update to continue.':' · No newer stable version.');
 }catch(e){message.textContent=e.message}finally{b.disabled=false;paint()}
}
box.onclick=e=>{if(e.target.dataset.lc==='check')check(true);if(e.target.dataset.lc==='manage')LayaFlags.manage(key,'This service',['Updates'],paint,stable?.newer?stable.tag:'')};
paint();check();setInterval(()=>{if(!document.hidden)check()},86400000);setInterval(paint,60000);
})();
