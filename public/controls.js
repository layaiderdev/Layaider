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
const status=(d,msg)=>{const p=d.querySelector('[role=status]');p.textContent=msg;p.hidden=!msg};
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
 body.innerHTML=`<div class="lc-bar"><input type=search aria-label="Find repository" placeholder="Find repository or branch">${select('Filter',['All','Pinned','Recent','Review','Sync','Issues','Phone','Server'].map(k=>[k,k]),'All')}</div><div class="lc-scroll"></div><div class="lc-bar">${actions.map(([k,v])=>button(k,v)).join('')}</div>`;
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
function inspect({name,call,refresh,edit,tab='files',file='',ref='',phone=false}){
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
 const diffKind=r=>r.same?'Same':r.before==null?'Right only':r.after==null?'Left only':'Different';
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
 body.innerHTML=tabs();run(load);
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
