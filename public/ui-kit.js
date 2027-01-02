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
  var ENTRY_PREFIX = NOTIF_KEY + ':entry:';
  var NOTIF = { log: [] };
  var storageProblem = false;
  var undoStack = [], snackTimer;
  var activeSwipe = null, pendingNoticeRender = false;
  var searchText = '', sourceFilter = '';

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
  var SOURCES = ['git', 'sync', 'files', 'system', 'servers', 'aider', 'live', 'dev', 'app', 'settings', 'security', 'bashrc', 'js-error', 'updates', 'env'];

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
    swipeEnabled: true,
    swipeLeft: 'archive',      // per-direction swipe action on a notification LIST row:
    swipeRight: 'archive',     //   clear (hide, no status change) | read | archive | delete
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
        ['dnd', 'coalesce', 'coalesceWindow', 'longChars', 'longPersist', 'throttleWindow', 'throttleMax', 'swipeEnabled', 'swipeLeft', 'swipeRight', 'toastSwipeLeft', 'toastSwipeRight'].forEach(function (k) { if (raw[k] !== undefined) PREFS[k] = raw[k]; });
        if (raw.mutedSources && typeof raw.mutedSources === 'object') PREFS.mutedSources = raw.mutedSources;
        ['swipeLeft','swipeRight','toastSwipeLeft','toastSwipeRight'].forEach(function (name) {
          var actions = [name.indexOf('toast') === 0 ? 'dismiss' : 'clear', 'archive', 'read', 'delete'];
          if (actions.indexOf(PREFS[name]) < 0) PREFS[name] = DEFAULT_PREFS[name];
        });
      }
    } catch (e) { storageProblem = true; storageWarning(); }
  }
  function prefsSave() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(PREFS)); } catch (e) { storageProblem = true; storageWarning(); } }
  function prefsReset() { PREFS = clonePrefs(DEFAULT_PREFS); prefsSave(); }

  function storageWarning() {
    var el = document.getElementById('notifStorageIssue');
    if (el) el.hidden = !storageProblem;
    if (storageProblem) {
      var bell = document.getElementById('notifBtn');
      if (bell) bell.title = 'Notifications · some changes could not be saved';
    }
  }
  function notifSave(entry) {
    var snapshot = {};
    Object.keys(entry).forEach(function (key) {
      if (key.charAt(0) !== '_') snapshot[key] = entry[key];
    });
    try { localStorage.setItem(ENTRY_PREFIX + entry.id, JSON.stringify(snapshot)); }
    catch (_) { storageProblem = true; storageWarning(); }
  }
  function validEntry(item, key) {
    if (!item || typeof item.msg !== 'string' || typeof item.id !== 'string' ||
        !/^[a-z0-9-]+$/.test(item.id) || key !== ENTRY_PREFIX + item.id || !Number.isFinite(item.ts)) return false;
    // Never hydrate transient DOM references from storage.
    Object.keys(item).forEach(function (name) { if (name[0] === '_') delete item[name]; });
    return true;
  }
  function notifLoad() {
    try {
      var legacy;
      try { legacy = JSON.parse(localStorage.getItem(NOTIF_KEY) || '{}'); }
      catch (_) { storageProblem = true; storageWarning(); }
      if (legacy && Array.isArray(legacy.log)) {
        legacy.log.forEach(function (entry) {
          if (!entry || !Number.isFinite(Number(entry.id))) return;
          delete entry._el;
          entry.id = 'legacy-' + entry.id;
          if (!localStorage.getItem(ENTRY_PREFIX + entry.id)) {
            notifSave(entry);
            if (!localStorage.getItem(ENTRY_PREFIX + entry.id)) NOTIF.log.push(entry);
          }
        });
        if (!storageProblem) localStorage.removeItem(NOTIF_KEY);
      }
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && key.startsWith(ENTRY_PREFIX)) {
          try {
            var item = JSON.parse(localStorage.getItem(key));
            if (validEntry(item, key) && !findN(item.id)) NOTIF.log.push(item);
          } catch (_) {}
        }
      }
      NOTIF.log.sort(function (a, b) { return a.ts - b.ts; });
    } catch (_) { storageProblem = true; storageWarning(); }
  }
  function deleteStored(id) {
    try { localStorage.removeItem(ENTRY_PREFIX + id); }
    catch (_) { storageProblem = true; storageWarning(); }
  }
  function notifTrim() {
    var ordinary = NOTIF.log.filter(function (n) {
      return !n.pinned && !n.archived && !(n.level === 'error' && !n.read && inInbox(n));
    });
    ordinary.slice(0, Math.max(0, ordinary.length - NOTIF_CAP)).forEach(function (n) {
      dismissToast(n);
      forgetUndo(n.id);
      deleteStored(n.id);
      delete _expanded[n.id];
      NOTIF.log.splice(NOTIF.log.indexOf(n), 1);
    });
  }
  function attention(n) {
    return !n.archived && !n.dismissed && !n.read && (n.channel === 'toast' || n.channel === 'badge');
  }
  function notifUnread() { return NOTIF.log.filter(attention).length; }
  var storageRefresh;
  window.addEventListener('storage', function (event) {
    if (event.key === PREFS_KEY) {
      PREFS = clonePrefs(DEFAULT_PREFS);
      prefsLoad();
      var prefs = document.getElementById('notifPrefs');
      if (prefs && !prefs.hidden) renderPrefs();
      applyNoticePrefs();
      return;
    }
    if (!event.key || !event.key.startsWith(ENTRY_PREFIX)) return;
    var id = event.key.slice(ENTRY_PREFIX.length);
    var item = findN(id);
    try {
      var incoming = JSON.parse(event.newValue);
      if (validEntry(incoming, event.key)) {
        if (item) {
          // A local Undo must never overwrite a newer archive or restore in another tab.
          if (!!item.archived !== !!incoming.archived || !!item.dismissed !== !!incoming.dismissed) forgetUndo(id);
          Object.assign(item, incoming);
          if (item.archived || item.dismissed || item.read) dismissToast(item);
          else if (item._el) { syncPinButton(item); updateToastText(item); }
        } else NOTIF.log.push(incoming);
      } else if (item && event.newValue === null) {
        forgetUndo(id);
        dismissToast(item);
        NOTIF.log.splice(NOTIF.log.indexOf(item), 1);
        delete _expanded[id];
      }
      // A bulk action in another tab produces one storage event per record.
      if (!storageRefresh) storageRefresh = setTimeout(function () {
        storageRefresh = null;
        NOTIF.log.sort(function (a, b) { return a.ts - b.ts; });
        redrawNotices();
      }, 16);
    } catch (_) {}
  });
  function notifBadge() {
    var b = document.getElementById('notifCount');
    if (!b) return;
    var n = notifUnread();
    b.textContent = n > 99 ? '99+' : String(n);
    b.hidden = n === 0;
    var btn = document.getElementById('notifBtn');
    if (btn) {
      btn.classList.toggle('has-unread', n > 0);
      btn.setAttribute('aria-label', 'Notifications, ' + n + ' unread');
    }
    var count = document.getElementById('homeNoticeCount');
    if (count) { count.textContent = b.textContent; count.hidden = b.hidden; }
    var dock = document.getElementById('dockInbox');
    if (dock) dock.setAttribute('aria-label', 'Inbox, ' + n + ' unread');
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
    if (s < 15) return 'Just now';
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }
  var NOTICE_ICON = {
    info: 'M12 11v5m0-9h.01',
    ok: 'M7.5 12l3 3 6-6',
    warn: 'M10 4Q12 1 14 4L22 18Q23 21 20 21H4Q1 21 2 18zM12 9v5m0 3h.01',
    error: 'M9 9l6 6m0-6-6 6'
  };
  function noticeLevel(level) { return Object.prototype.hasOwnProperty.call(NOTICE_ICON, level) ? level : 'info'; }
  function notificationIcon(d) {
    return '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="' + d + '"/></svg>';
  }
  function levelIcon(level) {
    level = noticeLevel(level);
    return notificationIcon((level === 'warn' ? '' : 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 ') + NOTICE_ICON[level]);
  }
  function noticeRepo(spec, source) {
    // Keep only the folder name. Other notifications (system, app etc.) are device-wide.
    var scoped = ['git', 'sync', 'files', 'security', 'aider', 'live'].indexOf(source) >= 0;
    var path = spec.repo || (scoped && window.REPO_CACHE && window.REPO_CACHE.active);
    return path ? String(path).split(/[\\/]/).filter(Boolean).pop() || '' : '';
  }
  function notifTitle(entry) {
    var source = String(entry.source || entry.type || 'notice');
    var title = source === 'sync' ? 'GitHub sync' : source[0].toUpperCase() + source.slice(1);
    return title + (entry.repo ? ' · ' + entry.repo : '');
  }
  function noticeTime(entry, cls) {
    return '<time class="' + cls + '" data-ts="' + Number(entry.ts) + '" title="' +
      _attr(new Date(entry.ts).toLocaleString()) + '">' + relTime(entry.ts) + '</time>';
  }
  function syncPinButton(entry) {
    if (!entry._el) return;
    var pin = entry._el.querySelector('.ntoast-pin');
    pin.setAttribute('aria-pressed', String(!!entry.pinned));
    pin.title = entry.pinned ? 'Unpin' : 'Pin';
    pin.setAttribute('aria-label', pin.title);
    entry._el.classList.toggle('pinned', !!entry.pinned);
    entry._el._entryArm();
  }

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
    if (!el.isConnected || el._readPin || el._holding || el._focused || el._hovering) return;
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
    if (activeSwipe && activeSwipe.el === el) activeSwipe.cancel();
    if (el) { if (el._timer) clearTimeout(el._timer); if (el.parentNode) el.parentNode.remove(); entry._el = null; }
  }
  function updateToastText(entry) {
    var age = entry._el.querySelector('.ntoast-age');
    age.textContent = relTime(entry.ts);
    age.dataset.ts = entry.ts;
    age.title = new Date(entry.ts).toLocaleString();
    entry._el.querySelector('.ntoast-msg').innerHTML = toastBody(entry);
  }
  function showToast(entry, rule, override) {
    var wrap = document.getElementById('notifToasts');
    if (!wrap || panelOpen()) return;
    if (entry._el && entry._el.parentNode) { // coalesced: refresh in place
      updateToastText(entry);
      armToast(entry._el, entry, rule, override);
      return;
    }
    var el = document.createElement('div');
    el.className = 'ntoast n-' + entry.level + (entry.pinned ? ' pinned' : '');
    el.innerHTML =
      '<div class="ntoast-head">'
      + '<span class="ntoast-icon" aria-label="' + typeForLevel(entry.level) + '" role="img">' + levelIcon(entry.level) + '</span>'
      + '<span class="ntoast-src">' + _esc(notifTitle(entry)) + '</span>'
      + noticeTime(entry, 'ntoast-age')
      + '<button class="ntoast-pin">' + notificationIcon('M15 2l7 7m-2-2-5 6v4l-1 1-8-8 1-1h4l6-5M10 14l-8 8') + '</button>'
      + '<button class="ntoast-x" title="Close popup and keep in inbox" aria-label="Close popup">' + notificationIcon('M6 6l12 12M6 18L18 6') + '</button>'
      + '</div>'
      + '<div class="ntoast-msg" role="button" tabindex="0" aria-expanded="false" title="Expand or collapse">' + toastBody(entry) + '</div>' + LayaGuidance.markup(entry.msg,entry.copyStamp||'none');
    entry._el = el;
    el._entryArm = function () { armToast(el, entry, rule, override); };
    var slot = document.createElement('div');
    slot.className = 'n-slot';
    slot.appendChild(el);
    // Keep a held or keyboard-focused popup steady when the next notification arrives.
    function held(card) { return (activeSwipe && activeSwipe.el === card) || card.contains(document.activeElement); }
    var occupied = Array.prototype.filter.call(wrap.querySelectorAll('.ntoast'), held);
    var last = occupied[occupied.length - 1];
    wrap.insertBefore(slot, last ? last.parentNode.nextSibling : wrap.firstChild);
    syncPinButton(entry);
    var cards = Array.prototype.slice.call(wrap.querySelectorAll('.ntoast'));
    var space = Math.max(0, 3 - cards.filter(held).length);
    cards.filter(function (card) { return !held(card); }).slice(space).forEach(function (old) {
      var notice = NOTIF.log.find(function (n) { return n._el === old; });
      if (notice) dismissToast(notice);
    });
    function pause(event) {
      if (event.type === 'focusin') el._focused = true;
      else if (event.type === 'focusout') el._focused = el.contains(event.relatedTarget);
      else if (event.pointerType === 'mouse') el._hovering = event.type === 'pointerenter';
      el._entryArm();
    }
    ['focusin', 'focusout', 'pointerenter', 'pointerleave'].forEach(function (name) { el.addEventListener(name, pause); });
    el.querySelector('.ntoast-x').addEventListener('click', function (e) { e.stopPropagation(); dismissToast(entry); });
    el.querySelector('.ntoast-pin').addEventListener('click', function (e) {
      e.stopPropagation(); notifTogglePin(entry.id);
    });
    var body = el.querySelector('.ntoast-msg');
    var toggle = function () {
      var expand = !el.classList.contains('expanded');
      toastSetExpanded(el, entry, rule, override, expand);
      if (expand && !entry.read) { entry.read = true; notifSave(entry); redrawNotices(); }
    };
    // Click anywhere on the toast (header or body, but not the pin/dismiss
    // buttons) expands it and read-pins it; the body is also keyboard-focusable.
    el.addEventListener('click', function (e) {
      if (e.target.closest('.ntoast-pin, .ntoast-x, .la-guide')) return;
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
    var level = noticeLevel(spec.level);
    var type = spec.type || typeForLevel(level);
    if (TYPES.indexOf(type) < 0) type = 'info';
    var source = String(spec.source || '');
    var repo = noticeRepo(spec, source);
    var rule = PREFS.types[type] || DEFAULT_PREFS.types[type] || DEFAULT_PREFS.types.info;
    var copyStamp=LayaGuidance.stamp(spec.repo || window.REPO_CACHE?.active);
    var msg = String(spec.msg == null ? '' : spec.msg)
      .replace(/(https?:\/\/)[^/@\s]+@/g, '$1[redacted]@')
      .replace(/\b(?:gh[pousr]_|github_pat_|sk-or-v1-)[A-Za-z0-9_-]+/g, '[redacted]')
      .slice(0, 8000);

    var channel = spec.channel || rule.channel;            // per-type base…
    if (source && PREFS.mutedSources[source]) channel = chDemote(channel, 'silent'); // …minus muted source…
    if (PREFS.dnd) channel = chDemote(channel, 'badge');   // …minus Do Not Disturb (no popups, bell still counts)
    if (channel === 'off') return null;

    var isLong = msg.length > PREFS.longChars;

    if (PREFS.coalesce) { // collapse identical repeats within the window
      var now = Date.now();
      for (var i = NOTIF.log.length - 1; i >= 0 && i > NOTIF.log.length - 40; i--) {
        var e = NOTIF.log[i];
        if (!e.archived && !e.dismissed && e.copyStamp === copyStamp && e.msg === msg && e.type === type && e.source === source && (e.repo || '') === repo && (now - e.ts) < PREFS.coalesceWindow) {
          e.count = (e.count || 1) + 1; e.ts = now; e.read = false; e.long = isLong; e.channel = channel;
          notifSave(e);
          if (channel === 'toast' && (e._el || throttleOk())) showToast(e, rule, spec.ttl);
          redrawNotices();
          return e.id;
        }
      }
    }

    if (channel === 'toast' && !throttleOk()) channel = 'badge'; // throttle overflow → bell count

    var entry = {
      id: (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2)), ts: Date.now(), level: level, type: type, source: source, repo: repo,
      msg: msg, copyStamp:copyStamp, count: 1, read: false, pinned: !!spec.pinned, channel: channel, long: isLong
    };
    NOTIF.log.push(entry);
    notifTrim(); notifSave(entry);
    if (channel === 'toast') showToast(entry, rule, spec.ttl);
    redrawNotices();
    return entry.id;
  }

  // The overview shows the three most recent inbox items. The centre independently
  // supports filters, pinning and older items; both use the same keyboard and gesture path.
  var _expanded = {};
  function panelOpen() { var p = document.getElementById('notifPanel'); return !!p && p.hidden === false; }
  function inList(n) { return n.channel === 'toast' || n.channel === 'badge' || n.channel === 'silent'; }
  function inInbox(n) { return inList(n) && !n.archived && !n.dismissed; }
  function noticeRow(n) {
    var cnt = n.count > 1 ? '<span class="notif-cnt">×' + Number(n.count) + '</span>' : '';
    var open = !!_expanded[n.id];
    var action = n.archived || n.dismissed ? 'restore' : 'archive';
    var status = [n.archived ? 'Archived' : n.dismissed ? 'Cleared' : '', n.pinned ? 'Pinned' : '', n.read ? 'Read' : 'Unread',
      n.channel === 'silent' || n.channel === 'log' ? n.channel : ''].filter(Boolean).join(' · ');
    var title = notifTitle(n);
    return '<div class="n-slot"><article class="notif-item n-' + noticeLevel(n.level) +
      (n.read ? '' : ' unread') + (n.pinned ? ' pinned' : '') + (open ? ' expanded' : '') + '" data-nid="' + _attr(n.id) + '">'
      + '<span class="notif-icon" aria-hidden="true">' + levelIcon(n.level) + '</span>'
      + '<button type="button" class="notif-main" data-note-action="toggle" aria-expanded="' + open + '">'
      + '<span class="notif-head"><span class="n-sr">' + typeForLevel(n.level) + ' · ' + _esc(status) + ' · </span>'
      + '<span class="notif-src">' + _esc(title) + '</span>' + cnt + noticeTime(n, 'notif-age') + '</span>'
      + '<span class="notif-msg">' + _esc(n.msg) + '</span>'
      + (open ? '<span class="notif-meta">' + _esc([title, n.type, status, new Date(n.ts).toLocaleString()].join(' · ')) + '</span>' : '')
      + '</button>'
      + '<button type="button" class="n-primary" data-note-action="' + action + '">' + (action === 'archive' ? 'Archive' : 'Restore') + '</button>'
      + LayaGuidance.markup(n.msg,n.copyStamp||'none')
      + (open ? '<div class="notif-row-controls">'
        + '<button type="button" class="notif-pin" data-note-action="pin">' + (n.pinned ? 'Unpin' : 'Pin') + '</button>'
        + '<button type="button" data-note-action="copy">Copy</button>'
        + '<button type="button" class="notif-del" data-note-action="delete">Delete</button></div>' : '')
      + '</article></div>';
  }
  function renderNoticeRows(list, items, emptyMessage) {
    var focused = document.activeElement;
    var focusedRow = list.contains(focused) && focused.closest('[data-nid]');
    var focusedId = focusedRow && focusedRow.dataset.nid;
    var focusAction = focusedRow && focused.dataset.noteAction;
    var nextFocus;
    list.innerHTML = items.length ? items.map(noticeRow).join('') : '<div class="notif-empty">' + emptyMessage + '</div>';
    list.querySelectorAll('.notif-item').forEach(function (it) {
      var id = it.dataset.nid;
      it.addEventListener('click', function (e) {
        if(e.target.closest('.la-guide'))return;
        var button = e.target.closest('button');
        var action = button && button.dataset.noteAction;
        var notice = findN(id);
        if (!notice) return;
        if (action === 'delete') confirmNoticeDelete(id);
        else if (action === 'pin') notifTogglePin(id);
        else if (action === 'archive') notifArchive(id);
        else if (action === 'restore') notifRestore(id);
        else if (action === 'copy') {
          if (navigator.clipboard) navigator.clipboard.writeText(notice.msg).then(function () {
            button.textContent = 'Copied';
          }).catch(function () { copyFallback(notice); });
          else copyFallback(notice);
        } else {
          if (_expanded[id]) delete _expanded[id]; else _expanded[id] = true;
          if (!notice.read) notifMarkRead(id); else notifRender();
        }
      });
      if (id === focusedId) nextFocus = it.querySelector('[data-note-action="' + focusAction + '"]') || it.querySelector('.notif-main');
      wireNotifSwipe(it, id);
    });
    if (focusedId) {
      nextFocus = nextFocus || list.querySelector('.notif-main') ||
        document.getElementById(panelOpen() ? 'notifClose' : 'homeNoticeAll');
      if (nextFocus) nextFocus.focus({preventScroll: true});
    }
  }
  function notifRender() {
    // Replacing a row mid-gesture would disconnect the pointer's capture target.
    if (activeSwipe && activeSwipe.el.classList.contains('notif-item')) {
      pendingNoticeRender = true;
      return;
    }
    pendingNoticeRender = false;
    var home = document.getElementById('homeNoticeList');
    // Reverse first so consecutive events within the same millisecond show newest first.
    var inbox = NOTIF.log.filter(inInbox).reverse().sort(function (a,b) { return b.ts - a.ts; });
    if (home) {
      renderNoticeRows(home, inbox.slice(0, 3), levelIcon('ok') + '<strong>All caught up</strong><span>Try a test notification to check your controls.</span>');
      var hint = document.getElementById('homeNoticeHint');
      if (hint) {
        var left = PREFS.swipeLeft, right = PREFS.swipeRight;
        var labels = {clear:'clear', read:'mark read', archive:'archive', delete:'confirm delete'};
        hint.textContent = !inbox.length ? '' : !PREFS.swipeEnabled ? 'Swipes off' :
          left === right ? 'Swipe to ' + labels[left] : 'Left to ' + labels[left] + ' · Right to ' + labels[right];
        if (PREFS.dnd) hint.textContent = 'Do Not Disturb is on';
      }
    }
    var list = document.getElementById('notifPanelList');
    if (!list || !panelOpen()) return;
    var filter = list.dataset.filter || 'all';
    if (!notifLogEnabled() && (filter === 'history' || filter === 'archived')) filter = 'all';
    var items = NOTIF.log.filter(function (n) {
      if (sourceFilter && n.source !== sourceFilter) return false;
      if (searchText && (n.msg + ' ' + n.source + ' ' + n.type + ' ' + (n.repo || '')).toLowerCase().indexOf(searchText) < 0) return false;
      if (filter === 'history') return true;
      if (filter === 'archived') return !!n.archived;
      if (!inInbox(n)) return false;
      if (filter === 'unread') return !n.read || !!_expanded[n.id];
      return filter === 'all' || n.type === filter;
    });
    items.reverse().sort(function (a, b) { if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1; return b.ts - a.ts; });
    renderNoticeRows(list, items, searchText || sourceFilter ? 'No matching notifications.' : filter === 'archived' ? 'Nothing archived yet.' : 'No notifications here.');
    var mark = document.getElementById('notifMarkRead'), clear = document.getElementById('notifClearRead');
    if (mark) mark.disabled = !inbox.some(function (n) { return !n.read; });
    if (clear) clear.disabled = !inbox.some(function (n) { return n.read && !n.pinned; });
  }
  function copyFallback(notice) { window.prompt('Copy notification details', notice.msg); }
  function findN(id) { return NOTIF.log.find(function (x) { return x.id === id; }); }
  function redrawNotices() { notifBadge(); updateUndo(); notifRender(); }
  function notifMarkRead(id) {
    var n = findN(id);
    if (n && !n.read) { n.read = true; dismissToast(n); notifSave(n); redrawNotices(); }
  }
  function notifMarkAllRead() {
    NOTIF.log.filter(function (n) { return inInbox(n) && !n.read; })
      .forEach(function (n) { n.read = true; dismissToast(n); notifSave(n); });
    _expanded = {};
    redrawNotices();
    noticeFeedback('All notifications marked read');
  }
  function notifTogglePin(id) {
    var n = findN(id);
    if (n) { n.pinned = !n.pinned; syncPinButton(n); notifSave(n); notifRender(); }
  }
  function confirmNoticeDelete(id) {
    if (!findN(id)) return;
    lkConfirm({heading: 'Delete notification?', confirmLabel: 'Delete', danger: true,
      detail: 'This permanently removes the notification from this browser, including its history.',
      onConfirm: function () { notifDelete(id); }});
  }
  function notifDelete(id) {
    var n = findN(id);
    if (n) { dismissToast(n); NOTIF.log.splice(NOTIF.log.indexOf(n), 1); deleteStored(id); delete _expanded[id]; forgetUndo(id); }
    redrawNotices();
  }
  function updateUndo() {
    ['notifUndo', 'homeNoticeUndo', 'nSnackUndo'].forEach(function (id) {
      var button = document.getElementById(id);
      if (!button) return;
      button.hidden = !undoStack.length;
      button.textContent = undoStack.length > 1 ? 'Undo (' + undoStack.length + ')' : 'Undo';
    });
    var hint = document.getElementById('homeNoticeHint');
    if (hint) hint.hidden = !!undoStack.length;
  }
  function closeSnack() {
    clearTimeout(snackTimer);
    var snack = document.getElementById('nSnack');
    if (snack) snack.hidden = true;
  }
  function noticeFeedback(message) {
    var snack = document.getElementById('nSnack');
    if (!snack) return;
    if (panelOpen()) {
      var live = document.getElementById('nPanelStatus');
      if (live) live.textContent = message;
      return;
    }
    closeSnack();
    snack.querySelector('span').textContent = message;
    snack.hidden = false;
    snackTimer = setTimeout(function () { if (!snack.contains(document.activeElement)) closeSnack(); }, 6500);
  }
  function forgetUndo(id) {
    undoStack = undoStack.map(function (group) {
      return group.filter(function (old) { return old.id !== id; });
    }).filter(function (group) { return group.length > 0; });
  }
  function changeNotices(entries, changes) {
    if (!entries.length) return;
    undoStack.push(entries.map(function (n) { return {id: n.id, archived: !!n.archived, dismissed: !!n.dismissed}; }));
    if (undoStack.length > 25) undoStack.shift();
    entries.forEach(function (n) { Object.assign(n, changes); delete _expanded[n.id]; dismissToast(n); notifSave(n); });
    redrawNotices();
    var subject = entries.length === 1 ? 'Notification' : entries.length + ' notifications';
    noticeFeedback(subject + (changes.archived ? ' archived' : changes.dismissed ? ' cleared' : ' restored'));
  }
  function undoNoticeChange() {
    var group = undoStack.pop();
    if (!group) return;
    group.forEach(function (old) {
      var n = findN(old.id);
      if (n) { n.archived = old.archived; n.dismissed = old.dismissed; notifSave(n); }
    });
    redrawNotices();
    noticeFeedback('Change undone');
  }
  function notifClearRead() {
    changeNotices(NOTIF.log.filter(function (n) {
      return inInbox(n) && n.read && !n.pinned;
    }), {dismissed: true});
  }
  function notifDismiss(id) {
    var n = findN(id); if (n && !n.dismissed) changeNotices([n], {dismissed: true});
  }
  function notifArchive(id) {
    var n = findN(id); if (n && !n.archived) changeNotices([n], {archived: true, dismissed: false});
  }
  function notifRestore(id) {
    var n = findN(id); if (n && (n.dismissed || n.archived)) changeNotices([n], {archived: false, dismissed: false});
  }
  function notifSwipeAction(id, act) {
    if (act === 'read') notifMarkRead(id);
    else if (act === 'archive') notifArchive(id);
    else if (act === 'restore') notifRestore(id);
    else if (act === 'delete') confirmNoticeDelete(id);
    else notifDismiss(id);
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

  // Popup and list use the same gesture. Capture the card immediately so touching
  // a child label cannot transfer implicit touch capture halfway through a drag.
  function wireSwipeGesture(el, actionFor, onFire) {
    var suppressClick = false;
    // Prevent a recognised horizontal flick from consuming the next tap as a
    // scroll stop (e.g. tapping Undo immediately). Leave vertical gestures alone.
    el.addEventListener('touchmove', function (e) {
      if (e.cancelable && e.touches.length === 1 && el.classList.contains('swiping')) e.preventDefault();
    }, {passive: false});
    el.addEventListener('click', function (e) {
      if (!suppressClick || e.detail === 0) return; // keyboard activation is independent
      suppressClick = false;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    el.addEventListener('pointerdown', function (e) {
      if (activeSwipe || e.isPrimary === false || e.button !== 0) return;
      suppressClick = false;
      var main = e.target.closest('.notif-main');
      var control = !main && e.target.closest('button,a');
      var capture = main || el;
      var slot = el.parentNode;
      var threshold = Math.max(56, Math.min(82, Math.round(el.offsetWidth * 0.20)));
      var id = e.pointerId, x0 = e.clientX, y0 = e.clientY, axis = '';
      activeSwipe = {el: el, cancel: cancel};
      if (el._entryArm) { el._holding = true; el._entryArm(); }
      // Keep native button clicks, and let touch-action:pan-y handle scrolling.
      if (!control) {
        try { capture.setPointerCapture(id); } catch (_) {}
      }
      // Also handle a mouse released outside the card if capture is unavailable.
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', release, true);
      window.addEventListener('pointercancel', release, true);
      window.addEventListener('pointerdown', cancel, true);
      window.addEventListener('blur', cancel);
      document.addEventListener('visibilitychange', cancel);
      el.addEventListener('lostpointercapture', lost);

      function decide(dx, dy) {
        if (axis || Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
        suppressClick = true;
      }
      function move(ev) {
        if (ev.pointerId !== id) return;
        var dx = ev.clientX - x0;
        decide(dx, ev.clientY - y0);
        if (control || !PREFS.swipeEnabled || axis !== 'x') return;
        if (ev.cancelable) ev.preventDefault();
        el.style.transition = 'none';
        el.classList.add('swiping');
        var dist = Math.min(Math.abs(dx), el.offsetWidth * 0.8);
        el.style.transform = 'translateX(' + (dx < 0 ? -dist : dist) + 'px)';
        var action = actionFor(dx < 0 ? 'left' : 'right');
        slot.dataset.outcome = {clear:'Clear', archive:'Archive', read:'Read', delete:'Delete?', dismiss:'Close', restore:'Restore'}[action];
        slot.classList.toggle('n-left', dx < 0);
        slot.classList.toggle('n-ready', dist >= threshold);
        slot.classList.toggle('n-delete', action === 'delete');
      }
      function lost(ev) {
        // lostpointercapture bubbles from descendants, even during a valid transfer.
        if (ev.target === capture && ev.pointerId === id) cancel();
      }
      function cancel() { suppressClick = true; finish(null); }
      function release(ev) {
        if (ev.pointerId !== id) return;
        if (ev.type !== 'pointerup') { cancel(); return; }
        // Use the release coordinate even if a fast flick skipped pointermove.
        var dx = ev.clientX - x0, dy = ev.clientY - y0;
        decide(dx, dy);
        var fire = PREFS.swipeEnabled && !control && axis === 'x' && Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.2;
        finish(fire ? (dx < 0 ? 'left' : 'right') : null);
      }
      function finish(dir) {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', release, true);
        window.removeEventListener('pointercancel', release, true);
        window.removeEventListener('pointerdown', cancel, true);
        window.removeEventListener('blur', cancel);
        document.removeEventListener('visibilitychange', cancel);
        el.removeEventListener('lostpointercapture', lost);
        activeSwipe = null;
        try { if (capture.hasPointerCapture(id)) capture.releasePointerCapture(id); } catch (_) {}
        if (el._entryArm) { el._holding = false; el._entryArm(); }
        el.classList.remove('swiping');
        delete slot.dataset.outcome;
        slot.classList.remove('n-ready', 'n-left', 'n-delete');
        el.style.transition = 'transform .15s ease, opacity .15s ease';
        el.style.transform = ''; el.style.opacity = '';
        // Commit on release. Only the chosen action can remove a card. For
        // example, marking an already-read row must leave it fully visible.
        if (dir && el.isConnected) onFire(actionFor(dir));
        if (pendingNoticeRender) setTimeout(function () {
          if (pendingNoticeRender) notifRender();
        }, 0);
      }
    });
  }
  function wireNotifSwipe(item, id) {
    wireSwipeGesture(item, function (dir) {
      var n = findN(id);
      if (n && (n.archived || n.dismissed)) return 'restore';
      return (dir === 'left' ? PREFS.swipeLeft : PREFS.swipeRight) || 'archive';
    }, function (action) { notifSwipeAction(id, action); });
  }
  function wireToastSwipe(el, entry) {
    wireSwipeGesture(el, function (dir) {
      return (dir === 'left' ? PREFS.toastSwipeLeft : PREFS.toastSwipeRight) || 'dismiss';
    }, function (action) { toastSwipeAction(entry, action); });
  }
  function toastSwipeAction(entry, act) {
    if (act === 'delete') { confirmNoticeDelete(entry.id); return; }
    dismissToast(entry);
    if (act === 'read') notifMarkRead(entry.id);
    else if (act === 'archive') notifArchive(entry.id);
    // 'dismiss' = popup closed only; the entry's status is untouched (still in the list/log)
  }

  var _notifRelease = null;
  function notifTogglePanel(open) {
    if (activeSwipe) activeSwipe.cancel();
    var p = document.getElementById('notifPanel'), sc = document.getElementById('notifScrim');
    if (!p) return;
    var show = open === undefined ? p.hidden : open;
    p.hidden = !show; if (sc) sc.hidden = !show;
    var bell = document.getElementById('notifBtn');
    if (bell) bell.setAttribute('aria-expanded', String(show));
    var dock = document.getElementById('dockInbox');
    if (dock) dock.setAttribute('aria-expanded', String(show));
    if (show) {
      closeSnack();
      NOTIF.log.forEach(dismissToast);
      storageWarning();
      notifRender();
      if (!_notifRelease) _notifRelease = trapFocus(p);
    } else {
      _expanded = {};
      notifPrefsToggle(false);
      notifRender();
      if (_notifRelease) { _notifRelease(); _notifRelease = null; }
    }
  }

  // ---- notification preferences (the per-type / per-condition controls) -----
  function notifPrefsToggle(open) {
    var pp = document.getElementById('notifPrefs'); if (!pp) return;
    var show = open === undefined ? pp.hidden : open;
    pp.hidden = !show;
    pp.parentElement.classList.toggle('settings-open', show);
    if (show) {
      renderPrefs();
      document.getElementById('notifPrefsClose').focus();
    } else if (panelOpen()) document.getElementById('notifPrefsBtn').focus();
  }
  function applyNoticePrefs() {
    NOTIF.log.forEach(function (n) {
      if (PREFS.dnd || PREFS.mutedSources[n.source] || (PREFS.types[n.type] || PREFS.types.info).channel !== 'toast') dismissToast(n);
    });
    document.body.classList.toggle('notice-no-swipe', !PREFS.swipeEnabled);
    redrawNotices();
  }
  function renderPrefs() {
    var el = document.getElementById('notifPrefsBody'); if (!el) return;
    function options(values, selected) {
      return Object.keys(values).map(function (k) {
        return '<option value="' + k + '"' + (k === selected ? ' selected' : '') + '>' + values[k] + '</option>';
      }).join('');
    }
    function check(id, key, text) {
      return '<label class="np-row"><input type="checkbox" id="' + id + '"' + (PREFS[key] ? ' checked' : '') + '>' + text + '</label>';
    }
    function number(id, title, min, step, value) {
      return '<label class="np-row">' + title + '<input type="number" id="' + id + '" min="' + min + '" step="' + step + '" value="' + Number(value) + '"></label>';
    }
    function direction(label, id, key, popup) {
      var actions = popup ? {dismiss: 'Close popup'} : {clear: 'Clear'};
      return '<label>' + label + '<select id="' + id + '">' + options(Object.assign(actions,
        {read: 'Mark read', archive: 'Archive', delete: 'Ask to delete'}), PREFS[key]) + '</select></label>';
    }
    var typeRows = TYPES.map(function (t) {
      var r = PREFS.types[t];
      return '<div class="np-type" data-type="' + t + '"><strong>' + t + '</strong>'
        + '<select class="np-ch" aria-label="' + t + ' channel">' + options({off: 'Off', log: 'Log', silent: 'Silent', badge: 'Badge', toast: 'Popup'}, r.channel) + '</select>'
        + '<label><input type="checkbox" class="np-persist" aria-label="Keep ' + t + ' popup"' + (r.persist ? ' checked' : '') + '></label>'
        + '<input type="number" class="np-ttl" aria-label="' + t + ' duration in seconds" min="0.5" step="0.1" value="' + ((r.ttl || 4800) / 1000) + '"></div>';
    }).join('');
    var srcRows = SOURCES.map(function (s) {
      return '<label class="np-src"><input type="checkbox" class="np-mute" data-src="' + s + '"' + (PREFS.mutedSources[s] ? ' checked' : '') + '> ' + s + '</label>';
    }).join('');
    el.innerHTML = '<div class="np-global">'
      + check('np-dnd', 'dnd', 'Do Not Disturb')
      + '<p>Silence popups while keeping the bell count.</p>'
      + check('np-enabled', 'swipeEnabled', 'Allow notification swipes')
      + '<fieldset id="np-directions"' + (!PREFS.swipeEnabled ? ' disabled' : '') + '>'
      + direction('Inbox · left', 'np-swl', 'swipeLeft') + direction('Inbox · right', 'np-swr', 'swipeRight')
      + direction('Popup · left', 'np-tswl', 'toastSwipeLeft', true) + direction('Popup · right', 'np-tswr', 'toastSwipeRight', true)
      + '</fieldset>'
      + '<p>Close keeps the message in your inbox. Clear hides it in history. Archive moves it to the archive. Swipe a hidden message to restore it.</p>'
      + '<h3>Delivery</h3>'
      + '<label class="np-row">Preset <select id="np-preset"><option value="">Custom</option><option value="errors">Errors only</option><option value="balanced">Balanced</option><option value="verbose">Verbose</option></select></label>'
      + '<div class="np-type"><span>Type</span><span>Channel</span><span>Keep</span><span>Sec</span></div>' + typeRows
      + '<p>Keep holds a popup until you close it. Badge skips popups. Silent skips the bell count too. Log only saves to history. Off ignores the event.</p>'
      + '<h3>Timing</h3>'
      + check('np-coalesce', 'coalesce', 'Group repeated messages') + number('np-cw', 'Group within (seconds)', 0, 0.5, PREFS.coalesceWindow / 1000)
      + check('np-longp', 'longPersist', 'Keep long messages open') + number('np-lc', 'Longer than (characters)', 20, 10, PREFS.longChars)
      + number('np-tmax', 'Maximum popups', 1, 1, PREFS.throttleMax) + number('np-tw', 'Per interval (seconds)', 1, 0.5, PREFS.throttleWindow / 1000)
      + '<h3>Mute by source</h3><div class="np-srcs">' + srcRows + '</div>'
      + '<div class="np-actions"><button class="clink" id="np-reset">Reset notification settings</button></div></div>';
    wirePrefs();
  }
  function wirePrefs() {
    var body = document.getElementById('notifPrefsBody'); if (!body) return;
    function save() { prefsSave(); applyNoticePrefs(); }
    body.querySelector('#np-preset').onchange = function () {
      if (!this.value) return;
      PREFS.types = clonePrefs(DEFAULT_PREFS.types);
      if (this.value === 'errors') TYPES.forEach(function (t) { if (t !== 'error') PREFS.types[t].channel = 'log'; });
      if (this.value === 'verbose') TYPES.forEach(function (t) { PREFS.types[t].channel = 'toast'; });
      if (this.value === 'balanced') PREFS.types.info.channel = 'silent';
      save(); renderPrefs();
    };
    body.querySelectorAll('[data-type]').forEach(function (tr) {
      var t = tr.getAttribute('data-type'), r = PREFS.types[t];
      tr.querySelector('.np-ch').addEventListener('change', function () { r.channel = this.value; save(); });
      tr.querySelector('.np-persist').addEventListener('change', function () { r.persist = this.checked; save(); });
      tr.querySelector('.np-ttl').addEventListener('change', function () { r.ttl = Math.max(500, Math.round((+this.value || 4.8) * 1000)); save(); });
    });
    body.querySelectorAll('.np-mute').forEach(function (c) {
      c.addEventListener('change', function () { var s = c.getAttribute('data-src'); if (c.checked) PREFS.mutedSources[s] = true; else delete PREFS.mutedSources[s]; save(); });
    });
    var bind = function (id, key, num, scale) { var e = document.getElementById(id); if (e) e.addEventListener('change', function () { PREFS[key] = num ? Math.round(Math.max(+this.min || 0, +this.value || 0) * (scale || 1)) : this.checked; save(); }); };
    bind('np-enabled', 'swipeEnabled');
    body.querySelector('#np-enabled').addEventListener('change', function () {
      body.querySelector('#np-directions').disabled = !PREFS.swipeEnabled;
    });
    bind('np-dnd', 'dnd'); bind('np-coalesce', 'coalesce'); bind('np-cw', 'coalesceWindow', 1, 1000);
    bind('np-longp', 'longPersist'); bind('np-lc', 'longChars', 1); bind('np-tmax', 'throttleMax', 1); bind('np-tw', 'throttleWindow', 1, 1000);
    var swl = document.getElementById('np-swl'); if (swl) swl.addEventListener('change', function () { PREFS.swipeLeft = this.value; save(); });
    var swr = document.getElementById('np-swr'); if (swr) swr.addEventListener('change', function () { PREFS.swipeRight = this.value; save(); });
    var tswl = document.getElementById('np-tswl'); if (tswl) tswl.addEventListener('change', function () { PREFS.toastSwipeLeft = this.value; save(); });
    var tswr = document.getElementById('np-tswr'); if (tswr) tswr.addEventListener('change', function () { PREFS.toastSwipeRight = this.value; save(); });
    var rb = document.getElementById('np-reset'); if (rb) rb.addEventListener('click', function () { prefsReset(); renderPrefs(); applyNoticePrefs(); });
  }

  function notifTest() {
    notifTogglePanel(false);
    var spec = {level: 'info', source: 'app', channel: 'toast', ttl: 12000,
      msg: 'Test notification. Close this popup to keep the message in your inbox.'};
    if (PREFS.swipeEnabled && PREFS.toastSwipeRight === 'dismiss' && PREFS.toastSwipeLeft === 'dismiss') {
      spec.msg = 'Test notification. Swipe this popup or tap × to close it.';
    }
    var n = findN(notify(spec));
    if (n && !n._el) noticeFeedback(PREFS.dnd ? 'Test added · Do Not Disturb is on' :
      PREFS.mutedSources.app ? 'Test added · app alerts muted' : 'Test added · popup limit reached');
  }
  function mountNotices() {
    var home = document.getElementById('homeNotices');
    if (home) {
      home.innerHTML = '<div class="n-home-title"><h2>Notifications <span id="homeNoticeCount" hidden></span></h2>'
        + '<button id="homeNoticeTest" title="Generate a test notification">' + notificationIcon('M5 12h14M12 5v14') + ' Test</button></div>'
        + '<div id="homeNoticeList"></div><div class="n-home-footer">'
        + '<button id="homeNoticeAll">View all</button><span id="homeNoticeHint"></span>'
        + '<button id="homeNoticeUndo" hidden>Undo</button></div>';
    }
    var panel = document.getElementById('notifPanel');
    if (!panel) return;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    var filter = document.getElementById('notifFilter');
    var source = document.getElementById('notifSource');
    var choices = document.createElement('div');
    choices.className = 'n-filters';
    choices.appendChild(filter);
    choices.appendChild(source);
    panel.querySelector('.notif-search').after(choices);
    Array.prototype.forEach.call(filter.options, function (o) {
      o.textContent = o.value === 'all' ? 'Inbox' : o.value === 'archived' ? 'Archive' :
        o.textContent[0].toUpperCase() + o.textContent.slice(1);
    });
    var prefs = document.getElementById('notifPrefsBtn');
    prefs.innerHTML = notificationIcon('M4 5h11m4 0h1M4 12h1m4 0h11M4 19h9m4 0h3 M15 3h4v4h-4zM5 10h4v4H5zM13 17h4v4h-4z');
    document.getElementById('notifMarkRead').textContent = 'Mark all read';
    document.getElementById('notifClearRead').textContent = 'Clear read';
    panel.insertAdjacentHTML('beforeend', '<div class="n-sr" id="nPanelStatus" role="status"></div>');
    var snack = document.createElement('div');
    snack.id = 'nSnack';
    snack.hidden = true;
    snack.innerHTML = '<span role="status"></span><button id="nSnackUndo">Undo</button><button id="nSnackClose" aria-label="Close message">' + notificationIcon('M6 6l12 12M6 18L18 6') + '</button>';
    document.body.appendChild(snack);
    document.getElementById('nSnackUndo').onclick = undoNoticeChange;
    document.getElementById('nSnackClose').onclick = closeSnack;
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !document.getElementById('notifPrefs').hidden) {
        e.preventDefault(); e.stopPropagation(); notifPrefsToggle(false);
      }
    });
    setInterval(function () {
      if (document.hidden) return;
      document.querySelectorAll('.notif-age[data-ts],.ntoast-age[data-ts]').forEach(function (t) {
        var next = relTime(Number(t.dataset.ts));
        if (t.textContent !== next) t.textContent = next;
      });
    }, 15000);
  }
  function notifInit() {
    mountNotices();
    // Keep a popup from reappearing between pointerdown on a form button
    // and the click, when the text field loses focus and the keyboard closes.
    var editingTimer;
    var textField = 'textarea,input:not([type=checkbox],[type=radio],[type=button],[type=range])';
    document.addEventListener('focusin', function (event) {
      if (!event.target.matches(textField)) return;
      clearTimeout(editingTimer);
      document.body.classList.add('notice-editing');
    });
    document.addEventListener('focusout', function (event) {
      if (!event.target.matches(textField)) return;
      clearTimeout(editingTimer);
      editingTimer = setTimeout(function () { document.body.classList.remove('notice-editing'); }, 250);
    });
    prefsLoad(); notifLoad(); applyNoticePrefs();

    var on = function (id, ev, fn) { var e = document.getElementById(id); if (e) e.addEventListener(ev, fn); };
    on('homeNoticeAll', 'click', function () {
      searchText = sourceFilter = '';
      document.getElementById('notifSource').value = document.getElementById('notifSearch').value = '';
      document.getElementById('notifFilter').value = 'all';
      document.getElementById('notifPanelList').setAttribute('data-filter', 'all');
      notifTogglePanel(true);
    });
    on('homeNoticeTest', 'click', notifTest);
    on('homeNoticeUndo', 'click', undoNoticeChange);
    on('notifBtn', 'click', function () { notifTogglePanel(); });
    on('notifScrim', 'click', function () { notifTogglePanel(false); });
    on('notifClose', 'click', function () { notifTogglePanel(false); });
    on('notifMarkRead', 'click', notifMarkAllRead);
    on('notifClearRead', 'click', notifClearRead);
    on('notifUndo', 'click', undoNoticeChange);
    on('notifSearch', 'input', function () { searchText = this.value.trim().toLowerCase(); notifRender(); });
    var sources = document.getElementById('notifSource');
    if (sources) SOURCES.forEach(function (source) {
      var option = document.createElement('option'); option.value = option.textContent = source; sources.appendChild(option);
    });
    on('notifSource', 'change', function () { sourceFilter = this.value; notifRender(); });
    on('devApiClear', 'click', lkApiLogClear);
    on('notifPrefsBtn', 'click', function () { notifPrefsToggle(); });
    on('notifPrefsClose', 'click', function () { notifPrefsToggle(false); });
    on('notifFilter', 'change', function () { var l = document.getElementById('notifPanelList'); if (l) { _expanded = {}; l.setAttribute('data-filter', this.value); notifRender(); } });
    window.addEventListener('error', function (e) {
      try { notify({ msg: 'JS error: ' + (e.message || 'unknown'), level: 'error', type: 'system', source: 'app' }); } catch (_) {}
    });
    window.addEventListener('unhandledrejection', function (e) {
      try { notify({ msg: 'Promise rejection: ' + ((e.reason && e.reason.message) || e.reason || 'unknown'), level: 'error', type: 'system', source: 'app' }); } catch (_) {}
    });
  }

  window.notifTest = notifTest;
  window.notifRender = redrawNotices;

  // ---- one fetch wrapper ----------------------------------------------------
  // lkApi('git/commit', { message }, { source:'git', method:'POST' }) -> json|null
  function lkApi(path, body, opts) {
    opts = opts || {};
    var method = opts.method || (body === undefined ? 'GET' : 'POST');
    var init = { method: method, cache: 'no-store' };
    if (method !== 'GET') { init.headers = { 'Content-Type': 'application/json' }; init.body = JSON.stringify(body || {}); }
    var url = path.charAt(0) === '/' ? path : '/api/' + path;
    var src = opts.source || '';
    const kind=path.split('/')[0],label=({sync:'Git sync',git:'Git operation',files:'File operation',scan:'Scanning files',repo:'Repository change',system:'System operation'})[kind];
    const task=label&&!opts.quiet&&window.LayaActivity?.start(label,{page:true,type:label,recover:method==='POST'&&/^(git|sync)\/(apply|commit|push|pull|merge|stage|unstage|github-clone)$/.test(path)});
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if(task)task.finish(res.ok&&j.ok!==false?'Completed':'Failed');
        if (res.status === 423) { notify({ msg: 'locked — aider is running', level: 'warn', source: src }); return null; }
        if (!res.ok || j.ok === false) {
          if (!opts.quiet) notify({ msg: 'failed: ' + (j.error || j.reason || j.output || res.status), level: 'error', source: src });
          return opts.returnError ? j : null;
        }
        return j;
      });
    }).catch(function () { if(task)task.finish(task.recover?'Unknown':'Failed');if (!opts.quiet) notify({ msg: 'server error', level: 'error', source: src }); return null; });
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
      // The delete confirmation owns Tab until it closes.
      if (container.id === 'notifPanel' && document.querySelector('.lk-confirm-ov')) return;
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
    var pointer = null, sx = 0, x = 0;
    function mx() { return Math.max(1, track.clientWidth - knob.offsetWidth - 8); }
    function setX(v) { x = Math.max(0, Math.min(mx(), v)); knob.style.transform = 'translateX(' + x + 'px)'; var p = x / mx(); if (hint) hint.style.opacity = String(1 - p); track.style.setProperty('--p', p.toFixed(3)); }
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
      if (x >= mx() * 0.92) { setX(mx()); onConfirm(); } else reset();
    });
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
    function onKey(e) {
      if (e.key === 'Escape') close();
      // Let focused buttons handle Enter natively, including Cancel.
      else if (e.key === 'Enter' && e.target === inp && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    }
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

  // ---- expose ---------------------------------------------------------------
  window.notify = notify;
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
