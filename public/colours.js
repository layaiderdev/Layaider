// Shared colour registry, applied synchronously before first paint. Only the
// allowlisted colour properties in palette.js are ever set by a preference.
(function () {
  'use strict';

  const palette = window.HARBOUR_PALETTE;
  const keys = Object.keys(palette);
  const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
  const isMap = obj => obj && typeof obj === 'object' && !Array.isArray(obj);
  const isHex = v => typeof v === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v);
  const esc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const presets = {harbour: 'Harbour', dark: 'Dark', paper: 'Paper', midnight: 'Midnight', ember: 'Ember', meadow: 'Meadow'};
  const isPreset = value => typeof value === 'string' && own(presets,value);
  const groups = [...new Set(keys.map(k => palette[k][0]))];
  const storeKey = 'layaider_theme_v2';
  const label = k => palette[k][1];
  const base = (k, preset) => palette[k][Object.keys(presets).indexOf(preset) + 2];
  const empty = preset => ({preset, overrides: {}});
  const $ = id => document.getElementById(id);
  const system=window.matchMedia('(prefers-color-scheme: dark)');
  const desktopDefault=document.documentElement.hasAttribute('data-desktop')||/Windows/i.test(navigator.userAgent);
  const systemTheme=()=>empty(system.matches?'dark':'harbour');
  let followSystem=false;
  let state = empty(desktopDefault?'dark':'harbour'), colours = {}, saved = true, initialNote = '';
  let undo = [], redo = [], editor, picker, editing, picked = [], group = '', search = '', tab;
  let lastFocus, named = [], operation = 0;

  // A preset can link a role to a shared colour. An explicit colour detaches it.
  // Never allow an imported value to create a link or alter an unrelated property.
  function resolve(k, data, depth = 0) {
    const value = data.overrides[k] || base(k, data.preset);
    if (isHex(value)) return value.toLowerCase();
    if (!own(palette, value) || depth >= keys.length) throw new Error('Invalid palette entry ' + k);
    return resolve(value, data, depth + 1);
  }

  function validOverrides(input, strict) {
    if (!isMap(input)) throw new Error('Expected a list of Layaider colours.');
    const out = {};
    for (const [k,v] of Object.entries(input)) {
      if (own(palette, k) && isHex(v)) out[k] = v.toLowerCase();
      else if (strict) throw new Error('Unknown colour or invalid hex value for ' + k.slice(0, 65) + '.');
    }
    return out;
  }

  function start() {
    try {
      followSystem=localStorage.getItem(storeKey+'.system')==='on';
      if(followSystem){state=systemTheme();paint();return}
      const value = localStorage.getItem(storeKey);
      if (value !== null) {
        const d = JSON.parse(value);
        if (!isMap(d) || !isPreset(d.preset)) throw new Error();
        state = {preset:d.preset, overrides:validOverrides(d.overrides, false)};
      } else {
        const old = validOverrides(JSON.parse(localStorage.getItem('layaider_theme') || '{}'), false);
        if (Object.keys(old).length) {
          state = {preset:'dark', overrides:old};
          initialNote = 'Your previous colours are active. Reset all to try Harbour.';
        }
      }
    } catch (_) {
      saved = false;
      initialNote = 'Could not read saved colours. Harbour is active.';
    }
    paint();
  }

  function paint() {
    const root = document.documentElement;
    for (const k of keys) {
      const v = resolve(k, state);
      if (v !== colours[k]) root.style.setProperty(k, v);
      colours[k] = v;
    }
    root.style.colorScheme = ['dark','midnight','ember'].includes(state.preset) ? 'dark' : 'light';
    root.dataset.palette = state.preset;
    if (window.DesktopPalette) window.DesktopPalette.changed(snapshot('Active'));
    if (window.DesktopFrameTheme) window.DesktopFrameTheme(snapshot('Desktop'));
    if (window.DeskTheme) window.DeskTheme.changed(snapshot('Active'));
    // Keep a visible way back to the editor even after a reload on a phone.
    root.toggleAttribute('data-palette-recovery',ratioFor('--header-text','--header') < 3);
  }

  system.addEventListener?.('change',()=>{if(followSystem){state=systemTheme();paint();updateSummary()}});
  function commit(next, remember = true, follow=false) {
    followSystem=follow;
    try{localStorage.setItem(storeKey+'.system',follow?'on':'off')}catch{}
    if (remember) {
      undo.push(state);
      if (undo.length > 100) undo.shift();
      redo.length = 0;
    }
    state = next;
    initialNote = '';
    paint();
    try {
      localStorage.setItem(storeKey, JSON.stringify(state));
      saved = true;
    } catch (_) {
      // Keep edits in memory. Named saves and exports read state, never storage.
      saved = false;
    }
    updateSummary();
  }

  function edit(k, hex, control) {
    if (!own(palette,k) || (hex !== null && !isHex(hex))) return;
    const data = {preset:state.preset, overrides:{...state.overrides}};
    if (hex === null) delete data.overrides[k];
    else data.overrides[k] = hex.toLowerCase();
    commit(data, !control || editing !== control);
    editing = control;
    refreshRows(control);
  }

  function snapshot(name) {
    return {name, version:2, preset:state.preset, tokens:{...colours}, overrides:Object.keys(state.overrides)};
  }

  // Also accept choices exported by the standalone design preview.
  function previewData(data) {
    const map = {
      canvas:'bg',panel:'surface',soft:'surface-2',contrast:'on-accent',shadow:'shadow-color',overlay:'scrim',
      navigation:'nav-bg',keyboard:'surface-2',border:'line',buttonBorder:'button-edge',buttonHover:'hover',
      keyboardFocus:'focus',selectedMark:'check',markText:'on-accent',markEdge:'input-line',heroEdge:'banner-edge',
      branch:'repo-details',cardIcon:'muted',javaScript:'file-js',styleSheet:'file-css',markdown:'file-doc',
      added:'diff-add',removed:'diff-del',diffAdd:'diff-add-bg',diffRemove:'diff-del-bg',notice:'notice-bg',
      noticeBody:'notice-message',dismiss:'notice-action',unread:'notice-unread',expanded:'surface-2',popup:'toast-bg',
      popupText:'toast-text',archive:'notice-action',archiveText:'on-accent',undoBar:'undo-bg',divider:'line',
      success:'ok',successBg:'ok-bg',warning:'warn',warningBg:'warn-bg',error:'bad',errorBg:'bad-bg',
      cpu:'chart-load',memory:'chart-mem',disk:'chart-disk',paperPage:'bg',paperInbox:'notice-bg',paperHeader:'header'
    };
    const tokens = {};
    for (const [k,v] of Object.entries(data.colourOverrides)) {
      const role = own(map,k) ? map[k] : k.replace(/[A-Z]/g, a => '-' + a.toLowerCase());
      tokens['--' + role] = v;
    }
    return {preset:data.design === 'circuit' ? 'dark' : data.design, overrides:validOverrides(tokens, true)};
  }

  function decode(d) {
    if (!isMap(d)) throw new Error('Choose a Layaider theme JSON file.');
    if (['harbour','circuit','paper'].includes(d.design) && isMap(d.colourOverrides)) return previewData(d);
    if (![1,2,undefined].includes(d.version)) throw new Error('This version of Layaider cannot read that theme.');
    const old = d.version !== 2;
    const tokens = validOverrides(d.tokens, !old);
    if (!Object.keys(tokens).length) throw new Error('This theme has no recognised colours.');
    if (old) return {preset:'dark', overrides:tokens};
    if (!isPreset(d.preset)) throw new Error('Unknown preset.');
    const explicit = d.overrides === undefined ? Object.keys(tokens) : d.overrides;
    if (!Array.isArray(explicit) || explicit.length > Object.keys(tokens).length ||
        explicit.some(k => typeof k !== 'string' || !own(tokens,k))) {
      throw new Error('Invalid theme overrides.');
    }
    const next = empty(d.preset);
    // Preserve the original snapshot even if a newer preset changed default values.
    // A linked role stays linked when its saved value matches its saved parent.
    for (const [k,v] of Object.entries(tokens)) {
      const ref = base(k, d.preset);
      if (explicit.includes(k) || v !== (tokens[ref] || resolve(k, empty(d.preset))).toLowerCase()) next.overrides[k] = v;
    }
    return next;
  }

  // Alpha text is composited over its background. A translucent background can
  // vary by placement, so flag that pair for inspection instead of guessing.
  const contrastPairs = [
    ['text','surface'],['muted','surface'],['text','bg'],['on-accent','accent'],['on-bad','bad'],
    ['ok','ok-bg'],['warn','warn-bg'],['bad','bad-bg'],['info','info-bg'],['on-off','off'],
    ['nav-text','nav-bg'],['nav-active','nav-selection'],['header-text','header'],['badge-text','badge'],
    ['initials','avatar'],['link','surface'],['placeholder','input'],['chat-self-text','chat-self'],['match-text','match'],
    ['primary-text','primary'],['secondary-text','secondary'],['input-text','input'],['selected-text','selection'],
    ['repo-title','banner'],['repo-details','banner'],['file-name','card'],['file-path','card'],
    ['diff-add','diff-add-bg'],['diff-del','diff-del-bg'],['code-text','code-bg'],['asst','chat-asst-bg'],
    ['terminal-text','terminal'],['notice-title','notice-bg'],['notice-message','notice-bg'],['notice-time','notice-bg'],
    ['notice-action','notice-bg'],['toast-text','toast-bg'],['undo-text','undo-bg'],['undo-action','undo-bg'],
    ['notice-title','notice-unread'],['notice-message','notice-unread'],['notice-time','notice-unread'],['notice-action','notice-unread']
  ].map(pair => pair.map(v => '--' + v)).filter(pair => pair.every(k => own(palette,k)));
  const rgba = hex => (hex.length === 7 ? hex + 'ff' : hex).slice(1).match(/../g).map(v => parseInt(v,16)/255);
  function luminance(rgb) {
    return rgb.slice(0,3).reduce((sum,v,i) => sum + [.2126,.7152,.0722][i] *
      (v < .04045 ? v/12.92 : ((v+.055)/1.055)**2.4), 0);
  }
  function ratioFor(fg,bg) {
    const a = rgba(colours[fg]), b = rgba(colours[bg]);
    const l = luminance(a.map((v,i) => v*a[3] + b[i]*(1-a[3])));
    const r = luminance(b);
    return b[3] < 1 ? null : (Math.max(l,r)+.05)/(Math.min(l,r)+.05);
  }
  function contrast() {
    return contrastPairs.map(([fg,bg]) => ({fg,bg,ratio:ratioFor(fg,bg)})).sort((a,b) => a.ratio - b.ratio);
  }

  start();

  function summary() {
    const n = Object.keys(state.overrides).length;
    return presets[state.preset] + (n ? ' · ' + n + ' custom colour' + (n === 1 ? '' : 's') : '') +
      (saved ? '' : ' · Unsaved on this device');
  }
  function cardHTML() {
    return '<div class="card" id="hcCard"><div class="card-h">Colours &amp; themes</div>' +
      '<div class="hc-card-body"><div class="hc-sample" aria-hidden="true">' +
      ['accent','info','warn','bad','ok'].map(k => '<i style="background:var(--'+ k +')"></i>').join('') +
      '</div><div id="hcCardSummary">' + summary() + '</div></div>' +
      '<p>Changes apply on this device. Save a named theme or export a copy to use elsewhere.</p>' +
      '<div class="hc-card-actions"><button id="hcOpen" type="button">Edit colours</button>' +
      '<button id="hcThemes" type="button">Saved themes</button></div></div>';
  }
  function wire() {
    if ($('hcOpen')) $('hcOpen').onclick = () => open();
    if ($('hcThemes')) $('hcThemes').onclick = () => open('themes');
  }

  const paths = {
    picker:'M13 5l6 6M15 7l4-4a2 2 0 0 1 3 3l-4 4M16 10 6 20l-4 1 1-4 10-10',
    undo:'M8 5 3 10l5 5M3 10h11a6 6 0 0 1 0 12',
    redo:'M16 5l5 5-5 5m5-5H10a6 6 0 0 0 0 12',
    reset:'M3 4v6h6M3 10a9 9 0 1 1 2 8',
    close:'M6 6l12 12M6 18 18 6',
    flip:'M3 5h18v14H3zM4 10h16'
  };
  function icon(k) {
    return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>';
  }
  function button(id,name,key,text) {
    return '<button type="button" id="'+id+'" title="'+name+'" aria-label="'+name+'">' +
      (key ? icon(key) : '') + (text || '') + '</button>';
  }
  function note(str) {
    $('hcNote').textContent = str;
    $('hcNote').hidden = !str;
  }
  function updateSummary() {
    if ($('hcCardSummary')) $('hcCardSummary').textContent = summary();
    if (!editor) return;
    $('hcSummary').textContent = summary();
    $('hcUndo').disabled = !undo.length;
    $('hcRedo').disabled = !redo.length;
    const n = contrast().filter(v => v.ratio < 4.5).length;
    $('hcContrast').textContent = 'Contrast' + (n ? ' (' + n + ')' : '');
    $('hcContrast').classList.toggle('hc-issue', !!n);
    if ($('hcOverrides')) $('hcOverrides').textContent = 'Custom colours ('+Object.keys(state.overrides).length+')';
  }

  function createEditor() {
    editor = document.createElement('dialog');
    editor.id = 'hcEditor';
    editor.setAttribute('aria-labelledby','hcTitle');
    editor.innerHTML = '<div class="hc-chrome"><div class="hc-head"><div><h2 id="hcTitle">Colours &amp; themes</h2>' +
      '<div id="hcSummary"></div></div>' + button('hcFlip','Move editor','flip') + button('hcClose','Close editor','close') +
      '</div><div class="hc-tools">' + button('hcPick','Pick element','picker','Pick element') +
      button('hcUndo','Undo','undo') + button('hcRedo','Redo','redo') + button('hcReset','Restore Harbour colours',null,'Reset all') +
      '</div></div><div class="hc-scroll"><div class="hc-tabs"><button data-tab="colours">Colours</button>' +
      '<button data-tab="themes">Themes</button><button id="hcContrast" data-tab="contrast">Contrast</button>' +
      '</div><div id="hcNote" hidden role="status"></div><div id="hcContent"></div></div>';
    document.body.appendChild(editor);
    editor.addEventListener('keydown', e => {
      e.stopPropagation(); // Do not close an underlying sheet or trigger application shortcuts.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') e.preventDefault();
    });
    editor.addEventListener('close', () => {
      if (!picker && !editor.open && lastFocus && lastFocus.isConnected) lastFocus.focus({preventScroll:true});
    });
    editor.addEventListener('click', handleClick);
    editor.addEventListener('input', handleInput);
    editor.addEventListener('change', e => {
      editing = null;
      if (e.target.id === 'hcGroup') {
        group = e.target.value;
        search = $('hcSearch').value = '';
        rows();
      }
      if (e.target.id === 'hcImport') loadFile(e.target.files[0]);
    });
    editor.addEventListener('focusout', e => {
      editing = null;
      const el = e.target;
      if (el.classList.contains('hc-hex') && !isHex(el.value)) {
        el.value = colours[el.closest('.hc-row').dataset.key];
        el.removeAttribute('aria-invalid');
        note('Enter six or eight hex digits after #. The last valid colour is still active.');
      }
    });
  }
  function open(view) {
    if (picker) cancelPick();
    if (!editor) createEditor();
    if (!editor.open) {
      lastFocus = document.activeElement;
      editor.showModal();
    }
    group = search = '';
    picked = [];
    show(view === 'themes' ? 'themes' : 'colours');
    note(initialNote);
  }
  function show(next) {
    operation++;
    tab = next;
    editing = null;
    editor.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
    note('');
    if (tab === 'themes') themesView();
    else if (tab === 'contrast') contrastView();
    else {
      $('hcContent').innerHTML = '<div class="hc-filter"><input id="hcSearch" type="search" autocomplete="off" ' +
        'aria-label="Search colours" placeholder="Find a colour or hex"><select id="hcGroup" aria-label="Colour group">' +
        '<option value="">All colours (' + keys.length + ')</option>' + (picked.length ? '<option value="@pick">Selection</option>' : '') +
        '<option id="hcOverrides" value="@custom">Custom colours</option>' +
        groups.map(s => '<option>' + esc(s) + '</option>').join('') + '</select></div><div id="hcRows"></div>';
      $('hcGroup').value = group;
      $('hcSearch').value = search;
      rows();
    }
    editor.querySelector('.hc-scroll').scrollTop = 0;
    updateSummary();
  }

  function rows() {
    const list = (group === '@pick' ? picked : keys).filter(k => {
      const [g,name] = palette[k];
      return (!group || group === '@pick' || (group === '@custom' ? !!state.overrides[k] : g === group)) &&
        [g,name,k,colours[k]].join(' ').toLowerCase().includes(search.toLowerCase().trim());
    });
    let current = null;
    $('hcRows').innerHTML = list.map(k => {
      const g = group === '@pick' ? 'Selection' : palette[k][0];
      const head = current === g ? '' : '<h3>' + esc(g) + '</h3>';
      current = g;
      const name = esc(label(k));
      return head + '<div class="hc-row" data-key="' + k + '">' +
        '<div class="hc-chip"><i></i><input type="color" aria-label="' + name + '"></div>' +
        '<button class="hc-label" title="Adjust opacity" aria-expanded="false" aria-controls="hcAlpha' + k + '">' +
        '<span>' + name + '</span><small></small></button>' +
        '<input class="hc-hex" autocomplete="off" spellcheck="false" aria-label="' + name + ' hex" maxlength="9">' +
        '<button class="hc-reset" aria-label="Reset ' + name + '" title="Reset ' + name + '">' + icon('reset') + '</button>' +
        '<label class="hc-alpha" hidden id="hcAlpha' + k + '">Opacity<input type="range" min="0" max="255" aria-label="' +
        name + ' opacity"><output></output></label></div>';
    }).join('') || '<p>No matching colours. Try another group or clear the search.</p>';
    refreshRows();
  }

  function refreshRows(active) {
    editor.querySelectorAll('.hc-row').forEach(row => {
      const k = row.dataset.key, v = colours[k], alpha = parseInt(v.slice(7) || 'ff',16);
      const ref = base(k,state.preset);
      const value = v + (state.overrides[k] ? 'custom' : state.preset);
      if (row.dataset.value === value) return;
      row.dataset.value = value;
      row.querySelector('.hc-chip i').style.backgroundColor = v;
      const percent = Math.round(alpha/255*100) + '%';
      row.querySelector('small').textContent = (state.overrides[k] ? 'Custom' :
        own(palette,ref) ? 'From ' + label(ref) : presets[state.preset]) + ' · ' + percent;
      const hex = row.querySelector('.hc-hex'), wheel = row.querySelector('[type=color]'), slider = row.querySelector('[type=range]');
      if (hex !== active) hex.value = v;
      if (wheel !== active) wheel.value = v.slice(0,7);
      if (slider !== active) slider.value = alpha;
      slider.setAttribute('aria-valuetext', percent);
      row.querySelector('output').textContent = percent;
      row.querySelector('.hc-reset').disabled = !state.overrides[k];
    });
  }
  function handleInput(e) {
    const el = e.target;
    if (el.id === 'hcSearch') {search = el.value; rows(); return;}
    const row = el.closest('.hc-row');
    if (!row) return;
    const k = row.dataset.key;
    let v = el.value;
    if (el.type === 'color') v += colours[k].slice(7);
    if (el.type === 'range') v = colours[k].slice(0,7) + (+v === 255 ? '' : (+v).toString(16).padStart(2,'0'));
    el.setAttribute('aria-invalid',String(!isHex(v)));
    if (isHex(v)) {
      note('');
      edit(k,v,el);
    }
  }

  function contrastView() {
    $('hcContent').innerHTML = '<p>Check common text and background pairs. Aim for at least 4.5 to 1 for ordinary text. ' +
      'Tap a row to adjust both colours.</p>' + contrast().map(({fg,bg,ratio}) =>
      '<button class="hc-pair" data-pair="' + fg + ',' + bg + '"><span class="hc-aa" style="color:' + colours[fg] +
      ';background:' + colours[bg] + '">Aa</span><span>' + esc(label(fg)) + '<small>' + esc(label(bg)) + '</small></span>' +
      '<b class="' + (ratio < 4.5 ? 'hc-issue' : '') + '">' + (ratio === null ? 'Opacity' : (Math.floor(ratio*100)/100).toFixed(2) + '∶1') + '</b></button>'
    ).join('') + '<p>Check transparent backgrounds on the page where they appear.</p>';
  }

  function themesView() {
    $('hcContent').innerHTML = '<h3>Built-in palettes</h3><div class="hc-presets">' + '<button data-preset="system" aria-pressed="'+followSystem+'">Follow system</button>' + Object.entries(presets).map(([k,title]) =>
      '<button data-preset="' + k + '" aria-pressed="' + (!followSystem&&state.preset === k) + '"><span>' +
      ['--surface','--text','--accent','--info'].map(role => '<i style="background:' + resolve(role,empty(k)) + '"></i>').join('') +
      '</span>' + (k==='harbour'?'Classic · Harbour':title) + '</button>').join('') +
      '</div><p>Choose a palette to start fresh. Undo brings your edits back.</p>' +
      '<h3>Saved on this ' + ((window.DeskTheme||window.DesktopPalette)?'device':'Layaider server') + '</h3><div class="hc-save"><input maxlength="60" id="hcName" placeholder="Theme name" ' +
      'aria-label="Theme name"><button id="hcSave">Save theme</button></div><div id="hcFiles">Loading themes…</div>' +
      '<h3>Transfer between devices</h3><div class="hc-transfer"><button id="hcUpload">Import JSON</button>' +
      '<input id="hcImport" type="file" accept=".json,application/json" hidden><button id="hcExport">Export JSON</button></div>' +
      '<p>Import a saved theme or a choice from Design preview. Importing applies colours locally. Save a named copy separately.</p>';
    refreshNamed();
  }
  async function api(url, body) {
    if (window.DesktopPalette) return window.DesktopPalette.named(url,body);
    if (window.DeskTheme) return window.DeskTheme.named(url,body);
    const options = {cache:'no-store'};
    if (body) Object.assign(options, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const r = await fetch('/api/themes' + url, options);
    const data = await r.json();
    if (!r.ok || !data.ok) throw new Error(data.error || 'Unable to access saved themes.');
    return data;
  }
  async function refreshNamed() {
    const target = $('hcFiles');
    try {
      const data = await api('');
      if (target !== $('hcFiles')) return;
      named = data.themes;
      target.innerHTML = named.map((item,i) => '<div class="hc-named"><span>' + esc(item.name) +
        (item.version === 1 ? '<small>Legacy palette</small>' : '') + '</span>' +
        '<button data-load="' + i + '">Load</button><button data-delete="' + i + '">Delete</button></div>'
      ).join('') || '<p>No saved themes yet.</p>';
    } catch (_) {target.textContent = 'Could not load saved themes.';}
  }
  async function runAction(button, fn) {
    const id = ++operation;
    button.disabled = true;
    try {
      const result = await fn();
      if (id === operation && editor.open) result();
    } catch (e) {
      if (id === operation) note(e.message || 'Unable to update themes.');
    } finally {button.disabled = false;}
  }
  function loaded(d) {
    const next = decode(d);
    commit(next);
    picked = [];
    group = search = '';
    show('colours');
    const old = d.version === 1 || (d.version === undefined && isMap(d.tokens));
    const ignored = Number.isInteger(d.ignored) ? d.ignored : (old ? Object.keys(d.tokens).length - Object.keys(next.overrides).length : 0);
    note('Applied on this device.' + (old ? ' Save a new name to keep the original file.' : '') +
      (ignored ? ' Ignored ' + ignored + ' unrecognised entries.' : ''));
  }
  function loadFile(file) {
    if (!file) return;
    const input = $('hcImport');
    input.value = '';
    if (file.size > 256 * 1024) {note('Choose a theme file smaller than 256 KB.'); return;}
    runAction(input, async () => {
      const text = await file.text();
      let data;
      try {data = JSON.parse(text);} catch (_) {throw new Error('This file is not valid JSON.');}
      return () => loaded(data);
    });
  }
  function saveNamed(b) {
    const name = $('hcName').value.trim();
    if (!/^[A-Za-z0-9 _-]{1,60}$/.test(name)) {note('Use 1–60 letters, digits, spaces, hyphens or underscores.');return;}
    const existing = named.find(x => x.name === name);
    if (existing && existing.version === 1) {note('Choose a new name to keep the original legacy theme.');return;}
    if (existing && !window.confirm('Replace the saved theme “' + name + '”?')) return;
    runAction(b, async () => {
      await api('',{...snapshot(name),op:'save',replace:!!existing});
      return () => {note('Saved “' + name + '” on this ' + (window.DeskTheme?'device.':'server.')); refreshNamed();};
    });
  }
  function exportFile() {
    const name = $('hcName').value.trim().replace(/[^A-Za-z0-9 _-]/g,'') || presets[state.preset];
    if (window.DeskTheme) {window.DeskTheme.export(snapshot(name)).then(()=>note('Theme exported.'),e=>note(e.message));return;}
    const blob = new Blob([JSON.stringify(snapshot(name),null,2)],{type:'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Layaider-' + name + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  function handleClick(e) {
    e.stopPropagation();
    const b = e.target.closest('button');
    if (!b) {
      if (e.target === editor) {
        const r = editor.getBoundingClientRect();
        if (e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom) editor.close();
      }
      return;
    }
    if (b.dataset.tab) return show(b.dataset.tab);
    if (b.dataset.preset) {
      const follow=b.dataset.preset==='system';
      commit(follow?systemTheme():empty(b.dataset.preset),true,follow);
      show('themes');
      note(presets[state.preset] + ' applied on this device.');
      return;
    }
    if (b.dataset.pair) {picked = b.dataset.pair.split(',');group = '@pick';search = '';show('colours');return;}
    if (b.classList.contains('hc-label')) {
      const range = $(b.getAttribute('aria-controls'));
      range.hidden = !range.hidden;
      b.setAttribute('aria-expanded',String(!range.hidden));
      if (!range.hidden) range.scrollIntoView({block:'nearest'});
      return;
    }
    if (b.classList.contains('hc-reset')) {
      edit(b.closest('.hc-row').dataset.key, null, null);
      if (group === '@custom') rows();
      return;
    }
    if (b.dataset.load !== undefined) {
      const name = named[b.dataset.load].name;
      return runAction(b,async () => {
        const data = await api('/read?name=' + encodeURIComponent(name));
        return () => loaded(data.theme);
      });
    }
    if (b.dataset.delete !== undefined) {
      const name = named[b.dataset.delete].name;
      if (!window.confirm('Delete the saved theme “' + name + '”? Your current colours will stay active.')) return;
      return runAction(b,async () => {
        await api('',{op:'delete',name});
        return () => {note('Deleted “' + name + '”.');refreshNamed();};
      });
    }
    switch (b.id) {
      case 'hcFlip': editor.classList.toggle('hc-flip'); break;
      case 'hcClose': editor.close(); break;
      case 'hcPick': beginPick(); break;
      case 'hcSave': saveNamed(b); break;
      case 'hcExport': exportFile(); break;
      case 'hcUpload': if (window.DeskTheme) runAction(b,async()=>{const d=await window.DeskTheme.import();return ()=>loaded(d);}); else $('hcImport').click(); break;
      case 'hcUndo':
      case 'hcRedo': {
        const previous = b.id === 'hcUndo';
        const from = previous ? undo : redo;
        if (!from.length) return;
        (previous ? redo : undo).push(state);
        commit(from.pop(),false);
        show(tab);
        break;
      }
      case 'hcReset':
        commit(empty('harbour')); group = search = ''; picked = []; show('colours');
        note('Harbour restored. Undo brings your colours back.');
        break;
    }
  }

  // Find declarations on the selected element and its ancestors, including rules
  // inside active media queries. This distinguishes equal colours with different
  // roles, e.g. a popup background versus a normal panel.
  function inspect(node) {
    const matches = new Set(), rules = [];
    const add = str => {
      for (const [,k] of (str || '').matchAll(/var\(\s*(--[\w-]+)/g)) if (own(palette,k)) matches.add(k);
    };
    const walk = sheet => {
      try {
        for (const r of sheet.cssRules) {
          if (r.media && !window.matchMedia(r.media.mediaText).matches) continue;
          if (r.selectorText && r.style.cssText.includes('var(')) rules.push(r);
          else if (r.cssRules) walk(r);
        }
      } catch (_) { /* external browser or extension styles */ }
    };
    for (const sheet of document.styleSheets) walk(sheet);
    rules.reverse();
    const svg = node.closest('svg');
    const attributes = part => {
      for (const name of ['style','fill','stroke','stop-color']) add(part.getAttribute(name));
    };
    while (node && node !== document.documentElement) {
      attributes(node);
      if (node === svg) svg.querySelectorAll('[style],[fill],[stroke],[stop-color]').forEach(attributes);
      for (const rule of rules) {
        try {
          if (node.matches(rule.selectorText)) add(rule.style.cssText);
        } catch (_) { /* unsupported selector */ }
      }
      node = node.parentElement;
    }
    for (const k of matches) {
      const parent = base(k,state.preset);
      if (own(palette,parent)) matches.add(parent);
    }
    if (!matches.size) ['--text','--surface','--bg','--accent'].forEach(k => matches.add(k));
    return [...matches];
  }

  // A transparent shield catches the actual pointer sequence so taps cannot
  // submit a form, start a slider or dismiss a notification while inspecting.
  function beginPick() {
    picker = document.createElement('div');
    picker.id = 'hcPickShield';
    picker.innerHTML = '<div><button type="button">' + icon('picker') + 'Tap a colour · Cancel</button>' +
      button('hcMovePicker','Move picker','flip') + '</div>';
    editor.close();
    document.body.appendChild(picker);
    picker.querySelector('button').focus({preventScroll:true});
    picker.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      if (e.target.closest('#hcMovePicker')) {
        picker.classList.toggle('hc-at-top');
        return;
      }
      const el = e.target === picker && document.elementsFromPoint(e.clientX,e.clientY).find(x => x !== picker);
      if (el) {
        picked = inspect(el);
        group = '@pick';
        search = '';
      }
      cancelPick();
    };
  }
  function cancelPick() {
    picker.remove();
    picker = null;
    editor.showModal();
    show('colours');
  }
  window.addEventListener('keydown', e => {
    if (picker) {
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {e.preventDefault(); cancelPick();}
      if (e.key === 'Tab') {
        e.preventDefault();
        const buttons = picker.querySelectorAll('button');
        buttons[+(document.activeElement === buttons[0])].focus({preventScroll:true});
      }
    } else if (e.altKey && e.shiftKey && e.code === 'KeyC' && !editor?.open) {
      e.stopImmediatePropagation();e.preventDefault();open();
    }
  },true);
  window.addEventListener('storage', e => {
    if (e.key !== storeKey || !e.newValue || !saved) return;
    try {
      const value = JSON.parse(e.newValue);
      if (!isMap(value) || !isPreset(value.preset)) return;
      state = {preset:value.preset, overrides:validOverrides(value.overrides,true)};
      undo.length = redo.length = 0;
      paint();updateSummary();
      if (editor && editor.open) {show(tab);note('Colours changed in another tab.');}
    } catch (_) {}
  });
  window.HarbourColours = {cardHTML,wire,open,snapshot,apply:d=>commit(decode(d)),check:decode};
})();
