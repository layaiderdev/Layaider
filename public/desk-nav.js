/* Shared navigation and read-only capability decisions. No native bridge in server pages. */
(function(){
'use strict';
const items={
  home:['Home','grid'],repos:['Repositories','repo'],files:['Files','folder'],git:['Git','git'],sync:['Sync','sync'],tools:['More','layers'],
  aider:['Aider','spark','aider'],live:['Live','terminal','live'],chathistory:['Chat history','history','chathistory'],
  accounts:['GitHub accounts','link','connections'],servers:['Managed services','server','servers'],system:['System','cpu','system'],
  security:['Security','checked','security'],bashrc:['Bashrc','code','bashrc'],dev:['Developer','activity','dev'],
  serviceSettings:['Server settings','settings','settings'],
  devices:['Trusted devices','security'],
  services:['Layaider servers','sync'],inbox:['Notifications','bell'],settings:['Settings','settings'],updates:['Updates','down'],
  serverGit:['Git tools','git','git'],serverSync:['Sync tools','sync','sync'],serverFiles:['File tools','folder','files'],
  serverRepos:['Server repositories','repo','repos']
};
const main=['home','repos','files','git','sync','tools'];
try{
  const order=JSON.parse(localStorage.getItem('desk.order'));
  if(Array.isArray(order)&&order.length===main.length&&main.every(k=>order.includes(k)))main.splice(0,main.length,...order);
}catch{}
const groups=[['Workspace',main],['Assistant',['aider','live','chathistory']],
  ['Services',['servers','system','security','bashrc','dev','serviceSettings']],
  ['Accounts',['devices','accounts']],['Manage',['services','inbox','updates','settings']]];
const toolKeys=groups[1][1].concat(groups[2][1],['accounts']);
const forRepo=['serverGit','serverSync','serverFiles','chathistory','live'];
const keyFor=tab=>Object.keys(items).find(k=>items[k][2]===tab);
const isTool=k=>Object.prototype.hasOwnProperty.call(items,k)&&!!items[k][2];
const e=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const svg=(k,n=18)=>window.HarbourArt.icon(items[k][1],n);
const describe={
  files:'Browse and edit the selected working copy.',git:'Review and commit changes in the selected working copy.',
  sync:'Compare a working copy with GitHub. Choose a project before connecting its remote.',
  aider:'Set up models, provider keys and launch blueprints. You can configure Aider before starting it.',
  live:'Start a blueprint in a server repository or return to a running Aider session.',
  chathistory:'Read conversations stored with a server checkout. Aider can be stopped.',
  devices:'Approve this account’s devices and inspect encrypted repository reports.',
  accounts:'Manage GitHub profiles across working copies.',
  servers:'Manage and monitor services configured on the connected host.',
  security:'Review the server’s scan scope and authorisations. Opening this page does not start a scan.',
  system:'Inspect resource usage, processes and storage on the connected host.',
  bashrc:'View or edit the server account’s shell startup file. Syntax checks use Bash.',
  dev:'View server diagnostics when developer mode is enabled.',
  serviceSettings:'Manage the running server, its updates and device preferences.',
  serverGit:'Use the full Git controls for the selected server repository.',
  serverSync:'Use the full sync controls for the selected server repository.',
  serverFiles:'Browse, search and manage files on the server.',
  serverRepos:'Manage repository locations and environments on the server.'
};
function state(key,s){
  const c=s.status?.capabilities||{},running=s.status?.aider?.active===true;
  const blocked=(label,reason)=>({open:false,label,reason});
  const open=(label='Available')=>({open:true,label,reason:''});
  if(['git','files','sync'].includes(key)){
    if(!s.working)return blocked('Choose copy','Open a phone or server repository in Repositories first. A phone copy works with the server off.');
    return open();
  }
  if(key==='accounts'&&s.phone)return open('Profiles');
  if(!isTool(key))return open();
  if(!s.enabled)return blocked('Server off','Enable the Layaider connection and start the service on the same device. Your phone projects remain available.');
  if(!s.online)return blocked('Offline','The service did not respond. Check that Layaider is running and that the port matches the one shown at startup.');
  if(!s.compatible||!c.panelVersion)return blocked(s.status?'Update server':'Check status',s.status?
    'Update the Layaider service for direct access to these tabs. Your installed APK and service update separately.':
    'The server responded but its checks are unavailable. Refresh the status before opening this tool.');
  if(key==='dev'&&s.status?.mode!=='dev')return blocked('Dev mode off',s.status?.devSuppressed?
    'Developer mode is suppressed. Enable it in Server settings.':'Turn on developer mode in Server settings on the device running Layaider.');
  if(key==='aider')return open(running?'Running':c.blueprintReady?'Configured':'Set up');
  if(key==='live'&&running)return open('Running');
  if(forRepo.includes(key)){
    if(!s.serverCopy||!s.active)return blocked('Server copy','Select a Server working copy in Repositories. A phone folder cannot be used as a server checkout.');
    if(c.repo===false)return blocked('Check folder','The selected server path is missing or no longer a Git repository. Select another server copy.');
  }
  if(key==='live'){
    if(c.git===false)return blocked('Git missing','The server could not find Git. Make it available in the environment running Layaider.');
    if(!c.windowsSession&&c.tmux===false)return blocked('tmux missing','The server needs tmux to run an Aider session in the background.');
    if(!c.windowsSession&&c.shell===false)return blocked('Shell missing','The session shell configured on this server is unavailable.');
    if(c.blueprintReady===false)return blocked('Set up Aider','Open Aider and prepare a launch blueprint with a model and any credentials its provider needs.');
    if(c.aider===false)return blocked('Check Aider','Aider was not found on the server PATH. Check the session shell if it uses a different PATH.');
    if([c.git,c.tmux,c.shell,c.aider,c.repo,c.blueprintReady].some(x=>x==null))return open('Check setup');
    return open('Ready to start');
  }
  if(key==='bashrc'&&!c.usesBashrc)return blocked('Unavailable','This environment has no active Bash startup file.');
  return open();
}
function checks(key,s){
  const c=s.status?.capabilities||{},live=s.status?.aider?.active;
  const host=[['Layaider service',s.enabled?s.online?'Connected':'Unreachable':'Off',s.enabled&&s.online]];
  if(!s.online||!s.status){
    if(['aider','live','services'].includes(key)){
      host.push(['Git and a server copy','Unchecked'],['Session shell and tmux','Unchecked'],
        ['Aider executable','Unchecked'],['Model and blueprint','Unchecked'],['Provider access','Unchecked']);
    }else if(forRepo.includes(key))host.push(['Server working copy','Unchecked']);
    return host;
  }
  const check=(name,x,ok='Found',no='Missing')=>[name,x==null?'Unknown':x?ok:no,x];
  const result=[...host,check('Shared tabs',!!c.panelVersion,'Available','Update service')];
  if(key==='services'||key==='servers'){
    result.push(check('Termux host',c.termux,'Detected','Not detected'),check('Debian host',c.debian,'Detected','Not detected'));
  }
  if(forRepo.includes(key)||key==='aider'||key==='services'){
    result.push(check('Server Git',c.git),check('Server working copy',s.serverCopy?c.repo:false,'Selected',s.serverCopy?'Unavailable':'Select a copy'));
  }
  if(['services','live','aider'].includes(key)){
    result.push(...(c.windowsSession?[check('Windows session runner',true)]:[check('Session shell',c.shell),check('tmux',c.tmux)]),check('Aider on PATH',c.aider),
      check('Launch blueprint',c.blueprint,'Saved','Not set'),check('Model',c.model,'Selected','Not set'),
      check('Provider access',c.providerKeys,'Configured','Key needed'),check('Usable blueprint',c.blueprintReady,'Ready','Incomplete'),
      check('Aider session',live,'Running','Stopped'));
  }
  if(key==='dev')result.push(check('Developer mode',s.status.mode==='dev','Enabled','Off'));
  if(key==='bashrc')result.push(check('Bash',c.bash),check('Startup file',c.bashrc,'Found','Not created'));
  return result;
}
function roadmap(k){
  if(['aider','live','chathistory'].includes(k))return 'Open Setup to install Aider. Add a model and provider key in Aider, then choose a saved blueprint in Live.';
  if(k==='accounts')return 'Match verified identities and choose connections per copy.';
  return 'Open Setup to configure Termux or Debian, check versions and manage startup.';
}
function details(key,s){
  const explain=state(key,s);
  const basic=!isTool(key)&&key!=='services';
  return '<div class="access-detail"><p>'+e(describe[key]||'Check the environment running the Layaider server.')+'</p>'+
    (explain.reason?'<p class="access-reason">'+e(explain.reason)+'</p>':'')+
    (basic?'':'<dl class="access-list">'+checks(key,s).map(([name,value,ok])=>'<div><dt>'+e(name)+'</dt><dd class="'+(ok===true?'seen':'')+'">'+e(value)+'</dd></div>').join('')+'</dl>'+
    (['services','servers'].includes(key)?'<p>Host checks describe the running service. Debian is optional. The APK cannot inspect other Termux installations.</p>':'')+
    (['services','aider','live'].includes(key)?'<p>'+(s.online&&s.status?
      'Checks use the server environment. They do not contact a model provider or verify a key.':
      'Run Layaider in Termux or an existing Debian environment. To start a session, install Git, tmux and Aider there. Choose a server repository and configure a model, any required key and a blueprint in Aider.')+'</p>':'')+
    '<div class="access-plan"><strong>Setup guide</strong><p>'+e(roadmap(key))+'</p></div>')+'</div>';
}
function render(key,s,current,dock=false,serverPanel=false){
  const a=state(key,s), label=items[key][0],title=dock&&key==='repos'?'Repos':label;
  const hint=!a.open?' · '+a.label+' · Show requirements':'';
  const cls='access-nav'+(key===current?' current':'')+(a.open?'':' unavailable');
  const tag=serverPanel?'a':'button';
  const href=serverPanel?' href="'+(isTool(key)&&a.open?'#'+items[key][2]:'/desk.html#'+key)+'"':' data-go="'+key+'"';
  return '<'+tag+href+' class="'+cls+'" data-route="'+key+'" aria-label="'+e(label+hint)+'" title="'+e(label+hint)+'"'+
    (key===current?' aria-current="page"':'')+'>'+svg(key)+'<span>'+e(title)+'</span>'+
    (!a.open&&!dock?'<i>?</i>':'')+'</'+tag+'>';
}
const sidebar=(s,current,panel=false)=>groups.map(([label,list])=>'<div class="nav-group"><div class="nav-label">'+e(label)+'</div>'+
  list.filter(k=>k!=="bashrc"||s.status?.capabilities?.usesBashrc).map(k=>render(k,s,current,false,panel)).join('')+'</div>').join('');
const dock=(s,current,panel=false)=>main.map(k=>render(k,s,current,true,panel)).join('');
function tiles(list,s){
  return '<div class="access-tiles">'+list.filter(k=>k!=="bashrc"||s.status?.capabilities?.usesBashrc).map(k=>{
    const a=state(k,s);
    return '<button class="access-tile'+(a.open?'':' unavailable')+'" data-go="'+k+'" aria-label="'+e(items[k][0]+' · '+a.label+(a.open?'':' · Show requirements'))+'">'+
      svg(k,21)+'<span><b>'+e(items[k][0])+'</b><small>'+e(a.label)+'</small></span>'+(a.open?'':'<i>?</i>')+'</button>';
  }).join('')+'</div>';
}
// Commands describe intent. Phone and service providers keep their separate validation.
function recommendation(s){
  if(s.operation||s.conflict)return ['resolve','Review conflicts'];
  if(s.unrelated)return ['unrelated','Review separate histories'];
  if(s.embedded)return ['sibling','Clone alongside'];
  if(s.only)return ['local',s.remote?'Sync paused':'Local only'];
  if(!s.remote)return ['setup','Connect GitHub'];
  if(s.moved)return ['fetch','Fetch and compare'];
  if(!s.hasCommits){
    if(s.tracking)return ['populate','Review initial pull'];
    if(s.empty)return ['git',s.pending?'Review first commit':'Add files'];
    return ['fetch','Check destination'];
  }
  if(s.empty)return ['push','Review first push'];
  if(s.ahead==null||s.behind==null)return ['fetch','Fetch and compare'];
  if(s.ahead&&s.behind)return ['reconcile','Reconcile branches'];
  if(s.behind)return s.pending?['safe','Review safe update']:['pull','Review pull'];
  if(s.ahead)return ['push','Review push'];
  return ['current','Up to date at last comparison'];
}
window.DeskNav={recommendation,items,groups,main,toolKeys,isTool,keyFor,forRepo,state,details,sidebar,dock,tiles,roadmap};
})();

/* The service serves its existing tools on loopback. Keep Android privileges in
   the signed page. Return links communicate only a destination, never a command. */
(function(){
'use strict';
if(document.documentElement.hasAttribute('data-desk')||new URLSearchParams(location.search).get('panel')!=='1')return;
const n=window.DeskNav,$=id=>document.getElementById(id);
const requested=n.keyFor(location.hash.slice(1));
const bar=document.querySelector('.bar'),menu=document.createElement('div');
document.body.classList.add('in-panel','panel-loading');
menu.className='hla-nav panel-menu';
$('drawer').insertBefore(menu,$('drawer').querySelector('.hla-foot'));
document.querySelector('.hla-brand a').href='/desk.html#home';
const back=document.createElement('a');
back.href='/desk.html#home';back.className='panel-back';back.setAttribute('aria-label','Dashboard home');
back.innerHTML=HarbourArt.icon('right',20);
bar.insertBefore(back,$('pageTitle'));
const info=document.createElement('button');
info.type='button';info.className='panel-help';info.textContent='?';info.setAttribute('aria-label','Tool requirements');
bar.insertBefore(info,$('qsBtn'));
const dialog=document.createElement('dialog');
dialog.id='panelInfo';dialog.setAttribute('aria-labelledby','accessTitle');document.body.appendChild(dialog);
const indicator=document.createElement('div');
indicator.className='panel-state';indicator.setAttribute('aria-label','Service status');
document.querySelector('.content').prepend(indicator);
const note=document.createElement('div');note.id='panelNote';note.hidden=true;note.setAttribute('role','status');
document.querySelector('.content').prepend(note);
let last=null,available=false,loaded=false,started=false,initial=true,repo='',lastMenu='',lastDock='';
const current=()=>n.keyFor(location.hash.slice(1))||'home';
const model=()=>({enabled:true,online:available,compatible:true,status:last,active:repo,
  serverCopy:!!repo&&available&&repo===last?.activeRepo,working:true});
function requirements(key,reason=''){
  const state=model();
  const helper=key==='live'?'<a href="#aider">Aider setup</a>':'';
  dialog.innerHTML='<h2 id="accessTitle">'+n.items[key][0]+' requirements</h2>'+n.details(key,state)+
    '<footer>'+helper+'<a href="/desk.html#services">Connections</a><button type="button">Close</button></footer>';
  if(reason){
    const p=document.createElement('p');p.className='access-reason';p.textContent=reason;
    dialog.querySelector('h2').after(p);
  }
  dialog.querySelector('footer').onclick=()=>dialog.close();
  if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
}
info.onclick=()=>requirements(current()==='home'?'services':current());
function render(){
  const key=current(),s=model(),html=n.sidebar(s,key,true),buttons=n.dock(s,key,true);
  if(html!==lastMenu){menu.innerHTML=html;lastMenu=html;}
  if(buttons!==lastDock){
    $('dock').querySelectorAll('.access-nav').forEach(el=>el.remove());
    $('dock').insertAdjacentHTML('beforeend',buttons);lastDock=buttons;
  }
  if(!started)return;
  const statusHTML='<a href="/desk.html#services"><i class="'+(available?'up':'')+'"></i>Server '+(available?'on':'offline')+'</a>'+
    '<a href="#aider" data-route="aider"><i class="'+(available&&last?.aider?.active?'up':'')+'"></i>Aider '+(!available?'—':last?.aider?.active?'on':'off')+'</a>'+
    '<button type="button">Requirements</button>';
  if(indicator.innerHTML!==statusHTML){
    indicator.innerHTML=statusHTML;indicator.querySelector('button').onclick=info.onclick;
  }
  const changed=available&&last?.activeRepo!==repo;
  note.hidden=available&&!changed;
  if(!note.hidden)note.innerHTML=(changed?'The server selection changed. ':'Server unreachable. ')+
    '<a href="/desk.html#services">Check connections</a> · <a href="/desk.html#home">Return home</a>';
}
function finish(){
  if(started||!loaded||!last)return;
  started=true;
  document.body.classList.remove('panel-loading');
  if(initial&&requested&&!location.hash){
    const gate=n.state(requested,model());
    if(gate.open||gate.label==='Check Aider'){
      location.replace('#'+n.items[requested][2]);
    }else requirements(requested);
  }
  render();
}
document.addEventListener('click',ev=>{
  const a=ev.target.closest('a');
  if(!a)return;
  initial=false;
  const key=a.dataset.route;
  if(key&&n.isTool(key)&&!n.state(key,model()).open){
    ev.preventDefault();openDrawer(false);requirements(key);return;
  }
  if(a.closest('.panel-menu'))openDrawer(false);
},true);
window.addEventListener('hashchange',()=>{
  initial=false;
  const key=current();
  if(started&&n.isTool(key)&&last&&!n.state(key,model()).open&&n.state(key,model()).label!=='Check Aider')requirements(key);
  render();
});
window.DeskPanel={
  repos(path){repo=path||'';loaded=true;finish();render();},
  status(d){available=!!d;last=d||null;finish();render();},
  page(){render();}
};
setTimeout(()=>{
  if(started)return;
  started=true;document.body.classList.remove('panel-loading');
  if(requested)requirements(requested,'The service did not finish checking access. Reopen the tab after checking the connection.');
  render();
},12000);
render();
})();
