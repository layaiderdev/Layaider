/* Counts are repositories, independent of the active copy's file count. */
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const make=(tag,txt='',cls='')=>{const e=document.createElement(tag);e.textContent=txt;e.className=cls;return e;};
const match=(a,b)=>a===b||a?.replace(/\\/g,'/')===b?.replace(/\\/g,'/');
let rows=[],pending=false,rerun,hideTimer,pollTimer,last=0,failed=false,anchor,openPage;
const current=()=>rows.find(r=>match(r.path,REPO_CACHE.active));
const action=r=>r.action||(r.ahead&&r.behind?'Diverged · '+r.ahead+' out / '+r.behind+' in':
  r.ahead?'Push · '+r.ahead+' ahead':r.behind?'Pull · '+r.behind+' behind':r.fetch?'Refresh tracking':'');
const count=r=>r.conflict?'Resolve conflicts':r.changes?'Review '+r.changes+' change'+(r.changes===1?'':'s'):'';
const time=v=>new Date(v*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const detail=r=>[r.branch,r.target,r.source==='GitHub'?'GitHub · '+time(r.checked):r.source,r.checking?'Checking…':r.issue].filter(Boolean).join(' · ');
const queue=page=>rows.filter(r=>page==='git'?count(r):action(r));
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
    box.append(b);
  }
  if(!list.length)box.append(make('p',failed?'Check unavailable':pending?'Checking…':rows.some(r=>r.issue)?'Some repositories could not be checked. See Repositories.':'No pending actions'));
  box.append(button('Refresh repositories',()=>refresh('refresh')));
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
let auto=true;
try{auto=localStorage.getItem('layaider.remoteChecks')!=='off';}catch{}
function paint(){
  markers();
  bar.replaceChildren(make('strong',queue('git').length+' to review · '+queue('sync').length+' to sync'));
  const refreshBtn=button(pending?'Checking…':'Check GitHub now',()=>refresh('refresh'));
  refreshBtn.disabled=pending;
  const label=make('label',' Check GitHub automatically');
  const cb=make('input');cb.type='checkbox';cb.checked=auto;
  cb.onchange=()=>{auto=cb.checked;try{localStorage.setItem('layaider.remoteChecks',auto?'on':'off');}catch{}refresh(auto?'auto':'local');};
  label.prepend(cb);bar.append(refreshBtn,label);
  bar.append(make('small',failed?'Refresh failed · showing previous results':(last?'Local check '+time(last)+' · ':'')+'GitHub checks read branch tips only. Last fetch means cached Git data.'));
  document.querySelectorAll('.repo-card[data-path]').forEach(card=>{
    const r=rows.find(x=>match(x.path,decodeURIComponent(card.dataset.path)));
    let el=card.querySelector('.attention-line');
    if(!el){el=make('div','','attention-line');card.querySelector('.repo-path')?.after(el);}
    line(el,r);
  });
  window.filterProjects?.();
  for(const el of [home,remote]){
    line(el,current());el.hidden=!current();
    if(current()){
      if(failed)el.append(make('small','Check failed · previous result'));
      if(el===remote&&current().fetch)el.append(make('small','Fetch to refresh the comparison below. Preview before applying changes.'));
      el.append(button('Check now',()=>refresh('refresh')));
    }
  }
  if(!box.hidden&&!box.contains(document.activeElement))paintList();
}
async function refresh(mode='auto'){
  if(document.hidden&&mode!=='refresh')return;
  if(pending){if(mode!=='local')rerun=mode;return;}
  clearTimeout(pollTimer);pending=true;
  if(!auto&&mode==='auto')mode='local';
  try{
    const response=await fetch('/api/attention',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode}),signal:AbortSignal.timeout(60000)});
    const data=await response.json();
    if(!data.ok||!Array.isArray(data.repos))throw Error();
    rows=data.repos;last=data.time;failed=false;
  }catch{failed=true;}
  finally{
    pending=false;paint();
    if(rerun){const next=rerun;rerun=null;refresh(next);}
    else if(!failed&&rows.some(r=>r.checking))pollTimer=setTimeout(()=>refresh('local'),3000);
  }
}
window.LayaAttention={refresh,paint,info:path=>{
 const r=rows.find(x=>match(x.path,path));return r?{review:count(r),sync:action(r),problem:r.issue,detail:[count(r),action(r),detail(r)].filter(Boolean).join(' · ')}:null;
},pending:path=>rows.some(r=>match(r.path,path)&&!!action(r)),
 stats:()=>({repositories:rows.length,review:queue('git').length,sync:queue('sync').length,last,failed})};
window.addEventListener('hashchange',()=>{close();if(['#repos','#git','#sync','#status'].includes(location.hash))refresh();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
document.addEventListener('layaider:repochange',()=>{paint();refresh();});
setInterval(()=>{if(!document.hidden)refresh();},60000);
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
