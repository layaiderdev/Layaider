// Served only by the desktop launcher, including inside the paired Chrome app.
(() => {
  'use strict';
  const desk=document.documentElement.hasAttribute('data-desk');
  const panel = document.createElement('section');
  panel.className = 'harbour-card desktop-server';
  panel.innerHTML = '<div><h2>Desktop server</h2><p role="status">Checking server…</p></div>' +
    '<div class="desktop-actions"><button data-control="panel" hidden>Show server controls</button>' +
    '<button data-control="restart">Restart server</button>' +
    '<button data-control="stop">Stop server</button><a href="layaider://wake" hidden>Start server</a></div>';
  if(!desk)document.querySelector('[data-page="status"] .hla-grid').before(panel);
  else panel.className='card desktop-server';
  const status = panel.querySelector('p');
  const buttons = panel.querySelectorAll('button');
  const showPanel = panel.querySelector('[data-control="panel"]');
  const wake = panel.querySelector('a');
  const embedded = window.parent !== window;
  const inform = type => {
    if (embedded) parent.postMessage({type}, 'https://layaiderdev.github.io');
  };
  let busy = false, currentBoot,releaseJob;
  function controls(enabled) {
    buttons.forEach(button => { button.disabled = !enabled; });
    wake.hidden = enabled || busy;
    if (!enabled && !busy) showPanel.hidden = true;
  }
  async function info() {
    const response = await fetch('/desktop/info', {cache:'no-store', signal:AbortSignal.timeout(2500)});
    if (!response.ok) throw Error('Unable to check the desktop server.');
    return response.json();
  }
  async function refresh() {
    if (busy || document.hidden) return;
    try {
      const data = await info();
      if (busy) return;
      if (currentBoot && data.boot !== currentBoot) {
        if (embedded) inform('layaider-restarted');
        else location.reload();
        return;
      }
      const first=currentBoot===undefined;
      currentBoot = data.boot;
      if(first&&!new URLSearchParams(location.search).has('windowsUpdates'))daily(data.version);
      const u=data.updater;
      if(u?.total&&install.disabled&&releaseJob){
        const elapsed=Date.now()-releaseJob.start;
        const eta=u.done>0&&u.done<u.total&&elapsed>2000?' · about '+Math.ceil(elapsed*(u.total-u.done)/u.done/1000)+'s left':'';
        releaseJob.step('Downloading installer · '+Math.min(100,Math.floor(u.done*100/u.total))+'%'+eta,'Processing',u.done,u.total);
      }
      if(u?.total&&install.disabled)note.textContent=u.phase+' · '+Math.min(100,Math.floor(u.done*100/u.total))+'% · '+(u.total/1048576).toFixed(1)+' MB';
      showPanel.hidden = !data.panel;
      const minutes = Math.floor(data.uptime / 60);
      const up = minutes ? minutes + ' min' : data.uptime + ' sec';
      status.textContent = 'Running · ' + data.address + ' · Up ' + up;
      controls(true);
    } catch {
      if (busy) return;
      status.textContent = 'Server offline. Start it again from the Layaider shortcut.';
      controls(false);
    }
  }
  async function change(action, data) {
    if (busy) return;
    busy = true;
    controls(false);
    window.plannedRestart = true;
    const stopping = action === 'stop';
    status.textContent = stopping ? 'Stopping server…' : 'Restarting server…';
    try {
      const response = await fetch('/desktop/' + action, {
        method:'POST', cache:'no-store', signal:AbortSignal.timeout(5000),
        headers:{'X-Desktop-Boot':String(data.boot),'X-End-Aider':data.aider ? 'yes' : 'no'}
      });
      if (!response.ok) throw Error((await response.json()).error);
      for (let i = 0; i < 40; i++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        let next;
        try { next = await info(); } catch {}
        if (next && next.boot !== data.boot) {
          if (embedded) inform('layaider-restarted');
          else location.reload();
          return;
        }
        if (!next && stopping) {
          busy = false;
          controls(false);
          status.textContent = 'Server stopped. Open Layaider to start it again.';
          inform('layaider-stopped');
          return;
        }
      }
      throw Error('Could not confirm the change. Check Desktop setup.');
    } catch (error) {
      window.plannedRestart = false;
      busy = false;
      controls(true);
      status.textContent = error.message;
    }
  }
  async function confirmAction(action) {
    if (busy) return;
    try {
      const data = await info();
      if (currentBoot && currentBoot !== data.boot) return refresh();
      const label = action === 'stop' ? 'Stop server' : 'Restart server';
      const ask=window.lkConfirm||(opts=>{if(confirm(opts.heading+'\n\n'+opts.detail))opts.onConfirm()});
      ask({
        heading:label + '?', confirmLabel:label, danger:data.aider || action === 'stop',
        detail:(data.aider ? 'This will end the running Aider session. ' : '') +
          (action === 'stop' ? 'The server will close for all dashboard windows.' :
            'All dashboard windows will briefly disconnect.'),
        onConfirm:() => change(action, data)
      });
    } catch {
      status.textContent = 'Cannot reach the desktop server.';
      controls(false);
    }
  }
  async function openPanel() {
    if (busy || !currentBoot) return;
    try {
      const response = await fetch('/desktop/panel', {
        method:'POST', cache:'no-store', signal:AbortSignal.timeout(5000),
        headers:{'X-Desktop-Boot':String(currentBoot)}
      });
      if (!response.ok) throw Error();
    } catch {
      status.textContent = 'Could not open server controls. Try the Layaider icon in the system tray.';
    }
  }
  buttons.forEach(button => {
    button.onclick = button === showPanel ? openPanel : () => confirmAction(button.dataset.control);
  });
  const release=document.createElement('section');
  release.className=panel.className;
  release.innerHTML='<div><h2>Windows updates</h2><p role="status">Stable releases only · unsigned installer</p><label><input type="checkbox"> Check daily while open</label></div><div class="desktop-actions"><button>Check now</button><button hidden>Review and install</button></div>';
  if(!desk)panel.after(release);
  const [check,install]=release.querySelectorAll('button'), auto=release.querySelector('input'), note=release.querySelector('p');
  const shortcut=document.createElement('a');
  shortcut.className='nav-item';
  shortcut.href='#status';shortcut.textContent='Windows updates';
  shortcut.onclick=()=>setTimeout(()=>release.scrollIntoView({block:'center'}),120);
  if(!desk)document.querySelector('.hla-nav').prepend(shortcut);
  const downloads=document.createElement('a');
  downloads.className='clink';downloads.href='https://github.com/layaiderdev/Layaider/releases/latest';
  downloads.target='_blank';downloads.rel='noopener noreferrer';downloads.textContent='Stable downloads';
  install.after(downloads);
  if(!embedded){
    const link=document.createElement('a');
    link.className='clink';link.href='https://layaiderdev.github.io/Layaider/';link.target='_blank';link.rel='noopener noreferrer';
    link.textContent='Install the Chrome dashboard';
    panel.querySelector('.desktop-actions').append(link);
  }
  const pref='layaider.stable';
  let latest,localPath='';
  if(desk){
    const local=document.createElement('details');
    local.innerHTML='<summary>Review a local installer</summary><small id="updateVersion"></small><label for="updatePath">Local installer</label><input id="updatePath"><div class="desktop-actions"><button id="updateLocal"></button><button id="updateGithub"></button><button hidden id="updateApply"></button></div><small id="updateResult"></small>';
    release.append(local);
    function mount(){
      const host=document.getElementById('windowsHost'),slot=document.getElementById('windowsUpdate');
      if(host)host.replaceChildren(panel);
      if(slot)slot.replaceChildren(release);
    }
    document.addEventListener('desk-render',mount);mount();
  }
  const find=id=>desk?release.querySelector('#'+id):document.getElementById(id);
  const mirror=find('updateResult'),path=find('updatePath');
  const installed=find('updateVersion'),buttons2=['updateLocal','updateGithub','updateApply'].map(find);
  path.previousElementSibling.textContent='Optional local installer · official Windows EXE for the newest release';
  path.placeholder='C:\\Downloads\\Layaider-Windows-x64-v….exe';
  buttons2[0].textContent='Check local EXE';buttons2[1].textContent='Check GitHub';
  buttons2[2].textContent='Review and install';
  const key='windows:'+location.origin;
  function mark(){
    const show=latest?.newer&&!LayaFlags.muted(key,'Updates',latest.tag);
    shortcut.textContent='Windows updates';
    if(desk){
      window.windowsUpdateTag=latest?.newer?latest.tag:'';
      document.dispatchEvent(new Event('windows-version'));
    }
    if(show){const n=document.createElement('b');n.className='attention-count';n.textContent='1';shortcut.append(n)}
  }
  const manage=()=>LayaFlags.manage(key,'Windows',['Updates'],mark,latest?.newer?latest.tag:'');
  for(const node of [check,buttons2[1]]){
    const b=document.createElement('button');b.className='clink';b.textContent='Reminders';b.onclick=manage;node.after(b);
  }
  new MutationObserver(()=>{mirror.textContent=note.textContent}).observe(note,{childList:true,subtree:true,characterData:true});
  info().then(s=>{installed.textContent='Windows x64 · v'+s.version}).catch(()=>{installed.textContent='Windows · server unreachable'});
  buttons2[0].onclick=()=>{const p=path.value.trim().replace(/^"|"$/g,'');if(!/^[a-z]:[\\/].+\.exe$/i.test(p)){mirror.textContent='Enter a local drive path to the Windows EXE. Source ZIPs and folders are for Python service installations.';LayaGuidance.local(mirror,[['Installer path',path]]);path.focus();return}stable(false,p)};
  buttons2[1].onclick=()=>stable(false);
  buttons2[2].onclick=()=>stable(true);
  path.oninput=()=>{buttons2[2].hidden=true;install.hidden=true;localPath=''};
  setInterval(mark,60000);
  auto.checked=localStorage.getItem(pref)!=='off';
  async function stable(apply,local='',automatic=false){
    if(check.disabled)return;
    if(!apply)localPath=local;
    if(apply&&(!latest||!confirm('Update Layaider from '+latest.current+' to '+latest.tag+'?\n\n'+(localPath?'Copy '+localPath+' · ':'Download ')+(latest.size/1048576).toFixed(1)+' MB and verify SHA-256 against GitHub. Windows will ask you to run the unsigned installer. Finish your work first. Setup stops the server and can reopen it with your saved settings.\n\n'+latest.checksum)))return;
    releaseJob=window.LayaActivity?.start(apply?'Windows update':'Checking Windows release',{page:true,recover:apply});
    note.textContent=apply?'Downloading and verifying…':'Checking GitHub…';
    check.disabled=install.disabled=path.disabled=true;buttons2.forEach(b=>b.disabled=true);
    try{
      const data=await info();
      const r=await fetch(apply?'/desktop/upgrade':'/desktop/release',{method:'POST',headers:{'X-Release-Check':automatic?'auto':'manual','X-Desktop-Boot':String(data.boot),'X-Local-Installer':apply?encodeURIComponent(localPath):'','X-Install-Version':apply?latest.tag:'','X-Install-Checksum':apply?latest.checksum:''}});
      const out=await r.json();
      if(!r.ok)throw Error(out.error);
      if(apply){note.textContent='Complete setup in Windows. Leave Open Layaider checked to restart. If cancelled, use Check now to retry.';LayaGuidance.local(note,[['Check now',check]]);install.hidden=true;shortcut.textContent='Windows updates';localStorage.removeItem(pref+'.checked');return;}
      displayRelease(out);
      localStorage.setItem(pref+'.checked',JSON.stringify({time:out.checkedAt||Date.now(),tag:out.tag,newer:out.newer,boot:data.boot,result:out}));
    }catch(e){releaseJob?.finish('Failed');install.hidden=true;shortcut.textContent='Windows updates';note.textContent=(e.message||'Could not check releases.')+' Use Check now to retry.';LayaGuidance.local(note,[['Check now',check]]);}
    finally{releaseJob?.finish('Completed',apply?'Installer opened. Finish setup in Windows.':'Release checked');releaseJob=null;check.disabled=install.disabled=path.disabled=false;buttons2.forEach(b=>b.disabled=false);buttons2[2].hidden=install.hidden;mark()}
  }
  check.onclick=()=>stable(false);install.onclick=()=>stable(true);
  function displayRelease(out){
    latest=out;
    note.textContent=out.newer?out.current+' → '+out.tag+' available · '+(out.size/1048576).toFixed(1)+' MB · unsigned installer':'Installed '+out.current+' · latest stable '+out.tag;
    if(localPath&&out.newer)note.textContent+=' · '+localPath+' will be checked against GitHub SHA-256 before launch.';
    shortcut.textContent=out.newer?'Update to '+out.tag:'Windows updates';
    downloads.href='https://github.com/layaiderdev/Layaider/releases/tag/'+encodeURIComponent(out.tag);
    downloads.textContent='Release notes';
    install.hidden=buttons2[2].hidden=!out.newer;
    mark();
  }
  let installedVersion='';
  function daily(version){
    if(typeof version==='string')installedVersion='v'+version;
    if(currentBoot===undefined||localPath||!auto.checked||check.disabled||document.hidden)return;
    let previous;
    try{previous=JSON.parse(localStorage.getItem(pref+'.checked'));}catch{}
    const age=Date.now()-previous?.time;
    if(!(age>=0&&age<86400000)||!previous.result||previous.result.current!==installedVersion){
      stable(false,'',true);return;
    }
    displayRelease(previous.result);
    note.textContent+=' · checked '+new Date(previous.time).toLocaleString();
  }
  if(new URLSearchParams(location.search).has('windowsUpdates')){
    if(!desk){location.hash='status';shortcut.onclick()}
    stable(false);
  }
  auto.onchange=()=>{localStorage.setItem(pref,auto.checked?'on':'off');daily();};
  setInterval(daily,3600000);
  document.addEventListener('visibilitychange',daily);
  window.desktopRestart = () => confirmAction('restart');
  wake.onclick = () => {status.textContent = 'Waiting for Layaider to start…';};
  controls(false);
  refresh();
  setInterval(refresh, 5000);
  document.addEventListener('visibilitychange', refresh);
})();
