/* EcoLogic : logique du panneau principal. Aucune donnée n'est insérée en HTML brut : tout passe par textContent. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');
  const fmtShort = (n) => {
    const v = Number(n) || 0;
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2).replace('.', ',') + ' Md';
    if (Math.abs(v) >= 1e8) return Math.round(v / 1e6) + ' M';
    if (Math.abs(v) >= 1000000) return (v / 1e6).toFixed(1).replace(/\.0$/, '').replace('.', ',') + ' M';
    if (Math.abs(v) >= 1000) return Math.round(v / 1000) + ' k';
    return String(Math.round(v));
  };
  const fmtBytes = (b) => {
    const n = Number(b) || 0;
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' Mo';
    if (n >= 1024) return Math.round(n / 1024) + ' Ko';
    return n + ' o';
  };
  const fmtCost = (v) => (Number(v) || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  const fmtDate = (v) => {
    const d = typeof v === 'number' ? new Date(v) : new Date(String(v || ''));
    return Number.isNaN(d.getTime()) ? String(v || '') : d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const fmtDay = (v) => {
    const d = new Date(String(v || '') + 'T12:00:00');
    return Number.isNaN(d.getTime()) ? String(v || '') : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  };
  const fmtTime = (v) => {
    const d = typeof v === 'number' ? new Date(v) : new Date(String(v || ''));
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };
  const isHttps = (u) => typeof u === 'string' && /^https:\/\//.test(u);
  const hash = (s) => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) | 0; return String(x); };

  // h('tag', {attrs}, ...children) : construit le DOM sans innerHTML.
  function h(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'dataset') Object.assign(n.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of kids.flat()) {
      if (c === null || c === undefined || c === false) continue;
      n.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return n;
  }
  const setText = (id, t) => { const n = $(id); if (n && n.textContent !== String(t)) n.textContent = t; };
  const setIfIdle = (input, v) => { if (input && document.activeElement !== input && input.value !== String(v ?? '')) input.value = v ?? ''; };
  const setChecked = (input, v) => { if (input && document.activeElement !== input) input.checked = Boolean(v); };

  const CAT_GROUP = { native: 'Intégrés', cli: 'Terminal', code: 'Code et lecture' };
  const GUIDE_KEY = 'ecologic_guide_dismissed_v3';
  const BRIDGE_ACK_KEY = 'ecologic_bridge_ack_v1';
  const RELOAD_COUNTDOWN_MS = 12000;

  const ST = {
    status: null,
    addons: null,
    bridge: null,
    bridgeError: '',
    bridgeTestOk: false,
    bridgeExists: false,
    attention: null,
    acOpen: false,
    pmOpen: false,
    group: 'all',
    query: '',
    dragging: false,
    jobRunning: false,
    saving: false,
    cosmicBusy: false,
    memBusy: false,
    reloadTriggered: false,
    reloadDeadline: 0,
    reloadTicker: null,
    uiVersion: null,
    bootId: null,
    reloadingUi: false,
    sig: {}
  };

  // Ne reconstruit une zone que si ses données ont changé.
  function changed(key, value) {
    const s = JSON.stringify(value);
    if (ST.sig[key] === s) return false;
    ST.sig[key] = s;
    return true;
  }

  // Restaure le focus sur un élément reconstruit (data-fk).
  function keepFocus(fn) {
    const a = document.activeElement;
    const key = a && a.dataset ? a.dataset.fk : undefined;
    fn();
    if (key) {
      const n = Array.from(document.querySelectorAll('[data-fk]')).find((x) => x.dataset.fk === key);
      if (n && !n.disabled) n.focus({ preventScroll: true });
    }
  }

  async function post(path, data = {}) {
    const fetcher = typeof window.sidecar?.fetch === 'function'
      ? window.sidecar.fetch.bind(window.sidecar)
      : window.fetch.bind(window);
    const res = await fetcher(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      let msg = '';
      try { const j = await res.json(); msg = j?.error || j?.message || ''; } catch { }
      throw new Error(msg || `Erreur ${res.status}`);
    }
    return res.json();
  }

  let noteTimer = null;
  function flash(msg, isErr) {
    const n = $('save-note');
    n.textContent = msg;
    n.className = 'save-note' + (isErr ? ' is-err' : '');
    n.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { n.hidden = true; }, isErr ? 4500 : 1800);
  }

  // Boîte de confirmation native (focus piégé, Échap = annuler).
  let confirmResolve = null;
  function askConfirm({ title, text, warn = '', ok = 'Continuer', danger = false }) {
    const dlg = $('confirm-dialog');
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text || '';
    const w = $('confirm-warn');
    w.textContent = warn || '';
    w.hidden = !warn;
    const okBtn = $('confirm-ok');
    okBtn.textContent = ok;
    okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    return new Promise((resolve) => {
      confirmResolve = resolve;
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
    });
  }
  function settleConfirm(v) {
    const dlg = $('confirm-dialog');
    if (dlg.open) dlg.close();
    const r = confirmResolve;
    confirmResolve = null;
    if (r) r(v);
  }
  $('confirm-ok').addEventListener('click', () => settleConfirm(true));
  $('confirm-cancel').addEventListener('click', () => settleConfirm(false));
  $('confirm-dialog').addEventListener('close', () => settleConfirm(false));

  /* Onglets */
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const visibleTabs = () => tabs.filter((t) => !t.hidden);

  function selectTab(name, focus) {
    const tabChanged = $('panel-' + name).hidden;
    for (const t of tabs) {
      const active = t.dataset.tab === name;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
      $('panel-' + t.dataset.tab).hidden = !active;
      if (active && focus) t.focus();
    }
    if (tabChanged) $('main').scrollTop = 0;
    if (name === 'addons') loadAddons();
    if (name === 'bridge') refreshBridge();
  }

  for (const t of tabs) {
    t.addEventListener('click', () => selectTab(t.dataset.tab));
    t.addEventListener('keydown', (e) => {
      const list = visibleTabs();
      const idx = list.indexOf(t);
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = list[(idx + 1) % list.length];
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = list[(idx - 1 + list.length) % list.length];
      else if (e.key === 'Home') next = list[0];
      else if (e.key === 'End') next = list[list.length - 1];
      if (next) { e.preventDefault(); selectTab(next.dataset.tab, true); }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if ($('confirm-dialog').open) return;
    const map = { 1: 'home', 2: 'addons', 3: 'tools', 4: 'memory', 5: 'bridge' };
    const name = map[e.key];
    if (name && !$('tab-' + name).hidden) selectTab(name);
  });

  function setBridgeVisible(exists) {
    ST.bridgeExists = exists;
    if (!exists) ST.bridge = null;
    $('tab-bridge').hidden = !exists;
    if (!exists && $('tab-bridge').getAttribute('aria-selected') === 'true') selectTab('home');
  }

  /* Connexion et état global */
  function setConn(x) {
    const dot = $('dot');
    if (!x) { dot.className = 'dot err'; setText('dot-label', 'Hors ligne'); return; }
    const c = x.config || { enabled: true };
    if (!x.online) { dot.className = 'dot err'; setText('dot-label', 'Hors ligne'); }
    else if (!c.enabled) { dot.className = 'dot warn'; setText('dot-label', 'En pause'); }
    else if (!x.connected) { dot.className = 'dot'; setText('dot-label', 'En attente'); }
    else { dot.className = 'dot ok'; setText('dot-label', 'Actif'); }
  }

  /* Point d'attention unique, par ordre de priorité */
  function computeAttention(x) {
    const list = [];
    const bridge = ST.bridge;
    if (!x.online) {
      list.push({ tone: 'err', title: 'EcoLogic est hors ligne', text: 'Le moniteur ne tourne pas : la compression automatique est suspendue.', label: 'Démarrer le moniteur', run: startMonitor });
    } else if (!x.config?.enabled) {
      list.push({ tone: 'warn', title: 'Un point demande ton attention', text: 'AutoCompact est en pause : aucune compression automatique.', label: 'Réactiver AutoCompact', run: () => applyConfig({ enabled: true }) });
    }
    if (x.reloadState?.needed && x.autoReload === false) {
      const reasons = (x.reloadState.reasons || []).join(' · ') || 'Configuration MCP modifiée';
      list.push({ tone: 'warn', title: 'Un point demande ton attention', text: `${reasons}. Un rechargement d’Antigravity est conseillé.`, label: 'Recharger Antigravity', run: triggerAntigravityReload });
    }
    if (x.addonsSummary?.watchdogConflict?.active) {
      list.push({ tone: 'warn', title: 'Un point demande ton attention', text: 'Un rappel redondant de quota-optimizer tourne en parallèle d’AutoCompact.', label: 'Désactiver le doublon', run: fixWatchdog });
    }
    if (bridge && bridge.running && bridge.browser && !bridge.browser.loggedIn) {
      list.push({ tone: 'warn', title: 'Un point demande ton attention', text: 'X3 BOOST attend ta connexion à Gemini dans la fenêtre Chrome dédiée.', label: 'Ouvrir la fenêtre', run: openBridgeWindow });
    }
    return list[0] || null;
  }

  function renderVerdict(x) {
    const att = computeAttention(x);
    ST.attention = att;
    const v = $('verdict');
    const tone = att ? att.tone : 'ok';
    v.dataset.tone = tone;
    if (att) {
      setText('verdict-title', att.title);
      setText('verdict-sub', att.text);
      const b = $('btn-attention');
      b.hidden = false;
      setText('btn-attention', att.label);
    } else {
      setText('verdict-title', 'Tout fonctionne');
      setText('verdict-sub', x.connected ? 'EcoLogic surveille la discussion en cours.' : 'EcoLogic attend une conversation dans Antigravity.');
      $('btn-attention').hidden = true;
    }
  }

  function renderKpis(x) {
    const c = x.config || { enabled: true, threshold: 50 };
    const totals = x.totals || { savedTokens: 0, compactions: 0 };
    const rtk = x.rtk || { available: false, saved: 0, commands: 0 };
    const rg = x.readGuardStats || { blocked: 0, capped: 0, deduped: 0, distilled: 0, savedTokens: 0 };
    const pct = x.max ? Math.min(100, Math.round((x.used * 100) / x.max)) : 0;
    const cutPct = Math.max(5, c.threshold - 5);
    const tone = !x.max ? '' : (pct >= cutPct ? 'is-err' : pct >= c.threshold - 15 ? 'is-warn' : '');
    const valEl = $('ctx-pct');
    setText('ctx-pct', x.max ? `${pct} %` : '—');
    valEl.className = 'tank-value' + (tone ? ' ' + tone : '');
    // La valeur suit le niveau : à droite du remplissage, puis dedans quand il n'y a plus de place.
    valEl.classList.toggle('is-inside', pct >= 30);
    valEl.style.left = x.max ? `${pct}%` : '0%';
    const fill = $('ctx-fill');
    fill.style.width = `${pct}%`;
    fill.className = 'tank-fill' + (tone ? ' ' + tone : '');
    const mark = Math.min(100, Math.max(0, c.threshold));
    $('ctx-mark').style.left = `${mark}%`;
    $('ctx-over').style.left = `${mark}%`;
    $('ctx-mark').hidden = $('ctx-over').hidden = !c.enabled;
    setText('ctx-mark-label', `${mark} %`);
    $('ctx-meter').setAttribute('aria-valuenow', String(x.max ? pct : 0));
    $('ctx-meter').setAttribute('aria-valuetext', `${x.max ? pct : 0} %, seuil ${c.threshold} %`);
    let note = 'En attente d’une conversation active.';
    if (!c.enabled) note = 'AutoCompact est en pause.';
    else if (x.max) {
      const size = `${fmtShort(x.used)} sur ${fmtShort(x.max)} jetons.`;
      if (pct >= cutPct) note = `${size} Compression imminente, au repère de ${c.threshold} %.`;
      else note = `${size} Compression automatique au repère de ${c.threshold} %.`;
    }
    setText('ctx-note', note);

    const fresh = Boolean(x.contextFresh?.enabled);
    const fp = $('home-fresh-pill');
    fp.hidden = !fresh;
    if (fresh) {
      const r = x.freshStatus || { color: '#4caf78', badge: 'Frais', pct: 0 };
      $('home-fresh-dot').style.background = r.color || '#4caf78';
      setText('home-fresh-label', 'Repartir à neuf');
      fp.title = x.max ? `Contexte : ${r.badge}` : '';
    }

    const combined = (totals.savedTokens || 0) + (rtk.available ? (rtk.saved || 0) : 0) + (rg.savedTokens || 0);
    setText('saved-total', combined > 0 ? `${fmtShort(combined)} jetons` : '0 jeton');
    const parts = [];
    if (totals.compactions > 0) parts.push(`${totals.compactions} compression${totals.compactions > 1 ? 's' : ''}`);
    if (rtk.available && rtk.commands > 0) parts.push(`${fmt(rtk.commands)} commandes allégées`);
    const rgTotal = (rg.blocked || 0) + (rg.capped || 0) + (rg.deduped || 0) + (rg.distilled || 0);
    if (rgTotal > 0) parts.push(`${fmt(rgTotal)} lecture${rgTotal > 1 ? 's' : ''} ou log${rgTotal > 1 ? 's' : ''} optimisé${rgTotal > 1 ? 's' : ''}`);
    setText('saved-note', parts.length ? parts.join(' · ') : 'Les économies apparaîtront dès les prochaines compressions.');
  }

  function renderProtections(x) {
    const c = x.config || { enabled: true, threshold: 50 };
    const pm = x.persistentMode || { enabled: false, stallSeconds: 180 };
    const ps = x.persistentStats || { tasksUnstuck: 0, loopsBroken: 0 };
    const sum = x.addonsSummary || { activeWithCore: 0, totalWithCore: 0, score: 0, activeAddons: [] };
    if (!ST.saving) setChecked($('home-enabled'), c.enabled);
    setChecked($('home-pm-enabled'), pm.enabled);
    setText('home-active', `${sum.activeWithCore} sur ${sum.totalWithCore}`);
    setText('home-addons-count', `Couverture ${sum.score} %`);
    setText('home-ac-desc', c.enabled ? `Actif · compresse à ${c.threshold} %.` : 'En pause · aucune compression automatique.');
    const blocked = (ps.tasksUnstuck || 0) + (ps.loopsBroken || 0);
    setText('home-pm-desc', pm.enabled
      ? `Actif · délai ${pm.stallSeconds} s${blocked > 0 ? ` · ${blocked} blocage${blocked > 1 ? 's' : ''} évité${blocked > 1 ? 's' : ''}` : ''}.`
      : 'Désactivé · évite les tâches gelées et les boucles.');
    const others = (sum.activeAddons || []).filter((a) => a.id !== 'persistent-mode' && a.id !== 'cosmic').map((a) => a.name.replace(/ \(.*\)$| MCP$/, ''));
    setText('home-other-desc', others.length
      ? `Actifs : ${others.slice(0, 5).join(', ')}${others.length > 5 ? ` et ${others.length - 5} autres` : ''}.`
      : 'Aucun add-on actif. Installe un pack pour commencer.');
  }

  function renderCosmic(x) {
    const card = $('cosmic-card');
    const cfg = x.cosmic || { enabled: false, mode: 'auto', customIdentity: true, showBadge: true };
    const st = x.cosmicState || { resolvedLevel: 'medium', turnsRouted: 0 };
    const LABELS = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', ultra: 'Ultra' };
    const mode = LABELS[cfg.mode] ? cfg.mode : 'auto';
    const resolved = LABELS[st.resolvedLevel] ? st.resolvedLevel : 'medium';
    card.classList.toggle('is-off', !cfg.enabled);
    if (!ST.cosmicBusy) {
      setChecked($('sw-cosmic-enabled'), cfg.enabled);
      setChecked($('chk-cosmic-identity'), cfg.customIdentity !== false);
      setChecked($('chk-cosmic-badge'), cfg.showBadge !== false);
    }
    let label;
    if (!cfg.enabled) label = 'En pause';
    else if (mode === 'auto') label = st.turnsRouted > 0 ? `Auto, niveau ${LABELS[resolved]}` : 'Auto';
    else label = `Niveau ${LABELS[mode]}`;
    setText('cosmic-badge', label);
    $('cosmic-pills').classList.toggle('is-off', !cfg.enabled);
    for (const b of document.querySelectorAll('#cosmic-pills .pill-btn')) {
      const active = cfg.enabled && b.dataset.cosmicMode === mode;
      b.setAttribute('aria-checked', String(active));
      b.tabIndex = active || (!cfg.enabled && b.dataset.cosmicMode === 'auto') ? 0 : -1;
    }
  }

  function renderGuide(x) {
    const allDone = Boolean(x && x.online && x.connected && x.config?.enabled && (x.addonsSummary?.activeWithCore || 0) >= 4);
    const dismissed = isGuideDismissed() || (allDone && !ST.guideAsked);
    $('onboarding-card').hidden = dismissed;
    $('btn-toggle-guide').setAttribute('aria-pressed', String(!dismissed));
    if (dismissed || !x) return;
    const c = x.config || { enabled: true };
    const active = x.addonsSummary?.activeWithCore || 0;
    const steps = [
      { done: Boolean(x.online && x.connected), text: x.online && x.connected ? 'Connecté à Antigravity, prêt à suivre les conversations.' : 'Ouvre une conversation dans Antigravity pour activer la mesure.' },
      { done: Boolean(c.enabled), text: c.enabled ? `Compression automatique active (seuil ${c.threshold || 50} %).` : 'Active AutoCompact pour résumer automatiquement les longs fils.' },
      { done: active >= 4, text: active >= 4 ? `${active} protections actives. Ajuste-les dans Add-ons.` : 'Ouvre Add-ons et installe un pack recommandé.' }
    ];
    const sigKey = JSON.stringify(steps.map((s) => [s.done, s.text]));
    if (changed('guide', sigKey)) {
      $('guide-steps').replaceChildren(...steps.map((s) => h('li', { class: 'guide-step' + (s.done ? ' is-done' : '') },
        h('span', { class: 'guide-check', 'aria-hidden': 'true' }, s.done ? '✓' : '·'),
        h('span', { class: 'guide-text' }, s.text))));
    }
  }

  function renderActivity(x) {
    const list = (x.history || []).slice(0, 3);
    if (!changed('activity', list)) return;
    const box = $('activity-list');
    if (!list.length) {
      box.replaceChildren(h('li', { class: 'item' }, h('span', { class: 'item-desc' }, 'Aucune compression enregistrée pour l’instant.')));
      return;
    }
    box.replaceChildren(...list.map((item) => {
      let label = 'Contexte compressé';
      if (item.pct > 0) label = `Contexte allégé de ${Math.round(item.pct)} %`;
      else if (item.raw) label = item.raw.replace(/^\d{2}:\d{2}\s+/, '').split('·')[0].trim() || label;
      return h('li', { class: 'item' },
        h('span', { class: 'item-copy' },
          h('span', { class: 'item-title' }, label),
          item.time ? h('span', { class: 'item-desc' }, item.time) : null),
        item.saved > 0 ? h('span', { class: 'state is-ok' }, `−${fmtShort(item.saved)} jetons`) : null);
    }));
  }

  function renderTech(x) {
    const rows = [];
    const add = (k, v) => rows.push([k, v]);
    add('Version', `EcoLogic ${x.version || ''}`.trim());
    add('Moniteur', x.online ? 'en ligne' : 'arrêté');
    add('Antigravity', x.connected ? 'connecté' : 'en attente');
    add('Hooks de protection', x.hooksActive ? 'actifs' : 'inactifs');
    add('Discussions suivies', String((x.threads || []).length));
    if (x.max) add('Mesure exacte', `${fmt(x.used)} / ${fmt(x.max)} jetons`);
    if (x.rtk && x.rtk.available) add('Commandes RTK', `${fmt(x.rtk.commands)} compressées (${x.rtk.pct} %)`);
    const rg = x.readGuardStats;
    if (rg && (rg.blocked + rg.capped + (rg.deduped || 0) + (rg.distilled || 0)) > 0) {
      const parts = [`${fmt(rg.blocked)} bloquées`, `${fmt(rg.capped)} bornées`];
      if (rg.deduped) parts.push(`${fmt(rg.deduped)} doublons évités`);
      if (rg.distilled) parts.push(`${fmt(rg.distilled)} logs distillés`);
      add('Eco Read & Log Guard', `${parts.join(', ')} (environ ${fmtShort(rg.savedTokens)} jetons)`);
    }
    const pm = x.persistentMode || { enabled: false, stallSeconds: 180 };
    const ps = x.persistentStats || { tasksUnstuck: 0, loopsBroken: 0, autoContinues: 0 };
    add('Persistent Mode', pm.enabled
      ? `actif (${pm.stallSeconds} s), ${fmt(ps.tasksUnstuck)} déblocages, ${fmt(ps.loopsBroken)} boucles, ${fmt(ps.autoContinues)} reprises`
      : 'inactif');
    const intel = x.intelStats || { verifyCatches: 0, contextBriefs: 0, lessonsLearned: 0 };
    if (intel.verifyCatches + intel.contextBriefs + intel.lessonsLearned > 0) {
      add('Modules intelligents', `${fmt(intel.verifyCatches)} erreurs évitées, ${fmt(intel.contextBriefs)} briefs, ${fmt(intel.lessonsLearned)} leçons`);
    }
    if (x.addonsSummary) add('Score d’optimisation', `${x.addonsSummary.score} / 100`);
    if (!changed('tech', rows)) return;
    $('tech-details').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
  }

  function renderUsage(u) {
    const sec = $('usage-section');
    if (!u || !u.available || !Array.isArray(u.days) || !u.days.length) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    if (!changed('usage', u)) return;
    const days = u.days.slice(-7);
    const max = Math.max(1, ...days.map((d) => Number(d.totalTokens) || 0));
    const total = days.reduce((s, d) => s + (Number(d.totalTokens) || 0), 0);
    const cost = days.reduce((s, d) => s + (Number(d.cost) || 0), 0);
    setText('usage-total', `${fmtShort(total)} jetons · ${fmtCost(cost)} estimés`);
    const totals = new Map();
    for (const d of days) for (const ag of d.agents || []) totals.set(ag.name, (totals.get(ag.name) || 0) + (Number(ag.tokens) || 0));
    const ranked = [...totals].sort((p, q) => q[1] - p[1]).map(([name]) => name);
    const slot = (name) => Math.min(3, Math.max(0, ranked.indexOf(name))) + 1;
    const shown = ranked.length > 4 ? [...ranked.slice(0, 3), 'Autres'] : ranked;
    $('usage-legend').replaceChildren(...shown.map((name, i) => h('li', null, h('span', { class: `swatch s${i + 1}`, 'aria-hidden': 'true' }), name)));
    $('usage-bars').replaceChildren(...days.map((d) => {
      const t = Number(d.totalTokens) || 0;
      const agents = [...(d.agents || [])].sort((p, q) => ranked.indexOf(p.name) - ranked.indexOf(q.name));
      const label = [`${fmtDay(d.date)} : ${fmt(t)} jetons, ${fmtCost(d.cost)} estimés`, ...agents.map((ag) => `${ag.name} ${fmtShort(ag.tokens)}`)].join('\n');
      const parts = agents.length ? agents : [{ name: '', tokens: t }];
      return h('li', { class: 'bar', tabindex: '0', title: label, 'aria-label': label.replaceAll('\n', '. ') },
        h('span', { class: 'bar-plot', 'aria-hidden': 'true' },
          h('span', { class: 'bar-total' }, fmtShort(t)),
          h('span', { class: 'bar-stack', style: `height:${Math.max(1.5, (t * 100) / max)}%` },
            parts.map((ag) => h('span', { class: `bar-seg s${slot(ag.name)}`, style: `flex-grow:${Math.max(0, Number(ag.tokens) || 0)}` })))),
        h('span', { class: 'bar-day', 'aria-hidden': 'true' }, fmtDay(d.date)));
    }));
    $('usage-rows').replaceChildren(...days.map((d) => h('tr', null,
      h('td', null, String(d.date || '')),
      h('td', null, fmt(d.totalTokens)),
      h('td', null, fmtCost(d.cost)))));
  }

  function renderStatus(x) {
    if (!x) return;
    setText('app-version', x.version ? `v${x.version}` : '');
    setConn(x);
    renderVerdict(x);
    renderKpis(x);
    renderProtections(x);
    renderCosmic(x);
    renderGuide(x);
    renderActivity(x);
    renderTech(x);
    renderNative(x);
    renderMemory(x);
    updateReloadBanner(x);
  }

  /* Blocs natifs de la liste Add-ons (AutoCompact, Persistent Mode) */
  function renderNative(x) {
    const c = x.config || { enabled: true, threshold: 50, notify: true };
    const th = ST.dragging && ST.pendingThreshold !== null ? ST.pendingThreshold : c.threshold;
    setText('ac-state', c.enabled ? `Actif · ${c.threshold} %` : 'En pause');
    $('ac-state').className = 'state ' + (c.enabled ? 'is-ok' : 'is-warn');
    setChecked($('ac-enabled'), c.enabled);
    const slider = $('ac-threshold');
    if (!ST.dragging && document.activeElement !== slider) slider.value = String(th);
    setText('ac-threshold-val', `${th} %`);
    setText('ac-threshold-desc', `Résume le fil avant d’atteindre ${th} % du contexte.`);
    for (const b of document.querySelectorAll('#ac-presets .chip')) b.setAttribute('aria-pressed', String(Number(b.dataset.val) === th));
    setChecked($('ac-notify'), c.notify);
    $('ac-offline').hidden = Boolean(x.online);

    const pm = x.persistentMode || { enabled: false, stallSeconds: 180, maxRepeats: 3, autoContinue: true };
    setText('pm-state', pm.enabled ? `Actif · ${pm.stallSeconds} s` : 'Désactivé');
    $('pm-state').className = 'state ' + (pm.enabled ? 'is-ok' : 'is-warn');
    setChecked($('pm-enabled'), pm.enabled);
    const sec = Number(pm.stallSeconds) || 180;
    setText('pm-stall-val', sec >= 120 && sec % 60 === 0 ? `${sec / 60} min` : `${sec} s`);
    for (const b of document.querySelectorAll('#pm-stall .chip')) b.setAttribute('aria-pressed', String(Number(b.dataset.val) === sec));
    setText('pm-repeat-val', `${pm.maxRepeats}×`);
    for (const b of document.querySelectorAll('#pm-repeat .chip')) b.setAttribute('aria-pressed', String(Number(b.dataset.val) === Number(pm.maxRepeats)));
    setChecked($('pm-continue'), pm.autoContinue);
    renderDrawers();
  }

  function renderDrawers() {
    $('ac-drawer').hidden = !ST.acOpen;
    $('btn-ac-drawer').setAttribute('aria-expanded', String(ST.acOpen));
    $('btn-ac-drawer').textContent = ST.acOpen ? 'Fermer' : 'Configurer';
    $('pm-drawer').hidden = !ST.pmOpen;
    $('btn-pm-drawer').setAttribute('aria-expanded', String(ST.pmOpen));
    $('btn-pm-drawer').textContent = ST.pmOpen ? 'Fermer' : 'Configurer';
  }

  /* Réglages AutoCompact et Persistent Mode */
  async function applyConfig(patch) {
    const cur = ST.status?.config || { enabled: true, threshold: 50, notify: true };
    const next = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      threshold: patch.threshold !== undefined ? Number(patch.threshold) : cur.threshold,
      notify: patch.notify !== undefined ? Boolean(patch.notify) : cur.notify
    };
    ST.saving = true;
    try {
      ST.status = await post('/apply', next);
      renderStatus(ST.status);
      await loadAddons();
      flash('Enregistré', false);
    } catch (e) {
      flash(e.message || 'Impossible d’enregistrer', true);
      renderStatus(ST.status);
    } finally {
      ST.saving = false;
    }
  }

  async function startMonitor() {
    try {
      ST.status = await post('/start');
      renderStatus(ST.status);
      flash('Moniteur démarré', false);
    } catch (e) {
      flash(e.message || 'Impossible de démarrer', true);
    }
  }

  async function updatePersistentConfig(patch) {
    try {
      const res = await post('/tools/persistent-config', patch);
      if (res?.snapshot) ST.addons = res.snapshot;
      if (res?.status) ST.status = res.status;
      renderStatus(ST.status);
      renderAddons();
      flash(res?.appliedLive === false ? 'Enregistré, rechargement requis' : 'Persistent Mode appliqué', false);
    } catch (e) {
      flash(e.message || 'Enregistrement impossible', true);
    }
  }

  async function fixWatchdog() {
    try {
      ST.addons = await post('/tools/watchdog-fix', { disable: true });
      await refreshStatus();
      renderAddons();
      renderTools();
      flash('Doublon désactivé', false);
    } catch (e) {
      flash(e.message || 'Action impossible', true);
    }
  }

  /* Rechargement d'Antigravity */
  const COUNTDOWN_NOTE = 'toute action repousse le délai';
  function stopReloadCountdown() {
    if (ST.reloadTicker) { clearInterval(ST.reloadTicker); ST.reloadTicker = null; }
    ST.reloadDeadline = 0;
    $('reload-progress').hidden = true;
  }
  function bumpReloadCountdown() {
    if (ST.reloadDeadline > 0 && !ST.reloadTriggered) ST.reloadDeadline = Date.now() + RELOAD_COUNTDOWN_MS;
  }
  document.addEventListener('pointerdown', bumpReloadCountdown, { passive: true });
  document.addEventListener('keydown', bumpReloadCountdown, { passive: true });

  async function triggerAntigravityReload() {
    if (ST.reloadTriggered) return;
    ST.reloadTriggered = true;
    stopReloadCountdown();
    setText('reload-title', 'Rechargement d’Antigravity en cours');
    setText('reload-sub', 'La fenêtre va se fermer proprement puis se rouvrir.');
    $('btn-reload-now').disabled = true;
    try {
      await post('/reload/antigravity');
    } catch (e) {
      ST.reloadTriggered = false;
      $('btn-reload-now').disabled = false;
      flash(e.message || 'Impossible de relancer Antigravity', true);
    }
  }

  function updateReloadBanner(x) {
    const rs = x.reloadState || { needed: false, reasons: [] };
    const autoReload = x.autoReload !== false;
    const wrap = $('reload-notice');
    if (!rs.needed) {
      wrap.hidden = true;
      ST.reloadTriggered = false;
      $('btn-reload-now').disabled = false;
      stopReloadCountdown();
      return;
    }
    wrap.hidden = false;
    const reasons = rs.reasons && rs.reasons.length ? rs.reasons.join(' · ') : 'Configuration MCP modifiée';
    if (ST.reloadTriggered) return;
    if (!autoReload) {
      stopReloadCountdown();
      setText('reload-title', 'Rechargement d’Antigravity conseillé');
      setText('reload-sub', `${reasons}.`);
      return;
    }
    if (x.busy || ST.jobRunning) {
      stopReloadCountdown();
      setText('reload-title', 'Rechargement programmé (au repos)');
      setText('reload-sub', `${reasons}. En attente de la fin de la conversation active.`);
      return;
    }
    if (!ST.reloadDeadline) ST.reloadDeadline = Date.now() + RELOAD_COUNTDOWN_MS;
    $('reload-progress').hidden = false;
    setText('reload-title', 'Rechargement automatique prêt');
    const tick = () => {
      const leftMs = Math.max(0, ST.reloadDeadline - Date.now());
      const sec = Math.ceil(leftMs / 1000);
      setText('reload-sub', `${reasons}. Relance propre dans ${sec} s (${COUNTDOWN_NOTE}).`);
      $('reload-progress-fill').style.width = `${Math.round((leftMs / RELOAD_COUNTDOWN_MS) * 100)}%`;
      if (leftMs <= 0) triggerAntigravityReload();
    };
    tick();
    if (!ST.reloadTicker) ST.reloadTicker = setInterval(tick, 250);
  }

  $('btn-reload-now').addEventListener('click', () => triggerAntigravityReload());
  $('btn-tools-reload').addEventListener('click', () => triggerAntigravityReload());
  $('btn-close-reload').addEventListener('click', async () => {
    stopReloadCountdown();
    ST.reloadTriggered = false;
    $('reload-notice').hidden = true;
    try {
      const r = await post('/reload/dismiss');
      if (ST.status) ST.status.reloadState = r.reloadState;
    } catch { }
  });

  /* Guide */
  function isGuideDismissed() { try { return localStorage.getItem(GUIDE_KEY) === '1'; } catch { return false; } }
  function setGuideDismissed(v) { try { if (v) localStorage.setItem(GUIDE_KEY, '1'); else localStorage.removeItem(GUIDE_KEY); } catch { } }
  $('btn-dismiss-guide').addEventListener('click', () => { setGuideDismissed(true); renderGuide(ST.status); });
  $('btn-toggle-guide').addEventListener('click', () => {
    const visible = !$('onboarding-card').hidden;
    setGuideDismissed(visible);
    ST.guideAsked = !visible;
    selectTab('home');
    renderGuide(ST.status);
  });

  /* Attention : un seul bouton */
  $('btn-attention').addEventListener('click', async () => {
    const att = ST.attention;
    if (att && att.run) await att.run();
  });

  /* Accueil : actions */
  $('home-enabled').addEventListener('change', () => applyConfig({ enabled: $('home-enabled').checked }));
  $('home-pm-enabled').addEventListener('change', (e) => updatePersistentConfig({ enabled: e.target.checked }));
  $('btn-goto-ac').addEventListener('click', () => {
    ST.acOpen = true;
    selectTab('addons');
    renderDrawers();
    $('addon-autocompact').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    $('btn-ac-drawer').focus({ preventScroll: true });
  });
  $('btn-goto-pm').addEventListener('click', () => {
    ST.pmOpen = true;
    selectTab('addons');
    renderDrawers();
    $('addon-persistent-mode').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    $('btn-pm-drawer').focus({ preventScroll: true });
  });
  $('btn-goto-addons').addEventListener('click', () => selectTab('addons'));

  /* Cosmic */
  async function saveCosmic(patch) {
    if (ST.cosmicBusy) return;
    ST.cosmicBusy = true;
    try {
      const res = await post('/tools/cosmic-config', patch);
      if (res?.status) { ST.status = res.status; renderStatus(ST.status); }
      if (res?.snapshot) { ST.addons = res.snapshot; renderAddons(); }
    } catch (e) {
      flash(e.message || 'Cosmic non enregistré', true);
    } finally {
      ST.cosmicBusy = false;
    }
  }
  $('sw-cosmic-enabled').addEventListener('change', (e) => saveCosmic({ enabled: e.target.checked }));
  $('chk-cosmic-identity').addEventListener('change', (e) => saveCosmic({ customIdentity: e.target.checked }));
  $('chk-cosmic-badge').addEventListener('change', (e) => saveCosmic({ showBadge: e.target.checked }));
  const pills = Array.from(document.querySelectorAll('#cosmic-pills .pill-btn'));
  pills.forEach((b, i) => {
    b.addEventListener('click', () => saveCosmic({ enabled: true, mode: b.dataset.cosmicMode }));
    b.addEventListener('keydown', (e) => {
      let j = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % pills.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + pills.length) % pills.length;
      if (j === null) return;
      e.preventDefault();
      pills[j].focus();
      saveCosmic({ enabled: true, mode: pills[j].dataset.cosmicMode });
    });
  });

  /* Add-ons : bloc AutoCompact */
  $('btn-ac-drawer').addEventListener('click', () => { ST.acOpen = !ST.acOpen; renderDrawers(); });
  $('ac-enabled').addEventListener('change', (e) => applyConfig({ enabled: e.target.checked }));
  const slider = $('ac-threshold');
  slider.addEventListener('input', () => {
    ST.dragging = true;
    ST.pendingThreshold = Number(slider.value);
    setText('ac-threshold-val', `${slider.value} %`);
    setText('ac-threshold-desc', `Résume le fil avant d’atteindre ${slider.value} % du contexte.`);
  });
  slider.addEventListener('change', () => {
    const v = Number(slider.value);
    ST.dragging = false;
    ST.pendingThreshold = null;
    applyConfig({ threshold: v });
  });
  for (const b of document.querySelectorAll('#ac-presets .chip')) {
    b.addEventListener('click', () => { ST.pendingThreshold = null; applyConfig({ threshold: Number(b.dataset.val) }); });
  }
  $('ac-notify').addEventListener('change', (e) => applyConfig({ notify: e.target.checked }));
  $('btn-ac-start').addEventListener('click', startMonitor);

  /* Add-ons : bloc Persistent Mode */
  $('btn-pm-drawer').addEventListener('click', () => { ST.pmOpen = !ST.pmOpen; renderDrawers(); });
  $('pm-enabled').addEventListener('change', (e) => updatePersistentConfig({ enabled: e.target.checked }));
  for (const b of document.querySelectorAll('#pm-stall .chip')) b.addEventListener('click', () => updatePersistentConfig({ stallSeconds: Number(b.dataset.val) }));
  for (const b of document.querySelectorAll('#pm-repeat .chip')) b.addEventListener('click', () => updatePersistentConfig({ maxRepeats: Number(b.dataset.val) }));
  $('pm-continue').addEventListener('change', (e) => updatePersistentConfig({ autoContinue: e.target.checked }));

  /* Console d'installation */
  function showConsole(title, state, lines) {
    const box = $('console-box');
    box.hidden = false;
    $('console-title').textContent = title;
    const st = $('console-state');
    st.textContent = state || '';
    st.className = 'state' + (state === 'Terminé' ? ' is-ok' : state === 'Erreur' ? ' is-err' : '');
    const arr = Array.isArray(lines) ? lines : [String(lines || '')];
    const last = arr.length ? arr[arr.length - 1] : '';
    $('console-human').textContent = state === 'Terminé' ? (last || 'Opération réussie.')
      : state === 'Erreur' ? (last || 'Une erreur est survenue.')
        : (last || 'Traitement en cours.');
    $('console-details').open = state === 'Erreur';
    const pre = $('console-logs');
    pre.textContent = arr.join('\n');
    pre.scrollTop = pre.scrollHeight;
  }
  $('btn-close-console').addEventListener('click', () => { $('console-box').hidden = true; });

  function pollJob(jobId, title) {
    ST.jobRunning = true;
    clearInterval(ST.jobTimer);
    const tick = async () => {
      try {
        const job = await post('/addons/job', { jobId });
        const label = job.status === 'running' ? 'En cours' : (job.status === 'done' ? 'Terminé' : 'Erreur');
        showConsole(title || job.name || 'Installation', label, job.logs || []);
        if (job.status !== 'running') {
          clearInterval(ST.jobTimer);
          ST.jobTimer = null;
          ST.jobRunning = false;
          await Promise.all([refreshStatus(), loadAddons()]);
        }
      } catch (e) {
        clearInterval(ST.jobTimer);
        ST.jobTimer = null;
        ST.jobRunning = false;
        showConsole(title || 'Installation', 'Erreur', [e.message || 'Connexion interrompue']);
        renderAddons();
      }
    };
    tick();
    ST.jobTimer = setInterval(tick, 1000);
  }

  /* Confirmation avant activation d'un add-on à risque */
  function riskKey(a) { return 'ecologic_risk:' + a.id + ':' + hash(a.risk); }
  async function gateRisk(a) {
    if (!a.risk) return true;
    try { if (localStorage.getItem(riskKey(a)) === '1') return true; } catch { }
    const lead = Array.isArray(a.replaces) && a.replaces.length ? `Remplace : ${a.replaces.join(', ')}.\n` : '';
    const ok = await askConfirm({ title: `Avant d’activer ${a.name}`, text: lead + 'Lis l’avertissement avant de continuer.', warn: a.risk, ok: 'Accepter et continuer' });
    if (ok) { try { localStorage.setItem(riskKey(a), '1'); } catch { } }
    return ok;
  }

  async function installAddon(a) {
    if (!(await gateRisk(a))) return;
    try {
      showConsole(a.name, 'En cours', [`Installation de ${a.name}…`]);
      const res = await post('/addons/install', { id: a.id });
      pollJob(res.jobId, a.name);
    } catch (e) {
      showConsole(a.name, 'Erreur', [e.message || 'Échec de l’installation']);
    }
  }

  async function setupAddon(a, enabled) {
    if (enabled && !(await gateRisk(a))) return;
    try {
      const res = await post('/addons/setup', { id: a.id, enabled });
      if (res.snapshot) ST.addons = res.snapshot;
      flash(res.notice || (res.appliedLive ? `${a.name} appliqué à chaud` : `${a.name} ${enabled ? 'activé' : 'désactivé'}`), false);
      renderAddons();
      renderTools();
      if (a.id === 'gemini-bridge' && enabled) selectTab('bridge');
      await refreshStatus();
    } catch (e) {
      showConsole(a.name, 'Erreur', [e.message || 'Impossible de modifier cet outil']);
    }
  }

  async function testAddon(a) {
    try {
      showConsole(`Test · ${a.name}`, 'En cours', ['Vérification…']);
      const r = await post('/addons/test', { id: a.id });
      showConsole(`Test · ${a.name}`, r.ok ? 'Terminé' : 'Erreur', [r.output || (r.ok ? 'OK' : 'Échec')]);
    } catch (e) {
      showConsole(`Test · ${a.name}`, 'Erreur', [e.message || 'Test impossible']);
    }
  }

  /* Packs */
  function renderPresets(snap) {
    const presets = snap.presets || [];
    if (!changed('presets', [presets, ST.jobRunning])) return;
    keepFocus(() => {
      $('preset-grid').replaceChildren(...presets.map((p) => {
        const recommended = p.recommended ?? p.id === 'developpeur';
        const stText = p.ready
          ? `${p.totalCount}/${p.totalCount} prêts`
          : `${p.missingCount} action${p.missingCount > 1 ? 's' : ''} restante${p.missingCount > 1 ? 's' : ''}`;
        const btnLabel = p.ready ? 'Installé' : (p.readyCount > 0 ? 'Compléter' : 'Installer');
        const btn = h('button', {
          type: 'button',
          class: p.ready ? 'btn btn-sm' : (recommended ? 'btn btn-sm btn-primary' : 'btn btn-sm'),
          disabled: p.ready || ST.jobRunning,
          dataset: { fk: 'preset:' + p.id },
          onclick: async () => {
            try {
              showConsole(`Pack ${p.name}`, 'En cours', [`Préparation du pack ${p.name}…`]);
              const res = await post('/addons/preset', { id: p.id });
              pollJob(res.jobId, `Pack ${p.name}`);
            } catch (e) {
              showConsole(`Pack ${p.name}`, 'Erreur', [e.message || 'Échec du lancement']);
            }
          }
        }, btnLabel);
        return h('article', { class: 'pack' + (recommended ? ' is-recommended' : '') },
          h('div', { class: 'pack-head' },
            h('span', { class: 'pack-name' }, p.name),
            h('span', { class: 'pack-tag' }, p.ready ? 'Prêt' : p.badge)),
          h('p', { class: 'pack-desc' }, p.desc),
          h('ul', { class: 'pack-items', 'aria-label': 'Contenu du pack' }, (p.items || []).map((i) => h('li', null, i))),
          h('div', { class: 'pack-foot' },
            h('span', { class: 'state' + (p.ready ? ' is-ok' : '') }, stText),
            btn));
      }));
    });
  }

  /* Filtres par usage, groupes ordonnés par l'API */
  function groupOf(a) { return a.group || CAT_GROUP[a.category] || 'Autres'; }
  function groupList(snap) {
    const api = Array.isArray(snap.groups) ? snap.groups : [];
    const seen = new Set();
    const out = [];
    for (const g of api) { if (!seen.has(g)) { seen.add(g); out.push(g); } }
    for (const a of catalogItems(snap)) {
      const g = groupOf(a);
      if (!seen.has(g)) { seen.add(g); out.push(g); }
    }
    return out;
  }
  function catalogItems(snap) {
    return (snap.addons || []).filter((a) => a && a.id !== 'persistent-mode' && a.hidden !== true);
  }

  function renderFilters(snap) {
    const groups = groupList(snap);
    const key = JSON.stringify([groups, ST.group]);
    if (!changed('filters', key)) return;
    const mk = (value, label) => h('button', {
      type: 'button', class: 'filter-btn', 'aria-pressed': String(ST.group === value),
      dataset: { fk: 'filter:' + value }, onclick: () => { ST.group = value; renderAddons(); }
    }, label);
    $('cat-filters').replaceChildren(mk('all', 'Tous'), ...groups.map((g) => mk(g, g)));
  }

  function stateOf(a) {
    if (a.conflict) return { label: 'Doublon', cls: 'state is-warn', tip: 'Actif dans EcoLogic et quota-optimizer à la fois.' };
    if (a.configured && a.managedBy === 'quota-optimizer') return { label: 'Actif (externe)', cls: 'state is-ok', tip: 'Fourni par quota-optimizer.' };
    if (a.configured) return { label: 'Actif', cls: 'state is-ok' };
    if (a.installed) return { label: 'Installé', cls: 'state' };
    return { label: 'Non installé', cls: 'state' };
  }

  function buildToolCard(a) {
    const st = stateOf(a);
    const fk = (act) => ({ fk: `addon:${a.id}:${act}` });
    const external = a.managedBy === 'quota-optimizer' && !a.conflict;
    let control = null;
    if (!a.installed && a.category !== 'native') {
      control = h('button', { type: 'button', class: 'btn btn-sm', disabled: ST.jobRunning, dataset: fk('install'), 'aria-label': `Installer ${a.name}`, onclick: () => installAddon(a) }, 'Installer');
    } else if (a.conflict) {
      control = h('button', { type: 'button', class: 'btn btn-sm', disabled: ST.jobRunning, dataset: fk('toggle'), onclick: () => setupAddon(a, false) }, 'Couper le doublon');
    } else if (a.canConfigure && !external) {
      const input = h('input', { type: 'checkbox', disabled: ST.jobRunning, dataset: fk('toggle'), 'aria-label': `Activer ${a.name}` });
      input.checked = Boolean(a.configured);
      input.addEventListener('change', async () => {
        const want = input.checked;
        await setupAddon(a, want);
        // Refus de l'avertissement ou erreur : l'interrupteur revient à l'état réel.
        const real = (ST.addons?.addons || []).find((v) => v.id === a.id);
        if (input.isConnected) input.checked = Boolean(real?.configured);
      });
      control = h('label', { class: 'switch' }, input, h('span', { class: 'switch-track' }));
    } else {
      control = h('span', { class: st.cls, title: st.tip || null }, a.id === 'rg-fd' && a.configured ? 'Toujours actif' : st.label);
    }

    const details = [];
    if (a.gain) details.push(h('dt', null, 'Apport'), h('dd', null, a.gain));
    if (a.installed && (a.hotToggle || a.category !== 'native') && a.canConfigure) details.push(h('dt', null, 'Prise en compte'), h('dd', null, a.hotToggle ? 'Immédiate' : 'Après rechargement d’Antigravity'));
    if (Array.isArray(a.replaces) && a.replaces.length) details.push(h('dt', null, 'Remplace'), h('dd', null, a.replaces.join(', ')));
    if (a.license) details.push(h('dt', null, 'Licence'), h('dd', null, String(a.license)));
    if (a.repo) details.push(h('dt', null, 'Source'), h('dd', null, isHttps(a.homepage) ? h('a', { href: a.homepage, target: '_blank', rel: 'noopener noreferrer' }, String(a.repo)) : String(a.repo)));

    return h('article', { class: 'row' + (a.configured ? ' is-on' : ''), dataset: { id: a.id } },
      h('div', { class: 'row-main' },
        h('h4', { class: 'row-name' }, a.name.replace(/ MCP$/, ''), a.optional ? h('span', { class: 'row-opt' }, 'facultatif') : null),
        a.desc ? h('p', { class: 'row-desc' }, a.desc) : null,
        a.conflict ? h('p', { class: 'warn-line' }, 'Actif dans EcoLogic et quota-optimizer à la fois.') : null,
        a.risk ? h('p', { class: 'warn-line' }, 'Non officiel : lis l’avertissement avant d’activer.') : null,
        !a.installed && a.missingPrereq ? h('p', { class: 'prereq' }, `Nécessite ${a.missingPrereq.name}. `,
          isHttps(a.missingPrereq.url) ? h('a', { href: a.missingPrereq.url, target: '_blank', rel: 'noopener noreferrer' }, 'Installer d’abord') : null) : null,
        h('details', { class: 'more-inline' },
          h('summary', { 'aria-label': `Détails de ${a.name}` }, 'Détails'),
          h('dl', null, details),
          a.risk ? h('p', { class: 'warn-line' }, a.risk) : null,
          a.canTest ? h('button', { type: 'button', class: 'btn btn-sm', disabled: ST.jobRunning, dataset: fk('test'), onclick: () => testAddon(a) }, 'Tester') : null)),
      h('div', { class: 'row-control' }, control));
  }

  function renderAddons() {
    const snap = ST.addons;
    if (!snap) return;
    setBridgeVisible(snap.addons?.some((a) => a.id === 'gemini-bridge' && a.configured) === true);
    setText('score-badge', `Score ${snap.score} %`);
    renderPresets(snap);
    renderFilters(snap);
    const q = ST.query.trim().toLowerCase();
    const all = catalogItems(snap);
    const items = all.filter((a) => {
      if (ST.group !== 'all' && groupOf(a) !== ST.group) return false;
      if (!q) return true;
      return [a.name, a.desc, a.gain, groupOf(a), a.repo].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
    setText('addon-count', `${items.length} sur ${all.length}`);
    const sigKey = JSON.stringify([items.map((a) => [a.id, a.installed, a.configured, a.conflict, a.managedBy, a.missingPrereq?.name, a.risk, a.optional]), ST.jobRunning, ST.group, q]);
    if (changed('catalog', sigKey)) {
      keepFocus(() => {
        const box = $('addon-list');
        if (!items.length) {
          box.replaceChildren(h('div', { class: 'card' },
            h('p', { class: 'card-desc' }, 'Aucun outil ne correspond à ta recherche.'),
            h('div', null, h('button', { type: 'button', class: 'btn btn-sm', dataset: { fk: 'clear-search' }, onclick: () => { ST.query = ''; $('addon-search').value = ''; ST.group = 'all'; renderAddons(); } }, 'Tout afficher'))));
          return;
        }
        const order = groupList(snap);
        const byGroup = new Map();
        for (const a of items) {
          const g = groupOf(a);
          if (!byGroup.has(g)) byGroup.set(g, []);
          byGroup.get(g).push(a);
        }
        const names = [...byGroup.keys()].sort((x, y) => {
          const ix = order.indexOf(x), iy = order.indexOf(y);
          return (ix < 0 ? 1e6 : ix) - (iy < 0 ? 1e6 : iy);
        });
        box.replaceChildren(...names.map((g) => h('section', { class: 'catalog-group', 'aria-label': g },
          h('h3', { class: 'catalog-title' }, g),
          h('div', { class: 'catalog-list' }, byGroup.get(g).map(buildToolCard)))));
      });
    }

    const retired = Array.isArray(snap.retired) ? snap.retired : [];
    const rb = $('retired-box');
    rb.hidden = retired.length === 0;
    if (retired.length && changed('retired', retired)) {
      setText('retired-summary', `${retired.length} add-on${retired.length > 1 ? 's' : ''} retiré${retired.length > 1 ? 's' : ''} de ce PC`);
      $('retired-list').replaceChildren(...retired.map((r) => h('li', null, `${r.name || 'Add-on'}${r.reason ? ' : ' + r.reason : ''}`)));
    }
  }

  $('btn-dismiss-retired').addEventListener('click', async () => {
    try { await post('/addons/dismiss-retired'); $('retired-box').hidden = true; await loadAddons(); $('addon-search').focus(); } catch { }
  });

  $('addon-search').addEventListener('input', (e) => { ST.query = e.target.value || ''; renderAddons(); });

  async function loadAddons() {
    try {
      ST.addons = await post('/addons/list');
      renderAddons();
      renderTools();
      if (ST.bridgeExists && !ST.bridge) refreshBridge();
    } catch { }
  }

  /* Outils */
  function renderTools() {
    const snap = ST.addons;
    if (!snap) return;
    const mode = snap.outputMode || 'off';
    for (const b of $('output-seg').querySelectorAll('.seg-btn')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    setChecked($('auto-reload-switch'), snap.autoReload !== false);
    setChecked($('tools-fresh-switch'), ST.status?.contextFresh?.enabled);

    const projects = snap.recentProjects || [];
    const chips = $('recent-projects-chips');
    chips.hidden = projects.length === 0;
    if (changed('projects', projects)) {
      chips.replaceChildren(...projects.map((p) => h('button', {
        type: 'button', class: 'chip', title: p.path, dataset: { fk: 'project:' + p.path },
        onclick: () => { $('ignore-dir').value = p.path; $('btn-scan-ignore').click(); }
      }, p.name)));
    }

    const mem = snap.memoryStats || { projects: 0, lessons: 0 };
    setText('memory-summary', mem.lessons > 0
      ? `${fmt(mem.lessons)} leçon${mem.lessons > 1 ? 's' : ''} sur ${fmt(mem.projects)} projet${mem.projects > 1 ? 's' : ''}.`
      : 'Aucune leçon mémorisée pour l’instant.');
    $('btn-clear-memory').disabled = mem.lessons === 0 && mem.projects === 0;

    const cache = snap.cache || { files: 0, bytes: 0 };
    setText('cache-summary', cache.files > 0 ? `${fmtBytes(cache.bytes)} de journaux temporaires à nettoyer.` : 'Aucun fichier temporaire à nettoyer.');
    $('btn-clean-cache').disabled = cache.files === 0;

    const labels = { node: 'Node.js', npm: 'npm', npx: 'npx', uv: 'uv', uvx: 'uvx', python: 'Python', winget: 'WinGet', git: 'Git' };
    const links = { node: 'https://nodejs.org/', uv: 'https://docs.astral.sh/uv/', winget: 'https://learn.microsoft.com/windows/package-manager/winget/' };
    const rows = Object.entries(labels).map(([k, name]) => {
      const ok = Boolean(snap.runtimes?.[k]?.available);
      let value;
      if (ok) value = h('span', { class: 'state is-ok' }, 'Prêt');
      else if (links[k]) value = h('a', { href: links[k], target: '_blank', rel: 'noopener noreferrer' }, 'Installer');
      else value = h('span', { class: 'state' }, 'Absent');
      return [name, value];
    });
    if (changed('runtimes', rows.map(([n, v]) => [n, v.textContent]))) {
      $('runtime-grid').replaceChildren(...rows.flatMap(([n, v]) => [h('dt', null, n), h('dd', null, v)]));
    }
  }

  $('output-seg').addEventListener('click', async (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    try {
      ST.addons = await post('/tools/output-mode', { mode: btn.dataset.mode });
      renderTools();
      renderAddons();
      flash('Style appliqué dès le prochain message', false);
    } catch (err) {
      flash(err.message || 'Impossible de changer le style', true);
    }
  });

  $('auto-reload-switch').addEventListener('change', async (e) => {
    try {
      const r = await post('/tools/auto-reload', { enabled: e.target.checked });
      if (ST.addons) ST.addons.autoReload = r.autoReload;
      if (ST.status) ST.status.autoReload = r.autoReload;
      if (ST.status) updateReloadBanner(ST.status);
      flash(r.autoReload ? 'Rechargement automatique activé' : 'Rechargement automatique désactivé', false);
    } catch (err) {
      flash(err.message || 'Impossible de modifier ce réglage', true);
    }
  });

  $('tools-fresh-switch').addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    try {
      const res = await post('/addons/setup', { id: 'context-fresh', enabled });
      if (res?.snapshot) ST.addons = res.snapshot;
      flash(enabled ? 'Contexte Frais activé. Rechargement requis.' : 'Contexte Frais désactivé.', false);
      await refreshStatus();
      renderTools();
    } catch (err) {
      flash(err.message || 'Erreur Contexte Frais', true);
    }
  });

  $('btn-open-launcher').addEventListener('click', async () => {
    try { await post('/tools/open-launcher'); flash('Launcher ouvert', false); }
    catch (err) { flash(err.message || 'Launcher introuvable', true); }
  });
  $('btn-open-config').addEventListener('click', async () => {
    try { await post('/tools/open-config'); }
    catch (err) { flash(err.message || 'Impossible d’ouvrir le dossier', true); }
  });

  $('btn-browse-ignore').addEventListener('click', async () => {
    try {
      const r = await post('/tools/browse-folder');
      if (r?.path) { $('ignore-dir').value = r.path; $('btn-scan-ignore').click(); }
    } catch (err) { flash(err.message || 'Sélection annulée', true); }
  });

  function showIgnoreResult(msg, isErr) {
    const out = $('ignore-result');
    out.textContent = msg;
    out.hidden = false;
    out.classList.toggle('is-err', Boolean(isErr));
  }

  $('btn-scan-ignore').addEventListener('click', async () => {
    const dir = $('ignore-dir').value.trim();
    if (!dir) { showIgnoreResult('Indique d’abord le chemin d’un dossier projet.', true); return; }
    try {
      const r = await post('/tools/ignore-scan', { dir });
      const count = (r.found || []).length;
      showIgnoreResult(count > 0
        ? `${count} élément${count > 1 ? 's' : ''} lourd${count > 1 ? 's' : ''} détecté${count > 1 ? 's' : ''} (${fmtBytes(r.totalBytes)}), ${r.missingCount} règle${r.missingCount > 1 ? 's' : ''} à ajouter.`
        : `Aucun dossier lourd détecté, ${r.missingCount} règle${r.missingCount > 1 ? 's' : ''} recommandée${r.missingCount > 1 ? 's' : ''}.`, false);
    } catch (err) { showIgnoreResult(err.message || 'Dossier introuvable.', true); }
  });

  $('btn-apply-ignore').addEventListener('click', async () => {
    const dir = $('ignore-dir').value.trim();
    if (!dir) { showIgnoreResult('Indique d’abord le chemin d’un dossier projet.', true); return; }
    try {
      const r = await post('/tools/ignore-apply', { dir });
      showIgnoreResult(r.added > 0
        ? `.antigravityignore mis à jour (${r.added} règle${r.added > 1 ? 's' : ''} ajoutée${r.added > 1 ? 's' : ''}).`
        : '.antigravityignore contient déjà toutes les exclusions recommandées.', false);
    } catch (err) { showIgnoreResult(err.message || 'Impossible de mettre à jour .antigravityignore.', true); }
  });

  $('btn-clear-memory').addEventListener('click', async () => {
    const ok = await askConfirm({ title: 'Effacer la mémoire des projets ?', text: 'Les leçons apprises sur tes projets seront supprimées. Cette action est définitive.', ok: 'Effacer', danger: true });
    if (!ok) return;
    try {
      const r = await post('/tools/clear-memory');
      if (ST.addons) ST.addons.memoryStats = r.memory;
      renderTools();
      flash(r.removed > 0 ? 'Mémoire des projets effacée' : 'Aucune mémoire à effacer', false);
    } catch (err) { flash(err.message || 'Impossible d’effacer la mémoire', true); }
  });

  $('btn-clean-cache').addEventListener('click', async () => {
    try {
      const r = await post('/tools/clean-cache');
      if (ST.addons) ST.addons.cache = r.cache;
      renderTools();
      setText('cache-summary', r.removed > 0
        ? `${fmtBytes(r.freedBytes)} libérés (${r.removed} fichier${r.removed > 1 ? 's' : ''} supprimé${r.removed > 1 ? 's' : ''}).`
        : 'Aucun fichier temporaire à nettoyer.');
    } catch (err) { flash(err.message || 'Nettoyage impossible', true); }
  });

  /* Mémoire */
  const MEM_TONES = ['direct', 'pote', 'pro', 'custom'];
  function renderMemory(x) {
    if (ST.memBusy) return;
    const m = x.userMemory || { enabled: false, name: '', tone: 'direct', customTone: '', memories: [], projectSummary: '', summaryAuto: true, recentThreads: [], autoLearn: true };
    setChecked($('sw-usermem-enabled'), m.enabled);
    setChecked($('sw-mem-autolearn'), m.autoLearn !== false);
    setIfIdle($('mem-name'), m.name || '');
    setIfIdle($('mem-custom-tone'), m.customTone || '');
    setIfIdle($('mem-summary'), m.projectSummary || '');
    setText('mem-summary-mode', m.summaryAuto === false ? 'Manuel' : 'Auto');
    const memories = Array.isArray(m.memories) ? m.memories : [];
    const threads = Array.isArray(m.recentThreads) ? m.recentThreads : [];
    setText('mem-count', String(memories.length));
    for (const b of document.querySelectorAll('#mem-tone-seg .mem-tone')) b.setAttribute('aria-pressed', String(b.dataset.memTone === (m.tone || 'direct')));
    $('mem-custom-tone-wrap').hidden = m.tone !== 'custom';

    if (changed('mem-threads', threads)) {
      keepFocus(() => {
        $('mem-threads-list').replaceChildren(...threads.map((t, idx) => h('li', { class: 'mem-row' },
          h('span', { class: 'mem-row-text' }, t.summary || t.title || '', h('span', { class: 'mem-row-meta' }, t.project || 'Général')),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'aria-label': 'Retirer cette discussion', dataset: { fk: 'thread:' + idx }, onclick: () => saveUserMemory({ recentThreads: threads.filter((_, i) => i !== idx) }) }, 'Retirer'))));
      });
    }
    if (changed('mem-items', memories)) {
      keepFocus(() => {
        $('mem-items-list').replaceChildren(...(memories.length
          ? memories.map((txt, idx) => h('li', { class: 'mem-row' },
            h('span', { class: 'mem-row-text' }, txt),
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'aria-label': `Supprimer le souvenir : ${txt}`, dataset: { fk: 'mem:' + idx }, onclick: () => saveUserMemory({ memories: memories.filter((_, i) => i !== idx) }) }, 'Supprimer')))
          : [h('li', { class: 'mem-empty' }, 'Aucun souvenir enregistré.')]));
      });
    }
    ST.memItems = memories;
    ST.memThreads = threads;
  }

  async function saveUserMemory(patch) {
    if (ST.memBusy) return;
    ST.memBusy = true;
    try {
      const res = await post('/tools/user-memory', patch);
      if (res?.status) ST.status = res.status;
      if (res?.snapshot) ST.addons = res.snapshot;
      ST.memBusy = false;
      if (ST.status) renderMemory(ST.status);
      flash('Enregistré', false);
    } catch (e) {
      flash(e.message || 'Erreur mémoire', true);
    } finally {
      ST.memBusy = false;
    }
  }

  $('sw-usermem-enabled').addEventListener('change', (e) => saveUserMemory({ enabled: e.target.checked }));
  $('sw-mem-autolearn').addEventListener('change', (e) => saveUserMemory({ autoLearn: e.target.checked }));
  const saveName = () => saveUserMemory({ name: $('mem-name').value.trim() });
  $('btn-mem-save-name').addEventListener('click', saveName);
  $('mem-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveName(); });
  for (const b of document.querySelectorAll('#mem-tone-seg .mem-tone')) {
    b.addEventListener('click', () => saveUserMemory({ tone: b.dataset.memTone }));
  }
  const saveTone = () => saveUserMemory({ tone: 'custom', customTone: $('mem-custom-tone').value.trim() });
  $('btn-mem-save-tone').addEventListener('click', saveTone);
  $('mem-custom-tone').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveTone(); });
  $('btn-mem-save-summary').addEventListener('click', () => saveUserMemory({ projectSummary: $('mem-summary').value.trim(), summaryAuto: false }));
  $('btn-mem-clear-summary').addEventListener('click', async () => {
    const ok = await askConfirm({ title: 'Vider le résumé grandissant ?', text: 'Le texte du résumé sera effacé. Il se reconstruira au fil des échanges si l’apprentissage est actif.', ok: 'Vider', danger: true });
    if (ok) saveUserMemory({ projectSummary: '', summaryAuto: false });
  });
  $('btn-mem-rebuild-summary').addEventListener('click', async () => {
    try {
      const res = await post('/tools/memory/rebuild-summary');
      if (res?.status) { ST.status = res.status; renderMemory(ST.status); }
      flash('Résumé resynthétisé', false);
    } catch (e) { flash(e.message || 'Erreur résumé', true); }
  });
  $('btn-mem-capture-thread').addEventListener('click', async () => {
    try {
      const res = await post('/tools/memory/sync-from-thread', {});
      if (res?.status) { ST.status = res.status; renderMemory(ST.status); }
      flash('Discussion ajoutée au résumé', false);
    } catch (e) { flash(e.message || 'Aucune discussion active', true); }
  });
  const addItem = () => {
    const inp = $('mem-item-input');
    const v = inp.value.trim();
    if (!v) return;
    inp.value = '';
    saveUserMemory({ memories: [v, ...(ST.memItems || [])] });
  };
  $('btn-mem-add-item').addEventListener('click', addItem);
  $('mem-item-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') addItem(); });

  /* X3 BOOST */
  const BRIDGE_WARNING = [
    'Outil non officiel. Il automatise le site Gemini dans une fenêtre Chrome dédiée.',
    'Google peut limiter ou suspendre le compte utilisé.',
    'Tes prompts et ton code partent chez Google.'
  ].join('\n');

  async function refreshBridge() {
    if (!ST.bridgeExists) return;
    try {
      ST.bridge = await post('/bridge/status');
      ST.bridgeError = '';
    } catch (e) {
      ST.bridgeError = e.message || 'Le pont ne répond pas.';
    }
    renderBridge();
    if (ST.status) renderVerdict(ST.status);
  }

  function renderBridge() {
    if (!ST.bridgeExists) return;
    const b = ST.bridge;
    const err = $('bridge-error');
    const netErr = b?.browser?.netError;
    err.hidden = !(ST.bridgeError || netErr);
    setText('bridge-error-text', ST.bridgeError || 'Erreur réseau vers Gemini. Vérifie la connexion, puis réessaie.');
    if (!b) {
      setText('bridge-title', ST.bridgeError ? 'Indisponible' : 'Vérification');
      setText('bridge-sub', ST.bridgeError ? 'X3 BOOST ne répond pas pour le moment.' : 'Lecture de l’état.');
      $('btn-bridge-toggle').hidden = true;
      return;
    }
    const external = Boolean(b.running && b.external);
    $('bridge-external').hidden = !external;
    let title;
    let sub;
    if (!b.running) { title = 'Arrêté'; sub = 'Démarre X3 BOOST pour utiliser le quota du site Gemini.'; }
    else if (external) { title = 'En marche hors EcoLogic'; sub = 'Le pont tourne déjà depuis un autre processus.'; }
    else if (!b.browser?.loggedIn) { title = 'En marche'; sub = 'Connexion à Gemini requise dans la fenêtre Chrome dédiée.'; }
    else { title = 'En marche'; sub = `Prêt. ${fmt(b.activeRequests || 0)} requête${b.activeRequests > 1 ? 's' : ''} en cours.`; }
    setText('bridge-title', title);
    setText('bridge-sub', sub);
    const tb = $('btn-bridge-toggle');
    tb.hidden = external;
    setText('btn-bridge-toggle', b.running ? 'Arrêter' : 'Démarrer');
    tb.className = b.running ? 'btn' : 'btn btn-primary';

    const br = b.browser || {};
    const flags = { start: Boolean(b.running), login: Boolean(br.loggedIn), test: ST.bridgeTestOk, tools: Object.values(b.mcp || {}).some(Boolean) };
    let currentSet = false;
    for (const step of document.querySelectorAll('#bridge-steps .step')) {
      const k = step.dataset.step;
      const done = Boolean(flags[k]);
      step.classList.toggle('is-done', done);
      const cur = !done && !currentSet;
      if (cur) currentSet = true;
      step.classList.toggle('is-current', cur);
      if (cur) step.setAttribute('aria-current', 'step'); else step.removeAttribute('aria-current');
      const mark = step.querySelector('.step-mark');
      const num = mark.dataset.n || (mark.dataset.n = mark.textContent);
      if (mark.textContent !== (done ? '✓' : num)) mark.textContent = done ? '✓' : num;
    }
    setText('step-login-desc', br.loggedIn ? 'Connecté à Gemini.' : 'Dans la fenêtre Chrome dédiée, connecte-toi à ton compte.');

    const browserRows = [
      ['Chrome dédié', br.connected ? 'Prêt' : 'Non lancé', br.connected ? 'is-ok' : 'is-warn'],
      ['Onglet Gemini', br.tabOpen ? 'Ouvert' : 'Fermé', br.tabOpen ? 'is-ok' : ''],
      ['Compte', br.loggedIn ? 'Connecté' : 'Non connecté', br.loggedIn ? 'is-ok' : 'is-warn'],
      ['Page', br.netError ? 'Erreur réseau' : (br.loading ? 'Chargement' : 'Prête'), br.netError ? 'is-err' : (br.loading ? '' : 'is-ok')]
    ];
    if (changed('bridge-browser', browserRows)) {
      $('bridge-browser').replaceChildren(...browserRows.map(([k, v, cls]) => h('li', { class: 'item' },
        h('span', { class: 'item-title' }, k), h('span', { class: 'state ' + cls }, v))));
    }

    const usage = b.usage || {};
    const wins = Array.isArray(usage.windows) ? usage.windows : [];
    const usageSig = [wins, usage.error || ''];
    if (changed('bridge-usage', usageSig)) {
      const nodes = [];
      if (usage.error) nodes.push(h('p', { class: 'card-desc' }, `Quotas indisponibles : ${usage.error}`));
      if (!wins.length && !usage.error) nodes.push(h('p', { class: 'card-desc' }, 'Aucun quota remonté pour l’instant.'));
      for (const w of wins) {
        const pct = Math.max(0, Math.min(100, Math.round(Number(w.usedPct) || 0)));
        nodes.push(h('div', { class: 'usage-row' },
          h('div', { class: 'usage-top' }, h('span', null, String(w.label || 'Fenêtre')), h('b', null, `${pct} %`)),
          h('progress', { max: '100', value: String(pct), 'aria-label': `${w.label || 'Fenêtre'} : ${pct} % utilisé` }),
          w.resetsAt ? h('span', { class: 'usage-reset' }, `Réinitialisation ${fmtDate(w.resetsAt)}`) : null));
      }
      $('bridge-usage').replaceChildren(...nodes);
    }

    const labels = { genai: 'API Gemini', openai: 'Compatible OpenAI', anthropic: 'Compatible Anthropic' };
    const eps = Object.entries(b.endpoints || {}).filter(([, u]) => typeof u === 'string' && u);
    if (changed('bridge-endpoints', eps)) {
      $('bridge-endpoints').replaceChildren(...eps.map(([k, url]) => h('li', { class: 'endpoint' },
        h('div', { class: 'endpoint-copy' },
          h('span', { class: 'endpoint-label' }, labels[k] || k),
          h('span', { class: 'endpoint-url' }, url)),
        h('button', { type: 'button', class: 'btn btn-sm', dataset: { fk: 'ep:' + k }, onclick: async () => {
          try { await navigator.clipboard.writeText(url); flash('Adresse copiée', false); }
          catch { flash('Copie impossible ici', true); }
        } }, 'Copier'))));
      if (!eps.length) $('bridge-endpoints').replaceChildren(h('li', { class: 'item' }, h('span', { class: 'item-desc' }, 'Disponibles dès que X3 BOOST tourne.')));
    }
    setText('bridge-key-masked', b.keyMasked ? `Clé : ${b.keyMasked}` : 'Aucune clé pour l’instant.');

    setChecked($('mcp-antigravity'), b.mcp?.antigravity);
    setChecked($('mcp-claude'), b.mcp?.claude);
    setChecked($('mcp-codex'), b.mcp?.codex);
    setIfIdle($('bridge-idle'), b.idleMinutes ?? '');
    setText('bridge-active', `Requêtes en cours : ${fmt(b.activeRequests || 0)}`);

    const logs = (Array.isArray(b.logs) ? b.logs : []).slice(-40).reverse();
    if (changed('bridge-logs', logs)) {
      $('bridge-logs').replaceChildren(...(logs.length
        ? logs.map((l) => {
          const t = String(l.type || 'info');
          return h('li', { class: 'log-row ' + (t === 'error' ? 'is-error' : t === 'warn' ? 'is-warn' : '') },
            h('span', { class: 'log-time' }, fmtTime(l.at)),
            h('span', { class: 'log-msg' }, String(l.message || '')));
        })
        : [h('li', { class: 'item-desc' }, 'Aucun événement pour l’instant.')]));
    }
  }

  async function startBridge() {
    let ack = false;
    try { ack = localStorage.getItem(BRIDGE_ACK_KEY) === '1'; } catch { }
    if (!ack) {
      const ok = await askConfirm({
        title: 'Avant de démarrer X3 BOOST',
        text: BRIDGE_WARNING,
        warn: 'Évite un compte principal ou professionnel : utilise de préférence un compte secondaire.',
        ok: 'J’ai compris, démarrer'
      });
      if (!ok) return;
      try { localStorage.setItem(BRIDGE_ACK_KEY, '1'); } catch { }
    }
    try {
      await post('/bridge/start');
      flash('X3 BOOST démarré', false);
    } catch (e) { flash(e.message || 'Démarrage impossible', true); }
    await refreshBridge();
  }

  async function stopBridge() {
    try { await post('/bridge/stop'); flash('X3 BOOST arrêté', false); }
    catch (e) { flash(e.message || 'Arrêt impossible', true); }
    await refreshBridge();
  }

  async function openBridgeWindow() {
    try { await post('/bridge/open'); flash('Fenêtre Chrome ouverte', false); }
    catch (e) { flash(e.message || 'Ouverture impossible', true); }
    await refreshBridge();
  }

  $('btn-bridge-toggle').addEventListener('click', () => {
    if (ST.bridge?.running) stopBridge(); else startBridge();
  });
  $('btn-bridge-open').addEventListener('click', openBridgeWindow);
  $('btn-bridge-copy-key').addEventListener('click', async () => {
    try {
      const r = await post('/bridge/key');
      await navigator.clipboard.writeText(r.key || '');
      flash('Clé copiée. Elle n’est pas affichée.', false);
    } catch (e) { flash(e.message || 'Copie impossible', true); }
  });
  $('btn-bridge-rotate').addEventListener('click', async () => {
    const ok = await askConfirm({
      title: 'Régénérer la clé ?',
      text: 'L’ancienne clé cessera de fonctionner. Les outils déjà branchés devront recevoir la nouvelle clé.',
      ok: 'Régénérer', danger: true
    });
    if (!ok) return;
    try { await post('/bridge/rotate-key'); flash('Nouvelle clé générée', false); }
    catch (e) { flash(e.message || 'Impossible de régénérer', true); }
    await refreshBridge();
  });
  $('btn-bridge-test').addEventListener('click', async () => {
    const prompt = $('bridge-prompt').value.trim();
    const out = $('bridge-result');
    if (!prompt) { out.classList.add('is-err'); out.textContent = 'Écris un message de test.'; return; }
    out.classList.remove('is-err');
    out.textContent = 'Envoi en cours…';
    try {
      const r = await post('/bridge/test', { prompt });
      if (r.ok === false) throw new Error(r.error || 'Le test a échoué.');
      ST.bridgeTestOk = true;
      out.textContent = String(r.text ?? r.output ?? r.response ?? 'Réponse vide.');
      renderBridge();
    } catch (e) {
      ST.bridgeTestOk = false;
      out.classList.add('is-err');
      out.textContent = e.message || 'Le test a échoué.';
    }
  });
  $('btn-bridge-idle-save').addEventListener('click', async () => {
    const v = Number($('bridge-idle').value);
    if (!Number.isInteger(v) || v < 0 || v > 240) { flash('Entre un nombre de minutes entre 0 et 240.', true); return; }
    try { await post('/bridge/config', { idleMinutes: v }); flash('Réglage enregistré', false); }
    catch (e) { flash(e.message || 'Enregistrement impossible', true); }
    await refreshBridge();
  });
  for (const [id, target] of [['mcp-antigravity', 'antigravity'], ['mcp-claude', 'claude'], ['mcp-codex', 'codex']]) {
    $(id).addEventListener('change', async (e) => {
      try {
        const r = await post('/bridge/mcp', { target, enabled: e.target.checked });
        flash(r?.reloadRequired ? 'Outil mis à jour. Rechargement d’Antigravity requis.' : 'Outil mis à jour', false);
        await refreshStatus();
      } catch (err) { flash(err.message || 'Mise à jour impossible', true); }
      await refreshBridge();
    });
  }

  /* Mise à jour à chaud du panneau */
  function checkHotUiReload(x) {
    if (ST.reloadingUi || ST.jobRunning || !x) return;
    if (ST.uiVersion === null && x.uiVersion) ST.uiVersion = x.uiVersion;
    if (ST.bootId === null && x.bootId) ST.bootId = x.bootId;
    const changedUi = (x.uiVersion && ST.uiVersion && x.uiVersion !== ST.uiVersion)
      || (x.bootId && ST.bootId && x.bootId !== ST.bootId);
    if (changedUi) {
      ST.reloadingUi = true;
      setTimeout(() => location.reload(), 800);
    }
  }

  /* Boucles de rafraîchissement */
  async function refreshStatus() {
    try {
      const x = await post('/status');
      ST.status = x;
      checkHotUiReload(x);
      renderStatus(x);
      if (ST.addons) {
        const c = x.config ? `${x.config.enabled}|${x.config.threshold}|${x.config.notify}|${x.online}` : '';
        if (changed('cfgkey', c)) renderAddons();
      }
    } catch {
      setConn(null);
    }
  }

  async function refreshUsage() {
    try { renderUsage(await post('/tools/usage')); }
    catch { renderUsage(null); }
  }

  refreshStatus();
  loadAddons();
  refreshUsage();
  setInterval(refreshUsage, 300000);
  setInterval(refreshStatus, 4000);
  setInterval(loadAddons, 15000);
  setInterval(() => { if (ST.bridgeExists) refreshBridge(); }, 4000);
})();
