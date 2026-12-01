/* Live games: two players share a game code and see each other's army, wounds, CP, VP and the
 * battle round / phase as they change. Uses a Firebase Realtime Database over plain web requests
 * (no extra libraries): changes are written with fetch() and received with EventSource (server-sent events).
 *
 * Database layout:  games/<CODE> = { created, v, clock: {...}, a: <player>, b: <player> }
 *   <player> = { id, name, rosterName, faction, catId, roster: <saved list>, state: {...}, t }
 * The database's security rules only allow reading/writing games/<CODE> for 8–12 letter/number codes,
 * and lock a game 48 hours after it was created.
 */
(function () {
  'use strict';
  // ↓ the database for live games (Firebase console → Realtime Database → Data → the address at the top)
  const DB = 'https://novalist-mp-default-rtdb.asia-southeast1.firebasedatabase.app';
  const CODE_LEN = 8;   // game codes are 8 digits (shown as "4821 7390"), so phones can use the number pad
  const MAX_AGE = 48 * 3600 * 1000;

  let es = null, code = null, slot = null, data = null, handler = null;
  let offset = 0;                  // server clock minus this device's clock (from our own heartbeat writes)
  let beat = null;                 // heartbeat timer: tells the other phone we're still here
  let status = 'off';              // off | connecting | live | error
  let lastError = '';
  let retry = null;

  function deviceId() {
    try {
      let id = localStorage.getItem('olb.deviceId');
      if (!id) { id = 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); localStorage.setItem('olb.deviceId', id); }
      return id;
    } catch (e) { return 'd-tmp'; }
  }
  function newCode() {
    const a = new Uint32Array(CODE_LEN); (window.crypto || window.msCrypto).getRandomValues(a);
    let c = Array.from(a, x => String(x % 10)).join('');
    if (c[0] === '0') c = String(1 + (a[0] % 9)) + c.slice(1);   // no leading 0, so it reads as one number
    return c;
  }
  const showCode = (c) => String(c || '').replace(/^(\d{4})(\d{4})$/, '$1 $2');
  const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const url = (path) => `${DB}/games/${code}${path || ''}.json`;

  async function req(path, method, body) {
    let r;
    try { r = await fetch(url(path), { method, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' }); }
    catch (e) { throw new Error(navigator.onLine === false ? 'You\'re offline – live games need an internet connection.' : 'Couldn\'t reach the live game server.'); }
    if (r.status === 401) throw new Error('That game code isn\'t valid any more (games lock 48 hours after they start).');
    if (!r.ok) throw new Error('Live game server error (' + r.status + ').');
    return r.json();
  }

  // ---- keeping a local copy of the game in step with the server
  function setPath(obj, path, val) {
    const parts = path.split('/').filter(Boolean);
    if (!parts.length) return val;
    obj = obj && typeof obj === 'object' ? obj : {};
    let o = obj;
    for (let i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
    if (val === null) delete o[parts[parts.length - 1]]; else o[parts[parts.length - 1]] = val;
    return obj;
  }
  function listen() {
    stopListening();
    if (!code) return;
    status = 'connecting'; notify();
    es = new EventSource(url(''));
    const onPut = (e) => { try { const m = JSON.parse(e.data); data = setPath(data, m.path, m.data); status = 'live'; lastError = ''; notify(); } catch (x) { /* ignore */ } };
    const onPatch = (e) => { try { const m = JSON.parse(e.data); for (const k of Object.keys(m.data || {})) data = setPath(data, m.path.replace(/\/$/, '') + '/' + k, m.data[k]); status = 'live'; notify(); } catch (x) { /* ignore */ } };
    es.addEventListener('put', onPut);
    es.addEventListener('patch', onPatch);
    es.addEventListener('cancel', () => { status = 'error'; lastError = 'The server closed this game (it may be over 48 hours old).'; stopListening(); notify(); });
    es.addEventListener('auth_revoked', () => { status = 'error'; lastError = 'Access to this game was refused.'; stopListening(); notify(); });
    es.onerror = () => {
      // EventSource reconnects by itself; if it has given up, try again shortly
      status = navigator.onLine === false ? 'error' : 'connecting';
      lastError = navigator.onLine === false ? 'Offline – will reconnect when you\'re back online.' : 'Reconnecting…';
      notify();
      if (es && es.readyState === 2) { clearTimeout(retry); retry = setTimeout(listen, 4000); }
    };
  }
  function stopListening() { clearTimeout(retry); if (es) { es.close(); es = null; } }
  function notify() { if (handler) try { handler(data, status); } catch (e) { console.error(e); } }
  window.addEventListener('online', () => { if (code && (!es || es.readyState === 2)) listen(); });
  document.addEventListener('visibilitychange', () => { if (code && document.visibilityState === 'visible' && (!es || es.readyState === 2)) listen(); });

  // ---- heartbeat: every 25 s while the page is visible, so the other phone can show "online / last seen"
  async function heartbeat() {
    if (!code || !slot || document.visibilityState === 'hidden') return;
    try { const ts = await req('/' + slot + '/seen', 'PUT', { '.sv': 'timestamp' }); if (typeof ts === 'number') offset = ts - Date.now(); } catch (e) { /* shown via the connection status */ }
  }
  function startBeat() { clearInterval(beat); heartbeat(); beat = setInterval(heartbeat, 25000); }
  function stopBeat() { clearInterval(beat); beat = null; }
  document.addEventListener('visibilitychange', () => { if (code && document.visibilityState === 'visible') heartbeat(); });

  // ---- public
  async function create(me) {
    code = newCode(); slot = 'a';
    me.id = me.id || deviceId();
    await req('', 'PUT', { created: { '.sv': 'timestamp' }, v: 1, a: Object.assign({}, me, { t: { '.sv': 'timestamp' }, seen: { '.sv': 'timestamp' } }) });
    data = null; listen(); startBeat();
    return { code, slot };
  }
  async function join(c, me) {
    code = cleanCode(c);
    if (code.length < 8 || code.length > 12) { code = null; throw new Error('Game codes are 8 numbers, e.g. 4821 7390.'); }
    const g = await req('', 'GET');
    if (!g) { code = null; throw new Error('No game found with that code. Check it and try again.'); }
    if (g.created && Date.now() - g.created > MAX_AGE) { code = null; throw new Error('That game is more than 48 hours old and has been locked.'); }
    const id = me.id || deviceId();
    if (g.a && g.a.id === id) slot = 'a';
    else if (g.b && g.b.id === id) slot = 'b';
    else if (!g.b) slot = 'b';
    else if (!g.a) slot = 'a';
    else { code = null; throw new Error('That game already has two players.'); }
    me.id = id;
    await req('/' + slot, 'PUT', Object.assign({}, me, { t: { '.sv': 'timestamp' }, seen: { '.sv': 'timestamp' } }));
    data = g; listen(); startBeat();
    return { code, slot, game: g };
  }
  // reconnect to a game this device was already in (e.g. after reopening play mode)
  function resume(c, s) { code = cleanCode(c); slot = s; data = null; listen(); startBeat(); }
  // stop listening on this device (e.g. leaving play mode); the game still counts us as a player
  function leave() { stopListening(); stopBeat(); code = null; slot = null; data = null; status = 'off'; lastError = ''; notify(); }
  // leave the game for good: tell the other phone, then stop
  async function quit() {
    if (code && slot) { try { await req('/' + slot + '/left', 'PUT', { '.sv': 'timestamp' }); } catch (e) { /* they'll see us as offline instead */ } }
    leave();
  }

  // writes are queued per path so a burst of taps sends only the latest value
  const pending = new Map(); let flushT = null;
  function queue(path, value, method) {
    if (!code) return;
    pending.set(path, { value, method: method || 'PUT' });
    clearTimeout(flushT); flushT = setTimeout(flush, 250);
  }
  async function flush() {
    const jobs = [...pending.entries()]; pending.clear();
    for (const [path, j] of jobs) {
      try { await req(path, j.method, j.value); }
      catch (e) { lastError = e.message; status = 'error'; notify(); pending.set(path, j); clearTimeout(flushT); flushT = setTimeout(flush, 5000); return; }
    }
  }
  // (re)writing our whole seat also clears any earlier "left" mark – we're back
  function pushPlayer(me) { me.id = me.id || deviceId(); queue('/' + slot, Object.assign({}, me, { t: { '.sv': 'timestamp' }, seen: { '.sv': 'timestamp' } })); }
  function pushState(state) { queue('/' + slot + '/state', state); queue('/' + slot + '/t', { '.sv': 'timestamp' }); }
  function pushClock(clock) { queue('/clock', clock); }

  window.Live = {
    create, join, resume, leave, quit, pushPlayer, pushState, pushClock,
    serverNow: () => Date.now() + offset,
    onChange(fn) { handler = fn; },
    info: () => ({ code, slot, status, error: lastError, data, other: slot === 'a' ? 'b' : slot === 'b' ? 'a' : null }),
    deviceId, cleanCode, showCode, active: () => !!code,
  };
})();
