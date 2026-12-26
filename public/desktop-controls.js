// Served only by the desktop launcher, including inside the paired Chrome app.
(() => {
  'use strict';
  const panel = document.createElement('section');
  panel.className = 'harbour-card desktop-server';
  panel.innerHTML = '<div><h2>Desktop server</h2><p role="status">Checking server…</p></div>' +
    '<div class="desktop-actions"><button data-control="panel" hidden>Show server controls</button>' +
    '<button data-control="restart">Restart server</button>' +
    '<button data-control="stop">Stop server</button><a href="layaider://wake" hidden>Start server</a></div>';
  document.querySelector('[data-page="status"] .hla-grid').before(panel);
  const status = panel.querySelector('p');
  const buttons = panel.querySelectorAll('button');
  const showPanel = panel.querySelector('[data-control="panel"]');
  const wake = panel.querySelector('a');
  const embedded = window.parent !== window;
  const inform = type => {
    if (embedded) parent.postMessage({type}, 'https://layaiderdev.github.io');
  };
  let busy = false, currentBoot;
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
      currentBoot = data.boot;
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
      lkConfirm({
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
  window.desktopRestart = () => confirmAction('restart');
  wake.onclick = () => {status.textContent = 'Waiting for Layaider to start…';};
  controls(false);
  refresh();
  setInterval(refresh, 5000);
  document.addEventListener('visibilitychange', refresh);
})();
