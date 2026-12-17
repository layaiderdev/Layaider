// ============================================================================
// Layaider UI kit — shared primitives, loaded before app.js (same global scope).
// Dependency-free, no build step. Self-contained: uses private _esc/_attr rather
// than relying on app.js, so load order never matters for definitions.
//
// Pass 1 exports:
//   notify(spec)                  — toast + persisted notification log + centre
//   lkApi(path, body, opts)       — one fetch wrapper (replaces per-page POSTers)
//   lkConfirm(spec)               — one confirm primitive (tap / slide / type)
//   lkArm(btn, label, fire)       — two-tap arm guard (fat-finger)
//   lkField(spec) / lkWireFields  — one labelled-input builder (foundation)
//
// The seven legacy toast functions in app.js are thin shims over notify().
// confirm()/field() are used by new Pass-1 code; the six legacy field builders
// and openSheet/attachSlide are migrated onto these incrementally in later passes.
// ============================================================================
(function () {
  'use strict';

  function _esc(s) { return String(s).replace(/[&<>]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]; }); }
  function _attr(s) { return _esc(s).replace(/"/g, '&quot;'); }

  // ---- notifications --------------------------------------------------------
  // A notification carries a level (severity: info/ok/warn/error), a source
  // (origin page), and a type (general category the per-type controls key on).
  // Each type has a display rule; global conditions (Do Not Disturb, coalescing
  // of repeats, long-message handling, throttling) then modify how it surfaces.
  var NOTIF_KEY = 'layaider_notifs';
  var PREFS_KEY = 'layaider_notif_prefs';
  var NOTIF_CAP = 500;
  var NOTIF = { log: [], seq: 1 };

  // Channels, least to most intrusive — each higher one includes the lower:
  //   off    – not recorded at all
  //   log    – history only; NOT in the visible list; no badge, no toast
  //   silent – visible list + history; no badge, no toast ("no notice")
  //   badge  – list + history + bell count; no toast
  //   toast  – list + history + bell count + a transient popup at the bell
  var CHANNELS = ['off', 'log', 'silent', 'badge', 'toast'];
  function chRank(c) { var i = CHANNELS.indexOf(c); return i < 0 ? 4 : i; }
  function chDemote(c, cap) { return chRank(c) <= chRank(cap) ? c : cap; }

  // General notification types; level maps to one when type isn't given.
  var TYPES = ['error', 'warning', 'success', 'info', 'system'];
  function typeForLevel(level) {
    if (level === 'error') return 'error';
    if (level === 'warn') return 'warning';
    if (level === 'ok') return 'success';
    return 'info';
  }
  function levelForType(t) { return t === 'error' ? 'error' : t === 'warning' ? 'warn' : t === 'success' ? 'ok' : 'info'; }
  var SOURCES = ['git', 'sync', 'files', 'system', 'servers', 'aider', 'live', 'dev', 'app'];

  var DEFAULT_PREFS = {
    types: {
      error:   { channel: 'toast', persist: true,  ttl: 8000 },
      warning: { channel: 'toast', persist: true,  ttl: 8000 },
      success: { channel: 'toast', persist: false, ttl: 4800 },
      info:    { channel: 'toast', persist: false, ttl: 4800 },
      system:  { channel: 'log',   persist: false, ttl: 4800 }
    },
    mutedSources: {},        // source -> true  (muted = demote to 'silent')
    dnd: false,              // Do Not Disturb: demote every toast to a bell count
    coalesce: true,          // collapse identical repeats into one with a count…
    coalesceWindow: 8000,    // …when they recur within this many ms
    longChars: 140,          // messages longer than this count as "long"…
    longPersist: true,       // …and persist until dismissed (overrides ttl)
    throttleWindow: 10000,   // within this rolling window…
    throttleMax: 6,          // …allow this many popups; demote the rest to a bell count
    swipeLeft: 'clear',      // per-direction swipe action on a notification LIST row:
    swipeRight: 'clear',     //   clear (hide, no status change) | read | archive | delete
    toastSwipeLeft: 'dismiss',   // per-direction swipe on a POPUP toast (own settings):
    toastSwipeRight: 'dismiss'   //   dismiss (close popup only) | read | archive | delete
  };
  function clonePrefs(p) { return JSON.parse(JSON.stringify(p)); }
  var PREFS = clonePrefs(DEFAULT_PREFS);

  function prefsLoad() {
    try {
      var raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        PREFS = clonePrefs(DEFAULT_PREFS); // merge so new defaults appear for existing users
        if (raw.types) TYPES.forEach(function (t) { if (raw.types[t]) PREFS.types[t] = Object.assign(PREFS.types[t], raw.types[t]); });
        ['dnd', 'coalesce', 'coalesceWindow', 'longChars', 'longPersist', 'throttleWindow', 'throttleMax', 'swipeLeft', 'swipeRight', 'toastSwipeLeft', 'toastSwipeRight'].forEach(function (k) { if (raw[k] !== undefined) PREFS[k] = raw[k]; });
        if (raw.mutedSources) PREFS.mutedSources = raw.mutedSources;
      }
    } catch (e) {}
  }
  function prefsSave() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(PREFS)); } catch (e) {} }
  function prefsReset() { PREFS = clonePrefs(DEFAULT_PREFS); prefsSave(); }

  function notifLoad() {
    try {
      var raw = JSON.parse(localStorage.getItem(NOTIF_KEY) || '{}');
      if (raw && Array.isArray(raw.log)) NOTIF.log = raw.log;
      if (raw && raw.seq) NOTIF.seq = raw.seq;
    } catch (e) { NOTIF.log = []; }
  }
  function notifSave() {
    try { localStorage.setItem(NOTIF_KEY, JSON.stringify({ log: NOTIF.log, seq: NOTIF.seq })); } catch (e) {}
  }
  function notifTrim() {
    if (NOTIF.log.length <= NOTIF_CAP) return;
    var keep = NOTIF.log.filter(function (n) { return n.pinned || n.archived || !n.read; });
    if (keep.length > NOTIF_CAP) keep = keep.slice(keep.length - NOTIF_CAP);
    NOTIF.log = keep;
  }
  // Badge counts unread items that actually asked for attention (toast/badge).
  function notifUnread() { return NOTIF.log.filter(function (n) { return !n.read && (n.channel === 'toast' || n.channel === 'badge'); }).length; }
  function notifBadge() {
    var b = document.getElementById('notifCount');
    if (!b) return;
    var n = notifUnread();
    b.textContent = n > 99 ? '99+' : String(n);
    b.hidden = n === 0;
    var btn = document.getElementById('notifBtn');
    if (btn) btn.classList.toggle('has-unread', n > 0);
  }

  var _toastTimes = [];
  function throttleOk() {
    var now = Date.now();
    _toastTimes = _toastTimes.filter(function (t) { return now - t < PREFS.throttleWindow; });
    if (_toastTimes.length >= PREFS.throttleMax) return false;
    _toastTimes.push(now); return true;
  }
  function relTime(ts) {
    var s = Math.floor((Date.now() - ts) / 1000);
    if (s < 0) s = 0;
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }
  // Absolute wall-clock at SECONDS granularity (no milliseconds), for expanded detail.
  function absTime(ts) {
    var d = new Date(ts), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  // Header glyph per severity level (matches the n-<level> colour the row already carries).
  var LEVEL_ICON = { info: 'ⓘ', ok: '✔', warn: '⚠', error: '✖' };
  function levelIcon(level) { return LEVEL_ICON[level] || LEVEL_ICON.info; }
  // The header title: prefer the source, else the type, so every notification is labelled.
  function notifTitle(entry) { return entry.source || entry.type || 'notice'; }

  // ---- toasts (anchored under the bell, newest on top, cascading down) ------
  function ttlForEntry(entry, rule, override) {
    if (entry.pinned) return null;
    if (override !== undefined && override !== null) return override;
    if (PREFS.longPersist && entry.long) return null;
    if (rule.persist) return null;
    return rule.ttl || 4800;
  }
  function toastBody(entry) { var m = entry.msg; if (entry.count > 1) m += ' \u00d7' + entry.count; return _esc(m); }
  // armToast starts/restarts the auto-dismiss countdown. A toast that is
  // permanently pinned (entry.pinned) OR temporarily read-pinned (el._readPin)
  // carries no timer; releasing the read pin re-arms it.
  function armToast(el, entry, rule, override) {
    if (el._timer) { clearTimeout(el._timer); el._timer = null; }
    if (el._readPin) return;                 // temporary read-pin: hold open
    var t = ttlForEntry(entry, rule, override);
    if (t) el._timer = setTimeout(function () { dismissToast(entry); }, t);
  }
  // Temporary read-pin: clicking a toast cancels its TTL so the user can read /
  // expand it; clicking away (or collapsing) releases it and the TTL restarts --
  // it then auto-dismisses to the log as normal. Distinct from the explicit,
  // permanent entry.pinned which survives forever.
  function toastSetReadPin(el, entry, rule, override, on) {
    if (!!el._readPin === !!on) return;
    el._readPin = on;
    el.classList.toggle('readpin', on);
    armToast(el, entry, rule, override);     // on: clears timer; off: restarts it
  }
  function toastSetExpanded(el, entry, rule, override, on) {
    el.classList.toggle('expanded', on);
    var body = el.querySelector('.ntoast-msg');
    if (body) body.setAttribute('aria-expanded', on ? 'true' : 'false');
    toastSetReadPin(el, entry, rule, override, on);
  }
  function dismissToast(entry) {
    var el = entry._el;
    if (el) { if (el._timer) clearTimeout(el._timer); if (el.parentNode) el.parentNode.removeChild(el); entry._el = null; }
  }
  function showToast(entry, rule, override) {
    var wrap = document.getElementById('notifToasts');
    if (!wrap) return;
    if (entry._el && entry._el.parentNode) { // coalesced: refresh in place
      var ageEl = entry._el.querySelector('.ntoast-age'); if (ageEl) ageEl.textContent = relTime(entry.ts);
      entry._el.querySelector('.ntoast-msg').innerHTML = toastBody(entry);
      armToast(entry._el, entry, rule, override);
      return;
    }
    var el = document.createElement('div');
    el.className = 'ntoast n-' + entry.level + (entry.pinned ? ' pinned' : '');
    el.innerHTML =
      '<div class="ntoast-head">'
      + '<span class="ntoast-icon" aria-hidden="true">' + levelIcon(entry.level) + '</span>'
      + '<span class="ntoast-src">' + _esc(notifTitle(entry)) + '</span>'
      + '<span class="ntoast-age">' + relTime(entry.ts) + '</span>'
      + '<button class="ntoast-pin" title="pin permanently">' + (entry.pinned ? '\u25C9' : '\u25CB') + '</button>'
      + '<button class="ntoast-x" aria-label="dismiss">\u2715</button>'
      + '</div>'
      + '<div class="ntoast-msg" role="button" tabindex="0" aria-expanded="false" title="click to expand / collapse">' + toastBody(entry) + '</div>';
    entry._el = el;
    el._entryArm = function () { armToast(el, entry, rule, override); };
    wrap.insertBefore(el, wrap.firstChild); // newest nearest the bell
    el.querySelector('.ntoast-x').addEventListener('click', function (e) { e.stopPropagation(); dismissToast(entry); });
    el.querySelector('.ntoast-pin').addEventListener('click', function (e) {
      e.stopPropagation();
      entry.pinned = !entry.pinned; notifSave();
      this.textContent = entry.pinned ? '\u25C9' : '\u25CB';
      el.classList.toggle('pinned', entry.pinned);
      armToast(el, entry, rule, override); notifRender();
    });
    var body = el.querySelector('.ntoast-msg');
    var toggle = function () { toastSetExpanded(el, entry, rule, override, !el.classList.contains('expanded')); };
    // Click anywhere on the toast (header or body, but not the pin/dismiss
    // buttons) expands it and read-pins it; the body is also keyboard-focusable.
    el.addEventListener('click', function (e) {
      if (e.target.closest('.ntoast-pin, .ntoast-x')) return;
      if (el._swiped) return;                         // a swipe just fired — don't also expand
      e.stopPropagation(); toggle();
    });
    body.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    wireToastSwipe(el, entry);
    armToast(el, entry, rule, override);
  }
  // Click-away: a click outside any read-pinned / expanded toast collapses it
  // and resumes its lifecycle (TTL restarts, then it auto-dismisses to the log).
  // Permanently-pinned toasts keep no timer regardless, so they stay put.
  document.addEventListener('click', function (e) {
    var wrap = document.getElementById('notifToasts');
    if (!wrap) return;
    var open = wrap.querySelectorAll('.ntoast.readpin, .ntoast.expanded');
    for (var i = 0; i < open.length; i++) {
      var el = open[i];
      if (el.contains(e.target)) continue;          // click landed inside this toast
      el.classList.remove('expanded');
      var b = el.querySelector('.ntoast-msg'); if (b) b.setAttribute('aria-expanded', 'false');
      el._readPin = false; el.classList.remove('readpin');
      if (el._entryArm) el._entryArm();             // restart its TTL countdown
    }
  }, true);

  // ---- the notify entrypoint ------------------------------------------------
  // notify({ msg, level, source, type?, channel?, ttl?, pinned? })
  function notify(spec) {
    if (typeof spec === 'string') spec = { msg: spec };
    spec = spec || {};
    var level = spec.level || 'info';
    var type = spec.type || typeForLevel(level);
    if (TYPES.indexOf(type) < 0) type = 'info';
    var source = spec.source || '';
    var rule = PREFS.types[type] || DEFAULT_PREFS.types[type] || DEFAULT_PREFS.types.info;
    var msg = String(spec.msg == null ? '' : spec.msg);

    var channel = spec.channel || rule.channel;            // per-type base…
    if (source && PREFS.mutedSources[source]) channel = chDemote(channel, 'silent'); // …minus muted source…
    if (PREFS.dnd) channel = chDemote(channel, 'badge');   // …minus Do Not Disturb (no popups, bell still counts)
    if (channel === 'off') return null;

    var isLong = msg.length > PREFS.longChars;

    if (PREFS.coalesce) { // collapse identical repeats within the window
      var now = Date.now();
      for (var i = NOTIF.log.length - 1; i >= 0 && i > NOTIF.log.length - 40; i--) {
        var e = NOTIF.log[i];
        if (e.msg === msg && e.type === type && e.source === source && (now - e.ts) < PREFS.coalesceWindow) {
          e.count = (e.count || 1) + 1; e.ts = now; e.read = false; e.long = isLong; e.channel = channel;
          notifTrim(); notifSave();
          if (channel === 'toast' && (e._el || throttleOk())) showToast(e, rule, spec.ttl);
          notifBadge(); if (panelOpen()) notifRender();
          return e.id;
        }
      }
    }

    if (channel === 'toast' && !throttleOk()) channel = 'badge'; // throttle overflow → bell count

    var entry = {
      id: NOTIF.seq++, ts: Date.now(), level: level, type: type, source: source,
      msg: msg, count: 1, read: false, pinned: !!spec.pinned, channel: channel, long: isLong
    };
    NOTIF.log.push(entry);
    notifTrim(); notifSave();
    if (channel === 'toast') showToast(entry, rule, spec.ttl);
    notifBadge();
    if (panelOpen()) notifRender();
    return entry.id;
  }

  // ---- notification centre (the visible list) -------------------------------
  // Which centre-panel rows the user has expanded (by id), so the open/closed
  // state survives a re-render (e.g. a new notification arriving).
  var _expanded = {};
  function panelOpen() { var p = document.getElementById('notifPanel'); return !!p && p.hidden === false; }
  function inList(n) { return n.channel === 'toast' || n.channel === 'badge' || n.channel === 'silent'; }
  function notifRender() {
    var list = document.getElementById('notifPanelList');
    if (!list) return;
    var filter = list.getAttribute('data-filter') || 'all';
    if (!notifLogEnabled() && (filter === 'history' || filter === 'archived')) filter = 'all';
    var items = NOTIF.log.filter(function (n) {
      if (filter === 'history') return true;              // full log incl. silent/log-only + dismissed/archived
      if (filter === 'archived') return !!n.archived;     // archived-only view
      if (n.archived || n.dismissed) return false;        // hidden from active + type views
      if (!inList(n)) return false;                       // active view excludes log-only
      if (filter === 'unread') return !n.read;
      if (filter !== 'all') return n.type === filter;     // a type filter
      return true;
    });
    items.sort(function (a, b) { if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1; return b.ts - a.ts; });
    if (!items.length) { list.innerHTML = '<div class="notif-empty">No notifications.</div>'; return; }
    list.innerHTML = items.map(function (n) {
      var cnt = n.count > 1 ? ' <span class="notif-cnt">\u00d7' + n.count + '</span>' : '';
      var silent = n.channel === 'silent' || n.channel === 'log' ? ' <span class="notif-ch">' + _esc(n.channel) + '</span>' : '';
      var open = !!_expanded[n.id];
      // Header (icon + title + age) then a clamped body that trails off; clicking
      // the row expands the body in place (and shows the absolute, seconds-level time).
      return '<div class="notif-item n-' + n.level + (n.read ? '' : ' unread') + (n.pinned ? ' pinned' : '') + (open ? ' expanded' : '') + '" data-nid="' + n.id + '" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '">'
        + '<span class="notif-dot"></span>'
        + '<div class="notif-main">'
        + '<div class="notif-head"><span class="notif-icon" aria-hidden="true">' + levelIcon(n.level) + '</span>'
        + '<span class="notif-src">' + _esc(notifTitle(n)) + '</span>' + cnt
        + '<span class="notif-age" title="' + _attr(absTime(n.ts)) + '">' + relTime(n.ts) + '</span></div>'
        + '<div class="notif-msg">' + _esc(n.msg) + '</div>'
        + '<div class="notif-meta">' + _esc(n.type) + (n.source ? ' \u00b7 ' + _esc(n.source) : '') + ' \u00b7 ' + relTime(n.ts) + ' \u00b7 ' + _esc(absTime(n.ts)) + silent + '</div></div>'
        + '<button class="notif-pin" data-npin="' + n.id + '" title="pin">' + (n.pinned ? '\u25C9' : '\u25CB') + '</button>'
        + '<button class="notif-del" data-ndel="' + n.id + '" title="delete permanently">\u2715</button>'
        + '</div>';
    }).join('');
    list.querySelectorAll('[data-ndel]').forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); notifDelete(+b.getAttribute('data-ndel')); }); });
    list.querySelectorAll('[data-npin]').forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); notifTogglePin(+b.getAttribute('data-npin')); }); });
    list.querySelectorAll('.notif-item').forEach(function (it) {
      var id = +it.getAttribute('data-nid');
      var toggle = function () {
        if (it._swiped) return;                       // a swipe just fired — don't also toggle
        var open = !it.classList.contains('expanded');
        if (open) _expanded[id] = true; else delete _expanded[id];
        it.classList.toggle('expanded', open);
        it.setAttribute('aria-expanded', open ? 'true' : 'false');
        notifMarkRead(id);
      };
      it.addEventListener('click', toggle);
      it.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
      wireNotifSwipe(it, id);
    });
  }
  function findN(id) { return NOTIF.log.filter(function (x) { return x.id === id; })[0]; }
  function notifMarkRead(id) { var n = findN(id); if (n && !n.read) { n.read = true; notifSave(); notifBadge(); notifRender(); } }
  function notifMarkAllRead() { NOTIF.log.forEach(function (n) { n.read = true; }); notifSave(); notifBadge(); notifRender(); }
  function notifTogglePin(id) { var n = findN(id); if (n) { n.pinned = !n.pinned; notifSave(); notifRender(); } }
  function notifDelete(id) { var n = findN(id); if (n) dismissToast(n); NOTIF.log = NOTIF.log.filter(function (x) { return x.id !== id; }); notifSave(); notifBadge(); notifRender(); }
  function notifClearRead() { NOTIF.log = NOTIF.log.filter(function (n) { if (n.pinned || !n.read) return true; dismissToast(n); return false; }); notifSave(); notifBadge(); notifRender(); }
  // Swipe "clear": hide from the active list WITHOUT touching read/pinned; the entry
  // stays in the log (history view). Archive: move to the archived view, also non-destructive.
  function notifDismiss(id) { var n = findN(id); if (n && !n.dismissed) { n.dismissed = true; dismissToast(n); notifSave(); notifBadge(); notifRender(); } }
  function notifArchive(id) { var n = findN(id); if (n && !n.archived) { n.archived = true; n.dismissed = false; dismissToast(n); notifSave(); notifBadge(); notifRender(); } }
  function notifSwipeAction(id, act) {
    if (act === 'read') notifMarkRead(id);
    else if (act === 'archive') notifArchive(id);
    else if (act === 'delete') notifDelete(id);
    else notifDismiss(id);            // 'clear' (default)
  }
  // Log/history + archived views are gated by a Settings toggle (window.SETTINGS.showNotifLog).
  function notifLogEnabled() { return !(window.SETTINGS && window.SETTINGS.showNotifLog === false); }
  function notifSetLogEnabled(on) {
    var f = document.getElementById('notifFilter');
    if (f) f.querySelectorAll('option[value="history"], option[value="archived"]').forEach(function (o) { o.hidden = !on; });
    var list = document.getElementById('notifPanelList');
    if (!on && list) {
      var cur = list.getAttribute('data-filter');
      if (cur === 'history' || cur === 'archived') { list.setAttribute('data-filter', 'all'); if (f) f.value = 'all'; }
    }
    if (panelOpen()) notifRender();
  }

  // Generic horizontal-swipe gesture for a notification row OR a popup toast. Vertical
  // motion is handed back to the scroller (touch-action:pan-y on the element); a horizontal
  // drag past ACT px animates the element off and calls onFire('left'|'right'). Sets
  // el._swiped so the element's own tap handler (expand) can ignore the trailing click.
  function wireSwipeGesture(el, onFire) {
    var x0 = 0, y0 = 0, dx = 0, dragging = false, decided = false, horiz = false;
    var ACT = 64;
    el.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) return;          // leave pin/delete/dismiss alone
      x0 = e.clientX; y0 = e.clientY; dx = 0; dragging = true; decided = false; horiz = false;
      el.style.transition = '';
    });
    el.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var ddx = e.clientX - x0, ddy = e.clientY - y0;
      if (!decided) {
        if (Math.abs(ddx) < 6 && Math.abs(ddy) < 6) return;
        decided = true; horiz = Math.abs(ddx) > Math.abs(ddy);
        if (horiz) { el.classList.add('swiping'); try { el.setPointerCapture(e.pointerId); } catch (_) {} }
      }
      if (!horiz) { dragging = false; return; }        // vertical → let the list scroll
      dx = ddx; if (Math.abs(dx) > 8) el._swiped = true;
      e.preventDefault();
      el.style.transform = 'translateX(' + dx + 'px)';
      el.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 260));
      el.classList.toggle('swipe-left', dx < 0);
      el.classList.toggle('swipe-right', dx > 0);
    });
    function end() {
      if (!decided && !dragging) return;
      var fire = horiz && Math.abs(dx) >= ACT, dir = dx < 0 ? 'left' : 'right';
      dragging = false; decided = false; horiz = false;
      el.classList.remove('swiping', 'swipe-left', 'swipe-right');
      if (fire) {
        el.style.transition = 'transform .18s ease, opacity .18s ease';
        el.style.transform = 'translateX(' + (dx < 0 ? -1 : 1) * (el.offsetWidth || 400) + 'px)';
        el.style.opacity = '0';
        setTimeout(function () { onFire(dir); }, 160);
      } else {
        el.style.transition = 'transform .15s ease, opacity .15s ease';
        el.style.transform = ''; el.style.opacity = '';
      }
      setTimeout(function () { el._swiped = false; }, 260);
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  function wireNotifSwipe(item, id) {
    wireSwipeGesture(item, function (dir) {
      notifSwipeAction(id, (dir === 'left' ? PREFS.swipeLeft : PREFS.swipeRight) || 'clear');
    });
  }
  // Popup toasts get their OWN swipe config so they can behave differently from the list.
  function wireToastSwipe(el, entry) {
    wireSwipeGesture(el, function (dir) {
      toastSwipeAction(entry, (dir === 'left' ? PREFS.toastSwipeLeft : PREFS.toastSwipeRight) || 'dismiss');
    });
  }
  function toastSwipeAction(entry, act) {
    dismissToast(entry);                               // always close the popup
    if (act === 'read') notifMarkRead(entry.id);
    else if (act === 'archive') notifArchive(entry.id);
    else if (act === 'delete') notifDelete(entry.id);
    // 'dismiss' = popup closed only; the entry's status is untouched (still in the list/log)
  }

  var _notifRelease = null;
  function notifTogglePanel(open) {
    var p = document.getElementById('notifPanel'), sc = document.getElementById('notifScrim');
    if (!p) return;
    var show = open === undefined ? p.hidden : open;
    p.hidden = !show; if (sc) sc.hidden = !show;
    if (show) {
      notifRender();
      if (!_notifRelease) _notifRelease = trapFocus(p);
    } else {
      notifPrefsToggle(false);
      if (_notifRelease) { _notifRelease(); _notifRelease = null; }
    }
  }

  // ---- notification preferences (the per-type / per-condition controls) -----
  function notifPrefsToggle(open) {
    var pp = document.getElementById('notifPrefs'); if (!pp) return;
    var show = open === undefined ? pp.hidden : open;
    pp.hidden = !show;
    if (show) renderPrefs();
  }
  function renderPrefs() {
    var el = document.getElementById('notifPrefsBody'); if (!el) return;
    var chOpts = function (sel) { return CHANNELS.map(function (c) { return '<option value="' + c + '"' + (c === sel ? ' selected' : '') + '>' + c + '</option>'; }).join(''); };
    var SWIPE_ACTS = [['clear', 'clear (hide)'], ['read', 'mark read'], ['archive', 'archive'], ['delete', 'delete']];
    var swOpts = function (sel) { return SWIPE_ACTS.map(function (a) { return '<option value="' + a[0] + '"' + (a[0] === sel ? ' selected' : '') + '>' + a[1] + '</option>'; }).join(''); };
    var TOAST_SWIPE_ACTS = [['dismiss', 'dismiss (close)'], ['read', 'mark read'], ['archive', 'archive'], ['delete', 'delete']];
    var tswOpts = function (sel) { return TOAST_SWIPE_ACTS.map(function (a) { return '<option value="' + a[0] + '"' + (a[0] === sel ? ' selected' : '') + '>' + a[1] + '</option>'; }).join(''); };
    var typeRows = TYPES.map(function (t) {
      var r = PREFS.types[t];
      return '<tr data-type="' + t + '"><td class="np-t n-' + levelForType(t) + '">' + t + '</td>'
        + '<td><select class="np-ch">' + chOpts(r.channel) + '</select></td>'
        + '<td class="np-c"><input type="checkbox" class="np-persist"' + (r.persist ? ' checked' : '') + '></td>'
        + '<td><input type="number" class="np-ttl" min="0.5" step="0.1" value="' + ((r.ttl || 4800) / 1000) + '"></td></tr>';
    }).join('');
    var srcRows = SOURCES.map(function (s) {
      return '<label class="np-src"><input type="checkbox" class="np-mute" data-src="' + s + '"' + (PREFS.mutedSources[s] ? ' checked' : '') + '> <span class="mono">' + s + '</span></label>';
    }).join('');
    el.innerHTML =
      '<div class="np-global">'
      + '<label class="np-row"><input type="checkbox" id="np-dnd"' + (PREFS.dnd ? ' checked' : '') + '> <b>Do Not Disturb</b> — suppress all popups (bell still counts, everything still logged)</label>'
      + '<label class="np-row"><input type="checkbox" id="np-coalesce"' + (PREFS.coalesce ? ' checked' : '') + '> Coalesce repeats within <input type="number" id="np-cw" min="0" step="0.5" value="' + (PREFS.coalesceWindow / 1000) + '"> s into one with a count</label>'
      + '<label class="np-row"><input type="checkbox" id="np-longp"' + (PREFS.longPersist ? ' checked' : '') + '> Long messages (over <input type="number" id="np-lc" min="20" step="10" value="' + PREFS.longChars + '"> chars) persist until dismissed</label>'
      + '<label class="np-row">Throttle: at most <input type="number" id="np-tmax" min="1" step="1" value="' + PREFS.throttleMax + '"> popups per <input type="number" id="np-tw" min="1" step="0.5" value="' + (PREFS.throttleWindow / 1000) + '"> s</label>'
      + '<label class="np-row">Swipe in the list: left <select id="np-swl">' + swOpts(PREFS.swipeLeft) + '</select> · right <select id="np-swr">' + swOpts(PREFS.swipeRight) + '</select> <i class="opt">clear = hide, keeps read/pin status</i></label>'
      + '<label class="np-row">Swipe a popup: left <select id="np-tswl">' + tswOpts(PREFS.toastSwipeLeft) + '</select> · right <select id="np-tswr">' + tswOpts(PREFS.toastSwipeRight) + '</select> <i class="opt">dismiss = close the popup only</i></label>'
      + '</div>'
      + '<table class="np-table"><thead><tr><th>type</th><th>channel</th><th>persist</th><th>sec</th></tr></thead><tbody>' + typeRows + '</tbody></table>'
      + '<div class="np-srch">Mute by source</div><div class="np-srcs">' + srcRows + '</div>'
      + '<div class="np-actions"><button class="clink" id="np-reset">reset to defaults</button></div>'
      + '<div class="np-legend"><b>channels:</b> toast = popup + bell + list + log · badge = bell + list + log · silent = list + log (no notice) · log = history only · off = ignore</div>';
    wirePrefs();
  }
  function wirePrefs() {
    var body = document.getElementById('notifPrefsBody'); if (!body) return;
    function save() { prefsSave(); notifBadge(); if (panelOpen()) notifRender(); }
    body.querySelectorAll('tr[data-type]').forEach(function (tr) {
      var t = tr.getAttribute('data-type'), r = PREFS.types[t];
      tr.querySelector('.np-ch').addEventListener('change', function () { r.channel = this.value; save(); });
      tr.querySelector('.np-persist').addEventListener('change', function () { r.persist = this.checked; save(); });
      tr.querySelector('.np-ttl').addEventListener('change', function () { r.ttl = Math.max(500, Math.round((+this.value || 4.8) * 1000)); save(); });
    });
    body.querySelectorAll('.np-mute').forEach(function (c) {
      c.addEventListener('change', function () { var s = c.getAttribute('data-src'); if (c.checked) PREFS.mutedSources[s] = true; else delete PREFS.mutedSources[s]; save(); });
    });
    var bind = function (id, key, num, scale) { var e = document.getElementById(id); if (e) e.addEventListener('change', function () { PREFS[key] = num ? Math.round((+this.value || 0) * (scale || 1)) : this.checked; save(); }); };
    bind('np-dnd', 'dnd'); bind('np-coalesce', 'coalesce'); bind('np-cw', 'coalesceWindow', 1, 1000);
    bind('np-longp', 'longPersist'); bind('np-lc', 'longChars', 1); bind('np-tmax', 'throttleMax', 1); bind('np-tw', 'throttleWindow', 1, 1000);
    var swl = document.getElementById('np-swl'); if (swl) swl.addEventListener('change', function () { PREFS.swipeLeft = this.value; save(); });
    var swr = document.getElementById('np-swr'); if (swr) swr.addEventListener('change', function () { PREFS.swipeRight = this.value; save(); });
    var tswl = document.getElementById('np-tswl'); if (tswl) tswl.addEventListener('change', function () { PREFS.toastSwipeLeft = this.value; save(); });
    var tswr = document.getElementById('np-tswr'); if (tswr) tswr.addEventListener('change', function () { PREFS.toastSwipeRight = this.value; save(); });
    var rb = document.getElementById('np-reset'); if (rb) rb.addEventListener('click', function () { prefsReset(); renderPrefs(); notifBadge(); });
  }

  function notifInit() {
    prefsLoad(); notifLoad(); notifBadge();
    var on = function (id, ev, fn) { var e = document.getElementById(id); if (e) e.addEventListener(ev, fn); };
    on('notifBtn', 'click', function () { notifTogglePanel(); });
    on('notifScrim', 'click', function () { notifTogglePanel(false); });
    on('notifClose', 'click', function () { notifTogglePanel(false); });
    on('notifMarkRead', 'click', notifMarkAllRead);
    on('notifClearRead', 'click', notifClearRead);
    on('devApiClear', 'click', lkApiLogClear);
    on('notifPrefsBtn', 'click', function () { notifPrefsToggle(); });
    on('notifPrefsClose', 'click', function () { notifPrefsToggle(false); });
    on('notifFilter', 'change', function () { var l = document.getElementById('notifPanelList'); if (l) { l.setAttribute('data-filter', this.value); notifRender(); } });
    window.addEventListener('error', function (e) {
      try { notify({ msg: 'JS error: ' + (e.message || 'unknown'), level: 'error', type: 'system', source: 'app' }); } catch (_) {}
    });
    window.addEventListener('unhandledrejection', function (e) {
      try { notify({ msg: 'Promise rejection: ' + ((e.reason && e.reason.message) || e.reason || 'unknown'), level: 'error', type: 'system', source: 'app' }); } catch (_) {}
    });
  }

  // ---- one fetch wrapper ----------------------------------------------------
  // lkApi('git/commit', { message }, { source:'git', method:'POST' }) -> json|null
  function lkApi(path, body, opts) {
    opts = opts || {};
    var method = opts.method || (body === undefined ? 'GET' : 'POST');
    var init = { method: method, cache: 'no-store' };
    if (method !== 'GET') { init.headers = { 'Content-Type': 'application/json' }; init.body = JSON.stringify(body || {}); }
    var url = path.charAt(0) === '/' ? path : '/api/' + path;
    var src = opts.source || '';
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (res.status === 423) { notify({ msg: 'locked — aider is running', level: 'warn', source: src }); return null; }
        if (!res.ok || j.ok === false) {
          if (!opts.quiet) notify({ msg: 'failed: ' + (j.error || j.reason || j.output || res.status), level: 'error', source: src });
          return opts.returnError ? j : null;
        }
        return j;
      });
    }).catch(function () { if (!opts.quiet) notify({ msg: 'server error', level: 'error', source: src }); return null; });
  }

  // ---- overlay focus-trap (a11y) --------------------------------------------
  // trapFocus(container) — remembers the currently-focused element, moves focus
  // into `container` (first focusable child, or the container itself if none),
  // and confines Tab / Shift+Tab to the container's focusable elements (wrapping
  // at the ends) until the returned release fn is called. Release also restores
  // focus to the element that was focused when the trap was installed. Robust to
  // overlays with zero focusable children and safe to call repeatedly.
  var FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
  function _focusables(container) {
    return Array.prototype.filter.call(container.querySelectorAll(FOCUSABLE_SEL), function (el) {
      // Visible only: skip hidden, display:none, and zero-box elements.
      return !el.hidden && !el.disabled && el.offsetParent !== null &&
        (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0);
    });
  }
  function trapFocus(container) {
    if (!container) return function () {};
    var prev = document.activeElement;
    function onKey(e) {
      if (e.key !== 'Tab') return;
      var items = _focusables(container);
      if (!items.length) { e.preventDefault(); try { container.focus(); } catch (_) {} return; }
      var first = items[0], last = items[items.length - 1], active = document.activeElement;
      // If focus has escaped the container, pull it back to the right edge.
      if (!container.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey, true);
    // Move focus inside. Defer so overlays that animate/populate on open settle first.
    setTimeout(function () {
      if (container.contains(document.activeElement)) return;  // an opener already focused inside
      var items = _focusables(container);
      if (items.length) { try { items[0].focus(); } catch (_) {} }
      else { if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1'); try { container.focus(); } catch (_) {} }
    }, 30);
    var released = false;
    return function release() {
      if (released) return; released = true;
      document.removeEventListener('keydown', onKey, true);
      try { if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus(); } catch (_) {}
    };
  }

  // ---- slide behaviour (ported) ---------------------------------------------
  function lkSlide(track, onConfirm) {
    var knob = track.querySelector('.knob'), hint = track.querySelector('.hint');
    var drag = false, sx = 0, x = 0;
    function mx() { return Math.max(1, track.clientWidth - knob.offsetWidth - 8); }
    function setX(v) { x = Math.max(0, Math.min(mx(), v)); knob.style.transform = 'translateX(' + x + 'px)'; var p = x / mx(); if (hint) hint.style.opacity = String(1 - p); track.style.setProperty('--p', p.toFixed(3)); }
    function reset() { knob.style.transition = 'transform .2s'; setX(0); }
    knob.addEventListener('pointerdown', function (e) { drag = true; try { knob.setPointerCapture(e.pointerId); } catch (_) {} sx = e.clientX - x; knob.style.transition = 'none'; e.preventDefault(); });
    knob.addEventListener('pointermove', function (e) { if (drag) setX(e.clientX - sx); });
    function end() { if (!drag) return; drag = false; knob.style.transition = 'transform .2s'; if (x >= mx() * 0.92) { setX(mx()); onConfirm(); } else reset(); }
    knob.addEventListener('pointerup', end);
    knob.addEventListener('pointercancel', end);
    // Keyboard path: the slide is a touch idiom; on desktop Enter/Space confirms.
    knob.tabIndex = 0;
    knob.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); knob.style.transition = 'transform .2s'; setX(mx()); onConfirm(); } });
    setTimeout(function () { try { knob.focus(); } catch (_) {} }, 30);
  }

  // ---- one confirm primitive ------------------------------------------------
  // lkConfirm({ level:'tap'|'slide'|'type', op, detail, danger, match, confirmLabel, onConfirm })
  function lkConfirm(spec) {
    spec = spec || {};
    var level = spec.level || 'tap';
    var ov = document.createElement('div');
    ov.className = 'lk-confirm-ov' + (spec.danger ? ' danger' : '');
    var release = function () {};
    function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); document.removeEventListener('keydown', onKey); release(); }
    function go() { close(); if (spec.onConfirm) spec.onConfirm(); }
    function onKey(e) { if (e.key === 'Escape') close(); }

    var inner = '<div class="lk-confirm-box">';
    if (spec.danger) inner += '<div class="lk-confirm-h">\u26A0 ' + _esc(spec.heading || 'Confirm') + '</div>';
    else if (spec.heading) inner += '<div class="lk-confirm-h">' + _esc(spec.heading) + '</div>';
    if (spec.op) inner += '<div class="lk-confirm-op">' + _esc(spec.op) + '</div>';
    if (spec.detail) inner += '<div class="lk-confirm-sub">' + _esc(spec.detail) + '</div>';

    if (level === 'slide') {
      inner += '<div class="track lk-confirm-track"><div class="fill"></div><span class="hint">slide to confirm \u2192</span><div class="knob" role="button" aria-label="Slide to confirm">\u2192</div></div>';
      inner += '<button class="lk-confirm-cancel">Cancel</button>';
    } else if (level === 'type') {
      inner += '<div class="lk-confirm-typehint">type <span class="mono">' + _esc(spec.match || '') + '</span> to confirm</div>';
      inner += '<input class="hinput lk-confirm-input" autocapitalize="off" autocorrect="off" spellcheck="false">';
      inner += '<div class="lk-confirm-acts"><button class="lk-confirm-cancel">Cancel</button><button class="lk-confirm-ok" disabled>' + _esc(spec.confirmLabel || 'Confirm') + '</button></div>';
    } else { // tap
      inner += '<div class="lk-confirm-acts"><button class="lk-confirm-cancel">Cancel</button><button class="lk-confirm-ok' + (spec.danger ? ' danger' : '') + '">' + _esc(spec.confirmLabel || 'Confirm') + '</button></div>';
    }
    inner += '</div>';
    ov.innerHTML = inner;
    document.body.appendChild(ov);
    document.addEventListener('keydown', onKey);
    ov.addEventListener('pointerdown', function (e) { if (e.target === ov) close(); });
    ov.querySelector('.lk-confirm-cancel').addEventListener('click', close);
    var okBtn = ov.querySelector('.lk-confirm-ok');
    if (okBtn) okBtn.addEventListener('click', go);
    if (level === 'slide') lkSlide(ov.querySelector('.lk-confirm-track'), go);
    if (level === 'type') {
      var inp = ov.querySelector('.lk-confirm-input');
      inp.addEventListener('input', function () { okBtn.disabled = inp.value.trim() !== String(spec.match || '').trim(); });
      setTimeout(function () { inp.focus(); }, 30);
    }
    release = trapFocus(ov);
    return close;
  }

  // ---- one input modal (replaces native prompt) ----------------------------
  // lkPrompt({ heading, detail, label, placeholder, value, confirmLabel,
  //            required, onSubmit(value) }) — async-friendly; returns close fn.
  function lkPrompt(spec) {
    spec = spec || {};
    var ov = document.createElement('div');
    ov.className = 'lk-confirm-ov';
    var release = function () {};
    function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); document.removeEventListener('keydown', onKey); release(); }
    function onKey(e) { if (e.key === 'Escape') close(); else if (e.key === 'Enter') submit(); }
    function submit() { var v = inp.value; if (spec.required && !v.trim()) { inp.focus(); return; } close(); if (spec.onSubmit) spec.onSubmit(v); }
    ov.innerHTML = '<div class="lk-confirm-box">'
      + (spec.heading ? '<div class="lk-confirm-h">' + _esc(spec.heading) + '</div>' : '')
      + (spec.detail ? '<div class="lk-confirm-sub">' + _esc(spec.detail) + '</div>' : '')
      + (spec.label ? '<div class="lk-confirm-typehint">' + _esc(spec.label) + '</div>' : '')
      + '<input class="hinput lk-confirm-input" autocapitalize="off" autocorrect="off" spellcheck="false"'
      + ' placeholder="' + _attr(spec.placeholder || '') + '" value="' + _attr(spec.value || '') + '">'
      + '<div class="lk-confirm-acts"><button class="lk-confirm-cancel">Cancel</button>'
      + '<button class="lk-confirm-ok">' + _esc(spec.confirmLabel || 'OK') + '</button></div>'
      + '</div>';
    document.body.appendChild(ov);
    document.addEventListener('keydown', onKey);
    ov.addEventListener('pointerdown', function (e) { if (e.target === ov) close(); });
    var inp = ov.querySelector('.lk-confirm-input');
    ov.querySelector('.lk-confirm-cancel').addEventListener('click', close);
    ov.querySelector('.lk-confirm-ok').addEventListener('click', submit);
    setTimeout(function () { inp.focus(); inp.select(); }, 30);
    release = trapFocus(ov);
    return close;
  }

  // ---- two-tap arm (ported) -------------------------------------------------
  function lkArm(btn, confirmLabel, fire) {
    if (btn._armTimer) { clearTimeout(btn._armTimer); btn._armTimer = null; btn.textContent = btn._label; btn.classList.remove('armed'); fire(); return; }
    btn._label = btn.textContent; btn.textContent = confirmLabel; btn.classList.add('armed');
    btn._armTimer = setTimeout(function () { btn._armTimer = null; btn.textContent = btn._label; btn.classList.remove('armed'); }, 3000);
  }

  // ---- one labelled-input builder (foundation) ------------------------------
  // lkField({ id, prefix, label, type, placeholder, value, required, optional,
  //           info, mask, inline, write }) -> HTML string. Pair with lkWireFields.
  function lkField(spec) {
    spec = spec || {};
    var pid = (spec.prefix ? spec.prefix + '_' : '') + (spec.id || '');
    var type = spec.mask ? 'password' : (spec.type || 'text');
    var marker = spec.required ? ' <i class="req">required</i>' : (spec.optional ? ' <i class="opt">optional</i>' : '');
    var info = spec.info ? ' <button class="i-btn" data-info="' + _attr(spec.info) + '" aria-label="info" title="what is this?">\u24D8</button>' : '';
    var unmask = spec.mask ? '<button type="button" class="xlink lk-unmask" data-unmask="' + _attr(pid) + '">show</button>' : '';
    return '<label class="conn-field' + (spec.inline ? ' conn-field-inline' : '') + '">'
      + '<span class="conn-l">' + _esc(spec.label || '') + info + marker + '</span>'
      + '<span class="lk-field-input">'
      + '<input id="' + _attr(pid) + '" type="' + type + '" class="hinput' + (spec.mask ? ' lk-masked' : '') + '"'
      + ' placeholder="' + _attr(spec.placeholder || '') + '" value="' + _attr(spec.value || '') + '"'
      + ' autocapitalize="off" autocorrect="off" spellcheck="false"' + (spec.write ? ' data-write' : '') + '>'
      + unmask + '</span></label>';
  }
  function lkWireFields(scope) {
    (scope || document).querySelectorAll('[data-unmask]').forEach(function (b) {
      if (b._wired) return; b._wired = true;
      b.addEventListener('click', function () {
        var inp = document.getElementById(b.getAttribute('data-unmask'));
        if (!inp) return;
        var show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        b.textContent = show ? 'hide' : 'show';
      });
    });
    if (typeof window.wireInfoButtons === 'function') window.wireInfoButtons(scope);
  }

  // ---- dev API-call log (read-only diagnostics; display gated to dev card) --
  // A defensive fetch wrapper that records /api/* calls (method, path, status,
  // ms, and any ok:false reason via response.clone()). It always passes the
  // request through untouched and never consumes a body, so it cannot affect
  // real calls. Buffer is in-memory only (ephemeral; no secret persistence).
  var APILOG = [];
  var APILOG_CAP = 150;
  function _redactLog(s) {
    return String(s).replace(/\b(sk-[A-Za-z0-9_\-]{6,}|gh[a-z]_[A-Za-z0-9_\-]{6,}|[A-Za-z0-9_\-]{32,})\b/g, '***').slice(0, 200);
  }
  function _logApi(e) { APILOG.push(e); if (APILOG.length > APILOG_CAP) APILOG.shift(); renderApiLog(); }
  function renderApiLog() {
    var el = document.getElementById('devApiLog');
    if (!el || el.offsetParent === null) return; // absent or not visible (user mode)
    if (!APILOG.length) { el.innerHTML = '<div class="gmuted">no API calls yet</div>'; return; }
    el.innerHTML = APILOG.slice().reverse().map(function (e) {
      return '<div class="al-row al-' + (e.ok ? 'ok' : 'bad') + '">'
        + '<span class="al-method">' + _esc(e.method) + '</span>'
        + '<span class="al-path">' + _esc(e.path) + '</span>'
        + '<span class="al-status">' + _esc(String(e.status || 'ERR')) + '</span>'
        + '<span class="al-ms">' + (e.ms / 1000).toFixed(2) + 's</span>'
        + (e.err ? '<span class="al-err">' + _esc(e.err) + '</span>' : '')
        + '</div>';
    }).join('');
  }
  function lkApiLogClear() { APILOG = []; renderApiLog(); }
  (function installFetchLog() {
    if (window._lkFetchWrapped || typeof window.fetch !== 'function') return;
    window._lkFetchWrapped = true;
    var orig = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var t0 = Date.now(), url = '', method = 'GET', isApi = false;
      try {
        url = (typeof input === 'string') ? input : (input && input.url) || '';
        method = (init && init.method) || (typeof input === 'object' && input && input.method) || 'GET';
        isApi = url.indexOf('/api/') !== -1;
      } catch (_) {}
      var p = orig(input, init);
      if (!isApi) return p;
      var path = url.replace(/^https?:\/\/[^/]+/, '');
      return p.then(function (res) {
        try {
          var e = { ts: Date.now(), method: method, path: path, status: res.status, ms: Date.now() - t0, ok: res.ok };
          _logApi(e);
          try { res.clone().json().then(function (j) { if (j && j.ok === false) { e.ok = false; e.err = _redactLog(j.error || j.reason || j.output || ''); renderApiLog(); } }).catch(function () {}); } catch (_) {}
        } catch (_) {}
        return res;
      }, function (err) {
        try { _logApi({ ts: Date.now(), method: method, path: path, status: 0, ms: Date.now() - t0, ok: false, err: 'network error' }); } catch (_) {}
        throw err;
      });
    };
  })();

  // ---- theme (colour token overrides) ---------------------------------------
  // Live, per-device colour overrides on the :root custom properties. Pickers in Settings
  // change these; each edit applies instantly (setProperty) and is saved to localStorage —
  // no save button. Named themes (server files, versioned) build on top of this override map.
  var THEME_KEY = 'layaider_theme';
  // Hardcoded defaults — mirror style.css :root. Always the fallback and what a picker shows
  // when a token isn't overridden. All are 6-digit hex so <input type=color> works directly.
  var THEME_DEFAULTS = {
    '--bg': '#15161a', '--surface': '#1e2026', '--surface-2': '#262932', '--line': '#2e313b',
    '--text': '#e6e7ea', '--muted': '#8a8d96', '--accent': '#7c6ff0',
    '--ok': '#56cda0', '--warn': '#e6b450', '--bad': '#e8675c', '--off': '#5a5d66',
    '--pill-blue-bright': '#5b8cff', '--pill-blue-dull': '#36456b',
    '--pill-cyan-bright': '#46c8e0', '--pill-cyan-dull': '#2c5560',
    '--pill-teal-bright': '#3fb8a0', '--pill-teal-dull': '#2a5249',
    '--pill-amber-bright': '#e6b450', '--pill-amber-dull': '#6b5a30',
    '--pill-orange-bright': '#f08a4b', '--pill-orange-dull': '#6e4630',
    '--pill-pink-bright': '#e87ab0', '--pill-pink-dull': '#6b3f54'
  };
  var THEME_GROUPS = [
    { label: 'Base', tokens: [['--bg', 'background'], ['--surface', 'surface'], ['--surface-2', 'surface 2'], ['--line', 'lines / borders'], ['--text', 'text'], ['--muted', 'muted text']] },
    { label: 'Accent & status', tokens: [['--accent', 'accent'], ['--ok', 'success'], ['--warn', 'warning'], ['--bad', 'error'], ['--off', 'off / idle']] },
    { label: 'Pill swatches', advanced: true, tokens: [['--pill-blue-bright', 'blue'], ['--pill-blue-dull', 'blue dull'], ['--pill-cyan-bright', 'cyan'], ['--pill-cyan-dull', 'cyan dull'], ['--pill-teal-bright', 'teal'], ['--pill-teal-dull', 'teal dull'], ['--pill-amber-bright', 'amber'], ['--pill-amber-dull', 'amber dull'], ['--pill-orange-bright', 'orange'], ['--pill-orange-dull', 'orange dull'], ['--pill-pink-bright', 'pink'], ['--pill-pink-dull', 'pink dull']] }
  ];
  var THEME_KEYS = Object.keys(THEME_DEFAULTS);
  function themeLoad() { try { var o = JSON.parse(localStorage.getItem(THEME_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (e) { return {}; } }
  function themeSaveMap(m) { try { localStorage.setItem(THEME_KEY, JSON.stringify(m)); } catch (e) {} }
  function themeApply(m) {
    var root = document.documentElement;
    THEME_KEYS.forEach(function (k) { if (m && m[k]) root.style.setProperty(k, m[k]); else root.style.removeProperty(k); });
  }
  function themeValue(k) { var m = themeLoad(); return m[k] || THEME_DEFAULTS[k]; }   // effective value
  function themeSet(k, hex) { if (THEME_DEFAULTS[k] === undefined) return; var m = themeLoad(); m[k] = hex; themeSaveMap(m); document.documentElement.style.setProperty(k, hex); }
  function themeResetToken(k) { var m = themeLoad(); delete m[k]; themeSaveMap(m); document.documentElement.style.removeProperty(k); }
  function themeResetAll() { themeSaveMap({}); themeApply({}); }
  // Load a theme's token map into the live override (used when applying a named theme). Only
  // known tokens are kept; this updates the override + DOM but does NOT touch any theme file.
  function themeApplyTokens(tokens) {
    var clean = {}; THEME_KEYS.forEach(function (k) { if (tokens && tokens[k]) clean[k] = tokens[k]; });
    themeSaveMap(clean); themeApply(clean);
  }
  // Validate a loaded theme against the current token set: which keys are ignored (unknown,
  // e.g. from a newer/older app) and which known tokens are unset (fall back to default).
  function themeValidate(tokens) {
    tokens = tokens || {};
    var ignored = Object.keys(tokens).filter(function (k) { return THEME_DEFAULTS[k] === undefined; });
    var unset = THEME_KEYS.filter(function (k) { return tokens[k] === undefined; });
    var known = THEME_KEYS.filter(function (k) { return tokens[k] !== undefined; });
    return { ignored: ignored, unset: unset, known: known };
  }
  themeApply(themeLoad());   // apply saved overrides at load (before app.js renders content)

  // ---- expose ---------------------------------------------------------------
  window.notify = notify;
  window.themeGroups = THEME_GROUPS;
  window.themeDefaults = THEME_DEFAULTS;
  window.themeKeys = THEME_KEYS;
  window.themeGet = themeLoad;
  window.themeValue = themeValue;
  window.themeSet = themeSet;
  window.themeResetToken = themeResetToken;
  window.themeResetAll = themeResetAll;
  window.themeApplyTokens = themeApplyTokens;
  window.themeValidate = themeValidate;
  window.trapFocus = trapFocus;
  window.notifTogglePanel = notifTogglePanel;
  window.notifSetLogEnabled = notifSetLogEnabled;
  window.lkApi = lkApi;
  window.lkConfirm = lkConfirm;
  window.lkPrompt = lkPrompt;
  window.lkArm = lkArm;
  window.lkSlide = lkSlide;
  window.lkField = lkField;
  window.lkWireFields = lkWireFields;
  window.lkApiLog = function () { return APILOG.slice(); };
  window.lkApiLogClear = lkApiLogClear;
  window.lkRenderApiLog = renderApiLog;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', notifInit);
  else notifInit();
})();
