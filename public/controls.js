/* Shared view preferences and repository inspector for both Harbour clients. */
window.LayaControls=(()=>{
'use strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem('lc.'+k))??d}catch{return d}};
const put=(k,v)=>{try{localStorage.setItem('lc.'+k,JSON.stringify(v))}catch{}return v};
const views=[['list','List'],['compact','Compact cards'],['cards','Cards'],['table','Table']];
const options=(pairs,selected)=>pairs.map(([id,text])=>`<option value="${esc(id)}" ${id===selected?'selected':''}>${esc(text)}</option>`).join('');
const select=(name,pairs,v)=>`<select aria-label="${esc(name)}" data-select="${esc(name)}">${options(pairs,v)}</select>`;
const button=(id,label,primary=false)=>`<button type="button" data-lc="${esc(id)}" class="${primary?'lc-main':''}">${esc(label)}</button>`;
const toolbar=(view,body='')=>`<div class="lc-bar">${body}${select('View',views,read('view.'+view,'list'))}</div>`;
function layout(host,view){
  const picker=host.querySelector('[data-select=View]');
  if(picker){
    host.dataset.layout=picker.value;
    picker.onchange=()=>host.dataset.layout=put('view.'+view,picker.value);
  }
}
function pop(title,sub,compact=false){
  const d=document.createElement('dialog');
  d.className='lc-dialog'+(compact?' lc-switch':'');
  d.setAttribute('aria-label',title);
  d.innerHTML=`<header><div><strong>${esc(title)}</strong><small>${esc(sub)}</small></div><button aria-label="Close" type="button">×</button></header><section></section><p role="status" hidden></p>`;
  d.querySelector('header button').onclick=()=>d.close();
  d.onclick=e=>{if(e.target===d&&(!e.offsetX||e.offsetX<0||e.offsetY<0||e.offsetX>d.clientWidth||e.offsetY>d.clientHeight))d.close()};
  document.body.append(d);d.onclose=()=>d.remove();d.showModal();return d;
}
const status=(d,msg)=>{const p=d.querySelector('[role=status]');p.textContent=msg;p.hidden=!msg;if(msg&&window.LayaGuidance)p.insertAdjacentHTML('beforeend',LayaGuidance.markup(msg))};
function switcher(items,open,actions,anchor){
 const d=pop('Switch repository','Select a working copy or jump directly to a tool.',true);
 if(anchor){
  const r=anchor.getBoundingClientRect();
  d.style.margin='0';d.style.left=Math.max(6,Math.min(innerWidth-d.offsetWidth-6,r.left))+'px';
  d.style.top=Math.max(6,Math.min(innerHeight-260,r.bottom+3))+'px';
  d.style.maxHeight='calc(100dvh - '+(parseInt(d.style.top)+8)+'px)';
  anchor.setAttribute('aria-expanded','true');
  d.addEventListener('close',()=>anchor.setAttribute('aria-expanded','false'));
 }
 const body=d.querySelector('section');
 body.innerHTML=`<div class="lc-bar"><input type=search aria-label="Find repository" placeholder="Find repository or branch">${select('Filter',['All','Pinned','Recent','Review','Sync','Issues',...['Phone','Server','This PC'].filter(k=>items.some(i=>i.groups.includes(k)))].map(k=>[k,k]),'All')}</div><div class="lc-scroll"></div><div class="lc-bar">${actions.map(([k,v])=>button(k,v)).join('')}</div>`;
 const search=body.querySelector('input'),filter=body.querySelector('select'),list=body.querySelector('.lc-scroll');
 function draw(){
  const query=search.value.trim().toLowerCase();
  const rank=r=>!query?0:r.title.toLowerCase()===query?0:r.title.toLowerCase().startsWith(query)?1:2;
  list.innerHTML=items.map((r,i)=>({r,i})).sort((a,b)=>rank(a.r)-rank(b.r)).map(({r,i})=>{
   if(![r.title,r.sub,r.detail].join(' ').toLowerCase().includes(query)||filter.value!=='All'&&!r.groups.includes(filter.value))return '';
   return `<div class="lc-item ${r.current?'lc-current':''}"><button data-open="${i}" ${r.off?'disabled':''}><b>${r.current?'✓ ':''}${esc(r.title)}</b><small>${esc(r.sub)}</small><small>${esc(r.detail)}</small></button>${r.off?'Offline':['files','git','sync'].map(k=>`<button data-open="${i}" data-page="${k}">${k==='files'?'Files':k==='git'?'Git':'Sync'}</button>`).join('')}</div>`;
  }).join('')||'<p>No matching working copies.</p>';
 }
 draw();search.focus();search.oninput=filter.onchange=draw;
 search.onkeydown=e=>{if(e.key==='Enter')list.querySelector('button:not(:disabled)')?.click()};
 body.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  d.close();
  if(b.dataset.open!==undefined)open(items[+b.dataset.open],b.dataset.page);
  else actions.find(a=>a[0]===b.dataset.lc)?.[2]();
 };
}
function editorTools(area){
 if(!area||area.dataset.enhanced)return;
 area.dataset.enhanced='1';
 const tools=document.createElement('details');tools.className='lc-editor';
 tools.innerHTML=`<summary>Find, replace &amp; go to line</summary><div class="lc-bar"><input placeholder="Find" aria-label="Find"><input placeholder="Replace with" aria-label="Replace with">${button('find','Next')}${button('replace','Replace')}${button('all','Replace all')}<input type="number" min="1" placeholder="Line" aria-label="Line number">${button('line','Go')}${button('wrap','Toggle wrap')}<small></small></div>`;
 area.before(tools);
 const [find,repl,line]=tools.querySelectorAll('input'),info=tools.querySelector('small');
 function move(from,to){
  area.focus();area.setSelectionRange(from,to);
  const n=area.value.slice(0,from).split('\n').length;
  area.scrollTop=Math.max(0,(n-3)*(parseFloat(getComputedStyle(area).lineHeight)||20));info.textContent='Line '+n;
 }
 tools.onclick=e=>{
  const id=e.target.dataset.lc;if(!id)return;
  const v=area.value,q=find.value;
  if(id==='line'){const n=Math.max(1,Number(line.value));const pos=Math.min(v.length,v.split('\n').slice(0,n-1).reduce((a,b)=>a+b.length+1,0));return move(pos,pos)}
  if(id==='wrap'){area.wrap=area.wrap==='off'?'soft':'off';return}
  if(!q)return;
  const next=()=>{let at=area.value.indexOf(q,area.selectionEnd);if(at<0)at=area.value.indexOf(q);if(at<0)info.textContent='No match';else move(at,at+q.length)};
  if(id==='find'||area.readOnly)return next();
  if(id==='all'){
    const count=v.split(q).length-1;
    if(!count||!confirm('Replace '+count+' occurrences in the open draft?'))return;
    area.setRangeText(v.split(q).join(repl.value),0,v.length,'end');
  }else if(v.slice(area.selectionStart,area.selectionEnd)===q)area.setRangeText(repl.value,area.selectionStart,area.selectionEnd,'end');
  else return next();
  area.dispatchEvent(new Event('input',{bubbles:true}));next();
 };
}
const fmt=x=>x==null?'—':x<1024?x+' B':(x/1024).toFixed(1)+' KB';
function inspect({name,call,refresh,edit,tab='files',file='',ref='',phone=false,spotlight=''}){
 const d=pop('Repository tools',name),body=d.querySelector('section'),$=s=>body.querySelector(s);
 let info,left=ref,right='work',data,mode=tab,word=file,sort='path',hits=null,marked=new Set(),locked=false,showSame=false;
 const label=k=>info.sources.find(x=>x[0]===k)?.[1]||k;
 const request=(task,args={})=>call({task,revision:info?.revision,...args});
 const run=async fn=>{
  if(locked)return;
  locked=true;body.inert=true;status(d,'Working…');
  try{await fn();if(d.querySelector('[role=status]').textContent==='Working…')status(d,'')}
  catch(error){status(d,error.message||'Refresh and try again.')}
  finally{locked=false;body.inert=false}
 };
 const tabs=()=>`<div class="lc-tabs">${[['files','Files'],['compare','Compare'],['history','History'],['recovery','Recovery']].map(([k,v])=>button(k,v,k===mode)).join('')}${button('refresh','Refresh')}</div>`;
 const load=async()=>{
   info=await request('inventory');
   if(!info.sources.some(x=>x[0]===left))left=info.sources.find(x=>x[1].startsWith('HEAD · '))?.[0]||info.sources.find(x=>/^[0-9a-f]{40,64}$/.test(x[0]))?.[0]||info.sources[1]?.[0]||'work';
   if(!info.sources.some(x=>x[0]===right))right='work';
   marked.clear();hits=null;await render();
 };
 const diffKind=r=>r.same?'Same':r.modeChanged?'Executable mode differs':r.before==null?'Right only':r.after==null?'Left only':'Different';
 function rows(){
  const list=mode==='files'?info.files:data.rows;
  return list.filter(r=>r.path.toLowerCase().includes(word.toLowerCase())&&(!hits||hits.has(r.path))&&(showSame||!r.same))
    .sort((a,b)=>sort==='size'?((b.size??b.before??b.after)-(a.size??a.before??a.after)):sort==='type'?a.path.split('.').pop().localeCompare(b.path.split('.').pop()):a.path.localeCompare(b.path));
 }
 function draw(){
  const list=rows(),compare=mode==='compare';
  $('.lc-results').innerHTML=list.map(r=>`<article><label><input type="checkbox" aria-label="Select ${esc(r.path)}" data-file="${esc(r.path)}" ${marked.has(r.path)?'checked':''}></label><button data-detail="${esc(r.path)}"><b>${esc(r.path)}</b><small>${compare?diffKind(r)+' · '+fmt(r.before)+' → '+fmt(r.after):esc(r.status)+' '+fmt(r.size)}</small></button>${!compare&&edit?button('edit','Edit'):''}</article>`).join('')||'<p>No matching files.</p>';
  $('.lc-count').textContent=marked.size+' selected · '+list.length+' shown';
 }
 async function render(){
  status(d,'');
  if(mode==='history'||mode==='recovery'){
    const recovery=mode==='recovery';
    const refs=info.sources.filter(([k,title])=>k!=='work'&&(!recovery||k.startsWith('stash/')||k.startsWith('backup/')||title.startsWith('Stash · ')));
    body.innerHTML=tabs()+`<div class="lc-bar">${button('backup','Back up working files',true)}${button('health','Check Git health')}</div>
    <p>${recovery?'Local file snapshots omit protected files and Git metadata. Review any snapshot before restoring selected files.':'Select a branch, commit or stash to compare with your working files. The latest 100 commits are available.'}</p>
    <div class="lc-stack">${refs.map(([id,text])=>`<article><button data-ref="${esc(id)}"><b>${esc(text)}</b><small>${esc(id)}</small></button>${id.startsWith('backup/')?button('forget','Delete backup'):phone&&id.startsWith('stash/')?button('drop','Drop'):/^[a-f0-9]{40,64}$/.test(id)?button('branch','Branch')+(phone?'':button('tag','Tag')):''}</article>`).join('')||'No saved revisions.'}</div>`;
    return;
  }
  const compare=mode==='compare';
  if(compare)data=await request('compare',{left,right});
  const choices=compare?`<div class="lc-bar">${select('Left',info.sources,left)}${button('swap','⇄ Swap')}${select('Right',info.sources,right)}</div>
   <small>Restore copies selected files from left to working files on the right. No implicit deletions. Content comparison only.</small>`:
    '<small>Working files · protected and unsupported paths are excluded. Use Files for normal browsing.</small>';
  body.innerHTML=tabs()+choices+toolbar(mode,`<input type="search" placeholder="Filter paths" aria-label="Filter paths" value="${esc(word)}">${select('Order',[['path','Path'],['size','Largest'],['type','Type']],sort)}${compare?button('same',showSame?'Differences only':'Include identical'):button('search','Find contents')}`)+
    `<div class="lc-bar">${button('all','Select shown')}${button('invert','Invert shown')}${button('none','Clear')}<small class="lc-count"></small></div><div class="lc-results"></div>
    <div class="lc-actions">${compare?(right==='work'&&left!=='work'?button('restore','Restore selected',true):button('working','Compare to working files')):button('copy','Copy')+button('move','Move / rename')+button('delete','Delete')+button('backup','Back up')}</div>`;
  layout(body,mode);draw();
  $('input[type=search]').oninput=e=>{word=e.target.value;draw()};
 }
 function detail(path,r){
   const dd=pop(path,mode==='files'?'Working file':label(left)+'  →  '+label(right));
   const section=dd.querySelector('section');
   section.innerHTML=`<div class="lc-bar">${button('path','Copy path')}${button('filter','Compare this file')}${mode==='compare'?button('unified','Changed lines'):''}</div><div class="lc-side">${mode==='compare'?'<pre>'+esc(r.before)+'</pre>':''}<pre>${esc(r.after)}</pre></div>`;
   section.onclick=e=>{
    const action=e.target.dataset.lc;
    if(action==='path')navigator.clipboard.writeText(path).then(()=>status(dd,'Path copied.')).catch(()=>status(dd,'Select the path in the title to copy.'));
    if(action==='filter'){dd.close();word=path;showSame=true;run(()=>go('compare'))}
    if(action==='unified'){
     const a=r.before.split('\n'),b=r.after.split('\n');let i=0,n=0;
     while(i<a.length&&i<b.length&&a[i]===b[i])i++;
     while(n<a.length-i&&n<b.length-i&&a[a.length-n-1]===b[b.length-n-1])n++;
     section.querySelector('.lc-side').innerHTML='<pre>'+esc(a.slice(i,a.length-n).map(x=>'− '+x).concat(b.slice(i,b.length-n).map(x=>'+ '+x)).join('\n')||'Identical preview')+'</pre>';
    }
   };
 }
 async function go(k){mode=k;hits=null;marked.clear();await render()}
 body.onchange=e=>run(async()=>{
   const k=e.target.dataset.select;
   if(k==='Left'||k==='Right'){if(k==='Left')left=e.target.value;else right=e.target.value;return go('compare')}
   if(k==='Order'){sort=e.target.value;draw()}
   if(e.target.dataset.file){const path=e.target.dataset.file;if(e.target.checked)marked.add(path);else marked.delete(path);$('.lc-count').textContent=marked.size+' selected · '+rows().length+' shown'}
 });
 body.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  const k=b.dataset.lc;
  run(async()=>{
   if(b.dataset.ref){left=b.dataset.ref;right='work';return go('compare')}
   if(b.dataset.detail)return detail(b.dataset.detail,await request('detail',{file:b.dataset.detail,left:mode==='compare'?left:'work',right:mode==='compare'?right:'work'}));
   if(['files','compare','recovery','history'].includes(k)){word='';return go(k)}
   if(k==='edit'){const path=b.closest('article').querySelector('[data-detail]').dataset.detail;d.close();return edit(path)}
   if(k==='refresh')return load();
   if(k==='search'){
    const term=prompt('Find text in eligible working files. Leave empty to clear search.','');if(term===null)return;
    hits=term?new Set((await request('search',{word:term})).paths):null;draw();return;
   }
   if(k==='same'){showSame=!showSame;return render()}
   if(k==='swap'){[left,right]=[right,left];return go('compare')}
   if(k==='working'){if(left==='work')left=right;right='work';return go('compare')}
   if(k==='all'||k==='invert'||k==='none'){
    if(k==='none')marked.clear();else for(const r of rows()){if(k==='invert'&&marked.has(r.path))marked.delete(r.path);else marked.add(r.path)}
    draw();return;
   }
   if(k==='health'){status(d,(await request(k)).message);return}
   const paths=[...marked],args={paths,left,right};
   if(['branch','tag','forget'].includes(k)){
    const item=b.closest('article'),source=item.querySelector('[data-ref]').dataset.ref;
    const title=item.querySelector('b').textContent;
    const refName=k==='forget'?'':prompt('Create a local '+k+' at '+title+' without switching. Enter a new name.')?.trim();
    if(k==='forget'?!confirm('Permanently delete '+title+' from '+name+'? Working files are unaffected.'):!refName)return;
    const r=await request(k,{left:source,name:refName});
    await refresh();await load();status(d,r.message);return;
   }
   if(k==='drop')args.left=b.closest('article').querySelector('[data-ref]').dataset.ref;
   if(!['drop','backup'].includes(k)&&!paths.length)throw Error('Select files first.');
   if(k==='move'||k==='copy'){args.to=prompt(paths.length===1?'New relative file path':'Destination folder. Paths inside it are preserved.','')?.trim();if(!args.to)return}
   const effect={backup:'Save a private snapshot of eligible working files? Git history and protected paths are excluded.',delete:'Delete the selected working files?',copy:'Copy files to '+args.to+'?',move:'Move files to '+args.to+'?',restore:'Replace selected working files from '+label(left)+'?',drop:'Remove this phone stash after backing up its files?'}[k];
   if(!effect)return;
   if(!confirm(name+'\n\n'+effect+(k==='backup'||k==='drop'?'':'\nA recovery snapshot will be saved first when files exist.\n'+paths.length+' selected, including any hidden by filters.\n'+paths.slice(0,15).join('\n')+(paths.length>15?'\n…':''))))return;
   const result=await request(k,args);await refresh();await load();status(d,result.message);
  });
 };
 body.innerHTML=tabs();
 return run(load).then(()=>{
  if(!d.open||mode!=='files'||!['move','copy'].includes(spotlight))return;
  const tool=body.querySelector(spotlight==='move'?'[data-lc=move]':'[data-lc=copy]');
  if(!tool)return;
  const help=document.createElement('small');help.setAttribute('role','status');
  help.textContent=spotlight==='move'?'Select the files to move. Moving within this copy still leaves Git changes. For a clean pull, move untracked files outside the repository with your file manager. Commit or stash tracked edits.':
   'Select the files to copy. Copy works within this repository. Use your file manager to bring in files from another folder.';
  tool.parentElement.before(help);LayaGuidance.highlight(tool);
 });
}
return {inspect,editorTools,layout,toolbar,read,put,switcher,esc,button,pop};
})();

// Preferences affect menu reminders only. Repository status stays available.
window.LayaFlags=(()=>{
 const {read,put,pop,button}=LayaControls;
 const key=(project,type)=>'notice.'+JSON.stringify([project,type]);
 function muted(project,type,version=''){
   const v=read(key(project,type),null);
   return !!v&&(v.muted||v.until>Date.now()||(version&&v.version===version));
 }
 function manage(project,name,types,refresh,version=''){
   const d=pop('Manage reminders',name,true),body=d.querySelector('section');
   function draw(){
    body.replaceChildren();
    for(const type of types){
     const id=key(project,type),pref=read(id,{})||{};
     const row=document.createElement('div'),title=document.createElement('strong');
     title.textContent=type+' · '+(pref.muted?'Muted':pref.until>Date.now()?'Snoozed to '+new Date(pref.until).toLocaleString():version&&pref.version===version?'Skipped '+version:'On');
     const bar=document.createElement('div');bar.className='lc-bar';
     bar.innerHTML=button('hour','1 hour')+button('day','Tomorrow')+(version?button('skip','Skip version'):'')+button('mute','Mute')+button('on','Show',true);
     bar.onclick=e=>{
       const a=e.target.dataset.lc;if(!a)return;
       put(id,a==='mute'?{muted:true}:a==='on'?{}:a==='skip'?{version}:{until:Date.now()+(a==='hour'?3600000:86400000)});
       draw();refresh();
     };
     row.append(title,bar);body.append(row);
    }
    const p=document.createElement('small');p.textContent='Only the menu flags on this device change. Details remain available.';body.append(p);
   }
   draw();
 }
 return {muted,manage};
})();

// Activity is separate from repository reminders. Only labels and timings are retained.
// Request bodies, URLs, raw exception strings, credentials and file contents never enter the journal.
window.LayaActivity=(()=>{
 'use strict';
 const D=document, q=s=>D.querySelector(s), now=()=>Date.now(), storage='layaider.activity.1.';
 const read=(key,defaultValue,session=false)=>{try{return JSON.parse((session?sessionStorage:localStorage).getItem(storage+key))??defaultValue}catch{return defaultValue}};
 const store=(key,data,session=false)=>{try{(session?sessionStorage:localStorage).setItem(storage+key,JSON.stringify(data))}catch{}};
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const duration=n=>n<1000?'under 1s':(n>=60000?Math.floor(n/60000)+'m ':'')+Math.floor(n/1000)%60+'s';
 const clock=n=>new Date(n).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
 const jobs=new Map(), options=read('options',{days:1}), rules=read('rules',{}), retries=new Map();
 let serial=0, panel, preview, hooks={}, grouping=false, scheduled=false;
 const cutoff=()=>now()-(Number(options.days)||1)*86400000;
 let past=read('past',[],true).filter(j=>j.end>cutoff());
 const tabOnly=location.origin!=='https://appassets.androidplatform.net';
 const previous=read('running',[],tabOnly);
 for(const j of previous)past.unshift({...j,status:'Unknown',end:now(),detail:'View closed before confirmation. Check the result before repeating this operation.'});
 const snapshot=j=>({id:j.id,type:j.type,title:j.title,scope:j.scope,location:j.location,route:j.route,start:j.start,
   end:j.end,status:j.status,guides:j.guides,detail:j.detail,stages:j.stages,done:j.done,total:j.total,results:j.results});
 function persist(){
  past=past.filter(j=>j.end>cutoff()).slice(0,80);
  store('past',past,true);
  store('running',[...jobs.values()].filter(j=>j.recover).map(snapshot),tabOnly);
 }
 persist();
 const active=()=>[...jobs.values()];
 const important=j=>['Failed','Unknown','Needs attention','Waiting for you'].includes(j.status);
 const ruleID=(j,k)=>JSON.stringify([k,k==='repository'?j.scope:j.type]);
 function policy(j){
  const prefs=[rules[ruleID(j,'type')],rules[ruleID(j,'repository')]].filter(Boolean);
  return prefs.find(x=>x.mode==='mute'||x.until>now())?.mode||prefs.find(x=>x.mode==='failures')?.mode||prefs.find(x=>x.mode==='notify')?.mode||'normal';
 }
 const hidden=j=>!important(j)&&(j.hide||['mute','snooze','failures'].includes(policy(j)));
 const visible=()=>active().filter(j=>!hidden(j)&&now()-j.start>=200);
 const button=(action,label)=>'<button type="button" data-activity="'+action+'">'+esc(label)+'</button>';
 const trigger='<button type="button" class="la-pulse" aria-label="Activity" aria-haspopup="dialog"><svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9"><path d="M2 12h5l3-9 4 18 3-9h5"/></svg><b hidden></b></button>';
 function mount(){
  const bar=q('#bar')||q('header.bar')||q('#siteUpdate')?.closest('header');
  if(!bar)return;
  if(!bar.querySelector('.la-pulse')){
   const target=q('#tools [data-go=inbox]')||q('#notifBtn')||q('#siteUpdate');
   if(target)target.insertAdjacentHTML('beforebegin',trigger);else bar.insertAdjacentHTML('beforeend',trigger);
  }
  if(!bar.querySelector('.la-progress'))bar.insertAdjacentHTML('beforeend','<div class="la-progress" role="progressbar" aria-label="Loading" hidden><i></i></div>');
  paint();
 }
 function paint(){
  const list=visible(),focus=active().find(j=>j.page&&now()-j.start>=200);
  const alert=list.some(important)||past.some(j=>important(j)&&j.end>read('seen',0,true));
  D.querySelectorAll('.la-pulse').forEach(b=>{
    const count=b.querySelector('b');
    b.classList.toggle('running',list.length>0);b.classList.toggle('alerting',alert);
    count.hidden=!list.length&&!alert;
    const text=list.length?String(list.length):alert?'!':'';
    if(count.textContent!==text)count.textContent=text;
    b.setAttribute('aria-label','Activity'+(list.length?' · '+list.length+' running':'')+(alert?' · review needed':''));
  });
  const bar=q('.la-progress');
  if(bar){
    bar.hidden=!focus;
    if(focus){
      bar.setAttribute('aria-label',focus.title);
      if(focus.total)bar.setAttribute('aria-valuenow',Math.round(100*focus.done/focus.total));
      else bar.removeAttribute('aria-valuenow');
      bar.firstChild.style.width=focus.total?Math.round(100*focus.done/focus.total)+'%':'36%';
    }
  }
  D.querySelectorAll('dialog[open]:not(.la-activity)').forEach(d=>{
    const anchor=d.querySelector('.la-dialog-activity');
    if(!list.length){anchor?.remove();return}
    if(!anchor){
     const node=D.createElement('div');node.className='la-dialog-activity';
     node.innerHTML=trigger+'<small role="status"></small>';d.prepend(node);
    }
    const txt=d.querySelector('.la-dialog-activity small');
    const m=list[0]?.detail||list[0]?.title||'Activity';
    if(txt&&txt.textContent!==m)txt.textContent=m;
  });
  if(preview&&!preview.hidden)preview.textContent=list.map(j=>j.title+' · '+(j.detail||j.status)).join('\n')||'No visible tasks';
 }
 function schedule(){
  if(scheduled)return;scheduled=true;
  requestAnimationFrame(()=>{scheduled=false;paint();if(panel?.open)render()});
 }
 function start(title,p={}){
  const t=now(),j={id:t+'-'+(++serial),type:p.type||title,title,scope:p.scope||'',location:p.location||'',
   status:p.status||'Processing',detail:p.detail||'',start:t,last:t,stages:[],results:[],page:p.page,route:p.route,
   recover:p.recover,cancel:p.cancel,retry:p.retry,quiet:p.quiet,done:0,total:0};
  jobs.set(j.id,j);if(j.recover)persist();
  setTimeout(schedule,210);
  j.step=(detail,status='Processing',done=0,total=0)=>{
   if(j.end)return;
   if(detail!==j.detail||status!==j.status)j.stages.push([now()-j.start,detail,status]);
   j.stages=j.stages.slice(-80);Object.assign(j,{detail,status,done,total,last:now()});
   if(now()-t>=200||panel?.open)schedule();
  };
  j.finish=(status='Completed',detail='')=>{
   if(j.end)return;
   const muted=hidden(j),mode=policy(j);
   j.end=now();j.status=status;j.detail=detail||j.detail;j.cancel=null;
   jobs.delete(j.id);
   if(important(j)||j.recover||!j.quiet&&j.end-t>200||j.end-t>5000){
    past.unshift(snapshot(j));
    if(j.retry&&(important(j)||status==='Paused'))retries.set(j.id,j.retry);
    persist();
    for(const id of retries.keys())if(!past.some(x=>x.id===id))retries.delete(id);
   }
   if((important(j)||!muted&&(mode==='notify'||j.notify))&&!j.quiet){
    const message=j.title+' · '+status;
    if(hooks.note){
      const detail=window.LayaGuidance?.options(j.detail).length?j.detail:'';
      hooks.note(detail?message+' · '+detail:message,j.location,j.scope,j.guides);
     }
    else{
     const notice=D.createElement('div');notice.className='la-peek la-note';notice.setAttribute('role','status');notice.textContent=message;
     D.querySelector('.la-note')?.remove();D.body.append(notice);setTimeout(()=>notice.remove(),5000);
    }
    if(options.vibrate&&navigator.vibrate)try{navigator.vibrate(55)}catch{}
   }
   schedule();
  };
  return j;
 }
 async function track(title,fn,p={}){
  const j=start(title,p);
  try{const result=await fn(j);j.finish();return result}
  catch(err){j.finish(err.name==='AbortError'||/^Cancelled/.test(err.message)?'Cancelled':'Failed',p.recover?'Check the resulting state before repeating this action.':'Open the page for details.');throw err}
 }
 const seconds=j=>duration((j.end||now())-j.start);
 function entry(j){
  const running=!j.end;
  const time=seconds(j),id=esc(j.id);
  const notice=running&&now()-j.last>15000?'Waiting for a response · '+duration(now()-j.last):'';
  const totals=j.total?'<progress max="'+j.total+'" value="'+j.done+'"></progress>':'';
  const tags=hidden(j)?' · Hidden':'';
  return '<details class="la-task" data-job="'+id+'"><summary><span><strong>'+esc(j.title)+'</strong><small>'+
   esc([j.location,j.detail].filter(Boolean).join(' · '))+'</small></span><span class="la-state '+(important(j)?'warn':running?'live':'')+'">'+esc(j.status+tags)+'</span></summary>'+totals+(window.LayaGuidance?.markup(j.detail,j.scope,j.guides)||'')+
   '<div class="la-inner"><small>Started '+clock(j.start)+' · <span data-elapsed>'+time+'</span></small><small data-delay>'+esc(notice)+'</small>'+
   '<div class="la-commands">'+(j.route&&hooks.visit?button('open','Open page'):'')+
   (running&&j.cancel?button('cancel','Stop after current step'):'')+(retries.has(j.id)?button('retry','Retry check'):'')+
   (running?button('hide',j.hide?'Show this task':'Hide this run'):'')+
   (running?button('notify',j.notify?'Clear completion alert':'Notify on completion'):'')+'</div>'+
   '<details class="la-settings"><summary>Visibility &amp; reminders</summary><small>Applies to '+esc(j.type)+'. Hiding keeps the work running. Failures stay available.</small>'+
   '<div class="la-commands">'+button('15','15 min')+button('60','1 hour')+button('tomorrow','Tomorrow')+button('mute','Mute this type')+
   (j.scope?button('repo','Mute this repository'):'')+button('failures','Failures only')+button('always','Always notify')+button('reset','Show normally')+'</div></details>'+
   '<details class="la-settings"><summary>Details · '+(j.results?.length||j.stages.length)+' entries</summary>'+
   (j.results||[]).map(x=>'<p>'+esc(x)+'</p>').join('')+
   j.stages.map(([ms,name,state])=>'<small>+'+duration(ms)+' · '+esc(state)+' · '+esc(name)+'</small>').join('')+
   (j.end?'<small>Finished '+clock(j.end)+'</small>':'')+(hooks.developer?.()?'<small>Task '+id+' · '+((j.end||now())-j.start)+' ms</small>':'')+
   button('copy','Copy timings')+'</details></div></details>';
 }
 function render(){
  if(!panel?.open)return;
  const ids=Array.from(panel.querySelectorAll('details[open]'),n=>n.dataset.job||n.id||n.closest('[data-job]').dataset.job+n.querySelector('summary').textContent.split(' · ')[0]);
  const list=active(),on=list.filter(j=>!hidden(j)),off=list.filter(hidden),old=past.slice();
  const scroll=panel.scrollTop,focus=D.activeElement;
  const action=focus?.dataset.activity,job=focus?.closest('[data-job]')?.dataset.job;
  if(grouping)old.sort((x,y)=>x.location.localeCompare(y.location));
  let group=null;
  const saved=Object.entries(rules).filter(([id,r])=>!r.until||r.until>now());
  panel.querySelector('.la-body').innerHTML='<h3>In progress · '+on.length+'</h3>'+
   (on.map(entry).join('')||'<small>No visible tasks running.</small>')+
   (off.length?'<details id="la-hidden"><summary>Hidden tasks · '+off.length+'</summary>'+off.map(entry).join('')+'</details>':'')+
   '<details id="la-rules"><summary>Muted activities &amp; preferences · '+saved.length+'</summary>'+
   (saved.map(([key,r],i)=>'<div class="la-rule"><span>'+esc(r.name)+' · '+esc(r.until?'Until '+new Date(r.until).toLocaleString():r.mode)+'</span>'+button('restore-'+i,'Reset')+'</div>').join('')||'<small>No custom rules.</small>')+
   '<div class="la-commands">'+button('group',grouping?'Sort by time':'Group by repository')+button('retention','History · '+options.days+' day'+(options.days===1?'':'s'))+
   (navigator.vibrate?button('vibrate','Vibration · '+(options.vibrate?'on':'off')):'')+
   (hooks.developer?.()?button('export','Export timings')+button('overflow','Highlight layout issues'):'')+'</div>'+
   '<small>History stays in this tab, up to 80 tasks. Tap history to cycle through 1, 3 and 7 days.</small></details>'+
   '<h3>Recent · '+old.length+'</h3>'+old.map(j=>{
     const heading=grouping&&group!==j.location?'<h4>'+esc(j.location||'General')+'</h4>':'';
     group=j.location;return heading+entry(j);
   }).join('')+'<div class="la-commands">'+(retries.size?button('again','Retry failed checks'):'')+button('clear','Clear history')+'</div>';
  panel.saved=saved;
  for(const n of panel.querySelectorAll('details')){
   const ref=n.dataset.job||n.id||n.closest('[data-job]').dataset.job+n.querySelector('summary').textContent.split(' · ')[0];
   n.open=ids.includes(ref);
  }
  if(action)Array.from(panel.querySelectorAll('[data-activity]')).find(x=>x.dataset.activity===action&&x.closest('[data-job]')?.dataset.job===job)?.focus({preventScroll:true});
  panel.scrollTop=scroll;
 }
 function timings(list){
   return JSON.stringify(list.map(j=>({type:j.type,status:j.status,started:new Date(j.start).toISOString(),
      ms:(j.end||now())-j.start,steps:j.stages.map(([ms,label,state])=>({ms,state}))})),null,2);
 }
 function open(settings=false){
  if(!panel){
   panel=D.createElement('dialog');panel.className='la-activity';panel.setAttribute('aria-label','Activity');
   panel.innerHTML='<header><h2>Activity</h2>'+button('close','Done')+'</header><div class="la-body"></div><small role="status"></small>';
   D.body.append(panel);
   panel.onclick=async e=>{
    const b=e.target.closest('[data-activity]');if(!b)return;
    const a=b.dataset.activity,id=b.closest('[data-job]')?.dataset.job,j=jobs.get(id)||past.find(x=>x.id===id);
    const tell=text=>panel.querySelector('[role=status]').textContent=text;
    try{
     if(a==='close')return panel.close();
     if(a==='open'){panel.close();return hooks.visit(j)}
     if(a==='group')grouping=!grouping;
     if(a==='clear'){past=[];retries.clear();persist()}
     if(a==='vibrate')options.vibrate=!options.vibrate;
     if(a==='retention'){options.days=({1:3,3:7,7:1})[options.days]||1;persist()}
     if(a==='overflow'){
      panel.close();
      D.querySelectorAll('.la-overflow').forEach(x=>x.classList.remove('la-overflow'));
      D.querySelectorAll('button,.row,.card,.badge,summary,h2').forEach(x=>{
       if(x.offsetWidth&&(x.scrollWidth>x.clientWidth+2||x.offsetHeight>84&&x.tagName==='BUTTON'&&x.offsetWidth<85)){
        x.classList.add('la-overflow');setTimeout(()=>x.classList.remove('la-overflow'),15000);
       }
      });return;
     }
     if(a==='copy'){await navigator.clipboard.writeText(timings([j]));tell('Timings copied.')}
     if(a==='export'){
      const link=D.createElement('a');link.download='Layaider-timings.json';
      link.href=URL.createObjectURL(new Blob([timings([...active(),...past])],{type:'application/json'}));
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
     }
     if(a==='again'||a==='retry'){
      const pending=a==='again'?[...new Set(retries.values())]:[retries.get(id)];
      if(a==='again')retries.clear();else retries.delete(id);
      panel.close();for(const retry of pending)if(retry)await retry();return;
     }
     if(a.startsWith('restore-'))delete rules[panel.saved[+a.split('-')[1]][0]];
     if(j){
      const type=ruleID(j,'type'),repo=ruleID(j,'repository');
      if(a==='cancel'&&j.cancel)j.cancel();
      if(a==='hide')j.hide=!j.hide;
      if(a==='notify')j.notify=!j.notify;
      if(a==='repo')rules[repo]={mode:'mute',name:j.location};
      if(a==='reset'){delete rules[type];delete rules[repo];j.hide=false}
      if(['always','failures','mute'].includes(a))rules[type]={mode:a==='always'?'notify':a,name:j.type};
      if(['15','60','tomorrow'].includes(a)){
       const d=new Date();d.setHours(24,0,0,0);
       rules[type]={mode:'snooze',name:j.type,until:a==='tomorrow'?+d:now()+Number(a)*60000};
      }
     }
     store('options',options);store('rules',rules);render();paint();
    }catch{tell('Unable to complete this action. Check permissions or try again.')}
   };
  }
  if(preview)preview.hidden=true;
  if(!panel.open)panel.showModal();panel.querySelector('[role=status]').textContent='';
  store('seen',now(),true);render();paint();
  if(settings)panel.querySelector('#la-rules').open=true;
 }
 D.addEventListener('click',e=>{if(e.target.closest('.la-pulse')){e.preventDefault();open()}},true);
 D.addEventListener('pointerover',e=>{
  const b=e.target.closest('.la-pulse');if(!b||e.pointerType!=='mouse'||panel?.open)return;
  if(!preview){preview=D.createElement('aside');preview.className='la-peek';D.body.append(preview)}
  preview.hidden=false;preview.style.top=(b.getBoundingClientRect().bottom+6)+'px';paint();
  b.onpointerleave=()=>preview.hidden=true;
 });
 setInterval(()=>{
   if(D.hidden)return;
   if(active().length)paint();
   if(panel?.open){
    for(const j of active()){
     const row=panel.querySelector('[data-job="'+j.id+'"]');
     if(!row)continue;
     row.querySelector('[data-elapsed]').textContent=seconds(j);
     if(now()-j.last>15000)row.querySelector('[data-delay]').textContent='Waiting for a response · '+duration(now()-j.last);
    }
   }
 },1000);
 D.addEventListener('DOMContentLoaded',mount);
 return {interrupted:previous.length>0,open,mount,start,track,paint,configure:opts=>hooks=opts,active};
})();
