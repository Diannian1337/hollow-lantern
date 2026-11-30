/* Hollow Lantern · AI Debug Console — frontend logic (vanilla JS, no framework, no build step) */
'use strict';

// ================= Helpers =================

const $ = (sel) => document.querySelector(sel);

// Create a DOM element. String children are always inserted as text nodes (no innerHTML, to prevent injection via model text)
function h(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : String(c));
  }
  return node;
}

function badge(text, kind, title) {
  return h('span', { class: 'badge ' + (kind || ''), title }, text);
}

function num(n) { const x = Number(n); return Number.isFinite(x) ? x : 0; }
function fmtNum(n) { return num(n).toLocaleString('en-US'); }
function fmtK(n) {
  n = num(n);
  if (n >= 10000) return (n / 1000).toFixed(0) + 'k';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}
function fmtMs(ms) {
  if (ms == null || !Number.isFinite(Number(ms))) return '—';
  ms = Number(ms);
  return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : Math.round(ms) + 'ms';
}
function timeStr() { return new Date().toLocaleTimeString('en-GB', { hour12: false }); }
function safeJson(x) { try { return JSON.stringify(x, null, 2); } catch (_) { return String(x); } }

const PHASE_LABEL = { morning: 'Morning', discussion: 'Discussion', challenge: 'Challenges', vote: 'Vote', free: 'Free time', evening: 'Evening', night: 'Night', end: 'Over', day: 'Day' };
const KIND_LABEL = { speak: 'Opening speech', challenge: 'Challenge decision', confront_turn: 'Confrontation', testify: 'Testimony', vote: 'Vote', night_kill: 'Attack decision', night_check: 'Investigation', night_guard: 'Protection choice', wolf_talk: 'Secret Wolf talk', chat_line: 'Private talk', free_poll: 'Free-time choice', challenge_poll: 'Challenge round' };
const ACTION_LABEL = { speak: 'Your turn to speak', confront_turn: 'Confrontation', testify: 'Asked to testify', vote: 'Vote', night_kill: 'Attack tonight', night_check: 'Investigate tonight', night_guard: 'Protect tonight', wolf_talk: 'Secret Wolf talk', free_pick: 'Free time', chat: 'Private talk' };
const RESULT_LABEL = { wolf: 'Wolf', human: 'Human' };
const ROLE_LABEL = { wolf: 'Wolf', traitor: 'Traitor', engineer: 'Engineer', doctor: 'Doctor', guardian: 'Guardian Angel', staybehind: 'Stay-behind', crew: 'Crew' };
// "Engineer: Iggy is Human" / "Doctor: Rue was Wolf" / "Guardian Angel: protected Cass"
function claimText(g, c) {
  if (c.role === 'staybehind') return c.target ? `together with ${seatName(g, c.target)}` : 'partner not named';
  if (!c.target) return 'no result yet';
  const who = seatName(g, c.target);
  if (c.role === 'guardian') return `protected ${who}`;
  return `${who} ${c.role === 'doctor' ? 'was' : 'is'} ${RESULT_LABEL[c.result] || c.result}`;
}

// ================= API requests =================

// Unified request: network errors, non-JSON responses and HTTP errors all become readable Errors
async function api(method, path, body) {
  const opts = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch (err) {
    throw new Error(`Network error (${method} ${path}): ${(err && err.message) || err}`);
  }
  let text = '';
  try { text = await res.text(); } catch (_) { /* ignore */ }
  let data = null;
  let parsed = false;
  if (text) {
    try { data = JSON.parse(text); parsed = true; } catch (_) { /* not JSON */ }
  }
  if (!res.ok) {
    const msg = parsed && data && data.error ? data.error : (text ? text.slice(0, 300) : res.statusText);
    const err = new Error(`Request failed ${res.status} (${method} ${path}): ${msg}`);
    err.status = res.status;
    err.data = parsed ? data : null;
    throw err;
  }
  if (!parsed) {
    throw new Error(`Server returned non-JSON content (${method} ${path}): ${text.slice(0, 200) || '(empty)'}`);
  }
  return data;
}

// ================= Banner =================

let bannerTimer = null;
function showBanner(msg, kind = 'error') {
  const b = $('#banner');
  $('#banner-text').textContent = String(msg);
  b.className = 'banner ' + kind;
  b.hidden = false;
  clearTimeout(bannerTimer);
  if (kind !== 'error') bannerTimer = setTimeout(hideBanner, 7000);
  else console.error(msg);
}
function hideBanner() { $('#banner').hidden = true; }

// ================= State =================

const state = {
  status: null,         // /api/status
  game: null,           // current GameView
  showTruth: true,      // show truth
  busy: false,          // an advancing request (step / player) is in flight
  inflight: null,       // Promise of the in-flight request
  running: false,       // auto-run is active
  autoArmed: false,     // auto-run is on hold waiting for the player; resumes after the player acts
  loopId: 0,            // auto-run loop id (used to invalidate old loops)
  creating: false,      // a new game is being created
  selectedCallId: null, // call selected in the inspector
  callCache: new Map(), // `${gameId}/${callId}` → CallRecord
  callLoading: null,
  callError: null,
  stick: true,          // whether the log sticks to the bottom and auto-scrolls
  feedKey: '',
  inspKey: '',
  paKey: '',
  lastSeenIdx: -1,      // highest log idx already rendered (used to highlight new entries)
};

// ================= Game helpers =================

function seatOf(g, id) {
  if (!g || !Array.isArray(g.seats) || id == null) return null;
  return g.seats.find((s) => s.id === id) || null;
}
function seatName(g, id) {
  if (id == null || id === '') return '—';
  const s = seatOf(g, id);
  return s ? (s.name || s.id) : String(id);
}
function dayLabel(day) {
  return typeof day === 'number' && day > 0 ? `Day ${day}` : 'Setup';
}
function maxIdx(g) {
  let m = -1;
  for (const e of (g && g.entries) || []) if (e && typeof e.idx === 'number' && e.idx > m) m = e.idx;
  return m;
}
// Whether the game is waiting for the human player to act
function playerWaiting(g) {
  if (!g || g.done || !g.waiting) return false;
  const w = g.waiting;
  if (g.playerSeatId && w.seatId === g.playerSeatId) return true;
  const s = seatOf(g, w.seatId);
  return !!(s && s.isPlayer);
}
// Rough "progress signature", used to detect auto-run getting stuck
function gameSig(g) {
  if (!g) return '';
  const alive = (g.seats || []).filter((s) => s.alive).length;
  return [(g.entries || []).length, g.day, g.phase, g.done, g.waiting ? g.waiting.kind + g.waiting.seatId : '', alive].join('|');
}
// Accept either { game } or a bare GameView
function unwrapGame(r) {
  const g = r && typeof r.game === 'object' && r.game ? r.game : r;
  if (!g || typeof g !== 'object' || g.id == null) throw new Error('Server response contains no game (missing id)');
  return g;
}

// ================= Actions: status / new game =================

async function loadStatus() {
  try {
    const s = await api('GET', '/api/status');
    state.status = s;
    // If no game was restored, default the form to the server's recommended provider
    if (!state.game && s && (s.defaultProvider === 'anthropic' || s.defaultProvider === 'mock')) {
      $('#f-provider').value = s.defaultProvider;
    }
  } catch (e) {
    showBanner('Failed to load server status: ' + e.message);
  }
  renderTopbar();
}

async function newGame() {
  if (state.creating) return;
  const body = {
    mode: $('#f-mode').value,
    effort: $('#f-effort').value,
    provider: $('#f-provider').value,
    players: Number($('#f-players').value),
  };
  const seedRaw = $('#f-seed').value.trim();
  if (seedRaw !== '') {
    const n = Number(seedRaw);
    if (!Number.isFinite(n)) { showBanner('Seed must be a number'); return; }
    body.seed = Math.trunc(n);
  }
  const rounds = parseInt($('#f-rounds').value, 10);
  if (Number.isFinite(rounds) && rounds > 0) body.challenges = rounds;

  stopAuto(); // stop the old game's auto-run
  state.resumeAuto = false;
  state.creating = true;
  render();
  try {
    const r = await api('POST', '/api/games', body);
    setGame(unwrapGame(r));
  } catch (e) {
    showBanner('Failed to create game: ' + e.message);
  } finally {
    state.creating = false;
    render();
  }
}

// Switch to a (new or restored) game
function setGame(g) {
  state.game = g;
  state.showTruth = g.mode !== 'player'; // All-AI mode shows the truth by default; player mode hides it by default
  state.selectedCallId = null;
  state.callCache.clear();
  state.callLoading = null;
  state.callError = null;
  state.stick = true;
  state.feedKey = '';
  state.inspKey = '';
  state.paKey = '';
  state.lastSeenIdx = maxIdx(g); // don't highlight entries that already exist at setup
  $('#pa-text').value = '';
  try { history.replaceState(null, '', '#game=' + encodeURIComponent(g.id)); } catch (_) { /* ignore */ }
  render();
}

// After a page reload, try to restore the last game (give up if the server has restarted)
async function restoreFromHash() {
  const m = /(?:^#|&)game=([^&]+)/.exec(location.hash);
  if (!m) return;
  const id = decodeURIComponent(m[1]);
  try {
    const g = unwrapGame(await api('GET', `/api/games/${encodeURIComponent(id)}`));
    if (state.game) return; // the user started a new game in the meantime
    for (const [sel, val] of [['#f-mode', g.mode], ['#f-effort', g.effort], ['#f-provider', g.provider]]) {
      if (val && [...$(sel).options].some((o) => o.value === val)) $(sel).value = val;
    }
    if (g.maxChallenges) $('#f-rounds').value = g.maxChallenges;
    if (g.players) $('#f-players').value = String(g.players);
    setGame(g);
  } catch (e) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* ignore */ }
    showBanner('Could not restore the last game (the server may have restarted): ' + e.message, 'info');
  }
}

// ================= Actions: advance the game =================

// All advancing requests go through here: guarantees only one request is in flight at a time
function runRequest(fn) {
  if (state.busy) return Promise.resolve(false);
  state.busy = true;
  const p = (async () => {
    try {
      return await fn();
    } catch (e) {
      // The Anthropic API could not be reached: the server stopped the game at this task.
      // Stop auto-run and show the halt box (with Retry) instead of a banner that is easy to miss.
      if (e.data && e.data.halt && e.data.game && state.game && e.data.game.id === state.game.id) {
        if (state.running || state.autoArmed) state.resumeAuto = true;
        stopAuto();
        state.game = unwrapGame(e.data);
        hideBanner();
        return false;
      }
      showBanner(e.message);
      return false;
    } finally {
      state.busy = false;
      state.inflight = null;
      render();
    }
  })();
  state.inflight = p;
  render();
  return p;
}

// Run one step (one AI speech / vote / night action / resolution)
function stepOnce() {
  const g = state.game;
  if (!g || g.done) return Promise.resolve(false);
  if (g.waiting) {
    if (playerWaiting(g)) notifyPlayerTurn(g, false);
    return Promise.resolve(false);
  }
  const gid = g.id;
  return runRequest(async () => {
    const r = await api('POST', `/api/games/${encodeURIComponent(gid)}/step`);
    if (!state.game || state.game.id !== gid) return false; // switched games in the meantime; discard the result
    state.game = unwrapGame(r);
    return true;
  });
}

// Submit the human player's action
function submitPlayer(payload) {
  const g = state.game;
  if (!playerWaiting(g) || state.busy) return Promise.resolve(false);
  const gid = g.id;
  state.lastPlayerPayload = payload;
  return runRequest(async () => {
    const r = await api('POST', `/api/games/${encodeURIComponent(gid)}/player`, payload);
    if (!state.game || state.game.id !== gid) return false;
    state.game = unwrapGame(r);
    if (payload.text !== undefined) $('#pa-text').value = '';
    state.stick = true;
    return true;
  }).then((ok) => {
    // If auto-run was on hold "waiting for the player", resume after the action
    if (ok && state.autoArmed && state.game && !state.game.done) startAuto();
    return ok;
  });
}

function sendSpeech() {
  const w = state.game && state.game.waiting;
  if (w && w.kind === 'wolf_talk') { showBanner('Click the character you propose to attack', 'info'); return; }
  const text = $('#pa-text').value.trim();
  if (!text) { showBanner('Speech cannot be empty', 'info'); return; }
  submitPlayer({ text });
}

function notifyPlayerTurn(g, willResume) {
  const w = g.waiting || {};
  if (w.kind === 'chat') return; // the reply box is already open; no banner for every message
  const what = w.kind === 'speak' ? 'Speak' : (ACTION_LABEL[w.kind] || w.kind || 'Action');
  let msg = `Your turn: ${what}`;
  if (w.hint) msg += ` — ${w.hint}`;
  if (willResume) msg += '\n(Auto-run will continue after you act)';
  showBanner(msg, 'info');
}

// Retry after the API could not be reached. The game stopped at the failed task, so a step
// (or re-sending the player's private-talk message) runs that same task again.
async function retryHalted() {
  const g = state.game;
  if (!g || !g.halt || state.busy) return;
  const resume = state.resumeAuto;
  let ok;
  if (playerWaiting(g)) {
    if (!state.lastPlayerPayload) { showBanner('Send your message again.', 'info'); return; }
    ok = await submitPlayer(state.lastPlayerPayload);
  } else {
    ok = await stepOnce();
  }
  if (ok && state.game && !state.game.halt) {
    state.resumeAuto = false;
    if (resume && !state.game.done) startAuto();
  }
}

function renderHalt() {
  const g = state.game;
  const box = $('#halt-box');
  const halt = g && !g.done ? g.halt : null;
  box.hidden = !halt;
  if (!halt) return;
  const api = providerName(g.provider);
  const TITLE = {
    connection: `Lost connection to the ${api} API`,
    auth: `The ${api} API key was rejected`,
    rate_limit: `Rate limited by the ${api} API`,
    server: `The ${api} API is having problems`,
  };
  $('#halt-title').textContent = '⚠ ' + (TITLE[halt.kind] || `The ${api} API returned an error`) + '. The game has stopped.';
  $('#halt-hint').textContent = halt.hint || '';
  const seat = halt.seatId ? seatOf(g, halt.seatId) : null;
  const what = KIND_LABEL[halt.taskKind] || halt.taskKind || 'the next step';
  $('#halt-where').textContent = `Stopped at: ${seat ? seat.name + ' · ' : ''}${what}. Nothing was skipped and no fallback lines were used; Retry runs this same step again.`;
  let at = '';
  try { at = new Date(halt.at).toLocaleTimeString(); } catch (_) { /* ignore */ }
  $('#halt-detail').textContent = `${at ? at + ' · ' : ''}${halt.kind}: ${halt.message}`;
  const btn = $('#halt-retry');
  btn.disabled = state.busy;
  btn.textContent = state.busy ? 'Retrying…' : (state.resumeAuto ? 'Retry and resume auto-run' : 'Retry');
}

// ================= Auto-run =================

function stopAuto() {
  state.running = false;
  state.autoArmed = false;
  state.loopId++; // invalidate the running loop
}

function startAuto() {
  const g = state.game;
  if (!g || g.done) return;
  state.running = true;
  state.autoArmed = false;
  const id = ++state.loopId;
  render();
  autoLoop(id);
}

function toggleAuto() {
  if (state.running || state.autoArmed) { stopAuto(); render(); return; }
  const g = state.game;
  if (!g || g.done) return;
  if (playerWaiting(g)) {
    // Waiting for the player: put it on hold, start automatically after the player acts
    state.autoArmed = true;
    notifyPlayerTurn(g, true);
    render();
    return;
  }
  startAuto();
}

async function autoLoop(id) {
  const alive = () => state.running && state.loopId === id;
  let stall = 0;
  let lastSig = gameSig(state.game);
  while (alive()) {
    // Another request is in flight (e.g. "Step" was just clicked); wait for it to finish first
    if (state.inflight) { await state.inflight; continue; }
    const g = state.game;
    if (!g || g.done) break;
    if (g.waiting) {
      if (playerWaiting(g)) {
        state.autoArmed = true;
        notifyPlayerTurn(g, true);
      } else {
        showBanner('The game is waiting for an action from a non-player seat; auto-run stopped.');
      }
      break;
    }
    const ok = await stepOnce();
    if (!alive()) return; // paused or a new game was started in the meantime
    if (!ok) break;       // error (the error banner is already shown)
    const sig = gameSig(state.game);
    if (sig === lastSig) {
      if (++stall >= 8) { showBanner('No progress in 8 consecutive steps; auto-run stopped.'); break; }
    } else {
      stall = 0;
      lastSig = sig;
    }
  }
  if (state.loopId === id) {
    state.running = false;
    render();
  }
}

// ================= Inspector: load call records =================

async function selectCall(callId) {
  const g = state.game;
  if (!g || !callId) return;
  state.selectedCallId = callId;
  state.callError = null;
  const ck = g.id + '/' + callId;
  if (state.callCache.has(ck)) { render(); return; }
  state.callLoading = ck;
  render();
  try {
    const rec = await api('GET', `/api/games/${encodeURIComponent(g.id)}/calls/${encodeURIComponent(callId)}`);
    state.callCache.set(ck, rec);
  } catch (e) {
    if (state.selectedCallId === callId) state.callError = e.message;
  } finally {
    if (state.callLoading === ck) state.callLoading = null;
    renderInspector();
  }
}

// ================= Rendering: main entry =================

function render() {
  const g = state.game;
  if (!g || g.done) state.autoArmed = false;
  renderTopbar();
  renderControls();
  renderGameInfo();
  renderSeats();
  renderFeed();
  renderPlayerArea();
  renderKnowledge();
  renderHalt();
  $('#bottom').hidden = $('#player-area').hidden && $('#knowledge').hidden;
  renderInspector();
}

const providerName = (p) => ({ anthropic: 'Anthropic', deepseek: 'DeepSeek', openai: 'OpenAI' })[p] || 'Anthropic';

function renderTopbar() {
  const s = state.status;
  const g = state.game;
  $('#model-name').textContent = (g && g.model) || (s && s.model) || '—';
  const ks = $('#key-status');
  // DeepSeek / OpenAI games: show that provider's key; otherwise Anthropic's, as before
  const other = g && (g.provider === 'deepseek' || g.provider === 'openai') ? g.provider : null;
  if (!s) { ks.textContent = 'Status unknown'; ks.className = 'pill'; }
  else if (g && g.halt && !g.done) { ks.textContent = `${providerName(g.provider)} unreachable`; ks.className = 'pill bad'; }
  else if (other) {
    const ok = !!s.providers?.[other]?.hasKey;
    ks.textContent = ok ? `${providerName(other)} connected` : `No ${s.providers?.[other]?.keyEnv || 'API key'} in .env`;
    ks.className = ok ? 'pill ok' : 'pill bad';
  }
  else if (s.hasKey) { ks.textContent = 'Anthropic connected'; ks.className = 'pill ok'; }
  else { ks.textContent = 'No API key detected, using Mock'; ks.className = 'pill warn'; }

  const st = (g && g.stats) || {};
  const inp = num(st.input_tokens);
  const cw = num(st.cache_creation_input_tokens);
  const cr = num(st.cache_read_input_tokens);
  $('#st-calls').textContent = fmtNum(st.calls);
  $('#st-in').textContent = fmtNum(inp);
  $('#st-cw').textContent = fmtNum(cw);
  $('#st-cr').textContent = fmtNum(cr);
  $('#st-out').textContent = fmtNum(st.output_tokens);
  const denom = inp + cr + cw;
  $('#st-hit').textContent = denom > 0 ? ((cr / denom) * 100).toFixed(1) + '%' : '—';
  $('#st-cost').textContent = '$' + num(st.cost).toFixed(4);
}

function renderControls() {
  const g = state.game;
  const btnNew = $('#btn-new');
  btnNew.disabled = state.creating;
  btnNew.textContent = state.creating ? 'Creating…' : 'New game';

  const ended = !g || !!g.done;
  $('#btn-step').disabled = ended || state.busy || state.running || !!g.waiting;

  const auto = $('#btn-auto');
  const active = state.running || state.autoArmed;
  auto.textContent = active ? 'Pause' : 'Auto-run';
  auto.classList.toggle('running', active);
  auto.disabled = ended && !active;
  auto.title = state.autoArmed ? 'Auto-run will continue after you act; click to cancel' : '';

  $('#show-truth').checked = state.showTruth;
}

function renderGameInfo() {
  const g = state.game;
  const phase = $('#phase');
  const meta = $('#game-meta');
  const win = $('#winner');
  meta.textContent = '';
  if (!g) {
    phase.textContent = 'No game started yet';
    win.hidden = true;
    return;
  }
  let txt = `${dayLabel(g.day)} · ${PHASE_LABEL[g.phase] || g.phase || '—'}`;
  if (playerWaiting(g)) txt += ' · Waiting for you';
  phase.textContent = txt;

  const seedEl = h('span', { class: 'seed-link', title: 'Click to put this seed into the form' }, `Seed ${g.seed}`);
  seedEl.addEventListener('click', () => { $('#f-seed').value = g.seed; });
  meta.append(
    `#${g.id} · `, seedEl,
    ` · ${g.mode === 'player' ? "I'll play" : 'All AI'} · max ${g.maxChallenges ?? '—'} challenges/day · ${g.effort || '—'} · ${g.provider || '—'}`,
  );

  if (g.done) {
    let text = g.winner === 'human' ? 'Humans win' : g.winner === 'wolf' ? 'Wolves win' : 'Game over';
    if (g.mode === 'player' && g.winner) {
      const me = seatOf(g, g.playerSeatId) || (g.seats || []).find((s) => s.isPlayer);
      if (me) text += (me.team || (me.role === 'wolf' ? 'wolf' : 'human')) === g.winner ? ' · You won!' : ' · You lost';
    }
    win.textContent = text;
    win.className = 'winner ' + (g.winner === 'wolf' ? 'wolf' : 'human');
    win.hidden = false;
  } else {
    win.hidden = true;
  }
}

function renderSeats() {
  const box = $('#seats');
  box.textContent = '';
  const g = state.game;
  if (!g) return;
  for (const s of g.seats || []) {
    const showRole = state.showTruth || s.isPlayer || g.done;
    const claims = Array.isArray(s.claims) ? s.claims : [];
    box.append(h('div', {
      class: 'seat' + (s.alive ? '' : ' dead') + (s.isPlayer ? ' player' : ''),
      title: s.costume ? 'Costume: ' + s.costume : null,
    },
      h('div', { class: 'seat-top' },
        h('span', { class: 'seat-name' }, s.name || s.id),
        h('span', { class: 'seat-title' }, s.title || ''),
        s.isPlayer ? h('span', { class: 'you' }, 'You') : null),
      h('div', { class: 'seat-badges' },
        showRole ? badge(s.roleLabel || ROLE_LABEL[s.role] || s.role || '?', 'role-' + s.role) : null,
        showRole && s.plan && !s.isPlayer ? badge('Plan', 'dim', 'Bold plan given at the start: ' + s.plan) : null,
        claims.length ? badge('Claimed ' + (ROLE_LABEL[claims[0].role] || 'a role'), 'accent') : null,
        s.alive ? null : badge('Out', 'dim')),
      claims.length
        ? h('ul', { class: 'claims' }, claims.map((c) =>
          h('li', null, `Day ${c.day}: ${claimText(g, c)}`)))
        : null,
    ));
  }
}

// ================= Rendering: log feed =================

function renderFeed() {
  const feed = $('#feed');
  const list = $('#feed-list');
  const g = state.game;
  $('#feed-spinner').hidden = !state.busy;
  const key = g ? [g.id, (g.entries || []).length, state.showTruth, state.selectedCallId].join('|') : 'none';
  if (key !== state.feedKey) {
    state.feedKey = key;
    const prevTop = feed.scrollTop;
    list.textContent = '';
    if (!g) list.append(h('div', { class: 'empty' }, 'Click "New game" on the left to start a game.'));
    else buildFeed(list, g);
    if (!state.stick) feed.scrollTop = prevTop;
  }
  if (state.stick) feed.scrollTop = feed.scrollHeight;
}

function buildFeed(list, g) {
  const entries = Array.isArray(g.entries) ? g.entries : [];
  const frag = document.createDocumentFragment();
  let lastDay;
  let lastPhase;
  let count = 0;
  for (const e of entries) {
    if (!e || (e.hidden && !state.showTruth)) continue;
    // New day: insert a day header
    if (count === 0 || e.day !== lastDay) {
      frag.append(h('div', { class: 'day-header' }, dayLabel(e.day)));
      lastDay = e.day;
      lastPhase = undefined;
    }
    // New phase: insert a thin divider
    if (e.phase && e.phase !== lastPhase && e.phase !== 'end') {
      frag.append(h('div', { class: 'phase-divider' }, h('span', null, PHASE_LABEL[e.phase] || e.phase)));
    }
    lastPhase = e.phase;
    frag.append(renderEntry(e, g));
    count++;
  }
  if (!count) frag.append(h('div', { class: 'empty' }, 'No log yet. Click "Step" or "Auto-run" to begin.'));
  list.append(frag);
  state.lastSeenIdx = Math.max(state.lastSeenIdx, maxIdx(g));
}

function usageText(u) {
  if (!u) return 'Usage: —';
  return `Input ${fmtNum(u.input_tokens)} · Cache write ${fmtNum(u.cache_creation_input_tokens)} · Cache read ${fmtNum(u.cache_read_input_tokens)} · Output ${fmtNum(u.output_tokens)}`;
}

// Small badges on the right of an entry: checks, retries, fallback, secret, usage
function entryBadges(e) {
  const wrap = h('span', { class: 'badges' });
  const v = Array.isArray(e.violations) ? e.violations : [];
  if (v.length) wrap.append(badge(`⚠ Checks ${v.length}`, 'red', v.join('\n')));
  if (num(e.retries) > 0) wrap.append(badge(`Retry ${e.retries}`, 'yellow'));
  if (e.fallback) wrap.append(badge('Fallback', 'red-solid', 'Model output was unusable; a fallback result was used'));
  if (e.hidden) wrap.append(badge('Secret', 'dim', 'Only visible with "Show truth" on'));
  if (e.usage) {
    const u = e.usage;
    const totalIn = num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
    wrap.append(h('span', { class: 'usage', title: usageText(u) }, `in ${fmtK(totalIn)} out ${fmtK(u.output_tokens)}`));
  }
  return wrap;
}

function renderEntry(e, g) {
  const type = e.type || 'system';
  const cls = ['entry', 'entry-' + type];
  if (e.hidden) cls.push('is-hidden');
  if (e.callId) cls.push('clickable');
  if (e.callId && e.callId === state.selectedCallId) cls.push('selected');
  if (typeof e.idx === 'number' && e.idx > state.lastSeenIdx) cls.push('fresh');
  const node = h('div', {
    class: cls.join(' '),
    dataset: e.callId ? { callId: String(e.callId) } : null,
  });
  const seat = seatOf(g, e.seatId);
  const who = seat ? (seat.name || seat.id) : (e.seatId || '');
  const badges = entryBadges(e);

  if (type === 'speech' || type === 'chat') {
    node.append(
      h('div', { class: 'entry-head' },
        h('span', { class: 'speaker' + (seat && seat.isPlayer ? ' is-player' : '') }, (who || '?') + (seat && seat.isPlayer ? ' (you)' : '')),
        seat && seat.title ? h('span', { class: 'seat-title' }, seat.title) : null,
        type === 'chat' ? badge(`Private → ${seatName(g, e.target)}${e.session ? ' · ' + (e.session === 1 ? 'late morning' : 'afternoon') : ''}`, 'blue', 'Only these two characters know this talk happened') : null,
        e.cRole === 'challenger' ? badge('Challenger', 'accent') : null,
        e.cRole === 'challenged' ? badge('Challenged', 'yellow') : null,
        e.testimony === 'given' ? badge('Witness', 'blue') : null,
        e.testimony === 'refused' ? badge('Refused to testify', 'dim') : null,
        e.witness ? badge(`Asks ${seatName(g, e.witness)} to testify`, 'blue') : null,
        e.endRequest ? badge('Asks to end the confrontation', 'dim') : null,
        e.ending ? badge('Agrees to end the confrontation', 'dim') : null,
        e.claim ? badge(`Claims ${ROLE_LABEL[e.claim.role] || 'a role'}: ${claimText(g, e.claim)}`, 'claim-' + (e.claim.result || 'guard')) : null,
        badges),
      h('div', { class: 'text' }, e.text || ''),
    );
  } else if (type === 'vote') {
    if (e.seatId && e.target) {
      const tname = seatName(g, e.target);
      // Don't show the text when it only repeats "who voted for whom"
      const extra = e.text && !String(e.text).includes(tname) ? h('span', { class: 'vote-text' }, e.text) : null;
      node.append(h('div', { class: 'vote-line' },
        h('span', { class: 'voter' }, who), h('span', { class: 'arrow' }, '→'), h('span', { class: 'votee' }, tname),
        extra, badges));
    } else {
      node.append(h('div', { class: 'vote-line' }, h('span', { class: 'vote-text' }, e.text || ''), badges));
    }
  } else if (type === 'pass') {
    node.append(h('div', { class: 'vote-line' },
      h('span', { class: 'voter' }, who), h('span', { class: 'vote-text' }, e.text || ''), badges));
  } else if (type === 'wolf_talk') {
    node.append(
      h('div', { class: 'entry-head' },
        h('span', { class: 'speaker' + (seat && seat.isPlayer ? ' is-player' : '') }, (who || '?') + (seat && seat.isPlayer ? ' (you)' : '')),
        badge('Secret Wolf talk', 'red', 'Only the Wolves hear this'),
        e.target ? badge(`Proposes ${seatName(g, e.target)}`, 'dim') : null,
        badges),
      h('div', { class: 'text' }, e.text || ''),
    );
  } else if (type === 'night') {
    node.append(h('div', { class: 'night-line' },
      h('span', { class: 'night-tag' }, PHASE_LABEL[e.phase] || 'Night'),
      who ? h('b', null, who + ':') : null,
      h('span', { class: 'text' }, e.text || ''),
      badges));
  } else {
    // Narrator entries: system / death / vote_result / end
    node.append(h('div', { class: 'narrator-text' }, e.text || ''));
    if (badges.childNodes.length) node.append(h('div', { class: 'narrator-badges' }, badges));
  }

  if (state.showTruth && e.inner) node.append(h('div', { class: 'inner' }, 'Inner thought: ' + e.inner));
  return node;
}

// ================= Rendering: player action area =================

function renderPlayerArea() {
  const g = state.game;
  const area = $('#player-area');
  const waiting = playerWaiting(g);
  area.hidden = !waiting;
  if (!waiting) { state.paKey = ''; return; }
  const w = g.waiting;
  const opts = Array.isArray(w.options) ? w.options : [];
  const key = [g.id, w.kind, w.seatId, opts.join(','), w.hint || '', (g.entries || []).length].join('|');
  if (key !== state.paKey) {
    // Rebuild only when what we're waiting on changes, so text being typed isn't interrupted
    state.paKey = key;
    $('#pa-label').textContent = ACTION_LABEL[w.kind] || ('Your turn: ' + w.kind);
    $('#pa-hint').textContent = w.hint || '';
    const isText = ['speak', 'chat', 'confront_turn', 'testify'].includes(w.kind);
    const textAndTarget = w.kind === 'wolf_talk';
    const partner = w.partner ? seatName(g, w.partner) : '';
    $('#pa-speak').hidden = !isText && !textAndTarget;
    $('#pa-send').hidden = textAndTarget;
    $('#pa-send').textContent = w.kind === 'chat' ? 'Say' : 'Speak';
    $('#pa-text').placeholder = w.kind === 'chat'
      ? `Say something to ${partner} (Ctrl+Enter to send)`
      : textAndTarget
        ? 'Say something to your partner, then click the character you propose to attack'
        : 'Type what you want to say (Ctrl+Enter to send)';
    const box = $('#pa-options');
    box.textContent = '';
    const extra = {
      speak: w.canSkip ? ['skip', 'Stay silent'] : null,
      chat: ['end', 'End conversation'],
      confront_turn: ['end', 'Say this and end the confrontation'],
      testify: ['skip', 'Refuse to testify'],
    }[w.kind];
    box.hidden = isText && !extra;
    if (extra) box.append(h('button', { type: 'button', class: 'btn option ghost', dataset: { action: extra[0] } }, extra[1]));
    if (!isText) {
      for (const id of opts) {
        const s = seatOf(g, id);
        box.append(h('button', { type: 'button', class: 'btn option', dataset: { target: String(id) } },
          s ? `${s.name || s.id}${s.title ? ' (' + s.title + ')' : ''}` : String(id)));
      }
      if (!opts.length) box.append(h('span', { class: 'muted' }, '(no available targets)'));
      if (w.canSkip) box.append(h('button', { type: 'button', class: 'btn option ghost', dataset: { action: 'skip' } }, 'Keep to myself'));
    }
    if (isText || textAndTarget) {
      // don't steal focus from other inputs
      const act = document.activeElement;
      if (!act || act === document.body || act.tagName === 'BUTTON') setTimeout(() => $('#pa-text').focus(), 0);
    }
  }
  for (const el of area.querySelectorAll('button, textarea')) el.disabled = state.busy;
}

function renderKnowledge() {
  const g = state.game;
  const box = $('#knowledge');
  const show = !!g && g.mode === 'player';
  box.hidden = !show;
  if (!show) return;
  const list = $('#knowledge-list');
  list.textContent = '';
  const items = Array.isArray(g.playerKnowledge) ? g.playerKnowledge : [];
  if (!items.length) list.append(h('li', { class: 'muted' }, '(none yet)'));
  for (const k of items) list.append(h('li', null, typeof k === 'string' ? k : safeJson(k)));
}

// ================= Rendering: inspector =================

function renderInspector() {
  const body = $('#inspector-body');
  const g = state.game;
  const id = state.selectedCallId;
  const ck = g && id ? g.id + '/' + id : '';
  const rec = ck ? state.callCache.get(ck) : null;
  const key = [ck, rec ? 'R' : '', state.callLoading === ck ? 'L' : '', state.callError || ''].join('|');
  if (key === state.inspKey) return; // don't rebuild if nothing changed, so the collapsed state is kept
  state.inspKey = key;
  body.textContent = '';
  if (!id) {
    body.append(h('p', { class: 'muted' }, 'Click a clickable entry in the center log (speech, vote, night action, etc.) to see the full prompt, raw model output, usage and check results here.'));
    return;
  }
  if (state.callError) { body.append(h('div', { class: 'error-box' }, 'Failed to load call record: ' + state.callError)); return; }
  if (!rec) { body.append(h('p', { class: 'muted' }, 'Loading…')); return; }
  body.append(buildCallView(rec, g));
}

function buildCallView(rec, g) {
  const frag = document.createDocumentFragment();
  const attempts = Array.isArray(rec.attempts) ? rec.attempts : [];
  frag.append(h('div', { class: 'insp-head' },
    h('span', { class: 'insp-kind' }, KIND_LABEL[rec.kind] || rec.kind || 'Call'),
    h('b', null, seatName(g, rec.seatId)),
    rec.fallback ? badge('Fallback', 'red-solid', 'All attempts failed; a fallback result was used') : null,
    badge(`${attempts.length} attempt${attempts.length === 1 ? '' : 's'}`, attempts.length > 1 ? 'yellow' : '')));
  frag.append(h('div', { class: 'insp-id mono' }, 'Call ID: ' + (rec.id ?? state.selectedCallId)));
  if (!attempts.length) frag.append(h('p', { class: 'muted' }, '(no attempts recorded)'));
  attempts.forEach((a, i) => frag.append(buildAttempt(a || {}, i, i === attempts.length - 1)));
  return frag;
}

function buildAttempt(a, i, isLast) {
  const v = Array.isArray(a.violations) ? a.violations : [];
  const d = h('details', { class: 'attempt', open: isLast });
  d.append(h('summary', null,
    h('b', null, `Attempt ${i + 1}`),
    h('span', { class: 'muted small' }, `${fmtMs(a.ms)} · ${a.stopReason || '—'}`),
    a.error ? badge('Error', 'red-solid') : null,
    v.length ? badge(`⚠ Checks ${v.length}`, 'red') : (a.error ? null : badge('Checks passed', 'green'))));

  const body = h('div', { class: 'attempt-body' });
  body.append(h('div', { class: 'usage-line' }, `${usageText(a.usage)} · ${fmtMs(a.ms)}`));
  body.append(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'stopReason'), h('span', { class: 'mono' }, a.stopReason || '—')));
  if (a.error) body.append(h('div', { class: 'error-box' }, 'Error: ' + a.error));
  if (v.length) {
    body.append(h('div', { class: 'violations' },
      h('b', null, 'Check issues'),
      h('ul', null, v.map((x) => h('li', null, typeof x === 'string' ? x : safeJson(x))))));
  }
  body.append(preBlock('Output JSON', a.output != null ? safeJson(a.output) : '(none)'));
  body.append(preBlock('Raw model text', a.rawText != null && a.rawText !== '' ? String(a.rawText) : '(empty)'));

  // Full prompt: system blocks + user message
  const blocks = Array.isArray(a.systemBlocks) ? a.systemBlocks : [];
  const pd = h('details', { class: 'prompt-details', open: true },
    h('summary', null, `Full prompt (${blocks.length} system block${blocks.length === 1 ? '' : 's'} + user message)`));
  blocks.forEach((b, j) => {
    const blk = b || {};
    pd.append(preBlock(`System block ${j + 1}${blk.cache ? ' (cached)' : ''}`, blk.text != null ? String(blk.text) : ''));
  });
  const user = a.user != null ? String(a.user) : '';
  const cut = Number(a.userCachedChars) || 0;
  if (cut > 0 && cut <= user.length) {
    pd.append(preBlock('User message, part 1: speech log (cached)', user.slice(0, cut)));
    pd.append(preBlock('User message, part 2: task (not cached)', user.slice(cut)));
  } else {
    pd.append(preBlock('User message', user));
  }
  body.append(pd);
  d.append(body);
  return d;
}

// A <pre> with a label, character count and "Copy" button
function preBlock(label, text) {
  const t = text == null ? '' : String(text);
  const btn = h('button', { type: 'button', class: 'btn mini' }, 'Copy');
  btn.addEventListener('click', (ev) => { ev.stopPropagation(); copyText(t, btn); });
  return h('div', { class: 'pre-wrap' },
    h('div', { class: 'pre-label' }, h('span', null, label), h('span', { class: 'count' }, `${fmtNum(t.length)} chars`), btn),
    h('pre', { class: 'code' }, t));
}

async function copyText(text, btn) {
  const done = (msg) => {
    const old = 'Copy';
    btn.textContent = msg;
    setTimeout(() => { btn.textContent = old; }, 1200);
  };
  try {
    await navigator.clipboard.writeText(text);
    done('Copied');
  } catch (_) {
    // Fallback: copy the old-fashioned way
    const ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    done(ok ? 'Copied' : 'Copy failed');
  }
}

// ================= Prompt editor =================

const P = {
  files: [],      // [{ name, content }]
  current: null,  // name of the currently open file
  original: '',   // content at open / save time, used to detect changes
  loaded: false,
  loading: false,
  saving: false,
  lastDirty: false,
};

function isDirty() {
  return P.current != null && $('#prompt-text').value !== P.original;
}

async function loadPrompts() {
  if (P.loading) return;
  P.loading = true;
  renderPromptList();
  try {
    const r = await api('GET', '/api/prompts');
    P.files = Array.isArray(r && r.files) ? r.files.filter((f) => f && typeof f.name === 'string') : [];
    P.loaded = true;
    if (P.current != null) {
      const f = P.files.find((x) => x.name === P.current);
      // With no unsaved changes, refresh the editor with the server's latest content
      if (f && !isDirty()) {
        P.original = typeof f.content === 'string' ? f.content : '';
        $('#prompt-text').value = P.original;
      }
    }
  } catch (e) {
    showBanner('Failed to load prompts: ' + e.message);
  } finally {
    P.loading = false;
    if (P.current == null && P.files.length) openPrompt(P.files[0].name);
    renderPromptList();
    renderPromptEditor();
  }
}

function openPrompt(name) {
  if (name === P.current) return;
  if (isDirty() && !confirm(`"${P.current}" has unsaved changes; switching will discard them. Switch anyway?`)) return;
  const f = P.files.find((x) => x.name === name);
  if (!f) return;
  P.current = name;
  P.original = typeof f.content === 'string' ? f.content : '';
  const ta = $('#prompt-text');
  ta.value = P.original;
  ta.scrollTop = 0;
  setPromptMsg('', '');
  renderPromptList();
  renderPromptEditor();
}

async function savePrompt() {
  if (P.current == null || P.saving) return;
  const name = P.current;
  const content = $('#prompt-text').value;
  // Check JSON files for syntax errors first
  if (/\.json$/i.test(name)) {
    try { JSON.parse(content); } catch (e) {
      if (!confirm(`Invalid JSON: ${e.message}\nSave anyway?`)) return;
    }
  }
  P.saving = true;
  setPromptMsg('Saving…', 'muted');
  renderPromptEditor();
  try {
    const r = await api('PUT', `/api/prompts/${encodeURIComponent(name)}`, { content });
    if (r && r.error && r.ok !== true) throw new Error(r.error);
    const f = P.files.find((x) => x.name === name);
    if (f) f.content = content;
    if (P.current === name) {
      P.original = content;
      setPromptMsg('Saved ' + timeStr(), 'ok');
    }
  } catch (e) {
    setPromptMsg('Save failed: ' + e.message, 'err');
    showBanner('Failed to save prompt: ' + e.message);
  } finally {
    P.saving = false;
    renderPromptList();
    renderPromptEditor();
  }
}

function setPromptMsg(text, kind) {
  const el = $('#prompt-msg');
  el.textContent = text;
  el.className = 'small' + (kind ? ' msg-' + kind : '');
}

function renderPromptList() {
  const box = $('#prompt-list');
  box.textContent = '';
  P.lastDirty = isDirty();
  if (!P.files.length) {
    box.append(h('div', { class: 'muted small pad' }, P.loading ? 'Loading…' : (P.loaded ? '(no files)' : '')));
    return;
  }
  for (const f of P.files) {
    const active = f.name === P.current;
    const size = typeof f.content === 'string' ? f.content.length : 0;
    box.append(h('button', {
      type: 'button',
      class: 'prompt-item' + (active ? ' active' : ''),
      dataset: { name: f.name },
      title: f.name,
    },
      h('span', { class: 'pname' }, f.name),
      active && P.lastDirty ? h('span', { class: 'dot', title: 'Unsaved' }, '●') : null,
      h('span', { class: 'psize' }, fmtNum(size) + ' chars')));
  }
}

function renderPromptEditor() {
  const has = P.current != null;
  const dirty = isDirty();
  $('#prompt-name').textContent = has ? P.current : '(no file selected)';
  $('#prompt-dirty').hidden = !dirty;
  $('#prompt-text').disabled = !has;
  const btn = $('#btn-save-prompt');
  btn.disabled = !has || P.saving || !dirty;
  btn.textContent = P.saving ? 'Saving…' : 'Save';
}

// ================= Tabs =================

function switchTab(name) {
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === name);
  $('#tab-game').hidden = name !== 'game';
  $('#tab-prompts').hidden = name !== 'prompts';
  if (name === 'prompts' && !P.loaded) loadPrompts();
  if (name === 'game') { state.feedKey = ''; render(); } // re-stick to the bottom when switching back
}

// ================= Event binding & startup =================

function init() {
  // Tabs
  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => switchTab(b.dataset.tab));
  $('#banner-close').addEventListener('click', hideBanner);
  $('#halt-retry').addEventListener('click', retryHalted);

  // Game controls
  $('#new-game-form').addEventListener('submit', (ev) => { ev.preventDefault(); newGame(); });
  $('#btn-step').addEventListener('click', () => { stepOnce(); });
  $('#btn-auto').addEventListener('click', toggleAuto);
  $('#show-truth').addEventListener('change', (ev) => {
    state.showTruth = ev.target.checked;
    render();
  });

  // Log: track whether the user has scrolled away from the bottom
  const feed = $('#feed');
  feed.addEventListener('scroll', () => {
    state.stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
  });
  // Log: clicking an entry with a callId → inspector
  $('#feed-list').addEventListener('click', (ev) => {
    const node = ev.target.closest('.entry[data-call-id]');
    if (!node) return;
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && node.contains(sel.anchorNode)) return; // don't trigger while text is being selected
    selectCall(node.dataset.callId);
  });

  // Player actions
  $('#pa-send').addEventListener('click', sendSpeech);
  $('#pa-text').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); sendSpeech(); }
  });
  $('#pa-options').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-target]');
    if (b && !b.disabled) {
      const w = state.game && state.game.waiting;
      if (w && w.kind === 'wolf_talk') {
        const text = $('#pa-text').value.trim();
        if (!text) { showBanner('Say something to your partner first', 'info'); return; }
        submitPlayer({ target: b.dataset.target, text });
      } else submitPlayer({ target: b.dataset.target });
      return;
    }
    const a = ev.target.closest('button[data-action]');
    if (a && !a.disabled) submitPlayer({ [a.dataset.action]: true, text: $('#pa-text').value.trim() });
  });

  // Prompts
  $('#prompt-list').addEventListener('click', (ev) => {
    const b = ev.target.closest('.prompt-item');
    if (b) openPrompt(b.dataset.name);
  });
  $('#btn-reload-prompts').addEventListener('click', loadPrompts);
  $('#btn-save-prompt').addEventListener('click', savePrompt);
  $('#prompt-text').addEventListener('input', () => {
    const dirty = isDirty();
    if (dirty !== P.lastDirty) renderPromptList();
    if (dirty && $('#prompt-msg').classList.contains('msg-ok')) setPromptMsg('', '');
    renderPromptEditor();
  });
  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 's' || ev.key === 'S') && !$('#tab-prompts').hidden) {
      ev.preventDefault();
      savePrompt();
    }
  });
  window.addEventListener('beforeunload', (ev) => {
    if (isDirty()) { ev.preventDefault(); ev.returnValue = ''; }
  });

  render();
  loadStatus();
  restoreFromHash();
}

init();
