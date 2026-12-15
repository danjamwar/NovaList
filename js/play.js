/* Play mode – read-only army view with game trackers (wounds, CP/VP, round & phase, unit markers). */
(function () {
  'use strict';
  const E = window.Engine;
  const $ = (s, r) => (r || document).querySelector(s);
  let A = null;          // app API (set by app.js)
  let G = null;          // current game state
  let sel = null;        // selected card key
  let tab = 'unit';      // 'unit' | 'army'
  let history = [];      // undo snapshots
  const PHASES = ['Command', 'Movement', 'Shooting', 'Charge', 'Fight'];
  const TURN_MARKS = [['adv', 'Advanced'], ['fb', 'Fell Back'], ['shot', 'Shot'], ['chg', 'Charged'], ['fought', 'Fought']];
  const KEY = (id) => 'olb.game.' + id;

  // ------------------------------------------------------------------ roster helpers
  let CTX = null;          // while drawing the opponent's army: { roster, catalog }
  let RO = false;          // read-only drawing (opponent's army)
  const roster = () => CTX ? CTX.roster : A.S().roster;
  const cat = () => CTX ? CTX.catalog : A.S().catalog;
  const name = (s) => s.customName || E.ev(s).name;
  function units() {
    const r = roster(), out = [];
    r.forces.forEach(f => f.children.forEach((s, i) => { if (!A.isCfg(s)) out.push({ s, key: i + ':' + s.node.id }); }));
    return out;
  }
  // cards: attached characters are grouped with the unit they lead
  function cards() {
    const us = units();
    const byKey = new Map(us.map(u => [u.s, u]));
    const out = [];
    for (const u of us) {
      if (E.attachedTarget(u.s)) continue;
      const leaders = E.attachedLeaders(u.s).map(l => byKey.get(l)).filter(Boolean);
      out.push({ key: u.key, members: [u].concat(leaders) });
    }
    return out;
  }
  // model groups inside a unit (what can lose wounds)
  function modelGroups(u) {
    const s = u.s, out = [];
    const unitProfiles = E.collectInfo(s, true).profiles.filter(p => p.typeName === 'Unit');
    const wOf = (x) => {
      const own = E.collectInfo(x, false).profiles.find(p => p.typeName === 'Unit');
      const pick = own || unitProfiles.find(p => p.name === name(x)) || unitProfiles.find(p => name(x).startsWith(p.name)) || unitProfiles[0];
      if (!pick) return 1;
      const wk = Object.keys(pick.chars).find(k => /^W$/i.test(charName(pick, k)));
      const n = parseInt(wk ? pick.chars[wk] : '1', 10);
      return n > 0 ? n : 1;
    };
    const rec = (x, mult, path) => x.children.forEach((c, i) => {
      if (c.node.type === 'model') out.push({ key: path + i + ':' + c.node.id, name: E.ev(c).name, count: c.number * mult, w: wOf(c) });
      else if (c.children.some(y => y.node.type === 'model')) rec(c, c.number * mult, path + i + '.');
    });
    rec(s, 1, '');
    if (!out.length) out.push({ key: 'self', name: name(s), count: s.node.type === 'model' ? s.number : 1, w: wOf(s) });
    return out;
  }
  // fraction of each model selection still alive, so the datasheet can count down / cross out their weapons
  function aliveOf(u) {
    const s = u.s, m = new Map(), st = (G.units[u.key] && G.units[u.key].m) || {};
    const frac = (key, count) => { const lost = (st[key] || {}).lost || 0; return count ? Math.max(0, count - lost) / count : 1; };
    const rec = (x, mult, path) => x.children.forEach((c, i) => {
      if (c.node.type === 'model') m.set(c, frac(path + i + ':' + c.node.id, c.number * mult));
      else if (c.children.some(y => y.node.type === 'model')) rec(c, c.number * mult, path + i + '.');
    });
    rec(s, 1, '');
    if (!m.size) m.set(s, frac('self', s.node.type === 'model' ? s.number : 1));
    return (x) => m.get(x);
  }
  // wounds section minimised on every unit (most players count wounds with dice); remembered on this device
  let trkMin = false; try { trkMin = localStorage.getItem('olb.play.trkMin') === '1'; } catch (e) { /* ignore */ }
  const charNames = new Map();
  function charName(p, typeId) {
    if (!charNames.has(typeId)) {
      const pt = cat().profileTypes.get(p.typeId);
      (pt && pt.characteristicTypes || []).forEach(c => charNames.set(c.id, c.name));
    }
    return charNames.get(typeId) || '';
  }
  function onceAbilities(u) {
    const info = E.collectInfo(u.s, true);
    const out = [];
    info.profiles.filter(p => !['Unit', 'Ranged Weapons', 'Melee Weapons', 'Transport'].includes(p.typeName))
      .forEach(p => { const t = Object.values(p.chars).join(' '); if (/once per (battle|game)/i.test(t)) out.push(p.name); });
    info.rules.forEach(r => { if (/once per (battle|game)/i.test(r.description || '')) out.push(r.name); });
    return [...new Set(out)];
  }

  // ------------------------------------------------------------------ state
  const LAST_ROUND = 5;   // a normal game ends at the end of battle round 5
  const lastRound = () => (G && G.lastRound) || LAST_ROUND;
  function blank() {
    return { v: 1, rosterId: roster().id, started: new Date().toISOString(), round: 1, phase: 0, turn: 'me', first: 'me', lastRound: LAST_ROUND, ended: false, showEnd: false,
      me: { cp: 0, pri: 0, sec: 0 }, opp: { cp: 0, pri: 0, sec: 0, name: 'Opponent' }, units: {} };
  }
  function load() {
    try { const t = localStorage.getItem(KEY(roster().id)); if (t) { const g = JSON.parse(t); if (g && g.v === 1) return g; } } catch (e) { /* ignore */ }
    return null;
  }
  function save() { try { localStorage.setItem(KEY(roster().id), JSON.stringify(G)); } catch (e) { /* ignore */ } }
  function change(fn) {
    // acting for the local opponent: their own undo entry, and the screen is redrawn once afterwards
    history.push(inOpp ? { opp: JSON.stringify(G) } : JSON.stringify(G)); if (history.length > 80) history.shift();
    const c0 = clockKey();
    fn(); save();
    if (inOpp) return;
    liveSync(c0); render();
  }
  function U(key) { if (!G.units[key]) G.units[key] = { m: {}, marks: {}, once: {} }; return G.units[key]; }
  function mstate(key, mk) { const u = U(key); if (!u.m[mk]) u.m[mk] = { lost: 0, dmg: 0 }; return u.m[mk]; }

  function status(u) {
    const groups = modelGroups(u);
    let start = 0, alive = 0, wStart = 0, wNow = 0;
    groups.forEach(g => {
      const st = (G.units[u.key] && G.units[u.key].m[g.key]) || { lost: 0, dmg: 0 };
      start += g.count; const a = Math.max(0, g.count - st.lost); alive += a;
      wStart += g.count * g.w; wNow += a * g.w - (a ? st.dmg : 0);
    });
    const single = start === 1;
    const dead = alive === 0;
    // 11th edition: "at or below half-strength" (e.g. 5 of 10 models, or half its wounds for a single model)
    const half = !dead && (single ? wNow * 2 <= wStart : alive * 2 <= start);
    return { groups, start, alive, wStart, wNow, dead, half, single };
  }

  // ------------------------------------------------------------------ rendering
  function open() {
    A = A || window.AppAPI;
    if (!A) throw new Error('the list builder is not ready yet');
    if (!roster()) return;
    G = load() || blank();
    remCache = null; remExpanded.clear(); dmgCache = new WeakMap();
    initReserves();
    history = []; sel = null; tab = 'unit';
    const cs = cards(); if (cs.length) sel = cs[0].key;
    document.body.classList.add('playing');
    keepAwake(true);
    view = 'me'; OPP = null; oppSel = null; oppTab = 'unit';
    if (G.live && window.Live) { Live.resume(G.live.code, G.live.slot); Live.pushPlayer(mePayload()); }
    if (G.local) startLocal(G.local.id);
    render();
    let pend = null; try { pend = sessionStorage.getItem('olb.join'); sessionStorage.removeItem('olb.join'); } catch (e) { /* ignore */ }
    if (pend && !G.live) openLive(pend);
  }
  // keep the screen on while play mode is open (phones and tablets would otherwise dim and lock mid-game)
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && G && 'wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { wakeLock = null; /* not supported here, or the battery saver refused */ }
  }
  document.addEventListener('visibilitychange', () => { if (G && document.visibilityState === 'visible') keepAwake(true); });
  function close() { if (window.Live) Live.leave(); closeLive(); document.body.classList.remove('playing'); keepAwake(false); G = null; A.back(); }

  function render() {
    if (!G) return;
    renderTop();
    const cs = cards();
    if (sel && !cs.some(c => c.key === sel)) sel = cs.length ? cs[0].key : null;
    const keep = {}; ['.pl-list', '.pl-detail'].forEach(k => { const el = $(k); if (el) keep[k] = el.scrollTop; });
    const oppOn = view === 'opp' && OPP && OPP.roster;
    const sideTabs = G.live || G.local ? `<div class="pl-sides"><button class="${!oppOn ? 'on' : ''}" data-act="pl-view" data-v="me">Your army</button><button class="${oppOn ? 'on' : ''}" data-act="pl-view" data-v="opp" ${OPP && OPP.roster ? '' : 'disabled'} title="${OPP && OPP.roster ? '' : 'Waiting for your opponent to join'}">${OPP && OPP.roster && !OPP.local ? presenceDot() : ''}${A.esc(OPP && OPP.roster ? G.opp.name : 'Opponent')}${OPP && OPP.loading ? ' …' : ''}</button></div>` : '';
    const oppCls = OPP && OPP.local ? 'pl-local' : 'pl-ro';
    const listPart = oppOn ? `<div class="${oppCls}">${withOpp(() => listHtml(cards()))}</div>` : listHtml(cs);
    const oppNote = OPP && OPP.local
      ? `<div class="pl-ro-note">👥 ${A.esc(G.opp.name)}'s army – second player on this device. Changes here are theirs.</div>`
      : `<div class="pl-ro-note">👁 ${A.esc(G.opp.name)}'s army – updates live as they track it. <span class="opp-list-btns"><button class="btn xs" data-act="pl-oppsave" title="Add a copy of their list to your saved lists">💾 Save to my lists</button><button class="btn xs" data-act="pl-oppcopy" title="Copy their list as text">📋 Copy as text</button></span></div>`;
    const detailPart = oppOn
      ? `${G.ended ? endBannerHtml() : ''}<div class="${oppCls}">${oppNote}${withOpp(() => { const ocs = cards(); if (oppSel && !ocs.some(c => c.key === oppSel)) oppSel = null; if (!oppSel && ocs.length) oppSel = ocs[0].key; const mid = OPP.local ? remindersHtml() + reservesHtml(ocs) : ''; return (OPP.local ? bsStepHtml(ocs) : '') + (oppTab === 'army' ? armyHtml() + mid : detailHtml(ocs.find(c => c.key === oppSel), mid)); })}</div>`
      : `${G.ended ? endBannerHtml() : ''}${bsStepHtml(cs)}${(() => { const mid = remindersHtml() + reservesHtml(cs); return tab === 'army' ? armyHtml() + mid : detailHtml(cs.find(c => c.key === sel), mid); })()}`;
    $('#main').innerHTML = `<div class="play">
      ${scoreboard()}
      <div class="pl-body">
        <aside class="pl-list">${sideTabs}${listPart}</aside>
        <section class="pl-detail">${detailPart}</section>
      </div>${bottomBar()}${G.ended && G.showEnd ? endModalHtml() : ''}${woundOpen ? woundHtml() : ''}${scoresOpen ? scoresHtml() : ''}</div>`;
    Object.keys(keep).forEach(k => { const el = $(k); if (el) el.scrollTop = keep[k]; });
  }
  // ---- phones: thumb-reach bar (previous / next unit, Next phase) and swiping between units
  function orderedKeys(cs) {
    const order = [];
    cs.filter(c => !embIn(c.key) || !cs.some(x => x.key === embIn(c.key))).forEach(c => { order.push(c); cs.filter(x => embIn(x.key) === c.key).forEach(x => order.push(x)); });
    const a = [], r = [], d = [];
    order.forEach(c => (cardDead(c) ? d : inRes(c.key) ? r : a).push(c.key));
    return a.concat(r, d);
  }
  const oppView = () => view === 'opp' && OPP && OPP.roster;
  function bottomBar() {
    let label = '', n = 0, i = -1;
    const look = () => { const ks = orderedKeys(cards()); n = ks.length; const cur = oppView() ? oppSel : sel; i = ks.indexOf(cur); const c = cardByKey(cur); label = (oppView() ? oppTab : tab) === 'army' ? '📜 Army rules' : c ? cardName(c) : ''; };
    if (oppView()) withOpp(look); else look();
    const next = G.ended ? '<button class="btn primary" data-act="pl-endshow">🏁</button>' : `<button class="btn primary pb-next" data-act="pl-next">${lastPhaseOfGame() ? 'End 🏁' : 'Next ▸'}</button>`;
    return `<div class="pl-bottom"><button class="btn" data-act="pl-step" data-d="-1" ${n > 1 ? '' : 'disabled'} title="Previous unit">◀</button>
      <span class="pb-name">${label}${i >= 0 ? `<small>${i + 1} / ${n}</small>` : ''}</span>
      <button class="btn" data-act="pl-step" data-d="1" ${n > 1 ? '' : 'disabled'} title="Next unit">▶</button>${next}</div>`;
  }
  function stepUnit(d) {
    const pick = (cur) => { const ks = orderedKeys(cards()); if (!ks.length) return cur; const i = ks.indexOf(cur); return ks[i < 0 ? 0 : (i + d + ks.length) % ks.length]; };
    if (oppView()) { withOpp(() => { oppSel = pick(oppSel); }); oppTab = 'unit'; }
    else { sel = pick(sel); tab = 'unit'; }
    render();
    const det = $('.pl-detail'); if (det) { det.scrollTop = 0; const m = $('#main'); if (m && getComputedStyle(det).overflowY === 'visible') { const sc = document.querySelector('.pl-score'); m.scrollTop = Math.max(0, det.offsetTop - (sc ? sc.offsetHeight : 0)); } }
  }
  let swipe = null;
  document.addEventListener('touchstart', (ev) => {
    swipe = null;
    if (!G || window.innerWidth > 600 || ev.touches.length !== 1) return;
    const t = ev.target;
    if (!t.closest || !t.closest('.pl-detail') || t.closest('.tbl-wrap, .pips, input, select, textarea, .pl-endmodal')) return;
    swipe = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, t: Date.now() };
  }, { passive: true });
  document.addEventListener('touchend', (ev) => {
    if (!swipe || !G) return;
    const p = ev.changedTouches[0], dx = p.clientX - swipe.x, dy = p.clientY - swipe.y, quick = Date.now() - swipe.t < 700;
    swipe = null;
    if (quick && Math.abs(dx) > 70 && Math.abs(dy) < 50) stepUnit(dx < 0 ? 1 : -1);
  }, { passive: true });
  function renderTop() {
    const r = roster();
    $('#topbar-roster').innerHTML = `<span class="pill play-pill">▶ PLAY<span class="tb-long-phone"> MODE</span></span><span class="pl-title tb-hide-phone">${A.esc(r.name)}</span>
      <span class="pill sub tb-hide-phone">${E.rosterCost(r, cat().ptsType)} pts</span><span class="spacer"></span>
      <button class="btn sm tb-hide-phone" data-act="pl-scores" title="Victory points scored in each battle round">📊 Scores</button>
      <button class="btn sm tb-hide-phone" data-act="pl-wound-chart" title="Wound roll reminder">🎲 Wound roll</button>
      <button class="btn sm tb-hide-phone ${G.local ? 'on-local' : ''}" data-act="pl-local" title="Play a second list on this device">👥${G.local ? '' : ' 2 players'}</button>
      ${window.Live ? `<button class="btn sm live-btn ${G.live ? 'on ' + liveStatus() : ''}" data-act="pl-live" title="Share this game live with your opponent">📡<span class="tb-long-phone"> ${G.live ? A.esc(Live.showCode(G.live.code)) : 'Live'}</span></button>` : ''}
      <button class="btn sm" data-act="pl-undo" ${history.length ? '' : 'disabled'} title="Undo last game change">↶<span class="tb-long-phone"> Undo</span></button>
      <button class="btn sm tb-hide-phone" data-act="pl-reset">New game</button>
      <button class="btn sm primary tb-hide-phone" data-act="pl-exit">✕ Exit play mode</button>
      <button class="btn sm tb-more" data-act="pl-more" title="More">⋯</button>
      ${menuOpen ? `<div class="tb-menu">
        <button class="btn" data-act="pl-scores">📊 Score by round</button>
        <button class="btn" data-act="pl-wound-chart">🎲 Wound roll</button>
        ${window.Live ? `<button class="btn" data-act="pl-live">📡 ${G.live ? 'Live game ' + A.esc(Live.showCode(G.live.code)) : 'Live game – share or join'}</button>` : ''}
        <button class="btn" data-act="pl-local">👥 ${G.local ? 'Two players – ' + A.esc(G.opp.name) : 'Two players on this device'}</button>
        <button class="btn" data-act="pl-army">📜 Army &amp; detachment rules</button>
        <button class="btn" data-act="pl-reset">New game</button>
        <button class="btn primary" data-act="pl-exit">✕ Exit play mode</button></div>` : ''}`;
  }
  function counter(side, field, label) {
    if (side === 'opp' && OPP && OPP.local) side = 'me';   // inside the opponent's (pl-local) panel: their own "me"
    const lock = side === 'opp' && scoresLive();
    const dis = lock ? 'disabled title="Your opponent updates this on their phone"' : '';
    const val = OPP && OPP.local && arguments[0] === 'opp' ? G.opp[field] : G[side][field];
    return `<div class="ctr"><span class="ctr-l">${label}</span><button class="ctr-b" data-act="pl-add" data-side="${side}" data-f="${field}" data-n="-1" ${dis}>−</button><span class="ctr-v">${val}</span><button class="ctr-b" data-act="pl-add" data-side="${side}" data-f="${field}" data-n="1" ${dis}>+</button></div>`;
  }
  function scoreboard() {
    const tot = (x) => x.pri + x.sec;
    const turnName = G.turn === 'me' ? 'Your turn' : `${A.esc(G.opp.name)}'s turn`;
    // phones: a one-line summary; tap ▾ for the full counters
    const mini = `<div class="pl-mini">
      <span class="mini-side ${G.turn === 'me' ? 'active' : ''}">You <b>${tot(G.me)}</b><small>CP ${G.me.cp}</small></span>
      <span class="mini-mid" data-act="pl-scoretoggle">R${G.round}${G.round > LAST_ROUND ? ' OT' : ''} · ${G.turn === 'me' ? 'You' : A.esc(G.opp.name)}<br><b>${PHASES[G.phase]}</b></span>
      <span class="mini-side ${G.turn === 'opp' ? 'active' : ''}">${oppLinked() ? presenceDot() : ''}${A.esc(G.opp.name.length > 9 ? G.opp.name.slice(0, 8) + '…' : G.opp.name)} <b>${tot(G.opp)}</b><small>CP ${G.opp.cp}</small></span>
      ${G.ended ? '<button class="btn sm primary" data-act="pl-endshow">🏁</button>' : `<button class="btn sm primary" data-act="pl-next">${lastPhaseOfGame() ? 'End 🏁' : 'Next ▸'}</button>`}
      <button class="btn sm" data-act="pl-scoretoggle" title="${scoreOpen ? 'Hide' : 'Show'} the full scoreboard">${scoreOpen ? '▴' : '▾'}</button></div>`;
    return `<div class="pl-score ${scoreOpen ? 'open' : ''}">
      <div class="side me ${G.turn === 'me' ? 'active' : ''}"><div class="side-h">You <span class="vp-total">${tot(G.me)} VP</span></div>
        <div class="ctrs">${counter('me', 'cp', 'CP')}${counter('me', 'pri', 'Primary')}${counter('me', 'sec', 'Secondary')}</div></div>
      <div class="pl-round">
        <div class="rnd"><button class="ctr-b" data-act="pl-round" data-n="-1">−</button><span>Battle round <b>${G.round}</b>${G.round > LAST_ROUND ? ' <span class="ot-tag">Overtime</span>' : ''}</span><button class="ctr-b" data-act="pl-round" data-n="1">+</button></div>
        <div class="turn" data-act="pl-turn" title="Click to switch turn">${turnName}</div>
        <div class="phases">${PHASES.map((p, i) => `<button class="ph ${i === G.phase ? 'on' : ''}" data-act="pl-phase" data-i="${i}">${p}</button>`).join('')}</div>
        <div class="rnd-actions">${G.ended ? '<button class="btn sm primary" data-act="pl-endshow">🏁 Game over – results</button>' : `<button class="btn sm primary" data-act="pl-next">${lastPhaseOfGame() ? 'End battle 🏁' : 'Next phase ▸'}</button>`}
          ${!G.ended && G.phase === 0 ? '<button class="btn sm" data-act="pl-cpboth" title="Each player gains 1 CP at the start of the Command phase">+1 CP each</button>' : ''}</div>
      </div>
      <div class="side opp ${G.turn === 'opp' ? 'active' : ''} ${OPP && OPP.local ? 'pl-local' : ''}"><div class="side-h"><input class="opp-name" data-act-input="pl-oppname" value="${A.esc(G.opp.name)}" ${oppLinked() || (OPP && OPP.local) ? 'readonly title="Your opponent\'s name, from their phone"' : ''}>${oppLinked() ? presenceDot() : ''}${scoresLive() ? ' <span class="live-tag">LIVE</span>' : ''}${takeoverBtn()} <span class="vp-total">${tot(G.opp)} VP</span></div>
        <div class="ctrs">${counter('opp', 'cp', 'CP')}${counter('opp', 'pri', 'Primary')}${counter('opp', 'sec', 'Secondary')}</div></div>
      ${mini}
    </div>`;
  }
  function markChips(key) {
    const m = (G.units[key] || {}).marks || {};
    const on = [];
    const now = actNow();
    if (m.bs) on.push('<span class="mk bad">⚠ Battle-shocked</span>');
    TURN_MARKS.forEach(([k, l]) => { if (m[k]) on.push(`<span class="mk done ${now && now.mark === k ? 'now' : ''}">✓ ${l}</span>`); });
    return on.join('');
  }
  // the phase where each unit is activated in turn: Shooting (your turn) and Fight (both turns)
  function actNow() {
    if (!G || G.ended || RO || !G.begun) return null;
    if (G.phase === 2 && G.turn === 'me') return { mark: 'shot', verb: 'shoot', done: 'Shot' };
    if (G.phase === 4) return { mark: 'fought', verb: 'fight', done: 'Fought' };
    return null;
  }
  function listHtml(cs) {
    const alive = [], dead = [], reserve = [];
    // embarked units are listed straight after their transport
    const order = [];
    cs.filter(c => !embIn(c.key) || !cs.some(x => x.key === embIn(c.key))).forEach(c => { order.push(c); cs.filter(x => embIn(x.key) === c.key).forEach(x => order.push(x)); });
    const now = actNow(); let toAct = 0;
    order.forEach(c => {
      const sts = c.members.map(status);
      const allDead = sts.every(x => x.dead);
      const emb = embIn(c.key);
      const acted = now && !allDead && !offTable(c.key) ? !!(((G.units[c.members[0].key] || {}).marks || {})[now.mark]) : null;
      if (acted === false) toAct++;
      const html = `<div class="pl-card ${c.key === (RO ? oppSel : sel) && (RO ? oppTab : tab) === 'unit' ? 'sel' : ''} ${allDead ? 'dead' : ''} ${emb && !allDead ? 'embarked' : ''} ${acted ? 'acted' : ''}" data-act="pl-sel" data-k="${A.esc(c.key)}">
        <div class="pc-name"><span class="pc-dot ${allDead ? 'dead' : (((G.units[c.members[0].key] || {}).marks || {}).bs) ? 'bs' : sts.some(x => x.half) ? 'half' : ''}"></span>${c.members.map((u, i) => `${i ? '<span class="muted"> + </span>' : ''}${A.esc(name(u.s))}`).join('')}</div>
        <div class="pc-stat">${c.members.map((u, i) => { const st = sts[i]; return `<span class="pc-m ${st.dead ? 'dead' : st.half ? 'half' : ''}">${st.single ? `${st.wNow}/${st.wStart} W` : `${st.alive}/${st.start} models`}<span class="pc-suf">${st.dead ? ' – destroyed' : st.half ? ' – half-strength or less' : ''}</span></span>`; }).join('')}</div>
        <div class="pc-marks">${!allDead && c.members.some(u => damagedNow(u)) ? '<span class="mk dmg">Damaged</span>' : ''}${emb && !allDead ? `<span class="mk emb">🚚 Embarked${cardByKey(emb) ? ' in ' + cardName(cardByKey(emb)) : ''}</span>` : ''}${inResSelf(c.key) && !emb && !allDead ? '<span class="mk res">In reserves</span>' : ''}${!allDead && isTransport(c) && embarkedIn(c.key).length ? `<span class="mk emb">🚚 ${embarkedIn(c.key).length} embarked</span>` : ''}${markChips(c.members[0].key)}</div>
      </div>`;
      (allDead ? dead : inRes(c.key) ? reserve : alive).push(html);
    });
    const actLine = now ? `<div class="pl-toact ${toAct ? '' : 'all'}">${toAct ? `<b>${toAct}</b> unit${toAct === 1 ? '' : 's'} still to ${now.verb}` : `✓ Every unit has ${now.verb === 'shoot' ? 'shot' : 'fought'}`}<span class="muted small"> · mark each one ${now.done} when it's done</span></div>` : '';
    return `<button class="pl-army ${(RO ? oppTab : tab) === 'army' ? 'sel' : ''}" data-act="pl-army" title="Army &amp; detachment rules">📜<span class="pa-txt"> Army &amp; detachment rules</span></button>${actLine}
      ${alive.join('')}${reserve.length ? `<div class="pl-dead-h">In strategic reserves</div>${reserve.join('')}` : ''}${dead.length ? `<div class="pl-dead-h">Destroyed</div>${dead.join('')}` : ''}`;
  }
  function trackerHtml(u, idx, c) {
    const st = status(u);
    const rows = st.groups.map(g => {
      const ms = mstate(u.key, g.key);
      const alive = Math.max(0, g.count - ms.lost);
      const pips = g.w > 1 && alive ? `<div class="pips" title="Wounds left on the damaged model – tap to set">${Array.from({ length: g.w }, (_, i) => `<span class="pip ${i < g.w - ms.dmg ? 'on' : ''}" data-act="pl-wset" data-k="${A.esc(u.key)}" data-g="${A.esc(g.key)}" data-w="${g.w}" data-p="${i + 1}"></span>`).join('')}<span class="muted small">${g.w - ms.dmg}/${g.w} W</span></div>` : '';
      return `<div class="trk ${alive ? '' : 'gone'}"><div class="trk-name">${A.esc(g.name)} <span class="muted small">(${g.w}W each)</span></div>
        <div class="trk-ctl"><span class="trk-count">${alive}/${g.count}</span>
          <button class="btn sm" data-act="pl-wound" data-k="${A.esc(u.key)}" data-g="${A.esc(g.key)}" data-w="${g.w}" data-n="1" ${alive ? '' : 'disabled'}>−1 wound</button>
          <button class="btn sm" data-act="pl-kill" data-k="${A.esc(u.key)}" data-g="${A.esc(g.key)}" data-n="1" ${alive ? '' : 'disabled'}>−1 model</button>
          <button class="btn sm" data-act="pl-kill" data-k="${A.esc(u.key)}" data-g="${A.esc(g.key)}" data-n="-1" ${ms.lost || ms.dmg ? '' : 'disabled'} title="Bring back a model / heal">＋</button></div>
        ${pips}</div>`;
    }).join('');
    const marks = (G.units[u.key] || {}).marks || {};
    const once = onceAbilities(u); const used = (G.units[u.key] || {}).once || {};
    return `<div class="trk-box ${trkMin ? 'min' : ''}"><div class="trk-head"><b>${A.esc(name(u.s))}</b>
        ${trkMin ? `<span class="trk-sum">${st.single ? `${st.wNow}/${st.wStart} W` : `${st.alive}/${st.start} models`}</span>` : ''}
        <span class="${st.dead ? 'bad' : st.half ? 'warn' : 'muted'}">${st.dead ? 'Destroyed' : st.half ? 'At or below half-strength' : 'Above half-strength'}</span>
        ${(() => { const d = damagedNow(u); return d ? `<span class="mk dmg" title="${A.esc(d.text)}">Damaged (${d.lo}-${d.hi} W)</span>` : ''; })()}
        <button class="btn sm trk-toggle" data-act="pl-trkmin" title="${trkMin ? 'Show the wound and model counters' : 'Hide the wound and model counters on every unit (count wounds with dice instead)'}">${trkMin ? '▸ Show wounds' : '▾ Hide wounds'}</button>
        ${st.dead ? '' : `<button class="btn sm danger" data-act="pl-destroy" data-k="${A.esc(u.key)}">Destroyed</button>`}</div>
      ${trkMin ? '' : rows}
      ${idx || st.dead || RO ? '' : locationHtml(c ? c.key : u.key, c ? c.members : [u])}
      ${idx ? '' : `<div class="mk-row">${c && c.members.length > 1 ? '<span class="muted small">Whole unit:</span>' : ''}<button class="mkb ${marks.bs ? 'on bad' : ''}" data-act="pl-mark" data-k="${A.esc(u.key)}" data-m="bs">Battle-shocked</button>
        ${TURN_MARKS.map(([k, l]) => `<button class="mkb ${marks[k] ? 'on' : ''}" data-act="pl-mark" data-k="${A.esc(u.key)}" data-m="${k}">${l}</button>`).join('')}${(() => { const ck = c ? c.key : u.key; return !st.dead && !RO && G.begun && !inResSelf(ck) && !embIn(ck) ? `<button class="mkb loc-mini" data-act="pl-res" data-k="${A.esc(ck)}" data-v="1" title="Put this unit into strategic reserves">🛬 To reserves</button>` : ''; })()}</div>`}
      ${once.length ? `<div class="mk-row"><span class="muted small">Once per battle:</span>${once.map(n => `<button class="mkb once ${used[n] ? 'used' : ''}" data-act="pl-once" data-k="${A.esc(u.key)}" data-n="${A.esc(n)}">${used[n] ? '✓ ' : ''}${A.esc(n)}</button>`).join('')}</div>` : ''}
    </div>`;
  }
  // the chosen unit's controls come first, then the phase panels (mid), then its datasheet
  function detailHtml(c, mid) {
    if (!c) return (mid || '') + '<p class="muted">No units in this list.</p>';
    // Shooting / Fight phase: that phase's weapons straight under the unit's controls (the full datasheet is still below)
    const wt = G.phase === 2 && (RO || G.turn === 'me') ? 'Ranged Weapons' : G.phase === 4 ? 'Melee Weapons' : null;
    const quick = wt && !G.ended && !c.members.every(u => status(u).dead) && !offTable(c.key)
      ? c.members.map(u => A.renderDatasheet(u.s, { damaged: damagedNow(u), aliveOf: aliveOf(u), only: [wt] })).join('') : '';
    return `${c.members.map((u, i) => trackerHtml(u, i, c)).join('')}${quick}${mid || ''}
      ${c.members.map(u => A.renderDatasheet(u.s, { damaged: damagedNow(u), aliveOf: aliveOf(u) })).join('')}`;
  }

  // ------------------------------------------------------------------ "Damaged" brackets
  // e.g. "Damaged: 1-6 wounds remaining – each time this model makes an attack, subtract 1 from the Hit roll"
  // or the core "Damaged X" ability (damaged at X or fewer wounds: -1 to hit).
  let dmgCache = new WeakMap();
  function damagedRules(u) {
    if (dmgCache.has(u.s)) return dmgCache.get(u.s);
    const info = E.collectInfo(u.s, true);
    const out = [];
    const add = (nm, text) => {
      const t = String(text || '').replace(/\u00a0/g, ' ').replace(/\*\*|\^\^/g, '');
      let lo = 1, hi = null, m;
      if ((m = /Damaged:?\s*(\d+)\s*[-–]\s*(\d+)/i.exec(nm))) { lo = +m[1]; hi = +m[2]; }
      else if ((m = /^Damaged\s+(\d+)$/i.exec(nm.trim()))) { hi = +m[1]; }
      else if ((m = /(\d+)\s*[-–]\s*(\d+) wounds remaining/i.exec(t))) { lo = +m[1]; hi = +m[2]; }
      if (hi === null) return;
      const hitM = /subtract (\d+) from the Hit roll/i.exec(t) || /-(\d+) to hit rolls/i.exec(t);
      const ocM = /subtract (\d+) from (?:this model[’']?s|this models|its|that model[’']?s) Objective Control/i.exec(t);
      const halveA = /Attacks characteristics? of (?:all of )?(?:its|that model[’']?s) weapons (?:are )?halved|halve the Attacks characteristic/i.test(t);
      // anything else in the text (e.g. "can only select one ability") is shown as text
      const rest = t.replace(/^.*?wounds remaining,?\s*/i, '').replace(/subtract \d+ from (?:this model[’']?s|this models|its|that model[’']?s) Objective Control characteristic,?/ig, '')
        .replace(/(?:and )?each time this (?:model|unit) makes an attack, subtract \d+ from the Hit roll\.?/ig, '').replace(/halve the Attacks characteristic of that model[’']?s weapons,?/ig, '')
        .replace(/the Attacks characteristics of all of its weapons are halved,?/ig, '').replace(/[\s,.]+/g, ' ').trim();
      const more = /^Damaged\s+\d+$/i.test(nm.trim()) ? false : rest.replace(/^and\s*/i, '').length > 3;
      out.push({ label: nm.replace(/\s+/g, ' ').trim(), lo, hi, hit: hitM ? +hitM[1] : 0, oc: ocM ? +ocM[1] : 0, halveA, more, text: t });
    };
    info.profiles.filter(p => /^Damaged/i.test(p.name)).forEach(p => add(p.name, Object.values(p.chars).join(' ')));
    info.rules.filter(r => /^Damaged/i.test(r.name)).forEach(r => add(r.name, r.description));
    dmgCache.set(u.s, out);
    return out;
  }
  // wounds left on the model the bracket applies to: a single-model unit, or the unit's one big model
  function bracketWounds(u) {
    const st = status(u);
    if (st.dead) return null;
    if (st.single) return { w: st.wNow };
    const g = st.groups.filter(x => x.count === 1 && x.w > 1).sort((a, b) => b.w - a.w)[0];
    if (!g) return null;
    const ms = (G.units[u.key] && G.units[u.key].m[g.key]) || { lost: 0, dmg: 0 };
    if (ms.lost) return null;
    // only that model's weapons are affected
    let model = null;
    const rec = (x) => x.children.forEach(c => { if (!model && c.node.type === 'model' && E.ev(c).name === g.name) model = c; else rec(c); });
    rec(u.s);
    const only = model ? new Set(E.collectInfo(model, true).profiles.filter(p => /Weapons/.test(p.typeName || '')).map(p => p.name)) : null;
    return { w: g.w - ms.dmg, only, model: g.name };
  }
  function damagedNow(u) {
    const rs = damagedRules(u);
    if (!rs.length) return null;
    const b = bracketWounds(u);
    if (!b) return null;
    const r = rs.find(x => b.w >= x.lo && b.w <= x.hi);
    return r ? Object.assign({ wounds: b.w, only: b.only, model: b.model }, r) : null;
  }
  // Battle-shock step: in your Command phase, each unit that is battle-shocked or at/below half-strength rolls 2D6 vs Ld.
  // Passing removes battle-shock; failing makes the unit battle-shocked. Nothing clears automatically.
  function ldOf(u) {
    const p = E.collectInfo(u.s, true).profiles.find(x => x.typeName === 'Unit');
    if (!p) return '';
    const k = Object.keys(p.chars).find(id => /^L[Dd]$/.test(charName(p, id)));
    return k ? p.chars[k] : '';
  }
  function bsStepHtml(cs) {
    if (!(G.turn === 'me' && G.phase === 0)) return '';
    const res = (G.bsTests && G.bsTests[G.round]) || {};
    const rows = [];
    cs.forEach(c => {
      // an attached unit tests as one unit (the bodyguard's card key holds its markers)
      const sts = c.members.map(status);
      if (sts.every(x => x.dead) || offTable(c.key)) return;
      const marks = (G.units[c.key] || {}).marks || {};
      const r = res[c.key];
      const before = (G.bsBefore || {})[G.round + '|' + c.key];
      const wasShocked = r ? !!before : !!marks.bs;     // describe the unit as it was when it rolled
      const half = c.members.length > 1 ? (() => { const a = sts.reduce((n, x) => n + x.alive, 0), t = sts.reduce((n, x) => n + x.start, 0); return a * 2 <= t; })() : sts[0].half;
      if (!r && !wasShocked && !half) return;
      const why = [wasShocked ? 'battle-shocked' : '', half ? 'at or below half-strength' : ''].filter(Boolean).join(', ') || 'tested';
      const ld = c.members.map(ldOf).filter(Boolean).sort()[0] || '?';
      rows.push(`<div class="bs-row ${r || ''}"><div><b>${c.members.map(u => A.esc(name(u.s))).join(' + ')}</b><div class="muted small">${why} · Ld ${A.esc(ld)} (roll 2D6)</div></div>
        <div class="bs-btns">${r ? `<span class="bs-res ${r}">${r === 'pass' ? '✓ Passed' : '✗ Failed – battle-shocked'}</span><button class="btn sm" data-act="pl-bsundo" data-k="${A.esc(c.key)}">change</button>`
          : `<button class="btn sm bs-pass" data-act="pl-bs" data-k="${A.esc(c.key)}" data-r="pass">Passed</button><button class="btn sm bs-fail" data-act="pl-bs" data-k="${A.esc(c.key)}" data-r="fail">Failed</button>`}</div></div>`);
    });
    if (!rows.length) return `<div class="bs-step none">Battle-shock step: no units need to test this turn.</div>`;
    const left = rows.length - Object.keys(res).filter(k => cs.some(c => c.key === k)).length;
    // (rows include units already rolled this phase, so the count stays right)
    return `<div class="bs-step"><div class="bs-h">⚠ Battle-shock step – ${left > 0 ? left + ' unit(s) still to test' : 'all tests done'}</div>
      <div class="muted small">Each unit that is battle-shocked or at/below half-strength rolls 2D6 against its Leadership. Passing removes battle-shock; failing means it is battle-shocked.</div>${rows.join('')}</div>`;
  }
  function armyHtml() {
    const html = A.armyRulesHtml(roster());
    return html ? `<div class="pl-armyrules">${html}</div>` : '<p class="muted">No detachment selected.</p>';
  }

  // ------------------------------------------------------------------ phase reminders
  // Abilities and rules whose text mentions a phase, grouped so each shows once with the units that have it.
  let remCache = null, remOpen = true;
  const rememberPanel = (k, v) => { try { localStorage.setItem('olb.play.' + k, v ? '1' : '0'); } catch (e) { /* ignore */ } };
  const panelPref = (k) => { try { return localStorage.getItem('olb.play.' + k) !== '0'; } catch (e) { return true; } };
  remOpen = panelPref('remOpen');
  const remExpanded = new Set();
  const STAT_TYPES = ['Unit', 'Ranged Weapons', 'Melee Weapons', 'Transport'];
  function splitSentences(text) { return String(text || '').replace(/ /g, ' ').replace(/\*\*|\^\^/g, '').replace(/\s*\n+\s*/g, ' ').split(/(?<=[.!?:])\s+(?=[A-Z■•(])/); }
  // A trigger like "At the start of your turn" only counts at the start of a sentence or clause,
  // not in "…was within Engagement Range at the start of the turn".
  const CLAUSE = String.raw`(?:^|[,:;■•–-]\s*)`;
  const reAt = (body) => new RegExp(CLAUSE + String.raw`at the ` + body, 'i');
  function classifyPhases(text) {
    const out = [];
    const sents = splitSentences(text).map(st0 => ({
      st0,
      // durations and "as if" don't say when the ability is used
      st: st0.trim()
        .replace(/as if it were (your|the|your opponent['’]s) \w+ phase/gi, '')
        .replace(/until the (start|end) of (your |the |your opponent['’]s |that |this )?(next )?(\w+ )?phase/gi, '')
        .replace(/until the (start|end) of (your |the |your opponent['’]s |that |this )?(next )?(turn|battle round|battle)/gi, ''),
    }));
    // "at the start of any phase", "at the end of a phase": every phase
    const anyHits = sents.filter(x => reAt(String.raw`(start|end) of (any|each|every|a|the) phase`).test(x.st)).map(x => x.st0);
    PHASES.forEach((P, i) => {
      let me = false, opp = false, any = false, round = false, first = false; const hits = [];
      for (const { st0, st } of sents) {
        let m = false;
        if (new RegExp(`opponent['’]s ${P} phase`, 'i').test(st)) { opp = true; m = true; }
        if (new RegExp(String.raw`\byour ${P} phase`, 'i').test(st)) { me = true; m = true; }
        if (!m && new RegExp(String.raw`\b${P} phase`, 'i').test(st)) { any = true; m = true; }
        if (i === 0) {
          if (reAt(String.raw`start of the first battle round`).test(st)) { first = true; m = true; }
          else if (reAt(String.raw`start of (the|each|every|a) battle round`).test(st)) { round = true; m = true; }
          else if (reAt(String.raw`start of (your|your opponent['’]s|each|every|a|the) turn`).test(st)) {
            if (/opponent['’]s turn/i.test(st)) opp = true; else if (/your turn/i.test(st)) me = true; else any = true; m = true;
          }
        }
        if (i === 1 && !m && /Reinforcements step/i.test(st)) { me = true; m = true; }
        if (i === 4) {
          if (reAt(String.raw`end of (the|each|every|a) battle round`).test(st)) { round = true; m = true; }
          else if (reAt(String.raw`end of (the|each|every|a|your|your opponent['’]s) turn`).test(st)) {
            if (/opponent['’]s turn/i.test(st)) opp = true; else if (/your turn/i.test(st)) me = true; else any = true; m = true;
          }
        }
        if (m) hits.push(st0);
      }
      // start of the battle round: first player's Command phase; end of the battle round: second player's Fight phase
      if (hits.length) out.push({ phase: i, who: any || (me && opp) ? 'both' : me ? 'me' : opp ? 'opp' : first ? 'round1' : 'round', hits });
      else if (anyHits.length) out.push({ phase: i, who: 'any', hits: anyHits });
    });
    return out;
  }
  function buildReminders() {
    const map = new Map();
    const add = (group, item, unitKey, unitName) => {
      const text = item.text || '';
      if (!text) return;
      const k = group + '|' + item.name + '|' + text;
      let r = map.get(k);
      if (!r) {
        const ph = classifyPhases(text);
        if (!ph.length) { map.set(k, null); return; }
        r = { group, name: item.name, source: item.source || '', text, ph, units: [] };
        map.set(k, r);
      }
      if (r && unitKey && !r.units.some(u => u.key === unitKey)) r.units.push({ key: unitKey, name: unitName });
    };
    try { (A.armyRuleItems ? A.armyRuleItems(roster()) : []).forEach(i => add('army', i, null, null)); } catch (e) { /* ignore */ }
    units().forEach(u => {
      const info = E.collectInfo(u.s, true);
      info.profiles.filter(p => !STAT_TYPES.includes(p.typeName)).forEach(p => add('unit', { name: p.name, text: Object.values(p.chars).join('\n') }, u.key, name(u.s)));
      info.rules.forEach(r => add('rule', { name: r.name, text: r.description }, u.key, name(u.s)));
    });
    return [...map.values()].filter(Boolean);
  }
  function remindersNow() {
    if (!remCache) remCache = buildReminders();
    const who = G.turn;
    const alive = new Set(units().filter(u => !status(u).dead).map(u => u.key));
    const out = [];
    for (const r of remCache) {
      const roundTurn = G.phase === 0 ? G.turn === G.first : G.turn !== G.first;
      const p = r.ph.find(x => x.phase === G.phase && (x.who === 'both' || x.who === 'any' || x.who === who || (x.who === 'round' && roundTurn) || (x.who === 'round1' && roundTurn && G.round === 1)));
      if (!p) continue;
      const us = r.units.filter(u => alive.has(u.key));
      if (r.group !== 'army' && !us.length) continue;
      out.push({ r, hits: p.hits, us, grp: p.who === 'any' ? 'any' : r.group });
    }
    const order = { army: 0, unit: 1, rule: 2, any: 3 };
    return out.sort((a, b) => order[a.grp] - order[b.grp] || a.r.name.localeCompare(b.r.name));
  }
  function remindersHtml() {
    if (G.ended) return '';
    const list = remindersNow();
    const P = PHASES[G.phase];
    const whose = G.turn === 'me' ? `Your ${P} phase` : `${A.esc(G.opp.name)}'s ${P} phase`;
    const hl = (t) => A.esc(t.replace(/\*\*|\^\^/g, '')).replace(new RegExp(`((?:your |your opponent['’]s |opponent['’]s |each |the |a |any )?${P} phase|Reinforcements step|(?:start|end) of (?:any|each|every|a|the) phase|(?:start|end) of [^,.]*?(?:battle round|turn))`, 'gi'), '<mark>$1</mark>');
    const total = remCache ? remCache.length : 0;
    const uNames = (us) => us.length > 4 ? `${us.length} units` : us.map(u => A.esc(u.name)).join(', ');
    const head = { army: 'Army & detachment', unit: 'Unit abilities', rule: 'Rules', any: 'Any phase' };
    let last = null, rows = '';
    list.forEach(({ r, hits, us, grp }) => {
      if (grp !== last) { rows += `<div class="rem-h">${head[grp]}</div>`; last = grp; }
      const id = r.group + '|' + r.name + '|' + r.text.length;
      const open = remExpanded.has(id);
      rows += `<div class="rem-item ${open ? 'open' : ''}" data-act="pl-rem" data-k="${A.esc(id)}" title="Click to ${open ? 'hide' : 'show'} the full text">
        <div class="rem-name"><b>${A.esc(r.name)}</b>${r.group === 'army' ? (r.source ? ` <span class="muted small">– ${A.esc(r.source)}</span>` : '') : ` <span class="muted small">– ${uNames(us)}</span>`}</div>
        <div class="rem-text">${open ? A.fmt(r.text) : hits.map(hl).join(' ')}</div></div>`;
    });
    return `<div class="pl-rem ${remOpen ? '' : 'closed'}">
      <div class="rem-top" data-act="pl-remtoggle"><b>📋 ${whose}</b> <span class="muted">· ${list.length ? list.length + ' reminder' + (list.length > 1 ? 's' : '') : 'nothing from your army'}</span><span class="spacer"></span><span class="muted small">${remOpen ? 'Hide ▴' : 'Show ▾'}</span></div>
      ${remOpen && list.length ? `<div class="rem-list">${rows}<div class="muted small rem-foot">Abilities found in your army's rules text that mention this phase. Click one to see its full text.</div></div>` : ''}
    </div>`;
  }

  // ------------------------------------------------------------------ strategic reserves (core rules 20, 23)
  let pendingToast = '';
  // a unit embarked within a TRANSPORT is wherever its transport is
  const embIn = (key) => { const t = G.units[key] && G.units[key].emb; return t && t !== key ? t : null; };
  const inResSelf = (key) => !!(G.units[key] && G.units[key].res);
  const inRes = (key) => { const t = embIn(key); return t ? inResSelf(t) : inResSelf(key); };
  const offTable = (key) => !!embIn(key) || inRes(key);   // not on the battlefield
  function catNames(u) { const e = E.ev(u.s); return [...e.cats].map(id => cat().catName(id)); }
  const isAircraft = (c) => c.members.some(u => catNames(u).some(n => /^Aircraft$/i.test(n)));
  const hasDeepStrike = (c) => c.members.every(u => { const i = E.collectInfo(u.s, true); return i.rules.some(r => /^Deep Strike$/i.test(r.name)) || i.profiles.some(p => /^Deep Strike$/i.test(p.name)); });
  const cardPts = (c) => c.members.reduce((a, u) => a + E.totalCost(u.s, cat().ptsType), 0);
  const cardName = (c) => c.members.map(u => A.esc(name(u.s))).join(' + ');
  const cardDead = (c) => c.members.every(u => status(u).dead);
  const transportCap = (c) => { for (const u of c.members) { const i = E.collectInfo(u.s, false); const p = i.profiles.find(x => x.typeName === 'Transport'); if (p) return Object.values(p.chars).join(' '); } return null; };
  const isTransport = (c) => transportCap(c) !== null || c.members.some(u => catNames(u).some(n => /^Transport$/i.test(n)));
  const cardByKey = (k) => cards().find(c => c.key === k);
  const embarkedIn = (tkey) => cards().filter(c => embIn(c.key) === tkey);
  // points that count towards the strategic reserves limit: the unit plus anything embarked in it
  const resPtsOf = (c) => cardPts(c) + embarkedIn(c.key).reduce((a, x) => a + cardPts(x), 0);
  // AIRCRAFT units must start the battle in strategic reserves
  function initReserves() {
    if (G.resInit) return;
    G.resInit = true;
    if (G.round > 1 || G.phase > 0 || G.turn !== G.first) { G.begun = true; save(); return; }   // a game saved before this feature
    cards().forEach(c => { if (isAircraft(c)) U(c.key).res = true; });
    save();
  }
  function setReserve(key, on) {
    const st = U(key);
    if (on) { st.res = true; if (G.begun) st.rep = true; }   // put in reserves during the battle = repositioned unit
    else { st.res = false; if (G.begun) st.ing = true; }
  }
  function arrive(key) {
    const st = U(key); st.res = false; st.ing = true; st.arr = G.round;
    embarkedIn(key).forEach(c => { U(c.key).ing = true; });   // embarked units arrived with their transport
  }
  function embark(key, tkey) {
    const st = U(key);
    if (!tkey) { delete st.emb; if (G.begun) st.ing = true; return; }       // disembarked = on the battlefield
    if (tkey === key || embIn(tkey)) return;
    st.emb = tkey; st.res = false;
  }
  function destroyCard(c) { c.members.forEach(u => modelGroups(u).forEach(g => { const ms = mstate(u.key, g.key); ms.lost = g.count; ms.dmg = 0; })); }
  // end of the opponent's turn: AIRCRAFT on the battlefield go back into strategic reserves
  function aircraftToReserves() {
    const moved = cards().filter(c => isAircraft(c) && !inRes(c.key) && !cardDead(c));
    moved.forEach(c => { const st = U(c.key); st.res = true; st.rep = true; });
    if (moved.length) pendingToast += `Aircraft returned to strategic reserves: ${moved.map(c => c.members.map(u => name(u.s)).join(' + ')).join(', ')}. `;
  }
  // end of battle round 3: units that never made an ingress move are destroyed (repositioned units excepted)
  function reservesLost() {
    const lost = cards().filter(c => { const st = G.units[c.key] || {}; return !embIn(c.key) && st.res && !st.ing && !st.rep && !cardDead(c); });
    lost.slice().forEach(t => embarkedIn(t.key).forEach(c => { if (!cardDead(c)) lost.push(c); }));
    lost.forEach(destroyCard);
    if (lost.length) pendingToast += `Never arrived from strategic reserves, so destroyed at the end of battle round 3: ${lost.map(c => c.members.map(u => name(u.s)).join(' + ')).join(', ')} (Undo reverses this). `;
  }
  function embarkSelect(key) {
    const c = cardByKey(key);
    if (!c || isTransport(c)) return '';
    const ts = cards().filter(t => t.key !== key && isTransport(t) && !embIn(t.key) && !cardDead(t));
    if (!ts.length) return '';
    const cur = embIn(key);
    return `<select class="emb-sel" data-act-input="pl-emb" data-k="${A.esc(key)}">
      <option value="">${cur && G.begun ? 'Disembark' : 'Not embarked'}</option>
      ${ts.map(t => `<option value="${A.esc(t.key)}" ${cur === t.key ? 'selected' : ''}>🚚 Embarked in ${cardName(t)}</option>`).join('')}</select>`;
  }
  function locationHtml(key, members) {
    const c = { key, members };
    const emb = embIn(key);
    const on = inResSelf(key) && !emb;
    const t = emb && cardByKey(emb);
    const transportInfo = (() => {
      const full = cardByKey(key);
      if (!full || !isTransport(full)) return '';
      const inside = embarkedIn(key);
      const cap = transportCap(full);
      return `<div class="emb-info"><span class="muted small">🚚 Transport${cap ? ` – <i>${A.esc(cap.length > 160 ? cap.slice(0, 157) + '…' : cap)}</i>` : ''}</span>
        <div>${inside.length ? 'Embarked: ' + inside.map(x => `<b>${cardName(x)}</b> <button class="btn sm" data-act="pl-disembark" data-k="${A.esc(x.key)}">Disembark</button>`).join(' ') : '<span class="muted small">Nothing embarked.</span>'}</div></div>`;
    })();
    if (emb) return `<div class="mk-row"><span class="muted small">${members.length > 1 ? 'Whole unit:' : 'Location:'}</span>
      <span class="mk emb">🚚 Embarked in ${t ? cardName(t) : 'a transport'}${t && inResSelf(emb) ? ' (in strategic reserves)' : ''}</span>
      ${t && cardDead(t) ? '<span class="bad small">Its transport is destroyed – disembark this unit.</span>' : ''}
      <button class="btn sm" data-act="pl-disembark" data-k="${A.esc(key)}">Disembark</button></div>`;
    return `${transportInfo}<div class="mk-row loc-row ${G.begun && !on ? 'loc-quiet' : ''}"><span class="muted small">${members.length > 1 ? 'Whole unit:' : 'Location:'}</span>
      <button class="mkb ${on ? '' : 'on'}" data-act="pl-res" data-k="${A.esc(key)}" data-v="0">On the battlefield</button>
      <button class="mkb ${on ? 'on res' : ''}" data-act="pl-res" data-k="${A.esc(key)}" data-v="1">In strategic reserves</button>
      ${embarkSelect(key)}
      ${hasDeepStrike(c) ? '<span class="mk ds" title="Can be set up anywhere more than 8&quot; horizontally from all enemy units when it makes an ingress move">Deep Strike</span>' : ''}
      ${isAircraft(c) ? '<span class="mk ds" title="Starts in strategic reserves; returns to reserves at the end of your opponent\'s turn">Aircraft</span>' : ''}</div>`;
  }
  function reservesHtml(cs) {
    if (G.ended) return '';
    const live = cs.filter(c => !cardDead(c));
    const res = live.filter(c => inResSelf(c.key) && !embIn(c.key));
    const limit = Math.floor((roster().costLimit || 0) / 2);
    const resPts = res.reduce((a, c) => a + resPtsOf(c), 0);
    const ptsLine = limit ? `<span class="${resPts > limit ? 'bad' : 'muted'}">${resPts} / ${limit} pts in reserves${resPts > limit ? ' – over the 50% limit!' : ' (max 50% of your points limit)'}</span>` : '';
    const tag = (c) => `${hasDeepStrike(c) ? ' <span class="mk ds">Deep Strike</span>' : ''}${isAircraft(c) ? ' <span class="mk ds">Aircraft</span>' : ''}`;
    // before the battle: choose which units start in reserves
    if (!G.begun) {
      const ordered = [];
      live.filter(c => !embIn(c.key)).forEach(c => { ordered.push(c); live.filter(x => embIn(x.key) === c.key).forEach(x => ordered.push(x)); });
      const rows = ordered.map(c => {
        const emb = embIn(c.key);
        const inside = embarkedIn(c.key);
        const btn = emb ? '' : `<button class="btn sm ${inResSelf(c.key) ? 'primary' : ''}" data-act="pl-res" data-k="${A.esc(c.key)}" data-v="${inResSelf(c.key) ? 0 : 1}">${inResSelf(c.key) ? '✓ In reserves' : 'Put in reserves'}</button>`;
        return `<div class="res-row ${emb ? 'embarked' : ''}"><div><b>${cardName(c)}</b>${tag(c)} <span class="muted small">${cardPts(c)} pts${inside.length ? ` + ${inside.reduce((a, x) => a + cardPts(x), 0)} pts embarked` : ''}</span>${isTransport(c) ? ' <span class="mk emb">🚚 Transport</span>' : ''}</div>
          <div class="res-ctl">${embarkSelect(c.key)}${btn}</div></div>`;
      }).join('');
      return `<div class="pl-res ${resOpen ? '' : 'closed'}"><div class="rem-top" data-act="pl-restoggle"><b>🛬 Strategic reserves – before the battle</b> <span class="muted">· ${res.length} unit${res.length === 1 ? '' : 's'}</span><span class="spacer"></span>${ptsLine}<span class="muted small" style="margin-left:8px">${resOpen ? 'Hide ▴' : 'Show ▾'}</span></div>
        ${resOpen ? `<div class="rem-list"><div class="muted small">Choose units to hold back in the Declare Battle Formations step, and which units start embarked in a transport. Units embarked in a transport that's in reserves count towards the 50% limit. Reserves arrive from battle round 2 with an ingress move; any that haven't arrived by the end of battle round 3 are destroyed. Aircraft must start in reserves.</div>${rows || '<p class="muted">No units.</p>'}</div>` : ''}</div>`;
    }
    if (!res.length || G.phase !== 1) return '';
    const mine = G.turn === 'me';
    if (mine && G.round < 2) return `<div class="pl-res"><div class="rem-top"><b>🛬 Strategic reserves</b><span class="muted">&nbsp;· ${res.length} unit${res.length === 1 ? '' : 's'} – they can't arrive until battle round 2.</span></div></div>`;
    if (!mine && G.round < 2) return '';
    const notes = mine ? [
      'Each unit makes an <b>ingress move</b>: set it up wholly within 6" of a battlefield edge and more than 8" horizontally from all enemy units.',
      G.round < 3 ? 'Before battle round 3, no models can be set up in your opponent\'s deployment zone (Deep Strike units excepted).' : '',
      'Deep Strike units can instead be set up anywhere more than 8" horizontally from all enemy units.',
      G.round === 3 ? '<span class="bad">Units that haven\'t arrived by the end of this battle round are destroyed.</span>' : '',
    ].filter(Boolean) : ['<b>Rapid Ingress</b> (1 CP, end of your opponent\'s Movement phase): one unit (not Aircraft) can make an ingress move.'];
    const list = res.filter(c => mine || !isAircraft(c));
    if (!list.length) return '';
    const rows = list.map(c => `<div class="res-row"><div><b>${cardName(c)}</b>${tag(c)}${embarkedIn(c.key).length ? ` <span class="muted small">with ${embarkedIn(c.key).map(cardName).join(', ')} embarked</span>` : ''}</div>
      <button class="btn sm primary" data-act="pl-arrive" data-k="${A.esc(c.key)}" ${mine ? '' : 'data-cp="1"'}>${mine ? 'Arrived ✓' : 'Arrived (−1 CP)'}</button></div>`).join('');
    return `<div class="pl-res"><div class="rem-top"><b>🛬 ${mine ? 'Arriving from strategic reserves' : 'Rapid Ingress'}</b><span class="muted">&nbsp;· ${res.length} unit${res.length === 1 ? '' : 's'} in reserves</span></div>
      <div class="rem-list"><ul class="res-notes">${notes.map(n => `<li>${n}</li>`).join('')}</ul>${rows}</div></div>`;
  }
  let resOpen = panelPref('resOpen');

  // ------------------------------------------------------------------ score history by battle round
  let scoresOpen = false;
  function logScore(side, f, d) {
    if (!G.hist) G.hist = {};
    const h = G.hist[G.round] || (G.hist[G.round] = { me: { pri: 0, sec: 0 }, opp: { pri: 0, sec: 0 } });
    h[side][f] += d;
  }
  // rows for each battle round so far, plus "not recorded" for VP from before this feature existed
  function scoreRows() {
    const hist = G.hist || {};
    const last = Math.max(G.round, ...Object.keys(hist).map(Number));
    const rows = [];
    const sum = { me: { pri: 0, sec: 0 }, opp: { pri: 0, sec: 0 } };
    for (let r = 1; r <= last; r++) {
      const h = hist[r] || { me: { pri: 0, sec: 0 }, opp: { pri: 0, sec: 0 } };
      ['me', 'opp'].forEach(sd => { sum[sd].pri += h[sd].pri; sum[sd].sec += h[sd].sec; });
      rows.push({ label: `Round ${r}${r > LAST_ROUND ? ' (OT)' : ''}`, r, h });
    }
    const extra = { me: { pri: G.me.pri - sum.me.pri, sec: G.me.sec - sum.me.sec }, opp: { pri: G.opp.pri - sum.opp.pri, sec: G.opp.sec - sum.opp.sec } };
    if (['me', 'opp'].some(sd => extra[sd].pri || extra[sd].sec)) rows.unshift({ label: 'Not recorded', r: 0, h: extra });
    return rows;
  }
  function scoreTableHtml() {
    const rows = scoreRows();
    const name = A.esc(G.opp.name);
    const cell = (x) => `<td>${x.pri || ''}</td><td>${x.sec || ''}</td><td class="st-tot">${x.pri + x.sec || '–'}</td>`;
    let runMe = 0, runOpp = 0;
    const body = rows.map(row => {
      runMe += row.h.me.pri + row.h.me.sec; runOpp += row.h.opp.pri + row.h.opp.sec;
      return `<tr class="${row.r === G.round && !G.ended ? 'st-now' : ''}"><td class="st-l">${row.label}</td>${cell(row.h.me)}${cell(row.h.opp)}<td class="st-run">${runMe} – ${runOpp}</td></tr>`;
    }).join('');
    return `<table class="st-table">
      <tr><th></th><th colspan="3">You</th><th colspan="3">${name}</th><th></th></tr>
      <tr class="st-sub"><th></th><th>Pri</th><th>Sec</th><th>Total</th><th>Pri</th><th>Sec</th><th>Total</th><th>Running<span class="st-long"> score</span></th></tr>
      ${body}
      <tr class="st-final"><td class="st-l">Total</td><td>${G.me.pri}</td><td>${G.me.sec}</td><td class="st-tot">${G.me.pri + G.me.sec}</td><td>${G.opp.pri}</td><td>${G.opp.sec}</td><td class="st-tot">${G.opp.pri + G.opp.sec}</td><td></td></tr>
    </table>`;
  }
  function scoresHtml() {
    return `<div class="pl-endmodal" data-act="pl-scores-close"><div class="pl-endbox st-box">
      <div class="row-between"><h2>📊 Score by round</h2><button class="icon" data-act="pl-scores-close" title="Close">✕</button></div>
      <p class="muted small">VP are counted in the battle round they were added. Use the − buttons on the scoreboard to correct a mistake – it comes off the current round.</p>
      ${scoreTableHtml()}
    </div></div>`;
  }

  // ------------------------------------------------------------------ wound roll reminder (core rules 05.02)
  let woundOpen = false, wS = 4, wT = 4;
  let menuOpen = false, scoreOpen = false;   // phone: ⋯ menu, full scoreboard
  const WOUND_ROWS = [
    ['twice', 'Strength is <b>TWICE</b> (or more than twice) the Toughness', 2],
    ['greater', 'Strength is <b>GREATER</b> than the Toughness', 3],
    ['equal', 'Strength is <b>EQUAL</b> to the Toughness', 4],
    ['less', 'Strength is <b>LESS</b> than the Toughness', 5],
    ['half', 'Strength is <b>HALF</b> (or less than half) the Toughness', 6],
  ];
  function woundRow(S, T) {
    if (S >= 2 * T) return 'twice';
    if (S > T) return 'greater';
    if (S === T) return 'equal';
    if (2 * S <= T) return 'half';
    return 'less';
  }
  function woundHtml() {
    const hit = woundRow(wS, wT);
    const need = WOUND_ROWS.find(r => r[0] === hit)[2];
    const spin = (id, label, v) => `<div class="wr-in"><span>${label}</span><button class="ctr-b" data-act="pl-wr" data-k="${id}" data-n="-1">−</button><b>${v}</b><button class="ctr-b" data-act="pl-wr" data-k="${id}" data-n="1">+</button></div>`;
    return `<div class="pl-endmodal" data-act="pl-wound-close"><div class="pl-endbox wr-box" data-act="pl-wr-box">
      <div class="row-between"><h2>🎲 Wound roll</h2><button class="icon" data-act="pl-wound-close" title="Close">✕</button></div>
      <p class="muted small">Make one wound roll for each hit by rolling one D6. Check each result against the first line below that applies.</p>
      <table class="wr-table">
        <tr><td>Unmodified <span class="die">1</span></td><td class="wr-fail">FAILS</td></tr>
        <tr><td>Unmodified <span class="die">6</span></td><td class="wr-ok">CRITICAL WOUND</td></tr>
        <tr><td>Equal to or greater than the required result below</td><td class="wr-ok">WOUND</td></tr>
        <tr><td colspan="2" class="wr-sub"><table>
          <tr><th>Attack's Strength vs target's Toughness</th><th>Required result</th></tr>
          ${WOUND_ROWS.map(r => `<tr class="${r[0] === hit ? 'wr-hit' : ''}"><td>${r[1]}</td><td><span class="die">${r[2]}</span>+</td></tr>`).join('')}
        </table></td></tr>
        <tr><td>Any other result</td><td class="wr-fail">FAILS</td></tr>
      </table>
      <div class="wr-calc">${spin('s', 'Strength', wS)}${spin('t', 'Toughness', wT)}<div class="wr-need">Wounds on <b>${need}+</b></div></div>
    </div></div>`;
  }

  // ------------------------------------------------------------------ end of the battle
  function lastPhaseOfGame() {
    return G.round >= lastRound() && G.turn !== G.first && G.phase === PHASES.length - 1;
  }
  function result() {
    const me = G.me.pri + G.me.sec, opp = G.opp.pri + G.opp.sec;
    const name = A.esc(G.opp.name);
    const line = me > opp ? 'You win!' : me < opp ? `${name} wins` : 'It’s a draw';
    return { me, opp, name, line, cls: me > opp ? 'good' : me < opp ? 'bad' : '' };
  }
  function endBannerHtml() {
    const r = result();
    return `<div class="pl-endbar"><b>🏁 Game over</b> after battle round ${G.round}${G.round > LAST_ROUND ? ' (overtime)' : ''} – You ${r.me} VP · ${r.name} ${r.opp} VP – <span class="${r.cls}">${r.line}</span>
      <span class="spacer"></span><button class="btn sm" data-act="pl-overtime">＋ Overtime round</button></div>`;
  }
  function endModalHtml() {
    const r = result();
    return `<div class="pl-endmodal"><div class="pl-endbox">
      <div class="pl-endicon">🏁</div>
      <h2>The battle is over</h2>
      <p class="muted">${G.round > LAST_ROUND ? `Overtime round ${G.round} has ended.` : `Battle round ${G.round} has ended – that's the end of a normal game.`}</p>
      ${scoreTableHtml()}
      <div class="pl-endres ${r.cls}">${r.line}</div>
      ${(() => { const left = cards().filter(c => inRes(c.key) && !c.members.every(u => status(u).dead)); return left.length ? `<p class="muted small">Still in strategic reserves (destroyed at the end of the battle): ${left.map(c => A.esc(c.members.map(u => name(u.s)).join(' + '))).join(', ')}</p>` : ''; })()}
      <div class="pl-endbtns">
        <button class="btn" data-act="pl-overtime">＋ Play an overtime round (round ${G.round + 1})</button>
        <button class="btn primary" data-act="pl-endclose">Finish game</button>
      </div>
      <div class="muted small">After finishing you can still change the scores, or start an overtime round from the banner. <a href="#" data-act="pl-undo">↶ Undo</a> goes back to the Fight phase.</div>
    </div></div>`;
  }

  // ------------------------------------------------------------------ actions
  function nextPhase() {
    if (G.ended) return;
    G.begun = true;
    if (G.phase < PHASES.length - 1) { G.phase++; return; }
    // end of turn: clear the active player's turn markers
    clearTurnMarks();
    if (G.turn === 'opp') aircraftToReserves();
    const second = G.first === 'me' ? 'opp' : 'me';
    if (G.turn === G.first) { G.phase = 0; G.turn = second; return; }
    // end of the battle round
    if (G.round === 3) reservesLost();
    if (G.round >= lastRound()) { G.ended = true; G.showEnd = true; return; }
    G.phase = 0; G.turn = G.first; G.round = G.round + 1;
  }
  function startOvertime() {
    G.ended = false; G.showEnd = false;
    G.lastRound = G.round + 1;
    G.round = G.round + 1; G.phase = 0; G.turn = G.first;
  }
  function clearTurnMarks() { Object.values(G.units).forEach(u => TURN_MARKS.forEach(([k]) => { delete u.marks[k]; })); }

  document.addEventListener('click', (ev) => {
    if (!G) return;
    const el = ev.target.closest('[data-act]');
    if (menuOpen && (!el || el.dataset.act !== 'pl-more')) { menuOpen = false; const m = document.querySelector('#topbar-roster .tb-menu'); if (m) m.remove(); }
    if (!el || !/^pl-/.test(el.dataset.act)) return;
    const a = el.dataset.act, k = el.dataset.k;
    // the opponent's army is read-only: only choosing a unit / their army rules works there
    if (el.closest('.pl-ro')) {
      if (a === 'pl-sel') { oppSel = k; oppTab = 'unit'; render(); const d = $('.pl-detail'); if (d) d.scrollTop = 0; }
      else if (a === 'pl-army') { oppTab = 'army'; render(); }
      else if (a === 'pl-oppsave') saveOppList();
      else if (a === 'pl-oppcopy') copyOppList();
      return;
    }
    // a second player on this device: actions in their area are made on their army
    if (el.closest('.pl-local') && OPP && OPP.local && OPP.G) {
      if (a === 'pl-sel') { oppSel = k; oppTab = 'unit'; render(); const d = $('.pl-detail'); if (d) d.scrollTop = 0; return; }
      if (a === 'pl-army') { oppTab = 'army'; render(); return; }
      inOpp = true;
      try { withOpp(() => act(el, ev, a, k)); } finally { inOpp = false; }
      syncLocal(); save(); render(); return;
    }
    act(el, ev, a, k);
  });
  function act(el, ev, a, k) {
    if (el.tagName === 'A') ev.preventDefault();
    switch (a) {
      case 'pl-exit': close(); break;
      case 'pl-view': view = el.dataset.v === 'opp' && OPP && OPP.roster ? 'opp' : 'me'; render(); { const d = $('.pl-detail'); if (d) d.scrollTop = 0; } break;
      case 'pl-live': menuOpen = false; openLive(); break;
      case 'pl-takeover':
        if (confirm(`Track ${G.opp.name}'s CP and VP yourself? Use this if their phone has stopped updating. You can switch back to their live scores at any time.`)) change(() => { G.live.manual = true; });
        break;
      case 'pl-livescores': G.live.manual = false; save(); onLive(Live.info().data); break;
      case 'pl-wound-chart': woundOpen = true; render(); break;
      case 'pl-trkmin': trkMin = !trkMin; try { localStorage.setItem('olb.play.trkMin', trkMin ? '1' : '0'); } catch (e) { /* ignore */ } render(); break;
      case 'pl-more': menuOpen = !menuOpen; renderTop(); break;
      case 'pl-scoretoggle': scoreOpen = !scoreOpen; render(); break;
      case 'pl-remtoggle': remOpen = !remOpen; rememberPanel('remOpen', remOpen); render(); break;
      case 'pl-restoggle': resOpen = !resOpen; rememberPanel('resOpen', resOpen); render(); break;
      case 'pl-rem': if (remExpanded.has(k)) remExpanded.delete(k); else remExpanded.add(k); render(); break;
      case 'pl-wound-close': if (ev.target.closest('[data-act]') === el && (el.classList.contains('icon') || ev.target === el)) { woundOpen = false; render(); } break;
      case 'pl-wr-box': break;
      case 'pl-wr': if (k === 's') wS = Math.max(1, Math.min(30, wS + Number(el.dataset.n))); else wT = Math.max(1, Math.min(30, wT + Number(el.dataset.n))); render(); break;
      case 'pl-undo': if (history.length) {
        const top = history[history.length - 1];
        if (typeof top === 'object') { history.pop(); if (OPP && OPP.local) { OPP.G = JSON.parse(top.opp); withOpp(() => save()); syncLocal(); save(); } render(); break; }
        const c0 = clockKey(), live = G.live, opp = G.opp, local = G.local;
        G = JSON.parse(history.pop());
        if (local) { G.local = local; G.opp = opp; }
        // a live link isn't undone, and the opponent's live scores aren't put back to old values
        if (live) { G.live = Object.assign({}, live, { manual: G.live ? G.live.manual : live.manual }); if (scoresLive()) G.opp = opp; }
        save(); liveSync(c0); render();
      } break;
      case 'pl-reset': if (confirm('Start a new game? This clears all wounds, scores, markers and reserves.')) {
        if (OPP && OPP.local) { OPP.G = withOpp(() => blank()); withOpp(() => { initReserves(); save(); }); }
        const lv = G.live, lc = G.local; history = []; G = blank(); if (lv) G.live = lv; if (lc) { G.local = lc; G.opp.name = OPP.roster.name; } initReserves(); localClock('set'); syncLocal(); save(); if (lv) { Live.pushState(stateOf()); pushClock('reset'); } render(); } break;
      case 'pl-sel': sel = k; tab = 'unit'; render(); $('.pl-detail').scrollTop = 0; break;
      case 'pl-army': tab = 'army'; render(); break;
      case 'pl-step': stepUnit(Number(el.dataset.d) || 1); break;
      case 'pl-add': change(() => {
        const side = el.dataset.side, f = el.dataset.f, s = G[side];
        const before = s[f]; s[f] = Math.max(0, s[f] + Number(el.dataset.n));
        if ((f === 'pri' || f === 'sec') && s[f] !== before) logScore(side, f, s[f] - before);
      }); break;
      case 'pl-scores': scoresOpen = true; render(); break;
      case 'pl-scores-close': if (el.classList.contains('icon') || ev.target === el) { scoresOpen = false; render(); } break;
      case 'pl-cpboth':
        if (OPP && OPP.local) { inOpp = true; try { withOpp(() => change(() => { G.me.cp++; })); } finally { inOpp = false; } syncLocal(); }
        change(() => { G.me.cp++; if (!scoresLive() && !(OPP && OPP.local)) G.opp.cp++; }); break;
      case 'pl-round': change(() => { G.round = Math.max(1, Math.min(Math.max(9, lastRound()), G.round + Number(el.dataset.n))); if (G.round <= lastRound() && G.ended && Number(el.dataset.n) < 0) { G.ended = false; G.showEnd = false; } }); break;
      case 'pl-overtime': change(startOvertime); break;
      case 'pl-endclose': change(() => { G.showEnd = false; }); break;
      case 'pl-endshow': change(() => { G.showEnd = true; }); break;
      case 'pl-turn': change(() => { G.turn = G.turn === 'me' ? 'opp' : 'me'; if (G.round === 1 && G.phase === 0) G.first = G.turn; }); break;
      case 'pl-phase': change(() => { G.phase = Number(el.dataset.i); }); break;
      case 'pl-next': { pendingToast = ''; nextOp = 'next'; change(nextPhase); nextOp = 'set'; if (pendingToast) A.toast(pendingToast, 8000); break; }
      case 'pl-res': change(() => setReserve(k, el.dataset.v === '1')); break;
      case 'pl-disembark': change(() => embark(k, null)); break;
      case 'pl-arrive': change(() => { arrive(k); if (el.dataset.cp === '1') G.me.cp = Math.max(0, G.me.cp - 1); }); break;
      case 'pl-wound': change(() => {
        const ms = mstate(k, el.dataset.g), w = Number(el.dataset.w);
        const g = findGroup(k, el.dataset.g); if (!g || ms.lost >= g.count) return;
        ms.dmg++; if (ms.dmg >= w) { ms.dmg = 0; ms.lost++; }
      }); break;
      case 'pl-wset': change(() => {
        const ms = mstate(k, el.dataset.g), w = Number(el.dataset.w), p = Number(el.dataset.p);
        // tap pip p: that model now has p wounds left; tapping the last remaining pip takes one more off
        const remaining = w - ms.dmg;
        const next = p === remaining ? p - 1 : p;
        if (next <= 0) { ms.dmg = 0; ms.lost++; } else ms.dmg = w - next;
      }); break;
      case 'pl-kill': change(() => {
        const ms = mstate(k, el.dataset.g), n = Number(el.dataset.n);
        const g = findGroup(k, el.dataset.g); if (!g) return;
        if (n < 0) { if (ms.dmg) ms.dmg = 0; else ms.lost = Math.max(0, ms.lost - 1); }
        else { ms.lost = Math.min(g.count, ms.lost + 1); ms.dmg = 0; }
      }); break;
      case 'pl-destroy': change(() => { const u = units().find(x => x.key === k); if (!u) return; modelGroups(u).forEach(g => { const ms = mstate(k, g.key); ms.lost = g.count; ms.dmg = 0; }); }); break;
      case 'pl-mark': change(() => { const m = U(k).marks; m[el.dataset.m] = !m[el.dataset.m]; }); break;
      case 'pl-bs': change(() => {
        if (!G.bsTests) G.bsTests = {}; if (!G.bsTests[G.round]) G.bsTests[G.round] = {};
        const m = U(k).marks;
        if (!G.bsBefore) G.bsBefore = {}; G.bsBefore[G.round + '|' + k] = !!m.bs;
        G.bsTests[G.round][k] = el.dataset.r;
        if (el.dataset.r === 'pass') delete m.bs; else m.bs = true;
      }); break;
      case 'pl-bsundo': change(() => {
        const r = G.bsTests && G.bsTests[G.round] && G.bsTests[G.round][k];
        if (!r) return;
        delete G.bsTests[G.round][k];
        // put the marker back how it was before the roll: a failed roll on a unit that wasn't shocked set it
        const m = U(k).marks; const before = (G.bsBefore || {})[G.round + '|' + k];
        if (before !== undefined) { if (before) m.bs = true; else delete m.bs; }
      }); break;
      case 'pl-once': change(() => { const o = U(k).once; o[el.dataset.n] = !o[el.dataset.n]; }); break;
      case 'pl-local': menuOpen = false; openLocal(); break;
    }
  }
  document.addEventListener('change', (ev) => {
    if (!G) return;
    const t = ev.target;
    if (t.dataset && t.dataset.actInput === 'pl-oppname') change(() => { G.opp.name = t.value.trim() || 'Opponent'; });
    if (t.dataset && t.dataset.actInput === 'pl-emb') {
      if (t.closest('.pl-local') && OPP && OPP.local) { inOpp = true; try { withOpp(() => change(() => embark(t.dataset.k, t.value || null))); } finally { inOpp = false; } render(); }
      else change(() => embark(t.dataset.k, t.value || null));
    }
  });
  function findGroup(k, gk) { const u = units().find(x => x.key === k); return u ? modelGroups(u).find(g => g.key === gk) : null; }

  // ------------------------------------------------------------------ live game (js/live.js)
  let view = 'me', OPP = null, oppSel = null, oppTab = 'unit', nextOp = 'set';
  const oppLinked = () => !!(G && G.live && OPP && OPP.present);
  // their CP / VP come from their phone – unless they've left or you've taken over their scores
  const scoresLive = () => oppLinked() && !OPP.left && !G.live.manual;
  // online if we've heard from their phone in the last 70 s (it checks in every 25 s while open)
  function presence() {
    if (!OPP || !OPP.present) return { cls: 'off', text: 'Not joined yet' };
    if (OPP.left) return { cls: 'left', text: 'Left the live game' };
    const age = Math.max(0, (window.Live ? Live.serverNow() : Date.now()) - (OPP.seen || 0));
    if (age < 70000) return { cls: 'on', text: 'Online' };
    const m = Math.round(age / 60000);
    return { cls: 'off', text: m < 1 ? 'Last seen just now' : m < 60 ? `Last seen ${m} min ago` : `Last seen ${Math.round(m / 60)} h ago` };
  }
  function presenceDot() { const p = presence(); return `<span class="opp-dot ${p.cls}" title="${A.esc(G.opp.name)}: ${A.esc(p.text)}"></span>`; }
  function takeoverBtn() {
    if (!oppLinked() || OPP.left) return '';
    return G.live.manual
      ? ' <button class="btn xs" data-act="pl-livescores" title="Take their CP and VP from their phone again">↺ Live scores</button>'
      : ' <button class="btn xs" data-act="pl-takeover" title="Their phone has stopped updating? Track their CP and VP yourself">✎ Take over</button>';
  }
  // keep the dots and "last seen" up to date between updates
  setInterval(() => {
    if (!G || !G.live) return;
    const p = presence();
    document.querySelectorAll('.opp-dot').forEach(d => { d.className = 'opp-dot ' + p.cls; d.title = `${G.opp.name}: ${p.text}`; });
    const t = document.getElementById('lv-presence'); if (t) t.textContent = p.text;
  }, 15000);
  function liveStatus() { const i = window.Live ? Live.info() : {}; return i.status === 'live' ? 'ok' : i.status === 'error' ? 'bad' : 'wait'; }
  // draw something for the opponent's army: their list, catalogue and game state stand in for ours
  function withOpp(fn) {
    const saved = { G, CTX, RO, dmg: dmgCache, rem: remCache };
    G = OPP.G; CTX = { roster: OPP.roster, catalog: OPP.catalog }; RO = !OPP.local; dmgCache = OPP.dmg; remCache = OPP.rem || null;
    try { return fn(); } finally { OPP.rem = remCache; G = saved.G; CTX = saved.CTX; RO = saved.RO; dmgCache = saved.dmg; remCache = saved.rem; }
  }
  let inOpp = false;
  function stateOf() { return { me: { cp: G.me.cp, pri: G.me.pri, sec: G.me.sec }, units: G.units || {}, ended: !!G.ended }; }
  const seatId = () => Live.deviceId() + ':' + roster().id;
  function mePayload() {
    let pname = ''; try { pname = localStorage.getItem('olb.playerName') || ''; } catch (e) { /* ignore */ }
    const r = roster();
    return { id: seatId(), name: pname || r.name, rosterName: r.name, faction: cat().cats[0].name, catId: r.catalogueId, roster: E.serialize(r), state: stateOf() };
  }
  // round / phase / whose turn, with players as 'a' / 'b' rather than 'me' / 'opp'
  const clockKey = () => G ? [G.round, G.phase, G.turn, G.first, lastRound(), !!G.ended].join('|') : '';
  function pushClock(op) {
    if (!G.live) return;
    const other = G.live.slot === 'a' ? 'b' : 'a';
    const seq = Date.now();
    G.live.seq = seq; save();
    Live.pushClock({ round: G.round, phase: G.phase, active: G.turn === 'me' ? G.live.slot : other, first: G.first === 'me' ? G.live.slot : other, lastRound: lastRound(), ended: !!G.ended, op, by: G.live.slot, seq });
  }
  function liveSync(c0) {
    if (OPP && OPP.local && OPP.G) {
      if (clockKey() !== c0) localClock(nextOp);   // the second player's game follows
      // and their saved game knows your name and score, as if they'd tracked you as their opponent
      OPP.G.opp = Object.assign(OPP.G.opp || {}, { cp: G.me.cp, pri: G.me.pri, sec: G.me.sec, name: roster().name });
      withOpp(() => save());
    }
    if (!G.live || !window.Live || !Live.active()) return;
    Live.pushState(stateOf());
    if (clockKey() !== c0) pushClock(nextOp);
  }
  function applyClock(c, mySlot) {
    if (!mySlot) mySlot = G.live.slot;
    if (c.op === 'reset' && G.live) A.toast(`${G.opp.name} started a new game (back to battle round 1). Press New game too if you're starting over.`, 10000);
    const turn = c.active === mySlot ? 'me' : 'opp', first = c.first === mySlot ? 'me' : 'opp';
    const same = () => G.round === c.round && G.phase === c.phase && G.turn === turn;
    if (same() && !!G.ended === !!c.ended) return;
    if (c.op === 'next') {
      // the same step on this phone, so its end-of-turn effects (markers, reserves) happen here too
      const before = JSON.stringify(G);
      const wasEnded = G.ended;
      pendingToast = ''; nextPhase();
      if (same() && !!G.ended === !!c.ended) { if (pendingToast) A.toast(pendingToast, 8000); if (G.ended && !wasEnded) G.showEnd = true; return; }
      G = JSON.parse(before);
    }
    G.round = c.round; G.phase = c.phase; G.turn = turn; G.first = first; G.lastRound = c.lastRound || G.lastRound; G.begun = true;
    if (c.ended && !G.ended) G.showEnd = true;
    G.ended = !!c.ended;
  }
  async function loadOpp(p) {
    const json = JSON.stringify(p.roster);
    if (OPP && OPP.json === json) return;
    OPP = Object.assign(OPP || {}, { json, loading: true });
    try {
      const catalog = await E.openCatalog(p.catId);
      const { roster: r } = E.deserialize(catalog, p.roster);
      OPP.roster = r; OPP.catalog = catalog; OPP.dmg = new WeakMap(); OPP.loading = false; OPP.raw = p.roster;
    } catch (e) { OPP.loading = false; OPP.roster = null; A.toast('Couldn\'t load your opponent\'s army: ' + e.message, 8000); }
    if (G) render();
  }
  let renderT = null;
  function onLive(data) {
    if (!G) return;
    if (!G.live) { renderTop(); return; }
    const other = G.live.slot === 'a' ? 'b' : 'a';
    const p = data && data[other];
    if (p && p.id === Live.deviceId()) { /* same phone in both seats (testing) – still fine */ }
    if (p) {
      OPP = OPP || {}; const wasHere = OPP.present;
      OPP.present = true; OPP.t = p.t; OPP.seen = Math.max(p.seen || 0, p.t || 0);
      const nm = p.name || p.rosterName || 'Opponent';
      if (p.left && !OPP.left) { OPP.left = true; if (wasHere) A.toast(`${nm} left the live game – you can now update their scores yourself.`, 9000); }
      else if (!p.left && OPP.left) { OPP.left = false; A.toast(`${nm} is back in the live game.`, 5000); }
      OPP.G = Object.assign({ units: {}, me: {}, opp: {} }, { units: (p.state && p.state.units) || {}, me: (p.state && p.state.me) || {}, round: G.round, phase: G.phase, turn: 'me' });
      G.opp.name = p.name || p.rosterName || 'Opponent';
      const m = (p.state && p.state.me) || {};
      if (scoresLive()) ['cp', 'pri', 'sec'].forEach(f => {
        if (typeof m[f] !== 'number') return;
        const d = m[f] - (G.opp[f] || 0);
        if (d) { G.opp[f] = m[f]; if (f !== 'cp' && wasHere) logScore('opp', f, d); }
      });
      if (p.roster) loadOpp(p);
    }
    const c = data && data.clock;
    if (c && c.by !== G.live.slot && c.seq > (G.live.seq || 0)) { G.live.seq = c.seq; applyClock(c); }
    save();
    clearTimeout(renderT); renderT = setTimeout(() => { if (G) render(); refreshLive(); }, 60);
  }
  if (window.Live) Live.onChange(onLive);

  // ---- two players on one device: a second saved list plays the opponent
  function syncLocal() {
    if (!OPP || !OPP.local || !OPP.G || !G) return;
    const m = OPP.G.me || {};
    ['cp', 'pri', 'sec'].forEach(f => { const d = (m[f] || 0) - (G.opp[f] || 0); if (d) { G.opp[f] = m[f] || 0; if (f !== 'cp') logScore('opp', f, d); } });
    G.opp.name = OPP.roster.name;
  }
  async function startLocal(id, fresh) {
    const data = (A.rosters() || {})[id];
    if (!data) { A.toast('That list isn\'t saved on this device any more.', 6000); delete G.local; OPP = null; save(); render(); return; }
    try {
      const catalog = await E.openCatalog(data.catalogueId);
      const { roster: r } = E.deserialize(catalog, data);
      OPP = { local: true, present: true, roster: r, catalog, dmg: new WeakMap(), rem: null, G: {} };
      OPP.G = withOpp(() => load() || blank());
      withOpp(() => { initReserves(); });
      G.local = { id };
      // their game follows this one's round / phase / turn
      localClock('set');
      if (fresh) { const m = OPP.G.me || {}; ['cp', 'pri', 'sec'].forEach(f => { G.opp[f] = m[f] || 0; }); }   // their own scores, not counted as this round's
      syncLocal(); save(); render();
    } catch (e) { A.toast('Couldn\'t load that list: ' + e.message, 8000); }
  }
  // put the second player's game on the same round / phase / turn as this one (seen from their side)
  function localClock(op) {
    if (!OPP || !OPP.local || !OPP.G) return;
    const c = { round: G.round, phase: G.phase, active: G.turn === 'me' ? 'a' : 'b', first: G.first === 'me' ? 'a' : 'b', lastRound: lastRound(), ended: !!G.ended, op };
    withOpp(() => { applyClock(c, 'b'); OPP.G = G; save(); });
  }
  function stopLocal() { delete G.local; OPP = null; view = 'me'; save(); render(); }
  function closeLocal() { const m = document.getElementById('local-modal'); if (m) m.remove(); }
  function openLocal() {
    closeLocal();
    const box = document.createElement('div'); box.id = 'local-modal'; box.className = 'pl-endmodal';
    const all = Object.values(A.rosters() || {}).filter(r => r.id !== roster().id).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
    let body;
    if (G.live) body = `<p>You're in a live game. Leave it first (📡 → Leave live game) to play a second list on this device.</p>`;
    else if (G.local && OPP) body = `<p>Playing against <b>${A.esc(OPP.roster.name)}</b> on this device. Use <b>Your army / ${A.esc(OPP.roster.name)}</b> above the unit list to switch armies. Their wounds, markers, reserves, CP and VP are tracked on their side.</p>
      <div class="row-end"><button class="btn danger" data-lc="stop">Stop two-player</button><button class="btn primary" data-lc="close">Close</button></div>`;
    else body = `<p class="muted">Pick the second player's list. You'll switch between the two armies with the buttons above the unit list. Both share the battle round, phase and turn, and each has its own CP, VP, wounds and markers.</p>
      ${all.length ? `<div class="lc-list">${all.map(r => `<button class="lc-item" data-lc="pick" data-id="${A.esc(r.id)}"><b>${A.esc(r.name)}</b><span class="muted small">${A.esc(String(r.catalogueName || '').replace(/^.* - /, ''))} · ${r.totalPts || 0} pts</span></button>`).join('')}</div>` : '<p>No other lists saved on this device yet. Make or import the second player\'s list first.</p>'}`;
    box.innerHTML = `<div class="pl-endbox lv-box"><h3>👥 Two players on this device</h3>${body}${G.local || G.live ? '' : '<div class="row-end"><button class="btn" data-lc="close">Close</button></div>'}</div>`;
    document.body.appendChild(box);
  }
  document.addEventListener('click', async (ev) => {
    const modal = document.getElementById('local-modal'); if (!modal || !G) return;
    if (ev.target === modal) { closeLocal(); return; }
    const b = ev.target.closest('[data-lc]'); if (!b) return;
    if (b.dataset.lc === 'close') closeLocal();
    else if (b.dataset.lc === 'stop') { closeLocal(); stopLocal(); }
    else if (b.dataset.lc === 'pick') { closeLocal(); await startLocal(b.dataset.id, true); view = 'opp'; render(); A.toast(`Two-player game: ${G.opp.name}'s army is on the right-hand button above the unit list.`, 6000); view = 'me'; render(); }
  });

  // ---- an opponent's list from a live game: keep a copy / copy as text
  function saveOppList() {
    if (!OPP || !OPP.raw) return;
    const d = JSON.parse(JSON.stringify(OPP.raw));
    d.id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    d.name = `${OPP.raw.name || 'List'} (${G.opp.name})`;
    d.updated = new Date().toISOString();
    A.saveRoster(d);
    A.toast(`Saved “${d.name}” to your lists.`, 5000);
  }
  async function copyOppList() {
    if (!OPP || !OPP.roster || !window.ListIO) return;
    const txt = ListIO.exportGW(OPP.roster);
    try { await navigator.clipboard.writeText(txt); A.toast(`${G.opp.name}'s list copied – paste it anywhere, or into Import list.`, 5000); }
    catch (e) {
      const box = document.createElement('div'); box.id = 'local-modal'; box.className = 'pl-endmodal';
      box.innerHTML = `<div class="pl-endbox lv-box"><h3>${A.esc(G.opp.name)}'s list</h3><textarea class="export" style="width:100%;height:50vh">${A.esc(txt)}</textarea><div class="row-end"><button class="btn primary" data-lc="close">Close</button></div></div>`;
      document.body.appendChild(box); box.querySelector('textarea').select();
    }
  }

  // ---- the Live game window (kept outside #main so live updates don't redraw it while you type)
  function closeLive() { const m = document.getElementById('live-modal'); if (m) m.remove(); }
  function refreshLive() { if (document.getElementById('live-modal')) openLive(null, true); }
  function openLive(prefill, keep) {
    const old = document.getElementById('live-modal');
    const typed = old ? { name: (old.querySelector('#lv-name') || {}).value, code: (old.querySelector('#lv-code') || {}).value } : {};
    closeLive();
    if (!window.Live) return;
    const i = Live.info();
    let pname = ''; try { pname = localStorage.getItem('olb.playerName') || ''; } catch (e) { /* ignore */ }
    if (typed.name !== undefined) pname = typed.name;
    const box = document.createElement('div'); box.id = 'live-modal'; box.className = 'pl-endmodal';
    const invite = /^https?:$/.test(location.protocol) && G.live ? `${location.origin}${location.pathname}?join=${G.live.code}` : '';
    let body;
    if (G.local && !G.live) {
      body = `<h3>📡 Live game</h3><p>You're playing a second list on this device (👥). Stop two-player first to share a live game.</p><div class="row-end"><button class="btn primary" data-lv="close">Close</button></div>`;
    } else if (G.live) {
      const other = G.live.slot === 'a' ? 'b' : 'a';
      const p = i.data && i.data[other];
      const st = i.status === 'live' ? '<span class="lv-dot ok"></span> Connected' : i.status === 'error' ? `<span class="lv-dot bad"></span> ${A.esc(i.error || 'Not connected')}` : `<span class="lv-dot wait"></span> ${A.esc(i.error || 'Connecting…')}`;
      body = `<h3>📡 Live game</h3>
        <div class="lv-code">${A.esc(Live.showCode(G.live.code))}</div>
        <p class="lv-status">${st}</p>
        <p>${p ? `${presenceDot()} <span id="lv-presence">${A.esc(presence().text)}</span> – playing against <b>${A.esc(p.name || p.rosterName || 'Opponent')}</b> – ${A.esc(String(p.faction || '').replace(/^.* - /, ''))}${p.rosterName && p.name !== p.rosterName ? ` (“${A.esc(p.rosterName)}”)` : ''}.` : 'Waiting for your opponent to join. Give them the code above (or the invite link): they open their list, press ▶ Play, then 📡 Live → Join.'}</p>
        <div class="row-gap">${invite ? `<button class="btn" data-lv="copy-link">🔗 Copy invite link</button>` : ''}<button class="btn" data-lv="copy-code">Copy code</button></div>
        <p class="muted small">Both phones show each other's CP, VP, wounds and markers, and the battle round and phase stay in step – whoever presses <b>Next phase</b> moves both. Each player only changes their own army.</p>
        <div class="row-end"><button class="btn danger" data-lv="leave">Leave live game</button><button class="btn primary" data-lv="close">Close</button></div>`;
    } else {
      body = `<h3>📡 Live game</h3>
        <p class="muted">Share this game with your opponent's phone so you both see each other's army, wounds and score as you play. Needs an internet connection; both players use NovaList.</p>
        <label class="lv-l">Your name <input id="lv-name" maxlength="30" placeholder="e.g. John" value="${A.esc(pname)}"></label>
        <div class="lv-cols">
          <div class="lv-col"><h4>Start a game</h4><p class="muted small">Get a code to give your opponent.</p><button class="btn primary" data-lv="create">Start live game</button></div>
          <div class="lv-col"><h4>Join a game</h4><p class="muted small">Type the code your opponent gave you.</p><input id="lv-code" maxlength="9" placeholder="1234 5678" value="${A.esc(typed.code !== undefined ? typed.code : Live.showCode(prefill || ''))}" inputmode="numeric" pattern="[0-9 ]*" autocomplete="off" enterkeyhint="go"><button class="btn primary" data-lv="join">Join</button></div>
        </div>
        <p class="lv-err bad small" id="lv-err">${i.error && i.status === 'error' ? A.esc(i.error) : ''}</p>
        <div class="row-end"><button class="btn" data-lv="close">Close</button></div>`;
    }
    box.innerHTML = `<div class="pl-endbox lv-box">${body}</div>`;
    document.body.appendChild(box);
    if (!keep) { const f = box.querySelector(prefill ? '#lv-code' : '#lv-name'); if (f && !G.live) f.focus(); }
  }
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target && ev.target.id === 'lv-code') { const b = document.querySelector('[data-lv=join]'); if (b) b.click(); } });
  document.addEventListener('input', (ev) => {
    const t = ev.target; if (!t || t.id !== 'lv-code') return;
    const d = t.value.replace(/\D/g, '').slice(0, 8);   // digits only, shown as "1234 5678"
    const v = d.length > 4 ? d.slice(0, 4) + ' ' + d.slice(4) : d;
    if (v !== t.value) t.value = v;
  });
  const saveName = () => { const n = document.getElementById('lv-name'); if (n) try { localStorage.setItem('olb.playerName', n.value.trim()); } catch (e) { /* ignore */ } };
  document.addEventListener('click', async (ev) => {
    const modal = document.getElementById('live-modal'); if (!modal || !G) return;
    if (ev.target === modal) { closeLive(); return; }
    const b = ev.target.closest('[data-lv]'); if (!b) return;
    const err = (m) => { const e = document.getElementById('lv-err'); if (e) e.textContent = m; else A.toast(m, 6000); };
    switch (b.dataset.lv) {
      case 'close': closeLive(); break;
      case 'create': {
        saveName(); b.disabled = true; b.textContent = 'Starting…';
        try { const r = await Live.create(mePayload()); G.live = { code: r.code, slot: r.slot, seq: 0 }; pushClock('set'); save(); render(); openLive(); }
        catch (e) { err(e.message); b.disabled = false; b.textContent = 'Start live game'; }
        break;
      }
      case 'join': {
        saveName(); const c = (document.getElementById('lv-code') || {}).value;
        b.disabled = true; b.textContent = 'Joining…';
        try {
          const r = await Live.join(c, mePayload());
          G.live = { code: r.code, slot: r.slot, seq: 0 };
          // take the round, phase and turn from the game you joined
          if (r.game && r.game.clock) { G.live.seq = r.game.clock.seq || 0; applyClock(Object.assign({}, r.game.clock, { op: 'set' })); }
          save(); render(); openLive(); A.toast('Joined live game ' + Live.showCode(r.code), 4000);
        } catch (e) { err(e.message); b.disabled = false; b.textContent = 'Join'; }
        break;
      }
      case 'copy-link': case 'copy-code': {
        const txt = b.dataset.lv === 'copy-link' ? `${location.origin}${location.pathname}?join=${G.live.code}` : G.live.code;
        try { await navigator.clipboard.writeText(txt); A.toast('Copied', 2000); } catch (e) { prompt('Copy this:', txt); }
        break;
      }
      case 'leave':
        if (!confirm('Leave this live game? Your game carries on, but stops updating your opponent.')) break;
        await Live.quit(); delete G.live; OPP = null; view = 'me'; save(); closeLive(); render(); break;
    }
  });

  function closeQuiet() { if (window.Live) Live.leave(); closeLive(); document.body.classList.remove('playing'); keepAwake(false); G = null; }
  window.Play = { init(api) { A = api; }, open, close, closeQuiet, isOpen: () => !!G };
})();
