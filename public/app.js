// DEV-AWARE: shows the DEV badge and the Developer diagnostics card only when the
// status poll reports mode === 'dev'. Hidden and inert in user mode.

// One-time localStorage key migration: the db_ prefix was renamed to layaider_.
// Runs before any key is read so existing users keep their data. Safe to run
// repeatedly — it only copies when the new key is absent and an old one exists.
(function migrateLocalStorageKeys() {
  try {
    ['cmd_pins', 'live_font', 'settings', 'collapsed', 'fileview'].forEach(function (k) {
      var oldKey = 'db_' + k, newKey = 'layaider_' + k;
      if (localStorage.getItem(newKey) === null) {
        var v = localStorage.getItem(oldKey);
        if (v !== null) localStorage.setItem(newKey, v);
      }
      localStorage.removeItem(oldKey);
    });
  } catch (e) { }
})();

const PAGES = ['status', 'git', 'repos', 'connections', 'sync', 'aider', 'live', 'chathistory', 'files', 'servers', 'bashrc', 'security', 'system', 'dev', 'settings'];
const TITLES = { status:'Overview', git:'Git changes', repos:'Repositories', connections:'Connections', sync:'Sync', aider:'Aider', live:'Live', chathistory:'Chat history', files:'Files', servers:'Servers', bashrc:'Bashrc', security:'Security', system:'System', dev:'Dev', settings:'Settings' };

// Servers-tab state — declared up here so route()/serversStop() (called during
// the initial top-level route()) never dereference it before it's initialized.
var SRV = { timer: null, data: null, addOpen: false, sig: null };

const drawer = document.getElementById('drawer');
const scrim = document.getElementById('scrim');
const menuBtn = document.getElementById('menuBtn');

var _drawerRelease = null;
function openDrawer(open){
  const persistent = matchMedia('(min-width: 761px)').matches;
  if (persistent) open = false;
  document.body.classList.toggle('drawer-visible',open);
  document.getElementById('dockMore').setAttribute('aria-expanded',String(open));
  drawer.classList.toggle('open', open);
  scrim.hidden = !open;
  drawer.setAttribute('aria-hidden', String(!open && !persistent));
  // Keep closed-drawer links out of the tab order (they're off-screen).
  if ('inert' in drawer) drawer.inert = !open && !persistent; else drawer.toggleAttribute('inert', !open && !persistent);
  menuBtn.setAttribute('aria-expanded', String(open));
  // Focus-trap while open; release + restore focus on close.
  if (open) { if (!_drawerRelease && typeof trapFocus === 'function') _drawerRelease = trapFocus(drawer); }
  else if (_drawerRelease) { _drawerRelease(); _drawerRelease = null; }
}
menuBtn.addEventListener('click', () => openDrawer(!drawer.classList.contains('open')));
scrim.addEventListener('click', () => openDrawer(false));
openDrawer(false);

// Unified Escape dispatcher: close the topmost open overlay. Priority order
// matches visual stacking so Esc peels one layer at a time and nothing gets
// "stuck" with no keyboard exit. lkConfirm/lkPrompt own their own Esc, so we
// defer to them when one is present.
function visible(id) { var e = document.getElementById(id); return e && !e.hidden ? e : null; }
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (visible('repoList') && !visible('notifPanel') && !document.querySelector('.lk-confirm-ov')) { visible('repoList').hidden = true; document.getElementById('repoBtn').focus(); return; }
  if (document.querySelector('.lk-confirm-ov')) return;            // confirm/prompt handle their own
  if (visible('qsOverlay')) { qsClose(); return; }                // quick switcher is topmost
  if (document.body.classList.contains('live-zen')) { document.body.classList.remove('live-zen'); if (typeof liveZenViewport === 'function') liveZenViewport(); if (typeof liveZenTrap === 'function') liveZenTrap(false); return; }
  if (visible('docsOverlay')) { closeDocs(); return; }
  if (visible('gitBackdrop')) { closeSheet(); return; }
  var np = document.getElementById('notifPanel');
  if (np && !np.hidden) { notifTogglePanel(false); return; }
  var layer = document.querySelector('.layer:not([hidden])');
  if (layer) { var back = layer.querySelector('.backbtn'); if (back) back.click(); return; }
  if (drawer.classList.contains('open')) openDrawer(false);
});

function route(){
  let page = (location.hash || '#status').slice(1);
  if (!PAGES.includes(page)) page = 'status';
  if(page==='bashrc'&&!window._lastStatus?.capabilities?.usesBashrc)page='status';
  // The Dev page is reachable only in effective dev mode; otherwise fall back.
  if (page === 'dev' && !(window._devState && window._devState.mode === 'dev')) page = 'status';
  document.querySelectorAll('.page').forEach((s) => { s.hidden = s.dataset.page !== page; });
  document.querySelectorAll('.nav-item').forEach((a) => a.classList.toggle('current', a.getAttribute('href') === '#' + page));
  document.getElementById('pageTitle').textContent = TITLES[page];
  Harbour.onPage(page);
  pageControls(page);
  window.DeskPanel?.page();
  if (page === 'git') gitEnter();
  if (page === 'repos') reposEnter();
  if (page === 'connections') connectionsEnter();
  if (page === 'sync') syncEnter();
  if (page === 'files') filesEnter();
  if (page === 'servers') serversEnter(); else serversStop();
  if (page === 'bashrc') bashrcEnter();
  if (page === 'security') securityEnter();
  if (page === 'system') systemEnter();
  if (page === 'dev') devEnter(); else devLeave();
  if (page === 'settings') settingsEnter();
  if (page === 'aider') aiderEnter();
  if (page === 'live') liveEnter(); else { if (typeof liveStreamStop === 'function') liveStreamStop(); document.body.classList.remove('live-zen'); if (typeof liveZenViewport === 'function') liveZenViewport(); if (typeof liveZenTrap === 'function') liveZenTrap(false); }
  if (page === 'chathistory') chatHistoryEnter();
  openDrawer(false);
  if (typeof setStickyOffsets === 'function') setStickyOffsets();  // keep --pin-top current on every page
}
window.addEventListener('hashchange', route);
window.addEventListener('resize', function () { if (typeof setStickyOffsets === 'function') setStickyOffsets(); });

// Shared dev-mode toggle: suppress (with a confirm) when on, enable when
// suppressed. Reused by the header #devToggle and the Settings tab #setDevToggle.
function devToggleAction() {
  var st = window._devState || {};
  const enable=st.mode!=='dev';
  const action=enable?'dev-opt-in':'dev-suppress';
  lkConfirm({
    heading:enable?'Enable developer diagnostics?':'Turn off developer mode?',
    detail:enable?'This service will show local paths, tool versions, redacted settings and request diagnostics to connected dashboards. Use on a trusted device. Git and credential protections stay active.':'Hides diagnostics for all connected dashboards. You can enable them again from Settings.',
    confirmLabel:enable?'Enable locally':'Turn off',
    onConfirm: async()=>{
      const r=await lkApi('system/'+action,{confirm:true},{source:'dev'});
      if(!r)return;
      await poll();
      if(location.hash==='#settings')await settingsEnter();
      if(enable&&window._devState?.mode==='dev')location.hash='dev';
    }
  });
}
(function devToggleWire() {
  var dt = document.getElementById('devToggle');
  if (!dt) return;
  dt.addEventListener('click', devToggleAction);
})();

// Canonical duration formatter — null-safe, shows every non-zero unit down to
// minutes (e.g. "2d 3h 15m"). Shared by the Status card, System tab, Servers
// list and the aider uptime line (the old fmtDur near-duplicate was removed).
function dur(s) { if (s == null) return '—'; var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (d ? d + 'd ' : '') + (h ? h + 'h ' : '') + m + 'm'; }
function fmtBytes(b){
  if (b == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (b >= 1024 && i < u.length - 1){ b /= 1024; i++; }
  return `${b.toFixed(b < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

var updatePreview = null;
var updateOriginalPID = null;
var plannedRestart = false;
var outageWarned = false;
async function updateRequest(action, body) {
  try {
    var response = await fetch('/api/update/' + action, {method: 'POST',
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return await response.json();
  } catch (_) { return {ok: false, error: 'The update service did not respond.'}; }
}
async function readUpdateStatus() {
  try {
    return await fetch('/api/update/status', {cache: 'no-store'}).then(function (r) {
      return r.ok ? r.json() : null;
    });
  } catch (_) { return null; }
}
function displayUpdateStatus(status) {
  if (!status) return;
  document.getElementById('updateVersion').textContent = status.version || 'Unknown';
  if (status.message) document.getElementById('updateResult').textContent = status.message;
}
function waitForUpdate(job) {
  plannedRestart = true;
  var deadline = Date.now() + 95000;
  var check = async function () {
    var status = await readUpdateStatus();
    if (status && status.job === job && ['installed', 'rolled-back', 'failed'].includes(status.phase)) {
      plannedRestart = false;
      if (status.phase === 'failed') {
        displayUpdateStatus(status);
        document.getElementById('updateLocal').disabled = false;
        document.getElementById('updateGithub').disabled = false;
      } else location.reload();
      return;
    }
    if (!status && updateOriginalPID) {
      try {
        var ping = await fetch('/api/ping', {cache: 'no-store'}).then(function (r) { return r.json(); });
        if (ping.ok && ping.pid !== updateOriginalPID && !ping.version) { location.reload(); return; }
      } catch (_) {}
    }
    if (Date.now() < deadline) setTimeout(check, 1300);
    else {
      plannedRestart = false;
      document.getElementById('updateResult').textContent =
        'The update has not reported a result. Check its worker log in the Layaider state folder.';
    }
  };
  setTimeout(check, 1000);
}
function wireUpdates() {
  if(document.documentElement.hasAttribute('data-desktop'))return;
  var path = document.getElementById('updatePath');
  var local = document.getElementById('updateLocal');
  var github = document.getElementById('updateGithub');
  var apply = document.getElementById('updateApply');
  var files = document.getElementById('updateFiles');
  var result = document.getElementById('updateResult');
  function busy(on) { local.disabled = github.disabled = apply.disabled = on; }
  async function preview(source) {
    updatePreview = null;
    apply.hidden = files.hidden = true;
    busy(true);
    result.textContent = 'Validating the source and preparing a preview…';
    try {
      var data = await updateRequest('preview', {source: source, path: path.value.trim()});
      if (!data.ok) { result.textContent = data.error; return; }
      updatePreview = data;
      var list = document.getElementById('updateFileList');
      list.replaceChildren();
      data.files.forEach(function (file) {
        var row = document.createElement('li'); row.textContent = file; list.appendChild(row);
      });
      result.textContent = data.files.length + ' file(s) from ' + data.source
        + (data.commit ? ' · ' + data.commit.slice(0, 12) : '');
      files.hidden = apply.hidden = false;
    } finally { busy(false); }
  }
  local.onclick = function () { preview('local'); };
  github.onclick = function () { preview('stable'); };
  path.oninput = function () { updatePreview = null; apply.hidden = files.hidden = true; };
  apply.onclick = function () {
    var reviewed = updatePreview;
    if (!reviewed) return;
    lkConfirm({heading: 'Install and restart Layaider?', confirmLabel: 'Install and restart',
      detail: reviewed.source + ' · ' + reviewed.files.length + ' file(s). The dashboard will reconnect when the update finishes.',
      onConfirm: async function () {
        busy(true);
        plannedRestart = true;
        var started = await updateRequest('apply', {job: reviewed.job});
        if (started.ok) waitForUpdate(reviewed.job);
        else {
          plannedRestart = false;
          result.textContent = started.error;
          busy(false);
        }
      }});
  };
  readUpdateStatus().then(function (status) {
    displayUpdateStatus(status);
    if (!status) return;
    document.getElementById('updateVersion').textContent=status.environment+' · v'+status.version;
    updateOriginalPID = status.pid;
    if (['queued', 'installing', 'recovering'].includes(status.phase)) {
      busy(true); waitForUpdate(status.job);
    }
  });
}
function announceLastUpdate() {
  readUpdateStatus().then(function (status) {
    if (!status || !status.job || !['installed', 'rolled-back', 'failed'].includes(status.phase)) return;
    try {
      var key = status.job + ':' + status.phase;
      if (sessionStorage.getItem('layaiderUpdateSeen') === key) return;
      sessionStorage.setItem('layaiderUpdateSeen', key);
    } catch (_) {}
    notify({source: 'updates', level: status.phase === 'installed' ? 'ok' : 'warn', msg: status.message});
  });
}

var repoEpoch = 0, repoRequest = 0, pollRequest = 0, pollCompleted = 0;
async function poll(){
  var epoch = repoEpoch, request = ++pollRequest;
  let d;
  try {
    var statusResponse = await fetch('/api/status', { cache:'no-store' });
    if (!statusResponse.ok) throw new Error('Status request failed');
    d = await statusResponse.json();
    if (!d || typeof d !== 'object') throw new Error('Missing server status');
  }
  catch (e) {
    if (epoch !== repoEpoch || request < pollCompleted) return;
    document.getElementById('updated').textContent = 'Server unreachable';
    document.getElementById('hostLabel').textContent = 'Reconnecting…';
    document.body.classList.add('offline');
    window.DeskPanel?.status(null);
    if (!plannedRestart && !outageWarned) {
      outageWarned = true;
      notify({ msg: 'Server unreachable. Reconnecting…', level: 'warn', source: 'app' });
    }
    return;
  }
  if (epoch !== repoEpoch || request < pollCompleted) return;
  pollCompleted = request;
  // The active selection is shared with other windows connected to this server.
  if (typeof d.activeRepo === 'string' && d.activeRepo !== REPO_CACHE.active) {
    repoChanged(d.activeRepo);
    loadRepos();
  }
  document.body.classList.remove('offline');
  outageWarned = false;

  const aiderOn = !!(d.aider && d.aider.active);
  window._lastAider = d.aider || { active: false, pids: [] };
  document.getElementById('pillAider').className = 'pill' + (aiderOn ? ' active' : '');
  document.body.classList.toggle('aider-active', aiderOn);
  syncLive(d.aider);

  // Persistent dev affordance: shown whenever dev is *available*, even while
  // suppressed, so it can always be switched back on from the UI. Availability
  // is determined by a local opt-in or an existing legacy marker.
  const firstStatus=!window._lastStatus;
  window._lastStatus = d;
  const bash=!!d.capabilities?.usesBashrc;
  document.querySelector('a[href="#bashrc"]').hidden=!bash;
  if(location.hash==='#bashrc'&&!bash)location.hash='status';
  Harbour.status(d);
  window._devState = { available: !!d.devAvailable, suppressed: !!d.devSuppressed, mode: d.mode };
  window.DeskPanel?.status(d);
  var devT = document.getElementById('devToggle');
  if (devT) {
    devT.hidden = !d.devAvailable;
    var on = d.devAvailable && !d.devSuppressed;
    devT.className = 'devtoggle ' + (on ? 'on' : 'off');
    devT.textContent = on ? 'dev: on' : 'dev: off';
    devT.title = on
      ? 'Developer mode is on — turn off diagnostics'
      : 'Developer mode available but suppressed — tap to enable';
  }
  var isDev = (d.mode === 'dev');
  // Dev nav item: visible only in effective dev mode (mirrors how dev surfaces gate).
  var navDev = document.getElementById('navDev');
  if (navDev) navDev.hidden = !isDev;
  if(firstStatus&&((isDev&&location.hash==='#dev')||(bash&&location.hash==='#bashrc')))route();
  window.LayaDiagnostics?.inspect(isDev);
  // If dev mode dropped while parked on the Dev page, route away.
  if (!isDev && location.hash === '#dev') { location.hash = '#status'; }

  var devCard = document.getElementById('devCard');
  if (devCard) {
    devCard.hidden = !isDev;
    if (isDev && d.dev) {
      var dv = d.dev;
      document.getElementById('devKv').innerHTML =
        kvRow('mode', d.mode) + kvRow('install', dv.install || '—') + kvRow('state dir', dv.state_dir || '—')
        + kvRow('workspace', dv.workspace || '—') + kvRow('active repo', dv.active_repo || '—')
        + kvRow('engine', dv.engine || '—');
    }
    if (isDev && window.lkRenderApiLog) window.lkRenderApiLog();
  }
  // Live-update the Dev page poll inspector while it is the open page.
  if (isDev && typeof devOnPoll === 'function') devOnPoll(d);

  const s = d.system || {};
  document.getElementById('sysUptime').textContent = dur(s.uptime);
  document.getElementById('sysLoad').textContent = `${(s.load||[])[0]} (${s.cpus} cpu)`;
  document.getElementById('sysMem').textContent = `${fmtBytes(s.memUsed)} / ${fmtBytes(s.memTotal)}`;
  document.getElementById('sysDisk').textContent = d.disk ? `${fmtBytes(d.disk.used)} / ${fmtBytes(d.disk.total)} (${d.disk.capacity})` : '—';

  const g = d.git || {};
  if (g.repo){
    document.getElementById('gitBranch').textContent = g.branch;
    document.getElementById('gitAB').textContent = (g.ahead == null) ? 'no upstream' : `\u2191${g.ahead} \u2193${g.behind}`;
    document.getElementById('gitChanges').textContent = `${g.staged} staged \u00b7 ${g.modified} mod \u00b7 ${g.untracked} new`;
    document.getElementById('gitLast').textContent = (g.last && g.last.hash) ? `${g.last.hash} ${g.last.subject}` : '—';
  } else {
    document.getElementById('gitBranch').textContent = 'No repository';
    ['gitAB','gitChanges','gitLast'].forEach(id => document.getElementById(id).textContent = '—');
  }

  // Handle dynamic listing under Processes card
  const processList = document.getElementById('processList');
  if (processList) {
    const aiderPids = (d.aider && d.aider.pids) || [];
    processList.innerHTML = `<dt>aider</dt><dd id="procAider">${aiderOn ? ('running' + (aiderPids.length ? ` (pid ${aiderPids.join(', ')})` : '')) : 'idle'}</dd>`;
    
    if (d.servers && d.servers.length) {
      d.servers.forEach(srv => {
        const dt = document.createElement('dt');
        dt.textContent = srv.name.toLowerCase();
        const dd = document.createElement('dd');
        dd.className = 'mono';
        if (srv.up) {
          dd.innerHTML = `<span style="color: var(--ok)">up :${srv.port}</span>`;
        } else {
          dd.innerHTML = `<span style="color: var(--bad)">down</span>`;
        }
        processList.appendChild(dt);
        processList.appendChild(dd);
      });
    }
  }

  // Configurable header pills: one per server that has a colour allocated.
  // hue = which server; bright dot = up, dull dot = down. Label optional.
  const pillWrap = document.getElementById('serverPills');
  if (pillWrap) {
    pillWrap.innerHTML = '';
    (d.serverPills || []).forEach(srv => {
      const pill = document.createElement('span');
      pill.className = 'pill spill' + (srv.up ? ' up' : '');
      pill.dataset.color = srv.color;
      pill.title = srv.name + ' :' + srv.port + (srv.up ? ' · up' : ' · down');
      const dot = document.createElement('span');
      dot.className = 'dot';
      pill.appendChild(dot);
      if (srv.pillLabel) {
        const lab = document.createElement('span');
        lab.className = 'plabel';
        lab.textContent = srv.pillLabel;
        pill.appendChild(lab);
      }
      pillWrap.appendChild(pill);
    });
  }

  const banner = document.getElementById('stubBanner');
  banner.className = '';
  banner.innerHTML = d.git && d.git.repo ? '<a class="clink" href="#git">Review file integrity in Git →</a>' : '';

  document.getElementById('updated').textContent = new Date(d.time).toLocaleTimeString();
}

// Live-stream state must exist before the bootstrap route() below (route() may call
// liveStreamStop() on a non-live cold load).
var LIVE = { es: null, stick: true, buffer: '', offset: 0, view: 'rendered', committedOffset: 0, committedHtml: '', committedBlocks: [], tailOpen: {} };

// Interface settings are available before the first routed view renders.
var SETTINGS = (function () {
  var def = { persistCollapse: true, refresh: 2, treeStickCap: 8, showNotifLog: true };
  try { return Object.assign(def, JSON.parse(localStorage.getItem('layaider_settings') || '{}')); } catch (e) { return def; }
})();
function saveSettings() { try { localStorage.setItem('layaider_settings', JSON.stringify(SETTINGS)); } catch (e) { } }

// Sync state — declared up here (like LIVE) because the bootstrap route() can call
// syncEnter() on a #sync cold load, before the sync section further down executes.
var SYNC = { last: null, lastBr: { local: [], remote: [] }, lastInc: [], lastOut: [],
             showUrl: false, pullMsg: null, pushMsg: null, auths: [] };

// Command-builder state. Pinned commands float to the front; persisted client-side.
var CMD = { pins: [] };
try { CMD.pins = JSON.parse(localStorage.getItem('layaider_cmd_pins') || '[]') || []; } catch (e) { CMD.pins = []; }
function cmdSavePins() { try { localStorage.setItem('layaider_cmd_pins', JSON.stringify(CMD.pins)); } catch (e) { } }

// Live reading/typing chrome: transcript font size (persisted) + which input keys insert into.
var LIVEUI = { font: 14, lastInput: 'liveInput', kbdExpanded: false };
try { var _f = parseInt(localStorage.getItem('layaider_live_font') || '14', 10); if (_f >= 10 && _f <= 24) LIVEUI.font = _f; } catch (e) { }
function liveSaveFont() { try { localStorage.setItem('layaider_live_font', String(LIVEUI.font)); } catch (e) { } }

// DeskPanel retains the requested tool until status and repository initialisation complete.
// A full page load boots on the base page. Deep routes (#chathistory, #git, …)
// are only entered via in-app navigation, which sets up their data correctly;
// reaching them via a cold reload left the dashboard without context. This does
// not touch in-page refresh (the per-page reload buttons), which works fine.
if (location.hash && location.hash !== '#status') {
  history.replaceState(null, '', location.pathname + location.search);
}
// Dev-page state must exist before the first route() — route() calls devLeave()
// on any non-dev page, and `var` hoists the name but not this assignment, so it
// has to run before this top-level route() call (cold-load crash otherwise).
var DEV = { open: false, errors: [], errCap: 100, infoLoaded: false };
route();
poll();
announceLastUpdate();
wireUpdates();
var POLL_TIMER = setInterval(poll, 2000);
if (document.addEventListener) document.addEventListener('click', infoPopupClick);
// Reflect the notification-log setting on the filter (hide history/archived when off).
if (window.notifSetLogEnabled) window.notifSetLogEnabled(SETTINGS.showNotifLog !== false);

// ===== Interface settings (this device) =====
function setPollInterval() {
  clearInterval(POLL_TIMER);
  POLL_TIMER = setInterval(poll, Math.max(1, SETTINGS.refresh || 2) * 1000);
}
if (SETTINGS.refresh && SETTINGS.refresh !== 2) setPollInterval();

async function settingsEnter() {
  var el = document.getElementById('settingsBody');
  if (!el) return;
  if (!el.dataset.loaded) el.innerHTML = '<div class="gmuted">loading…</div>';
  var d = await fetch('/api/settings').then(function (r) { return r.json(); }).catch(function () { return null; });
  el.dataset.loaded = '1';
  el.innerHTML = settingsHTML(d);
  wireSettings();
}
function settingsHTML(d) {
  var iface = '<div class="card"><div class="card-h">Interface</div>'
    + '<label class="set-row"><span>Remember collapsed panels</span><input type="checkbox" id="setPersist"' + (SETTINGS.persistCollapse ? ' checked' : '') + '></label>'
    + '<label class="set-row"><span>Show notification log <i class="opt">history &amp; archived views</i></span><input type="checkbox" id="setNotifLog"' + (SETTINGS.showNotifLog !== false ? ' checked' : '') + '></label>'
    + '<label class="set-row"><span>Show environment labels <i class="opt">env chip + repo tags; auto-on with 2+ environments</i></span><input type="checkbox" id="setEnvInd"' + (envIndicatorOn() ? ' checked' : '') + '></label>'
    + '<label class="set-row"><span>Auto-refresh interval (seconds)</span><input type="number" id="setRefresh" class="hinput set-num" min="1" max="60" value="' + (SETTINGS.refresh || 2) + '"></label>'
    + '<label class="set-row"><span>File tree: pin parent folders after N levels</span><input type="number" id="setTreeCap" class="hinput set-num" min="1" max="30" value="' + (SETTINGS.treeStickCap || 8) + '"></label>'
    + '<label class="set-row"><span>Transcript font size <i class="opt">also on the Live tab</i></span>'
    +   '<span class="set-font"><button type="button" class="clink" id="setFontDn" aria-label="smaller">A−</button>'
    +   '<span class="set-fontval" id="setFontVal">' + (LIVEUI.font) + 'px</span>'
    +   '<button type="button" class="clink" id="setFontUp" aria-label="larger">A+</button></span></label>'
    + '<div class="set-row"><span>Collapsed panels</span><button class="clink" id="setExpandAll">expand all</button></div>'
    + '</div>';
  var devState = window._devState || {};
  var devOn = devState.available && !devState.suppressed;
  var dev = ('<div class="card"><div class="card-h">Developer</div>'
        + '<div class="set-row"><span>Developer mode <i class="opt">dev surfaces &amp; diagnostics</i></span>'
        +   '<button type="button" class="devtoggle ' + (devOn ? 'on' : 'off') + '" id="setDevToggle">' + (devOn ? 'dev: on' : 'dev: off') + '</button></div>'
        + '<p class="gmuted set-note">Optional local diagnostics, layout checks, API activity, tool versions and a support report. Enable only on trusted services.</p>'
        + '</div>');
  var rows = (d && d.paths || []).map(function (p) {
    return '<div class="set-path"><span class="set-plabel">' + esc(p.label) + '</span>'
      + '<span class="mono set-pval' + (p.exists ? '' : ' missing') + '">' + esc(p.path) + '</span></div>';
  }).join('') || '<div class="gmuted">unavailable</div>';
  var storage = '<div class="card"><div class="card-h">Storage &amp; admin</div>'
    + '<p class="gmuted set-note">Where Layaider keeps its files on this device (read-only). Dimmed paths don’t exist yet.</p>'
    + rows
    + '<dl class="kv set-meta">' + kvRow('config version', d && d.configVersion != null ? String(d.configVersion) : '—')
    + kvRow('developer mode', (d && d.dev) ? 'available' : 'off') + '</dl>'
    + '</div>';
  return HarbourColours.cardHTML() + iface + dev + storage;
}
function wireSettings() {
  var p = document.getElementById('setPersist');
  if (p) p.addEventListener('change', function () {
    SETTINGS.persistCollapse = this.checked; saveSettings();
    if (this.checked) saveCollapsed(); else { try { localStorage.removeItem('layaider_collapsed'); } catch (e) { } }
  });
  var rf = document.getElementById('setRefresh');
  if (rf) rf.addEventListener('change', function () { var n = parseInt(this.value, 10); if (n >= 1 && n <= 60) { SETTINGS.refresh = n; saveSettings(); setPollInterval(); } });
  var tc = document.getElementById('setTreeCap');
  if (tc) tc.addEventListener('change', function () { var n = parseInt(this.value, 10); if (n >= 1 && n <= 30) { SETTINGS.treeStickCap = n; saveSettings(); } });
  var nl = document.getElementById('setNotifLog');
  if (nl) nl.addEventListener('change', function () { SETTINGS.showNotifLog = this.checked; saveSettings(); if (window.notifSetLogEnabled) window.notifSetLogEnabled(this.checked); });
  var ei = document.getElementById('setEnvInd');
  if (ei) ei.addEventListener('change', function () { SETTINGS.envIndicator = this.checked; saveSettings(); updateEnvChip(); if (typeof loadRepos === 'function') loadRepos(); });
  HarbourColours.wire();
  var ea = document.getElementById('setExpandAll');
  if (ea) ea.addEventListener('click', function () {
    COLLAPSED.clear(); saveCollapsed();
    document.querySelectorAll('.cpanel.collapsed').forEach(function (x) { x.classList.remove('collapsed'); });
    notify({ msg: 'all panels expanded', level: 'ok', source: 'settings' });
  });
  // Global font-size control: feeds the same applyLiveFont/LIVEUI the Live tab uses,
  // so the transcript size is adjustable outside the Live tab.
  var fontVal = document.getElementById('setFontVal');
  function settingsFontStep(d) {
    liveFontStep(d);                       // persists + applies (clamped 10–24)
    if (fontVal) fontVal.textContent = LIVEUI.font + 'px';
  }
  var fdn = document.getElementById('setFontDn');
  if (fdn) fdn.addEventListener('click', function () { settingsFontStep(-1); });
  var fup = document.getElementById('setFontUp');
  if (fup) fup.addEventListener('click', function () { settingsFontStep(1); });
  // Dev-mode toggle mirrored here (in addition to the header); reuses the shared action.
  var dv = document.getElementById('setDevToggle');
  if (dv) dv.addEventListener('click', devToggleAction);
}

// ===== Collapsible panels (app-wide) =====
// Every card and group panel gets a collapse toggle on its (direct) header;
// expanded by default, state remembered per panel in localStorage. Nesting works
// naturally: collapsing a parent hides its whole subtree (including nested groups),
// and each nested group is independently collapsible when its parent is open. Keys
// are hierarchical (page|Parent>Child) so nested/duplicate labels stay distinct.
// Panels are re-rendered constantly (polling/innerHTML swaps), so the wiring is
// re-applied via a MutationObserver and guarded on the header, not the container,
// so recreated headers get re-wired.
var COLL_PANELS = [
  { sel: '.card', head: '.card-h' },
  { sel: '.srv-section', head: '.card-h' },
  { sel: '.sync-group:not(details)', head: '.synch' },
];
var COLLAPSED = (function () { try { return new Set(SETTINGS.persistCollapse ? JSON.parse(localStorage.getItem('layaider_collapsed') || '[]') : []); } catch (e) { return new Set(); } })();
function saveCollapsed() { if (!SETTINGS.persistCollapse) return; try { localStorage.setItem('layaider_collapsed', JSON.stringify(Array.from(COLLAPSED))); } catch (e) { } }
function collKeyFor(el) {
  var label = el.dataset.cardLabel || '';
  var parent = el.parentElement ? el.parentElement.closest('[data-coll-key]') : null;
  if (parent) return parent.dataset.collKey + '>' + label;        // nested under another panel
  var sec = el.closest('section.page');
  return (sec ? sec.getAttribute('data-page') : 'x') + '|' + label;
}
function applyCollapseState(scope) {
  // Outer panel types first (document order within each) so parents have a
  // data-coll-key before their nested children compute theirs.
  COLL_PANELS.forEach(function (p) {
    (scope || document).querySelectorAll(p.sel).forEach(function (el) {
      var h = el.querySelector(':scope > ' + p.head);
      if (!h) return;
      if (!h.classList.contains('card-h-toggle')) {   // new/recreated header → (re)wire it
        // Only the header's own text (ignore child count/badge spans like "0 to
        // pull") so a changing count doesn't change the key and drop the state.
        var label = Array.prototype.filter.call(h.childNodes, function (n) { return n.nodeType === 3; })
          .map(function (n) { return n.textContent; }).join('').trim().replace(/\s+/g, ' ');
        el.dataset.cardLabel = (label || h.textContent.trim()).slice(0, 48);  // before the chevron
        el.classList.add('cpanel');
        h.classList.add('card-h-toggle');
        h.setAttribute('role', 'button');
        h.insertAdjacentHTML('afterbegin', '<span class="cardchev" aria-hidden="true">▾</span>');
      }
      var key = collKeyFor(el);
      el.dataset.collKey = key;
      el.classList.toggle('collapsed', COLLAPSED.has(key));
      // Nesting depth = number of ancestor panels. Sticky headers stack by depth
      // (each level pins below its parent); nested panels show depth with a left
      // border, not deep indentation. The Sync card is skipped (it has its pin).
      var depth = 0, anc = el.parentElement ? el.parentElement.closest('.cpanel') : null;
      while (anc) { depth++; anc = anc.parentElement ? anc.parentElement.closest('.cpanel') : null; }
      el.dataset.depth = depth;
      el.classList.toggle('cpanel-nested', depth > 0);
      if (el.id !== 'syncStatus') {
        h.classList.add('sticky-h');
        h.style.top = 'calc(var(--pin-top, 112px) + ' + (depth * 33) + 'px)';
      }
    });
  });
}
// Tabs whose groups have their own collapse (history, aider, git changes) just get
// the sticky-header treatment — no second collapse. Headers + their group boxes.
var STICK_CONTAINERS = '.cpanel, .vgroup, .asec, .metasec, .fgroup, .ch-group';
function _stickDepth(box) {
  var d = 0, a = box && box.parentElement ? box.parentElement.closest(STICK_CONTAINERS) : null;
  while (a) { d++; a = a.parentElement ? a.parentElement.closest(STICK_CONTAINERS) : null; }
  return d;
}
function markStickyOnly(scope) {
  (scope || document).querySelectorAll('.vghead, .asec-head, .metahead, .fgroup-h, .ch-grouphead').forEach(function (h) {
    if (h.classList.contains('sticky-h')) return;
    var box = h.closest('.vgroup, .asec, .metasec, .fgroup, .ch-group') || h.parentElement;
    h.classList.add('sticky-h');
    h.style.top = 'calc(var(--pin-top, 112px) + ' + (_stickDepth(box) * 33) + 'px)';
  });
}
// Shrink/raise sticky headers once they pin (rAF-throttled scroll check).
var _stickTick = false;
function refreshStuck() {
  var pinTop = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--pin-top'), 10) || 112;
  var asecStuckH = 0;
  document.querySelectorAll('.sticky-h').forEach(function (h) {
    var panel = h.closest(STICK_CONTAINERS) || h.parentElement;
    if (!panel) return;
    var pr = panel.getBoundingClientRect();
    var stuck = pr.top < pinTop - 0.5 && pr.bottom > pinTop + h.offsetHeight;
    h.classList.toggle('stuck', stuck);
    // aider child sub-headers pin one level below the parent .asec-head; publish
    // the pinned parent's REAL (compacted) height so the child offset tracks it
    // rather than a magic constant — stays correct under font / text-zoom.
    if (stuck && h.classList.contains('asec-head')) asecStuckH = h.offsetHeight;
  });
  if (asecStuckH) document.documentElement.style.setProperty('--asec-stuck-h', asecStuckH + 'px');
}
window.addEventListener('scroll', function () {
  if (_stickTick) return; _stickTick = true;
  requestAnimationFrame(function () { _stickTick = false; refreshStuck(); updateTreeSticky(); });
}, { passive: true });
document.addEventListener('click', function (e) {
  var h = e.target.closest ? e.target.closest('.card-h-toggle') : null;
  if (!h) return;
  // let real controls in the header act (info ⓘ, buttons, links) — but the chevron toggles
  var ctl = e.target.closest('button,a,select,input,textarea');
  var onChev = !!e.target.closest('.cardchev');
  if (ctl && !onChev && !ctl.classList.contains('card-h-toggle')) return;
  var panel = h.parentElement;   // header is a direct child of its panel
  if (!panel) return;
  // Tapping a stuck (pinned) header — not the chevron — scrolls back to its section.
  if (!onChev && h.classList.contains('stuck')) {
    var pinTop = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--pin-top'), 10) || 112;
    window.scrollTo({ top: window.scrollY + panel.getBoundingClientRect().top - pinTop, behavior: 'smooth' });
    return;
  }
  var key = panel.dataset.collKey || collKeyFor(panel);
  var nowCollapsed = !panel.classList.contains('collapsed');
  panel.classList.toggle('collapsed', nowCollapsed);
  if (nowCollapsed) COLLAPSED.add(key); else COLLAPSED.delete(key);
  saveCollapsed();
});
(function observeCollapse() {
  var root = document.querySelector('.content'); if (!root || !window.MutationObserver) return;
  // Re-apply the collapse/sticky wiring in a microtask (before the browser paints)
  // rather than on a debounced timer — otherwise a re-rendered header paints
  // without its chevron for ~60ms, snapping the text left then back when it returns.
  var queued = false;
  var schedule = window.queueMicrotask ? queueMicrotask : function (f) { Promise.resolve().then(f); };
  var mo = new MutationObserver(function () {
    if (queued) return; queued = true;
    schedule(function () { queued = false; applyCollapseState(); markStickyOnly(); });
  });
  mo.observe(root, { childList: true, subtree: true });
  applyCollapseState(); markStickyOnly();
})();
// Wire the static ⓘ buttons that use the INFO_TEXT registry. Scoped per-section
// so we don't hijack the element-id-based data-info popovers (e.g. aider's).
['status', 'git'].forEach(function (p) { var s = document.querySelector('section[data-page="' + p + '"]'); if (s) wireInfoButtons(s); });

// ---- Git tool ----------------------------------------------------------

function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]; }); }
function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }

function reviewSnapshot(report,epoch,gate='') {
  const repo=REPO_CACHE.active;
  return FileReview.open(report, async params=>{
    if(epoch!==repoEpoch)throw Error('Repository changed.');
    const response=await fetch('/api/git/integrity',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...params,expectedRepo:repo})});
    return response.json();
  },{repo,gate,valid:()=>epoch===repoEpoch,changed:()=>{if(epoch===repoEpoch)gitLoadChanges();}});
}

function integrityCard(d,epoch){
  const box=document.getElementById('gitStub');
  box.replaceChildren();
  if(!d?.repo)return;
  const reports=d.reports||[];
  box.innerHTML='<section class="ir-box"><strong>File integrity review</strong>'+
    (reports.length?reports.map((r,i)=>'<div class="ir-line"><div><small>'+esc(FileReview.summary(r))+'</small>'+
    '</div><button type="button" data-snapshot="'+i+'">'+
    (i?'Review staged':'Review working files')+' · '+r.checked+'</button></div>').join(''):
      '<p>'+esc(d.reviewError||'Refresh Git to review these files.')+'</p>')+'</section>';
  if(reports.length&&!reports.some(r=>FileReview.needs(r))){
    const details=document.createElement('details'),label=document.createElement('summary');
    label.textContent='File integrity · no pending warnings';
    details.append(label,box.firstElementChild);box.append(details);
  }
  box.querySelectorAll('button').forEach(b=>b.onclick=()=>reviewSnapshot(reports[+b.dataset.snapshot],epoch));
}

function gitToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'git' }); }

// Delegates to the shared lkApi (423-lock + error notify centralised). Returns
// the parsed json on success, null on lock/error — same contract as before.
async function gitPost(action, body, epoch, source) {
  if (epoch !== repoEpoch) return null;
  var result = await lkApi('git/' + action, Object.assign({}, body, {expectedRepo: REPO_CACHE.active}), {source: source || 'git'});
  return epoch === repoEpoch ? result : null;
}

function attachSlide(track, onConfirm) {
  var knob = track.querySelector('.knob'), hint = track.querySelector('.hint');
  var pointer = null, sx = 0, x = 0;
  function mx() { return Math.max(1, track.clientWidth - knob.offsetWidth - 8); }
  function setX(v) { x = Math.max(0, Math.min(mx(), v)); knob.style.transform = 'translateX(' + x + 'px)'; var p = x / mx(); hint.style.opacity = String(1 - p); track.style.setProperty('--p', p.toFixed(3)); }
  function reset() { knob.style.transition = 'transform .2s'; setX(0); }
  knob.addEventListener('pointerdown', function (e) {
    if (pointer !== null || e.button !== 0) return;
    pointer = e.pointerId;
    try { knob.setPointerCapture(pointer); } catch (_) {}
    sx = e.clientX - x;
    knob.style.transition = 'none';
    e.preventDefault();
  });
  knob.addEventListener('pointermove', function (e) { if (pointer === e.pointerId) setX(e.clientX - sx); });
  function cancel(e) {
    if (pointer !== e.pointerId) return;
    pointer = null;
    reset();
  }
  knob.addEventListener('pointercancel', cancel);
  knob.addEventListener('lostpointercapture', cancel);
  knob.addEventListener('pointerup', function (e) {
    if (pointer !== e.pointerId) return;
    pointer = null;
    knob.style.transition = 'transform .2s';
    if (x >= mx() * 0.92) { setX(mx()); onConfirm(); setTimeout(reset, 500); } else reset();
  });
  // Keyboard path so the slide isn't pointer-only (desktop a11y).
  knob.tabIndex = 0;
  knob.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); knob.style.transition = 'transform .2s'; setX(mx()); onConfirm(); setTimeout(reset, 500); } });
}

var sheetConfirm = null;
var _sheetRelease = null;
function openSheet(op, sub, onConfirm) {
  document.getElementById('sheetOp').textContent = op;
  document.getElementById('sheetSub').textContent = sub;
  sheetConfirm = onConfirm;
  var bd = document.getElementById('gitBackdrop');
  bd.hidden = false;
  var k = document.querySelector('#sheetTrack .knob');
  if (k) setTimeout(function () { try { k.focus(); } catch (_) {} }, 30);
  if (!_sheetRelease && typeof trapFocus === 'function') _sheetRelease = trapFocus(bd);
}
function closeSheet() {
  document.getElementById('gitBackdrop').hidden = true;
  sheetConfirm = null;
  if (_sheetRelease) { _sheetRelease(); _sheetRelease = null; }
}

function renderDiff(text) {
  return text.split('\n').map(function (l) {
    var cls = 'ctx';
    if (l.startsWith('+') && !l.startsWith('+++')) cls = 'add';
    else if (l.startsWith('-') && !l.startsWith('---')) cls = 'del';
    else if (l.startsWith('@@') || l.startsWith('diff ') || l.startsWith('index ') || l.startsWith('+++') || l.startsWith('---')) cls = 'meta';
    return '<div class="dl ' + cls + '">' + (esc(l) || ' ') + '</div>';
  }).join('');
}

function wireRow(unit) {
  var epoch = repoEpoch;
  var kind = unit.dataset.kind, file = decodeURIComponent(unit.dataset.file);
  var stageBtn = unit.querySelector('.stage');
  var fmain = unit.querySelector('.fmain');
  var trash = unit.querySelector('.trash');
  var diffbox = unit.querySelector('.diff');
  var slot = unit.querySelector('.slotline');

  if (stageBtn) stageBtn.addEventListener('click', async function () {
    var r = await gitPost(kind === 'staged' ? 'unstage' : 'stage', { file: file }, epoch);
    if (r) gitLoadChanges();
  });

  // Untracked files get a 3-way decision (leave / commit / ignore) instead of a
  // bare stage checkbox — this is where accidental commits originate. Selections
  // are local until Commit applies them; "ignore" then writes the .gitignore line.
  var seg = unit.querySelector('.seg3');
  if (seg) {
    seg.querySelectorAll('.seg3btn').forEach(function (b) {
      b.addEventListener('click', function () {
        useBatch=false; GITSEL[file] = b.dataset.d;
        seg.querySelectorAll('.seg3btn').forEach(function (x) { x.classList.toggle('on', x === b); });
        updateCommitSummary();
      });
    });
  }

  if (fmain) fmain.addEventListener('click', async function () {
    fmain.classList.toggle('open');
    if (diffbox.hidden) {
      diffbox.hidden = false;
      if (!diffbox.dataset.loaded) {
        diffbox.textContent = 'loading diff…';
        var res = await repoFetch('/api/git/diff?file=' + encodeURIComponent(file) + '&staged=' + (kind === 'staged' ? 1 : 0)).then(function (r) { return r.json(); }).catch(function () { return null; });
        diffbox.innerHTML = (res && res.diff) ? renderDiff(res.diff) : '<div class="gmuted">no diff</div>';
        diffbox.dataset.loaded = '1';
      }
    } else { diffbox.hidden = true; }
  });

  if (trash) {
    trash.addEventListener('click', function () {
      if (!slot.hidden) { slot.hidden = true; slot.innerHTML = ''; return; }
      slot.hidden = false;
      slot.innerHTML = '<div class="track"><div class="fill"></div><span class="hint">slide to discard \u2192</span><div class="knob" role="button" aria-label="Slide to discard">\u2192</div></div>';
      attachSlide(slot.querySelector('.track'), async function () {
        var r = await gitPost('discard', { file: file }, epoch);
        if (r) { gitToast('discarded ' + file, true); gitLoadChanges(); }
      });
    });
  }
}

var useBatch=false, GITSEL = {};      // untracked file -> 'leave' | 'commit' | 'ignore' (local until Commit)

var changeRequest = 0, fileViewRequest = 0, commitRequest = 0;
async function gitLoadChanges() {
  var epoch = repoEpoch, request = ++changeRequest;
  var el = document.getElementById('gitFiles');
  var d = await repoFetch('/api/git/changes?review=1').then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch || request !== changeRequest) return;
  window._gitChanges = d;
  if(d?.repo)window.LayaAttention?.review(REPO_CACHE.active,d);
  const panel=document.getElementById('batchPlan'), details=document.getElementById('reviewFiles');
  panel.replaceChildren();
  const plan=d?.plan;
  useBatch=!!(plan?.files.length && !plan.paused && !d.staged.length && !Object.keys(GITSEL).length && d.reports && plan.token);
  details.hidden=!d?.repo;
  if(plan){
    const count=plan.files.length;
    panel.innerHTML='<strong>'+esc(d.branch)+' · '+(d.staged.length?d.staged.length+' staged':count+' ready to stage')+'</strong>'+
      '<p>'+(plan.paused?'Git operation in progress. Review conflicts before continuing.':d.staged.length?'Only staged files will be committed.': 'New files follow the current .gitignore, including pending edits. Already tracked changes and deletions are included.')+'</p>'+
      (plan.excluded.length?'<details><summary>'+plan.excluded.length+' excluded from quick staging</summary>'+plan.excluded.map(x=>'<p>'+esc(x.file)+' · '+esc(x.reason)+'</p>').join('')+'</details>':'')+
      (count&&!plan.paused&&!d.staged.length&&d.reports?'<button type="button" data-write class="clink">Stage '+count+' eligible files</button>':'');
    const stage=panel.querySelector('button');
    if(stage)stage.onclick=async()=>{stage.disabled=true;await gitPost('stage-reviewed',{token:plan.token},epoch);if(epoch===repoEpoch)gitLoadChanges();};
    details.querySelector('summary').textContent='Review files · '+d.modified.length+' changed · '+d.untracked.length+' new · '+d.staged.length+' staged';
  }else { details.hidden=false; details.open=true; }
  integrityCard(d,epoch);
  if (!d || !d.repo) {
    var canInit = !!(d && d.can_init && d.path);
    el.innerHTML = canInit
      ? '<div class="git-init">This folder isn\'t a git repository yet:'
        + '<div class="mono git-init-path">' + esc(d.path) + '</div>'
        + '<button class="clink git-init-btn" data-write>Initialize git repository here</button>'
        + '<div class="gmuted git-init-alt">Or choose another repo from the bar at the top — or type a path there and hit <b>new</b>.</div></div>'
      : '<div class="gmuted">No repo selected. Choose one from the bar at the top — or type a path there and hit <b>new</b> to create one.</div>';
    var ibtn = el.querySelector('.git-init-btn');
    if (ibtn) ibtn.addEventListener('click', async function () {
      ibtn.disabled = true;
      var r = await lkApi('repo/init', { path: d.path }, { source: 'git' });
      if (r && r.ok) { gitToast('initialized git repository', true); repoSelected(r.active); }
      else ibtn.disabled = false;   // lkApi already surfaced the error
    });
    var cb0 = document.getElementById('commitBtn'); cb0.disabled = true; cb0.textContent = 'Commit';
    var sum0 = document.getElementById('commitSummary'); if (sum0) sum0.hidden = true;
    return;
  }
  // prune decisions for files no longer untracked
  var untrackedSet = {};
  (d.untracked || []).forEach(function (f) { untrackedSet[f] = true; });
  Object.keys(GITSEL).forEach(function (f) { if (!untrackedSet[f]) delete GITSEL[f]; });

  function group(title, arr, kind) {
    if (!arr.length) return '';
    var batch = '';
    if (kind === 'untracked') batch = '<span class="fgroup-batch">all <button class="gbatch" data-ball="leave">leave</button><button class="gbatch g-commit" data-ball="commit">commit</button><button class="gbatch g-ignore" data-ball="ignore">ignore</button></span>';
    else if (kind === 'modified') batch = '<span class="fgroup-batch"><button class="gbatch" data-ballstage="stage">stage all</button></span>';
    else if (kind === 'staged') batch = '<span class="fgroup-batch"><button class="gbatch" data-ballstage="unstage">unstage all</button></span>';
    var hint = kind === 'untracked' ? ' <span class="fgroup-hint">— decide each: leave · commit · ignore</span>' : '';
    var h = '<div class="fgroup"><div class="fgroup-h">' + title + hint + batch + '</div>';
    arr.forEach(function (item) {
      var file = item.file || item;
      var stat = (item.add != null) ? '<span class="stat"><span class="add">+' + item.add + '</span> <span class="del">\u2212' + item.del + '</span></span>' : '';
      if (kind === 'untracked') {
        var sel = GITSEL[file] || (useBatch && plan.files.includes(file)?'commit':'leave');
        var seg = '<div class="seg3" role="group" aria-label="decision">'
          + '<button class="seg3btn' + (sel === 'leave' ? ' on' : '') + '" data-d="leave">leave</button>'
          + '<button class="seg3btn seg3-commit' + (sel === 'commit' ? ' on' : '') + '" data-d="commit">commit</button>'
          + '<button class="seg3btn seg3-ignore' + (sel === 'ignore' ? ' on' : '') + '" data-d="ignore">ignore</button>'
          + '</div>';
        h += '<div class="funit untracked3" data-kind="untracked" data-file="' + encodeURIComponent(file) + '">'
          + '<div class="frow">' + seg
          + '<button class="fmain"><span class="fname">' + esc(file) + '</span>' + stat + '<span class="chev">\u25be</span></button>'
          + '</div><div class="diff" hidden></div>'
          + '</div>';
        return;
      }
      var staged = kind === 'staged';
      h += '<div class="funit" data-kind="' + kind + '" data-file="' + encodeURIComponent(file) + '">'
        + '<div class="frow">'
        + '<button class="stage" role="checkbox" data-write aria-checked="' + staged + '" aria-label="' + (staged ? 'Unstage ' : 'Stage ') + escAttr(file) + '">' + (staged ? '\u2713' : '') + '</button>'
        + '<button class="fmain"><span class="fname">' + esc(file) + '</span>' + stat + '<span class="chev">\u25be</span></button>'
        + '<button class="trash" data-write aria-label="Discard changes">\u2715</button>'
        + '</div>'
        + '<div class="diff" hidden></div><div class="slotline" hidden></div>'
        + '</div>';
    });
    return h + '</div>';
  }
  var html = group('Staged', d.staged, 'staged') + group('Changed', d.modified, 'modified') + group('Untracked', d.untracked.map(function (f) { return { file: f }; }), 'untracked');
  el.innerHTML = html || '<div class="gmuted">clean — nothing to commit</div>';
  el.querySelectorAll('.funit').forEach(wireRow);
  // Batch decisions for the untracked group (client-side until Commit applies them).
  el.querySelectorAll('[data-ball]').forEach(function (b) {
    b.addEventListener('click', function () {
      useBatch=false; var dec = b.dataset.ball;
      (d.untracked || []).forEach(function (f) { GITSEL[f] = dec; });
      el.querySelectorAll('.funit.untracked3').forEach(function (u) {
        u.querySelectorAll('.seg3btn').forEach(function (x) { x.classList.toggle('on', x.dataset.d === dec); });
      });
      updateCommitSummary();
    });
  });
  // Bulk stage / unstage for the tracked groups.
  el.querySelectorAll('[data-ballstage]').forEach(function (b) {
    b.addEventListener('click', async function () {
      var mode = b.dataset.ballstage;
      var files = (mode === 'unstage' ? (d.staged || []) : (d.modified || [])).map(function (x) { return x.file || x; });
      if (!files.length) return;
      b.disabled = true;
      for (var i = 0; i < files.length; i++) { await gitPost(mode === 'unstage' ? 'unstage' : 'stage', { file: files[i] }, epoch); }
      gitLoadChanges();
    });
  });
  updateCommitSummary();
}

// committing N · ignoring N · leaving N — reflects staged + the local untracked decisions
function updateCommitSummary() {
  var d = window._gitChanges;
  var cb = document.getElementById('commitBtn');
  var sum = document.getElementById('commitSummary');
  if (!d || !d.repo) { if (cb) { cb.disabled = true; cb.textContent = 'Commit'; } if (sum) sum.hidden = true; return; }
  var nCommit = 0, nIgnore = 0, nLeave = 0;
  (d.untracked || []).forEach(function (f) {
    var s = GITSEL[f] || 'leave';
    if (s === 'commit') nCommit++; else if (s === 'ignore') nIgnore++; else nLeave++;
  });
  if(!useBatch)document.querySelectorAll('.funit.untracked3').forEach(u=>{
    const choice=GITSEL[decodeURIComponent(u.dataset.file)]||'leave';
    u.querySelectorAll('.seg3btn').forEach(b=>b.classList.toggle('on',b.dataset.d===choice));
  });
  if(useBatch){
    sum.hidden=true;
    cb.disabled=false;
    cb.textContent='Stage & commit '+d.plan.files.length;
    return;
  }
  var willCommit = d.staged.length + nCommit;
  if (sum) {
    if (willCommit || nIgnore || nLeave) {
      sum.hidden = false;
      sum.innerHTML = 'committing <b>' + willCommit + '</b> <span class="cs-sub">(' + d.staged.length + ' staged + ' + nCommit + ' new)</span>'
        + ' · ignoring <b>' + nIgnore + '</b> · leaving <b>' + nLeave + '</b> new';
    } else { sum.hidden = true; }
  }
  if (cb) {
    if (willCommit > 0) { cb.disabled = false; cb.textContent = 'Commit ' + willCommit; }
    else if (nIgnore > 0) { cb.disabled = false; cb.textContent = 'Apply ignore (' + nIgnore + ')'; }
    else { cb.disabled = true; cb.textContent = 'Commit'; }
  }
}


function wireCommit(row) {
  row.addEventListener('click', function () { openCommit(row.dataset.hash); });
}

// ---- drill-in: commit detail ----
function statusBadge(s) {
  var k = s[0];
  var cls = k === 'A' ? 'ok' : k === 'D' ? 'bad' : k === 'R' ? 'warn' : 'mod';
  return '<span class="sbadge ' + cls + '">' + esc(s) + '</span>';
}

function renderCommitDetail(d) {
  var head = '<div class="cdhead"><div class="cdsubj">' + esc(d.subject) + '</div>'
    + '<div class="cdmeta">' + esc(d.short) + ' · ' + esc(d.author) + ' · ' + esc(d.date) + ' (' + esc(d.rel) + ')</div>'
    + (d.tags && d.tags.length ? '<div class="crowmeta">' + d.tags.map(function (t) { return '<span class="ctag">' + esc(t) + '</span>'; }).join(' ') + '</div>' : '')
    + '</div>';
  var summary = '<div class="cdsum"><span class="sumfiles">' + d.stat.files + ' file' + (d.stat.files === 1 ? '' : 's') + ' changed</span>'
    + '<span class="sumadd">+' + d.stat.additions + '</span><span class="sumdel">−' + d.stat.deletions + '</span></div>';
  var bodyhtml = d.body ? '<div class="cdbody">' + esc(d.body).replace(/\n/g, '<br>') + '</div>' : '';
  var files = '<div class="dfiles">' + d.files.map(function (f) {
    var counts = f.binary ? '<span class="fbin">binary</span>'
      : '<span class="sumadd">+' + (f.additions || 0) + '</span><span class="sumdel">−' + (f.deletions || 0) + '</span>';
    var name = f.old ? (esc(f.old) + ' → ' + esc(f.file)) : esc(f.file);
    return '<button class="dfile" data-file="' + encodeURIComponent(f.file) + '">'
      + statusBadge(f.status) + '<span class="dfname">' + name + '</span><span class="dfcounts">' + counts + '</span></button>';
  }).join('') + '</div>';
  var actions = '<div class="cdactions">'
    + '<button class="clink" data-tag data-write>tag this commit</button>'
    + '<button class="clink danger" data-reset data-write>reset to here…</button></div>';
  return head + summary + bodyhtml + files + actions;
}

async function openCommit(hash) {
  var epoch = repoEpoch, request = ++commitRequest;
  var body = document.getElementById('commitBody');
  document.getElementById('commitTitle').textContent = hash;
  body.innerHTML = '<div class="gmuted">loading…</div>';
  document.getElementById('commitLayer').hidden = false;
  var d = await repoFetch('/api/git/commit?hash=' + encodeURIComponent(hash)).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch || request !== commitRequest || !visible('commitLayer')) return;
  if (!d || d.error) { body.innerHTML = '<div class="gmuted">could not load commit</div>'; return; }
  body.innerHTML = renderCommitDetail(d);
  body.querySelectorAll('.dfile').forEach(function (b) {
    b.addEventListener('click', function () { openFile(hash, decodeURIComponent(b.dataset.file)); });
  });
  body.querySelector('[data-reset]').addEventListener('click', function () {
    openSheet('git reset --hard ' + hash,
      'Resets your files and branch to ' + hash + ', dropping any commits after it. A stash checkpoint is taken first; dropped commits stay in the reflog.',
      async function () { var r = await gitPost('reset-hard', { hash: hash }, epoch); if (r) { gitToast('reset to ' + hash, true); closeSheet(); document.getElementById('commitLayer').hidden = true; gitLoadChanges(); gitLoadLog(); } });
  });
  body.querySelector('[data-tag]').addEventListener('click', function () {
    repoDialogClose = lkPrompt({
      heading: 'Tag this commit',
      detail: 'Creating a tag at ' + hash + '.',
      label: 'Tag name',
      placeholder: 'e.g. v1.0.0',
      confirmLabel: 'Create tag',
      required: true,
      onSubmit: async function (name) {
        name = (name || '').trim(); if (!name) return;
        var r = await gitPost('tag', { hash: hash, name: name }, epoch);
        if (r) gitToast('tagged ' + hash, true);
      },
    });
  });
}

// ---- drill-in: file view (Diff + Content modes) ----
var FV = null;

function metaSecHTML(file, meta) {
  var rows = [];
  function row(k, v) { if (v === null || v === undefined || v === '') return; rows.push('<div class="mrow"><span class="mk">' + k + '</span><span class="mv">' + esc(String(v)) + '</span></div>'); }
  row('path', file);
  row('mode', meta.mode);
  row('size', meta.size != null ? meta.size + ' bytes' : null);
  row('lines', meta.lines);
  if (meta.binary) row('binary', 'yes');
  return '<div class="metasec"><button class="metahead"><span class="vgchev">▸</span>file details</button><div class="metabody">' + rows.join('') + '</div></div>';
}

function fvParseAdded(diff) {
  var added = {}, nl = 0, inHunk = false;
  (diff || '').split('\n').forEach(function (l) {
    if (l.slice(0, 2) === '@@') { var m = /\+(\d+)/.exec(l); nl = m ? parseInt(m[1], 10) - 1 : nl; inHunk = true; return; }
    if (!inHunk) return;
    var c = l[0];
    if (c === '+') { nl++; added[nl] = true; }
    else if (c === '-' || c === '\\') { /* old side / no-newline marker */ }
    else { nl++; }
  });
  return added;
}

function fvComputeFolds(text) {
  var lines = text.split('\n'), depth = 0, folds = [], openLine = null;
  var inStr = false, strCh = '', inBlock = false;
  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i], lineNo = i + 1, inLine = false;
    for (var j = 0; j < ln.length; j++) {
      var ch = ln[j], nx = ln[j + 1];
      if (inLine) break;
      if (inBlock) { if (ch === '*' && nx === '/') { inBlock = false; j++; } continue; }
      if (inStr) { if (ch === '\\') { j++; continue; } if (ch === strCh) inStr = false; continue; }
      if (ch === '/' && nx === '/') { inLine = true; break; }
      if (ch === '/' && nx === '*') { inBlock = true; j++; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { inStr = true; strCh = ch; continue; }
      if (ch === '{') { if (depth === 0) openLine = lineNo; depth++; }
      else if (ch === '}') { depth--; if (depth < 0) depth = 0; if (depth === 0 && openLine !== null) { if (lineNo > openLine) folds.push({ open: openLine, close: lineNo }); openLine = null; } }
    }
  }
  return folds;
}

function fvOutline(text) {
  var lines = text.split('\n'), out = [];
  var re = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(function\*?|class|const|let|var)\s+([A-Za-z0-9_$]+)/;
  for (var i = 0; i < lines.length; i++) { var m = re.exec(lines[i]); if (m) out.push({ line: i + 1, kind: m[1], name: m[2] }); }
  return out;
}

function fvHighlight(raw, q) {
  if (!q) return esc(raw) || ' ';
  var out = '', low = raw.toLowerCase(), ql = q.toLowerCase(), i = 0;
  while (true) {
    var idx = low.indexOf(ql, i);
    if (idx < 0) { out += esc(raw.slice(i)); break; }
    out += esc(raw.slice(i, idx)) + '<mark>' + esc(raw.slice(idx, idx + ql.length)) + '</mark>';
    i = idx + ql.length;
  }
  return out || ' ';
}

function isImage(f) { return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f || ''); }

function fvRenderContent() {
  if (FV.content == null) return '<div class="gmuted">loading…</div>';
  if (FV.binary) {
    if (FV.work && isImage(FV.file)) return '<div class="imgwrap"><img class="imgview" src="' + escAttr(repoUrl('/api/files/raw?path=' + encodeURIComponent(FV.file))) + '" alt=""></div>';
    return '<div class="gmuted">binary file — no text to show</div>';
  }
  var lines = FV.content.split('\n');
  var hidden = {}, fbo = {};
  FV.folds.forEach(function (f) { fbo[f.open] = f; if (FV.collapsed[f.open]) for (var n = f.open + 1; n <= f.close; n++) hidden[n] = true; });
  var html = '<div class="code">';
  for (var i = 0; i < lines.length; i++) {
    var no = i + 1;
    if (hidden[no]) continue;
    var fold = fbo[no];
    var toggle = fold ? '<span class="foldt' + (FV.collapsed[no] ? ' collapsed' : '') + '" data-fold="' + no + '">▾</span>' : '<span class="foldt empty"></span>';
    var tail = (fold && FV.collapsed[no]) ? '<span class="foldmore">⋯ }</span>' : '';
    var cls = 'cline' + (FV.added[no] ? ' added' : '') + (no === FV.curLine ? ' current' : '');
    html += '<div class="' + cls + '" data-line="' + no + '"><span class="lno">' + no + '</span>' + toggle + '<span class="ltext">' + fvHighlight(lines[i], FV.query) + tail + '</span></div>';
  }
  return html + '</div>';
}

function fvRenderMain() {
  var main = document.getElementById('fvMain');
  if (FV.mode === 'diff') {
    main.innerHTML = FV.diff ? '<div class="diff">' + renderDiff(FV.diff) + '</div>' : '<div class="gmuted">this commit did not change this file</div>';
  } else {
    main.innerHTML = fvRenderContent();
  }
}

function fvUpdateCount() {
  var el = document.getElementById('fvCount');
  if (el) el.textContent = FV.query ? (FV.matches.length ? (FV.mi + 1) + '/' + FV.matches.length : '0') : '';
}

function fvJump(line) {
  FV.folds.forEach(function (f) { if (line > f.open && line <= f.close) FV.collapsed[f.open] = false; });
  FV.curLine = line;
  fvRenderMain();
  var row = document.querySelector('#fvMain [data-line="' + line + '"]');
  if (row) row.scrollIntoView({ block: 'center' });
}

function fvSearch(q) {
  FV.query = q;
  FV.matches = [];
  if (q && FV.content != null && !FV.binary) {
    var lines = FV.content.split('\n'), ql = q.toLowerCase();
    for (var i = 0; i < lines.length; i++) if (lines[i].toLowerCase().indexOf(ql) >= 0) FV.matches.push(i + 1);
  }
  FV.mi = 0;
  if (FV.matches.length) fvJump(FV.matches[0]); else { FV.curLine = 0; fvRenderMain(); }
  fvUpdateCount();
}

function fvNav(d) {
  if (!FV.matches.length) return;
  FV.mi = (FV.mi + d + FV.matches.length) % FV.matches.length;
  fvJump(FV.matches[FV.mi]);
  fvUpdateCount();
}

function fvRenderOutline() {
  var el = document.getElementById('fvOutline');
  if (!FV.outline || !FV.outline.length) { el.innerHTML = '<div class="gmuted">no top-level symbols</div>'; return; }
  el.innerHTML = FV.outline.map(function (s) {
    return '<button class="olrow" data-oline="' + s.line + '"><span class="olkind">' + esc(s.kind) + '</span><span class="olname">' + esc(s.name) + '</span><span class="olline">' + s.line + '</span></button>';
  }).join('');
  el.querySelectorAll('.olrow').forEach(function (b) { b.addEventListener('click', function () { fvJump(parseInt(b.dataset.oline, 10)); }); });
}

async function fvLoadContent() {
  var d, viewer = FV;
  if (FV.work) {
    d = await repoFetch('/api/files/read?path=' + encodeURIComponent(FV.file)).then(function (r) { return r.json(); }).catch(function () { return null; });
  } else {
    var q = 'hash=' + encodeURIComponent(FV.hash) + '&file=' + encodeURIComponent(FV.file);
    d = await repoFetch('/api/git/show?' + q).then(function (r) { return r.json(); }).catch(function () { return null; });
  }
  if (!FV || FV !== viewer || !visible('fileLayer')) return;
  if (!d || d.error) { FV.content = ''; FV.binary = false; document.getElementById('fvMain').innerHTML = '<div class="gmuted">' + esc((d && d.error) || 'could not load file') + '</div>'; return; }
  FV.content = d.content || '';
  FV.binary = !!d.binary;
  FV.folds = FV.binary ? [] : fvComputeFolds(FV.content);
  FV.outline = FV.binary ? [] : fvOutline(FV.content);
  fvRenderOutline();
  fvRenderMain();
  if (FV.pendingJump) { var l = FV.pendingJump; FV.pendingJump = 0; fvJump(l); }
}

function fvSetMode(m) {
  FV.mode = m;
  document.querySelectorAll('.fvtab').forEach(function (t) { t.classList.toggle('current', t.dataset.fvmode === m); });
  document.getElementById('fvToolbar').hidden = (m !== 'content');
  if (m !== 'content') document.getElementById('fvOutline').hidden = true;
  if (m === 'content' && FV.content == null) { document.getElementById('fvMain').innerHTML = '<div class="gmuted">loading…</div>'; fvLoadContent(); }
  else fvRenderMain();
}

function fvToolbarHTML() {
  return '<div class="fvtoolbar" id="fvToolbar" hidden>'
    + '<div class="fvsearch"><input id="fvSearch" class="hinput" placeholder="find in file…" autocapitalize="off" autocorrect="off" spellcheck="false"><span class="fvcount" id="fvCount"></span><button class="fvnav" id="fvPrev">▲</button><button class="fvnav" id="fvNext">▼</button></div>'
    + '<div class="fvtools"><button class="clink" id="fvFoldAll">fold all</button><button class="clink" id="fvUnfoldAll">unfold all</button><button class="clink" id="fvOutlineBtn">outline</button></div>'
    + '</div>';
}

function wireViewerCommon() {
  var body = document.getElementById('fileBody');
  var mh = body.querySelector('.metahead');
  if (mh) mh.addEventListener('click', function () { mh.parentElement.classList.toggle('open'); });
  body.querySelectorAll('.fvtab').forEach(function (t) { t.addEventListener('click', function () { fvSetMode(t.dataset.fvmode); }); });
  document.getElementById('fvMain').addEventListener('click', function (e) {
    var ft = e.target.closest && e.target.closest('[data-fold]');
    if (ft) { var n = parseInt(ft.dataset.fold, 10); FV.collapsed[n] = !FV.collapsed[n]; fvRenderMain(); }
  });
  document.getElementById('fvSearch').addEventListener('input', debounce(function () { if (this.isConnected && FV) fvSearch(this.value); }, 250));
  document.getElementById('fvPrev').addEventListener('click', function () { fvNav(-1); });
  document.getElementById('fvNext').addEventListener('click', function () { fvNav(1); });
  document.getElementById('fvFoldAll').addEventListener('click', function () { FV.folds.forEach(function (f) { FV.collapsed[f.open] = true; }); fvRenderMain(); });
  document.getElementById('fvUnfoldAll').addEventListener('click', function () { FV.collapsed = {}; fvRenderMain(); });
  document.getElementById('fvOutlineBtn').addEventListener('click', function () { var o = document.getElementById('fvOutline'); o.hidden = !o.hidden; });
}

async function openFile(hash, file) {
  var epoch = repoEpoch, request = ++fileViewRequest;
  FV = null;
  var body = document.getElementById('fileBody');
  document.getElementById('fileBack').textContent = '← commit';
  var title = document.getElementById('fileTitle');
  title.title = title.textContent = file;
  body.innerHTML = '<div class="gmuted">loading…</div>';
  document.getElementById('fileLayer').hidden = false;
  var q = 'hash=' + encodeURIComponent(hash) + '&file=' + encodeURIComponent(file);
  var diff = await repoFetch('/api/git/filediff?' + q).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch || request !== fileViewRequest) return;
  var meta = await repoFetch('/api/git/filemeta?' + q).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch || request !== fileViewRequest || !visible('fileLayer')) return;
  var diffText = (diff && diff.diff) || '';
  FV = {
    work: false, hash: hash, file: file, diff: diffText, meta: meta || {}, content: null, binary: false,
    folds: [], outline: [], collapsed: {}, query: '', matches: [], mi: 0, curLine: 0, mode: 'diff',
    added: fvParseAdded(diffText),
  };
  body.innerHTML =
    metaSecHTML(file, FV.meta)
    + '<div class="fvtabs"><button class="fvtab current" data-fvmode="diff">Diff</button><button class="fvtab" data-fvmode="content">Content</button></div>'
    + fvToolbarHTML()
    + '<div class="outlinesec" id="fvOutline" hidden></div>'
    + '<div id="fvMain"></div>'
    + '<div class="cdactions"><button class="clink danger" data-restore data-write>restore this file to here…</button></div>';
  wireViewerCommon();
  body.querySelector('[data-restore]').addEventListener('click', function () {
    openSheet('git checkout ' + hash + ' -- ' + file,
      'Restores ' + file + ' from ' + hash + ', overwriting the current copy. A stash checkpoint is taken first.',
      async function () { var r = await gitPost('restore', { file: file, hash: hash }, epoch); if (r) { gitToast('restored ' + file, true); closeSheet(); gitLoadChanges(); } });
  });
  fvRenderMain();
}

var H = { commits: [], skip: 0, n: 30, mode: 'message', query: '', type: '', path: '', since: '', until: '', sort: 'desc', busy: false, done: false };

function debounce(fn, ms) {
  var t;
  return function () { clearTimeout(t); var a = arguments, th = this; t = setTimeout(function () { fn.apply(th, a); }, ms); };
}

function hParams() {
  var p = new URLSearchParams();
  p.set('n', H.n); p.set('skip', H.skip);
  if (H.query) { if (H.mode === 'code') p.set('pickaxe', H.query); else p.set('grep', H.query); }
  if (H.type) p.set('type', H.type);
  if (H.path) p.set('path', H.path);
  if (H.since) p.set('since', H.since);
  if (H.until) p.set('until', H.until);
  return p.toString();
}

async function loadHistory() {          // appends a page at the current skip
  if (H.busy || H.done) return;
  var epoch = repoEpoch, batch = H.commits;
  H.busy = true;
  var d = await repoFetch('/api/git/log?' + hParams()).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch || H.commits !== batch) return;
  H.busy = false;
  var got = (d && d.commits) || [];
  H.commits = H.commits.concat(got);
  H.done = got.length < H.n;
  H.skip += got.length;
  renderHistory();
}

function gitLoadLog() {                  // reset + load (called on enter and after writes)
  H.commits = []; H.skip = 0; H.done = false; H.busy = false;
  document.getElementById('gitLog').innerHTML = '<div class="gmuted">loading…</div>';
  loadHistory();
}

function groupCommits(list) {
  var hasTags = list.some(function (c) { return (c.tags || []).some(function (t) { return /^v\d/.test(t); }); });
  var groups = [], cur = null;
  if (hasTags) {
    list.forEach(function (c) {
      var vt = (c.tags || []).filter(function (t) { return /^v\d/.test(t); })[0] || (c.tags || [])[0];
      if (vt) { cur = { name: vt, commits: [c] }; groups.push(cur); }
      else { if (!cur) { cur = { name: 'Unreleased', commits: [] }; groups.push(cur); } cur.commits.push(c); }
    });
  } else {
    var by = {};
    list.forEach(function (c) {
      var m = (c.date || '').slice(0, 7) || 'undated';
      if (!by[m]) { by[m] = { name: m, commits: [] }; groups.push(by[m]); }
      by[m].commits.push(c);
    });
  }
  return groups;
}

function commitRowHTML(c) {
  var tagb = (c.tags && c.tags.length) ? '<div class="crowmeta">' + c.tags.map(function (t) { return '<span class="ctag">' + esc(t) + '</span>'; }).join(' ') + '</div>' : '';
  var tm = /^([a-z]+)(\([^)]*\))?:/i.exec(c.subject || '');
  var typeb = tm ? '<span class="tbadge">' + esc(tm[1].toLowerCase()) + '</span>' : '';
  var stat = '<div class="crow-stat">' + typeb
    + '<span class="rfiles">' + (c.files || 0) + ' file' + ((c.files === 1) ? '' : 's') + '</span>'
    + '<span class="sumadd">+' + (c.additions || 0) + '</span>'
    + '<span class="sumdel">−' + (c.deletions || 0) + '</span></div>';
  return '<button class="crow" data-hash="' + c.hash + '">'
    + '<div class="crow-top"><span class="chash">' + c.hash + '</span><span class="cmsg">' + esc(c.subject) + '</span><span class="ctime">' + esc(c.rel) + '</span></div>'
    + stat
    + tagb
    + '<span class="crowgo">›</span></button>';
}

function renderHistory() {
  var el = document.getElementById('gitLog');
  var lm = document.getElementById('loadMore');
  if (!H.commits.length) {
    var filtered = H.query || H.type || H.path || H.since || H.until;
    el.innerHTML = '<div class="gmuted">' + (filtered ? 'no commits match' : 'no commits yet') + '</div>';
    lm.hidden = true;
    return;
  }
  var groups = groupCommits(H.commits);
  if (H.sort === 'asc') { groups.reverse(); groups.forEach(function (g) { g.commits.reverse(); }); }
  el.innerHTML = groups.map(function (g, i) {
    if (!g.commits.length) return '';
    var open = i === 0;
    return '<div class="vgroup' + (open ? ' open' : '') + '">'
      + '<button class="vghead"><span class="vgchev">▸</span><span class="vgname">' + esc(g.name) + '</span><span class="vgcount">' + g.commits.length + '</span></button>'
      + '<div class="vgbody">' + g.commits.map(commitRowHTML).join('') + '</div></div>';
  }).join('');
  el.querySelectorAll('.vghead').forEach(function (h) {
    h.addEventListener('click', function () { h.parentElement.classList.toggle('open'); });
  });
  el.querySelectorAll('.crow').forEach(wireCommit);
  lm.hidden = H.done;
}

function gitEnter() { gitLoadChanges(); gitLoadLog(); }

(function gitWire() {
  const details=document.getElementById('reviewFiles');
  // Disclosure is presentational. Only explicit decisions move to manual staging.
  document.querySelectorAll('.gtab').forEach(function (t) {
    t.addEventListener('click', function () {
      var name = t.dataset.gtab;
      document.querySelectorAll('.gtab').forEach(function (x) { var on = x === t; x.classList.toggle('current', on); x.setAttribute('aria-selected', on ? 'true' : 'false'); });
      document.querySelectorAll('.gpanel').forEach(function (p) { p.hidden = p.dataset.gpanel !== name; });
    });
  });
  document.getElementById('commitBtn').addEventListener('click', async function () {
    var epoch = repoEpoch;
    var d = window._gitChanges;
    // Defensive: if the changes state isn't loaded for any reason, fall back to a
    // plain commit of whatever git already has staged (the pre-gate behaviour) so
    // the button can never silently do nothing.
    if (!d || !d.repo) {
      var m0 = document.getElementById('commitMsg').value.trim();
      if (!m0) { gitToast('enter a commit message', false); return; }
      applyDecisions([], [], m0, epoch);
      return;
    }
    if(useBatch){
      const msg=document.getElementById('commitMsg').value.trim();
      if(!msg){gitToast('Enter a commit message.',false);return;}
      const button=document.getElementById('commitBtn');
      button.disabled=true;
      try{
        const result=await gitPost('stage-reviewed',{token:d.plan.token},epoch);
        if(epoch===repoEpoch&&result?.commitReview)await applyDecisions([],[],msg,epoch,result.commitReview);
      }finally{if(epoch===repoEpoch)gitLoadChanges();}
      return;
    }
    var commits = [], ignores = [];
    (d.untracked || []).forEach(function (f) {
      var s = GITSEL[f] || 'leave';
      if (s === 'commit') commits.push(f); else if (s === 'ignore') ignores.push(f);
    });
    var willCommit = (d.staged ? d.staged.length : 0) + commits.length;

    // ignore-only: no commit to make, just write the .gitignore lines
    if (willCommit === 0 && ignores.length) {
      applyDecisions(commits, ignores, null, epoch);
      return;
    }
    var msg = document.getElementById('commitMsg').value.trim();
    if (!msg) { gitToast('enter a commit message', false); return; }

    // New files entering version control for the first time get an explicit
    // review step — the place accidental commits (build output, secrets,
    // local-only files) are caught.
    if (commits.length) {
      repoDialogClose = lkConfirm({
        heading: 'Add ' + commits.length + ' new file' + (commits.length === 1 ? '' : 's') + ' to the commit?',
        detail: 'First time in version control: ' + commits.join(', ') + '. Confirm these belong in git — not build output, secrets, or local-only files.',
        confirmLabel: 'Add & commit',
        onConfirm: function () { applyDecisions(commits, ignores, msg, epoch); },
      });
    } else {
      applyDecisions(commits, ignores, msg, epoch);
    }
  });

  // Apply the untracked decisions (ignore-adds + stage), then optionally commit.
  async function applyDecisions(commits, ignores, msg, epoch, stagedReview) {
    for (var i = 0; i < ignores.length; i++) {
      var ri = await filesPost('ignore-add', { path: ignores[i] }, epoch);
      if (!ri || !ri.ok) return;
      notify({ msg: 'ignored ' + ignores[i], level: 'ok', source: 'git' });
    }
    for (var j = 0; j < commits.length; j++) {
      var rs = await gitPost('stage', { file: commits[j] }, epoch);
      if (!rs) { gitLoadChanges(); return; } // stage failed (e.g. protected) — stop, surfaced by gitPost
    }
    if (epoch !== repoEpoch) return;
    GITSEL = {};
    if (msg === null) { gitLoadChanges(); return; } // ignore-only path
    const current=await repoFetch('/api/git/changes?review=1').then(r=>r.json()).catch(()=>null);
    if(epoch!==repoEpoch)return;
    if(stagedReview && stagedReview!==current?.commitReview){gitToast('Staging changed. Review again.',false);return;}
    if(!current?.commitReview||!current.reports){
      gitToast(current?.reviewError||'Cannot verify the staged files. Refresh Git.',false);return;
    }
    const report=current.reports[1];
    const approval=FileReview.needs(report)?await reviewSnapshot(report,epoch,'Commit'):'';
    if(approval===false){gitLoadChanges();return;}
    var r = await gitPost('commit', {message:msg,commitReview:current.commitReview,integrityConfirm:approval}, epoch);
    if (r) { document.getElementById('commitMsg').value = ''; const local=window.LayaAttention?.info(REPO_CACHE.active)?.localOnly; notify({msg:local?'Committed locally.':'Committed locally. Review Sync before pushing.',level:'ok',source:'git'});window.LayaAttention?.refresh('local');if(local)gitEnter();else location.hash='sync'; }
    else { gitLoadChanges(); }
  }
  var undoTrack = document.getElementById('undoTrack');
  document.getElementById('undoBtn').addEventListener('click', function () { undoTrack.hidden = !undoTrack.hidden; });
  attachSlide(undoTrack, async function () {
    if (undoTrack.hidden) return;
    var epoch = repoEpoch;
    var r = await gitPost('undo', {}, epoch);
    if (r) { gitToast('un-committed last (changes kept)', true); undoTrack.hidden = true; gitLoadChanges(); gitLoadLog(); }
  });
  // --- history controls ---
  var sp = document.getElementById('searchPanel'), fp = document.getElementById('filterPanel');
  var st = document.getElementById('searchToggle'), ft = document.getElementById('filterToggle');
  function updateFilterBadge() {
    var n = (H.type ? 1 : 0) + (H.path ? 1 : 0) + (H.since ? 1 : 0) + (H.until ? 1 : 0);
    ft.classList.toggle('active', n > 0);
    ft.setAttribute('data-count', n ? String(n) : '');
  }
  st.addEventListener('click', function () { sp.hidden = !sp.hidden; st.classList.toggle('open', !sp.hidden); });
  ft.addEventListener('click', function () { fp.hidden = !fp.hidden; ft.classList.toggle('open', !fp.hidden); });
  var si = document.getElementById('searchInput');
  si.addEventListener('input', debounce(function () {
    H.query = si.value.trim(); st.classList.toggle('active', !!H.query); gitLoadLog();
  }, 300));
  document.querySelectorAll('#searchPanel .segbtn').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('#searchPanel .segbtn').forEach(function (x) { x.classList.toggle('current', x === b); });
      H.mode = b.dataset.mode;
      si.placeholder = H.mode === 'code' ? 'find code added or removed…' : 'search messages…';
      if (H.query) gitLoadLog();
    });
  });
  document.querySelectorAll('#typeChips .chip').forEach(function (c) {
    c.addEventListener('click', function () {
      document.querySelectorAll('#typeChips .chip').forEach(function (x) { x.classList.toggle('current', x === c); });
      H.type = c.dataset.type; updateFilterBadge(); gitLoadLog();
    });
  });
  var pi = document.getElementById('pathInput');
  pi.addEventListener('input', debounce(function () { H.path = pi.value.trim(); updateFilterBadge(); gitLoadLog(); }, 350));
  var sin = document.getElementById('sinceInput'), uin = document.getElementById('untilInput');
  sin.addEventListener('change', function () { H.since = sin.value; updateFilterBadge(); gitLoadLog(); });
  uin.addEventListener('change', function () { H.until = uin.value; updateFilterBadge(); gitLoadLog(); });
  document.getElementById('sortSel').addEventListener('change', function () { H.sort = this.value; renderHistory(); });
  document.getElementById('loadMore').addEventListener('click', function () { loadHistory(); });

  document.getElementById('commitBack').addEventListener('click', function () { commitRequest++; document.getElementById('commitLayer').hidden = true; });

  var backdrop = document.getElementById('gitBackdrop');
  backdrop.addEventListener('pointerdown', function (e) { if (e.target === backdrop) closeSheet(); });
  document.getElementById('sheetCancel').addEventListener('click', closeSheet);
  attachSlide(document.getElementById('sheetTrack'), function () { if (sheetConfirm) sheetConfirm(); });
})();

// ---- Repo switcher -----------------------------------------------------

var REPO_CACHE = { repos: [], active: '' };
var repoDialogClose = null, repoChangeBusy = false;

function repoUrl(url) {
  return url + (url.indexOf('?') === -1 ? '?' : '&') + 'expectedRepo=' + encodeURIComponent(REPO_CACHE.active);
}

function repoFetch(url) {
  var epoch = repoEpoch;
  const task=window.LayaActivity?.start('Loading '+(TITLES[location.hash.slice(1)]||'repository'),{page:true,type:'Page loading',quiet:true});
  return fetch(repoUrl(url), { cache: 'no-store',signal:AbortSignal.timeout(90000) }).then(function (response) {
    task?.finish(response.ok?'Completed':'Failed');
    if (response.status === 409 && epoch === repoEpoch) loadRepos();
    return response;
  },error=>{task?.finish('Failed');throw error});
}

function desktopProjects(){
  const lc=LayaControls, pinned=lc.read('pins',[]),recent=lc.read('recent',[]);
  return REPO_CACHE.repos.map(r=>{
    const a=window.LayaAttention?.info(r.path)||{},pin=pinned.includes(r.path);
    return {key:r.path,title:(pin?'★ ':'')+r.name,sub:[r.branch,r.path].filter(Boolean).join(' · '),
      detail:a.detail||'',current:r.path===REPO_CACHE.active,off:!r.available,
      rank:pin?-2:recent.includes(r.path)?recent.indexOf(r.path):200,
      groups:['Server',pin?'Pinned':'',recent.includes(r.path)?'Recent':'',a.review?'Review':'',a.sync?'Sync':'',a.problem||!r.available?'Issues':'']};
  }).sort((a,b)=>a.rank-b.rank||a.title.localeCompare(b.title));
}
function repositoryPicker(){
  const here=document.body.dataset.view||'status';
  document.getElementById('repoList').hidden=true;
  LayaControls.switcher(desktopProjects(),(item,dest)=>{
    if(item.current){if(dest)location.hash=dest;return}
    return switchRepo(item.key,dest||(LayaControls.read('follow',false)?'':here));
  },[['manage','Manage',()=>location.hash='repos'],['folder','Add local folder',()=>{location.hash='repos';toggleRepoAddPanel(true)}],
    ['clone','Clone GitHub',()=>{if(here==='sync'){const p=document.getElementById('githubSetup');if(p){p.open=true;const t=document.getElementById('ghTask');t.value='github-clone';t.dispatchEvent(new Event('change'));p.scrollIntoView()}}else Harbour.chooseGithub('clone')}],
    ['refresh','Refresh',async()=>{await loadRepos();window.LayaAttention?.refresh('local');repositoryPicker()}]],document.getElementById('repoBtn'));
}
async function desktopEdit(file){
  const repo=REPO_CACHE.active,epoch=repoEpoch;
  const f=await repoFetch('/api/files/read?path='+encodeURIComponent(file)).then(r=>r.json());
  if(epoch!==repoEpoch)return;
  if(f.binary||f.truncated||!f.revision||typeof f.content!=='string')return filesToast('Open a UTF-8 file up to 256 KiB.',false);
  const lc=LayaControls,d=lc.pop(file,repo),body=d.querySelector('section');
  body.innerHTML='<textarea class="lc-code" aria-label="File contents" spellcheck="false"></textarea><div class="lc-bar">'+lc.button('save','Save working file',true)+lc.button('discard','Discard')+'</div>';
  const area=body.querySelector('textarea');area.value=f.content;const initial=area.value;
  lc.editorTools(area);
  const leave=()=>{if(area.value===initial||confirm('Discard unsaved file edits?'))d.close()};
  d.onclick=null;d.querySelector('header button').onclick=leave;
  d.oncancel=e=>{e.preventDefault();leave()};
  body.querySelector('[data-lc=discard]').onclick=leave;
  body.querySelector('[data-lc=save]').onclick=async e=>{
    const b=e.currentTarget;b.disabled=true;
    try{
      if(epoch!==repoEpoch||repo!==REPO_CACHE.active)throw Error('Active repository changed. Copy your draft before closing.');
      const text=f.content.includes('\r\n')?area.value.replace(/\n/g,'\r\n'):area.value;
      const r=await filesPost('save',{path:file,content:text,revision:f.revision},epoch);
      if(!r?.ok)throw Error(r?.error||'Save failed. Check file changes and retain your draft.');
      d.close();filesToast('Saved '+file,true);if(location.hash==='#files')loadFiles();window.LayaAttention?.refresh('local');
      if(visible('fileLayer'))openWorkingFile(file);
    }catch(error){const p=d.querySelector('[role=status]');p.hidden=false;p.textContent=error.message}
    finally{b.disabled=false}
  };
}
function openControls(tab,file='',ref=''){
 const repo=REPO_CACHE.active,epoch=repoEpoch;
 if(!repo)return gitToast('Choose a repository first.',false);
 LayaControls.inspect({tab,name:repo,file,ref,edit:desktopEdit,
  call:async args=>{
    if(epoch!==repoEpoch)throw Error('Active repository changed. Reopen repository tools.');
    const r=await fetch('/api/git/workbench',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...args,expectedRepo:repo})});
    const result=await r.json();
    if(!r.ok||!result.ok)throw Error(result.error||'Check the server version.');
    return result;
  },
  refresh:async()=>{if(epoch===repoEpoch){window.LayaAttention?.refresh('local');route()}}
 });
}
function pageControls(page){
  const el=document.querySelector('.page[data-page="'+page+'"]');
  if(!el||!['git','sync','files','repos','connections'].includes(page)||el.querySelector('.lc-desk'))return;
  const bar=document.createElement('div');bar.className='lc-desk';
  const lc=LayaControls;
  bar.innerHTML=['files','compare','history','recovery'].map((k,i)=>lc.button(k,['Manage files','Compare','History','Recovery'][i])).join('')+
    (page==='repos'?lc.toolbar('repos','<input type=search aria-label="Find repository" placeholder="Filter repositories"><select aria-label="Status"><option>All</option><option>Pinned</option><option>Recent</option><option>Review</option><option>Sync</option><option>Issues</option></select>')+
    '<details><summary>View preferences</summary><label><input id="followSelection" type=checkbox '+(lc.read('follow',false)?'checked':'')+'> Open recommended task when switching from Home or Repositories</label></details>':'');
  bar.onclick=e=>{if(e.target.dataset.lc)openControls(e.target.dataset.lc)};
  el.prepend(bar);
  if(page==='repos'){
    lc.layout(el,page);
    bar.querySelector('#followSelection').onchange=e=>lc.put('follow',e.target.checked);
    bar.querySelector('[type=search]').oninput=filterProjects;
    bar.querySelector('[aria-label=Status]').onchange=filterProjects;
  }
}
function filterProjects(){
 const root=document.querySelector('.page[data-page=repos]'),q=root.querySelector('.lc-bar input');
 if(!q)return;
 const filter=root.querySelector('[aria-label=Status]').value,items=desktopProjects();
 for(const c of root.querySelectorAll('.repo-card')){
  const row=items.find(r=>r.key===decodeURIComponent(c.dataset.path));
  c.hidden=!(c.textContent.toLowerCase().includes(q.value.toLowerCase())&&(filter==='All'||row?.groups.includes(filter)));
 }
}


function repoChanged(active) {
  if(active)LayaControls.put('recent',[active,...LayaControls.read('recent',[]).filter(x=>x!==active)].slice(0,24));
  // Never reuse a file list, open action or staging decision across repositories,
  // even if both checkouts have the same filenames. Drop late responses by epoch.
  repoEpoch++;
  REPO_CACHE.active = active;
  document.getElementById('repoName').textContent = active.split(/[\\/]/).filter(Boolean).pop() || 'Choose repo';
  document.getElementById('repoList').hidden = true;
  document.getElementById('repoBtn').setAttribute('aria-expanded', 'false');
  if (repoDialogClose) { repoDialogClose(); repoDialogClose = null; }
  if (document.getElementById('ctSaveBtn')) toggleConnAddPanel(false);
  ['gitBranch', 'gitAB', 'gitChanges', 'gitLast'].forEach(function (id) { document.getElementById(id).textContent = '—'; });
  document.getElementById('gitStub').replaceChildren();
  var stubs = document.getElementById('stubBanner');
  if (stubs) { stubs.textContent = ''; stubs.className = 'stub-banner'; }
  closeSheet();
  FV = null;
  fileViewRequest++;
  commitRequest++;
  ['fileLayer', 'commitLayer', 'commitSummary', 'undoTrack', 'loadMore', 'treeSticky'].forEach(function (id) {
    document.getElementById(id).hidden = true;
  });
  ['fileBody', 'commitBody', 'treeSticky', 'fileList', 'fileCrumb', 'gitFiles', 'gitLog', 'syncStatus', 'connIdentity', 'connsBody', 'reposBody'].forEach(function (id) {
    document.getElementById(id).textContent = '';
  });
  document.getElementById('commitBtn').disabled = true;
  document.getElementById('commitMsg').value = '';
  window._gitChanges = null; GITSEL = {}; useBatch=false;
  document.getElementById('batchPlan').replaceChildren();
  document.getElementById('reviewFiles').open=false;
  H.commits = []; H.busy = false; H.skip = 0; H.done = false;
  SYNC.last = null; SYNC.lastInc = []; SYNC.lastOut = []; SYNC.lastBr = {local: [], remote: []};
  SYNC.pullMsg = SYNC.pushMsg = null;
  CONNS.status = null;
  resetFileBrowser();
  LIVEPICK.path = '';
  if (document.getElementById('livePickList')) renderLivePick();
  if (location.hash === '#files') loadFiles();
  if (location.hash === '#repos') loadReposTab();
  if (location.hash === '#connections') loadConns();
  if (location.hash === '#sync') loadSync();
  if (location.hash === '#git') gitEnter();
  if (location.hash === '#security') loadSecurity(true);
  document.dispatchEvent(new CustomEvent('layaider:repochange', { detail: { active: active } }));
}

function repoSelected(active) {
  repoChanged(active || '');
  loadRepos();
  poll();
}
var ENV_STATE = { env: '', label: '', environments: [] };

// The environment indicator is OFF by default (most people run one environment).
// A user pref (Settings) wins; otherwise it auto-enables once a second environment
// exists — the first time that happens we tell them once it can be turned off.
// Count environments that represent genuine multi-environment use — the migration
// "legacy" artifact (a preserved pre-v2 section to review/remove) doesn't count.
function envRealCount() {
  return (ENV_STATE.environments || []).filter(function (e) { return e && e.env && e.env !== 'legacy'; }).length;
}
function envIndicatorOn() {
  if (SETTINGS.envIndicator === true) return true;
  if (SETTINGS.envIndicator === false) return false;
  return envRealCount() >= 2;
}
function envDisplayName() { return ENV_STATE.label || ENV_STATE.env || ''; }
function updateEnvChip() {
  var chip = document.getElementById('envChip');
  if (!chip) return;
  var on = envIndicatorOn() && !!ENV_STATE.env;
  chip.hidden = !on;
  if (on) chip.textContent = 'env: ' + envDisplayName();
}
function maybeEnvHint() {
  if (SETTINGS.envIndicator === true || SETTINGS.envIndicator === false) return;
  if (envRealCount() < 2 || SETTINGS.envHinted) return;
  SETTINGS.envHinted = true; saveSettings();
  if (typeof notify === 'function') notify({
    msg: 'Running across multiple environments — now showing environment labels. Turn them off in Settings.',
    level: 'info', source: 'env' });
}

// Rename the current environment (custom friendly name shown on the chip + repo
// tags). Reachable by clicking the env chip; "" clears back to the raw env id.
function renameEnv() {
  lkPrompt({
    heading: 'Name this environment',
    detail: 'A friendly name for ' + (ENV_STATE.env || 'this device') + ', shown on the chip and repo tags. Leave blank to clear.',
    label: 'Environment name',
    placeholder: ENV_STATE.env || 'e.g. laptop, phone',
    value: ENV_STATE.label || '',
    confirmLabel: 'Save',
    onSubmit: async function (name) {
      var r = await lkApi('system/env-label', { label: (name || '').trim() }, { source: 'env' });
      if (r && r.ok) { ENV_STATE.label = r.envLabel || ''; updateEnvChip(); loadRepos(); }
    },
  });
}

async function loadRepos(openIfEmpty) {
  var epoch = repoEpoch, request = ++repoRequest;
  var d = await fetch('/api/repos').then(function (r) { return r.json(); }).catch(function () { return null; });
  if (!d || epoch !== repoEpoch || request !== repoRequest) return;
  var active = d.active || '';
  if (REPO_CACHE.active !== active) { repoChanged(active); poll(); }
  REPO_CACHE = { repos: d.repos || [], active: active, loaded: true };  // cached for the quick switcher
  window.DeskPanel?.repos(active);
  ENV_STATE = { env: d.env || '', label: d.envLabel || '', environments: d.environments || [] };
  maybeEnvHint();
  updateEnvChip();
  var showEnv = envIndicatorOn();
  var found = !!d.active_valid && (d.repos || []).some(function (r) { return r.path === active && r.available; });
  document.getElementById('repoName').textContent = found ? (active.split(/[\\/]/).filter(Boolean).pop() || active) : 'Choose repo';
  var list = document.getElementById('repoList');
  var items = (d.repos || []).map(function (r) {
    var pe = encodeURIComponent(r.path || '');
    var rid = r.id || '';
    var greyed = !r.available;                    // no reachable path in this environment
    var isCur = r.available && r.path === active;
    var others = r.otherEnvs || [];
    var envTxt = greyed ? others.join(', ') : (r.env || '');
    var envTag = (showEnv && envTxt) ? '<span class="renv">' + esc(envTxt) + '</span>' : '';
    var reason = greyed ? (others.length ? 'in ' + others.join(', ') + ' — not on this device'
                                         : 'not available in this environment') : '';
    var linkBtn = (greyed && rid)
      ? '<button class="repolink" data-id="' + escAttr(rid) + '" data-name="' + escAttr(r.name)
        + '" title="it’s here too — link a folder" aria-label="link a folder here">🔗</button>' : '';
    return '<div class="repoitem-row' + (isCur ? ' current' : '') + (greyed ? ' greyed' : '') + '"'
      + (reason ? ' title="' + escAttr(reason) + '"' : '') + '>'
      + '<button class="repoitem" data-path="' + pe + '"' + (greyed ? ' disabled aria-disabled="true"' : '') + '>'
      + '<span class="rname">' + esc(r.name) + '</span>'
      + envTag
      + '<span class="rbranch">' + (r.branch ? esc(r.branch) : '') + '</span></button>'
      + linkBtn
      + '</div>';
  }).join('') || '<div class="gmuted">none found — type a path below to use or create one</div>';
  list.innerHTML = items
    + '<div class="repoadd">'
    + '<input id="repoPathInput" class="repoinput" placeholder="/root/your-repo" autocapitalize="off" autocorrect="off" spellcheck="false">'
    + '<button id="repoUseBtn" class="repoaddbtn">use</button>'
    + '<button id="repoNewBtn" class="repoaddbtn new">new</button>'
    + '</div>';
  list.querySelectorAll('.repoitem').forEach(function (b) {
    if (b.disabled) return;   // unreachable entries (another environment) aren't selectable here
    b.addEventListener('click', function () { switchRepo(decodeURIComponent(b.dataset.path)); });
  });
  list.querySelectorAll('.repolink').forEach(function (b) {
    b.addEventListener('click', function (e) { e.stopPropagation(); linkRepo(b.dataset.id, b.dataset.name); });
  });
  var input = document.getElementById('repoPathInput');
  document.getElementById('repoUseBtn').addEventListener('click', function () { if (input.value.trim()) switchRepo(input.value.trim()); });
  document.getElementById('repoNewBtn').addEventListener('click', function () { if (input.value.trim()) createRepo(input.value.trim()); });
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && this.value.trim()) switchRepo(this.value.trim()); });
  // Surface the picker only when explicitly asked (initial load) — never as a side
  // effect of a routine refresh (poll, settings toggle, post-action reload).
  if (!found && openIfEmpty && !document.querySelector("dialog[open]")) repositoryPicker();
}

// Remove a roster entry (by id) that isn't reachable on this device — it belongs
// to another environment. Non-destructive: nothing on disk is touched.
function pruneRepo(id, name) {
  lkConfirm({
    heading: 'Remove ' + (name || 'this repo') + ' from the list?',
    detail: 'Removes this project from the shared list. It isn’t on this device (it belongs to '
      + 'another environment), so nothing on disk is touched here.',
    confirmLabel: 'Remove',
    onConfirm: async function () {
      var r = await fetch('/api/repo/forget', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id }) }).then(function (x) { return x.json(); }).catch(function () { return null; });
      if (r && r.ok) { gitToast('removed ' + (name || 'repo'), true); loadRepos(); if (location.hash === '#repos') loadReposTab(); }
      else { gitToast((r && r.error) || 'remove failed', false); }
    },
  });
}

// Link a folder on THIS device to a project Layaider knows from another environment
// — declaring they are the SAME physical files (e.g. reached via a mounted drive).
function linkRepo(id, name) {
  lkPrompt({
    heading: 'Where is ' + (name || 'this project') + ' on this device?',
    detail: 'Layaider knows this project from another environment. If the same files are reachable '
      + 'here (e.g. via a mounted drive), give the local path and it becomes one project across both.',
    label: 'Local path',
    placeholder: '/path/to/' + (name || 'project'),
    confirmLabel: 'Link',
    onSubmit: async function (p) {
      p = (p || '').trim(); if (!p) return;
      var r = await fetch('/api/repo/associate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id, path: p }) }).then(function (x) { return x.json(); }).catch(function () { return null; });
      if (r && r.ok) { gitToast('linked ' + (name || 'repo'), true); loadRepos(); if (location.hash === '#repos') loadReposTab(); }
      else { gitToast((r && r.error) || 'link failed', false); }
    },
  });
}

async function switchRepo(p, destination) {
  if (repoChangeBusy) return;
  if(p!==REPO_CACHE.active&&document.getElementById('commitMsg').value.trim()&&!confirm('Discard the unsaved commit message and switch repositories?'))return;
  repoChangeBusy = true;
  var res = await fetch('/api/repo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }),
  }).then(function (r) { return r.json(); }).catch(function () { return null; });
  repoChangeBusy = false;
  if (res && res.ok) {
    repoSelected(res.active);
    if(destination==='choose-account') Harbour.chooseGithub('setup', null, res.active);
    else if(destination){location.hash=destination;}
    else if(LayaControls.read('follow',false)&&['#repos','#status',''].includes(location.hash)){
      const scope=repoEpoch;
      const changed=await repoFetch('/api/git/changes').then(r=>r.json()).catch(()=>null);
      if(scope===repoEpoch&&['#repos','#status',''].includes(location.hash)&&changed?.repo){
        if(changed.modified.length||changed.staged.length||changed.untracked.length)location.hash='git';
        else if(!window.LayaAttention?.info(res.active)?.localOnly&&(changed.ahead||changed.behind||window.LayaAttention?.pending(res.active)))location.hash='sync';
      }
    }
    return true;
  }
  // Couldn't switch: if the target is a real folder without git — or a new path —
  // offer to create a repo there rather than dead-ending. Covers both selecting a
  // dropdown entry whose git went missing and adding a path that isn't a repo yet.
  var target = (res && res.path) || p;
  if (res && (res.can_init || !res.exists)) {
    var exists = !!(res && res.exists);
    lkConfirm({
      heading: exists ? 'Not a git repository' : 'Create a new repository?',
      detail: (exists
        ? 'This folder isn’t a git repository yet: ' + target + '. Create one there now?'
        : 'Nothing exists at ' + target + ' yet. Create a git repository there now?'),
      confirmLabel: exists ? 'Initialize git here' : 'Create repository',
      onConfirm: function () { createRepo(target); },
    });
    return;
  }
  gitToast('not a git repo: ' + p, false);
}

async function createRepo(p) {
  if (repoChangeBusy) return;
  if(p!==REPO_CACHE.active&&document.getElementById('commitMsg').value.trim()&&!confirm('Discard the unsaved commit message and switch repositories?'))return;
  repoChangeBusy = true;
  var res = await fetch('/api/repo/init', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }),
  }).then(function (r) { return r.json(); }).catch(function () { return null; });
  repoChangeBusy = false;
  if (res && res.ok) {
    gitToast('created repo at ' + p, true);
    repoSelected(res.active);
  } else { gitToast('could not create: ' + ((res && res.error) || p), false); }
}

async function deleteRepo(p, name) {
  let review;
  try {
    const reply=await fetch('/api/repo/lifecycle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'review',path:p})});
    review=await reply.json();
    if(!review.ok)throw Error(review.error);
  }catch(e){gitToast(e.message,false);return;}
  lkConfirm({
    level: 'type', danger: true, heading: 'Delete the git in ' + (name || 'this repo') + '?',
    match: 'delete',
    detail: p+' · '+review.pending+' pending · '+review.outgoing+' commits outside tracking refs · '+review.stashes+' stashes. Move Git history into local recovery. Keep files and remote copies. Type "delete" to confirm.',
    confirmLabel: 'Deinitialise',
    onConfirm: async function () {
      var r = await fetch('/api/repo/deinit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p, ticket:review.ticket }) })
        .then(function (x) { return x.json(); }).catch(function () { return null; });
      if (r && r.ok) {
        gitToast('git removed from ' + (name || p), true);
        loadRepos(); if (location.hash === '#repos') loadReposTab();
      } else { gitToast((r && r.error) || 'delete failed', false); }
    },
  });
}

// Forget: drop a repo from Layaider's managed list. Its files and .git are
// untouched — this only removes it from the picker (and clears the active
// selection if it pointed here). De-init (deleteRepo, above) is the destructive
// .git removal; forget is the gentle one. Both refresh the Repositories tab.
async function forgetRepo(p, name) {
  let review;
  try {
    const reply=await fetch('/api/repo/lifecycle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'review',path:p})});
    review=await reply.json();
    if(!review.ok)throw Error(review.error);
  }catch(e){gitToast(e.message,false);return;}
  lkConfirm({
    heading: 'Forget ' + (name || 'this repo') + '?',
    detail: 'Hide this copy from automatic scans. Keep files and Git history. Restore it from Repositories → Recovery bin.',
    confirmLabel: 'Forget',
    onConfirm: async function () {
      var r = await fetch('/api/repo/lifecycle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation:'forget', path:p, ticket:review.ticket }) })
        .then(function (x) { return x.json(); }).catch(function () { return null; });
      if (r && r.ok) {
        gitToast('forgot ' + (name || p), true);
        loadRepos(); if (location.hash === '#repos') loadReposTab();
      } else { gitToast((r && r.error) || 'forget failed', false); }
    },
  });
}

document.getElementById('repoBtn').addEventListener('click', function () {
  repositoryPicker();
});
document.addEventListener('click', function (e) {
  var w = document.querySelector('.repobar-wrap');
  if (w && !w.contains(e.target)) document.getElementById('repoList').hidden = true;
});
// The env chip lives inside the repo button — clicking it renames the environment
// rather than opening the repo dropdown.
(function () {
  var chip = document.getElementById('envChip');
  if (!chip) return;
  chip.addEventListener('click', function (e) { e.stopPropagation(); e.preventDefault(); renameEnv(); });
  chip.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); renameEnv(); }
  });
})();
loadRepos().then(Harbour.requestSummary);   // The overview offers Clone before any local repository exists.

// ===== Quick switcher (Ctrl/Cmd-K) ======================================
// A lightweight overlay that fuzzy-filters page names (friendly TITLES) and repo
// names, routing on Enter/click via location.hash (pages) or switchRepo (repos).
// Reuses the Escape dispatcher (#qsOverlay is checked there) and trapFocus.
var QS = { items: [], filtered: [], sel: 0, release: null };

function qsBuildItems() {
  var items = PAGES.filter(function (p) {
    // The Dev page is reachable only in effective dev mode (mirrors route()).
    if (p === 'bashrc') return !!window._lastStatus?.capabilities?.usesBashrc;
    if (p === 'dev') return !!(window._devState && window._devState.mode === 'dev');
    return true;
  }).map(function (p) {
    return { kind: 'page', label: TITLES[p] || p, hash: '#' + p, hint: 'page' };
  });
  (REPO_CACHE.repos || []).forEach(function (r) {
    if (r.available === false) return;   // other-environment repos can't be switched to here
    items.push({ kind: 'repo', label: r.name, path: r.path,
                 hint: (r.path === REPO_CACHE.active ? 'repo · active' : 'repo'),
                 active: r.path === REPO_CACHE.active });
  });
  return items;
}

// Subsequence fuzzy match: every query char appears in order. Returns a score
// (lower = better: prefers earlier/contiguous matches) or -1 for no match.
function qsScore(query, text) {
  if (!query) return 0;
  var q = query.toLowerCase(), t = text.toLowerCase();
  var qi = 0, ti = 0, score = 0, lastHit = -1;
  while (qi < q.length && ti < t.length) {
    if (q[qi] === t[ti]) {
      score += (lastHit >= 0 ? (ti - lastHit) : ti); // gap penalty + lead penalty
      lastHit = ti; qi++;
    }
    ti++;
  }
  return qi === q.length ? score : -1;
}

function qsRender() {
  var list = document.getElementById('qsList');
  if (!list) return;
  if (!QS.filtered.length) { list.innerHTML = '<div class="qs-empty">no matches</div>'; return; }
  list.innerHTML = QS.filtered.map(function (it, i) {
    return '<div class="qs-item' + (i === QS.sel ? ' sel' : '') + '" role="option" data-i="' + i + '"'
      + ' aria-selected="' + (i === QS.sel ? 'true' : 'false') + '">'
      + '<span class="qs-kind qs-kind-' + it.kind + '">' + esc(it.kind) + '</span>'
      + '<span class="qs-label">' + esc(it.label) + '</span>'
      + '<span class="qs-hint gmuted">' + esc(it.hint) + '</span>'
      + '</div>';
  }).join('');
  list.querySelectorAll('.qs-item').forEach(function (el) {
    el.addEventListener('click', function () { QS.sel = parseInt(el.getAttribute('data-i'), 10); qsChoose(); });
  });
  var sel = list.querySelector('.qs-item.sel');
  if (sel && sel.scrollIntoView) try { sel.scrollIntoView({ block: 'nearest' }); } catch (e) {}
}

function qsFilter(q) {
  q = (q || '').trim();
  if (!q) { QS.filtered = QS.items.slice(0, 50); }
  else {
    QS.filtered = QS.items
      .map(function (it) { return { it: it, s: qsScore(q, it.label) }; })
      .filter(function (x) { return x.s >= 0; })
      .sort(function (a, b) { return a.s - b.s; })
      .slice(0, 50)
      .map(function (x) { return x.it; });
  }
  QS.sel = 0;
  qsRender();
}

function qsChoose() {
  var it = QS.filtered[QS.sel];
  if (!it) return;
  qsClose();
  if (it.kind === 'page') { location.hash = it.hash; }
  else if (it.kind === 'repo') { switchRepo(it.path); }
}

function qsOpen() {
  var ov = document.getElementById('qsOverlay'), inp = document.getElementById('qsInput');
  if (!ov || !inp || !ov.hidden) return;
  QS.items = qsBuildItems();
  inp.value = '';
  ov.hidden = false;
  qsFilter('');
  if (!QS.release && typeof trapFocus === 'function') QS.release = trapFocus(ov);
  // trapFocus focuses the first focusable (the input) after a tick; ensure it.
  setTimeout(function () { try { inp.focus(); } catch (e) {} }, 40);
}

function qsClose() {
  var ov = document.getElementById('qsOverlay');
  if (!ov || ov.hidden) return;
  ov.hidden = true;
  if (QS.release) { QS.release(); QS.release = null; }
}

(function qsWire() {
  var btn = document.getElementById('qsBtn');
  if (btn) btn.addEventListener('click', qsOpen);
  var ov = document.getElementById('qsOverlay'), inp = document.getElementById('qsInput');
  if (ov) ov.addEventListener('pointerdown', function (e) { if (e.target === ov) qsClose(); });
  if (inp) {
    inp.addEventListener('input', function () { qsFilter(this.value); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (QS.filtered.length) { QS.sel = (QS.sel + 1) % QS.filtered.length; qsRender(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (QS.filtered.length) { QS.sel = (QS.sel - 1 + QS.filtered.length) % QS.filtered.length; qsRender(); } }
      else if (e.key === 'Enter') { e.preventDefault(); qsChoose(); }
      // Escape is handled by the global dispatcher (which closes #qsOverlay).
    });
  }
  // Global Ctrl/Cmd-K open (toggle). Capture so it beats page-level shortcuts.
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey) && !e.altKey) {
      e.preventDefault();
      var ovv = document.getElementById('qsOverlay');
      if (ovv && ovv.hidden) qsOpen(); else qsClose();
    }
  });
})();

// ===== Repositories tab =====
// Full repository management — the new home for add / switch / de-init / forget.
// The header quick-switch (#repoBtn) remains for fast switching; this tab is the
// place to manage the list. The active repo additionally surfaces its default
// remote target + connection (only the active repo's target data is available
// from /api/sync/status; managing targets stays on the Sync/Connections side).
var REPOS = { data: null, status: null, addOpen: false, targetsAll: {} };

function reposEnter() { loadReposTab(); }

async function loadReposTab() {
  var epoch = repoEpoch;
  var got = await Promise.all([
    getJSON('/api/repos', null),
    getJSON('/api/sync/status', null),
    syncPost('targets-all')
  ]);
  if (epoch !== repoEpoch) return;
  REPOS.data = got[0];
  REPOS.status = got[1];
  REPOS.targetsAll = (got[2] && got[2].repos) || {};
  renderReposTab();
}

function repoTargetLineHTML(s) {
  if (!s || !s.repo) return '';
  if (!s.connected) {
    return '<div class="repo-target muted">' + (s.preferredId != null ? esc(s.preferredLabel || 'Connection removed') + ' · ' : '') + '<a href="#sync" class="xlink">Connect to GitHub</a></div>';
  }
  var t = s.target || {};
  return '<div class="repo-target">'
    + '<span class="rt-k">target</span> '
    + '<span class="mono">' + esc((t.owner || '?') + '/' + (t.repo || '?')) + '</span>'
    + '<span class="gmuted"> · ' + esc(t.branch || s.branch || '') + ' · ' + esc(t.remoteName || s.remote || 'origin') + '</span>'
    + '<div class="rt-conn"><span class="rt-k">connection</span> ' + esc(s.connectionLabel || (s.target && s.target.anonymous ? 'Public access · read only' : 'No saved account')) + '</div>'
    + '</div>';
}

// Default target + connection for any repo, read from the device-wide targets-all
// map (keyed by repo path). The active repo prefers the live status line, which
// carries connected-state detail; non-active repos use this static association.
function repoTargetAllHTML(path) {
  var entry = (REPOS.targetsAll || {})[path];
  if (!entry || !entry.default) {
    return '<div class="repo-target muted">' + (entry && entry.preferredId != null ? esc(entry.preferredLabel || 'Connection removed') + ' · ' : '') + 'Switch to this repository to set up Sync.</div>';
  }
  var t = entry.default;
  return '<div class="repo-target">'
    + '<span class="rt-k">target</span> '
    + '<span class="mono">' + esc((t.owner || '?') + '/' + (t.repo || '?')) + '</span>'
    + '<span class="gmuted"> · ' + esc(t.branch || '') + ' · ' + esc(t.remoteName || 'origin') + '</span>'
    + '<div class="rt-conn"><span class="rt-k">connection</span> ' + esc(entry.connectionLabel || (t.anonymous ? 'Public access · read only' : 'No saved account')) + '</div>'
    + '</div>';
}

function repoCardHTML(r, active, s) {
  var pe = encodeURIComponent(r.path);
  var greyed = r.available === false;               // belongs to another env / not a repo here
  var isActive = r.path === active && !greyed;
  var showEnv = typeof envIndicatorOn === 'function' && envIndicatorOn();
  var others = r.otherEnvs || [];
  var envTxt = greyed ? others.join(', ') : (r.env || '');
  var envTag = (showEnv && envTxt) ? '<span class="repo-tag renv">' + esc(envTxt) + '</span>' : '';
  var head = '<div class="repo-head">'
    + '<span class="rdot ' + (isActive ? 'on' : '') + '"></span>'
    + (greyed||isActive?'<span class="repo-name">'+esc(r.name)+'</span>':'<button class="repo-name clink repo-act" title="Make active" data-act="switch" data-path="'+pe+'">'+esc(r.name)+'</button>')
    + (r.branch ? '<span class="repo-branch mono">' + esc(r.branch) + '</span>' : '')
    + envTag
    + (isActive ? '<span class="repo-tag active">active</span>' : '')
    + '</div>'
    + '<div class="repo-path mono gmuted">' + esc(r.path) + '</div>';
  // Active repo: live status line. Other current-env repos: their default target
  // from the device-wide map. Other-environment repos: no target line (not here).
  var target = isActive ? repoTargetLineHTML(s) : (greyed ? '' : repoTargetAllHTML(r.path));
  var ctrls;
  if (greyed) {
    // Not reachable on this device — link a local folder (same files via a mount)
    // or remove the entry. Nothing on disk is touched either way.
    ctrls = '<div class="repo-ctrls">'
      + '<span class="gmuted repo-envnote">' + (others.length ? 'in ' + esc(others.join(', ')) + ' — not on this device' : 'not available in this environment') + '</span>'
      + (r.id ? '<button class="clink repo-act" data-act="link" data-id="' + escAttr(r.id) + '" data-name="' + escAttr(r.name) + '">link a folder</button>' : '')
      + '<button class="clink repo-act" data-act="prune" data-id="' + escAttr(r.id || '') + '" data-name="' + escAttr(r.name) + '">remove from list</button>'
      + '</div>';
  } else {
    ctrls = '<div class="repo-ctrls">'
      + (isActive ? '' : '<button class="clink repo-act" data-act="switch" data-path="' + pe + '">switch to</button>')
      + '<button class="clink repo-act" data-act="account" data-path="' + pe + '">' + (isActive ? 'Choose GitHub account' : 'Switch and choose account') + '</button>'
      + '<button class="clink repo-act" data-act="forget" data-path="' + pe + '" data-name="' + escAttr(r.name) + '">forget</button>'
      + '<button class="clink danger repo-act" data-act="deinit" data-path="' + pe + '" data-name="' + escAttr(r.name) + '" data-write>de-init</button>'
      + '</div>';
  }
  return '<div class="repo-card' + (isActive ? ' active' : '') + (greyed ? ' greyed' : '') + '" data-path="' + pe + '">' + head +
    (greyed?'':'<div class="lc-bar">'+(isActive?['files','git','sync','pin']:['switch','files','git','sync','pin']).map(k=>'<button data-path="'+pe+'" class="repo-act" data-act="'+k+'">'+(k==='switch'?'Make active':k==='pin'?(LayaControls.read('pins',[]).includes(r.path)?'★ Unpin':'☆ Pin'):k==='git'?'Git':k==='files'?'Files':'Sync')+'</button>').join('')+'</div>')+
    '<details><summary>Details &amp; actions</summary>'+ target + ctrls + '</details></div>';
}

function renderReposTab() {
  var body = document.getElementById('reposBody');
  if (!body) return;
  var d = REPOS.data;
  if (!d) { body.innerHTML = '<div class="gmuted">could not load repositories — is the dashboard reachable?</div>'; return; }
  var active = d.active || '';
  var s = REPOS.status;
  var repos = d.repos || [];
  var cards = repos.length
    ? repos.map(function (r) { return repoCardHTML(r, active, s); }).join('')
    : '<div class="gmuted">No repositories yet. <b>Add</b> one above (an existing folder, or create a new git).</div>';
  body.innerHTML = '<div class="repo-section"><div class="card-h">Repositories <span class="gmuted">' + repos.length + '</span></div>' + cards + '</div>';
  wireReposTab(body);
  filterProjects();
  window.LayaAttention?.paint();
}

function wireReposTab(body) {
  body.querySelectorAll('.repo-act').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.getAttribute('data-act');
      var p = decodeURIComponent(b.getAttribute('data-path'));
      var name = b.getAttribute('data-name') || '';
      if (act==='pin'){
        const pins=LayaControls.read('pins',[]);LayaControls.put('pins',pins.includes(p)?pins.filter(x=>x!==p):[p,...pins]);renderReposTab();return;
      }
      if(['files','git','sync'].includes(act)){if(p===REPO_CACHE.active)location.hash=act;else switchRepo(p,act);return}
      if (act === 'account') {
        if (p === REPO_CACHE.active) Harbour.chooseGithub('setup', null, p);
        else switchRepo(p, 'choose-account');
      }
      else if (act === 'switch') switchRepo(p);
      else if (act === 'forget') forgetRepo(p, name);
      else if (act === 'deinit') deleteRepo(p, name);
      else if (act === 'prune') pruneRepo(b.getAttribute('data-id') || '', name);
      else if (act === 'link') linkRepo(b.getAttribute('data-id') || '', name);
    });
  });
}

function repoAddPanelHTML() {
  return '<div class="repo-addform">'
    + '<label class="conn-field"><span class="conn-l">Path</span>'
    +   '<input id="rt_path" class="hinput" placeholder="/root/your-repo" autocapitalize="off" autocorrect="off" spellcheck="false" data-write></label>'
    + '<p class="gmuted">Point at an existing git folder to track it, or create a brand-new repository there.</p>'
    + '<div class="conn-actions"><button class="clink primary" id="rtUseBtn" data-write>Use existing</button>'
    +   '<button class="clink" id="rtNewBtn" data-write>Create new git</button>'
    +   '<button class="clink" id="rtCancelBtn">cancel</button></div>'
    + '</div>';
}

function toggleRepoAddPanel(open) {
  var panel = document.getElementById('repoAddPanel');
  if (!panel) return;
  REPOS.addOpen = (open != null) ? open : panel.hidden;
  panel.hidden = !REPOS.addOpen;
  if (REPOS.addOpen) {
    panel.innerHTML = repoAddPanelHTML();
    var inp = document.getElementById('rt_path');
    var path = function () { return inp ? inp.value.trim() : ''; };
    document.getElementById('rtUseBtn').addEventListener('click', function () { if (path()) { switchRepo(path()); toggleRepoAddPanel(false); } });
    document.getElementById('rtNewBtn').addEventListener('click', function () { if (path()) { createRepo(path()); toggleRepoAddPanel(false); } });
    document.getElementById('rtCancelBtn').addEventListener('click', function () { toggleRepoAddPanel(false); });
    if (inp) { inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && path()) { switchRepo(path()); toggleRepoAddPanel(false); } }); setTimeout(function () { try { inp.focus(); } catch (_) {} }, 30); }
  } else {
    panel.innerHTML = '';
  }
}

(function reposBarWire() {
  var rb = document.getElementById('repoRefresh');
  if (rb) rb.addEventListener('click', loadReposTab);
  var ab = document.getElementById('repoAddBtn');
  if (ab) ab.addEventListener('click', function () { toggleRepoAddPanel(); });
})();

// ===== Connections tab =====
// Device-wide connection CRUD (label/method/host/username/token + commit
// identity), plus the B2 identity-pref control and the "update git config" flow
// for the active repo when its git identity differs from the connection's.
// Connections work with no repo selected (the backend endpoints are repo-free).
var CONNS = { list: [], status: null, edit: null, show: {}, method: 'https', addOpen: false, targetsAll: {} };

function connectionsEnter() { loadConns(); }

async function loadConns() {
  var epoch = repoEpoch;
  var got = await Promise.all([
    syncPost('connection-list'),
    getJSON('/api/sync/status', null),
    syncPost('targets-all')
  ]);
  if (epoch !== repoEpoch) return;
  CONNS.list = (got[0] && got[0].connections) || [];
  CONNS.status = got[1];
  CONNS.targetsAll = (got[2] && got[2].repos) || {};
  SYNC.auths = CONNS.list;  // keep the Sync tab's cache in sync so its chooser is current
  renderConns();
}

// Identity panel: when the active repo uses a connection whose commit identity
// differs from the repo's git config, surface both and offer to reconcile.
function connIdentityHTML() {
  var s = CONNS.status;
  if (!s || !s.repo || !s.connected) return '';
  if (!s.identityMismatch) return '';
  var conn = '<span class="mono">' + esc((s.connName || '—') + ' <' + (s.connEmail || '—') + '>') + '</span>';
  var git = '<span class="mono">' + esc(((s.name || '—') + ' <' + (s.email || '—') + '>')) + '</span>';
  return '<div class="conn-id-card warn">'
    + '<div class="card-h">Identity mismatch ' + iBtn('identity') + '</div>'
    + '<p class="gmuted">The active repo (<span class="mono">' + esc(s.repoName || '') + '</span>) uses connection <strong>' + esc(s.connectionLabel || '') + '</strong>, whose commit identity differs from this repo’s git config. Commits will be attributed to the git-config identity below until you update it.</p>'
    + '<dl class="kv">'
    +   '<dt>connection</dt><dd>' + conn + '</dd>'
    +   '<dt>repo git config</dt><dd>' + git + '</dd>'
    + '</dl>'
    + '<div class="conn-actions"><button class="clink primary" id="idUpdateBtn" data-write>Update git config →</button></div>'
    + '</div>';
}

function wireConnIdentity() {
  var b = document.getElementById('idUpdateBtn');
  if (!b) return;
  b.addEventListener('click', function () {
    var s = CONNS.status || {};
    var name = s.connName || '', email = s.connEmail || '';
    // Scope choice first: this repo only, or device-wide (--global). The chosen
    // scope is handed to the existing before→after confirm (confirmIdentityApply).
    repoDialogClose = chooseIdentityScope(function (scope) { confirmIdentityApply(name, email, scope, s); });
  });
}

// Scope chooser: a small radio overlay (repo vs global) built on the shared
// .lk-confirm-ov markup so it inherits the Escape dispatcher (which defers to any
// .lk-confirm-ov) and the focus-trap. Calls back with 'repo' | 'global'.
function chooseIdentityScope(onChoose) {
  var ov = document.createElement('div');
  ov.className = 'lk-confirm-ov';
  var release = function () {};
  function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); document.removeEventListener('keydown', onKey); release(); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  ov.innerHTML = '<div class="lk-confirm-box">'
    + '<div class="lk-confirm-h">Update git identity — where?</div>'
    + '<div class="lk-confirm-sub">Choose the scope for the new commit name and email. The before/after is shown next, before anything is written.</div>'
    + '<div class="scope-choices">'
    +   '<label class="conn-radio"><input type="radio" name="idScope" value="repo" checked> <span><b>This repo</b> — only the active repository (git config)</span></label>'
    +   '<label class="conn-radio"><input type="radio" name="idScope" value="global"> <span><b>Global (this device)</b> — every repo without its own identity (git config --global)</span></label>'
    + '</div>'
    + '<div class="lk-confirm-acts"><button class="lk-confirm-cancel">Cancel</button><button class="lk-confirm-ok">Continue</button></div>'
    + '</div>';
  document.body.appendChild(ov);
  document.addEventListener('keydown', onKey);
  ov.addEventListener('pointerdown', function (e) { if (e.target === ov) close(); });
  ov.querySelector('.lk-confirm-cancel').addEventListener('click', close);
  ov.querySelector('.lk-confirm-ok').addEventListener('click', function () {
    var sel = ov.querySelector('input[name="idScope"]:checked');
    var scope = (sel && sel.value) === 'global' ? 'global' : 'repo';
    close();
    if (onChoose) onChoose(scope);
  });
  release = (typeof trapFocus === 'function') ? trapFocus(ov) : function () {};
  return close;
}

// Two-step apply: confirm scope (repo/global) with an explicit before→after.
function confirmIdentityApply(name, email, scope, s) {
  var before = (s.name || '—') + ' <' + (s.email || '—') + '>';
  var after = (name || '—') + ' <' + (email || '—') + '>';
  repoDialogClose = lkConfirm({
    danger: false, level: 'tap',
    heading: scope === 'global' ? 'Update global git identity?' : 'Update this repo’s git identity?',
    detail: (scope === 'global'
      ? 'Writes git config --global on this device (affects every repo without its own identity). '
      : 'Writes git config in this repo only. ')
      + 'before: ' + before + '  →  after: ' + after,
    confirmLabel: 'Apply',
    onConfirm: async function () {
      var j = await lkApi('sync/identity', { name: name, email: email, scope: scope, expectedRepo: s.repoPath }, { source: 'sync', returnError: true });
      if (j && j.ok) {
        notify({ msg: 'git identity updated (' + (j.scope || scope) + ')', level: 'ok', source: 'sync' });
        loadConns();
        if (location.hash === '#sync') loadSync();
      } else {
        notify({ msg: (j && j.error) || 'identity update failed', level: 'error', source: 'sync' });
      }
    },
  });
}

// Which repos use a connection: only the active repo's target data is available
// from status, so we can confidently tag the connection the active repo uses.
function connUsedByActive(c) {
  var s = CONNS.status;
  if (!s || !s.repo || !s.connected) return false;
  return s.connectionId === c.id;
}

// Every repo that uses this connection (matched by connectionId against the
// device-wide targets-all map). Read-only; no write path.
function connUsedByRepos(c) {
  var map = CONNS.targetsAll || {};
  var out = [];
  Object.keys(map).forEach(function (key) {
    var e = map[key];
    if (e && e.connectionId === c.id) out.push({ path: key, name: e.repoName || key });
  });
  return out;
}
function connReposHTML(c) {
  var repos = connUsedByRepos(c);
  if (!repos.length) return '<dt>used by</dt><dd class="gmuted">no repos yet</dd>';
  var items = repos.map(function (r) {
    return '<li><span class="mono">' + esc(r.name) + '</span> <span class="gmuted conn-repopath">' + esc(r.path) + '</span></li>';
  }).join('');
  return '<dt>used by</dt><dd><ul class="conn-repolist">' + items + '</ul></dd>';
}

function githubProfile(c) {
  return (c.host || '').toLowerCase() === 'github.com' && (c.method === 'https' || c.method === 'ssh');
}
function connRowHTML(c) {
  var tok = c.hasToken ? 'Saved · encrypted' : 'No token';
  var idPref = (c.identityPref === 'git') ? 'leaves repo git config alone' : 'applies this commit identity';
  var ident = (c.name || c.email) ? esc((c.name || '') + (c.email ? ' <' + c.email + '>' : '')) : '<span class="gmuted">— none —</span>';
  return '<div class="conn-card" data-id="' + c.id + '">'
    + '<div class="conn-head"><span class="conn-label">' + esc(c.label) + '</span>'
    +   (CONNS.status && CONNS.status.preferredId === c.id ? '<span class="conn-tag used">selected for setup</span>' : '')
    +   (connUsedByActive(c) ? '<span class="conn-tag used">used by active repo</span>' : '')
    +   '<span class="gmuted conn-meta">' + esc((c.method || 'https') + ' · ' + (c.host || '') + (c.username ? (' · ' + c.username) : '')) + '</span></div>'
    + '<dl class="kv">'
    +   '<dt>token</dt><dd>' + tok + '</dd>'
    +   '<dt>commit identity</dt><dd>' + ident + '</dd>'
    +   '<dt>identity use</dt><dd class="gmuted">' + idPref + '</dd>'
    +   connReposHTML(c)
    + '</dl>'
    + '<div class="conn-ctrls">'
    +   (githubProfile(c) ? '<button class="clink conn-act" data-connclone="' + c.id + '">Clone with this account</button>' : '')
    +   (REPOS_ACTIVE() ? '<button class="clink conn-act" data-connuse="' + c.id + '" data-write>use on active repo</button>' : '')
    +   (connUsedByActive(c) ? '<button class="clink danger conn-act" data-conndetach="' + c.id + '" data-write>detach from active repo</button>' : '')
    +   '<button class="clink conn-act" data-connedit="' + c.id + '" data-write>edit</button>'
    +   '<button class="clink danger conn-act" data-conndel="' + c.id + '" data-write>delete</button></div>'
    + '</div>';
}

// True when there is an active git repo we can apply a target to.
function REPOS_ACTIVE() { var s = CONNS.status; return !!(s && s.repo); }

// In-tab target form: apply a connection to the active repo (owner/repo/branch).
// Uses the existing per-repo target-save / target-test endpoints.
function connTargetFormHTML(c, t) {
  c = c || {}; t = t || {};
  var s = CONNS.status || {};
  var ownerDef = t.owner || c.username || '';
  var repoDef = t.repo || s.repoName || '';
  var branchDef = t.branch || '';
  return '<div class="conn-form">'
    + '<div class="card-h">' + (t.id ? 'Edit target' : 'Use on active repo') + '</div>'
    + '<p class="gmuted">Applying <strong>' + esc(c.label || 'a connection') + '</strong> to <span class="mono">' + esc(s.repoName || 'the active repo') + '</span>.</p>'
    + '<label class="conn-field"><span class="conn-l">Repository ' + iBtn('repo') + '</span>'
    +   '<span class="ownrepo"><input id="ct_owner" class="hinput" placeholder="owner" value="' + escAttr(ownerDef) + '" autocapitalize="off" autocorrect="off" spellcheck="false"><span class="sl">/</span><input id="ct_repo" class="hinput" placeholder="repo" value="' + escAttr(repoDef) + '" autocapitalize="off" autocorrect="off" spellcheck="false"></span></label>'
    + '<label class="conn-field"><span class="conn-l">Branch</span><input id="ct_branch" class="hinput" value="' + escAttr(branchDef) + '" placeholder="Auto-detect remote default" autocapitalize="off" autocorrect="off" spellcheck="false"></label>'
    + '<label class="conn-field"><span class="conn-l">Label <i class="opt">optional</i></span><input id="ct_label" class="hinput" placeholder="e.g. public release" value="' + escAttr(t.label || '') + '"></label>'
    + '<details class="push-adv"><summary>Advanced</summary><label class="conn-field"><span class="conn-l">Remote name</span><input id="ct_remote" class="hinput" value="' + escAttr(t.remoteName || 'origin') + '" autocapitalize="off" autocorrect="off" spellcheck="false"></label></details>'
    + '<input type="hidden" id="ct_conn" value="' + c.id + '">'
    + '<input type="hidden" id="ct_tid" value="' + (t.id != null ? t.id : '') + '">'
    + '<div class="conn-actions"><button class="clink" id="ctTestBtn">Test</button>'
    +   '<button class="clink primary" id="ctSaveBtn" data-write>Save as default</button>'
    +   '<button class="clink" id="ctCancelBtn">cancel</button></div>'
    + '<div class="conn-result" id="ctResult"></div>'
    + '</div>';
}

function _ctBody() {
  var cid = parseInt(_v('ct_conn'), 10);
  var owner = _v('ct_owner'), repo = _v('ct_repo');
  if (!owner || !repo) return null;
  var conn = (CONNS.list || []).filter(function (c) { return c.id === cid; })[0];
  return { connectionId: cid, owner: owner, repo: repo, branch: _v('ct_branch'), expectedRepo: (CONNS.status || {}).repoPath,
           label: _v('ct_label'), remoteName: _v('ct_remote') || 'origin', method: conn ? conn.method : 'https' };
}

function ctResult(msg, ok) {
  var el = document.getElementById('ctResult'); if (!el) return;
  el.className = 'conn-result ' + (ok ? 'ok' : 'bad');
  el.innerHTML = (ok ? '✓ ' : '✗ ') + esc(msg);
}

function openConnTarget(id, target) {
  var epoch = repoEpoch;
  if (!REPOS_ACTIVE()) { notify({ msg: 'select an active repo first (Repositories tab)', level: 'warn', source: 'sync' }); return; }
  var c = (CONNS.list || []).filter(function (x) { return x.id === id; })[0] || {};
  var panel = document.getElementById('connAddPanel');
  if (!panel) return;
  CONNS.addOpen = true; panel.hidden = false;
  panel.innerHTML = connTargetFormHTML(c, target);
  wireInfoButtons(panel);
  var tb = document.getElementById('ctTestBtn');
  if (tb) tb.addEventListener('click', async function () {
    var b = _ctBody(); if (!b) { ctResult('fill owner and repository first', false); return; }
    tb.disabled = true; var old = tb.textContent; tb.textContent = 'testing…';
    var j = await syncPost('target-test', { connectionId: b.connectionId, owner: b.owner, repo: b.repo, method: b.method });
    if (epoch !== repoEpoch || !tb.isConnected) return;
    tb.disabled = false; tb.textContent = old;
    if (j && j.ok) ctResult('connected' + (j.heads != null ? ' — ' + j.heads + ' branch(es) visible' : ''), true);
    else ctResult((j && (j.message || j.error)) || 'failed', false);
  });
  var sb = document.getElementById('ctSaveBtn');
  if (sb) sb.addEventListener('click', async function () {
    var b = _ctBody(); if (!b) { ctResult('owner and repository required', false); return; }
    b.makeDefault = true;
    var tid = _v('ct_tid'); if (tid) b.id = parseInt(tid, 10);
    sb.disabled = true; var old = sb.textContent; sb.textContent = 'saving…';
    var j = await syncPost('target-save', b);
    if (epoch !== repoEpoch || !sb.isConnected) return;
    sb.disabled = false; sb.textContent = old;
    if (j && j.ok) {
      notify({ msg: j.stage === 'linked' ? 'connected' : (j.stage === 'nobranch' ? 'connected — push to publish' : 'target saved'), level: 'ok', source: 'sync' });
      toggleConnAddPanel(false);
      loadConns();
      if (location.hash === '#sync') loadSync();
    } else if (j) ctResult(j.error || j.message || 'failed', false);
  });
  var cb = document.getElementById('ctCancelBtn');
  if (cb) cb.addEventListener('click', function () { toggleConnAddPanel(false); });
}

function detachConnTarget() {
  var s = CONNS.status; if (!s || !s.target) return;
  repoDialogClose = lkConfirm({
    danger: true, heading: 'Detach from active repo?', confirmLabel: 'Detach',
    detail: 'Removes this repo’s use of the connection and its git remote (' + (s.target.remoteName || 'origin') + '). The connection itself is kept. Local history is untouched.',
    onConfirm: async function () {
      var j = await syncPost('target-delete', { id: s.target.id, removeRemote: true, expectedRepo: s.repoPath });
      if (j && j.ok) { notify({ msg: 'detached', level: 'ok', source: 'sync' }); loadConns(); if (location.hash === '#sync') loadSync(); }
      else if (j) notify({ msg: j.error || 'failed', level: 'error', source: 'sync' });
    },
  });
}

// SSH-key block for the connection form (method === 'ssh'): a button to show or
// generate the device's ed25519 key, a read-only pubkey field once revealed, a
// copy button, and a link to add it to GitHub. Wiring lives in wireSshKeyBlock;
// the generate affordance is gated on the sshKeygen capability from sync status.
function sshKeyCanKeygen() {
  var s = (CONNS && CONNS.status) || {};
  return !!(s.tools && s.tools.sshKeygen);
}
function sshKeyBlockHTML() {
  return '<div class="conn-field ssh-keyblock" id="cnSshKey">'
    + '<span class="conn-l">SSH key ' + iBtn('ssh') + '</span>'
    + '<p class="gmuted ssh-keynote">SSH authenticates with a key pair on this device — no token. Reveal your public key and add it to GitHub.</p>'
    + '<div class="conn-actions"><button type="button" class="clink" id="cnSshShow">Show / generate key</button></div>'
    + '<div class="ssh-keyout" id="cnSshOut"></div>'
    + '</div>';
}

function sshKeyOut(state, data) {
  var el = document.getElementById('cnSshOut');
  if (!el) return;
  if (state === 'loading') { el.innerHTML = '<div class="gmuted">checking for a key…</div>'; return; }
  if (state === 'pubkey') {
    el.innerHTML = '<label class="conn-field"><span class="conn-l">Public key <i class="opt">read-only</i></span>'
      + '<textarea id="cnSshPub" class="hinput ssh-keytext mono" rows="3" readonly>' + esc(data) + '</textarea></label>'
      + '<div class="conn-actions"><button type="button" class="clink" id="cnSshCopy">copy</button>'
      + '<a class="clink ssh-keylink" href="https://github.com/settings/keys" target="_blank" rel="noopener">add this key to GitHub ↗</a></div>';
    var cp = document.getElementById('cnSshCopy');
    if (cp) cp.addEventListener('click', function () { sshKeyCopy(data); });
    return;
  }
  if (state === 'nokey') {
    var canGen = sshKeyCanKeygen();
    el.innerHTML = '<div class="gmuted ssh-keymsg">No SSH key on this device yet'
      + (canGen ? '.' : ' — install <span class="mono">openssh</span> (ssh-keygen) to create one, or use HTTPS + token instead.') + '</div>'
      + (canGen ? '<div class="conn-actions"><button type="button" class="clink primary" id="cnSshGen" data-write>Generate key</button></div>' : '');
    var gb = document.getElementById('cnSshGen');
    if (gb) gb.addEventListener('click', sshKeyGenerate);
    return;
  }
}

function sshKeyCopy(text) {
  var done = function () { notify({ msg: 'public key copied', level: 'ok', source: 'sync' }); };
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () { sshKeyCopyFallback(text, done); }); return; }
  } catch (e) {}
  sshKeyCopyFallback(text, done);
}
function sshKeyCopyFallback(text, done) {
  var ta = document.getElementById('cnSshPub');
  try { if (ta) { ta.focus(); ta.select(); if (document.execCommand('copy')) { done(); return; } } } catch (e) {}
  notify({ msg: 'copy failed — select the key and copy manually', level: 'warn', source: 'sync' });
}

async function sshKeyShow() {
  sshKeyOut('loading');
  var j = await syncPost('ssh-pubkey', { sshKey: _v('cn_sshkey') });
  if (j && j.ok && j.pubkey) sshKeyOut('pubkey', j.pubkey);
  else sshKeyOut('nokey');
}
async function sshKeyGenerate() {
  if (!sshKeyCanKeygen()) { notify({ msg: 'ssh-keygen not available — install openssh or use HTTPS', level: 'warn', source: 'sync' }); return; }
  var gb = document.getElementById('cnSshGen');
  if (gb) { gb.disabled = true; gb.textContent = 'generating…'; }
  var j = await syncPost('ssh-keygen', {});
  if (j && j.ok && j.pubkey) { notify({ msg: 'SSH key generated', level: 'ok', source: 'sync' }); sshKeyOut('pubkey', j.pubkey); }
  else { notify({ msg: (j && j.output) || 'key generation failed', level: 'error', source: 'sync' }); if (gb) { gb.disabled = false; gb.textContent = 'Generate key'; } }
}

function wireSshKeyBlock(panel) {
  var b = (panel || document).querySelector('#cnSshShow');
  if (b) b.addEventListener('click', sshKeyShow);
}

function connFormPanelHTML(c) {
  c = c || {};
  var isEdit = c.id != null;
  var m = CONNS.method || c.method || 'https';
  var methodTabs = '<div class="conn-mtabs">'
    + '<button type="button" class="conn-mtab' + (m === 'https' ? ' on' : '') + '" data-connm="https">HTTPS + token ' + iBtn('token') + '</button>'
    + '<button type="button" class="conn-mtab' + (m === 'ssh' ? ' on' : '') + '" data-connm="ssh">SSH key ' + iBtn('ssh') + '</button>'
    + '<button type="button" class="conn-mtab' + (m === 'manual' ? ' on' : '') + '" data-connm="manual">Manual</button>'
    + '</div>';
  var prefHttps = (c.identityPref || 'connection');
  var idRadios = '<div class="conn-field"><span class="conn-l">Commit identity ' + iBtn('identity') + '</span>'
    + '<label class="conn-radio"><input type="radio" name="cn_idpref" value="connection"' + (prefHttps !== 'git' ? ' checked' : '') + '> Use this connection’s commit identity</label>'
    + '<label class="conn-radio"><input type="radio" name="cn_idpref" value="git"' + (prefHttps === 'git' ? ' checked' : '') + '> Leave the repo’s git config alone</label>'
    + '</div>';
  return '<div class="conn-form">'
    + '<div class="card-h">' + (isEdit ? 'Edit connection' : 'New connection') + '</div>'
    + methodTabs
    + authF('cn_label', 'Label', 'e.g. GitHub (octocat)', c.label || '')
    + authF('cn_host', 'Host', 'github.com', c.host || 'github.com')
    + authF('cn_user', 'Username', 'e.g. octocat', c.username || '')
    + (isEdit ? '<label><input type="checkbox" id="cn_forget"> Forget stored token on save</label>' : '')
    + '<p class="gmuted">Tokens are encrypted on this server. Leave blank to reuse this connection. A replacement overrides Forget.</p>'
    + (m === 'ssh' ? sshKeyBlockHTML() : authPw('cn_token', 'Access token', isEdit ? 'leave blank to keep the stored token' : 'github_pat_… / ghp_…'))
    + (m === 'ssh' ? authF('cn_sshkey', 'SSH private key file (per account)', '~/.ssh/id_ed25519_work', c.sshKey || '') : '')
    + authF('cn_name', 'Commit name (optional)', 'e.g. Octo Cat', c.name || '')
    + authF('cn_email', 'Commit email (optional)', 'octo@example.com', c.email || '')
    + idRadios
    + '<input type="hidden" id="cn_method" value="' + escAttr(m) + '">'
    + '<input type="hidden" id="cn_id" value="' + (isEdit ? c.id : '') + '">'
    + '<div class="conn-actions"><button class="clink primary" id="cnSaveBtn" data-write>Save connection</button>'
    +   '<button class="clink" id="cnCancelBtn">cancel</button></div>'
    + '</div>';
}

function renderConns() {
  var body = document.getElementById('connsBody');
  if (!body) return;
  var idEl = document.getElementById('connIdentity');
  if (idEl) { idEl.innerHTML = connIdentityHTML(); wireConnIdentity(); wireInfoButtons(idEl); }
  var list = CONNS.list || [];
  var cards = list.length
    ? list.map(connRowHTML).join('')
    : '<div class="gmuted">No connections yet. <b>Add</b> one above, then “use on active repo” to link it.</div>';
  body.innerHTML = '<div class="conn-section"><div class="card-h">Connections <span class="gmuted">' + list.length + '</span></div>' + cards + '</div>';
  wireConnsTab(body);
}

function wireConnsTab(body) {
  body.querySelectorAll('[data-connmask]').forEach(function (b) {
    b.addEventListener('click', function () { var id = parseInt(b.getAttribute('data-connmask'), 10); CONNS.show[id] = !CONNS.show[id]; renderConns(); });
  });
  body.querySelectorAll('[data-connedit]').forEach(function (b) {
    b.addEventListener('click', function () { openConnEdit(parseInt(b.getAttribute('data-connedit'), 10)); });
  });
  body.querySelectorAll('[data-conndel]').forEach(function (b) {
    b.addEventListener('click', function () { deleteConn(parseInt(b.getAttribute('data-conndel'), 10)); });
  });
  body.querySelectorAll('[data-connuse]').forEach(function (b) {
    b.onclick = async function () {
      var cid = Number(b.dataset.connuse), s = CONNS.status;
      var c = CONNS.list.find(function (item) { return item.id === cid; });
      if (!s || !s.repo || s.repoPath !== REPO_CACHE.active) return syncToast('Select the repository again.',false);
      if (!c || !githubProfile(c) || (s.target && s.target.host !== 'github.com')) return openConnTarget(cid, null);
      if (!s.remote && !s.target) {
        b.disabled = true;
        var saved = await preferGithub(s.repoPath, cid, s.preferredId);
        b.disabled = false;
        if (!saved) return;
      }
      Harbour.chooseGithub('setup', cid, s.repoPath);
    };
  });
  body.querySelectorAll('[data-connclone]').forEach(function (b) {
    b.onclick = function () { Harbour.chooseGithub('clone', Number(b.dataset.connclone)); };
  });
  body.querySelectorAll('[data-conndetach]').forEach(function (b) {
    b.addEventListener('click', detachConnTarget);
  });
}

function openConnEdit(id) {
  CONNS.edit = (CONNS.list || []).filter(function (c) { return c.id === id; })[0] || null;
  CONNS.method = (CONNS.edit && CONNS.edit.method) || 'https';
  toggleConnAddPanel(true);
}

function toggleConnAddPanel(open) {
  var panel = document.getElementById('connAddPanel');
  if (!panel) return;
  CONNS.addOpen = (open != null) ? open : panel.hidden;
  panel.hidden = !CONNS.addOpen;
  if (!CONNS.addOpen) { panel.innerHTML = ''; CONNS.edit = null; return; }
  panel.innerHTML = connFormPanelHTML(CONNS.edit);
  wireConnFormPanel(panel);
  wireInfoButtons(panel);
}

function wireConnFormPanel(panel) {
  panel.querySelectorAll('[data-connm]').forEach(function (b) {
    b.addEventListener('click', function () {
      // Preserve typed values across a method switch by stashing them onto CONNS.edit.
      CONNS.edit = collectConnForm(true);
      CONNS.method = b.getAttribute('data-connm');
      toggleConnAddPanel(true);
    });
  });
  var save = document.getElementById('cnSaveBtn');
  if (save) save.addEventListener('click', saveConn);
  var cancel = document.getElementById('cnCancelBtn');
  if (cancel) cancel.addEventListener('click', function () { toggleConnAddPanel(false); });
  wireSshKeyBlock(panel);
}

function collectConnForm(keepId) {
  var idv = _v('cn_id');
  var pref = (document.querySelector('input[name="cn_idpref"]:checked') || {}).value || 'connection';
  var o = {
    label: _v('cn_label'), host: _v('cn_host'), username: _v('cn_user'),
    forgetToken: !!document.getElementById('cn_forget')?.checked, token: _v('cn_token'), sshKey: _v('cn_sshkey'), name: _v('cn_name'), email: _v('cn_email'),
    method: _v('cn_method') || CONNS.method || 'https', identityPref: pref
  };
  if (keepId && idv) o.id = parseInt(idv, 10);
  if (keepId && !idv && CONNS.edit && CONNS.edit.id != null) o.id = CONNS.edit.id;
  return o;
}

async function saveConn() {
  var idv = _v('cn_id');
  var body = collectConnForm(false);
  body.verifyGithub = true;
  if (idv) body.id = parseInt(idv, 10);
  if (!body.label) { notify({ msg: 'label required', level: 'error', source: 'sync' }); return; }
  var secretField = document.getElementById('cn_token');
  if (secretField) secretField.value = '';
  var j = await syncPost('connection-save', body);
  if (j && j.ok) {
    notify({ msg: 'connection saved', level: 'ok', source: 'sync' });
    CONNS.list = j.connections || [];
    SYNC.auths = CONNS.list;
    toggleConnAddPanel(false);
    loadConns();
    if (location.hash === '#sync') loadSync();
  } else {
    notify({ msg: (j && j.error) || 'save failed', level: 'error', source: 'sync' });
  }
}

function deleteConn(id) {
  var c = (CONNS.list || []).filter(function (x) { return x.id === id; })[0] || {};
  lkConfirm({
    danger: true, heading: 'Delete connection ' + (c.label || '') + '?',
    detail: 'Removes this saved connection from the device. Repos using it keep their git remote but lose the link back to the connection.',
    confirmLabel: 'Delete',
    onConfirm: async function () {
      var j = await syncPost('connection-delete', { id: id });
      if (j && j.ok) {
        notify({ msg: 'connection deleted', level: 'ok', source: 'sync' });
        CONNS.list = j.connections || [];
        SYNC.auths = CONNS.list;
        loadConns();
        if (location.hash === '#sync') loadSync();
      }
    },
  });
}

(function connsBarWire() {
  var rb = document.getElementById('connRefresh');
  if (rb) rb.addEventListener('click', loadConns);
  var ab = document.getElementById('connAddBtn');
  if (ab) ab.addEventListener('click', function () { CONNS.edit = null; CONNS.method = 'https'; toggleConnAddPanel(); });
})();

// ===== Sync tool =====
async function preferGithub(repo, connectionId, previous) {
  var result = await syncPost('prefer-connection', {expectedRepo:repo, connectionId:connectionId, previous:previous ?? null}, true);
  if (!result.ok) { syncToast(result.output || 'Could not save the connection.', false); return false; }
  syncToast(connectionId == null ? 'Selection cleared.' : 'Account saved for this repository.', true);
  return true;
}
function githubSetupHTML(s, connections) {
  var t = s && s.target;
  var selected = t ? t.connectionId : s && s.preferredId;
  var profiles = (connections || []).filter(githubProfile);
  var missing = selected != null && !profiles.some(function(c){return c.id === selected;});
  var options = profiles.map(function (c) {
    return '<option value="' + c.id + '"' + (selected === c.id ? ' selected' : '') + '>'
      + esc(c.label + (c.username ? ' · ' + c.username : '') + ' · ' + c.method.toUpperCase()) + '</option>';
  }).join('');
  return '<details class="sync-group" id="githubSetup" data-repo="' + escAttr((s && s.repoPath) || '') + '"'
    + ((!s || !s.repo || !s.remote) ? ' open' : '') + '>'
    + '<summary class="synch">GitHub setup</summary><div class="conn-form">'
    + '<label class="conn-field"><span class="conn-l">Task</span><select class="hinput" id="ghTask">'
    + (s && s.repo ? '<option value="github-setup">Connect this local repo</option>' : '')
    + '<option value="github-clone">Clone into a new folder</option>'
    + '<option value="github-create">Create an empty repository on GitHub</option></select></label>'
    + '<label class="conn-field"><span class="conn-l">GitHub connection</span><select class="hinput" id="ghConnection">'
    + (missing ? '<option value="missing" disabled selected>Connection unavailable · choose again</option>' : '')
    + '<option value="">Public access · read only</option>' + options + '</select></label>'
    + (s && s.repo && !s.remote && !t ? '<div id="ghPreference"><button class="clink" id="ghRemember" data-write>Use account for this repository</button>'
      + '<button class="clink" id="ghClear" data-write' + (selected == null ? ' hidden' : '') + '>Clear selection</button>'
      + '<p class="gmuted" id="ghSaved">' + esc(s.preferredLabel ? 'Selected for setup · ' + s.preferredLabel : 'Save a login before adding a remote or making a first commit.') + '</p></div>' : '')
    + '<p class="gmuted">Manage accounts in <a href="#connections" class="xlink">Connections</a>. Public access allows cloning and pulling. Choose a writable account to publish.</p>'
    + '<div id="ghExisting">' + authF('ghUrl', 'GitHub repository URL', 'https://github.com/owner/repo',
      t && t.host === 'github.com' ? 'https://github.com/' + t.owner + '/' + t.repo : '')
    + authF('ghBranch', 'Remote branch', 'Auto-detect branch', t && t.branch)
    + authF('ghRemote', 'Remote name', 'origin', (t && t.remoteName) || 'origin')
    + '<label class="conn-field" id="ghNewBranchField"><span><input type="checkbox" id="ghNewBranch"> Allow publishing a new remote branch</span></label></div>'
    + '<div id="ghCloneFields">' + authF('ghFolder', 'New local folder', 'e.g. Layaider-work')
    + '<p class="gmuted">Relative folders go inside the configured Git workspace.</p></div>'
    + '<div id="ghCreateFields" hidden>' + authF('ghOwner', 'GitHub owner', 'Account or organisation')
    + authF('ghRepo', 'New repository name', 'e.g. Layaider')
    + '<label class="conn-field"><span class="conn-l">Visibility</span><select class="hinput" id="ghVisibility">'
    + '<option value="private">Private</option><option value="public">Public</option></select></label></div>'
    + '<div class="conn-actions"><button class="clink primary" id="ghSubmit" data-write>Continue</button>'
    + '<button class="clink" id="ghGuide">ZIP and multi-device guide</button></div>'
    + '<div class="conn-result" id="ghResult" role="status"></div></div></details>';
}

function wireGithubSetup() {
  var panel = document.getElementById('githubSetup');
  if (!panel) return;
  var task = document.getElementById('ghTask');
  var submit = document.getElementById('ghSubmit');
  var result = document.getElementById('ghResult');
  function show(text, ok) {
    result.textContent = text;
    result.className = 'conn-result ' + (ok ? 'ok' : 'bad');
    if(/choose a saved github|choose an available connection|choose an https connection/i.test(text)){
      LayaGuidance.local(result,[['GitHub connection',picker]]);
    }else if(/enter a github .*url/i.test(text)){
      LayaGuidance.local(result,[['Repository URL',document.getElementById('ghUrl')],['Review connection',submit]]);
    }else if(/review the next task/i.test(text))LayaGuidance.local(result,[['Choose task',task]]);
    else result.insertAdjacentHTML('beforeend',LayaGuidance.markup(text,LayaGuidance.stamp(panel.dataset.repo)));
  }
  var preference = document.getElementById('ghPreference');
  var previous = SYNC.last && SYNC.last.preferredId;
  var picker = document.getElementById('ghConnection');
  if (preference) {
    async function remember(clear) {
      if (!clear && !Number(picker.value)) return show('Choose a saved GitHub account first.', false);
      var cid = clear ? null : Number(picker.value);
      var label = picker.selectedOptions[0].text;
      if (!await preferGithub(panel.dataset.repo, cid, previous)) return;
      if (!panel.isConnected || !SYNC.last || SYNC.last.repoPath !== panel.dataset.repo) return;
      previous = SYNC.last.preferredId = cid;
      SYNC.last.preferredLabel = clear ? null : label;
      if (clear) picker.value = '';
      document.getElementById('ghSaved').textContent = clear ? 'Selection cleared.' : 'Selected for setup · ' + label;
      var reset = document.getElementById('ghClear');
      reset.hidden = clear;
      show('Enter a GitHub URL to validate and connect when ready.', true);
    }
    document.getElementById('ghRemember').onclick = function(){return remember(false);};
    document.getElementById('ghClear').onclick = function(){return remember(true);};
  }
  function fields() {
    if (preference) preference.hidden = task.value !== 'github-setup';
    document.getElementById('ghExisting').hidden = task.value === 'github-create';
    document.getElementById('ghCloneFields').hidden = task.value !== 'github-clone';
    document.getElementById('ghNewBranchField').hidden = task.value !== 'github-setup';
    document.getElementById('ghCreateFields').hidden = task.value !== 'github-create';
    submit.textContent = { 'github-create': 'Review creation', 'github-clone': 'Clone repository',
      'github-setup': 'Validate and connect' }[task.value];
  }
  task.addEventListener('change', function () {
    if (task.value === 'github-clone') {
      document.getElementById('ghBranch').value = '';
      document.getElementById('ghUrl').value = '';
      picker.value = '';
    }
    fields();
  });
  fields();
  document.getElementById('ghGuide').onclick = function () { openDocs('docs/GIT_SYNC.md'); };
  submit.onclick = async function () {
    var action = task.value, epoch = repoEpoch;
    if (picker.selectedIndex < 0 || picker.value === 'missing') return show('Choose an available connection or public read access.', false);
    var body = { connectionId: _v('ghConnection') ? Number(_v('ghConnection')) : null };
    if (action === 'github-create') {
      var selected = SYNC.auths.find(function (item) { return item.id === body.connectionId; });
      if (!selected || selected.method !== 'https') { show('Choose an HTTPS connection with permission to create repositories.', false); return; }
      Object.assign(body, { owner: _v('ghOwner'), repo: _v('ghRepo'), private: _v('ghVisibility') === 'private' });
    } else {
      if (!_v('ghUrl')) { show('Enter a GitHub repository URL.', false); return; }
      Object.assign(body, { url: _v('ghUrl'), branch: _v('ghBranch'), remoteName: _v('ghRemote'),
        path: _v('ghFolder'), expectedRepo: panel.dataset.repo,
        publishBranch: action === 'github-setup' && document.getElementById('ghNewBranch').checked });
    }
    submit.disabled = true;
    show('Checking GitHub…', true);
    try {
      var j = await syncPost(action, body);
      if (epoch !== repoEpoch && !(j && j.active)) return;
      if (!j || !j.ok) { show((j && j.output) || 'GitHub setup failed.', false); return; }
      if (j.confirmation) {
        var c = j.confirmation;
        repoDialogClose = lkConfirm({ heading: 'Create ' + c.repository + ' on GitHub?', confirmLabel: 'Create repository',
          detail: 'Signed in as ' + c.login + '. This will create an empty ' + (c.private ? 'private' : 'public') + ' repository.',
          onConfirm: async function () {
            submit.disabled = true;
            try {
              var created = await syncPost(action, Object.assign({}, body, { confirmation: c }));
              show((created && created.output) || 'Could not confirm creation. Check GitHub before retrying.', !!(created && created.ok));
              if (created && created.ok && epoch === repoEpoch && submit.isConnected) {
                task.value = panel.dataset.repo ? 'github-setup' : 'github-clone';
                fields();
                document.getElementById('ghUrl').value = 'https://github.com/' + created.repository;
                document.getElementById('ghBranch').value = '';
                document.getElementById('ghRemote').value = 'origin';
                document.getElementById('ghNewBranch').checked = false;
                document.getElementById('ghConnection').value = String(body.connectionId);
                show('Created ' + created.repository + '. Review the next task before continuing.', true);
                panel.scrollIntoView({block: 'start'});
                task.focus({preventScroll: true});
              }
              else if (created && created.ok) syncToast(created.output, true);
            } finally { submit.disabled = false; }
          }
        });
        show(j.output, true);
        return;
      }
      syncToast(j.output + (j.warning ? ' ' + j.warning : ''), !j.warning);
      if (j.active) { repoSelected(j.active); return; }
      if (location.hash === '#sync') loadSync();
      else show(j.output, true);
    } finally { submit.disabled = false; }
  };
}

function syncToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'sync' }); }

async function syncPost(action, body, quiet) {
  try {
    var res = await fetch('/api/sync/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    var j = await res.json().catch(function () { return {}; });
    if (!res.ok && quiet) return {ok: false, output: j.output || j.reason || j.error || ('HTTP ' + res.status)};
    if (res.status === 423) { syncToast('locked — aider is running', false); return null; }
    if (!res.ok) { syncToast('failed: ' + (j.error || j.output || res.status), false); return null; }
    if(j.ok&&['apply','fetch','push','pull','switch','github-setup'].includes(action))window.LayaAttention?.refresh('local');
    return j; // may carry ok:false (e.g. ff refused) with real output — caller decides
  } catch (e) { if (quiet) return {ok: false, output: 'The server did not respond.'}; syncToast('server error', false); return null; }
}

function ageStr(epoch) {
  if (!epoch) return 'never';
  var s = Math.max(0, Math.floor(Date.now() / 1000 - epoch));
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}

function kvRow(k, v) { return '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>'; }

function maskUrl(u) {
  if (!u) return u || '';
  // Hide an embedded credential: //user:token@host -> //user:***@host ; //token@host -> //***@host
  return u.replace(/\/\/([^/@]+)@/, function (m, cred) {
    return cred.indexOf(':') >= 0 ? '//' + cred.split(':')[0] + ':***@' : '//***@';
  });
}

// Persistent, in-card result line for Pull/Push (raw git output is the useful
// thing on failure; a transient toast loses it). Held in SYNC so it survives the
// re-render that loadSync triggers; cleared when a fresh action starts.
function syncResultHTML(m) {
  if (!m) return '';
  return '<div class="sync-result ' + (m.ok ? 'ok' : 'bad') + '">'
    + (m.ok ? '✓ ' : '✗ ') + esc(m.text) + LayaGuidance.markup(m.text,LayaGuidance.stamp(m.repo||SYNC.last?.repoPath||REPO_CACHE.active)) + '</div>';
}

function maskToken(t) { if (!t) return ''; return t.length <= 8 ? '\u2022\u2022\u2022\u2022' : (t.slice(0, 4) + '\u2026' + t.slice(-4)); }
function authF(id, label, ph, val) {
  return '<label class="conn-field"><span class="conn-l">' + esc(label) + '</span>'
    + '<input id="' + id + '" class="hinput" placeholder="' + escAttr(ph) + '" value="' + escAttr(val || '') + '" autocapitalize="off" autocorrect="off" spellcheck="false" data-write></label>';
}
function authPw(id, label, ph) {
  return '<label class="conn-field"><span class="conn-l">' + esc(label) + '</span>'
    + '<input id="' + id + '" type="password" class="hinput" placeholder="' + escAttr(ph) + '" autocapitalize="off" autocorrect="off" spellcheck="false" data-write></label>';
}
var SYNC_NEXT = [];
function recCls(id) { return SYNC_NEXT.indexOf(id) >= 0 ? ' rec' : ''; }

function syncStateInfo(s) {
  if (s.conflict) return { label: 'conflict — needs resolving', cls: 'bad',
    text: 'A pull or rebase stopped on conflicts, so the repo is mid-operation.',
    steps: ['Resolve the conflicted files (Git tab) and finish the merge/rebase — or press Abort under Pull to return to before the pull.'] };
  if (!s.remote) return { label: 'Connect to GitHub', cls: 'muted',
    text: 'Choose the GitHub repository and account for this local folder.',
    steps: [] };
  if (!s.hasCommits) return { label: 'No local commits yet', cls: 'muted',
    text: s.tracking ? 'Preview the incoming files before filling this folder.'
      : 'Fetch to check for incoming commits. If GitHub is empty too, add a file and make your first commit here.',
    steps: [s.tracking ? 'Pull the remote branch into this repo to begin work.'
      : 'If GitHub is empty too, add a file, commit it under Git changes, and preview a push to publish the branch.',
      ...(s.tracking ? [] : ['If you expect commits on GitHub, use Fetch to refresh the branch status.'])] };
  if (needsPublishAccount(s) && !s.behind && !s.unrelated && (!s.tracking || s.ahead)) return {
    label: 'Choose an account to publish', cls: 'warn',
    text: 'Select a connection with write access in GitHub setup, then validate it before you preview a push.', steps: [] };
  if (!s.tracking) return { label: 'Waiting for a remote branch', cls: 'warn',
    text: 'Fetch to refresh the comparison. If the remote is empty, preview a push to publish the branch.',
    steps: [] };
  if (s.unrelated) return { label: 'unrelated histories', cls: 'bad',
    text: 'Your local history and the remote share no common starting point — usually a fresh local repo meeting a non-empty remote. Pull/merge refuses this by default.',
    steps: ['Clone the GitHub repository into another folder. Copy your intended ZIP changes into that clone, review them in Git Changes, then commit and push.'] };
  if (s.ahead && s.behind) return { label: s.ahead + ' ahead · ' + s.behind + ' behind (diverged)', cls: 'bad',
    text: 'You and the remote each have commits the other doesn\u2019t.',
    steps: ['Pull with rebase to replay your commits on top of the remote, then Push.',
            'Resolve conflicts if prompted; Abort backs out.'] };
  if (s.behind) return { label: s.behind + ' behind', cls: 'warn',
    text: 'The remote has commits you don\u2019t have yet.',
    steps: ['Pull to bring them in (fast-forward is safe — it won\u2019t rewrite anything).'] };
  if (s.ahead) return { label: s.ahead + ' ahead', cls: 'warn',
    text: 'You have local commits not yet on the remote.', steps: ['Push to upload them.'] };
  return { label: 'Up to date at last fetch', cls: 'ok', text: 'Fetch to check for newer commits from another device.', steps: [] };
}
function needsPublishAccount(s) {
  return !!(s && s.target && s.target.host === 'github.com' &&
    (s.target.anonymous || (s.connectionId != null && !s.connectionLabel)));
}
var NEXT_LABEL = { account: 'Choose account', populate: 'Preview first pull', changes: 'First commit', fetch: 'Fetch', pull: 'Preview pull', push: 'Preview push' };
function syncNext(s) {
  if (s.conflict || !s.remote) return [];
  if (!s.hasCommits) return s.tracking ? ['populate'] : ['changes','fetch'];
  if (!s.tracking) return [needsPublishAccount(s) ? 'account' : 'push', 'fetch'];
  if (s.unrelated) return [];
  if (s.ahead && s.behind) return [];
  if (s.behind) return ['pull'];
  if (s.ahead) return [needsPublishAccount(s) ? 'account' : 'push'];
  return ['fetch'];
}

function renderSyncStatus(s, br, inc, out) {
  var el = document.getElementById('syncStatus');
  if (!s || s.error) {
    el.innerHTML = '<p role="alert">Could not load Sync. Check the connection to Layaider.</p><button class="clink" id="retrySync">Try again</button>';
    document.getElementById('retrySync').onclick = loadSync;
    return;
  }
  if (!s.repo) {
    el.innerHTML = githubSetupHTML(s, SYNC.auths)
      + '<p class="gmuted">Choose or initialise a local folder in <a href="#repos">Repositories</a> to connect an existing project.</p>';
    return;
  }
  // Cache the loaded lists so an in-place re-render (show/hide URL, auth edits)
  // that passes only `s` doesn't blank out the branch dropdown and commit lists.
  if (br !== undefined) SYNC.lastBr = br; else br = SYNC.lastBr;
  if (inc !== undefined) SYNC.lastInc = inc; else inc = SYNC.lastInc;
  if (out !== undefined) SYNC.lastOut = out; else out = SYNC.lastOut;
  SYNC.last = s;
  SYNC_NEXT = syncNext(s);
  var info = syncStateInfo(s);
  // The recommended next step(s) render as real buttons that perform the action.
  // When there's no button path (destructive/manual states), fall back to prose.
  var nextBtns = SYNC_NEXT.map(function (id) {
    return NEXT_LABEL[id] ? '<button class="state-btn' + (id === SYNC_NEXT[0] ? ' rec' : '') + '" data-next="' + id + '">' + NEXT_LABEL[id] + '</button>' : '';
  }).join('');
  var guidance = nextBtns
    ? '<div class="state-next"><span class="state-nextl">Do next</span>' + nextBtns + '</div>'
    : (info.steps.length ? '<ul class="state-steps">' + info.steps.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '');
  var stateBlock = '<div class="syncstate ' + info.cls + '">' + esc(info.label) + '</div>'
    + '<p class="state-text">' + info.text + '</p>' + guidance
    + (s.conflict ? LayaGuidance.markup('',LayaGuidance.stamp(s.repoPath),['conflicts','resume','abort']) :
       s.unrelated ? LayaGuidance.markup('',LayaGuidance.stamp(s.repoPath),['clone','copy','changes','commit','push']) :
       s.ahead && s.behind ? LayaGuidance.markup('',LayaGuidance.stamp(s.repoPath),['rebase','push']) :
       !s.hasCommits && !s.tracking ? LayaGuidance.markup('',LayaGuidance.stamp(s.repoPath),['fetch','add','commit','push']) : '');

  // Each section is its own top-level panel now (Connection / Branch / Pull /
  // Push) so each gets its own sticky/collapsible header.
  el.innerHTML = (s.remote ? syncPinHTML(s) : '')
    + '<div class="sync-status-block">' + stateBlock + '</div>'
    + (SYNC_NEXT.includes('account') ? '' : '<button class="clink" data-next="account">Choose GitHub account</button>')
    + githubSetupHTML(s, SYNC.auths)
    + connectionCardHTML(s)
    + branchBarHTML(s, br)
    + pullHTML(s, inc)
    + pushHTML(s, out);
  el.querySelectorAll('.crow').forEach(wireCommit);
  setStickyOffsets();
}

// Compact connection/target line that stays pinned under the repo selector.
function syncPinHTML(s) {
  if (!s.connected) {
    return '<div class="sync-pin muted"><span class="pin-k">Git remote</span><span class="pin-v">' + esc(s.remote) + ' · ' + esc(s.targetBranch || s.branch || '') + '</span></div>';
  }
  var t = s.target || {};
  return '<div class="sync-pin"><span class="pin-k">connection</span>'
    + '<span class="pin-v">' + esc(s.connectionLabel || (t.anonymous ? 'Public access · read only' : 'No saved account')) + '</span>'
    + '<span class="pin-sub mono">' + esc((t.owner || '?') + '/' + (t.repo || '?') + ' · ' + (t.branch || s.branch || '')) + '</span></div>';
}

// Keep the Sync pin glued just below the (also sticky) repo selector by measuring
// the repobar's rendered height — robust to font/safe-area differences.
function setStickyOffsets() {
  var w = document.querySelector('.repobar-wrap');
  var de = document.documentElement;
  if (!w || !de || !de.style || !de.style.setProperty) return;
  const height = document.querySelector('.bar').offsetHeight;
  de.style.setProperty('--bar-height', height + 'px');
  de.style.setProperty('--pin-top', (height + (w.closest('.bar') ? 0 : w.offsetHeight)) + 'px');
}

// Sync is pure sync-control now. The Connection group is a READ-ONLY summary of
// which repo + target + connection the sync will use, with links to the
// Repositories / Connections tabs to change them. The remote-talk actions
// (Fetch / Check access) stay here since they're sync-control, not management.
function connectionCardHTML(s) {
  return '<div class="sync-group"><div class="synch">Connection <span class="syncn"><a href="#connections" class="xlink">manage connections</a></span></div>'
    + (s.connected ? targetSummaryHTML(s) : chooserHTML(s))
    + '</div>';
}

function targetSummaryHTML(s) {
  var t = s.target || {};
  var shown = SYNC.showUrl ? esc(s.url || '') : esc(maskUrl(s.url) || '—');
  var rows = '<dl class="kv">'
    + kvRow('connection', s.connectionLabel || (s.target && s.target.anonymous ? 'Public access · read only' : 'No saved account'))
    + '<dt>repository</dt><dd class="mono">' + esc((t.owner || '?') + '/' + (t.repo || '?')) + '</dd>'
    + kvRow('branch', (t.branch || s.branch || '—') + ' · ' + (t.remoteName || s.remote || 'origin'))
    + '<dt>remote url</dt><dd class="urlcell"><span class="mono">' + shown + '</span> '
    +   (s.url ? '<button class="clink xlink" id="urlMaskBtn">' + (SYNC.showUrl ? 'hide' : 'show') + '</button>' : '') + '</dd>'
    + kvRow('commit author', (s.name || s.email) ? (s.name + ' <' + s.email + '>') : '— not set —')
    + kvRow('fetched', ageStr(s.lastFetch))
    + '</dl>';
  var actions = '<div class="conn-acts">'
    + '<div class="conn-actgrp">'
    +   '<div class="conn-acth">Sync with remote</div>'
    +   '<div class="conn-actx gmuted">Talk to the remote — no file changes.</div>'
    +   '<div class="conn-btnrow">'
    +     '<button class="conn-btn' + recCls('fetch') + '" id="fetchBtn">Fetch</button>'
    +     (s.hasCommits && !needsPublishAccount(s) ? '<button class="conn-btn" id="testWriteBtn">Check push readiness</button>' : '')
    +   '</div>'
    + '</div>'
    + '<div class="conn-actgrp">'
    +   '<div class="conn-acth">Change target / connection</div>'
    +   '<div class="conn-actx gmuted">Manage which remote this repo uses.</div>'
    +   '<div class="conn-btnrow">'
    +     '<a class="conn-btn xlink" href="#connections">Connections →</a>'
    +     '<a class="conn-btn xlink" href="#repos">Repositories →</a>'
    +   '</div>'
    + '</div>'
    + '</div>';
  return rows + actions;
}

function chooserHTML(s) {
  if (s.remote) {
    return '<p class="sync-sub gmuted">Git already has a remote. Use GitHub setup to link a saved account.</p>'
      + '<dl class="kv">' + kvRow('remote', maskUrl(s.url || '') || s.remote)
      + kvRow('commit author', s.name || s.email ? (s.name + ' <' + s.email + '>') : 'Unset') + '</dl>'
      + '<button id="fetchBtn" class="conn-btn">Fetch</button>';
  }
  return '<p class="sync-sub gmuted">This repo isn’t linked to a remote yet.</p>'
    + '<p class="sync-sub gmuted">Choose a saved login in GitHub setup above, or manage logins on the <a href="#connections" class="xlink">Connections</a> tab. To switch which repo is active, use the <a href="#repos" class="xlink">Repositories</a> tab.</p>';
}

// The Sync page is one panel: these return HTML strings that renderSyncStatus
// composes into #syncStatus (each its own .sync-group). Empty string => the group
// simply isn't there, so nothing appears/moves unexpectedly.
function branchBarHTML(s, br) {
  if (!s || !s.repo) return '';
  br = br || { local: [], remote: [] };
  var opts = '';
  (br.local || []).forEach(function (b) { opts += '<option value="' + escAttr(b) + '"' + (b === br.current ? ' selected' : '') + '>' + esc(b) + '</option>'; });
  (br.remote || []).forEach(function (branch) {
    var prefix = (s.remote || 'origin') + '/';
    if (branch.startsWith(prefix) && (br.local || []).indexOf(branch.slice(prefix.length)) < 0) {
      opts += '<option data-remote-ref="1" value="' + escAttr(branch) + '">' + esc(branch) + ' (remote)</option>';
    }
  });
  return '<div class="sync-group syncbranch">'
    + '<span class="sbcur">branch</span>'
    + '<select id="branchSel" data-write>' + opts + '</select>'
    + '<input id="newBranch" class="hinput sbnew" placeholder="new branch" data-write autocapitalize="off" autocorrect="off" spellcheck="false">'
    + '<button class="clink" id="newBranchBtn" data-write>create</button>'
    + '</div>';
}

function pullHTML(s, incoming) {
  if (!s || !s.repo || (!s.conflict && (!s.remote || !s.hasCommits))) return '';
  // Mid-conflict: the only useful Pull action is to resolve or abort. Driven by
  // the backend's conflict flag, so it survives a reload \u2014 not a one-shot DOM poke.
  if (s.conflict) {
    return '<div class="sync-group"><div class="synch">Pull <span class="syncn syncbad">conflict</span></div>'
      + '<p class="sync-sub gmuted">A pull or rebase stopped on conflicts. Resolve the files on the <strong>Git</strong> tab and finish the merge/rebase, or abort to return to before the pull.</p>'
      + '<button class="sbtn" id="continueBtn" data-write>Continue Git operation</button>'
      + '<button class="sbtn danger" id="abortBtn" data-write>Abort Git operation</button>'
      + syncResultHTML(SYNC.pullMsg)
      + '</div>';
  }
  incoming = incoming || [];
  var n = s.behind || 0;
  var list = incoming.length ? '<div class="cgroup">' + incoming.map(commitRowHTML).join('') + '</div>' : '<div class="gmuted">nothing incoming</div>';
  return '<div class="sync-group"><div class="synch">Pull <span class="syncn">' + n + ' incoming at last fetch</span>' + '</div>'
    + '<p class="sync-sub gmuted">Brings the remote\u2019s commits into your branch (changes files). Fast-forward is safe; rebase replays your commits on top.</p>'
    + list
    + '<div class="syncctrl">'
    + '<button class="sbtn' + recCls('pull') + '" id="pullBtn" data-write' + '>Preview pull<small>fetch and validate incoming commits</small></button>'
    + '<label class="rebasechk"><input type="checkbox" id="rebaseChk" data-write> rebase</label>'
    + '</div>'
    + syncResultHTML(SYNC.pullMsg)
    + '</div>';
}

function pushHTML(s, outgoing) {
  if (!s || !s.repo || !s.remote) return '';
  outgoing = outgoing || [];
  if (!s.hasCommits) {
    return '<div class="sync-group"><div class="synch">Publish</div>'
      + '<p class="sync-sub gmuted">' + (s.tracking
        ? 'Pull the existing GitHub commits into this empty local repository.'
        : 'If GitHub is empty, add files and make your first commit under Git changes. Then return here to preview a push.') + '</p>'
      + syncResultHTML(SYNC.pushMsg)
      + (s.tracking ? '<button class="sbtn rec" id="populateBtn" data-write>Preview first pull</button>' : '')
      + '</div>';
  }
  var n = s.ahead || 0;
  var noUp = !s.upstream;
  var list = outgoing.length ? '<div class="cgroup">' + outgoing.map(commitRowHTML).join('') + '</div>' : '';
  if (needsPublishAccount(s)) {
    return '<div class="sync-group"><div class="synch">Publish</div><p class="gmuted">Connect a writable account to preview a push.</p>'
      + '<button class="clink" data-next="account">Choose GitHub account</button></div>';
  }
  var btn = '<button class="sbtn' + recCls('push') + '" id="pushBtn" data-write>Preview push<small>check the remote and committed changes</small></button>';
  return '<div class="sync-group"><div class="synch">Push <span class="syncn">' + (s.tracking ? n + ' outgoing at last fetch' : 'preview to compare') + (noUp ? ' · sets upstream' : '') + '</span>' + '</div>'
    + '<p class="sync-sub gmuted">Review the destination and outgoing commits before sending them.</p>'
    + list
    + '<input id="pushTag" class="hinput" placeholder="tag this push, e.g. v0.086 (optional)" data-write autocapitalize="off" autocorrect="off" spellcheck="false">'
    + '<div class="syncctrl">'
    + btn
    + '</div>'
    + syncResultHTML(SYNC.pushMsg)
    + '</div>';
}

function wireSync(s) {
  var epoch = repoEpoch;
  wireGithubSetup();
  var fb = document.getElementById('fetchBtn');
  if (fb) fb.addEventListener('click', async function () {
    fb.disabled = true; fb.textContent = 'Fetching…';
    var j = await syncPost('fetch', { expectedRepo: s.repoPath });
    if (epoch !== repoEpoch) return;
    if (j) syncToast(j.ok ? 'Fetch complete' : (j.output || 'Fetch failed'), j.ok);
    loadSync();
  });
  var bs = document.getElementById('branchSel');
  if (bs) bs.addEventListener('change', async function () { bs.disabled = true; var b = this.value; var j = await syncPost('switch', { branch: b, remoteRef: !!this.selectedOptions[0].dataset.remoteRef, expectedRepo: s.repoPath }); if (j && j.ok) syncToast('on ' + b, true); else if (j) syncToast(j.output || 'switch failed', false); loadSync(); });
  var nb = document.getElementById('newBranchBtn');
  if (nb) nb.addEventListener('click', async function () { var name = document.getElementById('newBranch').value.trim(); if (!name) return; nb.disabled = true; var j = await syncPost('create', { name: name, expectedRepo: s.repoPath }); if (j && j.ok) { syncToast('created ' + name, true); loadSync(); } else { if (j) syncToast(j.output || 'create failed', false); nb.disabled = false; } });
  if (!s || !s.repo) return;
  var pullBtn = document.getElementById('pullBtn');
  if (pullBtn) pullBtn.onclick = function () {
    reviewSync('pull', document.getElementById('rebaseChk').checked ? 'rebase' : 'ff', pullBtn);
  };
  ['continue', 'abort'].forEach(function (action) {
    var control = document.getElementById(action + 'Btn');
    if (!control) return;
    control.onclick = function () {
      var run = async function () {
        control.disabled = true;
        var j = await syncPost(action, {expectedRepo: s.repoPath}, true);
        if (epoch !== repoEpoch) return;
        SYNC.pullMsg = {repo:s.repoPath,ok: j.ok, text: j.output};
        loadSync();
      };
      if (action === 'abort') repoDialogClose = lkConfirm({heading: 'Abort the current Git operation?',
        confirmLabel: 'Abort', detail: 'Git will restore the pre-operation state.', onConfirm: run});
      else run();
    };
  });
  var pushBtn = document.getElementById('pushBtn');
  if (pushBtn) pushBtn.onclick = function () { reviewSync('push', 'ff', pushBtn); };
  var pop = document.getElementById('populateBtn');
  if (pop) pop.onclick = function () { reviewSync('populate', 'ff', pop); };
  var umb = document.getElementById('urlMaskBtn');
  if (umb) umb.addEventListener('click', function () { SYNC.showUrl = !SYNC.showUrl; renderSyncStatus(SYNC.last); wireSync(SYNC.last); });
  var tw = document.getElementById('testWriteBtn');
  if (tw) tw.addEventListener('click', async function () {
    tw.disabled = true; var old = tw.textContent; tw.textContent = 'checking…';
    var j = await syncPost('test-write', { expectedRepo: s.repoPath }, true);
    if (epoch !== repoEpoch) return;
    tw.disabled = false; tw.textContent = old;
    SYNC.pushMsg = {repo:s.repoPath,ok: !!(j && j.ok), text: j && j.ok ? 'Push dry run completed. GitHub rules are checked on publish.' : j.output};
    loadSync();
  });
  document.querySelectorAll('[data-next]').forEach(function (button) {
    button.onclick = function () {
      var action = button.dataset.next;
      if (action === 'account') {
        var panel = document.getElementById('githubSetup');
        panel.open = true;
        var task = document.getElementById('ghTask');
        task.value = 'github-setup';
        task.dispatchEvent(new Event('change'));
        panel.scrollIntoView({block:'start'});
        document.getElementById('ghConnection').focus({preventScroll:true});
      }
      if (action === 'changes') { document.querySelector('.gtab[data-gtab="changes"]').click(); location.hash = 'git'; }
      if (action === 'populate' && pop && !pop.disabled) pop.click();
      if (action === 'fetch' && fb && !fb.disabled) fb.click();
      if (action === 'pull' && pullBtn) pullBtn.click();
      if (action === 'push' && pushBtn) pushBtn.click();
    };
  });
  wireInfoButtons();
}

function _v(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; }

async function reviewSync(operation, mode, button) {
  var s = SYNC.last, epoch = repoEpoch;
  if (!s || !s.repoPath) return;
  var field = operation === 'pull' ? 'pullMsg' : 'pushMsg';
  var body = { operation: operation, mode: mode, expectedRepo: s.repoPath, tag: _v('pushTag') };
  button.disabled = true;
  try {
    var j = await syncPost('preview', body, true);
    if (epoch !== repoEpoch) return;
    if (!j || !j.ok) {
      SYNC[field] = { repo:s.repoPath, ok: false, text: (j && j.output) || 'Could not validate the update.' };
      loadSync();
      return;
    }
    var p = j.preview;
    if(operation==='push' && FileReview.needs(j.report)){
      const approval=await reviewSnapshot(j.report,epoch,'Push');
      if(approval===false||epoch!==repoEpoch)return;
      body.integrityConfirm=approval;
    }
    var title = { pull: 'Apply pull', push: 'Push commits', populate: 'Fill empty repository' }[operation];
    var local = 'Local ' + s.repoPath + ' (' + p.local + ')';
    var remote = p.url + ' (' + p.remote + '/' + p.branch + ')';
    var destination = (operation === 'push' ? [local, remote] : [remote, local]).join(' → ')
      + '. Access via ' + (p.connection || (s.target && s.target.anonymous ? 'public access' : 'Git credentials'));
    var detail = destination + '. ' + p.ahead + ' outgoing, ' + p.behind + ' incoming.'
      + (p.head ? ' Local ' + p.head.slice(0, 12) + '.' : ' Local has no commits.')
      + (p.tip ? ' Remote ' + p.tip.slice(0, 12) + '.' : ' The remote branch is empty.')
      + (p.tag ? ' Create tag ' + p.tag + '.' : '')
      + (operation === 'push' && (s.name || s.email) ? ' Local commit author setting is ' + (s.name || '') + ' <' + (s.email || '') + '>.' : '')
      + (p.dirty ? ' Only committed changes will be sent.' : '')
      + (mode === 'rebase' ? ' Rebase replays local commits when the two branches have diverged.' : '');
    repoDialogClose = lkConfirm({ heading: title + '?', detail: detail, confirmLabel: title,
      onConfirm: async function () {
        if (epoch !== repoEpoch) return;
        var applied = await syncPost('apply', Object.assign({}, body, { preview: p }), true);
        if (epoch !== repoEpoch) return;
        SYNC[field] = { repo:s.repoPath, ok: !!(applied && applied.ok), text: (applied && applied.output) || 'Update failed.' };
        loadSync();
      }
    });
  } finally { button.disabled = false; }
}

function getJSON(url, fallback) {
  var read = url.indexOf('/api/sync/') === 0 ? repoFetch(url) : fetch(url);
  return read.then(function (r) { return r.ok ? r.json() : fallback; }).catch(function () { return fallback; });
}
async function loadSync() {
  var epoch = repoEpoch, request = SYNC.request = (SYNC.request || 0) + 1;
  // Independent reads run together (localhost, but still cuts a connected repo
  // briefly flashing as unconnected on a slow call).
  var base = await Promise.all([
    getJSON('/api/sync/status', null),
    getJSON('/api/sync/branches', { local: [], remote: [] }),
    syncPost('connection-list')
  ]);
  if (epoch !== repoEpoch || request !== SYNC.request) return;
  var s = base[0], br = base[1], al = base[2];
  SYNC.auths = (al && al.connections) || [];
  var inc = { commits: [] }, out = { commits: [] };
  if (s && s.repo && s.tracking) {
    var io = await Promise.all([
      getJSON('/api/sync/incoming', { commits: [] }),
      getJSON('/api/sync/outgoing', { commits: [] })
    ]);
    inc = io[0]; out = io[1];
  }
  if (epoch !== repoEpoch || request !== SYNC.request) return;
  renderSyncStatus(s, br || { local: [], remote: [] }, inc.commits || [], out.commits || []);
  wireSync(s);
  Harbour.syncReady(s);
}

// ===== Docs overlay (read-only, in-app) =====
function mdRender(src) {
  function e(s) { return String(s).replace(/[&<>]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]; }); }
  function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function inline(t) {
    t = e(t);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (m, txt, url) {
      if (/^https?:\/\//.test(url)) return '<a href="' + url.replace(/"/g, '') + '" target="_blank" rel="noopener">' + txt + '</a>';
      return '<a href="#" data-doclink="' + url.replace(/"/g, '&quot;') + '">' + txt + '</a>';
    });
    return t;
  }
  var lines = src.split('\n'), out = [], inCode = false, codeBuf = [], list = null;
  function closeList() { if (list) { out.push('</' + list + '>'); list = null; } }
  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i];
    if (/^```/.test(ln)) { if (inCode) { out.push('<pre><code>' + e(codeBuf.join('\n')) + '</code></pre>'); codeBuf = []; inCode = false; } else { closeList(); inCode = true; } continue; }
    if (inCode) { codeBuf.push(ln); continue; }
    var h = ln.match(/^(#{1,6})\s+(.*)$/);
    if (h) { closeList(); out.push('<h' + h[1].length + ' id="' + slug(h[2]) + '">' + inline(h[2]) + '</h' + h[1].length + '>'); continue; }
    if (/^\s*[-*]\s+/.test(ln)) { if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; } out.push('<li>' + inline(ln.replace(/^\s*[-*]\s+/, '')) + '</li>'); continue; }
    if (/^\s*\d+\.\s+/.test(ln)) { if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; } out.push('<li>' + inline(ln.replace(/^\s*\d+\.\s+/, '')) + '</li>'); continue; }
    if (/^\s*>\s?/.test(ln)) { closeList(); out.push('<blockquote>' + inline(ln.replace(/^\s*>\s?/, '')) + '</blockquote>'); continue; }
    if (/^\s*---\s*$/.test(ln)) { closeList(); out.push('<hr>'); continue; }
    if (/^\s*$/.test(ln)) { closeList(); continue; }
    closeList(); out.push('<p>' + inline(ln) + '</p>');
  }
  if (inCode) out.push('<pre><code>' + e(codeBuf.join('\n')) + '</code></pre>');
  closeList();
  return out.join('\n');
}
var _docsRelease = null;
async function openDocs(path, anchor) {
  var ov = document.getElementById('docsOverlay'); if (!ov) return;
  var wasHidden = ov.hidden;
  ov.hidden = false;
  // Trap focus on the initial open; re-entrant openDocs (doc-link navigation)
  // keeps the existing trap.
  if (wasHidden && !_docsRelease && typeof trapFocus === 'function') _docsRelease = trapFocus(ov);
  var body = document.getElementById('docsBody'), title = document.getElementById('docsTitle');
  if (!path) {
    var j = await fetch('/api/docs').then(function (r) { return r.json(); }).catch(function () { return { docs: [] }; });
    title.textContent = 'Docs';
    body.innerHTML = '<ul class="docs-index">' + (j.docs || []).map(function (d) { return '<li><a href="#" data-doclink="' + d.path + '">' + esc(d.title) + '</a></li>'; }).join('') + '</ul>'
      + '<p class="gmuted">Read-only here — edit the files directly via the Files tool or your editor.</p>';
    wireDocLinks(body); return;
  }
  title.textContent = path;
  body.innerHTML = '<div class="gmuted">loading…</div>';
  var jd = await fetch('/api/docs?path=' + encodeURIComponent(path)).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (!jd || jd.error) { body.innerHTML = '<div class="gmuted">could not load ' + esc(path) + '</div>'; return; }
  body.innerHTML = '<p class="gmuted docs-note">Read-only view — edit the file directly to change it.</p>' + mdRender(jd.text);
  wireDocLinks(body);
  if (anchor) { var t = document.getElementById(anchor); if (t) { t.scrollIntoView(); return; } }
  body.scrollTop = 0;
}
function wireDocLinks(scope) {
  scope.querySelectorAll('[data-doclink]').forEach(function (a) {
    a.addEventListener('click', function (ev) { ev.preventDefault(); var p = a.getAttribute('data-doclink'), anc = ''; if (p.indexOf('#') >= 0) { anc = p.split('#')[1]; p = p.split('#')[0]; } openDocs(p, anc); });
  });
}
function closeDocs() { var ov = document.getElementById('docsOverlay'); if (ov) ov.hidden = true; if (_docsRelease) { _docsRelease(); _docsRelease = null; } }

// ===== Info popovers (modeless; one pinned + one transient; scroll with page) =====
var INFO = { pinned: null, transient: null };
var INFO_TEXT = {
  token: { title: 'Access token', body: 'Used as your password over HTTPS. A GitHub <strong>fine-grained</strong> token (repository → Contents: read &amp; write) or a <strong>classic</strong> token with the <code>repo</code> scope. Stored on this device only, masked here. <em>Format:</em> <code>github_pat_…</code> or <code>ghp_…</code>.', doc: { path: 'docs/GIT_SYNC.md', anchor: 'choose-a-github-account' } },
  owner: { title: 'Owner / user', body: 'The account or organization that owns the repo — the part before the slash in <code>owner/repo</code>. For <code>github.com/octocat/layaider</code> the owner is <code>octocat</code>.' },
  repo: { title: 'Repository', body: 'The repository name — the part after the slash. For <code>github.com/octocat/layaider</code> it is <code>layaider</code>. Don\u2019t add <code>.git</code>; Layaider does.' },
  host: { title: 'Host', body: 'The git host. <code>github.com</code> for GitHub; change it for GitHub Enterprise, GitLab, Bitbucket, or a private server.' },
  rname: { title: 'Remote name', body: 'The local name git gives this remote. <code>origin</code> is the conventional default, but you can set your own — handy when a repo has more than one remote.' },
  upstream: { title: 'Upstream (tracking)', body: 'The remote branch your branch compares against for ahead/behind. Format <code>REMOTE/BRANCH</code>, e.g. <code>origin/main</code>. A first push can set it for you.' },
  identity: { title: 'Git identity', body: 'The author name and email recorded on your commits. A missing or wrong identity can get pushes rejected or mis-attributed. Stored in git config on this device.' },
  ssh: { title: 'SSH key', body: 'A key pair on this device; you add the <strong>public</strong> key to GitHub once, and no token is needed afterwards. The private key never leaves the device.', doc: { path: 'docs/GIT_SYNC.md', anchor: 'choose-a-github-account' } },
  // --- general registry: keys reused across Status / Git / other tabs ---
  changes: { title: 'Working changes', body: '<code>staged</code> = ready to commit · <code>mod</code> = tracked files changed but not staged · <code>new</code> = untracked files git isn’t following yet. Stage and commit on the <strong>Git</strong> tab.' },
  aborigin: { title: 'vs origin', body: 'How far your branch is from its upstream: <code>↑N</code> commits ahead (yours, not pushed) and <code>↓N</code> behind (theirs, not pulled). Reconcile on the <strong>Sync</strong> tab.' },
  stub: { title: 'File integrity review', body: 'Open Git to compare changed files with the last commit. Very short files and compact libraries can be intentional.' },
  aiderlock: { title: 'aider lock', body: 'While an aider session is running, file and git writes are locked (HTTP 423) so the two can’t clobber each other. The lock clears when aider exits.' }
};
function closeInfo(which) {
  var s = INFO[which];
  if (s && s.el) {
    if (s.el._repos) { window.removeEventListener('scroll', s.el._repos, true); window.removeEventListener('resize', s.el._repos); }
    if (s.el.parentNode) s.el.parentNode.removeChild(s.el);
  }
  INFO[which] = null;
}
// Position a popover against its anchor: clamp horizontally, and flip above the
// anchor when it would overflow the viewport bottom.
function positionInfo(el, anchorEl) {
  var r = anchorEl.getBoundingClientRect();
  var w = el.offsetWidth || 300, h = el.offsetHeight || 0;
  var vw = document.documentElement.clientWidth, vh = window.innerHeight || document.documentElement.clientHeight;
  var left = r.left + window.scrollX;
  var maxLeft = window.scrollX + vw - 10 - w;
  if (left > maxLeft) left = maxLeft;
  if (left < window.scrollX + 8) left = window.scrollX + 8;
  var top = (h && (r.bottom + 6 + h > vh) && (r.top - 6 - h > 0)) ? (r.top - 6 - h) : (r.bottom + 6);
  el.style.top = (top + window.scrollY) + 'px';
  el.style.left = left + 'px';
}
function buildInfoEl(key, pinned) {
  var d = INFO_TEXT[key] || { title: key, body: '' };
  var el = document.createElement('div');
  el.className = 'ipop' + (pinned ? ' pinned' : '');
  el.innerHTML = '<div class="ipop-h"><span class="ipop-t">' + esc(d.title) + '</span>'
    + '<button class="ipop-pin">' + (pinned ? 'unpin' : 'pin') + '</button>'
    + '<button class="ipop-x" aria-label="close">✕</button></div>'
    + '<div class="ipop-b">' + d.body + '</div>'
    + (d.doc ? '<div class="ipop-f"><a href="#" class="ipop-doc">full docs →</a></div>' : '');
  el.querySelector('.ipop-x').addEventListener('click', function () { closeInfo(pinned ? 'pinned' : 'transient'); });
  el.querySelector('.ipop-pin').addEventListener('click', function () {
    var anc = el._anchor;
    if (pinned) { closeInfo('pinned'); openInfoEl(key, anc, false); }
    else { closeInfo('transient'); openInfoEl(key, anc, true); }
  });
  if (d.doc) el.querySelector('.ipop-doc').addEventListener('click', function (ev) { ev.preventDefault(); openDocs(d.doc.path, d.doc.anchor); });
  return el;
}
function openInfoEl(key, anchorEl, pinned) {
  closeInfo(pinned ? 'pinned' : 'transient');
  var el = buildInfoEl(key, pinned); el._anchor = anchorEl;
  document.body.appendChild(el);
  INFO[pinned ? 'pinned' : 'transient'] = { key: key, el: el };
  positionInfo(el, anchorEl);
  // Track scroll (capture phase catches scrolling ancestors like the modal body)
  // and resize so the popover stays glued to its anchor.
  var repos = function () { positionInfo(el, anchorEl); };
  el._repos = repos;
  window.addEventListener('scroll', repos, true);
  window.addEventListener('resize', repos);
}
function openInfo(key, anchorEl) { openInfoEl(key, anchorEl, false); }
function wireInfoButtons(scope) {
  (scope || document).querySelectorAll('[data-info]').forEach(function (b) {
    if (b._wired) return; b._wired = true;
    b.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); openInfo(b.getAttribute('data-info'), b); });
  });
}
function iBtn(key) { return '<button class="i-btn" data-info="' + key + '" aria-label="info" title="what is this?">\u24D8</button>'; }

(function () {
  var dx = document.getElementById('docsX'); if (dx) dx.addEventListener('click', closeDocs);
  var di = document.getElementById('docsIndexBtn'); if (di) di.addEventListener('click', function () { openDocs(null); });
})();

function syncEnter() { SYNC.pullMsg = null; SYNC.pushMsg = null; loadSync(); }

// ===== Files tool =====
var FB = {
  path: '', show: false, sort: 'name', sortDir: 1, view: 'tree', mode: 'name', filter: '',
  entries: [], loaded: false, timer: null, generation: 0,
  flt: { status: 'all', ignored: 'all', stub: false },
  tree: {}, // dirpath -> { loaded, open, entries }
  allExpanded: false,
};
// Remember the chosen tree/list view across navigation and sessions.
try { var _fv = localStorage.getItem('layaider_fileview'); if (_fv === 'list' || _fv === 'tree') FB.view = _fv; } catch (e) { }

// True when any meta filter (beyond name) narrows the listing — drives the badge.
function fltActiveCount() {
  var n = 0;
  if (FB.flt.status !== 'all') n++;
  if (FB.flt.ignored !== 'all') n++;
  if (FB.flt.stub) n++;
  if (FB.show) n++;
  return n;
}

// Apply the meta filter (status / ignored / stub) + the name filter to a level's
// entries. In list view (keepDirs falsy) folders are filtered like everything
// else — it's the current directory only. In tree view (keepDirs truthy) folders
// always survive name/status/stub filters so the path to a match stays reachable;
// only "hide ignored" can drop a folder. Files are filtered fully in both modes.
function applyMetaFilter(items, keepDirs) {
  var f = FB.filter.toLowerCase();
  var st = FB.flt.status, ig = FB.flt.ignored, stub = FB.flt.stub;
  return items.filter(function (e) {
    if (e.dir) {
      if (keepDirs) return !(ig === 'hide' && e.ignored);
      if (f && e.name.toLowerCase().indexOf(f) < 0) return false;
      if (ig === 'only' && !e.ignored) return false;
      if (ig === 'hide' && e.ignored) return false;
      return st === 'all' && !stub; // status/stub don't apply to folders
    }
    if (f && e.name.toLowerCase().indexOf(f) < 0) return false;
    if (ig === 'only' && !e.ignored) return false;
    if (ig === 'hide' && e.ignored) return false;
    if (stub && !e.stub) return false;
    if (st !== 'all') {
      var s = e.status || 'clean';
      if (st === 'clean') { if (e.status) return false; }
      else if (st === 'staged') { if (s.indexOf('staged') < 0) return false; }
      else if (st === 'modified') { if (s.indexOf('modified') < 0) return false; }
      else if (s !== st) return false;
    }
    return true;
  });
}

var STATUS_RANK = { 'staged+modified': 0, staged: 1, modified: 2, untracked: 3 };
function sortEntries(items) {
  var dir = FB.sortDir;
  return items.slice().sort(function (a, b) {
    if (a.dir !== b.dir) return a.dir ? -1 : 1; // folders first, always
    var r;
    if (FB.sort === 'size') r = (a.size || 0) - (b.size || 0);
    else if (FB.sort === 'mtime') r = (a.mtime || 0) - (b.mtime || 0);
    else if (FB.sort === 'status') r = (STATUS_RANK[a.status] != null ? STATUS_RANK[a.status] : 9) - (STATUS_RANK[b.status] != null ? STATUS_RANK[b.status] : 9);
    else r = a.name.toLowerCase() < b.name.toLowerCase() ? -1 : (a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0);
    if (r === 0 && FB.sort !== 'name') r = a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1;
    return r * dir;
  });
}

function filesToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'files' }); }

async function filesPost(action, body, epoch) {
  if (epoch !== repoEpoch) return null;
  body = Object.assign({}, body, {expectedRepo: REPO_CACHE.active});
  try {
    var res = await fetch('/api/files/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    var j = await res.json().catch(function () { return {}; });
    if (epoch !== repoEpoch) return null;
    if (res.status === 409) loadRepos();
    if (res.status === 423) { filesToast('locked — aider is running', false); return null; }
    if (!res.ok) { filesToast('failed: ' + (j.error || j.output || res.status), false); return null; }
    return j;
  } catch (e) { filesToast('server error', false); return null; }
}

function filesGitPost(action, body, epoch) { return gitPost(action, body, epoch, 'files'); }

function sizeStr(n) { if (n == null) return ''; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' K'; return (n / 1048576).toFixed(1) + ' M'; }
function statusShort(s) { return s === 'untracked' ? 'U' : s === 'modified' ? 'M' : s === 'staged' ? 'S' : s === 'staged+modified' ? 'S+M' : s; }
function statusCls(s) { return s === 'untracked' ? 'warn' : (s && s.indexOf('staged') >= 0) ? 'ok' : 'mod'; }

async function fetchLevel(path) {
  var url = '/api/files/list?path=' + encodeURIComponent(path) + '&show=' + (FB.show ? '1' : '0');
  var d = await repoFetch(url).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (!d || d.error) return { error: (d && d.error) || 'no repo yet' };
  return { entries: d.entries || [] };
}

function fileRetry() {
  if (location.hash === '#files' && FB.mode === 'name') FB.timer = setTimeout(loadFiles, 2000);
}

// Each navigation invalidates previous lists, search results and recursive loads.
function nextFileRequest() {
  clearTimeout(FB.timer);
  var btn = document.getElementById('treeExpandBtn');
  if (btn) btn.disabled = false;
  updateTreeBtn();
  return ++FB.generation;
}

async function loadFiles() {
  if (FB.mode === 'content') return doGrep(FB.filter);
  var generation = nextFileRequest();
  renderCrumb();
  if (!REPO_CACHE.active) {
    document.getElementById('fileList').innerHTML = '<div class="gmuted"><a href="#repos">Choose a repository</a> to browse files.</div>';
    return;
  }
  if (FB.view === 'tree') {
    FB.tree = {}; FB.allExpanded = false;
    await loadTreeLevel(FB.path);   // tree is rooted at the current folder, like the list
    if (generation === FB.generation) updateTreeBtn();
    return;
  }
  var el = document.getElementById('fileList');
  var r = await fetchLevel(FB.path);
  if (generation !== FB.generation) return;
  if (r.error) {
    FB.loaded = false;
    el.className = '';
    el.innerHTML = '<div class="gmuted">' + esc(r.error) + ' — rechecking…</div>';
    fileRetry();
    return;
  }
  FB.loaded = true;
  FB.entries = r.entries;
  renderFileList();
}

async function loadTreeLevel(path) {
  var generation = FB.generation;
  var node = FB.tree[path];
  if (node && node.loaded) { node.open = true; renderTree(); return; }
  if (!node) node = FB.tree[path] = { loaded: false, open: true, entries: [] };
  var r = await fetchLevel(path);
  if (generation !== FB.generation) return;
  if (r.error) {
    if (path === FB.path) {
      FB.loaded = false;
      var el = document.getElementById('fileList');
      el.className = '';
      el.innerHTML = '<div class="gmuted">' + esc(r.error) + ' — rechecking…</div>';
      fileRetry();
    }
    return;
  }
  node.loaded = true; node.open = true; node.entries = r.entries;
  FB.loaded = true;
  renderTree();
}

function toggleTreeDir(path) {
  var node = FB.tree[path];
  if (node && node.loaded) { node.open = !node.open; renderTree(); }
  else loadTreeLevel(path);
}

// Open every folder in the tree, lazy-loading levels as we go.
async function expandAllTree() {
  var generation = FB.generation;
  var btn = document.getElementById('treeExpandBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'expanding…'; }
  async function load(path) {
    var node = FB.tree[path];
    if (!node || !node.loaded) {
      var r = await fetchLevel(path);
      if (generation !== FB.generation || r.error) return;
      node = FB.tree[path] = { loaded: true, open: true, entries: r.entries };
    }
    node.open = true;
    var dirs = node.entries.filter(function (e) { return e.dir; });
    for (var i = 0; generation === FB.generation && i < dirs.length; i++) await load(dirs[i].path);
  }
  await load(FB.path);
  if (generation !== FB.generation) return;
  FB.allExpanded = true;
  if (btn) btn.disabled = false;
  renderTree();
}

// Collapse everything back to the top level (root stays open).
function collapseAllTree() {
  Object.keys(FB.tree).forEach(function (p) { FB.tree[p].open = p === FB.path; });
  FB.allExpanded = false;
  renderTree();
}

// Open the tree down to `path` (used when switching to tree from a subfolder).
async function expandToPath(path) {
  var generation = FB.generation;
  var parts = path.split('/'), cur = '';
  for (var i = 0; i < parts.length; i++) {
    cur = cur ? (cur + '/' + parts[i]) : parts[i];
    var node = FB.tree[cur];
    if (!node || !node.loaded) {
      var r = await fetchLevel(cur);
      if (generation !== FB.generation) return;
      if (r.error) break;
      FB.tree[cur] = { loaded: true, open: true, entries: r.entries };
    } else { node.open = true; }
  }
  renderTree();
}

function updateTreeBtn() {
  var btn = document.getElementById('treeExpandBtn');
  if (!btn) return;
  btn.hidden = !(FB.view === 'tree' && FB.mode === 'name');
  btn.textContent = FB.allExpanded ? 'collapse all' : 'expand all';
}

function fileBadges(e) {
  var b = '';
  if (e.status) b += '<span class="fbadge ' + statusCls(e.status) + '">' + statusShort(e.status) + '</span>';
  if (e.stub) b += '<span class="fbadge stub">review</span>';
  if (e.ignored) b += '<span class="fbadge ign">ign</span>';
  return b;
}

function emptyMsg() { return (fltActiveCount() || FB.filter) ? 'no matches' : 'empty'; }

function renderTree() {
  var el = document.getElementById('fileList');
  el.className = 'fl-tree';
  var rows = [];
  function walk(path, depth) {
    var node = FB.tree[path];
    if (!node || !node.loaded) return;
    sortEntries(applyMetaFilter(node.entries, true)).forEach(function (e) {
      // Cap the indent step so deep nesting doesn't march off a phone screen;
      // chevrons + (later) sticky parents carry the depth instead.
      var pad = ' style="padding-left:' + (10 + Math.min(depth, 6) * 14) + 'px"';
      if (e.dir) {
        var child = FB.tree[e.path];
        var open = !!(child && child.open && child.loaded);
        rows.push('<button class="frow dir ftnode" data-tdir="' + encodeURIComponent(e.path) + '"' + pad + ' title="tap name to open, chevron to expand"><span class="fic tchev' + (open ? ' open' : '') + '" aria-label="expand">▸</span><span class="fname">' + esc(e.name) + '</span>' + (e.ignored ? '<span class="fbadge ign">ign</span>' : '') + '</button>');
        if (open) walk(e.path, depth + 1);
      } else {
        rows.push('<button class="frow file ftnode" data-file="' + encodeURIComponent(e.path) + '"' + pad + '><span class="fic">·</span><span class="fname">' + esc(e.name) + '</span>' + fileBadges(e) + '<span class="fsize">' + sizeStr(e.size) + '</span></button>');
      }
    });
  }
  walk(FB.path || '', 0);
  if (!rows.length) { el.innerHTML = '<div class="gmuted">' + emptyMsg() + '</div>'; return; }
  el.innerHTML = rows.join('');
  el.querySelectorAll('.frow.dir').forEach(function (b) {
    b.addEventListener('click', function (e) {
      var path = decodeURIComponent(b.dataset.tdir);
      // chevron → expand/collapse in place; folder name → open it (drill in), keeping
      // the current view (the tree re-roots at it; the list shows it).
      if (e.target.closest('.tchev')) { toggleTreeDir(path); }
      else { FB.path = path; loadFiles(); }
    });
  });
  el.querySelectorAll('.frow.file').forEach(function (b) { b.addEventListener('click', function () { openWorkingFile(decodeURIComponent(b.dataset.file)); }); });
  updateTreeBtn();
  updateTreeSticky();
}

// Sticky stacked parent-folder headers: as you scroll a deep tree, the folders you
// are inside pin and stack at the top (capped at SETTINGS.treeStickCap; beyond it
// the shallowest scroll off and return when you scroll back up). The flat row list
// makes this JS-driven: derive the topmost-visible row's ancestor folders.
function updateTreeSticky() {
  var host = document.getElementById('treeSticky');
  if (!host) return;
  if (FB.view !== 'tree' || FB.mode !== 'name') { host.hidden = true; host.innerHTML = ''; return; }
  var pinTop = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--pin-top'), 10) || 112;
  // Stable line at the pin position — feeding the stack height back in made the set
  // jump as the stack grew/shrank, which read as "too much snap".
  var rows = document.querySelectorAll('#fileList .frow');
  var topRow = null;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getBoundingClientRect().top < pinTop + 1) topRow = rows[i]; else break;
  }
  if (!topRow) { host.hidden = true; host.innerHTML = ''; return; }
  var path = topRow.dataset.tdir ? decodeURIComponent(topRow.dataset.tdir)
    : (topRow.dataset.file ? decodeURIComponent(topRow.dataset.file) : '');
  var parts = path.split('/'); parts.pop();          // drop the leaf — keep ancestor folders
  var anc = [], cur = '';
  parts.forEach(function (seg) { cur = cur ? cur + '/' + seg : seg; anc.push({ name: seg, path: cur }); });
  var root = FB.path || '';
  if (root) anc = anc.filter(function (a) { return a.path.indexOf(root + '/') === 0; });  // only folders inside the current root
  var rootDepth = root ? root.split('/').length : 0;
  var cap = SETTINGS.treeStickCap || 8;
  var shown = anc.length > cap ? anc.slice(anc.length - cap) : anc;   // keep the deepest `cap`
  if (!shown.length) { host.hidden = true; host.innerHTML = ''; return; }
  host.hidden = false;
  host.innerHTML = shown.map(function (a) {
    var depth = Math.max(0, a.path.split('/').length - 1 - rootDepth);
    return '<button class="tsrow" data-tspath="' + encodeURIComponent(a.path) + '" style="padding-left:' + (10 + Math.min(depth, 6) * 14) + 'px"><span class="fic">▸</span><span class="fname">' + esc(a.name) + '</span></button>';
  }).join('');
}
// Tapping a pinned ancestor scrolls back up to that folder in the tree.
document.addEventListener('click', function (e) {
  var b = e.target.closest ? e.target.closest('.tsrow') : null;
  if (!b) return;
  var row = document.querySelector('#fileList .frow.dir[data-tdir="' + b.dataset.tspath + '"]');
  if (row) {
    var pinTop = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--pin-top'), 10) || 112;
    window.scrollTo({ top: window.scrollY + row.getBoundingClientRect().top - pinTop, behavior: 'smooth' });
  }
});

async function doGrep(qstr) {
  var generation = nextFileRequest();
  var el = document.getElementById('fileList');
  el.className = '';
  if (!qstr) { el.innerHTML = '<div class="gmuted">type to search file contents…</div>'; return; }
  el.innerHTML = '<div class="gmuted">searching…</div>';
  var d = await repoFetch('/api/files/grep?q=' + encodeURIComponent(qstr)).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (generation !== FB.generation) return;
  if (!d || d.error) { el.innerHTML = '<div class="gmuted">search failed</div>'; return; }
  var matches = d.matches || [];
  if (!matches.length) { el.innerHTML = '<div class="gmuted">no matches</div>'; return; }
  el.innerHTML = matches.map(function (m) {
    var hits = m.hits.map(function (h) {
      return '<button class="grhit" data-file="' + encodeURIComponent(m.file) + '" data-line="' + h.line + '"><span class="grln">' + h.line + '</span><span class="grtext">' + esc(h.text) + '</span></button>';
    }).join('');
    return '<div class="grfile"><div class="grname">' + esc(m.file) + ' <span class="grcount">' + m.hits.length + '</span></div>' + hits + '</div>';
  }).join('') + (d.truncated ? '<div class="gmuted">results truncated</div>' : '');
  el.querySelectorAll('.grhit').forEach(function (b) {
    b.addEventListener('click', function () { openWorkingFile(decodeURIComponent(b.dataset.file), parseInt(b.dataset.line, 10)); });
  });
}

function filesSearch() {
  if (FB.mode === 'content') doGrep(FB.filter);
  else if (FB.view === 'tree') renderTree();
  else renderFileList();
}

function renderCrumb() {
  var el = document.getElementById('fileCrumb');
  if (FB.mode === 'content') { el.innerHTML = ''; return; }
  var parts = FB.path ? FB.path.split('/') : [];
  var html = '<button class="crumbseg" data-cp="">repo</button>';
  var acc = '';
  parts.forEach(function (p) { acc = acc ? acc + '/' + p : p; html += '<span class="crumbsep">/</span><button class="crumbseg" data-cp="' + encodeURIComponent(acc) + '">' + esc(p) + '</button>'; });
  el.innerHTML = html;
  el.querySelectorAll('.crumbseg').forEach(function (b) { b.addEventListener('click', function () { FB.path = decodeURIComponent(b.dataset.cp); loadFiles(); }); });
}

function renderFileList() {
  var el = document.getElementById('fileList');
  el.className = 'fl-list';
  var items = sortEntries(applyMetaFilter(FB.entries));
  var arrow = FB.sortDir < 0 ? '▾' : '▴';
  function hcol(key, label) {
    var on = FB.sort === key;
    return '<button class="fhcol c-' + key + (on ? ' on' : '') + '" data-sort="' + key + '">' + label + (on ? '<span class="sarrow">' + arrow + '</span>' : '') + '</button>';
  }
  var head = '<div class="fhead">' + hcol('name', 'name') + hcol('status', 'status') + hcol('size', 'size') + hcol('mtime', 'modified') + '</div>';
  if (!items.length) { el.innerHTML = head + '<div class="gmuted">' + emptyMsg() + '</div>'; wireHead(el); return; }
  el.innerHTML = head + items.map(function (e) {
    var mt = e.mtime ? ageStr(e.mtime) : '';
    if (e.dir) return '<button class="frow dir flrow" data-dir="' + encodeURIComponent(e.path) + '"><span class="c-name"><span class="fic">▸</span><span class="fname">' + esc(e.name) + '</span>' + (e.ignored ? '<span class="fbadge ign">ign</span>' : '') + '</span><span class="c-status"></span><span class="c-size"></span><span class="c-mtime">' + mt + '</span></button>';
    return '<button class="frow file flrow" data-file="' + encodeURIComponent(e.path) + '"><span class="c-name"><span class="fic">·</span><span class="fname">' + esc(e.name) + '</span></span><span class="c-status">' + fileBadges(e) + '</span><span class="c-size">' + sizeStr(e.size) + '</span><span class="c-mtime">' + mt + '</span></button>';
  }).join('');
  wireHead(el);
  el.querySelectorAll('.frow.dir').forEach(function (b) { b.addEventListener('click', function () { FB.path = decodeURIComponent(b.dataset.dir); loadFiles(); }); });
  el.querySelectorAll('.frow.file').forEach(function (b) { b.addEventListener('click', function () { openWorkingFile(decodeURIComponent(b.dataset.file)); }); });
}

function wireHead(el) {
  el.querySelectorAll('.fhcol').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.dataset.sort;
      if (FB.sort === k) FB.sortDir = -FB.sortDir;
      else { FB.sort = k; FB.sortDir = (k === 'name') ? 1 : -1; }
      renderFileList();
    });
  });
}

function metaEditHTML(file, meta) {
  var ro = [];
  function row(k, v) { if (v === null || v === undefined || v === '') return; ro.push('<div class="mrow"><span class="mk">' + k + '</span><span class="mv">' + esc(String(v)) + '</span></div>'); }
  row('size', meta.size != null ? meta.size + ' bytes' : null);
  row('lines', meta.lines);
  row('modified', meta.mtime ? ageStr(meta.mtime) : null);
  row('status', meta.status || 'clean');
  if (meta.binary) row('binary', 'yes');
  var ig;
  if (!meta.ignored) {
    ig = '<span class="mv mvedit">not ignored <button class="clink" id="fvIgnoreAdd" data-write>add to .gitignore</button></span>';
  } else if (meta.ignoredRepoLevel) {
    ig = '<span class="mv mvedit"><span class="fbadge warn">ignored</span> <button class="clink" id="fvIgnoreRemove" data-write>remove from .gitignore</button> <button class="clink danger" id="fvForceAdd" data-write>force add…</button></span>';
  } else {
    ig = '<span class="mv mvedit"><span class="fbadge warn">ignored by default</span> <span class="gmuted">(' + esc(meta.ignoreSource || 'global') + ')</span> <button class="clink danger" id="fvForceAdd" data-write>force add…</button></span>';
  }
  return '<div class="metasec open"><button class="metahead"><span class="vgchev">▸</span>file details</button><div class="metabody">'
    + ro.join('')
    + '<div class="mrow edit"><span class="mk">gitignore</span>' + ig + '</div>'
    + '<div class="mrow edit"><span class="mk">rename</span><span class="mv mvedit"><input id="fvRename" class="hinput" value="' + escAttr(file) + '" data-write autocapitalize="off" autocorrect="off" spellcheck="false"><button class="clink" id="fvRenameBtn" data-write>apply</button></span></div>'
    + '<div class="mrow edit"><span class="mk">exec</span><span class="mv"><label class="execlbl"><input type="checkbox" id="fvExec" ' + (meta.exec ? 'checked' : '') + ' data-write> executable</label></span></div>'
    + '<div class="mrow edit"><span class="mk">git</span><span class="mv" id="fvActions"></span></div>'
    + '</div></div>';
}

function fvQuickActionsHTML(meta) {
  var s = meta.status || '';
  var b = [];
  if (s.indexOf('staged') >= 0) b.push('<button class="clink" data-qa="unstage" data-write>unstage</button>');
  if (s === 'untracked' || s.indexOf('modified') >= 0) b.push('<button class="clink" data-qa="stage" data-write>stage</button>');
  if (!b.length) b.push('<span class="gmuted">clean</span>');
  return b.join(' ');
}

async function openWorkingFile(file, gotoLine) {
  var epoch = repoEpoch, request = ++fileViewRequest;
  FV = null;
  var body = document.getElementById('fileBody');
  document.getElementById('fileBack').textContent = '← files';
  var title = document.getElementById('fileTitle');
  title.title = title.textContent = file;
  body.innerHTML = '<div class="gmuted">loading…</div>';
  document.getElementById('fileLayer').hidden = false;
  var diff = await repoFetch('/api/files/diff?path=' + encodeURIComponent(file)).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch || request !== fileViewRequest) return;
  var meta = await repoFetch('/api/files/meta?path=' + encodeURIComponent(file)).then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch || request !== fileViewRequest || !visible('fileLayer')) return;
  if (!meta || meta.error) {
    body.innerHTML = '<div class="gmuted">' + esc((meta && meta.error) || 'File unavailable. Refresh the list and try again.') + '</div>';
    return;
  }
  var diffText = (diff && diff.diff) || '';
  FV = {
    work: true, hash: null, file: file, diff: diffText, meta: meta || {}, content: null, binary: false,
    folds: [], outline: [], collapsed: {}, query: '', matches: [], mi: 0, curLine: 0, mode: 'content',
    added: fvParseAdded(diffText), pendingJump: gotoLine || 0,
  };
  body.innerHTML =
    '<div class="lc-bar"><button id="lcEdit">Edit text</button><button id="lcCompare">Compare / restore</button></div>'+
    metaEditHTML(file, FV.meta)
    + '<div class="fvtabs"><button class="fvtab" data-fvmode="diff">Diff</button><button class="fvtab current" data-fvmode="content">Content</button></div>'
    + fvToolbarHTML()
    + '<div class="outlinesec" id="fvOutline" hidden></div>'
    + '<div id="fvMain"></div>'
    + '<div class="cdactions" id="fvDanger"></div>';
  document.getElementById('lcEdit').onclick=()=>desktopEdit(file);
  document.getElementById('lcCompare').onclick=()=>openControls('compare',file);
  wireViewerCommon();
  document.getElementById('fvActions').innerHTML = fvQuickActionsHTML(FV.meta);
  document.getElementById('fvActions').querySelectorAll('[data-qa]').forEach(function (b) {
    b.addEventListener('click', async function () {
      var r = await filesGitPost(b.dataset.qa, { file: file }, epoch);
      if (r) { filesToast(b.dataset.qa + 'd', true); openWorkingFile(file); if (location.hash === '#files') loadFiles(); }
    });
  });
  document.getElementById('fvRenameBtn').addEventListener('click', async function () {
    var to = document.getElementById('fvRename').value.trim();
    if (!to || to === file) return;
    var r = await filesPost('rename', { path: file, to: to }, epoch);
    if (r && r.ok) { filesToast('renamed → ' + to, true); openWorkingFile(r.to || to); if (location.hash === '#files') loadFiles(); }
    else if (r) filesToast(r.output || 'rename failed', false);
  });
  document.getElementById('fvExec').addEventListener('change', async function () {
    var r = await filesPost('chmod', { path: file, exec: this.checked }, epoch);
    if (r && r.ok) filesToast('mode updated', true); else if (r) { filesToast(r.output || 'chmod failed', false); this.checked = !this.checked; }
  });
  var igAdd = document.getElementById('fvIgnoreAdd');
  if (igAdd) igAdd.addEventListener('click', function () {
    function addRule() {
      return filesPost('ignore-add', { path: file }, epoch).then(function (r) {
        if (r && r.ok) { filesToast('added to .gitignore', true); openWorkingFile(file); if (location.hash === '#files') loadFiles(); }
        else if (r) filesToast(r.output || 'failed', false);
      });
    }
    var tracked = !!(FV && FV.meta && FV.meta.tracked);
    if (!tracked) { addRule(); return; }
    // A .gitignore rule alone does NOT stop git tracking an already-tracked file,
    // and history/remote still hold it. The correct action is untrack + ignore.
    repoDialogClose = lkConfirm({
      heading: file + ' is already tracked',
      detail: 'Adding it to .gitignore won\u2019t stop git from tracking it, and if it\u2019s been pushed the remote and past commits still contain it. "Untrack & ignore" runs git rm --cached \u2014 it stops tracking the file and adds the ignore rule, while keeping the file on disk. History and any remote are not rewritten.',
      confirmLabel: 'Untrack & ignore',
      onConfirm: async function () {
        var u = await filesPost('untrack', { path: file }, epoch);
        if (!u || !u.ok) { if (u) filesToast(u.output || 'untrack failed', false); return; }
        filesToast('untracked ' + file, true);
        await addRule();
      },
    });
  });
  var igRem = document.getElementById('fvIgnoreRemove');
  if (igRem) igRem.addEventListener('click', async function () { var r = await filesPost('ignore-remove', { path: file }, epoch); if (r && r.ok) { filesToast('removed from .gitignore', true); openWorkingFile(file); if (location.hash === '#files') loadFiles(); } else if (r) filesToast(r.output || 'failed', false); });
  var fAdd = document.getElementById('fvForceAdd');
  if (fAdd) fAdd.addEventListener('click', function () {
    openSheet('git add -f -- ' + file, 'Force-adds ' + file + ', overriding the ignore rule. Ignored files are usually ignored on purpose (build output, deps, secrets) — only do this for a file you mean to commit.',
      async function () { var r = await filesPost('force-add', { path: file }, epoch); if (r && r.ok) { filesToast('force-added ' + file, true); closeSheet(); openWorkingFile(file); if (location.hash === '#files') loadFiles(); } else if (r) filesToast(r.output || 'failed', false); });
  });
  var danger = '';
  if ((FV.meta.status || '').indexOf('modified') >= 0) danger += '<button class="clink danger" id="fvDiscard" data-write>discard changes…</button>';
  danger += '<button class="clink danger" id="fvDelete" data-write>delete file…</button>';
  document.getElementById('fvDanger').innerHTML = danger;
  var disc = document.getElementById('fvDiscard');
  if (disc) disc.addEventListener('click', function () {
    openSheet('git stash push -- ' + file, 'Stashes your working changes to ' + file + '. Recoverable from the stash.',
      async function () { var r = await filesGitPost('discard', { file: file }, epoch); if (r) { filesToast('discarded changes', true); closeSheet(); openWorkingFile(file); if (location.hash === '#files') loadFiles(); } });
  });
  document.getElementById('fvDelete').addEventListener('click', function () {
    openSheet('delete ' + file, 'Removes ' + file + '. Tracked files are git-rm\u2019d (recoverable from history); untracked files are gone for good.',
      async function () { var r = await filesPost('delete', { path: file }, epoch); if (r && r.ok) { filesToast('deleted ' + file, true); closeSheet(); document.getElementById('fileLayer').hidden = true; if (location.hash === '#files') loadFiles(); } else if (r) filesToast(r.output || 'delete failed', false); });
  });
  fvSetMode('content');
}

// Reflect FB.flt / FB.show / view state into the bar + filter panel chrome.
function updateFltUI() {
  document.querySelectorAll('#fileFilterPanel .fltchips').forEach(function (g) {
    var cur = FB.flt[g.dataset.flt];
    g.querySelectorAll('.chip').forEach(function (c) { c.classList.toggle('current', c.dataset.v === cur); });
  });
  var stub = document.getElementById('fltStub'); if (stub) stub.checked = FB.flt.stub;
  var hid = document.getElementById('fltHidden'); if (hid) hid.checked = FB.show;
  var btn = document.getElementById('fileFilterBtn');
  if (btn) { var n = fltActiveCount(); btn.textContent = n ? 'filter · ' + n : 'filter'; btn.classList.toggle('on', !!n); }
  document.querySelectorAll('#fileView .segbtn').forEach(function (b) { b.classList.toggle('current', b.dataset.view === FB.view); });
  updateTreeBtn();
}

function resetFileBrowser() {
  FB.tree = {}; FB.entries = []; FB.loaded = false; FB.allExpanded = false;
  nextFileRequest();
  FB.path = ''; FB.filter = ''; FB.mode = 'name';
  var ff = document.getElementById('fileFilter'); if (ff) { ff.value = ''; ff.placeholder = 'filter by name…'; }
  var fm = document.getElementById('fileMode'); if (fm) fm.value = 'name';
  updateFltUI();
}

function filesEnter() {
  resetFileBrowser();
  loadFiles();
}

(function filesWire() {
  var ff = document.getElementById('fileFilter');
  if (!ff) return;
  ff.addEventListener('input', debounce(function () { FB.filter = ff.value.trim(); filesSearch(); }, 250));
  document.getElementById('fileMode').addEventListener('change', function () {
    FB.mode = this.value;
    ff.placeholder = FB.mode === 'content' ? 'search file contents…' : 'filter by name…';
    renderCrumb();
    updateTreeBtn();
    if (FB.mode === 'content') doGrep(FB.filter); else loadFiles();
  });
  document.querySelectorAll('#fileView .segbtn').forEach(function (b) {
    b.addEventListener('click', function () {
      if (FB.view === b.dataset.view) return;
      FB.view = b.dataset.view;
      try { localStorage.setItem('layaider_fileview', FB.view); } catch (e) { }
      updateFltUI();
      updateTreeBtn();
      if (FB.mode === 'name') loadFiles();
    });
  });
  var teb = document.getElementById('treeExpandBtn');
  if (teb) teb.addEventListener('click', function () { if (FB.allExpanded) collapseAllTree(); else expandAllTree(); });
  var fbtn = document.getElementById('fileFilterBtn');
  fbtn.addEventListener('click', function () {
    var p = document.getElementById('fileFilterPanel');
    p.hidden = !p.hidden;
    fbtn.setAttribute('aria-expanded', String(!p.hidden));
  });
  document.querySelectorAll('#fileFilterPanel .fltchips').forEach(function (g) {
    g.querySelectorAll('.chip').forEach(function (c) {
      c.addEventListener('click', function () {
        FB.flt[g.dataset.flt] = c.dataset.v;
        updateFltUI();
        filesSearch();
      });
    });
  });
  document.getElementById('fltStub').addEventListener('change', function () { FB.flt.stub = this.checked; updateFltUI(); filesSearch(); });
  document.getElementById('fltHidden').addEventListener('change', function () { FB.show = this.checked; updateFltUI(); loadFiles(); });
  document.getElementById('fltReset').addEventListener('click', function () {
    FB.flt = { status: 'all', ignored: 'all', stub: false };
    var reload = FB.show; FB.show = false;
    updateFltUI();
    if (reload) loadFiles(); else filesSearch();
  });
  document.getElementById('newBtn').addEventListener('click', function () {
    var epoch = repoEpoch, directory = FB.path;
    if (!REPO_CACHE.active) { filesToast('Select a repository first.', false); return; }
    repoDialogClose = lkPrompt({
      heading: 'New file or folder',
      detail: 'Created in: ' + (FB.path || 'repo root') + '. End the name with / for a folder.',
      label: 'Name',
      placeholder: 'name or name/',
      confirmLabel: 'Create',
      required: true,
      onSubmit: async function (name) {
        var isDir = /\/$/.test(name);
        name = (name || '').replace(/\/+$/, '').trim();
        if (!name) return;
        var full = directory ? directory + '/' + name : name;
        var j = await filesPost(isDir ? 'mkdir' : 'new', { path: full }, epoch);
        if (j && j.ok) { filesToast('created ' + full, true); loadFiles(); } else if (j) filesToast(j.output || 'create failed', false);
      },
    });
  });
  document.getElementById('refreshBtn').addEventListener('click', function () { if (FB.mode === 'content') doGrep(FB.filter); else loadFiles(); });
  document.getElementById('fileBack').addEventListener('click', function () { fileViewRequest++; FV = null; document.getElementById('fileLayer').hidden = true; });
})();

// ===== Servers tool =====
// (SRV state is declared near the top of the file — see the note there.)

function srvToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'servers' }); }
function serversPost(action, body) { return lkApi('servers/' + action, body, { source: 'servers' }); }
function serversStop() { clearTimeout(SRV.timer); SRV.timer = null; }
function serversEnter() { serversLoad(); }
function srvById(id) { return (SRV.data && SRV.data.servers || []).filter(function (s) { return s.id === id; })[0]; }

// True while the user is mid-task in an open panel — the 2.5s auto-refresh must
// not rebuild serversBody under them (that wiped open edit/add/logs forms).
function serversBusy() {
  if (SRV.addOpen) return true;
  var body = document.getElementById('serversBody');
  if (body && body.querySelector('.srv-panel:not([hidden])')) return true;
  var sp = document.getElementById('srvSettingsPanel');
  if (sp && !sp.hidden) return true;
  return false;
}
// Structural signature (excludes volatile uptime/pid) so the 2.5s refresh only
// rebuilds the DOM when something meaningful changed — no constant UI churn.
function srvSig(d) {
  if (!d) return '';
  return JSON.stringify((d.servers || []).map(function (s) {
    var st = s.status || {};
    return [s.id, s.name, s.state, s.port, s.host, s.type, s.color, s.pillLabel, s.autostart, !!st.up, st.health];
  }).concat([(d.settings || {}).hideIgnoredCount]));
}
async function serversLoad() {
  clearTimeout(SRV.timer);
  var d = await fetch('/api/servers').then(function (r) { return r.json(); }).catch(function () { return null; });
  if (d && !d.error) SRV.data = d;
  if (!serversBusy()) {
    var sig = srvSig(SRV.data);
    if (sig !== SRV.sig) { SRV.sig = sig; renderServers(); }   // skip unchanged refreshes
  }
  if (location.hash === '#servers') SRV.timer = setTimeout(serversLoad, 2500);
}

function srvStatus(s) {
  var st = s.status || {};
  return { cls: st.up ? (st.health === 'down' ? 'warn' : 'up') : 'down', up: !!st.up, uptime: st.uptime, pid: st.pid, health: st.health };
}
function srvLine(s) {
  var bits = [esc(s.type)];
  if (s.port) bits.push(':' + s.port);
  var st = srvStatus(s);
  if (st.up && st.uptime != null) bits.push(dur(st.uptime));
  if (st.health === 'ok') bits.push('healthy'); else if (st.health === 'down') bits.push('not responding');
  if (s.autostart) bits.push('autostart');
  return bits.join(' · ');
}

function srvCardHTML(s) {
  var st = srvStatus(s);
  var badge = s.self ? '<span class="srv-tag self">this dashboard</span>'
    : s.state === 'managed' ? '<span class="srv-tag managed">managed</span>'
    : '<span class="srv-tag watch">watch</span>';
  var c = '';
  if (s.self) {
    c = '<button class="clink srv-act" data-act="restart-dash">restart dashboard</button>';
  } else if (s.state === 'managed') {
    c += st.up ? '<button class="clink danger srv-act" data-act="stop" data-write>stop</button><button class="clink srv-act" data-act="restart" data-write>restart</button>'
               : '<button class="clink srv-act" data-act="start" data-write>start</button>';
    c += '<button class="clink srv-act" data-act="logs">logs</button>'
       + '<button class="clink srv-act" data-act="edit" data-write>edit</button>'
       + '<button class="clink srv-act" data-act="watch">→ watch</button>'
       + '<button class="clink srv-act" data-act="ignored">ignore</button>'
       + '<button class="clink danger srv-act" data-act="delete" data-write>delete</button>';
  } else {
    c += '<button class="clink srv-act" data-act="managed">manage</button>'
       + '<button class="clink srv-act" data-act="edit" data-write>edit</button>'
       + '<button class="clink srv-act" data-act="ignored">ignore</button>'
       + '<button class="clink danger srv-act" data-act="delete" data-write>delete</button>';
  }
  return '<div class="srv-card" data-id="' + escAttr(s.id) + '">'
    + '<div class="srv-head"><span class="sdot ' + st.cls + '"></span><span class="srv-name">' + esc(s.name) + '</span>' + badge
    + '<span class="gmuted srv-meta">' + srvLine(s) + '</span></div>'
    + '<div class="srv-ctrls">' + c + '</div><div class="srv-panel" hidden></div></div>';
}

function srvFoundHTML(s) {
  var disc = s.discovered || {};
  return '<div class="srv-card found" data-id="' + escAttr(s.id) + '">'
    + '<div class="srv-head"><span class="srv-name">' + esc(s.name) + '</span><span class="gmuted srv-meta">:' + s.port + (disc.proc ? ' · ' + esc(disc.proc) : '') + '</span></div>'
    + (disc.cmd ? '<div class="srv-disc mono">' + esc(disc.cmd) + '</div>' : '')
    + '<div class="srv-ctrls"><button class="clink srv-act" data-act="managed">manage</button>'
    + '<button class="clink srv-act" data-act="watch">watch</button>'
    + '<button class="clink srv-act" data-act="ignored">ignore</button>'
    + '<button class="clink srv-act" data-act="edit">edit</button></div><div class="srv-panel" hidden></div></div>';
}

function srvIgnoredHTML(s) {
  return '<div class="srv-ig-row" data-id="' + escAttr(s.id) + '"><span class="srv-name">' + esc(s.name) + '</span>'
    + '<span class="gmuted srv-meta">:' + s.port + '</span>'
    + '<span class="srv-ctrls"><button class="clink srv-act" data-act="unreviewed">review</button>'
    + '<button class="clink danger srv-act" data-act="delete">delete</button></span></div>';
}

function renderServers() {
  var body = document.getElementById('serversBody');
  if (!body) return;
  var d = SRV.data;
  if (!d) { body.innerHTML = '<div class="gmuted">could not load servers — is the dashboard reachable?</div>'; return; }
  var servers = d.servers || [];
  var hideIg = (d.settings || {}).hideIgnoredCount;
  var managed = servers.filter(function (s) { return s.state === 'managed' || s.state === 'watch'; });
  var found = servers.filter(function (s) { return s.state === 'unreviewed'; });
  var ignored = servers.filter(function (s) { return s.state === 'ignored'; });

  var html = '<div class="srv-section"><div class="card-h">Servers <span class="gmuted">' + managed.length + '</span></div>'
    + (managed.length ? managed.map(srvCardHTML).join('') : '<div class="gmuted">None yet. <b>Scan</b> to find what’s running, or <b>add</b> one.</div>') + '</div>';

  if (found.length) {
    html += '<div class="srv-section srv-found-sec"><div class="card-h">Found — needs review <span class="fbadge warn">' + found.length + '</span>'
      + '<span class="srv-bulk">set all: <button class="gbatch" data-bulk="watch">watch</button><button class="gbatch" data-bulk="ignored">ignore</button></span></div>'
      + found.map(srvFoundHTML).join('') + '</div>';
  }
  if (ignored.length) {
    html += '<div class="srv-section"><button class="srv-ighead" id="srvIgToggle" aria-expanded="false"><span class="vgchev">▸</span> Ignored'
      + (hideIg ? '' : ' <span class="gmuted">' + ignored.length + '</span>') + '</button>'
      + '<div class="srv-iglist" hidden>' + ignored.map(srvIgnoredHTML).join('') + '</div></div>';
  }
  body.innerHTML = html;
  wireServers(body);
}

function wireServers(body) {
  body.querySelectorAll('.srv-act').forEach(function (b) {
    b.addEventListener('click', function () {
      var card = b.closest('[data-id]');
      srvAction(b.dataset.act, card ? card.dataset.id : null, card);
    });
  });
  body.querySelectorAll('[data-bulk]').forEach(function (b) {
    b.addEventListener('click', async function () {
      var ids = (SRV.data.servers || []).filter(function (s) { return s.state === 'unreviewed'; }).map(function (s) { return s.id; });
      if (!ids.length) return;
      var r = await serversPost('set-state', { ids: ids, state: b.dataset.bulk });
      if (r && r.ok) { srvToast('moved ' + r.count + ' → ' + b.dataset.bulk, true); serversLoad(); }
    });
  });
  var ig = document.getElementById('srvIgToggle');
  if (ig) ig.addEventListener('click', function () {
    var list = ig.parentNode.querySelector('.srv-iglist');
    list.hidden = !list.hidden;
    ig.classList.toggle('open', !list.hidden);
    ig.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
  });
}

async function srvAction(act, id, card) {
  if (act === 'restart-dash') { restartDashboard(); return; }
  if (act === 'edit') { srvTogglePanel(id, card, 'edit'); return; }
  if (act === 'logs') { srvTogglePanel(id, card, 'logs'); return; }
  if (act === 'delete') {
    var s = srvById(id);
    lkConfirm({ heading: 'Delete ' + (s ? s.name : 'server') + '?', danger: true, confirmLabel: 'Delete',
      detail: 'Removes it from the registry only. If it’s running it keeps running — this just forgets it.',
      onConfirm: async function () { var r = await serversPost('delete', { id: id }); if (r && r.ok) { srvToast('deleted', true); serversLoad(); } } });
    return;
  }
  if (act === 'start' || act === 'restart') { srvRun(act, id); return; }
  if (act === 'stop') {
    var s2 = srvById(id);
    lkConfirm({ heading: 'Stop ' + (s2 ? s2.name : 'server') + '?', danger: true, confirmLabel: 'Stop',
      detail: 'Sends SIGTERM to its process. Anything connected will be dropped.',
      onConfirm: function () { srvRun('stop', id); } });
    return;
  }
  var r = await serversPost('set-state', { id: id, state: act });   // managed/watch/ignored/unreviewed
  if (r && r.ok) { srvToast('moved → ' + act, true); serversLoad(); }
}

async function srvRun(act, id) {
  var r = await serversPost(act, { id: id });
  if (r && r.ok) { srvToast(act + (act === 'stop' ? 'ped' : act === 'start' ? 'ed' : 'ed'), true); serversLoad(); }
  else if (r) srvToast(r.output || (act + ' failed'), false);
}

async function srvTogglePanel(id, card, kind) {
  var panel = card.querySelector('.srv-panel');
  if (!panel.hidden && panel.dataset.kind === kind) { panel.hidden = true; return; }
  panel.dataset.kind = kind; panel.hidden = false;
  if (kind === 'logs') {
    panel.innerHTML = '<div class="gmuted">loading logs…</div>';
    var r = await serversPost('logs', { id: id });
    panel.innerHTML = '<div class="srv-logs mono">' + (r && r.log ? esc(r.log) : '<span class="gmuted">no log yet (only managed servers Layaider started have logs)</span>') + '</div>';
  } else {
    panel.innerHTML = srvFormHTML(srvById(id));
    wireSrvForm(panel, id);
  }
}

function srvTypeOpts(sel) { return ['static-http', 'python-app', 'node', 'ssh', 'generic'].map(function (t) { return '<option value="' + t + '"' + (t === sel ? ' selected' : '') + '>' + t + '</option>'; }).join(''); }
function srvHealthOpts(sel) { return ['none', 'port', 'http'].map(function (t) { return '<option value="' + t + '"' + (t === sel ? ' selected' : '') + '>' + t + '</option>'; }).join(''); }
function srvFld(cls, label, val) { return '<label class="srvf"><span>' + label + '</span><input class="hinput sf-' + cls + '" value="' + escAttr(val || '') + '" autocapitalize="off" autocorrect="off" spellcheck="false"></label>'; }

function srvFormHTML(s) {
  s = s || {}; var h = s.health || {};
  return '<div class="srv-form">'
    + srvFld('name', 'name', s.name)
    + '<label class="srvf"><span>type</span><select class="hinput sf-type">' + srvTypeOpts(s.type) + '</select></label>'
    + srvFld('host', 'host', s.host || '127.0.0.1')
    + '<label class="srvf"><span>port</span><span class="sf-portrow"><input class="hinput sf-port" inputmode="numeric" value="' + (s.port || '') + '"><button class="clink sf-suggest" type="button">suggest</button><button class="clink sf-check" type="button">check</button><span class="sf-portmsg gmuted"></span></span></label>'
    + srvFld('directory', 'working directory', s.directory)
    + srvFld('command', 'command', s.command)
    + srvFld('args', 'args (space-separated)', (s.args || []).join(' '))
    + '<label class="srvf srvf-row"><input type="checkbox" class="sf-auto"' + (s.autostart ? ' checked' : '') + '> <span>start on Layaider boot (autostart)</span></label>'
    + '<label class="srvf"><span>health check</span><select class="hinput sf-htype">' + srvHealthOpts(h.type) + '</select></label>'
    + srvFld('hpath', 'health path (http)', h.path || '/')
    + srvFld('notes', 'notes', s.notes)
    + '<div class="srvf"><span>header pill <i class="opt">shown on every page</i></span><div class="swatches sf-swatches">'
    +   '<button type="button" class="swatch none' + (s.color ? '' : ' sel') + '" data-color="" title="off (no pill)">∅</button>'
    +   ['blue', 'cyan', 'teal', 'amber', 'orange', 'pink'].map(function (c) {
          return '<button type="button" class="swatch' + (s.color === c ? ' sel' : '') + '" data-color="' + c + '" title="' + c + '"></button>';
        }).join('')
    + '</div></div>'
    + srvFld('pill', 'pill label (optional)', s.pillLabel)
    + '<div class="srvf-act"><button class="clink sf-save" data-write>save</button><button class="clink sf-cancel">cancel</button></div></div>';
}

function srvCollect(panel) {
  function v(c) { var e = panel.querySelector('.sf-' + c); return e ? e.value.trim() : ''; }
  var argsStr = v('args');
  var sw = panel.querySelector('.sf-swatches .swatch.sel');
  return {
    name: v('name'), type: panel.querySelector('.sf-type').value, host: v('host'),
    port: parseInt(v('port'), 10) || 0, directory: v('directory'), command: v('command'),
    args: argsStr ? argsStr.split(/\s+/) : [], autostart: panel.querySelector('.sf-auto').checked,
    health: { type: panel.querySelector('.sf-htype').value, path: v('hpath') || '/' }, notes: v('notes'),
    color: sw ? sw.dataset.color : '', pillLabel: v('pill'),
  };
}

function wireSrvForm(panel, id) {
  panel.querySelectorAll('.sf-swatches .swatch').forEach(function (sw) {
    sw.addEventListener('click', function () {
      panel.querySelectorAll('.sf-swatches .swatch').forEach(function (x) { x.classList.remove('sel'); });
      sw.classList.add('sel');
    });
  });
  var portInput = panel.querySelector('.sf-port'), msg = panel.querySelector('.sf-portmsg');
  panel.querySelector('.sf-suggest').addEventListener('click', async function () {
    var r = await serversPost('port-suggest', {});
    if (r && r.ok && r.port) { portInput.value = r.port; msg.textContent = 'suggested a free port'; msg.className = 'sf-portmsg ok'; }
  });
  panel.querySelector('.sf-check').addEventListener('click', async function () {
    var r = await serversPost('port-check', { port: parseInt(portInput.value, 10) });
    if (r && r.ok) { msg.textContent = r.free ? '✓ free' : '✗ in use'; msg.className = 'sf-portmsg ' + (r.free ? 'ok' : 'bad'); }
    else if (r) { msg.textContent = r.error || 'bad port'; msg.className = 'sf-portmsg bad'; }
  });
  panel.querySelector('.sf-cancel').addEventListener('click', function () {
    if (id) panel.hidden = true; else { document.getElementById('srvAddPanel').hidden = true; SRV.addOpen = false; }
  });
  panel.querySelector('.sf-save').addEventListener('click', async function () {
    var vals = srvCollect(panel);
    if (!vals.name) { srvToast('name required', false); return; }
    var r = id ? await serversPost('update', { id: id, values: vals }) : await serversPost('add', { values: vals });
    if (r && r.ok) {
      srvToast(id ? 'saved' : 'added', true);
      if (!id) { document.getElementById('srvAddPanel').hidden = true; SRV.addOpen = false; }
      else { panel.hidden = true; }  // close the edit panel so the refresh can re-render
      serversLoad();
    }
  });
}

(function serversWire() {
  var disc = document.getElementById('srvDiscover');
  if (!disc) return;
  disc.addEventListener('click', async function () {
    var label = disc.textContent; disc.disabled = true; disc.textContent = 'scanning…';
    var r = await serversPost('discover', {});
    disc.disabled = false; disc.textContent = label;
    if (r && r.ok) {
      var openN = (r.open || []).length;
      srvToast('scanned ' + (r.scanned || 0) + ' ports · ' + openN + ' listening · ' + r.added + ' new', true);
      serversLoad();
    }
  });
  document.getElementById('srvAdd').addEventListener('click', function () {
    var p = document.getElementById('srvAddPanel');
    SRV.addOpen = !SRV.addOpen; p.hidden = !SRV.addOpen;
    if (SRV.addOpen) { p.innerHTML = '<div class="card-h">Add a server</div>' + srvFormHTML(null); wireSrvForm(p, null); }
  });
  document.getElementById('srvSettings').addEventListener('click', function () {
    var p = document.getElementById('srvSettingsPanel');
    if (!p.hidden) { p.hidden = true; return; }
    var hide = !!(SRV.data && SRV.data.settings && SRV.data.settings.hideIgnoredCount);
    p.hidden = false;
    p.innerHTML = '<label class="srvf srvf-row"><input type="checkbox" id="srvHideIg"' + (hide ? ' checked' : '') + '> <span>Hide the ignored-servers count</span></label>';
    document.getElementById('srvHideIg').addEventListener('change', async function () {
      var r = await serversPost('settings', { settings: { hideIgnoredCount: this.checked } });
      if (r && r.ok) { if (SRV.data) SRV.data.settings = r.settings; renderServers(); }
    });
  });
})();

// ===== Bashrc tool =====
// Native replacement for the rcman console tool: edits ~/.bashrc through rcman's
// backup structure (~/.rcman_backups, 5-slot rolling auto-queue + manual
// snapshots) and syntax-checks every write/restore with `bash -n`.
var BRC = { snap: null, liveText: '', dirty: false };

function brcToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'bashrc' }); }
function brcPost(action, body, opts) { return lkApi('bashrc/' + action, body, Object.assign({ source: 'bashrc' }, opts || {})); }

function bashrcEnter() { loadBashrc(); }

async function loadBashrc() {
  var snap = await fetch('/api/bashrc').then(function (r) { return r.json(); }).catch(function () { return null; });
  if (!snap || snap.error) {
    BRC.snap = null;
    document.getElementById('brcBackups').innerHTML = '<div class="gmuted">could not load ~/.bashrc — is the dashboard reachable?</div>';
    document.getElementById('brcStat').textContent = 'unavailable';
    return;
  }
  BRC.snap = snap;
  var r = await brcPost('read', { which: 'live' }, { quiet: true });
  BRC.liveText = (r && r.text) || '';
  var ta = document.getElementById('brcText');
  ta.value = BRC.liveText;
  ta.placeholder = snap.liveExists ? '' : '~/.bashrc does not exist yet — saving creates it';
  BRC.dirty = false;
  renderBashrc();
}

// True when the editor no longer matches the live file we loaded.
function brcUpdateDirty() {
  var ta = document.getElementById('brcText');
  BRC.dirty = ta && ta.value !== BRC.liveText;
  var save = document.getElementById('brcSave');
  if (save) save.disabled = !BRC.dirty;
}

function brcBackupRowHTML(b) {
  var del = (b.kind === 'manual')
    ? '<button class="clink danger brc-act" data-act="delete">delete</button>' : '';
  return '<div class="brc-bk" data-id="' + escAttr(b.id) + '" data-kind="' + escAttr(b.kind) + '">'
    + '<div class="brc-bk-head">'
    + '<span class="brc-bk-kind ' + (b.kind === 'manual' ? 'manual' : 'auto') + '">' + esc(b.kind) + '</span>'
    + '<span class="brc-bk-label">' + esc(b.label) + '</span>'
    + '<span class="gmuted brc-bk-meta">' + (b.lines || 0) + ' lines · ' + ageStr(b.mtime) + '</span>'
    + '</div>'
    + '<div class="brc-ctrls">'
    + '<button class="clink brc-act" data-act="view">view</button>'
    + '<button class="clink brc-act" data-act="diff">diff vs live</button>'
    + '<button class="clink brc-act" data-act="restore" data-write>restore</button>'
    + del
    + '</div><div class="brc-bk-panel" hidden></div></div>';
}

function renderBashrc() {
  var snap = BRC.snap;
  if (!snap) return;
  var statEl = document.getElementById('brcStat');
  if (snap.liveExists) statEl.textContent = '~/.bashrc · ' + (snap.liveLines || 0) + ' lines · ' + fmtBytes(snap.liveBytes || 0);
  else statEl.textContent = '~/.bashrc does not exist yet';
  var bashEl = document.getElementById('brcBash');
  if (snap.haveBash) { bashEl.textContent = 'bash present'; bashEl.className = 'brc-bash ok'; bashEl.title = 'saves are syntax-checked with bash -n'; }
  else { bashEl.textContent = 'bash absent — syntax check skipped'; bashEl.className = 'brc-bash warn'; bashEl.title = 'bash not found, so bash -n validation is skipped'; }

  var backups = snap.backups || [];
  document.getElementById('brcBackN').textContent = backups.length;
  var body = document.getElementById('brcBackups');
  body.innerHTML = backups.length ? backups.map(brcBackupRowHTML).join('') : '<div class="gmuted">no backups yet</div>';
  brcUpdateDirty();
}

// Render a bash -n validation result into a target message element.
function brcShowVal(el, result) {
  if (!result) { el.textContent = ''; el.className = 'brc-valmsg'; return; }
  if (!result.checked) { el.textContent = 'syntax check skipped (no bash)'; el.className = 'brc-valmsg warn'; }
  else if (result.ok) { el.textContent = '✓ syntax ok'; el.className = 'brc-valmsg ok'; }
  else { el.textContent = '✗ ' + (result.error || 'syntax error'); el.className = 'brc-valmsg bad'; }
}

// Shared save path; force re-tries past a syntax error after confirmation.
async function brcDoSave(text, force) {
  var r = await brcPost('save', { text: text, force: !!force }, { returnError: true });
  if (r && r.ok === false && r.error === 'syntax' && !force) {
    brcShowVal(document.getElementById('brcValMsg'), r.result);
    lkConfirm({
      heading: 'Save despite syntax errors?',
      danger: true,
      detail: 'bash -n reported: ' + ((r.result && r.result.error) || 'syntax error') + '. The current ~/.bashrc is snapshotted to the auto-queue first, then overwritten with this (broken) content.',
      confirmLabel: 'Save anyway',
      onConfirm: function () { brcDoSave(text, true); },
    });
    return;
  }
  if (r && r.ok) {
    brcToast('saved ~/.bashrc (previous version snapshotted)', true);
    loadBashrc();
  }
}

// Shared restore path; mirrors the save syntax-error/force flow.
async function brcDoRestore(which, label, force) {
  var r = await brcPost('restore', { which: which, force: !!force }, { returnError: true });
  if (r && r.ok === false && r.error === 'syntax' && !force) {
    lkConfirm({
      heading: 'Restore despite syntax errors?',
      danger: true,
      detail: 'bash -n reported: ' + ((r.result && r.result.error) || 'syntax error') + ' in “' + label + '”. The current ~/.bashrc is snapshotted to the auto-queue first, then overwritten with this (broken) backup.',
      confirmLabel: 'Restore anyway',
      onConfirm: function () { brcDoRestore(which, label, true); },
    });
    return;
  }
  if (r && r.ok) {
    brcToast('restored “' + label + '” to ~/.bashrc (previous version snapshotted)', true);
    loadBashrc();
  }
}

(function bashrcWire() {
  var ta = document.getElementById('brcText');
  if (!ta) return;
  ta.addEventListener('input', function () {
    brcUpdateDirty();
    document.getElementById('brcValMsg').textContent = '';
  });

  document.getElementById('brcValidate').addEventListener('click', async function () {
    var r = await brcPost('validate', { text: ta.value });
    if (r) brcShowVal(document.getElementById('brcValMsg'), r.result);
  });

  document.getElementById('brcSave').addEventListener('click', function () {
    var save = document.getElementById('brcSave');
    if (save.disabled) return;
    lkConfirm({
      heading: 'Overwrite ~/.bashrc?',
      detail: 'The current ~/.bashrc is snapshotted to the rolling auto-queue first, then overwritten with the editor contents.',
      confirmLabel: 'Save',
      onConfirm: function () { brcDoSave(ta.value, false); },
    });
  });

  document.getElementById('brcSnap').addEventListener('click', async function () {
    var r = await brcPost('backup', {});
    if (r && r.ok) { brcToast('saved a manual snapshot', true); loadBashrc(); }
  });

  // Per-backup actions (event-delegated, like the Servers card controls).
  document.getElementById('brcBackups').addEventListener('click', async function (e) {
    var btn = e.target.closest('.brc-act');
    if (!btn) return;
    var row = e.target.closest('.brc-bk');
    if (!row) return;
    var id = row.dataset.id, kind = row.dataset.kind;
    var label = (row.querySelector('.brc-bk-label') || {}).textContent || id;
    var panel = row.querySelector('.brc-bk-panel');
    var act = btn.dataset.act;

    if (act === 'view') {
      if (!panel.hidden && panel.dataset.mode === 'view') { panel.hidden = true; return; }
      panel.dataset.mode = 'view';
      panel.hidden = false; panel.textContent = 'loading…';
      var r = await brcPost('read', { which: id });
      if (r && r.ok) panel.innerHTML = '<pre class="brc-pre">' + esc(r.text || '') + '</pre>';
      else panel.hidden = true;
    } else if (act === 'diff') {
      if (!panel.hidden && panel.dataset.mode === 'diff') { panel.hidden = true; return; }
      panel.dataset.mode = 'diff';
      panel.hidden = false; panel.textContent = 'loading diff…';
      var d = await brcPost('diff', { base: id, target: 'live' });
      if (d && d.ok) panel.innerHTML = (d.diff && d.diff.trim()) ? '<div class="diff">' + renderDiff(d.diff) + '</div>' : '<div class="gmuted">no differences from live</div>';
      else panel.hidden = true;
    } else if (act === 'restore') {
      lkConfirm({
        heading: 'Overwrite ~/.bashrc with this backup?',
        detail: 'Restores “' + label + '”. The current ~/.bashrc is snapshotted to the rolling auto-queue first, then overwritten with this backup.',
        confirmLabel: 'Restore',
        onConfirm: function () { brcDoRestore(id, label, false); },
      });
    } else if (act === 'delete' && kind === 'manual') {
      lkConfirm({
        heading: 'Delete this snapshot?',
        danger: true,
        detail: 'Permanently removes the manual snapshot “' + label + '”. This does not touch ~/.bashrc.',
        confirmLabel: 'Delete',
        onConfirm: async function () {
          var r = await brcPost('delete', { which: id });
          if (r && r.ok) { brcToast('deleted “' + label + '”', true); loadBashrc(); }
        },
      });
    }
  });
})();

// ===== Security scanner =====
// User-facing generalization of the release scanner (scripts/public_check.sh):
// scans authorized repos for the user's own personal details + generic secret
// patterns. Authorization is enforced server-side (src/scan.py); the UI just
// surfaces the gate. Nothing leaves the device.
var SEC = { snap: null };
function secToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'security' }); }
function secPost(action, body, opts) { return lkApi('scan/' + action, body, Object.assign({ source: 'security' }, opts || {})); }

function securityEnter() { loadSecurity(); }

async function loadSecurity(preserveEdits) {
  var epoch = repoEpoch;
  var snap = await fetch('/api/scan').then(function (r) { return r.json(); }).catch(function () { return null; });
  if (epoch !== repoEpoch) return;
  SEC.snap = snap;
  if (!snap) {
    document.getElementById('scRepos').innerHTML = '<div class="gmuted">could not load — is the dashboard reachable?</div>';
    return;
  }
  var ta = document.getElementById('scNeedles');
  var save = document.getElementById('scNeedlesSave');
  if (!preserveEdits || save.disabled) {
    ta.value = (snap.needles || []).join('\n');
    save.disabled = true;
  }
  document.getElementById('scNeedleCount').textContent = snap.needleCount ? (snap.needleCount + ' saved') : 'none yet';
  document.getElementById('scPatterns').textContent = 'Also scans for: ' + (snap.patterns || []).join(', ') + ', and non-local IPs.';
  document.getElementById('scScanAll').checked = !!snap.scanAll;
  renderSecRepos(snap);
  const count=(snap.repos||[]).length;
  document.getElementById('scRunAll').disabled = !snap.scanAll || !count;
  document.getElementById('scanWhy').textContent = !count?'Add repositories first.':snap.scanAll?count+' managed · no individual checks required':'Enable scan all above first.';
}

function renderSecRepos(snap) {
  var el = document.getElementById('scRepos');
  var repos = snap.repos || [];
  if (!repos.length) { el.innerHTML = '<div class="gmuted">no repositories managed yet — add one in the Repositories tab.</div>'; return; }
  el.innerHTML = repos.map(function (r) {
    var badge = r.active ? ' <span class="fbadge">active</span>' : '';
    var scanBtn = r.authorized
      ? '<button class="clink" data-scan="' + escAttr(r.path) + '" data-write>scan</button>'
      : '';
    return '<div class="sc-repo">'
      + '<label class="sc-repo-tog"><input type="checkbox" data-auth="' + escAttr(r.path) + '"' + (r.authorized ? ' checked' : '') + '>'
      + '<span class="sc-repo-name">' + esc(r.name) + badge + '<br><span class="gmuted mono">' + esc(r.path) + '</span></span></label>'
      + scanBtn + '</div>';
  }).join('');
}

function renderScanResults(data) {
  var el = document.getElementById('scResults');
  if (!data || !data.ok) { el.innerHTML = '<div class="gmuted">scan failed.</div>'; return; }
  var results = data.results || [];
  if (!results.length) { el.innerHTML = '<div class="gmuted">nothing scanned.</div>'; return; }
  var head = '<div class="sc-sum">' + (data.total === 0
    ? '<span class="fbadge ok">clean</span> no findings in ' + results.length + ' repo' + (results.length > 1 ? 's' : '')
    : '<span class="fbadge warn">' + data.total + ' finding' + (data.total > 1 ? 's' : '') + '</span> across ' + results.length + ' repo' + (results.length > 1 ? 's' : '')) + '</div>';
  var kindCls = { personal: 'warn', secret: 'error', ip: '' };
  var body = results.map(function (r) {
    var h = '<div class="sc-res-h"><b>' + esc(r.name) + '</b> · ' + r.filesScanned + ' files · '
      + (r.clean ? '<span class="fbadge ok">clean</span>' : '<span class="fbadge warn">' + r.count + '</span>')
      + (r.truncated ? ' <span class="gmuted">(capped)</span>' : '') + '</div>';
    var rows = (r.findings || []).map(function (f) {
      var s = f.sample ? ' <span class="mono gmuted">' + esc(f.sample) + '</span>' : '';
      return '<div class="sc-find"><span class="fbadge ' + (kindCls[f.kind] || '') + '">' + esc(f.kind) + '</span> '
        + '<span class="mono">' + esc(f.file) + ':' + f.line + '</span> — ' + esc(f.label) + s + '</div>';
    }).join('');
    return '<div class="sc-res">' + h + rows + '</div>';
  }).join('');
  el.innerHTML = head + body;
}

async function secRunScan(scope, path) {
  document.getElementById('scResults').innerHTML = '<div class="gmuted">scanning…</div>';
  const all=document.getElementById('scRunAll');
  all.disabled=true;
  var r = await secPost('run', { scope: scope, path: path }, { returnError: true });
  all.disabled=!SEC.snap?.scanAll||!SEC.snap?.repos?.length;
  if (!r || r.ok === false) {
    document.getElementById('scResults').innerHTML = '<div class="gmuted">' + esc((r && (r.detail || r.error)) || 'scan failed') + '</div>';
    return;
  }
  renderScanResults(r);
}

(function securityWire() {
  var ta = document.getElementById('scNeedles');
  if (!ta) return;
  ta.addEventListener('input', function () { document.getElementById('scNeedlesSave').disabled = false; });
  document.getElementById('scNeedlesSave').addEventListener('click', async function () {
    var lines = ta.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    var r = await secPost('needles', { needles: lines });
    if (r && r.ok) { secToast('saved your details (' + r.needleCount + ')', true); loadSecurity(); }
  });
  document.getElementById('scRepos').addEventListener('change', async function (e) {
    var box = e.target.closest('input[data-auth]');
    if (!box) return;
    var path = box.getAttribute('data-auth');
    var r = await secPost('authorize', { path: path, allow: box.checked });
    if (r && r.ok) { secToast(box.checked ? 'authorized ' + path : 'removed authorization', true); loadSecurity(); }
    else loadSecurity();
  });
  document.getElementById('scRepos').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-scan]');
    if (!b) return;
    secRunScan('repo', b.getAttribute('data-scan'));
  });
  document.getElementById('scScanAll').addEventListener('change', function (e) {
    var on = e.target.checked;
    if (on) {
      lkConfirm({
        heading: 'Allow scanning all repositories?',
        detail: 'A scan-all run will read the shippable files of every repository Layaider manages (listed above), on this device. No repo outside that list is touched and nothing is sent anywhere.',
        confirmLabel: 'Allow',
        onConfirm: function () { secPost('scan-all', { agree: true }).then(function (r) { if (r && r.ok) { secToast('scan-all enabled', true); } loadSecurity(); }); },
        onCancel: function () { e.target.checked = false; },
      });
    } else {
      secPost('scan-all', { agree: false }).then(function (r) { if (r && r.ok) secToast('scan-all disabled', true); loadSecurity(); });
    }
  });
  document.getElementById('scRunAll').addEventListener('click', function () { secRunScan('all', null); });
})();

// ===== System tool =====
var SYS = { timer: null, spSig: null };
function sysSPSig(d) {
  return JSON.stringify([(d.servers || []).map(function (s) { return [s.id, s.name, s.up, s.port, s.dash, s.auto]; }),
                         (d.ports || []).map(function (p) { return [p.port, p.live, p.server]; })]);
}

function sysToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'system' }); }

function pct(used, total) { return total ? Math.round(used / total * 100) : 0; }
function gb(n) { return (n / 1073741824).toFixed(1) + 'G'; }
function mb(n) { return (n / 1048576).toFixed(0) + 'M'; }

function renderSystem(d) {
  var el = document.getElementById('sysMetrics');
  if (!d) { el.innerHTML = '<div class="gmuted">could not read system</div>'; return; }
  var m = d.mem || {};
  var bars = '<dl class="kv">'
    + '<dt>dashboard up</dt><dd>' + dur(d.uptime) + '</dd>'
    + '<dt>load</dt><dd>' + (d.load || []).join(' · ') + '  <span class="gmuted">(' + d.cpus + ' cpu)</span></dd>'
    + '<dt>memory</dt><dd>' + mb(m.used) + ' / ' + mb(m.total) + ' <span class="gmuted">(' + pct(m.used, m.total) + '%)</span></dd>'
    + (m.swapTotal ? '<dt>swap</dt><dd>' + mb(m.swapTotal - m.swapFree) + ' / ' + mb(m.swapTotal) + '</dd>' : '')
    + '</dl>';
  var disks = (d.disks || []).map(function (k) {
    return '<div class="usebar"><div class="barlabel">' + esc(k.path) + '</div><div class="bartrack"><div class="barfill" style="width:' + pct(k.used, k.total) + '%"></div></div><div class="barval">' + gb(k.used) + '/' + gb(k.total) + '</div></div>';
  }).join('');
  el.innerHTML = '<div class="card-h">Host</div>' + bars + disks;

  var a = d.aider || {};
  var ael = document.getElementById('sysAider');
  if (a.active && a.procs.length) {
    ael.innerHTML = '<div class="card-h">aider <span class="fbadge warn">running</span></div>' + a.procs.map(function (p) {
      return '<div class="proc"><div class="procline"><span class="ppid">' + p.pid + '</span><span class="pcmd">' + esc(p.cmd) + '</span></div><div class="pmeta">' + dur(p.runtime) + (p.cwd ? ' · ' + esc(p.cwd) : '') + '</div></div>';
    }).join('');
  } else {
    ael.innerHTML = '<div class="card-h">aider</div><div class="gmuted">not running</div>';
  }

  // Servers: a compact live-status summary from the native registry; management
  // lives on the Servers tab (linked), not duplicated here.
  // Servers + ports rarely change — only rebuild them when they do, so the 3s
  // metrics refresh doesn't churn these (collapsible) cards under the user.
  var spSig = sysSPSig(d);
  if (spSig === SYS.spSig) return;
  SYS.spSig = spSig;
  var sel = document.getElementById('sysServers');
  var servers = d.servers || [];
  sel.innerHTML = '<div class="card-h">Servers</div>'
    + '<div class="gmuted" style="margin-bottom:8px">Live status of your servers. Manage them on the <a href="#servers" class="xlink">Servers</a> tab.</div>'
    + (servers.length ? servers.map(function (s) {
        var addr = (s.host ? esc(s.host) : '') + ':' + s.port + ' ' + esc(s.type) + (s.auto ? ' · auto' : '') + (s.dash ? ' · this dashboard' : '');
        return '<a class="sysmini" href="#servers"><span class="sdot ' + (s.up ? 'up' : 'down') + '"></span><span class="sname">' + esc(s.name) + '</span><span class="gmuted">' + addr + '</span></a>';
      }).join('') : '<div class="gmuted">No servers yet — add one on the <a href="#servers" class="xlink">Servers</a> tab.</div>');

  // Ports: each listener with its status — live, monitored-but-not-live (a
  // registered server's port that isn't listening), or a plain listener.
  var pel = document.getElementById('sysPorts');
  var ports = d.ports || [];
  pel.innerHTML = '<div class="card-h">Listening ports</div>'
    + '<div class="gmuted port-legend"><span class="pdot live"></span> live <span class="pdot mon"></span> monitored <span class="pdot unk"></span> listener</div>'
    + (ports.length ? '<div class="ports2">' + ports.map(function (p) {
        var cls = p.live ? 'live' : (p.server ? 'mon' : 'unk');
        var inner = '<span class="pdot ' + cls + '"></span><span class="pnum">' + p.port + '</span>' + (p.server ? '<span class="plab">' + esc(p.server) + '</span>' : '');
        var titl = p.live ? 'live' : (p.server ? 'monitored, not live' : 'listening');
        return p.serverId
          ? '<a class="port2 ' + cls + '" href="#servers" title="' + titl + '">' + inner + '</a>'
          : '<span class="port2 ' + cls + '" title="' + titl + '">' + inner + '</span>';
      }).join('') + '</div>' : '<div class="gmuted">nothing listening</div>');
}

function renderProcs(procs) {
  var el = document.getElementById('sysProcs');
  document.getElementById('sysProcN').textContent = procs.length ? 'top ' + procs.length + ' by memory' : '';
  if (!procs.length) { el.innerHTML = '<div class="gmuted">no processes</div>'; return; }
  var dev = /aider|python|node|git|rclone|dashboard/i;
  el.innerHTML = procs.map(function (p) {
    return '<div class="proc' + (dev.test(p.cmd) ? ' devp' : '') + '">'
      + '<div class="procline"><span class="ppid">' + p.pid + '</span><span class="pcmd">' + esc(p.cmd || p.name) + '</span>'
      + '<span class="prss">' + mb(p.rss) + '</span>'
      + '<button class="clink danger pkill" data-pid="' + p.pid + '" data-name="' + escAttr(p.name) + '">kill</button></div></div>';
  }).join('');
  el.querySelectorAll('.pkill').forEach(function (b) {
    b.addEventListener('click', function () {
      var pid = b.dataset.pid, name = b.dataset.name;
      openSheet('kill ' + pid + ' (' + name + ')', 'Sends SIGTERM to process ' + pid + '. Use this to stop a stuck aider or server; killing the wrong process can lose unsaved work.',
        async function () {
          var res = await fetch('/api/system/kill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid: parseInt(pid, 10) }) });
          var j = await res.json().catch(function () { return {}; });
          if (j.ok) { sysToast('killed ' + pid, true); closeSheet(); systemLoad(); }
          else sysToast(j.error || j.output || 'kill failed', false);
        });
    });
  });
}

// ===== aider chat-history parser + shared chat renderer =====
// parseAiderHistory() turns .aider.chat.history.md into a normalized block
// model; renderBlocks() draws it. The live Chat page will feed renderBlocks()
// from a different parser later, so keep these two concerns separate.

// A `> ` aider prompt line: "<question>? (opts) [default]: <answer>".
// (Form may vary; this covers the common case, refine as new ones appear.)
function aiderPromptParse(t) {
  var m = t.match(/^(.+?\?)\s*\(.*\[[^\]]*\]:\s*(.*)$/);
  return m ? { question: m[1].trim(), answer: m[2].trim() } : null;
}

// Fold whitespace-only `gap` blocks into the preceding block (leading ones into
// the next), so the stream has no standalone blanks and same-type blocks sit adjacent.
function mergeWhitespace(blocks) {
  var out = [], pending = null;
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    if (b.type === 'gap') {
      if (out.length) { var p = out[out.length - 1]; p.to = b.to; p.raw = p.raw + '\n' + b.raw; }
      else if (pending) { pending.to = b.to; pending.raw = pending.raw + '\n' + b.raw; }
      else pending = b;
      continue;
    }
    if (pending) { b.from = pending.from; b.raw = pending.raw + '\n' + b.raw; pending = null; }
    out.push(b);
  }
  if (pending) out.push(pending);
  return out;
}

function parseAiderHistory(text) {
  var src = (text || '').replace(/\r\n/g, '\n');
  var lines = src.split('\n');
  var n = lines.length, blocks = [], i = 0;

  function emit(type, from, to, extra, rule) {
    if (to <= from) return;                       // never emit empty ranges
    var b = { type: type, rule: rule || type, from: from, to: to, raw: lines.slice(from, to).join('\n') };
    if (extra) { for (var k in extra) b[k] = extra[k]; }
    blocks.push(b);
  }
  function isMarker(s) { return /^# aider chat started/.test(s) || /^#### /.test(s); }
  function isBanner(t) {
    return /^Aider v/i.test(t) || /^Model:/i.test(t) || /^Git repo:/i.test(t)
        || /^Repo-map:/i.test(t) || (/aider/i.test(t) && /\s--/.test(t));
  }
  function coverStray(from) {                      // gather a non-marker run; classify gap vs unmatched
    var g = from;
    while (g < n && !isMarker(lines[g]) && !/^>/.test(lines[g])) g++;
    var ch = lines.slice(from, g).join('\n');
    emit(ch.trim() ? 'unmatched' : 'gap', from, g, null, ch.trim() ? 'unmatched' : 'whitespace');
    return g;
  }

  while (i < n) {
    var line = lines[i];

    // ---- session header + startup banner ----
    if (/^# aider chat started at /.test(line)) {
      var s = i; i++;
      while (i < n && !isMarker(lines[i]) &&
             (lines[i].trim() === '' || (/^>/.test(lines[i]) && isBanner(lines[i].replace(/^>\s?/, ''))))) i++;
      emit('session', s, i, parseSessionBanner(lines, s, i), 'session');
      while (i < n && !isMarker(lines[i])) {       // remaining banner: 'Added X' notices + blank runs
        var mb = lines[i].match(/^>\s?(.*)/);
        if (mb) {
          var prB = aiderPromptParse(mb[1]);
          if (prB) emit('prompt', i, i + 1, prB, 'prompt');
          else emit('notice', i, i + 1, { kind: noticeKind(mb[1]), text: mb[1] }, 'session-notice');
          i++;
        } else { i = coverStray(i); }
      }
      continue;
    }

    // ---- turn / slash-command ----
    var mTurn = line.match(/^#### ?(.*)/);
    if (mTurn) {
      var head = mTurn[1], bodyStart = i + 1, j = bodyStart;
      while (j < n && !isMarker(lines[j])) j++;
      if (head.charAt(0) === '/') {
        var out = lines.slice(bodyStart, j).map(function (x) { var m = x.match(/^>\s?(.*)/); return m ? m[1] : x; })
                       .join('\n').replace(/^\s+|\s+$/g, '');
        emit('command', i, j, { cmd: head.trim(), output: out }, 'command');
      } else {
        emit('user', i, bodyStart, { text: head.trim() }, 'user');
        parseAssistantTurnRanged(lines, bodyStart, j, emit);
      }
      i = j;
      continue;
    }

    // ---- stray top-level '>' line (orphan notice / prompt) ----
    var mTop = line.match(/^>\s?(.*)/);
    if (mTop) {
      var prT = aiderPromptParse(mTop[1]);
      if (prT) emit('prompt', i, i + 1, prT, 'prompt');
      else emit('notice', i, i + 1, { kind: noticeKind(mTop[1]), text: mTop[1] }, 'orphan-notice');
      i++; continue;
    }

    // ---- anything else at top level: covered, never silently dropped ----
    i = coverStray(i);
  }
  return mergeWhitespace(blocks);
}

function parseSessionBanner(lines, from, to) {
  var info = { startedAt: '', version: '', model: '', repo: '', launchCmd: '' };
  var m0 = lines[from].match(/^# aider chat started at (.*)/);
  if (m0) info.startedAt = m0[1].trim();
  for (var k = from + 1; k < to; k++) {
    var mb = lines[k].match(/^>\s?(.*)/);
    if (!mb) continue;
    var t = mb[1];
    if (/^Aider v/i.test(t)) info.version = t.replace(/^Aider\s*/i, '');
    else if (/^Model:/i.test(t)) info.model = t.replace(/^Model:\s*/i, '');
    else if (/^Git repo:/i.test(t)) info.repo = t.replace(/^Git repo:\s*/i, '');
    else if (/aider/i.test(t) && /\s--/.test(t)) info.launchCmd = t;
  }
  return info;
}

function parseAssistantTurnRanged(lines, from, to, emit) {
  var i = from, proseFrom = -1;
  function flushProse(end) {
    if (proseFrom < 0 || end <= proseFrom) { proseFrom = -1; return; }
    var raw = lines.slice(proseFrom, end).join('\n');
    if (raw.trim()) emit('assistant', proseFrom, end, { text: raw.replace(/^\s+|\s+$/g, '') }, 'assistant');
    else emit('gap', proseFrom, end, null, 'whitespace');
    proseFrom = -1;
  }
  while (i < to) {
    var line = lines[i];

    if (/^<thinking-content-[0-9a-f]+>/i.test(line)) {
      flushProse(i);
      var s = i; i++;
      while (i < to && !/^<\/thinking-content-/i.test(lines[i])) i++;
      if (i < to) i++;
      var inner = lines.slice(s, i).join('\n')
        .replace(/^<thinking-content-[0-9a-f]+>/i, '')
        .replace(/<\/thinking-content-[0-9a-f]+>\s*$/i, '');
      emit('reasoning', s, i, { text: inner.replace(/^\s+|\s+$/g, '') }, 'reasoning');
      continue;
    }

    var mF = line.match(/^```(\w*)\s*$/);
    if (mF) {
      var fenceStart = i, k = i + 1;
      while (k < to && !/^```\s*$/.test(lines[k])) k++;
      var fenceEnd = (k < to) ? k + 1 : k;
      var fbody = lines.slice(fenceStart + 1, k).join('\n');
      if (/<<<<<<< SEARCH/.test(fbody) && />>>>>>> REPLACE/.test(fbody)) {
        var editFrom = fenceStart, file = '';
        if (proseFrom >= 0) {
          var p = fenceStart - 1;
          while (p >= proseFrom && lines[p].trim() === '') p--;
          if (p >= proseFrom) { file = lines[p].trim(); editFrom = p; }
          flushProse(editFrom);
        }
        var ed = parseSearchReplace(fbody);
        emit('edit', editFrom, fenceEnd, { file: file, lang: mF[1] || '', search: ed.search, replace: ed.replace }, 'edit');
        i = fenceEnd;
        continue;
      }
      if (proseFrom < 0) proseFrom = i;            // ordinary code block stays in prose
      i = fenceEnd;
      continue;
    }

    var mN = line.match(/^>\s?(.*)/);
    if (mN) {
      flushProse(i);
      var prN = aiderPromptParse(mN[1]);
      if (prN) emit('prompt', i, i + 1, prN, 'prompt');
      else emit('notice', i, i + 1, { kind: noticeKind(mN[1]), text: mN[1] }, 'notice');
      i++; continue;
    }

    if (proseFrom < 0) proseFrom = i;
    i++;
  }
  flushProse(to);
}

function parseSearchReplace(fbody) {
  var lines = fbody.split('\n'), search = [], replace = [], where = 0;
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (/^<<<<<<< SEARCH/.test(l)) { where = 1; continue; }
    if (/^=======\s*$/.test(l)) { where = 2; continue; }
    if (/^>>>>>>> REPLACE/.test(l)) { where = 0; continue; }
    if (where === 1) search.push(l);
    else if (where === 2) replace.push(l);
  }
  return { search: search.join('\n'), replace: replace.join('\n') };
}

function noticeKind(t) {
  if (/^Tokens:/i.test(t)) return 'tokens';
  if (/^Applied edit/i.test(t)) return 'edit';
  if (/to the chat\b/i.test(t)) return 'file';
  if (/^Commit\b/i.test(t)) return 'commit';
  if (/error|fail|exception|traceback/i.test(t)) return 'error';
  return 'info';
}

// ---- live (raw terminal) parser ------------------------------------------------
// Emits the SAME block schema as parseAiderHistory so the shared renderer handles both.
// The live capture has no '####'/'>' markers: it's prompts (`architect multi> …`),
// the banner without prefixes, the launch echo, spinner residue, multi-line litellm
// JSON errors, Tokens lines, and assistant prose. Built to run on the in-flight tail
// (commit-on-boundary parks finished turns), but it parses arbitrary text safely.
// Structural prompt matcher: REQUIRES a mode prefix (code>/architect>/…). Kept strict
// so markdown blockquotes, ">>>" REPL, and ">"-prefixed shell output inside an answer
// don't count as turn boundaries (liveIsStructural / liveAnswerEnd / liveLastPromptOffset
// all use it). A bare "> message" prompt echo is handled separately, top-level only.
var LIVE_PROMPT_RE = /^(code|ask|architect|help|context|multi)(?: multi)?>\s?(.*)$/;
var LIVE_BAREPROMPT_RE = /^>(?!>)\s?(.*)$/;   // bare "> msg" — only trusted in the prompt branch
var LIVE_BANNER_RE = /^(?:Aider v|Main model:|Model:|Editor model:|Weak model:|Git repo:|Repo-map:|Multiline mode:)/;
var LIVE_PREAMBLE_RE = /^(?:\uD83D\uDE80|\uD83D\uDD11|\u2699\uFE0F?|-{5,}|Initializing|Loaded \w+ Key:|Invoking Command:)/;
var LIVE_ERRSTART_RE = /^\s*(?:litellm\.\w+|[\w.]*Exception\b|Traceback \(most recent call last\))/;
var LIVE_NOTICE_RE = /^\s*(?:Retrying in \d|Added .+ to (?:the chat|read-only)|Added [\/~].+ to read-only|Added .+ to \.gitignore|Removed .+ from|Dropped |Restored previous|No matches found for:|The API provider|Repo-map: |Initial repo scan|Scanning repo|Commit [0-9a-f]{6,}|Applied edit to |You can use \/|Can't initialize|Warning: )/;
var LIVE_TOKENS_RE = /^Tokens:/;
var LIVE_THINK_OPEN_RE = /^<thinking-content-[0-9a-f]+>/i;
// aider 0.86.2 section markers: "► **THINKING**" / "► **ANSWER**" (bullet + bold, tolerant).
var LIVE_THINK_MARK_RE = /^\s*[▶▸►]?\s*\**THINKING\**\s*$/i;
var LIVE_ANSWER_MARK_RE = /^\s*[▶▸►]?\s*\**ANSWER\**\s*$/i;
var LIVE_RULE_RE = /^\s*[-─━]{3,}\s*$/;   // horizontal rule / separator
var LIVE_CONFIRM_RE = /\(Y\)es\/\(N\)o|Add .+ to the chat\?|Do you want to |Run shell command|\(A\)ll|Skip all|Don't ask again/i;
// aider reprints the in-chat file list before prompts: a bare path, optionally "(read only)".
// Excludes URLs (no ':' in the class) and anything with spaces (whole-line anchored).
var LIVE_FILE_RE = /^([\w./@+-]+\.[A-Za-z0-9]+)( \(read only\))?$/;

function liveIsStructural(line) {
  return LIVE_PROMPT_RE.test(line) || LIVE_BANNER_RE.test(line) || LIVE_PREAMBLE_RE.test(line)
      || LIVE_ERRSTART_RE.test(line) || LIVE_NOTICE_RE.test(line) || LIVE_TOKENS_RE.test(line)
      || LIVE_THINK_OPEN_RE.test(line) || LIVE_THINK_MARK_RE.test(line) || LIVE_ANSWER_MARK_RE.test(line)
      || LIVE_CONFIRM_RE.test(line) || LIVE_FILE_RE.test(line);
}
// The answer body (which contains a filename + fenced code) ends only at a strong
// boundary — NOT at a bare filename/plain line — so the code stays inside the answer.
function liveAnswerEnd(line) {
  return LIVE_TOKENS_RE.test(line) || LIVE_PROMPT_RE.test(line) || LIVE_CONFIRM_RE.test(line)
      || LIVE_ERRSTART_RE.test(line) || LIVE_NOTICE_RE.test(line) || LIVE_BANNER_RE.test(line)
      || LIVE_THINK_MARK_RE.test(line) || LIVE_ANSWER_MARK_RE.test(line);
}
// A NARROW set of strong boundaries honored even INSIDE a fence. An unbalanced/odd ``` count
// (a model omits the opening fence, or leaves one unclosed) would otherwise leave `fence`
// stuck true and swallow the trailing Tokens: line, the y/n confirmation and the next prompt
// into one runaway block (RC8). Kept deliberately narrow — tokens / prompt / confirmation —
// so a genuine nested ``` inside real fenced code isn't split.
function liveStrongBoundary(line) {
  return LIVE_TOKENS_RE.test(line) || LIVE_PROMPT_RE.test(line) || LIVE_CONFIRM_RE.test(line);
}
// Gather body lines from `start` until stopFn(line) is true OUTSIDE a fenced code block,
// so a ``` block keeps its content even if a line inside looks like Tokens:/a notice/a
// filename — except a narrow strong boundary (above) still ends it even mid-fence, to
// recover from an unbalanced fence. Returns the index of the first line not gathered.
function liveGatherBody(lines, start, n, stopFn) {
  var i = start, fence = false;
  while (i < n) {
    if (/^\s*```/.test(lines[i])) { fence = !fence; i++; continue; }
    if (fence) { if (liveStrongBoundary(lines[i])) break; i++; continue; }
    if (stopFn(lines[i], i)) break;
    i++;
  }
  return i;
}

// A bare "> msg" is a real prompt only at a resolved turn boundary — the buffer start, or
// right after the Tokens: line that ends a response (aider's definitive end-of-turn marker).
// Right after a user/command prompt the model is ANSWERING, so a leading "> " is a blockquote
// in that prose (free models stream no ► ANSWER marker) — it must fall into the assistant
// gather, not become a fake "you" bubble + a spurious reduceSession turn (RC9). A mode-prefixed
// prompt (code>/ask>/…) is always a turn and never routes through here.
function liveBareTurnOk(blocks) {
  if (!blocks.length) return true;
  return blocks[blocks.length - 1].type === 'tokens';
}

// A bare path is the ANSWER's own code header (e.g. the model writes "index.html" then a
// fenced block) — as opposed to the in-chat file list aider reprints before a prompt — iff
// its next non-blank line opens a fence. Used to keep such a header (and its code) inside
// the assistant answer rather than tearing it off as a `file` chip that pollutes Files (RC7).
function liveFileHeaderAt(lines, idx, n) {
  if (!LIVE_FILE_RE.test(lines[idx])) return false;
  for (var j = idx + 1; j < n; j++) {
    if (lines[j].trim() === '') continue;
    return /^\s*```/.test(lines[j]);
  }
  return false;   // path runs to end-of-buffer with no fence yet: treat as a file-list entry
}

function parseAiderLive(text) {
  var src = String(text || '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')        // CSI escapes (if not pre-stripped)
    .replace(/\x1b\][^\x07]*\x07/g, '')            // OSC escapes
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')  // other control (keep \t and \n)
    .replace(/\r/g, '')
    .replace(/[\u2580-\u259F]/g, '')               // block-drawing spinner glyphs
    .replace(/Updating repo map:.*?(?=\s{2,}\S|\n|$)/g, ' ') // strip progress (recovers text concatenated after it)
    // strip the spinner-repeated "Generating commit message with <model>" progress
    // (CR frames concatenate once \r is removed) up to the next real token on the line.
    .replace(/(?:Generating (?:commit message|repo map)[^\n]*?)(?=litellm|Retrying|The API|Commit [0-9a-f])/gi, ' ');
  var lines = src.split('\n'), n = lines.length, i = 0, blocks = [];

  function emit(type, raw, extra) {
    var b = { type: type, rule: 'live-' + type, raw: raw };
    if (extra) for (var k in extra) b[k] = extra[k];
    blocks.push(b);
  }

  while (i < n) {
    var line = lines[i];
    if (line.trim() === '') { i++; continue; }                 // live: blanks aren't blocks
    if (LIVE_RULE_RE.test(line)) { i++; continue; }            // horizontal rule around THINKING/ANSWER

    // session banner + launch preamble (a contiguous run, no '>' prefix)
    if (LIVE_PREAMBLE_RE.test(line) || LIVE_BANNER_RE.test(line)) {
      var s = i;
      while (i < n) {
        if (LIVE_PREAMBLE_RE.test(lines[i]) || LIVE_BANNER_RE.test(lines[i]) || lines[i].trim() === '') { i++; continue; }
        // wrapped banner continuation: a non-structural line sandwiched before another banner line
        if (i + 1 < n && (LIVE_BANNER_RE.test(lines[i + 1]) || LIVE_PREAMBLE_RE.test(lines[i + 1])) && !liveIsStructural(lines[i])) { i++; continue; }
        break;
      }
      var rawSess = lines.slice(s, i).join('\n');
      emit('session', rawSess, parseLiveSession(lines.slice(s, i)));
      continue;
    }

    // prompt line carries the user's command/message inline. A mode-prefixed prompt is
    // always a turn; a bare "> msg" is a turn only here at the top level (blockquotes and
    // ">"-output stay inside their answer/prose gather, never reaching this branch).
    var ms = line.match(LIVE_PROMPT_RE), pmode, rest = null;
    if (ms) { pmode = ms[1]; rest = (ms[2] || '').trim(); }
    else { var mb = line.match(LIVE_BAREPROMPT_RE); if (mb && liveBareTurnOk(blocks)) { pmode = undefined; rest = (mb[1] || '').trim(); } }
    if (rest !== null) {
      if (rest === '' || /^\^C\b/.test(rest)) { i++; continue; }   // idle prompt / ^C interrupt echo
      if (rest.charAt(0) === '/') emit('command', line, { cmd: rest, output: '', mode: pmode });
      else emit('user', line, { text: rest, mode: pmode });
      i++; continue;
    }

    // y/n confirmations (apply edit? add file? run shell?) — interactive, first-class
    if (LIVE_CONFIRM_RE.test(line)) { emit('confirmation', line, { text: line.trim() }); i++; continue; }

    // litellm / exception errors: gather the message + any continuation (JSON) lines
    if (LIVE_ERRSTART_RE.test(line)) {
      var es = i; i++;
      while (i < n && lines[i].trim() !== '' && !liveIsStructural(lines[i])) i++;
      var rawE = lines.slice(es, i).join('\n');
      emit('error', rawE, { text: rawE.trim() });
      continue;
    }

    if (LIVE_TOKENS_RE.test(line)) { emit('tokens', line, { text: line.trim() }); i++; continue; }

    if (LIVE_NOTICE_RE.test(line)) { emit('notice', line, { kind: noticeKind(line), text: line.trim() }); i++; continue; }

    // thinking blocks, if the model streams them inline
    if (LIVE_THINK_OPEN_RE.test(line)) {
      var ts = i; i++;
      while (i < n && !/^<\/thinking-content-/i.test(lines[i])) i++;
      if (i < n) i++;
      var inner = lines.slice(ts, i).join('\n')
        .replace(/^<thinking-content-[0-9a-f]+>/i, '')
        .replace(/<\/thinking-content-[0-9a-f]+>\s*$/i, '');
      emit('reasoning', lines.slice(ts, i).join('\n'), { text: inner.trim() });
      continue;
    }

    // aider 0.86.2 reasoning marker: "► **THINKING**" then prose until the answer/rule/boundary
    if (LIVE_THINK_MARK_RE.test(line)) {
      i++; var tms = i;
      i = liveGatherBody(lines, i, n, function (l) { return liveAnswerEnd(l) || LIVE_RULE_RE.test(l); });
      var tt = lines.slice(tms, i).join('\n').trim();
      if (tt) emit('reasoning', line + '\n' + lines.slice(tms, i).join('\n'), { text: tt });
      continue;
    }
    // aider 0.86.2 answer marker: "► **ANSWER**" then the reply (keeping any fenced code)
    if (LIVE_ANSWER_MARK_RE.test(line)) {
      i++; var ams = i;
      i = liveGatherBody(lines, i, n, liveAnswerEnd);
      var aa = lines.slice(ams, i).join('\n').trim();
      if (aa) emit('assistant', line + '\n' + lines.slice(ams, i).join('\n'), { text: aa });
      continue;
    }

    // in-chat file list (reprinted before prompts): bare path, optionally read-only.
    // A path that heads a fenced block is the answer's OWN code header, not the file list —
    // fall through so it (and its code) is gathered into the assistant answer (RC7).
    var mfile = line.match(LIVE_FILE_RE);
    if (mfile && !liveFileHeaderAt(lines, i, n)) { emit('file', line, { path: mfile[1], readonly: !!mfile[2] }); i++; continue; }

    // otherwise: assistant prose — gather until the next structural line (fenced code is
    // kept whole even if a line inside looks structural; internal blanks ok). A bare path
    // that heads a fence is NOT a boundary here — it's the answer's code header, kept inline
    // with its fence so a multi-file answer stays one assistant block (RC7).
    var as = i;
    i = liveGatherBody(lines, i, n, function (l, idx) {
      if (LIVE_FILE_RE.test(l)) return !liveFileHeaderAt(lines, idx, n);
      return liveIsStructural(l);
    });
    var rawA = lines.slice(as, i).join('\n');
    var at = rawA.trim();
    if (at) emit('assistant', rawA, { text: at });
  }
  return blocks;
}

function parseLiveSession(lines) {
  var info = { startedAt: '', version: '', model: '', editor: '', weak: '', repo: '', launchCmd: '' };
  lines.forEach(function (t) {
    if (/^Aider v/i.test(t)) info.version = t.replace(/^Aider\s*/i, '').trim();
    else if (/^Main model:/i.test(t)) info.model = t.replace(/^Main model:\s*/i, '').trim();
    else if (/^Model:/i.test(t)) info.model = t.replace(/^Model:\s*/i, '').trim();
    else if (/^Editor model:/i.test(t)) info.editor = t.replace(/^Editor model:\s*/i, '').trim();
    else if (/^Weak model:/i.test(t)) info.weak = t.replace(/^Weak model:\s*/i, '').trim();
    else if (/^Git repo:/i.test(t)) info.repo = t.replace(/^Git repo:\s*/i, '').trim();
    else if (/Invoking Command:/.test(t)) info.launchCmd = t.replace(/^.*Invoking Command:\s*/, '').trim();
  });
  return info;
}

// "Tokens: 8.3k sent, 124 received." (optionally "Cost: $0.0123...") -> structured
function parseTokens(text) {
  var t = String(text || '');
  var sent = (t.match(/([\d.]+k?)\s*sent/i) || [])[1] || '';
  var recv = (t.match(/([\d.]+k?)\s*received/i) || [])[1] || '';
  var cost = (t.match(/\$[\d.]+/) || [])[0] || '';
  return { sent: sent, received: recv, cost: cost, raw: t.replace(/^Tokens:\s*/i, '').trim() };
}

// Fold the typed block list into the CURRENT session state. This is the single source the
// status panels read (files, mode, models, tokens, pending confirmation). Reads blocks only —
// format-agnostic, so it works the same on history or live blocks.
function reduceSession(blocks) {
  var st = { models: { main: '', editor: '', weak: '' }, repo: '', version: '', mode: '', files: [], tokens: null, pending: null, lastEdit: '' };
  var run = null; // current contiguous run of file-list lines (aider reprints the full set)
  function flush() { if (run) { st.files = run; run = null; } }
  (blocks || []).forEach(function (b) {
    if (b.type !== 'file') flush();
    switch (b.type) {
      case 'session':
        if (b.model) st.models.main = b.model;
        if (b.editor) st.models.editor = b.editor;
        if (b.weak) st.models.weak = b.weak;
        if (b.repo) st.repo = b.repo;
        if (b.version) st.version = b.version;
        break;
      case 'command': {
        var c = (b.cmd || '').trim();
        var m = c.match(/^\/chat-mode\s+(\w+)/) || c.match(/^\/(code|ask|architect|context|help)\b/);
        if (m) st.mode = m[1];
        var mm = c.match(/^\/model\s+(.+)/); if (mm) st.models.main = mm[1].trim();
        var me = c.match(/^\/editor-model\s+(.+)/); if (me) st.models.editor = me[1].trim();
        var mw = c.match(/^\/weak-model\s+(.+)/); if (mw) st.models.weak = mw[1].trim();
        st.pending = null; // issuing a command resolves any prior y/n
        break;
      }
      case 'user':
        if (b.mode && b.mode !== 'multi') st.mode = b.mode;
        st.pending = null;
        break;
      case 'file':
        (run || (run = [])).push({ path: b.path, readonly: !!b.readonly });
        break;
      case 'tokens':
        st.tokens = parseTokens(b.text);
        break;
      case 'confirmation':
        st.pending = b.text;
        break;
      case 'assistant':
        st.pending = null; // a response means the prompt was answered
        break;
      case 'edit':                              // history parser emits structured edits
        if (b.file) st.lastEdit = b.file;
        st.pending = null;
        break;
      case 'notice': {                          // live stream reports edits as "Applied edit to X" notices
        var em = (b.text || '').match(/^Applied edit to (.+)$/);
        if (em) st.lastEdit = em[1].replace(/\.$/, '').trim();
        break;
      }
    }
  });
  flush();
  return st;
}

// Reference catalog for the command builder + help menu (Stage 4). name, args, group, help.
// Conservative subset of aider's slash-commands; args use <required> / [optional].
var AIDER_COMMANDS = [
  { name: '/add', args: '<files…>', group: 'files', help: 'Add files to the chat so aider can edit them.' },
  { name: '/drop', args: '[files…]', group: 'files', help: 'Remove files from the chat (no args drops all).' },
  { name: '/read-only', args: '<files…>', group: 'files', help: 'Add files as read-only reference (not edited).' },
  { name: '/ls', args: '', group: 'files', help: 'List files known to aider and which are in the chat.' },
  { name: '/chat-mode', args: '<code|ask|architect|context|help>', group: 'mode', help: 'Switch the chat mode.' },
  { name: '/code', args: '[message]', group: 'mode', help: 'Switch to code mode (make edits directly).' },
  { name: '/ask', args: '[message]', group: 'mode', help: 'Ask about the code without editing.' },
  { name: '/architect', args: '[message]', group: 'mode', help: 'Plan with the architect model, edits via editor model.' },
  { name: '/model', args: '<name>', group: 'models', help: 'Switch the main model.' },
  { name: '/editor-model', args: '<name>', group: 'models', help: 'Switch the editor model.' },
  { name: '/weak-model', args: '<name>', group: 'models', help: 'Switch the weak model (commits, summaries).' },
  { name: '/models', args: '[query]', group: 'models', help: 'Search available models.' },
  { name: '/commit', args: '[message]', group: 'git', help: 'Commit edits made outside the chat.' },
  { name: '/diff', args: '', group: 'git', help: 'Show the diff of changes since the last message.' },
  { name: '/undo', args: '', group: 'git', help: 'Undo the last aider git commit.' },
  { name: '/run', args: '<cmd>', group: 'shell', help: 'Run a shell command and optionally add the output.' },
  { name: '/test', args: '[cmd]', group: 'shell', help: 'Run a test command; add output to chat on failure.' },
  { name: '/lint', args: '[files…]', group: 'shell', help: 'Lint and fix provided files (or in-chat files).' },
  { name: '/tokens', args: '', group: 'context', help: 'Report token counts for the current context.' },
  { name: '/clear', args: '', group: 'context', help: 'Clear the chat history.' },
  { name: '/reset', args: '', group: 'context', help: 'Drop all files and clear the chat history.' },
  { name: '/map', args: '', group: 'context', help: 'Print the current repo map.' },
  { name: '/map-refresh', args: '', group: 'context', help: 'Force a refresh of the repo map.' },
  { name: '/web', args: '<url>', group: 'context', help: 'Scrape a webpage and add its content to the chat.' },
  { name: '/paste', args: '', group: 'context', help: 'Paste clipboard text/image into the chat.' },
  { name: '/help', args: '[question]', group: 'meta', help: 'Ask for help about using aider.' },
  { name: '/exit', args: '', group: 'meta', help: 'Exit aider.' }
];
function aiderCommand(name) {
  name = String(name || '').trim();
  for (var i = 0; i < AIDER_COMMANDS.length; i++) if (AIDER_COMMANDS[i].name === name) return AIDER_COMMANDS[i];
  return null;
}

function chatDiffRows(searchStr, replaceStr) {
  var a = searchStr.split('\n'), b = replaceStr.split('\n');
  var pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  var aE = a.length, bE = b.length;
  while (aE > pre && bE > pre && a[aE - 1] === b[bE - 1]) { aE--; bE--; }
  var rows = [];
  for (var i = 0; i < pre; i++) rows.push({ t: 'ctx', s: a[i] });
  for (var i = pre; i < aE; i++) rows.push({ t: 'del', s: a[i] });
  for (var i = pre; i < bE; i++) rows.push({ t: 'add', s: b[i] });
  for (var i = aE; i < a.length; i++) rows.push({ t: 'ctx', s: a[i] });
  return rows;
}

function chatMdLite(src) {
  var out = [], parts = String(src).split('```');
  for (var i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      out.push('<pre><code>' + esc(parts[i].replace(/^(\w+)\n/, '')) + '</code></pre>');
    } else {
      var t = esc(parts[i]);
      t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
      t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
      t = t.replace(/\n/g, '<br>');
      out.push(t);
    }
  }
  return out.join('');
}

// Split an assistant answer into prose (kept inline, expanded) and fenced code blocks,
// each wrapped in its OWN collapsed fold so long code doesn't dominate the text reply.
function assistantBody(src) {
  var parts = String(src).split('```'), out = [];
  for (var i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {                                   // fenced code segment
      var lang = (parts[i].match(/^([\w.+-]+)\n/) || [])[1] || '';
      var body = parts[i].replace(/^[\w.+-]+\n/, '');
      var nlines = body.replace(/^\n+/, '').replace(/\n+$/, '').split('\n').length;
      var code = esc(body);
      // Collapsed stub carries the size so a folded block reads "code · lang · N lines" (rec 5).
      out.push(chatFold('<span class="ch-code-tag">code</span>'
        + (lang ? '<span class="ch-code-lang">' + esc(lang) + '</span>' : '')
        + '<span class="ch-code-size">' + nlines + ' line' + (nlines === 1 ? '' : 's') + '</span>',
        '<pre><code>' + code + '</code></pre>', 'ch-code', false));   // collapsed by default
    } else if (parts[i].trim()) {                        // prose segment
      var t = esc(parts[i]).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
      out.push('<div class="ch-asst-text">' + t + '</div>');
    }
  }
  return out.join('');
}

// default open state per type: the conversation (user/assistant) is open, machinery collapsed
function chTypeOpenDefault(t) { return t === 'user' || t === 'assistant'; }
function chIsOpen(t, opts) {
  if (opts && opts.forceOpen) return true;
  var m = opts && opts.typeOpen;
  if (m && Object.prototype.hasOwnProperty.call(m, t)) return !!m[t];
  return chTypeOpenDefault(t);
}

// searchable text per block, for the chat-controls search bar
function chBlockText(b) {
  if (b.type === 'command') return (b.cmd || '') + ' ' + (b.output || '');
  if (b.type === 'edit') return (b.file || '') + ' ' + (b.search || '') + ' ' + (b.replace || '');
  if (b.type === 'prompt') return (b.question || '') + ' ' + (b.answer || '');
  if (b.type === 'session') return (b.startedAt || '') + ' ' + (b.model || '');
  if (b.type === 'file') return b.path || '';
  if (b.type === 'unmatched') return b.raw || '';
  return b.text || b.raw || '';
}
function chMatch(b, q) { return chBlockText(b).toLowerCase().indexOf(q) !== -1; }

function chFirstLine(text) {
  var t = String(text), nl = t.indexOf('\n');
  return nl < 0 ? { head: t, rest: '' } : { head: t.slice(0, nl), rest: t.slice(nl + 1) };
}

// head line is always shown; body (the rest) collapses. No body => just a line.
function chatFold(headHtml, bodyHtml, cls, open, attrs) {
  if (!bodyHtml) return '<div class="ch-line ' + cls + '"' + (attrs ? ' ' + attrs : '') + '>' + headHtml + '</div>';
  return '<div class="ch-fold ' + cls + '"' + (attrs ? ' ' + attrs : '') + '><div class="ch-foldhead' + (open ? '' : ' collapsed') + '" data-collapse role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '">'
    + headHtml + '<span class="chev">\u25be</span></div>'
    + '<div class="ch-foldbody' + (open ? '' : ' hidden') + '">' + bodyHtml + '</div></div>';
}
function chatRestHtml(s) { return '<span class="ch-text">' + esc(s).replace(/\n/g, '<br>') + '</span>'; }

// Per-type block renderers. This registry is the shared extension point: a plugin can
// add a new block type or override one, and both the history and live views pick it up.
var LEAF_RENDERERS = {
  user: function (b, op) {
    return chatFold('<span class="ch-label">user</span>', b.text ? chatRestHtml(b.text) : '', 'ch-user', op);
  },
  command: function (b, op) {
    var c = (b.cmd || '').trim();
    var open = op || /^\/(exit|quit)\b/i.test(c);       // /exit (and /quit) stay open by default
    return chatFold('<span class="ch-label">command</span>',
      '<div class="ch-cmd-line">' + esc(b.cmd) + '</div>' + ((b.output || '').trim() ? '<pre>' + esc(b.output) + '</pre>' : ''),
      'ch-cmd', open);
  },
  assistant: function (b, op) {
    return chatFold('<span class="ch-label">assistant</span>', b.text ? assistantBody(b.text) : '', 'ch-assistant', op);
  },
  reasoning: function (b, op) {
    return chatFold('<span class="ch-think-tag">thinking</span>', b.text ? chatRestHtml(b.text) : '', 'ch-reason', op);
  },
  edit: function (b, op) {
    var rows = chatDiffRows(b.search, b.replace).map(function (x) {
      var sym = x.t === 'add' ? '+' : x.t === 'del' ? '-' : ' ';
      return '<div class="' + x.t + '">' + esc(sym + ' ' + x.s) + '</div>';
    }).join('');
    return chatFold('<span class="ch-file">' + esc(b.file || '(edit)') + '</span>',
      '<div class="ch-diff">' + rows + '</div>', 'ch-edit', op);
  },
  notice: function (b) {
    return '<div class="ch-line ch-notice ' + esc(b.kind) + '"><span class="dot"></span><span>' + esc(b.text) + '</span></div>';
  },
  prompt: function (b) {
    // The question stays as an open prompt line; the answer renders as a distinct,
    // right-aligned user reply (its own colour, separate from a typed command).
    var q = '<div class="ch-line ch-confirm"><span class="ch-confirm-tag">prompt</span><span class="ch-confirm-q">' + esc(b.question) + '</span></div>';
    var a = b.answer ? '<div class="ch-preply"><span class="ch-label">you</span><span class="ch-text">' + esc(b.answer) + '</span></div>' : '';
    return q + a;
  },
  unmatched: function (b, op) {
    return chatFold('<span class="ch-utag">unparsed</span>', '<pre>' + esc(b.raw) + '</pre>', 'ch-unmatched', op);
  },
  // --- additive types the live parser emits (history output is unaffected) ---
  error: function (b, op) {
    return chatFold('<span class="ch-err-tag">error</span>', b.text ? '<pre>' + esc(b.text) + '</pre>' : '', 'ch-error', op);
  },
  tokens: function (b) {
    return '<div class="ch-line ch-tokens"><span class="dot"></span><span>' + esc(b.text) + '</span></div>';
  },
  session: function (b, op) {
    var bits = [];
    if (b.model) bits.push('model ' + b.model);
    if (b.editor) bits.push('editor ' + b.editor);
    if (b.weak) bits.push('weak ' + b.weak);
    if (b.repo) bits.push('repo ' + b.repo);
    var body = bits.length ? '<div class="ch-sess-body">' + bits.map(function (x) { return '<div>' + esc(x) + '</div>'; }).join('') + '</div>' : '';
    var when = b.startedAt || b.version || '';
    return chatFold('<span class="ch-sess-tag">session</span>' + (when ? '<span class="ch-sess-when">' + esc(when) + '</span>' : ''), body, 'ch-session', op);
  },
  confirmation: function (b, op, opts) {
    // A pending prompt stays open with an action-indicator colour and (in the live view)
    // inline choice buttons that send the answer; past/committed prompts render as a plain line.
    var live = !!(opts && opts.live);
    var btns = live ? '<span class="ch-confirm-btns">' + liveConfirmButtons(b.text) + '</span>' : '';
    return '<div class="ch-line ch-confirm' + (live ? ' ch-confirm-open' : '') + '">'
      + '<span class="ch-confirm-tag">prompt</span><span class="ch-confirm-q">' + esc(b.text) + '</span>' + btns + '</div>';
  },
  file: function (b) {
    return '<div class="ch-line ch-file-line"><span class="dot"></span><span>' + esc(b.path)
      + (b.readonly ? ' <span class="ch-ro">(read only)</span>' : '') + '</span></div>';
  }
};

function renderLeaf(b, opts) {
  var op = chIsOpen(b.type, opts);
  var fn = LEAF_RENDERERS[b.type];
  return fn ? fn(b, op, opts) : '';
}

function chatLoc(b) {
  return 'L' + (b.from + 1) + (b.to > b.from + 1 ? '\u2013' + b.to : '');
}

function renderBlock(b, opts) {
  opts = opts || {};
  if (b.type === 'reasoning' && opts.hideReasoning && !opts.inspect) return '';
  var leaf = renderLeaf(b, opts);
  if (!opts.inspect) return leaf;
  return '<div class="ch-insp">'
    + '<div class="ch-insp-bar"><span class="ch-rule">' + esc(b.rule || b.type) + '</span>'
    + '<span class="ch-loc">' + chatLoc(b) + '</span>'
    + '<button class="ch-rawbtn" data-rawtoggle>raw</button></div>'
    + '<div class="ch-insp-parsed">' + leaf + '</div>'
    + '<div class="ch-insp-raw hidden"><pre>' + esc(b.raw) + '</pre></div></div>';
}

// --- non-chat event grouping ------------------------------------------------
// Chat (user/assistant) renders inline and prominent. Every OTHER event type
// (command/edit/notice/error/tokens/file/reasoning/confirmation/prompt/unmatched)
// folds into a single "events" super-group per run \u2014 one collapsed indicator that
// holds one collapsed sub-group per type (with a count), in first-appearance order.
// A run is bounded by chat turns, so super-groups recur wherever events cluster.
function chIsChat(t) { return t === 'user' || t === 'assistant'; }
// Prominent (inline) types: the conversation plus user-side commands and prompts/replies.
// Everything else (edit/notice/error/tokens/file/reasoning/unmatched) folds into the ⚙ group.
function chIsEvent(t) {
  return t !== 'user' && t !== 'assistant' && t !== 'command'
    && t !== 'confirmation' && t !== 'prompt' && t !== 'session';
}
// A type is hidden when the filter excludes it, or (reasoning) the thinking toggle is off.
function chHidden(t, opts) {
  if (opts && opts.hidden && opts.hidden[t]) return true;
  if (t === 'reasoning' && opts && opts.hideReasoning && !opts.inspect) return true;
  return false;
}
var CH_EVENT_LABEL = {
  command: 'cmd', edit: 'edit', notice: 'note', error: 'err', tokens: 'tokens',
  file: 'file', confirmation: 'prompt', prompt: 'prompt', reasoning: 'think', unmatched: 'raw',
};
function chEvLabel(t) { return CH_EVENT_LABEL[t] || t; }

// Compact per-type count badges for a collapsed super-group: "cmd\u00b72  edit\u00b71  err\u00b73".
function evSummaryHtml(order, byType) {
  var vis = order.filter(function (t) { return byType[t].length; });
  var shown = vis.slice(0, 4).map(function (t) {
    return '<span class="ch-ev-badge">' + esc(chEvLabel(t)) + '\u00b7' + byType[t].length + '</span>';
  });
  if (vis.length > 4) shown.push('<span class="ch-ev-badge ch-ev-more">+' + (vis.length - 4) + '</span>');
  return shown.join('');
}

// One run of consecutive non-chat events -> a single collapsed super-group with
// per-type sub-groups. Honors hidden types, inspect mode, and search (noGroup).
function renderEventCluster(evs, opts) {
  var order = [], byType = {};
  evs.forEach(function (b) {
    if (chHidden(b.type, opts)) return;
    if (!byType[b.type]) { byType[b.type] = []; order.push(b.type); }
    byType[b.type].push(b);
  });
  var total = order.reduce(function (n, t) { return n + byType[t].length; }, 0);
  if (!total) return '';                                  // whole cluster hidden away
  // Inspect + search flatten so every block (and match) stays individually visible.
  if (opts.inspect || opts.noGroup) {
    return evs.map(function (b) { return chHidden(b.type, opts) ? '' : renderBlock(b, opts); }).join('');
  }
  // Sub-folds follow DOCUMENT ORDER: one fold per contiguous same-type run, so an
  // edit,notice,edit sequence keeps the notice between the two edits instead of hoisting
  // both edits above it (RC6). The collapsed super-group summary above still shows per-type
  // totals (order/byType), so the count badges are unchanged.
  var vis = evs.filter(function (b) { return !chHidden(b.type, opts); });
  var subs = [];
  for (var i = 0; i < vis.length;) {
    var t = vis[i].type, run = [];
    while (i < vis.length && vis[i].type === t) { run.push(vis[i]); i++; }
    var inner = run.map(function (b) { return renderBlock(b, opts); }).join('');
    subs.push(chatFold('<span class="ch-runlabel">' + esc(chEvLabel(t)) + ' \u00d7' + run.length + '</span>',
      inner, 'ch-eventsub ch-ev-' + t, chIsOpen(t, opts), 'data-runtype="' + esc(t) + '"'));
  }
  // A collapsed machinery group should say what it hides \u2014 surface the most salient concrete
  // item (the last edited file, or an error) beside the count badges (S5). Edits arrive as
  // structured 'edit' blocks in history and as "Applied edit to X" notices in the live stream.
  var lead = '';
  if (byType.edit && byType.edit.length) lead = 'edited ' + shortPath(byType.edit[byType.edit.length - 1].file || '');
  else if (byType.notice) {
    for (var j = byType.notice.length - 1; j >= 0; j--) {
      var nm = (byType.notice[j].text || '').match(/^Applied edit to (.+)$/);
      if (nm) { lead = 'edited ' + shortPath(nm[1].replace(/\.$/, '').trim()); break; }
    }
  }
  if (!lead && byType.error && byType.error.length) lead = 'error';
  var head = '<span class="ch-ev-icon" aria-hidden="true">\u2699</span>'
    + '<span class="ch-ev-summary">' + evSummaryHtml(order, byType) + '</span>'
    + (lead ? '<span class="ch-ev-lead">' + esc(lead) + '</span>' : '');
  return chatFold(head, subs.join(''), 'ch-events', chIsOpen('events', opts), 'data-runtype="events"');
}

// Partition the stream into chat runs (inline) and event clusters (super-grouped),
// preserving document order. Chat keeps the consecutive-same-type run collapse.
function renderItemsFlat(items, opts) {
  var html = [], k = 0;
  while (k < items.length) {
    var t = items[k].type;
    if (chIsEvent(t)) {
      var run = [];
      while (k < items.length && chIsEvent(items[k].type)) { run.push(items[k]); k++; }
      html.push(renderEventCluster(run, opts));
      continue;
    }
    if (chHidden(t, opts)) { k++; continue; }
    var run2 = [items[k]]; k++;
    while (k < items.length && items[k].type === t) { run2.push(items[k]); k++; }
    var inner = run2.map(function (b) { return renderBlock(b, opts); }).join('');
    if (run2.length >= 2 && !opts.inspect && !opts.noGroup) {
      var side = (t === 'user' || t === 'command') ? ' ch-side-user' : '';
      html.push(chatFold('<span class="ch-runlabel">' + esc(t) + ' \u00d7' + run2.length + '</span>',
        inner, 'ch-run' + side, chIsOpen(t, opts), 'data-runtype="' + t + '"'));
    } else {
      html.push(inner);
    }
  }
  return html.join('');
}

// Turn-level partition, shared by Live and History so both read the same (RC11a). Each
// user/command opens a new turn that runs until the next one, wrapping [prompt \u00b7 machinery \u00b7
// reply] in one .ch-turn separated by a hairline \u2014 the clean request/response break-out
// (I5/I7). Leading machinery before the first prompt forms its own turn. Search/inspect stay
// flat (they flatten the whole stream for scanning). .ch-turn is itself a flex column so the
// bubbles keep their align-self left/right sides (S2) inside each turn.
function renderItems(items, opts) {
  opts = opts || {};
  if (opts.inspect || opts.noGroup) return renderItemsFlat(items, opts);
  var turns = [], cur = null;
  for (var i = 0; i < items.length; i++) {
    var ty = items[i].type;
    if (ty === 'user' || ty === 'command') { cur = [items[i]]; turns.push(cur); }
    else { if (!cur) { cur = []; turns.push(cur); } cur.push(items[i]); }
  }
  return turns.map(function (t) {
    var inner = renderItemsFlat(t, opts);
    return inner ? '<div class="ch-turn">' + inner + '</div>' : '';
  }).join('');
}

function renderBlocks(blocks, opts) {
  opts = opts || {};
  var q = (opts.query || '').trim().toLowerCase();
  var hideR = opts.hideReasoning && !opts.inspect;
  var ropts = q ? Object.assign({}, opts, { forceOpen: true, noGroup: true }) : opts;
  var groups = [], cur = null;
  blocks.forEach(function (b) {
    if (b.type === 'session') { cur = { session: b, items: [] }; groups.push(cur); }
    else { if (!cur) { cur = { session: null, items: [] }; groups.push(cur); } cur.items.push(b); }
  });

  var html = groups.map(function (g) {
    var items = g.items;
    if (q) {
      var sessMatch = g.session && chMatch(g.session, q);
      items = items.filter(function (b) {
        return chMatch(b, q) && !(hideR && b.type === 'reasoning');
      });
      if (!items.length && !sessMatch) return '';
    }
    var inner = renderItems(items, ropts);
    var s = g.session || {};
    var msgs = g.items.filter(function (b) { return b.type === 'user'; }).length;
    var label = [s.startedAt ? 'chat \u00b7 ' + s.startedAt : 'chat'];
    if (s.model) label.push(s.model);
    label.push(msgs + ' msg' + (msgs === 1 ? '' : 's'));
    // so a collapsed session says what it did, not just how many messages (S5)
    var gst = reduceSession(g.items);
    if (gst.lastEdit) label.push('edited ' + shortPath(gst.lastEdit));
    var badge = (opts.inspect && g.session)
      ? ' <span class="ch-rule">session</span> <span class="ch-loc">' + chatLoc(g.session) + '</span>' : '';
    var gc = q ? '' : ' collapsed', gb = q ? '' : ' hidden';
    return '<div class="ch-group"><div class="ch-foldhead ch-grouphead' + gc + '" data-collapse role="button" tabindex="0" aria-expanded="' + (q ? 'true' : 'false') + '">'
      + '<span class="ch-grouplabel">' + esc(label.join('  \u00b7  ')) + '</span>' + badge
      + '<span class="ch-grpctrls">'
      + '<button class="ch-grpbtn" data-grpall="1" title="expand group">+</button>'
      + '<button class="ch-grpbtn" data-grpall="0" title="collapse group">\u2212</button>'
      + '</span>'
      + '<span class="chev">\u25be</span></div>'
      + '<div class="ch-foldbody ch-groupbody' + gb + '">' + inner + '</div></div>';
  }).filter(Boolean).join('');

  if (q && !html) html = '<div class="ch-empty">no matches for \u201c' + esc(opts.query.trim()) + '\u201d</div>';
  return '<div class="chstream">' + html + '</div>';
}

var CH = {
  blocks: [], src: '', request: 0, hideReasoning: true, inspect: false, query: '', hidden: {},
  typeOpen: { user: true, assistant: true, command: false, edit: false, reasoning: false, unmatched: false }
};

function clearChatHistory() {
  CH.blocks = []; CH.src = '';
  document.getElementById('chMeta').textContent = '';
  document.getElementById('chatHistory').textContent = '';
  chRenderTypeChips();
}

document.addEventListener('layaider:repochange', function () {
  CH.query = '';
  document.getElementById('chSearch').value = '';
  clearChatHistory();
  if (location.hash === '#chathistory') chatHistoryLoad();
});

function chatHistoryEnter() {
  chatHistoryLoad();
  var rb = document.getElementById('chRefresh');
  if (rb && !rb._wired) { rb._wired = 1; rb.addEventListener('click', chatHistoryLoad); }
  var tb = document.getElementById('chThinking');
  if (tb && !tb._wired) {
    tb._wired = 1;
    tb.addEventListener('click', function () {
      CH.hideReasoning = !CH.hideReasoning;
      tb.classList.toggle('current', !CH.hideReasoning);
      chatHistoryRender();
    });
  }
  var ib = document.getElementById('chInspect');
  if (ib && !ib._wired) {
    ib._wired = 1;
    ib.addEventListener('click', function () {
      CH.inspect = !CH.inspect;
      ib.classList.toggle('current', CH.inspect);
      chatHistoryRender();
    });
  }
  var ea = document.getElementById('chExpandAll');
  if (ea && !ea._wired) { ea._wired = 1; ea.addEventListener('click', function () { chBulkAll(true); }); }
  var ca = document.getElementById('chCollapseAll');
  if (ca && !ca._wired) { ca._wired = 1; ca.addEventListener('click', function () { chBulkAll(false); }); }
  var chips = document.getElementById('chTypeChips');
  if (chips && !chips._wired) {
    chips._wired = 1;
    chips.addEventListener('click', function (e) {
      var btn = e.target.closest('.chtype'); if (!btn) return;
      var t = btn.dataset.type;
      CH.hidden[t] = !CH.hidden[t];   // filter: hide this event type entirely
      chatHistoryRender();
    });
  }
  var tg = document.getElementById('chTopToggle');
  if (tg && !tg._wired) {
    tg._wired = 1;
    tg.addEventListener('click', function () {
      var top = document.getElementById('chTop');
      var nowCollapsed = top.classList.toggle('collapsed');
      chTopForcedOpen = !nowCollapsed && (window.scrollY || 0) > 4;
      chSyncSticky();
    });
  }
  var sb = document.getElementById('chSearch');
  if (sb && !sb._wired) {
    sb._wired = 1;
    sb.addEventListener('input', function () { CH.query = sb.value; chatHistoryRender(); });
  }
  if (!CH._scrollWired) {
    CH._scrollWired = 1;
    window.addEventListener('scroll', chTopScroll, { passive: true });
    window.addEventListener('resize', chSyncSticky, { passive: true });
  }
  chTopScroll();
  chSyncSticky();
}

async function chatHistoryLoad() {
  var epoch = repoEpoch, request = ++CH.request;
  function current() { return epoch === repoEpoch && request === CH.request && location.hash === '#chathistory'; }
  var c = document.getElementById('chatHistory');
  clearChatHistory();
  if (!REPO_CACHE.active) {
    c.innerHTML = '<div class="ch-empty">Choose a server repository to view its chat history.</div>';
    return;
  }
  c.innerHTML = '<div class="gmuted">loading\u2026</div>';
  try {
    var d = await repoFetch('/api/aider/history').then(function (r) { return r.json(); });
    if (!current()) return;
    if (!d.ok) { c.innerHTML = '<div class="ch-empty">couldn\u2019t read history: ' + esc(d.error || '') + '</div>'; return; }
    if (!d.exists || !(d.text || '').trim()) {
      c.innerHTML = '<div class="ch-empty">No aider chat history yet in this repo.</div>';
      return;
    }
    CH.src = (d.text || '').replace(/\r\n/g, '\n');
    CH.blocks = parseAiderHistory(d.text);
    var unmatched = CH.blocks.filter(function (b) { return b.type === 'unmatched'; }).length;
    var lossless = CH.blocks.map(function (b) { return b.raw; }).join('\n') === CH.src;
    document.getElementById('chMeta').textContent =
      fmtBytes(d.size || 0)
      + (d.mtime ? '  \u00b7  ' + new Date(d.mtime * 1000).toLocaleString() : '')
      + '  \u00b7  ' + (lossless ? 'lossless \u2713' : '\u26a0 coverage mismatch')
      + (unmatched ? '  \u00b7  \u26a0 ' + unmatched + ' unparsed' : '');
    chatHistoryRender();
  } catch (e) {
    if (!current()) return;
    c.innerHTML = '<div class="ch-empty">error loading history</div>';
  }
}

function chatHistoryRender() {
  var c = document.getElementById('chatHistory');
  c.innerHTML = renderBlocks(CH.blocks, { hideReasoning: CH.hideReasoning, inspect: CH.inspect, typeOpen: CH.typeOpen, query: CH.query, hidden: CH.hidden });
  c.querySelectorAll('[data-collapse]').forEach(function (head) {
    function toggle() {
      var collapsed = head.classList.toggle('collapsed');
      head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      var body = head.nextElementSibling;
      if (body) body.classList.toggle('hidden');
    }
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
  });
  c.querySelectorAll('[data-rawtoggle]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var box = btn.closest('.ch-insp');
      if (!box) return;
      box.querySelector('.ch-insp-parsed').classList.toggle('hidden');
      box.querySelector('.ch-insp-raw').classList.toggle('hidden');
      btn.classList.toggle('current');
    });
  });
  // per-group expand/collapse-all — stop the click from also toggling the group
  c.querySelectorAll('.ch-grpbtn').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var head = btn.closest('.ch-grouphead');
      if (head && head.nextElementSibling) chBulkFolds(head.nextElementSibling, btn.dataset.grpall === '1');
    });
  });
  chRenderTypeChips();
  chSyncSticky();
}

// ---- collapse controls (imperative bulk toggles; last action wins) ----
function chFoldSet(head, open) {
  head.classList.toggle('collapsed', !open);
  var b = head.nextElementSibling;
  if (b && b.classList.contains('ch-foldbody')) b.classList.toggle('hidden', !open);
}
function chBulkFolds(scope, open) {
  scope.querySelectorAll('.ch-foldhead').forEach(function (h) { chFoldSet(h, open); });
}
function chBulkAll(open) {
  var c = document.getElementById('chatHistory'); if (!c) return;
  c.querySelectorAll('.ch-foldhead').forEach(function (h) { chFoldSet(h, open); });
  Object.keys(CH.typeOpen).forEach(function (t) { CH.typeOpen[t] = open; });
  chRenderTypeChips();
}
// Filter chips: one per EVENT type present in the history. Tapping a chip HIDES
// that type entirely (dropped from the stream + its super-group), tap again to
// show. Chat (user/assistant) is never hidden; reasoning has its own thinking
// toggle. "off" = currently hidden.
var CH_EVENT_ORDER = ['command', 'edit', 'notice', 'error', 'tokens', 'file', 'confirmation', 'prompt', 'unmatched'];
function chRenderTypeChips() {
  var box = document.getElementById('chTypeChips'); if (!box) return;
  var present = {};
  CH.blocks.forEach(function (b) { if (chIsEvent(b.type) && b.type !== 'reasoning') present[b.type] = 1; });
  var chips = CH_EVENT_ORDER.filter(function (t) { return present[t]; });
  var row = document.getElementById('chFilterRow');
  if (row) row.hidden = !chips.length;
  box.innerHTML = chips.map(function (t) {
    var hidden = !!CH.hidden[t];
    return '<button class="chtype' + (hidden ? ' off' : '') + '" data-type="' + t
      + '" aria-pressed="' + (hidden ? 'true' : 'false')
      + '" title="' + (hidden ? 'hidden — tap to show' : 'shown — tap to hide') + '">'
      + esc(chEvLabel(t)) + '</button>';
  }).join('');
}

// ---- sticky offsets + auto-collapsing top stack ----
function chSyncSticky() {
  var bar = document.querySelector('header.bar'), top = document.getElementById('chTop');
  var barH = bar ? Math.round(bar.getBoundingClientRect().height) : 54;
  var topH = top ? Math.round(top.getBoundingClientRect().height) : 0;
  var root = document.documentElement.style;
  root.setProperty('--ch-bar-h', barH + 'px');
  root.setProperty('--ch-stick', (barH + topH) + 'px');
}
var chTopForcedOpen = false, chScrollRAF = 0;
function chTopScroll() {
  if (chScrollRAF) return;
  chScrollRAF = requestAnimationFrame(function () {
    chScrollRAF = 0;
    var top = document.getElementById('chTop'); if (!top) return;
    var y = window.scrollY || document.documentElement.scrollTop || 0;
    if (y <= 4) chTopForcedOpen = false;
    top.classList.toggle('collapsed', y > 4 && !chTopForcedOpen);
    chSyncSticky();
  });
}

function restartDashboard() {
  if (window.desktopRestart) return window.desktopRestart();
  openSheet('restart dashboard', 'Restarts this dashboard server. The screen locks while it goes down and comes back; it reloads automatically once a fresh instance has been answering steadily (usually a few seconds).',
    function () {
      closeSheet();
      var ov = document.getElementById('restartOverlay');
      var sub = document.getElementById('restartSub');
      var manual = document.getElementById('restartManual');
      if (manual) manual.hidden = true;
      ov.hidden = false;
      sub.textContent = 'reading current instance…';

      // Establish the current pid:boot, retrying a few times so one transient
      // failure doesn't leave us with no baseline to compare the new instance against.
      function readBaseline(tries, done) {
        fetch('/api/ping', { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .catch(function () { return null; })
          .then(function (j) {
            if (j) return done(j.pid + ':' + j.boot);
            if (tries > 1) return setTimeout(function () { readBaseline(tries - 1, done); }, 300);
            done(null);
          });
      }

      readBaseline(3, function (oldKey) {
        plannedRestart = true;
        sub.textContent = 'queuing restart…';
        fetch('/api/system/restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(function () {});

        var started = Date.now();
        var sawDown = false;   // we witnessed the server actually go offline
        var good = 0;          // consecutive healthy answers from a *new* instance

        function check() {
          var secs = Math.round((Date.now() - started) / 1000);
          if (secs > 30) {
            plannedRestart = false;
            sub.textContent = 'Restart has not been confirmed. Reload when Layaider is running.';
            return;
          }
          sub.textContent = (sawDown ? 'fresh instance answering… (' : 'waiting for it to go down… (') + secs + 's)';
          fetch('/api/ping', { cache: 'no-store' })
            .then(function (r) { if (!r.ok) throw 0; return r.json(); })
            .then(function (j) {
              var key = j.pid + ':' + j.boot;
              var isNew = (oldKey === null) || (key !== oldKey);
              // Only trust an answer once the port has actually gone down AND the
              // responder reports a different pid:boot than the one we started on.
              // Two in a row confirms it's serving steadily, not a half-warmed bind.
              if (isNew && (oldKey !== null || sawDown)) {
                if (++good >= 2) {
                  sub.textContent = 'back up — reloading';
                  setTimeout(function () { location.reload(); }, 400);
                  return;
                }
              } else {
                good = 0;
              }
              setTimeout(check, 700);
            })
            .catch(function () { sawDown = true; good = 0; setTimeout(check, 700); });
        }

        setTimeout(check, 500);   // start early so we don't miss the outage
        setTimeout(function () { if (manual && !ov.hidden) manual.hidden = false; }, 25000);
      });
    });
}

async function systemLoad() {
  var info = await fetch('/api/system').then(function (r) { return r.json(); }).catch(function () { return null; });
  renderSystem(info);
  var pr = await fetch('/api/system/procs').then(function (r) { return r.json(); }).catch(function () { return { procs: [] }; });
  renderProcs(pr.procs || []);
}

function systemPoll() {
  if (location.hash !== '#system') return;
  systemLoad().then(function () { if (location.hash === '#system') SYS.timer = setTimeout(systemPoll, 3000); });
}

function systemEnter() { clearTimeout(SYS.timer); systemPoll(); }

/* ===================== Dev page (consolidated, dev-gated, read-only) ======= */
// DEV state is declared up top (before the first route()) so devEnter/devLeave are
// safe during the initial cold load. JS errors are captured globally (see
// devErrorWire) but only surfaced while effective dev mode is on.

function devInDevMode() { return !!(window._devState && window._devState.mode === 'dev'); }

function devEnter() {
  DEV.open = true;
  window.LayaDiagnostics?.draw();
  // Surface the API call log into this page's render target.
  if (window.lkRenderApiLog) window.lkRenderApiLog();
  devRenderErrors();
  if (window._lastStatus) devOnPoll(window._lastStatus);
  if (!DEV._wired) devWire();
  // Auto-fetch environment info on first open (cheap, dev-gated).
  if (!DEV.infoLoaded) devFetchInfo();
}
function devLeave() { DEV.open = false; }

function devWire() {
  DEV._wired = true;
  var on = function (id, fn) { var e = document.getElementById(id); if (e) e.addEventListener('click', fn); };
  on('devInfoRefresh', function () { devFetchInfo(); });
  on('devProbeBtn', function () { devProbe(); });
  on('devErrClear', function () { DEV.errors = []; devRenderErrors(); });
  var pi = document.getElementById('devProbeInput');
  if (pi) pi.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); devProbe(); } });
}

// ---- Environment & paths + effective config -------------------------------
function devFetchInfo(body) {
  if (!devInDevMode()) return Promise.resolve(null);
  var target = document.getElementById('devInfoBody');
  if (target && !body) target.innerHTML = '<div class="gmuted">loading…</div>';
  return lkApi('system/dev-info', body || {}, { source: 'dev', returnError: true }).then(function (r) {
    if (!r || r.ok === false || !r.info) {
      if (target && !body) target.innerHTML = '<div class="gmuted">unavailable (dev mode required)</div>';
      return r;
    }
    DEV.infoLoaded = true;
    if (!body) devRenderInfo(r.info);   // a probe-only call leaves the env view intact
    return r;
  });
}

function devToolRows(tools) {
  var names = Object.keys(tools || {}).sort();
  if (!names.length) return '<div class="gmuted">no tools reported</div>';
  return '<table class="dev-tools"><thead><tr><th>tool</th><th>present</th><th>version</th><th>path</th></tr></thead><tbody>'
    + names.map(function (n) {
      var t = tools[n] || {};
      var badge = t.present ? '<span class="dev-badge ok">yes</span>' : '<span class="dev-badge warn">no</span>';
      return '<tr><td class="mono">' + esc(n) + '</td><td>' + badge + '</td>'
        + '<td class="mono">' + esc(t.version || '—') + '</td>'
        + '<td class="mono dev-pathcell">' + esc(t.path || '—') + '</td></tr>';
    }).join('') + '</tbody></table>';
}

function devPathRows(paths) {
  var names = Object.keys(paths || {});
  if (!names.length) return '<div class="gmuted">no paths reported</div>';
  var flag = function (label, v) {
    return '<span class="dev-badge ' + (v ? 'ok' : 'warn') + '">' + label + (v ? '' : '✗') + '</span>';
  };
  return '<table class="dev-paths"><thead><tr><th>name</th><th>path</th><th>facts</th></tr></thead><tbody>'
    + names.map(function (n) {
      var p = paths[n] || {};
      var facts = flag('exists', p.exists) + ' ' + flag('read', p.readable) + ' ' + flag('write', p.writable);
      return '<tr><td class="mono">' + esc(n) + '</td>'
        + '<td class="mono dev-pathcell">' + esc(p.path || '—') + '</td>'
        + '<td class="dev-facts">' + facts + '</td></tr>';
    }).join('') + '</tbody></table>';
}

function devRenderInfo(info) {
  var target = document.getElementById('devInfoBody');
  if (target) {
    var head = '<dl class="kv dev-kv"><dt>python</dt><dd class="mono">' + esc(info.python || '—') + '</dd>'
      + '<dt>platform</dt><dd class="mono">' + esc(info.platform || '—') + '</dd></dl>';
    target.innerHTML = head
      + '<div class="dev-subh">Tools</div>' + devToolRows(info.tools)
      + '<div class="dev-subh">Paths</div>' + devPathRows(info.paths);
  }
  var cfg = document.getElementById('devConfig');
  if (cfg) {
    try { cfg.textContent = JSON.stringify(info.config || {}, null, 2); }
    catch (e) { cfg.textContent = '(could not serialize config)'; }
  }
}

// ---- safe_path probe ------------------------------------------------------
function devProbe() {
  var inp = document.getElementById('devProbeInput');
  var out = document.getElementById('devProbeResult');
  if (!inp || !out) return;
  var val = inp.value;
  if (!val.trim()) { out.innerHTML = '<div class="gmuted">enter a path to probe</div>'; return; }
  out.innerHTML = '<div class="gmuted">probing…</div>';
  devFetchInfo({ probe: val }).then(function (r) {
    if (!r || r.ok === false || !r.info || !r.info.probe) {
      out.innerHTML = '<div class="gmuted">no verdict (dev mode required)</div>';
      return;
    }
    var p = r.info.probe;
    var verdict = p.allowed
      ? '<span class="dev-badge ok">ALLOWED</span>'
      : '<span class="dev-badge bad">DENIED</span>';
    out.innerHTML = '<div class="dev-probe-verdict">' + verdict + '</div>'
      + '<dl class="kv dev-kv">'
      + '<dt>input</dt><dd class="mono">' + esc(p.input || val) + '</dd>'
      + '<dt>root</dt><dd class="mono">' + esc(p.root || '—') + '</dd>'
      + '<dt>resolved</dt><dd class="mono">' + esc(p.resolved || '—') + '</dd>'
      + '<dt>reason</dt><dd>' + esc(p.reason || '—') + '</dd>'
      + '</dl>';
  });
}

// ---- poll inspector -------------------------------------------------------
function devOnPoll(d) {
  if (!DEV.open) return;
  var raw = document.getElementById('devPollRaw');
  if (raw) { try { raw.textContent = JSON.stringify(d, null, 2); } catch (e) { raw.textContent = '(could not serialize status)'; } }
  var meta = document.getElementById('devPollMeta');
  if (meta) {
    var ms = Math.max(1, (typeof SETTINGS !== 'undefined' && SETTINGS.refresh) || 2) * 1000;
    meta.textContent = 'interval ' + ms + 'ms · updated ' + new Date().toLocaleTimeString();
  }
}

// ---- JS error capture (cross-page; recorded only while dev mode is on) -----
function devRecordError(msg) {
  if (!devInDevMode()) return;            // user mode: capture nothing, leak nothing
  DEV.errors.push({ ts: Date.now(), msg: String(msg) });
  if (DEV.errors.length > DEV.errCap) DEV.errors.shift();
  try { notify({ level: 'error', source: 'js-error', msg: String(msg) }); } catch (_) {}
  devRenderErrors();
}
function devRenderErrors() {
  var el = document.getElementById('devErrList');
  if (!el) return;
  if (!DEV.errors.length) { el.innerHTML = '<div class="gmuted">no errors captured</div>'; return; }
  el.innerHTML = DEV.errors.slice().reverse().map(function (e) {
    var t = new Date(e.ts).toLocaleTimeString();
    return '<div class="dev-err"><span class="dev-err-t mono">' + esc(t) + '</span><span class="dev-err-m">' + esc(e.msg) + '</span></div>';
  }).join('');
}
(function devErrorWire() {
  window.addEventListener('error', function (e) {
    var where = e.filename ? ' (' + e.filename + ':' + (e.lineno || 0) + ')' : '';
    devRecordError((e.message || 'unknown error') + where);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    var msg = (r && r.message) || (typeof r === 'string' ? r : '') || 'unhandled rejection';
    devRecordError('Unhandled rejection: ' + msg);
  });
})();

/* ===================== aider config (Phase 1a: store + catalogs) ========== */
var AID = { store: null };
var BP = { index: -1, files: [], origName: '', opts: {}, keys: { arch: '', editor: '', weak: '' } };

function yamlVal(v) {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  var s = String(v);
  if (/[:#]/.test(s) || /^\s|\s$/.test(s)) return '"' + s.replace(/"/g, '\\"') + '"';
  return s;
}

function effectiveHTML(eff) {
  var prov = {};
  ['base', 'roles', 'blueprint', 'override'].forEach(function (layer) {
    var tag = layer === 'roles' ? 'role' : layer;
    Object.keys(eff.layers[layer] || {}).forEach(function (k) { prov[k] = tag; });
  });
  var lines = Object.keys(eff.options).sort().map(function (k) {
    var v = eff.options[k], tag = prov[k] || 'base';
    var chip = '<span class="efftag eff-' + tag + '">' + tag + '</span>';
    if (Array.isArray(v)) {
      var head = '<div class="yline"><span class="ytext">' + esc(k) + ':</span>' + chip + '</div>';
      return head + v.map(function (it) { return '<div class="yline"><span class="ytext">  - ' + esc(yamlVal(it)) + '</span></div>'; }).join('');
    }
    return '<div class="yline"><span class="ytext">' + esc(k) + ': ' + esc(yamlVal(v)) + '</span>' + chip + '</div>';
  }).join('');
  var extra = '';
  if (eff.flags) extra += '<div class="yline ycomment"><span class="ytext"># + cli flags: ' + esc(eff.flags) + '</span></div>';
  if (eff.files) extra += '<div class="yline ycomment"><span class="ytext"># + files: ' + esc(eff.files) + '</span></div>';
  if (eff.fallbacks && eff.fallbacks.length) extra += '<div class="yline ycomment"><span class="ytext"># + OpenRouter fallback (.aider.model.settings.yml): ' + esc(eff.fallbacks.join(', ')) + '</span></div>';
  return '<div class="effview"><div class="effh">.aider.conf.yml — effective for ' + esc(eff.name) + '</div>'
    + layerLegendHTML()
    + '<div class="yaml">' + (lines || '<div class="gmuted"># no options set</div>') + extra + '</div></div>';
}

function aiderToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'aider' }); }

function aiderPost(path, body) { return lkApi('aider/' + path, body, { source: 'aider' }); }

function aiderEnter() { aiderLoad(); }

async function aiderLoad() {
  var body = document.getElementById('aiderBody');
  try {
    var res = await fetch('/api/aider/store', { cache: 'no-store' });
    AID.store = await res.json();
  } catch (e) { body.innerHTML = '<div class="gmuted">could not load config store</div>'; return; }
  aiderRender();
}

function fieldInput(f, val, listRef) {
  val = val || '';
  if (f.type === 'score') return '<input class="hinput af" data-f="' + f.name + '" data-score="1" inputmode="numeric" maxlength="1" pattern="[0-9]" value="' + escAttr(val) + '" oninput="this.value=this.value.replace(/[^0-9]/g,\'\').slice(0,1)">';
  if (f.type === 'bool01') return '<select class="hinput af" data-f="' + f.name + '"><option value="0"' + (val === '1' ? '' : ' selected') + '>0 — no value</option><option value="1"' + (val === '1' ? ' selected' : '') + '>1 — takes value</option></select>';
  var dl = f.suggest ? ' list="dl-' + f.suggest + '"' : '';
  return '<input class="hinput af" data-f="' + f.name + '"' + dl + ' value="' + escAttr(val) + '" autocapitalize="off" autocorrect="off" spellcheck="false">';
}

function editPanelHTML(fields, row) {
  var inner = fields.map(function (f) {
    return '<label class="afield"><span>' + esc(f.name) + '</span>' + fieldInput(f, row ? row[fields.indexOf(f)] : '') + '</label>';
  }).join('');
  return '<div class="aedit" hidden>' + inner + '<div class="af-act"><button class="clink asave" data-write>save</button><button class="clink acancel">cancel</button></div></div>';
}

var ASEC = [
  { id: 'blueprints', title: 'Blueprints', sub: 'launch configurations' },
  { id: 'defaults', title: 'Defaults', sub: 'base → blueprint → override' },
  { id: 'blocks', title: 'Building blocks', sub: 'models · flags · files' },
  { id: 'keys', title: 'API keys', sub: 'keys.list' },
];
var ASEC_DEFAULT_OPEN = { blueprints: true };

function aiderOpenState() {
  var st = {};
  try { st = JSON.parse(localStorage.getItem('aiderSections') || '{}') || {}; } catch (e) { st = {}; }
  var out = {};
  ASEC.forEach(function (s) { out[s.id] = (s.id in st) ? !!st[s.id] : !!ASEC_DEFAULT_OPEN[s.id]; });
  return out;
}
function aiderSaveOpen(st) { try { localStorage.setItem('aiderSections', JSON.stringify(st)); } catch (e) {} }

function aiderRender() {
  var d = AID.store, body = document.getElementById('aiderBody');
  var dls = '';
  (d.order || []).forEach(function (n) {
    (d.lists[n].fields || []).forEach(function (f) {
      if (f.suggest && d.lists[f.suggest]) {
        var opts = (d.lists[f.suggest].rows || []).map(function (r) { return '<option value="' + escAttr(r[0]) + '">'; }).join('');
        dls += '<datalist id="dl-' + f.suggest + '">' + opts + '</datalist>';
      }
    });
  });
  var head = '<div class="aintro">Configuration store <span class="mono">' + esc(d.dir) + '</span>'
    + (d.exists ? '' : ' <span class="fbadge warn">will be created on first add</span>')
    + '<div class="gmuted">Read by aider at launch. Writes lock while aider runs.</div></div>';

  var open = aiderOpenState();
  var nav = '<div class="asecnav">' + ASEC.map(function (s) {
    return '<button class="aseclink" data-go="' + s.id + '">' + esc(s.title) + '</button>';
  }).join('') + '<button class="aseclink aexpand" data-all="1">expand all</button><button class="aseclink aexpand" data-all="0">collapse all</button></div>';

  var sections = ASEC.map(function (s) {
    var isOpen = open[s.id];
    return '<section class="asec" data-sec="' + s.id + '"' + (isOpen ? ' data-open="1"' : '') + '>'
      + '<button class="asec-head" aria-expanded="' + (isOpen ? 'true' : 'false') + '"><span class="asec-chev">' + (isOpen ? '▾' : '▸') + '</span>'
      + '<span class="asec-title">' + esc(s.title) + '</span><span class="asec-sub gmuted">' + esc(s.sub) + '</span></button>'
      + '<div class="asec-body">' + (isOpen ? sectionBodyHTML(s.id) : '') + '</div></section>';
  }).join('');

  body.innerHTML = dls + head + nav + sections;
  body.querySelectorAll('.asec').forEach(function (sec) {
    sec.querySelector('.asec-head').addEventListener('click', function (e) {
      // Tapping a PINNED header re-orients (scrolls the section back to the pin
      // line) instead of collapsing it — matches the global .card-h-toggle
      // behaviour so a pinned aider header isn't a destructive collapse trap. The
      // chevron always toggles.
      if (!e.target.closest('.asec-chev') && e.currentTarget.classList.contains('stuck')) {
        var pinTop = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--pin-top'), 10) || 112;
        window.scrollTo({ top: window.scrollY + sec.getBoundingClientRect().top - pinTop, behavior: 'smooth' });
        return;
      }
      toggleSection(sec.dataset.sec);
    });
    if (sec.dataset.open) wireSection(sec.dataset.sec, sec.querySelector('.asec-body'));
  });
  body.querySelectorAll('.aseclink[data-go]').forEach(function (b) { b.addEventListener('click', function () { gotoSection(b.dataset.go); }); });
  body.querySelectorAll('.aseclink[data-all]').forEach(function (b) { b.addEventListener('click', function () { setAllSections(b.dataset.all === '1'); }); });
}

var SECTION_DESC = {
  blueprints: 'A blueprint is one launch configuration — which model plays each role, plus flag-sets, files and aider options. The top blueprint is the default. Build or edit one, then Preview to see exactly what would run.',
  defaults: 'Options here layer around every blueprint. Base is the floor a blueprint can override; Override always wins over the blueprint. Effective order: base → blueprint → override.',
  blocks: 'The reference data blueprints are built from. You rarely edit these directly.',
  keys: 'API keys live in keys.list. Each is a reference, a supplier var (e.g. GEMINI_API_KEY), the key, and a note. A blueprint attaches keys by reference; the encrypted keys are passed to the Aider process at launch. Values stay hidden here.',
};

function sectionBodyHTML(id) {
  var desc = SECTION_DESC[id] ? '<div class="asec-desc gmuted">' + esc(SECTION_DESC[id]) + '</div>' : '';
  if (id === 'blueprints') return desc + blueprintsCardHTML();
  if (id === 'defaults') return desc + layerLegendHTML() + defaultsCardHTML();
  if (id === 'blocks') return desc + blocksBodyHTML();
  if (id === 'keys') return desc + keysCardHTML();
  return '';
}

function layerLegendHTML() {
  return '<div class="efflegend"><span class="efftag eff-base">base</span><span class="efftag eff-role">role</span>'
    + '<span class="efftag eff-blueprint">blueprint</span><span class="efftag eff-override">override</span>'
    + '<span class="gmuted">later layers win</span></div>';
}

function wireSection(id, scope) {
  if (id === 'blueprints') wireBlueprints(scope);
  else if (id === 'defaults') wireDefaults(scope);
  else if (id === 'blocks') wireBlocks(scope);
  else if (id === 'keys') wireKeys(scope);
}

function toggleSection(id) {
  var st = aiderOpenState();
  var sec = document.querySelector('.asec[data-sec="' + id + '"]');
  var bodyEl = sec.querySelector('.asec-body');
  var nowOpen = !st[id];
  st[id] = nowOpen; aiderSaveOpen(st);
  sec.querySelector('.asec-chev').textContent = nowOpen ? '▾' : '▸';
  sec.querySelector('.asec-head').setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
  if (nowOpen) { sec.dataset.open = '1'; bodyEl.innerHTML = sectionBodyHTML(id); wireSection(id, bodyEl); }
  else { delete sec.dataset.open; bodyEl.innerHTML = ''; }
}

function gotoSection(id) {
  var st = aiderOpenState();
  if (!st[id]) toggleSection(id);
  var sec = document.querySelector('.asec[data-sec="' + id + '"]');
  if (sec) sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function setAllSections(open) {
  var st = {};
  ASEC.forEach(function (s) { st[s.id] = open; });
  aiderSaveOpen(st);
  aiderRender();
}

function blocksBodyHTML() {
  return blocksSubgroup('Models', ['models', 'modelstrings'], 'A model gives an id to a model string; blueprints pick models by id.')
    + blocksSubgroup('Flags', ['flags', 'aiderflags'], 'Flag-sets are built from the aider-flag catalog, then attached to a blueprint.')
    + blocksSubgroup('Files', ['files', 'filemodes'], 'A file pairs with a mode (--read / --file) inside a blueprint.')
    + blocksSubgroup('Environment', ['envvars'], 'Reference catalog of provider env-var names.');
}
function blocksSubgroup(title, names, desc) {
  return '<div class="ablock"><div class="ablock-h">' + esc(title) + '</div><div class="ablock-d gmuted">' + esc(desc) + '</div>'
    + names.map(function (n) { return listCardHTML(n, AID.store.lists[n]); }).join('') + '</div>';
}

function keysCardHTML() {
  var ks = AID.store.keys || { rows: [], path: '' };
  var rows = (ks.rows || []).map(function (k) {
    return '<div class="arow" data-nick="' + escAttr(k.nick) + '">'
      + '<div class="acells"><span class="mono">' + esc(k.nick) + '</span> '
      + '<span class="keychip">' + esc(k.var) + '</span> '
      + (k.present ? '<span class="gmuted">' + esc(k.masked) + '</span>' : '<span class="fbadge warn">not set</span>')
      + (k.desc ? ' <span class="gmuted">' + esc(k.desc) + '</span>' : '') + '</div>'
      + '<div class="aactions"><button class="clink keyedit-btn" data-write>edit</button><button class="clink danger keydel-btn" data-write>del</button></div>'
      + '<div class="aedit" hidden>'
      + '<label class="afield"><span>supplier var</span><input class="hinput akeyvar" value="' + escAttr(k.var) + '" autocapitalize="characters" autocorrect="off" spellcheck="false"></label>'
      + '<label class="afield"><span>key (blank = keep)</span><input class="hinput akeytok" type="password" autocomplete="off" placeholder="\u2022\u2022\u2022 unchanged"></label>'
      + '<label class="afield"><span>note</span><input class="hinput akeydesc" value="' + escAttr(k.desc || '') + '"></label>'
      + '<div class="af-act"><button class="clink keysave" data-write>save</button><button class="clink acancel">cancel</button></div></div>'
      + '</div>';
  }).join('');
  return '<div class="alist" data-list="keys"><div class="card-h">API keys <span class="gmuted mono">' + esc(ks.path) + '</span>'
    + '<button class="clink aaddkey" data-write>+ key</button></div>'
    + '<div class="aaddkeyrow" hidden>'
    + '<label class="afield"><span>reference</span><input class="hinput akeynick" placeholder="gem1_key1" autocorrect="off" spellcheck="false"></label>'
    + '<label class="afield"><span>supplier var</span><input class="hinput akeyvar" placeholder="GEMINI_API_KEY" autocapitalize="characters" autocorrect="off" spellcheck="false"></label>'
    + '<label class="afield"><span>key</span><input class="hinput akeytok" type="password" autocomplete="off"></label>'
    + '<label class="afield"><span>note</span><input class="hinput akeydesc" placeholder="optional"></label>'
    + '<div class="af-act"><button class="clink keyaddsave" data-write>save</button><button class="clink acancel">cancel</button></div></div>'
    + '<div class="arows">' + (rows || '<div class="gmuted">no keys yet</div>') + '</div></div>';
}

function optionWidgetHTML(o, val) {
  var has = val !== undefined;
  if (o.type === 'bool') {
    var b = has ? (val ? 'true' : 'false') : '';
    return '<select class="opt" data-opt="' + o.key + '" data-type="bool">'
      + '<option value=""' + (b === '' ? ' selected' : '') + '>— unset —</option>'
      + '<option value="true"' + (b === 'true' ? ' selected' : '') + '>true</option>'
      + '<option value="false"' + (b === 'false' ? ' selected' : '') + '>false</option></select>';
  }
  if (o.type === 'enum') {
    return '<select class="opt" data-opt="' + o.key + '" data-type="enum"><option value=""' + (has ? '' : ' selected') + '>— unset —</option>'
      + (o.enum || []).map(function (e) { return '<option value="' + escAttr(e) + '"' + (val === e ? ' selected' : '') + '>' + esc(e) + '</option>'; }).join('') + '</select>';
  }
  if (o.type === 'int') {
    return '<input class="opt hinput" data-opt="' + o.key + '" data-type="int" inputmode="numeric" value="' + (has ? escAttr(String(val)) : '') + '" placeholder="unset">';
  }
  if (o.type === 'list') {
    var text = has && Array.isArray(val) ? val.join('\n') : '';
    return '<textarea class="opt hinput" data-opt="' + o.key + '" data-type="list" rows="2" placeholder="one per line; empty = unset" autocapitalize="off" autocorrect="off" spellcheck="false">' + esc(text) + '</textarea>';
  }
  return '<input class="opt hinput" data-opt="' + o.key + '" data-type="text" value="' + (has ? escAttr(String(val)) : '') + '" placeholder="unset" autocapitalize="off" autocorrect="off" spellcheck="false">';
}

function optionsEditorHTML(values) {
  values = values || {};
  var reg = AID.store.options_registry || [];
  var groups = [];
  reg.forEach(function (o) { if (groups.indexOf(o.group) < 0) groups.push(o.group); });
  var bar = '<div class="opttoolbar"><input class="hinput optsearch" placeholder="filter options…" autocapitalize="off" autocorrect="off" spellcheck="false">'
    + '<label class="optonlyset"><input type="checkbox" class="optset"> only set</label></div>';
  return '<div class="optseditor">' + bar + groups.map(function (g) {
    var inGroup = reg.filter(function (o) { return o.group === g; });
    var setCount = inGroup.filter(function (o) { return values[o.key] !== undefined; }).length;
    var rows = inGroup.map(function (o) {
      var warnOpen = (o.safe && values[o.key] === true);
      var warn = o.safe ? '<div class="optwarn"' + (warnOpen ? '' : ' hidden') + '>⚠ ' + esc(o.safe) + '</div>' : '';
      var meta = '<div class="optmeta"><span class="mono">' + esc(o.cli || ('--' + o.key)) + '</span>'
        + (o.default ? ' <span class="optdef">default: ' + esc(o.default) + '</span>' : '')
        + (o.safe ? ' <span class="optsafe">safety</span>' : '')
        + ((AID.store.docs_url) ? ' <a class="optdocs" href="' + escAttr(AID.store.docs_url) + '" target="_blank" rel="noopener">docs ↗</a>' : '')
        + '</div>';
      return '<div class="optrow" data-search="' + escAttr((o.key + ' ' + o.help).toLowerCase()) + '"><div class="optlabel"><span class="mono">' + esc(o.key) + '</span>'
        + '<div class="opthelp">' + esc(o.help) + '</div>' + meta + '</div>'
        + optionWidgetHTML(o, values[o.key]) + warn + '</div>';
    }).join('');
    return '<details class="optgroup"><summary>' + esc(g) + (setCount ? ' <span class="optcount">' + setCount + ' set</span>' : '') + '</summary>' + rows + '</details>';
  }).join('') + '</div>';
}

function collectOptions(container) {
  var out = {};
  container.querySelectorAll('.opt').forEach(function (el) {
    var key = el.dataset.opt, t = el.dataset.type, v = el.value;
    if (t === 'bool') { if (v === 'true') out[key] = true; else if (v === 'false') out[key] = false; }
    else if (t === 'enum') { if (v) out[key] = v; }
    else if (t === 'int') { v = v.trim(); if (v !== '') { var n = parseInt(v, 10); if (!isNaN(n)) out[key] = n; } }
    else if (t === 'list') { var arr = v.split('\n').map(function (s) { return s.trim(); }).filter(Boolean); if (arr.length) out[key] = arr; }
    else { v = v.trim(); if (v !== '') out[key] = v; }
  });
  return out;
}

function optIsSet(row) {
  var el = row.querySelector('.opt');
  if (!el) return false;
  var t = el.dataset.type, v = el.value;
  if (t === 'bool') return v === 'true' || v === 'false';
  if (t === 'list') return v.trim() !== '';
  return v.trim() !== '';
}

function wireOptions(container) {
  container.querySelectorAll('select.opt[data-type="bool"]').forEach(function (sel) {
    var warn = sel.parentElement.querySelector('.optwarn');
    if (warn) sel.addEventListener('change', function () { warn.hidden = sel.value !== 'true'; });
  });
  var editor = container.querySelector('.optseditor') || (container.classList && container.classList.contains('optseditor') ? container : null);
  if (!editor) editor = container;
  var search = editor.querySelector('.optsearch');
  var onlySet = editor.querySelector('.optset');
  if (!search && !onlySet) return;
  function apply() {
    var q = (search && search.value.trim().toLowerCase()) || '';
    var setOnly = onlySet && onlySet.checked;
    var filtering = q || setOnly;
    editor.querySelectorAll('.optgroup').forEach(function (g) {
      var anyVisible = false;
      g.querySelectorAll('.optrow').forEach(function (row) {
        var matchQ = !q || (row.dataset.search || '').indexOf(q) >= 0;
        var matchSet = !setOnly || optIsSet(row);
        var show = matchQ && matchSet;
        row.hidden = !show;
        if (show) anyVisible = true;
      });
      g.hidden = filtering && !anyVisible;
      if (filtering) g.open = anyVisible;
    });
  }
  if (search) search.addEventListener('input', apply);
  if (onlySet) onlySet.addEventListener('change', apply);
}

function defaultsCardHTML() {
  var d = AID.store.defaults || { base: {}, override: {} };
  return '<div class="alist" data-defaults="1"><div class="card-h">Defaults <span class="gmuted">base → blueprint → override</span></div>'
    + '<details class="defsec"><summary>Base <span class="gmuted">a blueprint overrides these</span></summary>'
    + '<div class="defwrap" data-scope="base">' + optionsEditorHTML(d.base) + '</div>'
    + '<div class="af-act"><button class="clink defsave" data-scope="base" data-write>save base</button></div></details>'
    + '<details class="defsec"><summary>Override <span class="gmuted">these win over the blueprint</span></summary>'
    + '<div class="defwrap" data-scope="override">' + optionsEditorHTML(d.override) + '</div>'
    + '<div class="af-act"><button class="clink defsave" data-scope="override" data-write>save override</button></div></details>'
    + '</div>';
}

function bpModelStr(id) {
  if (!id) return '';
  var r = (AID.store.lists.models.rows || []).find(function (x) { return x[0] === id; });
  return r ? r[1] : id;
}

// Mirrors storage.py provider_env_var: first path segment + _API_KEY.
function bpProviderVar(modelId) {
  var ms = bpModelStr(modelId);
  if (!ms) return '';
  var i = ms.indexOf('/');
  var prov = i >= 0 ? ms.slice(0, i) : 'openai';
  return prov.toUpperCase() + '_API_KEY';
}

// Render a key control per role, driven by that role's (effective) model provider:
// 0 keys -> warning, 1 key -> auto, 2+ -> a dropdown limited to that provider.
function renderBpKeys(panel) {
  var body = panel.querySelector('.bpkeys-body');
  if (!body) return;
  var sel = {
    arch: panel.querySelector('.bpf-arch').value,
    editor: panel.querySelector('.bpf-editor').value,
    weak: panel.querySelector('.bpf-weak').value,
  };
  var keyRows = (AID.store.keys && AID.store.keys.rows) || [];
  body.innerHTML = ['arch', 'editor', 'weak'].map(function (role) {
    var own = sel[role];
    var inherit = role !== 'arch' && !own;
    var eff = role === 'arch' ? own : (own || sel.arch);
    var label = role + (inherit ? ' <span class="adot">↳</span>' : '');
    if (!eff) {
      BP.keys[role] = '';
      return '<div class="bpkrow"><span class="bpklabel">' + label + '</span><div class="bpkbody gmuted">choose architect first</div></div>';
    }
    var vvar = bpProviderVar(eff);
    var matches = keyRows.filter(function (k) { return k.var === vvar; });
    var chip = '<span class="keychip">' + esc(vvar) + '</span>';
    var ctrl;
    if (matches.length === 0) {
      BP.keys[role] = '';
      ctrl = '<span class="fbadge warn">no key</span>';
    } else if (matches.length === 1) {
      BP.keys[role] = matches[0].nick;
      ctrl = '<span class="gmuted">' + esc(matches[0].nick) + (matches[0].present ? '' : ' <span class="fbadge warn">not set</span>') + '</span>';
    } else {
      var cur = BP.keys[role];
      if (!matches.some(function (k) { return k.nick === cur; })) cur = matches[0].nick;
      BP.keys[role] = cur;
      ctrl = '<select class="hinput bpf-key" data-role="' + role + '">' + matches.map(function (k) {
        return '<option value="' + escAttr(k.nick) + '"' + (k.nick === cur ? ' selected' : '') + '>' + esc(k.nick) + (k.present ? '' : ' (not set)') + '</option>';
      }).join('') + '</select>';
    }
    return '<div class="bpkrow"><span class="bpklabel">' + label + '</span><div class="bpkbody">' + chip + ctrl + '</div></div>';
  }).join('');
  body.querySelectorAll('.bpf-key').forEach(function (s) {
    s.addEventListener('change', function () { BP.keys[s.dataset.role] = s.value; });
  });
}

function launcherBarHTML() {
  var bps = (AID.store && AID.store.blueprints) || [];
  var ready = [];
  bps.forEach(function (b, i) {
    var ok = !!(b.readiness && b.readiness.length && b.readiness.every(function (r) { return r.present; }));
    if (ok) ready.push({ i: i, name: b.name });
  });
  var running = document.body.classList.contains('aider-active');
  var defReady = ready.some(function (x) { return x.i === 0; });
  var preName = defReady ? bps[0].name : (ready.length ? ready[0].name : '');
  var opts = '<option value="">— no blueprint —</option>' + ready.map(function (x) {
    return '<option value="' + escAttr(x.name) + '"' + (x.name === preName ? ' selected' : '') + '>'
      + esc(x.name) + (x.i === 0 ? ' (default)' : '') + '</option>';
  }).join('');
  var note = ready.length ? '' : '<div class="gmuted launch-note">No ready blueprint — finish one (models + keys) on the aider tab.</div>';
  return '<div class="launchbar" data-launch="bar">'
    + '<select id="launchSelect" class="hinput" data-write' + (running ? ' disabled' : '') + '>' + opts + '</select>'
    + '<button id="launchBtn" class="clink launchbtn" data-write' + (running || !preName ? ' disabled' : '') + '>launch</button>'
    + '</div>' + note;
}

// Drives the Live tab from each poll: launcher enable/disable + the session banner.
function syncLive(aider) {
  aider = aider || { active: false, pids: [] };
  var sel = document.getElementById('launchSelect');
  var btn = document.getElementById('launchBtn');
  if (sel && btn) {
    sel.disabled = !!(aider.active || LIVE.launching);
    btn.disabled = sel.disabled || !sel.value;
  }
  var sp = document.getElementById('liveSession');
  if (sp) {
    if (aider.active) {
      var bits = [];
      if (aider.blueprint) bits.push(esc(aider.blueprint));
      bits.push('session ' + esc(aider.session || 'la-aider'));
      if (aider.started) bits.push('up ' + esc(dur((Date.now() / 1000) - aider.started)));
      if (aider.pids && aider.pids.length) bits.push('pid ' + esc(aider.pids.join(', ')));
      sp.className = 'live-session running';
      sp.innerHTML = '<span class="live-dot"></span><span>running — ' + bits.join(' <span class="adot">·</span> ') + '</span>';
    } else {
      sp.className = 'live-session idle';
      sp.innerHTML = '<span class="live-dot"></span><span class="gmuted">no session running</span>';
    }
  }
  // Live output stream: follow while running, release when idle/away.
  if (document.getElementById('liveLog')) {
    if (aider.active) liveStreamStart(); else liveStreamStop();
  }
  var inWrap = document.getElementById('liveInputWrap');
  if (inWrap) inWrap.hidden = !aider.active;
  // Session controls only mean anything during a live turn — disable when idle so
  // Exit/Interrupt/Force-stop/Kill can't be tapped with no session (.clink:disabled).
  ['liveExit', 'liveInterrupt', 'liveTerm', 'liveKill'].forEach(function (id) {
    var b = document.getElementById(id); if (b) b.disabled = !aider.active;
  });
  // swap the shared panel: launcher when idle, session info when live (collapse stays manual)
  var launchPane = document.getElementById('liveLaunchPane'), sessPane = document.getElementById('liveSessionPane');
  if (launchPane) launchPane.hidden = !!aider.active;
  if (sessPane) sessPane.hidden = !aider.active;
  // Header status chip: idle when no session; the stream (liveRenderedUpdate) refines it to
  // ready/working/awaiting while live. Seed 'ready' on activation until the first chunk lands.
  if (!aider.active) liveSetStatus('idle');
  else if (!LIVE.status || LIVE.status === 'idle') liveSetStatus('ready');
  if (!aider.active) liveSheetClose();
}

function liveEnter() {
  var body = document.getElementById('liveBody');
  if (!body) return; // index.html has no #live section yet
  if (AID.store) { liveRender(); return; }
  body.innerHTML = '<div class="gmuted" style="padding:1rem">loading…</div>';
  fetch('/api/aider/store', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (j) { AID.store = j; liveRender(); })
    .catch(function () { body.innerHTML = '<div class="gmuted" style="padding:1rem">could not load blueprints.</div>'; });
}

function liveRender() {
  var body = document.getElementById('liveBody');
  if (!body) return;
  body.innerHTML =
    '<div class="alist live-card"><div class="card-h"><span class="card-h-title">Session</span>'
    + '<span id="liveStatus" class="sess-status" title="aider status" hidden></span>'
    + '<button class="info-i" data-info="sessInfo" aria-label="info">\u24d8</button>'
    + '<button class="card-fold" data-cardfold="liveCardBody" aria-label="collapse">\u25be</button></div>'
    + '<div class="card-info" id="sessInfo" hidden>When idle this panel launches a blueprint — it writes the effective <span class="mono">.aider.conf.yml</span> (forced <span class="mono">--no-pretty</span>) and starts a session using the host’s Aider runner. While live it shows the running session and model. <span class="mono">view</span> toggles rendered \u21c4 raw; the <span class="mono">\u22ef</span> menu holds commands, files and session controls; <span class="mono">\u2328</span> is a symbol keyboard.</div>'
    + '<div class="card-foldbody" id="liveCardBody">'
    + '<div id="liveLaunchPane">' + launcherBarHTML() + '</div>'
    + '<div id="liveSessionPane" hidden>'
    + '<div id="liveSession" class="live-session idle"><span class="live-dot"></span><span class="gmuted">no session running</span></div>'
    + '</div></div>'
    + '<div id="liveState" class="live-state" hidden></div>'
    + '<div class="live-toolbar"><span id="liveModelTag" class="live-modeltag" title="model"></span>'
    + '<button id="liveFontDn" class="lc-btn" title="smaller text">A\u2212</button>'
    + '<button id="liveFontUp" class="lc-btn" title="larger text">A+</button>'
    + '<button id="liveKbdToggle" class="lc-btn" title="symbol keyboard">\u2328</button>'
    + '<button id="liveViewToggle" class="lc-btn" title="rendered / raw">view: raw</button>'
    + '<button id="liveZen" class="lc-btn" title="full-screen reading">\u26f6</button>'
    + '<button id="liveFilesBtn" class="lc-btn ls-filesbtn" data-opensheet="files" title="files in chat">files 0</button></div>'
    + '<div id="liveRendered" class="live-rendered"><div id="liveCommitted"></div><div id="liveTail"></div></div>'
    + '<div id="liveLog" class="live-log" hidden></div>'
    + '<div id="liveKbd" class="live-kbd" hidden></div>'
    + '<div id="liveAction" class="live-action" hidden></div>'
    + '<div id="liveInputWrap" class="live-inputwrap" hidden>'
    + '<span id="liveInputDot" class="live-input-dot st-idle" aria-hidden="true"></span>'
    + '<button id="liveSheetBtn" class="lc-btn live-menu" title="commands & controls" aria-label="menu">\u22ef</button>'
    + '<textarea id="liveInput" class="hinput live-input" rows="1" placeholder="message aider… (Enter to send · Shift+Enter newline)" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea>'
    + '<button id="liveSend" class="clink launchbtn">send</button>'
    + '</div>'
    + '</div>'
    + '<div id="liveSheet" class="live-sheet" hidden>'
    + '<div class="sheet-scrim" data-sheetclose></div>'
    + '<div class="sheet-panel">'
    + '<div class="sheet-tabs">'
    + '<button class="sheet-tab on" data-tab="cmd">commands</button>'
    + '<button class="sheet-tab" data-tab="files">files</button>'
    + '<button class="sheet-tab" data-tab="session">session</button>'
    + '<button class="sheet-close" data-sheetclose aria-label="close">\u00d7</button>'
    + '</div>'
    + '<div class="sheet-body">'
    + '<div class="sheet-pane" data-pane="cmd">'
    + '<div id="cmdTip" class="cmd-tip" hidden></div>'
    + '<input id="cmdFilter" class="hinput cmd-filter" placeholder="filter commands…" aria-label="filter commands" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search">'
    + '<div id="cmdPalette" class="cmd-palette"></div>'
    + '<div id="cmdDetail" class="cmd-detail" hidden></div>'
    + '</div>'
    + '<div class="sheet-pane" data-pane="files" hidden>'
    + '<div class="live-files-h">in chat</div>'
    + '<div id="liveFiles" class="live-files"></div>'
    + '<div class="live-files-h live-add-h">add a file</div>'
    + '<div id="liveFileAdd" class="live-fileadd">'
    + '<input id="liveAddInput" class="hinput" placeholder="path to add…" autocapitalize="off" autocorrect="off" spellcheck="false">'
    + '<button id="liveAddBtn" class="clink lc-btn">/add</button>'
    + '<button id="liveAddRoBtn" class="clink lc-btn">/read-only</button>'
    + '</div>'
    + '<button id="livePickToggle" class="clink lc-btn live-pick-toggle">browse files…</button>'
    + '<div id="livePick" class="live-pick" hidden><div id="livePickCrumb" class="live-pick-crumb"></div><div id="livePickList" class="live-pick-list"></div></div>'
    + '</div>'
    + '<div class="sheet-pane" data-pane="session" hidden>'
    + '<div id="liveSessInfo" class="live-sessinfo sheet-sessinfo"></div>'
    + '<div id="liveControls" class="live-controls">'
    + '<div class="lc-ctrl"><button id="liveExit" class="clink lc-btn lc-primary" aria-describedby="liveExitSub">Exit aider</button><div id="liveExitSub" class="lc-sub">quit cleanly · sends /exit</div></div>'
    + '<div class="lc-ctrl"><button id="liveInterrupt" class="clink lc-btn" aria-describedby="liveInterruptSub">Interrupt</button><div id="liveInterruptSub" class="lc-sub">stop the current action · Ctrl-C</div></div>'
    + '<div class="lc-zone-danger" role="group" aria-label="force stop">'
    + '<div class="lc-danger-h">force stop <span>if it won’t respond</span></div>'
    + '<div class="lc-ctrl"><button id="liveTerm" class="clink lc-btn lc-warn" aria-describedby="liveTermSub">Force-stop aider</button><div id="liveTermSub" class="lc-sub">SIGTERM, then SIGKILL after 1s</div></div>'
    + '<div class="lc-ctrl"><button id="liveKill" class="clink lc-btn lc-bad" aria-describedby="liveKillSub">Kill session</button><div id="liveKillSub" class="lc-sub">ends the running Aider session</div></div>'
    + '</div>'
    + '</div>'
    + '</div></div></div>';
  wireLive(body);
  wireCmd(body);
  // restore both views from persisted state (survives tab switches)
  var lg0 = document.getElementById('liveLog');
  if (lg0) lg0.textContent = LIVE.buffer;
  var cm = document.getElementById('liveCommitted');
  if (cm) cm.innerHTML = LIVE.committedHtml;
  var rd = document.getElementById('liveRendered');
  if (rd) { rd.addEventListener('click', liveFoldClick); rd.addEventListener('click', liveStateClick); } // folds + inline confirm/drop buttons
  var ls = document.getElementById('liveState');
  if (ls) ls.addEventListener('click', liveStateClick); // confirmation responses + open-files
  var lf = document.getElementById('liveFiles');
  if (lf) lf.addEventListener('click', liveStateClick);  // drop-file buttons
  ['liveLog', 'liveRendered'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.onscroll = function () { LIVE.stick = (el.scrollTop + el.clientHeight >= el.scrollHeight - 8); };
  });
  if (window.visualViewport && !LIVE._vvBound) {
    LIVE._vvBound = true;
    window.visualViewport.addEventListener('resize', liveZenViewport);
    window.visualViewport.addEventListener('scroll', liveZenViewport);
  }
  liveRenderedUpdate();      // commit any completed turns + build the in-flight tail
  liveApplyView();
  applyLiveFont();
  LIVE.stick = true; liveScrollBottom();
  syncLive((window._lastAider) || { active: document.body.classList.contains('aider-active'), pids: [] });
}

// Delegated fold toggle for the rendered view (committed DOM is append-only, so a single
// listener beats re-attaching per element).
function liveFoldClick(e) {
  var head = e.target.closest && e.target.closest('[data-collapse]');
  if (!head || !document.getElementById('liveRendered').contains(head)) return;
  head.classList.toggle('collapsed');
  head.setAttribute('aria-expanded', head.classList.contains('collapsed') ? 'false' : 'true');
  var body = head.nextElementSibling;
  if (body) body.classList.toggle('hidden');
  // Tail heads carry a stable data-foldkey (assigned in liveTailFoldRestore). Record the
  // user's choice — open OR collapsed — so it survives the innerHTML rewrite each chunk (RC5).
  // Committed heads have no key and don't need it (their DOM is never recomputed).
  var tl = document.getElementById('liveTail');
  var key = head.getAttribute('data-foldkey');
  if (key && tl && tl.contains(head)) LIVE.tailOpen[key] = !head.classList.contains('collapsed');
}

// A fold's stable identity within the in-flight tail: its type token (the ch-* classes that
// name the block, minus layout-only ones) plus its occurrence index among same-type folds in
// document order. Position-based, NOT text-based — the tail's text grows char-by-char each
// chunk, but folds only ever append at the streaming frontier, so an existing fold keeps its
// (type, occurrence) across chunks. Nested heads count too; order is deterministic.
function liveFoldType(box) {
  return Array.prototype.filter.call(box.classList, function (c) {
    return c !== 'ch-fold' && c !== 'ch-side-user';
  }).join('.');
}
// Re-key the freshly re-rendered tail and re-apply any fold state the user set this turn.
function liveTailFoldRestore(tl) {
  var counts = {};
  tl.querySelectorAll('.ch-foldhead').forEach(function (head) {
    var box = head.parentElement;
    if (!box) return;
    var type = liveFoldType(box);
    var key = type + '#' + (counts[type] = (counts[type] || 0) + 1) + '';   // 1-based occurrence
    head.setAttribute('data-foldkey', key);
    if (!Object.prototype.hasOwnProperty.call(LIVE.tailOpen, key)) return;   // no user override
    var open = LIVE.tailOpen[key];
    head.classList.toggle('collapsed', !open);
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    var body = head.nextElementSibling;
    if (body) body.classList.toggle('hidden', !open);
  });
}

var CMD_GROUPS = ['files', 'mode', 'models', 'git', 'shell', 'context', 'meta'];
var CMD_GROUP_LABEL = { files: 'files', mode: 'chat mode', models: 'models', git: 'git', shell: 'shell', context: 'context', meta: 'meta' };

function cmdItemHtml(c) {
  var pinned = CMD.pins.indexOf(c.name) >= 0;
  return '<div class="cmd-item">'
    + '<button class="cmd-pick" data-pick="' + escAttr(c.name) + '">' + esc(c.name)
    + (c.args ? ' <span class="cmd-args mono">' + esc(c.args) + '</span>' : '') + '</button>'
    + '<button class="cmd-help" data-help="' + escAttr(c.name) + '" title="what it does" aria-label="help">?</button>'
    + '<button class="cmd-star' + (pinned ? ' on' : '') + '" data-star="' + escAttr(c.name) + '" title="pin" aria-label="pin">★</button>'
    + '</div>';
}
function cmdGroupHtml(label, cmds) {
  if (!cmds.length) return '';
  return '<div class="cmd-group"><div class="cmd-grouphead">' + esc(label) + '</div>'
    + cmds.map(cmdItemHtml).join('') + '</div>';
}
// Grouped, filterable command list: a pinned section first, then one section per
// category. Filter is a substring on name + help.
function renderCmdPalette(q) {
  var el = document.getElementById('cmdPalette');
  if (!el) return;
  q = (q || '').trim().toLowerCase();
  function match(c) { return !q || (c.name + ' ' + c.help).toLowerCase().indexOf(q) !== -1; }
  var html = cmdGroupHtml('pinned', CMD.pins.map(aiderCommand).filter(Boolean).filter(match));
  CMD_GROUPS.forEach(function (g) {
    html += cmdGroupHtml(CMD_GROUP_LABEL[g] || g, AIDER_COMMANDS.filter(function (c) {
      return c.group === g && CMD.pins.indexOf(c.name) < 0 && match(c);
    }));
  });
  el.innerHTML = html || '<div class="cmd-none gmuted">no commands match “' + esc(q) + '”</div>';
}

// Shared detail line (bottom of the pane): args + help for the inspected command,
// plus /chat-mode value shortcuts — replaces the per-row inline expansion.
function cmdShowDetail(name) {
  var el = document.getElementById('cmdDetail');
  if (!el) return;
  var c = aiderCommand(name);
  if (!c) { el.hidden = true; el.innerHTML = ''; return; }
  var chips = c.name === '/chat-mode'
    ? '<div class="cmd-vals">' + ['code', 'ask', 'architect', 'context'].map(function (v) {
        return '<button class="cmd-val" data-val="/chat-mode ' + v + '">' + v + '</button>';
      }).join('') + '</div>' : '';
  el.innerHTML = '<div class="cmd-dt-top"><span class="cmd-dt-name mono">' + esc(c.name) + '</span>'
    + '<span class="cmd-args mono">' + esc(c.args || '(no args)') + '</span></div>'
    + '<div class="cmd-dt-help">' + esc(c.help) + '</div>' + chips;
  el.hidden = false;
}

// Contextual nudge based on reduced state — tappable to stage the suggested command.
function liveCmdTip(st) {
  var el = document.getElementById('cmdTip');
  if (!el) return;
  var cmd = '', label = '';
  if (st && !st.pending) {
    if (!st.files.length) { cmd = '/add '; label = 'no files in chat — add one to start'; }
    else if (st.mode === 'architect') { cmd = '/code'; label = 'architect mode — /code to make edits directly'; }
  }
  if (label) { el.innerHTML = '<button class="cmd-tipbtn" data-tipcmd="' + escAttr(cmd) + '">tip</button> ' + esc(label); el.hidden = false; }
  else { el.hidden = true; el.innerHTML = ''; }
}

function wireCmd(scope) {
  var pal = scope.querySelector('#cmdPalette');
  var tip = scope.querySelector('#cmdTip');
  var filt = scope.querySelector('#cmdFilter');
  var detail = scope.querySelector('#cmdDetail');
  var detailName = null;   // the command currently shown in the detail line
  function detailMatches() {
    var c = detailName && aiderCommand(detailName), q = (filt ? filt.value : '').trim().toLowerCase();
    return c && (!q || (c.name + ' ' + c.help).toLowerCase().indexOf(q) !== -1);
  }
  function refresh() {
    renderCmdPalette(filt ? filt.value : '');
    // don't keep describing a command the filter has hidden
    if (detailName && !detailMatches()) { detailName = null; cmdShowDetail(null); }
  }
  // Stage the chosen command into the main message input, then close the sheet so the
  // user reviews/sends from the single send row (no second input line).
  function stage(text) {
    var inp = document.getElementById('liveInput');
    if (!inp) return;
    inp.value = text;
    liveSheetClose();
    inp.focus();
  }
  if (pal) pal.addEventListener('click', function (e) {
    var t = e.target, b;
    if ((b = t.closest('[data-pick]'))) {
      var c = aiderCommand(b.getAttribute('data-pick'));
      stage(c && c.args ? c.name + ' ' : (c ? c.name : b.getAttribute('data-pick')));
    } else if ((b = t.closest('[data-star]'))) {
      var name = b.getAttribute('data-star'), k = CMD.pins.indexOf(name);
      if (k >= 0) CMD.pins.splice(k, 1); else CMD.pins.push(name);
      cmdSavePins(); refresh();
    } else if ((b = t.closest('[data-help]'))) {
      detailName = b.getAttribute('data-help'); cmdShowDetail(detailName);   // -> shared detail line
    }
  });
  // /chat-mode value shortcuts live in the shared detail line.
  if (detail) detail.addEventListener('click', function (e) {
    var b = e.target.closest('[data-val]');
    if (b) stage(b.getAttribute('data-val'));
  });
  if (filt) filt.addEventListener('input', refresh);
  if (tip) tip.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tipcmd]');
    if (b) stage(b.getAttribute('data-tipcmd'));
  });
  renderCmdPalette('');
}

// --- transcript font size ---
function applyLiveFont() {
  var px = LIVEUI.font + 'px';
  ['liveRendered', 'liveLog'].forEach(function (id) { var el = document.getElementById(id); if (el) el.style.fontSize = px; });
}
function liveFontStep(d) {
  LIVEUI.font = Math.max(10, Math.min(24, LIVEUI.font + d));
  liveSaveFont(); applyLiveFont();
}

// Focus-trap for the Live zen (full-screen) view. Idempotent: install on enter,
// release+restore on exit. Called from the zen toggle, the Esc dispatcher, and
// the route-away — wherever the live-zen body class flips off.
var _zenRelease = null;
function liveZenTrap(on) {
  if (on) {
    var page = document.querySelector('.page[data-page="live"]');
    if (page && !_zenRelease && typeof trapFocus === 'function') _zenRelease = trapFocus(page);
  } else if (_zenRelease) { _zenRelease(); _zenRelease = null; }
}

// Keep the full-screen view sized to the *visible* area (above the soft keyboard) so the
// input and latest messages aren't hidden under it. Driven by visualViewport on mobile.
function liveZenViewport() {
  var page = document.querySelector('.page[data-page="live"]');
  if (!page) return;
  if (!document.body.classList.contains('live-zen')) { page.style.height = ''; page.style.top = ''; return; }
  var vv = window.visualViewport;
  if (vv) { page.style.height = vv.height + 'px'; page.style.top = vv.offsetTop + 'px'; }
  else { page.style.height = window.innerHeight + 'px'; page.style.top = '0px'; }
  if (LIVE.stick) liveScrollBottom();
}

// --- symbol keyboard overlay (insert into the last-focused live input) ---
var KBD_STD = ['/', '-', '_', '.', ':', '|', '~', '*', '=', '#', '@'];
var KBD_EXP = ['{', '}', '[', ']', '(', ')', '<', '>', '$', '&', '"', "'", '\\', '`'];
function liveFocusInput() {
  return document.getElementById(LIVEUI.lastInput) || document.getElementById('liveInput');
}
function insertAtCursor(el, text) {
  if (!el) return;
  var s = el.selectionStart, e = el.selectionEnd;
  if (typeof s === 'number') {
    el.value = el.value.slice(0, s) + text + el.value.slice(e);
    var p = s + text.length; try { el.setSelectionRange(p, p); } catch (x) { }
  } else { el.value += text; }
  el.focus();
}
function moveCursor(el, dir) {
  if (!el || typeof el.selectionStart !== 'number') return;
  var p = Math.max(0, Math.min(el.value.length, el.selectionStart + dir));
  try { el.setSelectionRange(p, p); } catch (x) { }
  el.focus();
}
function renderKbd() {
  var el = document.getElementById('liveKbd');
  if (!el) return;
  function row(keys) { return keys.map(function (k) { return '<button class="kbd-key" data-key="' + esc(k) + '">' + esc(k) + '</button>'; }).join(''); }
  var html = '<div class="kbd-row">' + row(KBD_STD)
    + '<button class="kbd-key kbd-nav" data-nav="-1">\u2190</button>'
    + '<button class="kbd-key kbd-nav" data-nav="1">\u2192</button>'
    + '<button class="kbd-key kbd-more" data-more="1">' + (LIVEUI.kbdExpanded ? 'less' : 'more') + '</button></div>';
  if (LIVEUI.kbdExpanded) html += '<div class="kbd-row kbd-exp">' + row(KBD_EXP) + '</div>';
  el.innerHTML = html;
}

function liveApplyView() {
  var rd = document.getElementById('liveRendered'), raw = document.getElementById('liveLog');
  var btn = document.getElementById('liveViewToggle');
  var rendered = LIVE.view !== 'raw';
  if (rd) rd.hidden = !rendered;
  if (raw) raw.hidden = rendered;
  if (btn) btn.textContent = 'view: ' + (rendered ? 'raw' : 'rendered');
}

// --- bottom sheet (commands / files / session) ---
function liveSheetOpen(tab) {
  var s = document.getElementById('liveSheet');
  if (!s) return;
  s.hidden = false;
  (window.requestAnimationFrame || function (f) { f(); })(function () { s.classList.add('open'); });
  if (tab) liveSheetTab(tab);
}
function liveSheetClose() {
  var s = document.getElementById('liveSheet');
  if (!s) return;
  s.classList.remove('open');
  setTimeout(function () { if (s && !s.classList.contains('open')) s.hidden = true; }, 220);
}
function liveSheetTab(tab) {
  var s = document.getElementById('liveSheet');
  if (!s) return;
  s.querySelectorAll('.sheet-tab').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === tab); });
  s.querySelectorAll('.sheet-pane').forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== tab; });
}

// --- global helper-text popup (used everywhere via data-info icons) ---
function ensureInfoPopup() {
  var p = document.getElementById('infoPopup');
  if (p) return p;
  p = document.createElement('div');
  p.id = 'infoPopup'; p.className = 'info-pop'; p.hidden = true;
  p.innerHTML = '<div class="info-pop-back" data-infoclose></div>'
    + '<div class="info-pop-box"><button class="info-pop-x" data-infoclose aria-label="close">\u00d7</button>'
    + '<div class="info-pop-body"></div></div>';
  document.body.appendChild(p);
  return p;
}
function showInfoPopup(html) {
  var p = ensureInfoPopup();
  p.querySelector('.info-pop-body').innerHTML = html;
  p.hidden = false;
}
function hideInfoPopup() { var p = document.getElementById('infoPopup'); if (p) p.hidden = true; }
// Delegated on document: any [data-info] icon opens the popup; outside click / × closes it.
function infoPopupClick(e) {
  var t = e.target;
  var info = t.closest && t.closest('[data-info]');
  if (info) { var src = document.getElementById(info.getAttribute('data-info')); if (src) showInfoPopup(src.innerHTML); return; }
  if (t.closest && t.closest('[data-infoclose]')) { hideInfoPopup(); return; }
}

function shortModel(m) { m = String(m || '').replace(/\s+with\s+.*edit format.*$/i, ''); var p = m.split('/'); return p[p.length - 1].slice(0, 30); }

// Session status shown in the header with colour. There is no ground-truth "model is
// generating" signal from aider, so it's inferred: a pending confirmation = awaiting the
// user; a non-empty in-flight tail (content after the last prompt, not yet committed) =
// working; otherwise ready (at a fresh prompt). [heuristic — tune against on-device output]
function liveStatusFor(st, tailBlocks) {
  if (st && st.pending) return 'waiting';
  var busy = (tailBlocks || []).some(function (b) {
    return b.type === 'assistant' || b.type === 'reasoning' || b.type === 'user'
      || b.type === 'tokens' || b.type === 'edit' || b.type === 'command'
      || b.type === 'notice' || b.type === 'error';
  });
  return busy ? 'working' : 'ready';
}
// Basename of a path, for the compact "last action" readout.
function shortPath(p) { p = String(p || ''); var s = p.split('/'); return s[s.length - 1]; }
// One-line "what just happened / what's it waiting on", from the reduced state + status (S5).
function liveActionLine(st, status) {
  if (status === 'waiting') return { cls: 'la-wait', text: 'awaiting your reply' };
  if (status === 'working') return { cls: 'la-work', text: 'working…' };
  var bits = [];
  if (st && st.lastEdit) bits.push('edited ' + shortPath(st.lastEdit));
  if (st && st.tokens && st.tokens.sent) bits.push(st.tokens.sent + ' tok');
  return { cls: 'la-ready', text: bits.length ? bits.join(' · ') : 'ready' };
}
function liveSetStatus(s) {
  LIVE.status = s;
  // Mirror the same state onto the dot in the compose row (where the user's eyes are), painted
  // by this single writer so it can never disagree with the header text (S2). Above the
  // #liveStatus early-return so it updates even if the header chip isn't present.
  var dot = document.getElementById('liveInputDot');
  if (dot) dot.className = 'live-input-dot st-' + s;
  var el = document.getElementById('liveStatus');
  if (!el) return;
  el.hidden = (s === 'idle');
  var LABEL = { ready: 'ready', working: 'working…', waiting: 'awaiting you' };
  el.className = 'sess-status st-' + s;
  el.textContent = LABEL[s] || '';
}

// Read-only readout of the reduced session state (mode · files · model · tokens · pending).
function liveApplyState(st) {
  var si = document.getElementById('liveSessInfo');
  var el = document.getElementById('liveState');
  var fl = document.getElementById('liveFiles');
  var fb = document.getElementById('liveFilesBtn');
  var has = st && (st.files.length || st.mode || st.tokens || st.pending || st.models.main);
  if (fb) fb.textContent = 'files ' + ((st && st.files.length) || 0);
  // model tag in the toolbar/header strip (shown the same way in normal and full-screen)
  var mt = document.getElementById('liveModelTag');
  if (mt) mt.textContent = (st && st.models.main) ? shortModel(st.models.main) : '';
  // model / mode / tokens summary lives in the session panel
  if (si) {
    var bits = [];
    if (has) {
      if (st.mode) bits.push('<span class="ls-k">mode</span> ' + esc(st.mode));
      if (st.models.main) bits.push('<span class="ls-k">model</span> ' + esc(shortModel(st.models.main)));
      if (st.tokens) bits.push('<span class="ls-k">tok</span> ' + esc(st.tokens.sent + '\u2191 ' + st.tokens.received + '\u2193'));
    }
    si.innerHTML = bits.length ? '<div class="ls-row">' + bits.join(' <span class="adot">\u00b7</span> ') + '</div>' : '';
  }
  // pending confirmation + responder stays prominent in the main view
  if (el) {
    if (st && st.pending) {
      el.innerHTML = '<div class="ls-pending">awaiting \u2192 ' + esc(st.pending) + '</div>'
        + '<div class="ls-confirm">' + liveConfirmButtons(st.pending) + '</div>';
      el.hidden = false;
    } else { el.innerHTML = ''; el.hidden = true; }
  }
  // files-in-chat list (path split into dir/name, read-only toggle + drop) in the sheet's files pane
  if (fl) {
    fl.innerHTML = (st && st.files.length) ? st.files.map(function (f) {
      var p = String(f.path || ''), cut = p.lastIndexOf('/');
      var dir = cut >= 0 ? p.slice(0, cut + 1) : '', name = cut >= 0 ? p.slice(cut + 1) : p;
      var ro = !!f.readonly;
      return '<div class="lf-row' + (ro ? ' ro' : '') + '">'
        + '<span class="lf-path" title="' + escAttr(p) + '">'
        + (dir ? '<span class="lf-dir">' + esc(dir) + '</span>' : '') + '<span class="lf-name">' + esc(name) + '</span></span>'
        + '<button class="lf-mode' + (ro ? ' ro' : '') + '" data-rotoggle="' + escAttr(p) + '" data-ro="' + (ro ? '1' : '0') + '" '
        + 'title="' + (ro ? 'make editable (/add)' : 'make read-only (/read-only)') + '">' + (ro ? 'read-only' : 'editable') + '</button>'
        + '<button class="lf-drop" data-drop="' + escAttr(p) + '" title="drop ' + escAttr(name) + '" aria-label="drop ' + escAttr(name) + '">\u00d7</button>'
        + '</div>';
    }).join('') : '<div class="lf-empty gmuted">no files in chat \u2014 add one below</div>';
  }
  // "last action" line above the compose row \u2014 what aider just did / is waiting on (S5). Lives
  // outside #liveCommitted/#liveTail so the per-chunk rewrite + fold keys never touch it.
  var la = document.getElementById('liveAction');
  if (la) {
    var live = st && (st.files.length || st.tokens || st.lastEdit || st.pending || (LIVE.status && LIVE.status !== 'idle'));
    if (live) {
      var a = liveActionLine(st, LIVE.status);
      la.className = 'live-action ' + a.cls;
      la.textContent = a.text;
      la.hidden = false;
    } else { la.hidden = true; la.textContent = ''; }
  }
  liveCmdTip(st);
}

// Build responder buttons from the option letters present in a confirmation prompt.
function liveConfirmButtons(pending) {
  var p = String(pending || ''), opts = [];
  if (/\(Y\)es/i.test(p) || /\[Yes\]/i.test(p)) opts.push(['y', 'Yes']);
  if (/\(N\)o/i.test(p)) opts.push(['n', 'No']);
  if (/\(A\)ll/i.test(p)) opts.push(['a', 'All']);
  if (/Skip all|\(S\)kip/i.test(p)) opts.push(['s', 'Skip all']);
  if (/Don't ask again|\(D\)on't/i.test(p)) opts.push(['d', "Don't ask"]);
  if (!opts.length) { opts.push(['y', 'Yes']); opts.push(['n', 'No']); } // sensible default
  return opts.map(function (o) {
    return '<button class="ls-cbtn" data-confirm="' + o[0] + '">' + esc(o[1]) + '</button>';
  }).join('');
}

// Byte offset (in LIVE.buffer) of the start of the last aider prompt line — the boundary
// between completed turns (everything before) and the in-flight turn (from here on).
function liveLastPromptOffset(buf) {
  var off = 0, last = -1, nl;
  for (var pos = 0; pos <= buf.length;) {
    nl = buf.indexOf('\n', pos);
    var end = nl < 0 ? buf.length : nl;
    if (LIVE_PROMPT_RE.test(buf.slice(pos, end))) last = pos;
    if (nl < 0) break;
    pos = nl + 1;
  }
  return last;
}

// Commit-on-boundary: completed turns are parsed/rendered ONCE and appended to #liveCommitted
// (stable DOM, fold states preserved, never recomputed). Only the in-flight tail re-renders.
function liveRenderedUpdate(tailOnly) {
  var cm = document.getElementById('liveCommitted'), tl = document.getElementById('liveTail');
  if (!cm || !tl) return;
  var bound = liveLastPromptOffset(LIVE.buffer);
  if (!tailOnly && bound > LIVE.committedOffset) {
    var seg = LIVE.buffer.slice(LIVE.committedOffset, bound);
    var segBlocks = parseAiderLive(seg);
    cm.insertAdjacentHTML('beforeend', renderItems(segBlocks, { hideReasoning: false })); // append; existing DOM untouched
    LIVE.committedHtml = cm.innerHTML;
    LIVE.committedBlocks = LIVE.committedBlocks.concat(segBlocks);
    LIVE.committedOffset = bound;
    LIVE.tailOpen = {};   // the completed turn is now committed (stable DOM); the fresh tail re-keys from scratch
  }
  var tail = LIVE.buffer.slice(LIVE.committedOffset);
  var tailBlocks = tail.trim() ? parseAiderLive(tail) : [];
  // Rewrite the in-flight tail, then re-key its folds and re-apply the user's fold choices
  // (open OR collapsed) so they survive the innerHTML rewrite each chunk instead of resetting
  // to defaults (RC5). The reconcile runs synchronously before paint, so there's no flicker.
  tl.innerHTML = renderItems(tailBlocks, { hideReasoning: false, live: true });
  liveTailFoldRestore(tl);
  var st = reduceSession(LIVE.committedBlocks.concat(tailBlocks));
  // Set status BEFORE applying state so liveApplyState's "last action" line reads the fresh
  // LIVE.status (was one chunk behind when applied first).
  liveSetStatus(liveStatusFor(st, tailBlocks));
  liveApplyState(st);
}

// ---- live output stream (SSE) ----  (LIVE state is declared near the bootstrap)

function liveScrollBottom() {
  var el = LIVE.view === 'raw' ? document.getElementById('liveLog') : document.getElementById('liveRendered');
  if (el) el.scrollTop = el.scrollHeight;
}

function liveStreamStart() {
  if (LIVE.es) return;
  if (!document.getElementById('liveLog')) return; // not on the live tab
  var es = new EventSource('/api/aider/stream?offset=' + (LIVE.offset || 0));
  LIVE.es = es;
  es.onmessage = function (e) {
    LIVE.buffer += e.data;
    if (e.lastEventId) { var n = parseInt(e.lastEventId, 10); if (!isNaN(n)) LIVE.offset = n; }
    var lg = document.getElementById('liveLog');
    if (lg) lg.textContent += e.data;     // raw view: append
    liveRenderedUpdate();                  // rendered view: commit completed turns, re-render tail
    if (LIVE.stick) liveScrollBottom();
  };
  es.addEventListener('end', function () { liveStreamStop(); });
  es.onerror = function () { if (es.readyState === 2) LIVE.es = null; }; // closed: allow restart
}

function liveStreamReset() {
  // New session: drop the old transcript (both views) and rewind offsets before (re)streaming.
  liveStreamStop();
  LIVE.buffer = ''; LIVE.offset = 0;
  LIVE.committedOffset = 0; LIVE.committedHtml = ''; LIVE.committedBlocks = []; LIVE.tailOpen = {};
  var lg = document.getElementById('liveLog'); if (lg) lg.textContent = '';
  var cm = document.getElementById('liveCommitted'); if (cm) cm.innerHTML = '';
  var tl = document.getElementById('liveTail'); if (tl) tl.innerHTML = '';
  var ls = document.getElementById('liveState'); if (ls) { ls.hidden = true; ls.innerHTML = ''; }
}

function liveStreamStop() {
  if (LIVE && LIVE.es) { try { LIVE.es.close(); } catch (e) { } LIVE.es = null; }
}

function liveToast(msg, ok) { notify({ msg: msg, level: ok ? 'ok' : 'error', source: 'live' }); }

function liveCtrl(name) {
  return fetch('/api/aider/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (j) {
      if (!res.ok || j.ok === false) liveToast(j.error || (name + ' failed ' + res.status), false);
      else liveToast(name + ' sent', true);
      poll();
    });
  }).catch(function () { liveToast(name + ' failed', false); });
}

// Two-tap confirm for destructive buttons (mobile fat-finger guard).
// Send a line of text/command to the running aider (literal text + Enter, server-side).
function liveSendText(text) {
  return fetch('/api/aider/input', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text }),
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (j) {
      if (!res.ok || j.ok === false) liveToast(j.error || ('send failed ' + res.status), false);
    });
  }).catch(function () { liveToast('send failed', false); });
}

function liveSend() {
  var inp = document.getElementById('liveInput');
  if (!inp) return;
  var text = inp.value;
  inp.value = '';
  liveInputGrow(inp);           // collapse the compose box back to one line
  liveSendText(text);
  inp.focus();
}

// Auto-grow the compose box up to ~half the chat area, then scroll internally so the
// cursor line stays visible instead of the text running off to the left.
function liveInputGrow(inp) {
  inp = inp || document.getElementById('liveInput');
  if (!inp) return;
  var rd = document.getElementById('liveRendered');
  var cap = (rd && rd.clientHeight) ? Math.max(80, Math.round(rd.clientHeight * 0.5)) : 200;
  inp.style.height = 'auto';
  inp.style.height = Math.min(inp.scrollHeight, cap) + 'px';
  inp.style.overflowY = (inp.scrollHeight > cap) ? 'auto' : 'hidden';
}

// Delegated handler for the state bar's interactive bits: drop-file ✕ and confirmation responses.
function liveStateClick(e) {
  var t = e.target;
  var drop = t.closest && t.closest('[data-drop]');
  if (drop) { liveSendText('/drop ' + drop.getAttribute('data-drop')); return; }
  var rot = t.closest && t.closest('[data-rotoggle]');
  if (rot) {
    // flip a file between editable and read-only; aider reprints its file list, the parser
    // picks it up and liveApplyState re-renders — no optimistic mutation of st.files here.
    var p = rot.getAttribute('data-rotoggle');
    liveSendText((rot.getAttribute('data-ro') === '1' ? '/add ' : '/read-only ') + p);
    return;
  }
  var conf = t.closest && t.closest('[data-confirm]');
  if (conf) { liveSendText(conf.getAttribute('data-confirm')); return; }
  var open = t.closest && t.closest('[data-opensheet]');
  if (open) { liveSheetOpen(open.getAttribute('data-opensheet')); return; }
}

// --- files-pane picker: browse the repo (GET /api/files/list) and add by tapping, instead of
// typing a path. Self-contained (own path state; NOT the Files-tab FB state) so the two never
// interfere; reuses only the pure helpers sizeStr/statusShort/statusCls. Its OWN delegated
// listener (data-lpdir/lpcp/lpadd/lpaddro) — liveStateClick only knows data-drop/confirm/opensheet.
var LIVEPICK = { path: '' };

function livePickFetch(path) {
  return repoFetch('/api/files/list?path=' + encodeURIComponent(path) + '&show=0')
    .then(function (r) { return r.json(); })
    .catch(function () { return { error: 'server error' }; });
}
function livePickCrumbHtml(path) {
  var parts = path ? path.split('/') : [], acc = '';
  var html = '<button class="lp-seg" data-lpcp="">repo</button>';
  parts.forEach(function (p) {
    acc = acc ? acc + '/' + p : p;
    html += '<span class="lp-sep">/</span><button class="lp-seg" data-lpcp="' + encodeURIComponent(acc) + '">' + esc(p) + '</button>';
  });
  return html;
}
function renderLivePick() {
  var crumb = document.getElementById('livePickCrumb'), list = document.getElementById('livePickList');
  if (!crumb || !list) return;
  crumb.innerHTML = livePickCrumbHtml(LIVEPICK.path);
  list.innerHTML = '<div class="lp-msg gmuted">loading…</div>';
  var epoch = repoEpoch, path = LIVEPICK.path;
  livePickFetch(path).then(function (d) {
    if (!list.isConnected || epoch !== repoEpoch || path !== LIVEPICK.path) return;
    if (!d || d.error) { list.innerHTML = '<div class="lp-msg gmuted">could not list files' + (d && d.error ? ' — ' + esc(d.error) : '') + '</div>'; return; }
    var entries = (d.entries || []).slice().sort(function (a, b) {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;               // folders first
      return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1;
    });
    if (!entries.length) { list.innerHTML = '<div class="lp-msg gmuted">empty folder</div>'; return; }
    list.innerHTML = entries.map(function (e) {
      var ep = encodeURIComponent(e.path);
      if (e.dir) return '<button class="lp-row lp-dir" data-lpdir="' + ep + '"><span class="lp-ic">▸</span><span class="lp-name">' + esc(e.name) + '</span></button>';
      var meta = (e.status ? '<span class="lp-st ' + statusCls(e.status) + '">' + esc(statusShort(e.status)) + '</span>' : '') + '<span class="lp-size">' + sizeStr(e.size) + '</span>';
      return '<div class="lp-row lp-file">'
        + '<button class="lp-add" data-lpadd="' + ep + '" title="/add ' + esc(e.path) + '"><span class="lp-ic">+</span><span class="lp-name">' + esc(e.name) + '</span></button>'
        + '<span class="lp-meta">' + meta + '</span>'
        + '<button class="lp-ro" data-lpaddro="' + ep + '" title="add read-only (/read-only ' + esc(e.path) + ')">ro</button>'
        + '</div>';
    }).join('');
  });
}
function livePickAck(btn) {
  var row = btn.closest && btn.closest('.lp-row');
  if (!row) return;
  row.classList.add('lp-added');
  setTimeout(function () { if (row) row.classList.remove('lp-added'); }, 1400);
}
function livePickClick(e) {
  var t = e.target, d;
  if (!t || !t.closest) return;
  if ((d = t.closest('[data-lpdir]'))) { LIVEPICK.path = decodeURIComponent(d.getAttribute('data-lpdir')); renderLivePick(); return; }
  if ((d = t.closest('[data-lpcp]'))) { LIVEPICK.path = decodeURIComponent(d.getAttribute('data-lpcp')); renderLivePick(); return; }
  if ((d = t.closest('[data-lpadd]'))) { liveSendText('/add ' + decodeURIComponent(d.getAttribute('data-lpadd'))); livePickAck(d); return; }
  if ((d = t.closest('[data-lpaddro]'))) { liveSendText('/read-only ' + decodeURIComponent(d.getAttribute('data-lpaddro'))); livePickAck(d); return; }
}

function wireLive(scope) {
  // Input row (live control — works while aider runs; wire it independently of the launcher).
  var inp = scope.querySelector('#liveInput');
  var sendBtn = scope.querySelector('#liveSend');
  if (sendBtn) sendBtn.addEventListener('click', function () { liveSend(); });
  if (inp) inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); liveSend(); } });
  if (inp) inp.addEventListener('input', function () { liveInputGrow(inp); });

  // Session controls (escalation ladder). Destructive two require a confirming second tap.
  var bI = scope.querySelector('#liveInterrupt');
  var bX = scope.querySelector('#liveExit');
  var bT = scope.querySelector('#liveTerm');
  var bK = scope.querySelector('#liveKill');
  if (bI) bI.addEventListener('click', function () { liveCtrl('interrupt'); });
  if (bX) bX.addEventListener('click', function () { liveCtrl('exit'); });
  if (bT) bT.addEventListener('click', function () { lkArm(bT, 'confirm — end aider?', function () { liveCtrl('terminate'); }); });
  if (bK) bK.addEventListener('click', function () { lkArm(bK, 'confirm — kill session?', function () { liveCtrl('kill'); }); });
  var bV = scope.querySelector('#liveViewToggle');
  if (bV) bV.addEventListener('click', function () {
    LIVE.view = (LIVE.view === 'raw') ? 'rendered' : 'raw';
    liveApplyView(); liveScrollBottom();
  });
  var addInp = scope.querySelector('#liveAddInput');
  function sendAdd(cmd) {
    if (!addInp) return;
    var v = addInp.value.trim();
    if (!v) return;
    liveSendText(cmd + ' ' + v);
    addInp.value = ''; addInp.focus();
  }
  var bAdd = scope.querySelector('#liveAddBtn');
  var bAddRo = scope.querySelector('#liveAddRoBtn');
  if (bAdd) bAdd.addEventListener('click', function () { sendAdd('/add'); });
  if (bAddRo) bAddRo.addEventListener('click', function () { sendAdd('/read-only'); });
  if (addInp) addInp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); sendAdd('/add'); } });

  // Repo file picker (browse + tap to /add, instead of typing a path).
  var pick = scope.querySelector('#livePick');
  if (pick) pick.addEventListener('click', livePickClick);
  var pickToggle = scope.querySelector('#livePickToggle');
  if (pickToggle) pickToggle.addEventListener('click', function () {
    var el = document.getElementById('livePick');
    if (!el) return;
    el.hidden = !el.hidden;
    pickToggle.textContent = el.hidden ? 'browse files…' : 'hide browser';
    if (!el.hidden) renderLivePick();   // (re)load the current level each time it opens
  });

  // Track which live input symbol keys insert into.
  ['liveInput', 'cmdInput', 'liveAddInput'].forEach(function (id) {
    var el = scope.querySelector('#' + id);
    if (el) el.addEventListener('focus', function () { LIVEUI.lastInput = id; });
  });
  // Font controls.
  var fDn = scope.querySelector('#liveFontDn'), fUp = scope.querySelector('#liveFontUp');
  if (fDn) fDn.addEventListener('click', function () { liveFontStep(-1); });
  if (fUp) fUp.addEventListener('click', function () { liveFontStep(1); });
  // Symbol keyboard overlay.
  var kbdToggle = scope.querySelector('#liveKbdToggle');
  if (kbdToggle) kbdToggle.addEventListener('click', function () {
    var el = document.getElementById('liveKbd');
    if (el) { el.hidden = !el.hidden; if (!el.hidden) renderKbd(); }
  });
  // In full-screen, the ℹ icon exits zen first, then the global handler opens the about pane.
  var sinfo = scope.querySelector('.info-i[data-info="sessInfo"]');
  if (sinfo) sinfo.addEventListener('click', function () {
    if (document.body.classList.contains('live-zen')) {
      document.body.classList.remove('live-zen'); liveZenViewport(); liveZenTrap(false);
    }
  });
  var zen = scope.querySelector('#liveZen');
  if (zen) zen.addEventListener('click', function () {
    var on = document.body.classList.toggle('live-zen');
    liveZenViewport();
    liveZenTrap(on);
    if (on) { LIVE.stick = true; liveScrollBottom(); }
  });
  // bottom sheet: ⋯ opens/closes; tabs switch panes; scrim/handle close
  var sheetBtn = scope.querySelector('#liveSheetBtn');
  if (sheetBtn) sheetBtn.addEventListener('click', function () {
    var s = document.getElementById('liveSheet');
    if (s && s.classList.contains('open')) liveSheetClose(); else liveSheetOpen('cmd');
  });
  var sheet = scope.querySelector('#liveSheet');
  if (sheet) sheet.addEventListener('click', function (e) {
    if (e.target.closest('[data-sheetclose]')) { liveSheetClose(); return; }
    var tb = e.target.closest('.sheet-tab');
    if (tb) liveSheetTab(tb.getAttribute('data-tab'));
  });
  // collapsible card headers (info icons handled globally by the popup)
  if (scope.addEventListener) scope.addEventListener('click', function (e) {
    var cf = e.target.closest && e.target.closest('[data-cardfold]');
    if (cf) { var bd = document.getElementById(cf.getAttribute('data-cardfold')); if (bd) { bd.hidden = !bd.hidden; cf.classList.toggle('folded', bd.hidden); } }
  });
  var filesBtn = scope.querySelector('#liveFilesBtn');
  if (filesBtn) filesBtn.addEventListener('click', function () { liveSheetOpen('files'); });
  var kbd = scope.querySelector('#liveKbd');
  if (kbd) kbd.addEventListener('mousedown', function (e) {
    // mousedown (not click) so the focused input doesn't blur before we insert
    var t = e.target, b;
    if ((b = t.closest('[data-key]'))) { e.preventDefault(); insertAtCursor(liveFocusInput(), b.getAttribute('data-key')); }
    else if ((b = t.closest('[data-nav]'))) { e.preventDefault(); moveCursor(liveFocusInput(), parseInt(b.getAttribute('data-nav'), 10)); }
    else if (t.closest('[data-more]')) { e.preventDefault(); LIVEUI.kbdExpanded = !LIVEUI.kbdExpanded; renderKbd(); }
  });

  var sel = scope.querySelector('#launchSelect');
  var btn = scope.querySelector('#launchBtn');
  if (!sel || !btn) return;
  sel.addEventListener('change', function () {
    btn.disabled = LIVE.launching || document.body.classList.contains('aider-active') || !sel.value;
  });
  btn.addEventListener('click', function () {
    if (btn.disabled || LIVE.launching || !sel.value) return;
    var status = window._lastStatus || {}, repo = REPO_CACHE.active;
    if (!repo) { liveToast('Select a server repository before launching Aider.', false); return; }
    if (!status.boot || status.activeRepo !== repo || document.body.classList.contains('offline')) {
      liveToast('Refresh the server connection and check the repository before launching.', false);
      poll();
      return;
    }
    var name = sel.value, epoch = repoEpoch, boot = status.boot;
    function current() {
      return epoch === repoEpoch && repo === REPO_CACHE.active && window._lastStatus &&
        window._lastStatus.boot === boot && window._lastStatus.activeRepo === repo;
    }
    repoDialogClose = lkConfirm({
      heading: 'Launch Aider on the server?',
      op: repo,
      detail: 'Blueprint “' + name + '” will write .aider.conf.yml in this repository and start a session.',
      confirmLabel: 'Launch',
      onConfirm: function () {
        repoDialogClose = null;
        if (!current() || btn.disabled || LIVE.launching || !btn.isConnected ||
            location.hash !== '#live' || sel.value !== name || document.body.classList.contains('offline')) {
          liveToast('Server or selection changed. Review the launch again.', false);
          return;
        }
        launch(name, repo, boot, current);
      }
    });
  });
  async function launch(name, repo, boot, current) {
    LIVE.launching = sel.disabled = btn.disabled = true;
    try {
      var res = await fetch('/api/aider/launch', {
        method: 'POST', headers: { 'Content-Type': 'application/json',
          'X-Layaider-Boot': String(boot), 'X-Layaider-Repo': encodeURIComponent(repo) },
        body: JSON.stringify({ blueprint: name, expectedRepo: repo }),
      });
      var j = await res.json().catch(function () { return {}; });
      if (!current() || res.status === 409) {
        liveToast('Server or selection changed. Check the session before retrying.', false);
        return;
      }
      if (res.status === 423) { liveToast('aider already running', false); syncLive(window._lastAider); return; }
      if (!res.ok || j.ok !== true) { liveToast(j.error || ('Could not confirm launch. Check the session before retrying.'), false); return; }
      liveToast('launched ' + name, true);
      // Heads-ups (e.g. Defaults forcing dry-run/git-off) that would otherwise make the
      // run silently save or commit nothing — surface them as persistent notifications.
      (j.warnings || []).forEach(function (w) { notify({ msg: '⚠ ' + w, level: 'warn', source: 'aider' }); });
      liveStreamReset(); // fresh session: clear old transcript/offset before the new stream
      document.body.classList.add('aider-active'); // optimistic; next poll confirms
      window._lastAider = { active: true, session: j.session, blueprint: j.blueprint, started: Math.floor(Date.now() / 1000), pids: [] };
    } catch (e) {
      liveToast('Could not confirm launch. Check the session before retrying.', false);
    } finally {
      LIVE.launching = false;
      syncLive(window._lastAider);
      poll();
    }
  }
}

function blueprintsCardHTML() {
  var bps = AID.store.blueprints || [];
  var rows = bps.map(function (b, i) {
    var roles = esc(bpModelStr(b.arch)) + ' <span class="adot">/</span> ' + esc(bpModelStr(b.editor) || '(arch)') + ' <span class="adot">/</span> ' + esc(bpModelStr(b.weak) || '(arch)');
    var meta = [];
    if (b.flags) meta.push('flags: ' + esc(b.flags));
    if (b.files) meta.push('files: ' + esc(b.files));
    var kp = [];
    if (b.arch_key) kp.push('A:' + b.arch_key);
    if (b.editor_key) kp.push('E:' + b.editor_key);
    if (b.weak_key) kp.push('W:' + b.weak_key);
    if (kp.length) meta.push('keys ' + esc(kp.join(' ')));
    var ready = (b.readiness || []).map(function (r) {
      return '<span class="keychip ' + (r.present ? 'ok' : 'bad') + '">' + (r.present ? '✓ ' : '✗ ') + esc(r.env) + '</span>';
    }).join('');
    return '<div class="bprow" data-i="' + i + '">'
      + '<div class="bphead"><span class="bpname">' + esc(b.name) + '</span>' + (i === 0 ? ' <span class="fbadge">default</span>' : '') + '</div>'
      + (b.desc ? '<div class="gmuted bpdesc">' + esc(b.desc) + '</div>' : '')
      + '<div class="bproles">🧠 ' + roles + '</div>'
      + (meta.length ? '<div class="gmuted bpmeta">' + meta.join(' <span class="adot">·</span> ') + '</div>' : '')
      + (ready ? '<div class="bpkeys">' + ready + '</div>' : '')
      + '<div class="aactions"><button class="clink bpedit" data-write>edit</button>'
      + '<button class="clink bppreview">preview</button>'
      + '<button class="clink bpclone" data-write>clone</button>'
      + '<button class="clink bpmove" data-dir="-1" data-write' + (i === 0 ? ' disabled' : '') + '>↑</button>'
      + '<button class="clink bpmove" data-dir="1" data-write' + (i === bps.length - 1 ? ' disabled' : '') + '>↓</button>'
      + (i !== 0 ? '<button class="clink bpdefault" data-write>set default</button>' : '')
      + '<button class="clink danger bpdel" data-write>del</button></div>'
      + '<div class="effwrap" hidden></div>'
      + '</div>';
  }).join('');
  var empty;
  if (!bps.length) {
    var noModels = !((AID.store.lists.models.rows || []).length);
    empty = noModels
      ? '<div class="aempty">No models yet. Add one under <button class="clink alink" data-go="blocks">Building blocks → Models</button>, then build a blueprint.</div>'
      : '<div class="aempty">No blueprints yet — tap <span class="mono">+ build</span> to make your first launch config.</div>';
  }
  return '<div class="alist" data-bp="card"><div class="card-h">Blueprints <span class="gmuted">' + bps.length + '</span>'
    + '<button class="clink bpnew" data-write>+ build</button>'
    + '<button class="clink bppreset" data-write>+ free-model preset</button></div>'
    + '<div class="bpbuilder" hidden></div>'
    + '<div class="bprows">' + (rows || empty) + '</div></div>';
}

function bpModelOptions(role, selected, allowInherit) {
  var scoreIdx = { arch: 2, editor: 3, weak: 4 }[role];
  var models = (AID.store.lists.models.rows || []).slice();
  models.sort(function (a, b) { return (parseInt(b[scoreIdx], 10) || 0) - (parseInt(a[scoreIdx], 10) || 0); });
  var opts = allowInherit ? '<option value="">— inherit architect —</option>' : '<option value="">— choose —</option>';
  opts += models.map(function (r) {
    return '<option value="' + escAttr(r[0]) + '"' + (r[0] === selected ? ' selected' : '') + '>' + esc(r[0]) + ' — ' + esc(r[1]) + ' [' + esc(r[scoreIdx] || '0') + ']</option>';
  }).join('');
  return opts;
}

// One role selector (architect/editor/weak): the model <select> + an inline
// "+ new" model button + a resolved-string preview line under it.
function bpRoleField(role, label, selected, allowInherit) {
  return '<div class="afield bprole"><span>' + esc(label) + '</span>'
    + '<div class="bprole-main"><div class="bprole-row">'
    + '<select class="hinput bpf-' + role + '" aria-label="' + esc(label) + ' model">' + bpModelOptions(role, selected, allowInherit) + '</select>'
    + '<button type="button" class="clink bpnm-open" data-role="' + role + '" title="add a new model for this role">+ new</button>'
    + '</div><div class="bpf-res" data-role="' + role + '"></div></div></div>';
}

// Shared inline "new model" mini-form (hidden until a role's "+ new" is tapped).
// Creates a real Models row so you never have to leave the builder to add a model.
function bpNewModelHTML() {
  return '<div class="bpnewmodel" hidden>'
    + '<div class="bpnm-title">New model <span class="gmuted" data-role-label></span></div>'
    + '<input class="hinput bpnm-id" placeholder="id (e.g. gpt4o)" autocapitalize="off" autocorrect="off" spellcheck="false">'
    + '<input class="hinput bpnm-str" list="dl-modelstrings" placeholder="model string (e.g. openai/gpt-4o)" autocapitalize="off" autocorrect="off" spellcheck="false">'
    + '<label class="bpnm-score">quality for this role (0–9) <input class="hinput bpnm-sc" inputmode="numeric" maxlength="1" value="5"></label>'
    + '<div class="af-act"><button type="button" class="clink bpnm-create" data-write>create model</button><button type="button" class="clink bpnm-cancel">cancel</button></div>'
    + '<input type="hidden" class="bpnm-role"></div>';
}

// Under each role select, show what the selected id resolves to (and inheritance
// for editor/weak when left blank), so the real model string is visible on a phone.
function updateResolved(panel) {
  var archId = (panel.querySelector('.bpf-arch') || {}).value || '';
  ['arch', 'editor', 'weak'].forEach(function (role) {
    var res = panel.querySelector('.bpf-res[data-role="' + role + '"]');
    var sel = panel.querySelector('.bpf-' + role);
    if (!res || !sel) return;
    var id = sel.value;
    if (id) res.textContent = '→ ' + bpModelStr(id);
    else if (role !== 'arch') res.textContent = archId ? '↳ inherits architect → ' + bpModelStr(archId) : '↳ inherits architect';
    else res.textContent = '';
  });
}

// Re-render the three role selects in place (preserving each selection) after a
// model was added inline — avoids a full aiderLoad() that would wipe the form.
function refreshRoleSelects(panel, setRole, setId) {
  ['arch', 'editor', 'weak'].forEach(function (role) {
    var sel = panel.querySelector('.bpf-' + role);
    if (!sel) return;
    var val = (role === setRole) ? setId : sel.value;
    sel.innerHTML = bpModelOptions(role, val, role !== 'arch');
    sel.value = val;
  });
  updateResolved(panel);
  renderBpKeys(panel);
}

function wireNewModel(panel) {
  var form = panel.querySelector('.bpnewmodel');
  if (!form) return;
  panel.querySelectorAll('.bpnm-open').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var role = btn.dataset.role;
      form.querySelector('.bpnm-role').value = role;
      form.querySelector('[data-role-label]').textContent = 'for ' + (role === 'arch' ? 'architect' : role);
      form._opener = btn;                      // restore focus here on cancel
      form.hidden = false;
      var idEl = form.querySelector('.bpnm-id'); idEl.focus();
      form.scrollIntoView({ block: 'nearest' });
    });
  });
  form.querySelector('.bpnm-cancel').addEventListener('click', function () {
    form.hidden = true;
    if (form._opener) form._opener.focus();   // don't drop focus to <body>
  });
  form.querySelector('.bpnm-create').addEventListener('click', async function () {
    var role = form.querySelector('.bpnm-role').value || 'arch';
    var id = form.querySelector('.bpnm-id').value.trim();
    var str = form.querySelector('.bpnm-str').value.trim();
    var sc = (form.querySelector('.bpnm-sc').value || '').replace(/[^0-9]/g, '').slice(0, 1) || '0';
    if (!id) { aiderToast('model id required', false); return; }
    if (!str) { aiderToast('model string required', false); return; }
    if ((AID.store.lists.models.rows || []).some(function (r) { return r[0] === id; })) {
      aiderToast('a model “' + id + '” already exists — pick it from the list or use a new id', false);
      return;
    }
    var values = [id, str, role === 'arch' ? sc : '0', role === 'editor' ? sc : '0', role === 'weak' ? sc : '0'];
    var r = await aiderPost('list/models', { op: 'add', values: values });
    if (!r) return;   // dup/invalid — aiderPost already surfaced the error
    // Update the store locally so the new model is selectable WITHOUT reloading
    // (a full aiderLoad would discard the in-progress blueprint edits). Re-check by
    // id after the await so a concurrent real reload can't leave a duplicate row.
    var rows = AID.store.lists.models.rows || (AID.store.lists.models.rows = []);
    if (!rows.some(function (x) { return x[0] === id; })) rows.push(values);
    refreshRoleSelects(panel, role, id);
    BP.dirty = true;
    form.hidden = true;
    form.querySelector('.bpnm-id').value = '';
    form.querySelector('.bpnm-str').value = '';
    form.querySelector('.bpnm-sc').value = '5';
    var sel = panel.querySelector('.bpf-' + role);   // land focus on the new model
    if (sel) sel.focus();
    aiderToast('model “' + id + '” added', true);
  });
}

function bpFilesHTML() {
  var files = AID.store.lists.files.rows || [];
  var modes = AID.store.lists.filemodes.rows || [];
  var cur = BP.files.map(function (p, idx) {
    return '<div class="bpfile"><span>' + esc(p.fid) + ' <span class="gmuted">' + esc(p.mid || '(default)') + '</span></span><button class="clink danger bpfile-del" data-i="' + idx + '">remove</button></div>';
  }).join('');
  var fopts = files.map(function (r) { return '<option value="' + escAttr(r[0]) + '">' + esc(r[0]) + ' — ' + esc(r[1]) + '</option>'; }).join('');
  var mopts = modes.map(function (r) { return '<option value="' + escAttr(r[0]) + '">' + esc(r[0]) + ' (' + esc(r[1]) + ')</option>'; }).join('');
  return '<div class="bpfiles">' + cur + '</div>'
    + '<div class="bpfile-add"><select class="hinput bpf-file">' + fopts + '</select><select class="hinput bpf-mode">' + mopts + '</select><button class="clink bpfile-add-btn">add file</button></div>';
}

// One collapsible builder sub-section. The header is a real button (keyboard +
// aria); collapsing hides everything but the header (CSS). Toggling is wired via
// delegation in wireBuilder so it survives sub-section re-renders (e.g. files).
function bpSec(title, bodyHtml, collapsed, extraCls) {
  return '<div class="bpsec' + (collapsed ? ' collapsed' : '') + (extraCls ? ' ' + extraCls : '') + '">'
    + '<button type="button" class="bpsec-h" aria-expanded="' + (collapsed ? 'false' : 'true') + '"><span class="bpsec-chev">▾</span>' + title + '</button>'
    + bodyHtml + '</div>';
}

function bpBuilderHTML() {
  var b = BP.index >= 0 ? (AID.store.blueprints[BP.index] || {}) : {};
  var flags = AID.store.lists.flags.rows || [];
  var checked = (b.flags || '').split(',').map(function (s) { return s.trim(); });
  var flagBoxes = flags.length ? flags.map(function (r) {
    return '<label class="bpflag"><input type="checkbox" class="bpf-flag" value="' + escAttr(r[0]) + '"' + (checked.indexOf(r[0]) >= 0 ? ' checked' : '') + '> ' + esc(r[0]) + ' <span class="gmuted">' + esc(r[2] || '') + '</span></label>';
  }).join('') : '<span class="gmuted">no flag sets defined</span>';
  return '<div class="bpedit">'
    + '<label class="afield"><span>name</span><input class="hinput bpf-name" value="' + escAttr(b.name || '') + '" autocapitalize="off" autocorrect="off" spellcheck="false"></label>'
    + '<label class="afield"><span>description</span><input class="hinput bpf-desc" value="' + escAttr(b.desc || '') + '"></label>'
    + bpRoleField('arch', 'architect', b.arch, false)
    + bpRoleField('editor', 'editor', b.editor, true)
    + bpRoleField('weak', 'weak', b.weak, true)
    + bpNewModelHTML()
    + bpSec('flag sets', '<div class="bpflags">' + flagBoxes + '</div>', true)
    + bpSec('read / edit files', bpFilesHTML(), false)
    + bpSec('keys <span class="gmuted">(per provider — auto when only one)</span>', '<div class="bpkeys-body"></div>', false, 'bpkeys-sec')
    + bpSec('aider options <span class="gmuted">(unset = inherit defaults)</span>', optionsEditorHTML(BP.opts), true)
    + '<div class="af-act"><button class="clink bpsave" data-write>' + (BP.index >= 0 ? 'save' : 'create') + '</button><button class="clink bpcancel">cancel</button></div>'
    + '</div>';
}

function openBuilder(i) {
  BP.index = i;
  BP.files = [];
  BP.dirty = false;
  BP.origName = '';
  BP.opts = {};
  BP.keys = { arch: '', editor: '', weak: '' };
  if (i >= 0) {
    var b = AID.store.blueprints[i] || {};
    BP.origName = b.name;
    BP.opts = (AID.store.blueprint_options || {})[b.name] || {};
    BP.keys = { arch: b.arch_key || '', editor: b.editor_key || '', weak: b.weak_key || '' };
    (b.files || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (spec) {
      var parts = spec.split(':');
      BP.files.push({ fid: parts[0], mid: parts[1] || '' });
    });
  }
  var panel = document.querySelector('.bpbuilder');
  panel.innerHTML = bpBuilderHTML();
  panel.hidden = false;
  wireBuilder(panel);
  panel.scrollIntoView({ block: 'nearest' });
}

function renderBpFiles(panel) {
  var sec = panel.querySelectorAll('.bpsec')[1];
  // replace the files block (everything after the section header)
  var header = sec.querySelector('.bpsec-h');
  sec.innerHTML = '';
  sec.appendChild(header);
  sec.insertAdjacentHTML('beforeend', bpFilesHTML());
  wireBpFiles(panel);
}

function wireBpFiles(panel) {
  panel.querySelectorAll('.bpfile-del').forEach(function (b) {
    b.addEventListener('click', function () { BP.files.splice(parseInt(b.dataset.i, 10), 1); renderBpFiles(panel); });
  });
  var addBtn = panel.querySelector('.bpfile-add-btn');
  if (addBtn) addBtn.addEventListener('click', function () {
    var fid = panel.querySelector('.bpf-file').value;
    var mid = panel.querySelector('.bpf-mode').value;
    if (fid) { BP.files.push({ fid: fid, mid: mid }); renderBpFiles(panel); }
  });
}

function wireBuilder(panel) {
  wireBpFiles(panel);
  renderBpKeys(panel);
  ['.bpf-arch', '.bpf-editor', '.bpf-weak'].forEach(function (s) {
    var el = panel.querySelector(s);
    if (el) el.addEventListener('change', function () { renderBpKeys(panel); updateResolved(panel); });
  });
  updateResolved(panel);
  wireNewModel(panel);
  wireOptions(panel);
  // Collapsible sub-sections (delegated so it survives sub-section re-renders).
  panel.addEventListener('click', function (e) {
    var h = e.target.closest && e.target.closest('.bpsec-h');
    if (!h || !panel.contains(h)) return;
    var col = h.parentNode.classList.toggle('collapsed');
    h.setAttribute('aria-expanded', col ? 'false' : 'true');
  });
  // Save is disabled until the required fields (name + architect) are set; any
  // edit marks the form dirty so cancel can warn before discarding.
  var saveBtn = panel.querySelector('.bpsave');
  function bpValid() { return !!(panel.querySelector('.bpf-name').value.trim() && panel.querySelector('.bpf-arch').value); }
  function refreshSave() { saveBtn.disabled = !bpValid(); }
  refreshSave();
  // Edits mark the blueprint dirty — but NOT typing inside the inline new-model
  // form (that's its own thing; a real model-add sets BP.dirty explicitly).
  function bpEdited(e) { if (e.target.closest && e.target.closest('.bpnewmodel')) return; BP.dirty = true; refreshSave(); }
  panel.addEventListener('input', bpEdited);
  panel.addEventListener('change', bpEdited);
  panel.querySelector('.bpcancel').addEventListener('click', function () {
    function discard() { panel.hidden = true; panel.innerHTML = ''; BP.dirty = false; }
    if (BP.dirty) lkConfirm({ heading: 'Discard changes?', detail: 'This blueprint has unsaved edits.', danger: true, confirmLabel: 'Discard', onConfirm: discard });
    else discard();
  });
  panel.querySelector('.bpsave').addEventListener('click', async function () {
    var flagsSel = [];
    panel.querySelectorAll('.bpf-flag:checked').forEach(function (c) { flagsSel.push(c.value); });
    var filesCsv = BP.files.map(function (p) { return p.mid ? p.fid + ':' + p.mid : p.fid; }).join(',');
    var values = {
      name: panel.querySelector('.bpf-name').value.trim(),
      desc: panel.querySelector('.bpf-desc').value.trim(),
      arch: panel.querySelector('.bpf-arch').value,
      editor: panel.querySelector('.bpf-editor').value,
      weak: panel.querySelector('.bpf-weak').value,
      arch_key: BP.keys.arch || '',
      editor_key: BP.keys.editor || '',
      weak_key: BP.keys.weak || '',
      flags: flagsSel.join(','),
      files: filesCsv,
    };
    if (!values.name) { aiderToast('name required', false); return; }
    if (!values.arch) { aiderToast('architect model required', false); return; }
    var op = BP.index >= 0 ? 'update' : 'add';
    var body = { op: op, values: values };
    if (op === 'update') body.index = BP.index;
    var r = await aiderPost('blueprint', body);
    if (!r) return;
    var opts = collectOptions(panel.querySelector('.optseditor'));
    await aiderPost('options', { scope: 'blueprint', name: values.name, oldName: BP.origName, values: opts });
    aiderToast(op === 'add' ? 'created' : 'saved', true);
    BP.dirty = false;
    aiderLoad();
  });
}

function listCardHTML(name, ld) {
  var fields = ld.fields || [];
  var rows = (ld.rows || []).map(function (row, i) {
    var summary = row.map(function (v, idx) { return v ? esc(v) : ''; }).filter(Boolean).join(' <span class="adot">·</span> ');
    return '<div class="arow" data-i="' + i + '">'
      + '<div class="acells">' + (summary || '<span class="gmuted">(empty)</span>') + '</div>'
      + '<div class="aactions"><button class="clink aedit-btn" data-write>edit</button><button class="clink danger adel-btn" data-write>del</button></div>'
      + editPanelHTML(fields, row)
      + '</div>';
  }).join('');
  return '<div class="alist" data-list="' + name + '"><div class="card-h">' + esc(ld.label)
    + ' <span class="gmuted">' + (ld.rows || []).length + '</span>'
    + '<button class="clink aadd" data-write>+ add</button></div>'
    + '<div class="aaddrow" hidden>' + editPanelHTML(fields, null).replace('class="aedit" hidden', 'class="aedit"') + '</div>'
    + '<div class="arows">' + (rows || '<div class="gmuted">none</div>') + '</div></div>';
}

function collectEdit(panel) {
  var vals = [];
  panel.querySelectorAll('.af').forEach(function (el) {
    var v = el.value.trim();
    if (el.dataset.score) v = v.replace(/[^0-9]/g, '').slice(0, 1); // score is 0–9
    vals.push(v);
  });
  return vals;
}

function wireBlueprints(scope) {
  var bpCard = scope.querySelector('[data-bp="card"]');
  if (!bpCard) return;
  bpCard.querySelector('.bpnew').addEventListener('click', function () { openBuilder(-1); });
  var presetBtn = bpCard.querySelector('.bppreset');
  if (presetBtn) presetBtn.addEventListener('click', function () {
    lkConfirm({
      heading: 'Seed the free-model preset?',
      detail: 'Adds a “free-model” blueprint using current free OpenRouter models (with in-chat 429 fallback), tuned options and a CONVENTIONS scaffold, plus an OpenRouter key placeholder. Re-running refreshes the model list. Then paste your OpenRouter key on the Keys card.',
      confirmLabel: 'Seed preset',
      onConfirm: async function () {
        var r = await aiderPost('preset', {});
        if (!r) return;
        var fb = (r.fallbacks && r.fallbacks.length) ? ' (+' + r.fallbacks.length + ' fallback' + (r.fallbacks.length > 1 ? 's' : '') + ')' : '';
        aiderToast('seeded “' + (r.blueprint || 'free-model') + '”' + fb + ' — paste your OpenRouter key on the Keys card', true);
        aiderLoad();
      }
    });
  });
  var goLink = bpCard.querySelector('.alink[data-go]');
  if (goLink) goLink.addEventListener('click', function () { gotoSection(goLink.dataset.go); });
  bpCard.querySelectorAll('.bprow').forEach(function (rowEl) {
    var i = parseInt(rowEl.dataset.i, 10);
    rowEl.querySelector('.bpedit').addEventListener('click', function () { openBuilder(i); });
    rowEl.querySelector('.bpclone').addEventListener('click', async function () {
      var r = await aiderPost('blueprint', { op: 'clone', index: i });
      if (r) { aiderToast('cloned', true); aiderLoad(); }
    });
    rowEl.querySelectorAll('.bpmove').forEach(function (mb) {
      mb.addEventListener('click', async function () {
        if (mb.disabled) return;
        var to = i + parseInt(mb.dataset.dir, 10);
        var r = await aiderPost('blueprint', { op: 'move', index: i, to: to });
        if (r) { aiderToast('moved', true); aiderLoad(); }
      });
    });
    var dflt = rowEl.querySelector('.bpdefault');
    if (dflt) dflt.addEventListener('click', async function () {
      var r = await aiderPost('blueprint', { op: 'default', index: i });
      if (r) { aiderToast('set as default', true); aiderLoad(); }
    });
    rowEl.querySelector('.bpdel').addEventListener('click', function () {
      openSheet('delete blueprint', 'Removes this blueprint from blueprints.list.', async function () {
        closeSheet();
        var r = await aiderPost('blueprint', { op: 'delete', index: i });
        if (r) { aiderToast('deleted', true); aiderLoad(); }
      });
    });
    rowEl.querySelector('.bppreview').addEventListener('click', async function () {
      var wrap = rowEl.querySelector('.effwrap');
      if (!wrap.hidden) { wrap.hidden = true; return; }
      wrap.innerHTML = '<div class="gmuted">computing…</div>';
      wrap.hidden = false;
      try {
        var eff = await fetch('/api/aider/effective?bp=' + i, { cache: 'no-store' }).then(function (x) { return x.json(); });
        wrap.innerHTML = effectiveHTML(eff);
      } catch (e) { wrap.innerHTML = '<div class="gmuted">preview failed</div>'; }
    });
  });
}

function wireDefaults(scope) {
  var defCard = scope.querySelector('[data-defaults="1"]');
  if (!defCard) return;
  defCard.querySelectorAll('.defsave').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      var wrap = defCard.querySelector('.defwrap[data-scope="' + btn.dataset.scope + '"]');
      var r = await aiderPost('options', { scope: btn.dataset.scope, values: collectOptions(wrap) });
      if (r) { aiderToast('saved ' + btn.dataset.scope + ' defaults', true); aiderLoad(); }
    });
  });
  defCard.querySelectorAll('.defwrap').forEach(function (w) { wireOptions(w); });
}

function wireBlocks(scope) {
  scope.querySelectorAll('.alist[data-list]:not([data-list="keys"])').forEach(function (card) {
    var name = card.dataset.list;
    card.querySelector('.aadd').addEventListener('click', function () {
      var ar = card.querySelector('.aaddrow'); ar.hidden = !ar.hidden;
      if (!ar.hidden) { var f = ar.querySelector('.af'); if (f) f.focus(); }
    });
    var addRow = card.querySelector('.aaddrow');
    addRow.querySelector('.asave').addEventListener('click', async function () {
      var r = await aiderPost('list/' + name, { op: 'add', values: collectEdit(addRow) });
      if (r) { aiderToast('added', true); aiderLoad(); }
    });
    addRow.querySelector('.acancel').addEventListener('click', function () { addRow.hidden = true; });

    card.querySelectorAll('.arow[data-i]').forEach(function (rowEl) {
      var i = parseInt(rowEl.dataset.i, 10);
      rowEl.querySelector('.aedit-btn').addEventListener('click', function () {
        var p = rowEl.querySelector('.aedit'); p.hidden = !p.hidden;
      });
      rowEl.querySelector('.acancel').addEventListener('click', function () { rowEl.querySelector('.aedit').hidden = true; });
      rowEl.querySelector('.asave').addEventListener('click', async function () {
        var r = await aiderPost('list/' + name, { op: 'update', index: i, values: collectEdit(rowEl.querySelector('.aedit')) });
        if (r) { aiderToast('saved', true); aiderLoad(); }
      });
      rowEl.querySelector('.adel-btn').addEventListener('click', function () {
        openSheet('delete row', 'Removes this row from ' + name + '.list.', async function () {
          closeSheet();
          var r = await aiderPost('list/' + name, { op: 'delete', index: i });
          if (r) { aiderToast('deleted', true); aiderLoad(); }
        });
      });
    });
  });
}

function wireKeys(scope) {
  var card = scope.querySelector('.alist[data-list="keys"]');
  if (!card) return;
  var addRow = card.querySelector('.aaddkeyrow');
  card.querySelector('.aaddkey').addEventListener('click', function () {
    addRow.hidden = !addRow.hidden;
    if (!addRow.hidden) addRow.querySelector('.akeynick').focus();
  });
  addRow.querySelector('.acancel').addEventListener('click', function () { addRow.hidden = true; });
  addRow.querySelector('.keyaddsave').addEventListener('click', async function () {
    var nick = addRow.querySelector('.akeynick').value.trim();
    var v = addRow.querySelector('.akeyvar').value.trim();
    var tok = addRow.querySelector('.akeytok').value;
    var note = addRow.querySelector('.akeydesc').value.trim();
    if (!nick) { aiderToast('reference required', false); return; }
    if (!v) { aiderToast('supplier var required', false); return; }
    var r = await aiderPost('keys', { op: 'set', nick: nick, var: v, token: tok, desc: note });
    if (r) { aiderToast('saved ' + nick, true); aiderLoad(); }
  });
  card.querySelectorAll('.arow[data-nick]').forEach(function (rowEl) {
    var nick = rowEl.dataset.nick;
    rowEl.querySelector('.keyedit-btn').addEventListener('click', function () {
      var p = rowEl.querySelector('.aedit'); p.hidden = !p.hidden;
      if (!p.hidden) p.querySelector('.akeytok').focus();
    });
    rowEl.querySelector('.acancel').addEventListener('click', function () { rowEl.querySelector('.aedit').hidden = true; });
    rowEl.querySelector('.keysave').addEventListener('click', async function () {
      var v = rowEl.querySelector('.akeyvar').value.trim();
      var tok = rowEl.querySelector('.akeytok').value;
      var note = rowEl.querySelector('.akeydesc').value.trim();
      if (!v) { aiderToast('supplier var required', false); return; }
      var r = await aiderPost('keys', { op: 'set', nick: nick, var: v, token: tok, desc: note });
      if (r) { aiderToast('saved ' + nick, true); aiderLoad(); }
    });
    rowEl.querySelector('.keydel-btn').addEventListener('click', function () {
      openSheet('delete key', 'Removes ' + nick + ' from keys.list.', async function () {
        closeSheet();
        var r = await aiderPost('keys', { op: 'delete', nick: nick });
        if (r) { aiderToast('deleted', true); aiderLoad(); }
      });
    });
  });
}
