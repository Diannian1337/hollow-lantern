// The director plays the game like a visual novel. It reads the engine's entries in order and
// turns each one into a beat on screen (a line, a cut-in, a vote landing...). The server writes the
// AI side ahead in the background (server/lookahead.js) and stops at each player turn; the director
// keeps one request open for the next beats, so AI thinking time is mostly hidden.
//
//   loop: present buffered entries -> player's turn? -> halted? -> game over? -> fetch more
import { api, ApiError } from './api.js';
import { S, applyState, resetPresented, nameOf, isMe, seat } from './store.js';
import * as stage from './stage.js';
import * as dlg from './dialogue.js';
import * as cut from './cutins.js';
import * as ov from './overlays.js';
import { playerTurn } from './turns.js';
import { showEnding } from './ending.js';
import { sfx } from './audio.js';
import { sleep } from './dom.js';
import { t, sys } from './i18n.js';
import { rewindCut } from './rewind.js';
import * as voice from './voice.js';

const buffer = [];
let inflight = null;
let token = 0;
let netError = null;

// Keep asking for more while fewer beats than this are ready. Each request also tells the server how
// far the reader is, so it keeps writing ahead (it stops by itself at its own LOOKAHEAD).
const PREFETCH = 40;

export function stop() {
  token++;
  buffer.length = 0;
  onScreen = null;
  voice.stop();
}

// ───────────── voices (voice.js) ─────────────

// The AI's own words are voiced: speeches, private talks and pack talk. Not the player's lines, votes or silences.
const VOICED = new Set(['speech', 'chat', 'wolf_talk']);
function voiceLine(e) {
  if (!e || !VOICED.has(e.type) || !e.seatId || isMe(e.seatId) || !e.text || e.text === '...') return null;
  return { who: e.seatId, text: e.text };
}
// The entry being presented now; its voice and the next few lines' are being made
let onScreen = null;
function voiceAhead() {
  voice.ahead([onScreen, ...buffer].map(voiceLine).filter(Boolean));
}

export async function start(game, { resume = false } = {}) {
  const my = ++token;
  resetPresented();
  buffer.length = 0;
  netError = null;
  S.game = game;
  S.mode = game.mode;
  if (resume) fastForward(game);
  else ingest(game);
  await loop(my);
}

// The player went back in time (server/timeline.js): the entries now end at the checkpoint, plus the
// 'rewind' line. Everything before it is applied at once, then the game plays on from there.
// The loop that showed the choice stops (token), and a new one starts.
function rewound(game) {
  const my = ++token;
  resetPresented();
  buffer.length = 0;
  netError = null;
  S.game = game;
  const at = [...game.entries].reverse().find((e) => e.type === 'rewind')?.idx ?? game.entries.length;
  fastForward(game, at);
  setTimeout(() => loop(my), 0);
}
const timelineOf = (g) => g?.rewind?.timeline || 1;

const visible = (e) => !e.hidden || S.reveal;

function ingest(game) {
  S.game = game;
  for (const e of game.entries) {
    if (e.idx <= S.lastIdx) continue;
    S.lastIdx = e.idx;
    if (visible(e)) buffer.push(e);
  }
  voiceAhead();
}

// Resume: everything that already happened is applied without being replayed. With `until`, only the
// entries before that idx; the rest are presented as usual.
function fastForward(game, until = Infinity) {
  let last = null;
  for (const e of game.entries) {
    if (e.idx >= until) {
      S.lastIdx = e.idx;
      if (visible(e)) buffer.push(e);
      continue;
    }
    S.lastIdx = Math.max(S.lastIdx, e.idx);
    if (!visible(e)) continue;
    applyState(e);
    last = e;
    if (e.type === 'chat' && isMe(e.seatId)) S.talksToday = 1;
  }
  S.shownIdx = Math.min(S.lastIdx, until - 1);
  stage.setScene(sceneFor(last || { phase: 'morning' }), { force: true });
}

function fetchMore() {
  if (inflight) return inflight;
  const g = S.game;
  if (!g || g.done || g.waiting || g.halt) return Promise.resolve();
  const my = token;
  inflight = api.advance(g.id, { reveal: S.reveal, have: S.lastIdx, shown: S.shownIdx })
    .then((r) => { if (my === token) ingest(r.game); })
    .catch((err) => {
      if (my !== token) return;
      if (err instanceof ApiError && err.status === 503 && err.body.game) ingest(err.body.game);
      else if (err instanceof ApiError && err.status === 409) return sleep(500);
      else netError = err;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

function prefetch() {
  if (!inflight && buffer.length < PREFETCH) fetchMore();
}

// The click is answered at once: the player's own line goes up as sent, any other move shows the
// dots. The server answers once what the move starts is written, which can take a few seconds.
async function submit(body) {
  const g = S.game;
  const line = ownLine(g.waiting, body);
  if (line) dlg.echo(line);
  else dlg.thinking(true);
  try {
    if (inflight) await inflight;
    const r = await api.submit(g.id, body, { reveal: S.reveal });
    if (timelineOf(r.game) !== timelineOf(g)) rewound(r.game);
    else ingest(r.game);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 503 && err.body.game) {
      ingest(err.body.game);
      return true; // the loop shows the halt panel
    }
    ov.toast(err.message || String(err));
    return false;
  } finally {
    dlg.thinking(false);
  }
}

// What the player says with this move, drawn as it will be presented once it is in (present), or null
function ownLine(w, body) {
  const text = String(body.text || '').trim();
  if (!w || !text) return null;
  const me = S.game.playerSeatId;
  switch (w.kind) {
    case 'speak': return body.skip ? null : { speaker: me, text };
    case 'confront_turn': return { speaker: me, text, tags: () => (body.witness ? [t('tag.calls', { name: nameOf(body.witness) })] : []) };
    case 'testify': return { speaker: me, text, tags: () => [t(body.skip ? 'tag.refuses' : 'tag.witness')] };
    case 'chat': return body.end ? null : { speaker: me, text, tone: 'private' };
    case 'wolf_talk': return { speaker: me, text, tone: 'wolf', tags: () => [t('tag.pack'), t('tag.proposes', { t: nameOf(body.target) })] };
    default: return null;
  }
}

async function loop(my) {
  let stalls = 0;
  while (my === token) {
    if (buffer.length) {
      const e = buffer.shift();
      S.shownIdx = e.idx;
      onScreen = e;
      voiceAhead();
      prefetch();
      await present(e);
      onScreen = null;
      continue;
    }
    const g = S.game;
    if (netError) {
      const e = netError;
      netError = null;
      await ov.haltPanel({ hint: e.message }, e.body?.detail || '');
      continue;
    }
    if (g.halt) {
      await ov.haltPanel(g.halt);
      g.halt = null; // the next advance retries the same task
      continue;
    }
    if (g.waiting) {
      await playerTurn(g.waiting, submit);
      continue;
    }
    if (g.done) {
      await fetchTruth(my);
      if (my !== token) return;
      await showEnding();
      return;
    }
    const before = S.lastIdx;
    const slow = setTimeout(() => dlg.thinking(true, waitNote()), 350);
    await fetchMore();
    clearTimeout(slow);
    dlg.thinking(false);
    if (S.lastIdx === before && !S.game.waiting && !S.game.done && !S.game.halt) {
      stalls += 1;
      if (stalls > 6) {
        netError = new Error(t('n.stuck'));
        stalls = 0;
      } else await sleep(300 * stalls);
    } else stalls = 0;
  }
}

// While the server writes lines this viewer will not see, say what is going on, not only the dots
function waitNote() {
  if (S.reveal) return null;
  return S.game?.phase === 'free' ? () => t('wait.privateTalks') : null;
}

// The game is over and every line has been shown: now the whole truth (roles, secret talks)
async function fetchTruth(my) {
  try {
    const r = await api.get(S.game.id, { reveal: S.reveal, final: true });
    if (my === token) S.game = r.game;
  } catch {
    /* the ending still shows, with the roles this seat knew */
  }
}

// ───────────── presenting one entry ─────────────

function sceneFor(e) {
  switch (e.phase) {
    case 'vote': return 'vote';
    case 'free': return S.chat ? 'chat' : 'free';
    case 'evening':
    case 'night': return 'night';
    case 'end': return 'end';
    case 'challenge': return S.confront ? 'confront' : 'meeting';
    default: return 'meeting';
  }
}

const PHASE_CARD = {
  vote: () => [t('banner.vote'), t('banner.voteSub'), 'vote'],
  free: () => [t('banner.free'), t('banner.freeSub'), 'free'],
  evening: () => [t('banner.evening'), t('banner.eveningSub'), 'evening'],
};

async function present(e) {
  const prev = { day: S.day, phase: S.phase, confront: S.confront, chat: S.chat };
  applyState(e);

  if (e.day !== prev.day) {
    cut.clearClaim();
    stage.setScene('meeting');
    await cut.dayCard(e.day, () => t(e.day === 1 ? 'n.dayFirst' : 'n.dayMorning'));
  } else if (e.phase !== prev.phase && PHASE_CARD[e.phase]) {
    await cut.sweep(PHASE_CARD[e.phase]);
  }
  // A confrontation's last line and a talk's goodbye still play in their own scene
  const scene = (prev.confront && !S.confront) ? 'confront' : (prev.chat && !S.chat && e.type === 'system') ? 'chat' : sceneFor(e);
  const variant = e.type === 'wolf_talk' ? 'pack' : '';
  stage.setScene(scene, { variant });
  cut.clearClaim();

  switch (e.type) {
    case 'system': return presentSystem(e, prev);
    case 'speech': return presentSpeech(e);
    case 'pass': return presentPass(e);
    case 'challenge': {
      stage.setScene('meeting');
      await cut.challenge(e.seatId, e.target);
      stage.setScene('confront', { force: true });
      const target = () => (isMe(e.target) ? t('youLc') : nameOf(e.target));
      return dlg.say({ text: () => (isMe(e.seatId) ? t('n.youChallenge', { target: target() }) : t('n.challenge', { by: nameOf(e.seatId), target: target() })), quick: 1400 });
    }
    case 'vote': {
      stage.updateVoteBoard();
      sfx('vote');
      const text = () => (isMe(e.seatId) ? t('n.youVote', { t: nameOf(e.target) }) : t('n.iVote', { t: isMe(e.target) ? t('youLc') : nameOf(e.target) }));
      return dlg.say({ speaker: e.seatId, text, quick: 650, inner: e.inner });
    }
    case 'vote_result': {
      stage.refreshHud();
      if (e.target) {
        stage.voteOut(e.target);
        await dlg.say({ text: e.text, quick: 1500 });
        await cut.cold(e.target, () => (isMe(e.target) ? t('n.coldMe') : t('n.coldOther', { name: nameOf(e.target) })));
        stage.refreshHud();
        return;
      }
      return dlg.say({ text: e.text });
    }
    case 'death':
      stage.clearSpeaker();
      await cut.death(e.target, () => sys(e.text));
      stage.refreshHud();
      return;
    case 'chat':
      stage.setScene('chat');
      stage.refreshHud();
      stage.updateChat(e.seatId);
      return dlg.say({ speaker: e.seatId, text: e.text, tone: e.hidden ? 'private secret' : 'private', tags: () => (e.hidden ? [t('tag.secret')] : []), inner: e.inner, onShown: e.claim ? () => cut.showClaim(e.seatId, e.claim) : null, voice: voiceLine(e) });
    case 'wolf_talk':
      stage.showSpeaker(e.seatId);
      return dlg.say({ speaker: e.seatId, text: e.text, tone: 'wolf', tags: () => [t('tag.pack'), e.target ? t('tag.proposes', { t: nameOf(e.target) }) : null].filter(Boolean), inner: e.inner, voice: voiceLine(e) });
    case 'night':
      if (e.hidden && !isMe(e.seatId)) return dlg.say({ text: () => t('secretLine', { t: sys(e.text) }), tone: 'secret', inner: e.inner });
      await cut.report(e);
      return;
    case 'rewind':
      stage.clearSpeaker();
      dlg.hide();
      await rewindCut(e);
      stage.setScene(sceneFor(e), { force: true });
      return;
    case 'end':
      return; // the ending screen follows
    default:
      return dlg.say({ text: e.text || '' });
  }
}

async function presentSystem(e, prev) {
  const text = e.text;
  // Day 1: the player's role
  if (/^You are the .+ Your role this game/.test(text)) {
    stage.refreshHud();
    await cut.roleReveal();
    return;
  }
  if (/^Roles aboard tonight/.test(text)) return dlg.say({ text: text.replace(/^Roles aboard tonight: /, 'Aboard tonight: ') });
  if (e.phase === 'night') {
    stage.setScene('night');
    await cut.sweep(() => [t('n.night'), t('n.nightSub'), 'night']);
    return;
  }
  // The only system line inside a confrontation is its end
  if (prev.confront && !S.confront) {
    await dlg.say({ text });
    await cut.stamp(() => t('cf.over'), () => t('cf.pair', { a: nameOf(prev.confront.challenger), b: nameOf(prev.confront.accused) }));
    stage.setScene('meeting');
    return;
  }
  // Free time: entering and leaving a private talk
  if (e.phase === 'free' && /private talk/.test(text) && S.chat) {
    stage.setScene('chat');
    stage.updateChat(null);
    return dlg.say({ text, tone: e.hidden ? 'secret' : '' });
  }
  if (e.phase === 'free' && /part ways/.test(text)) {
    await dlg.say({ text, tone: e.hidden ? 'secret' : '' });
    stage.setScene('free');
    return;
  }
  if (e.phase === 'evening' && /^Evening/.test(text)) {
    stage.setScene('night');
    return dlg.say({ text });
  }
  stage.refreshHud();
  return dlg.say({ text, tone: e.hidden ? 'secret' : '' });
}

async function presentSpeech(e) {
  const scene = stage.currentScene();
  const tags = () => [
    // In the confrontation scene the stage already labels the challenger and the accused
    e.cRole === 'challenger' && scene !== 'confront' ? t('tag.challenger') : null,
    e.cRole === 'challenged' && scene !== 'confront' ? t('tag.accused') : null,
    e.testimony === 'given' ? t('tag.witness') : null,
    e.testimony === 'refused' ? t('tag.refuses') : null,
    e.witness ? t('tag.calls', { name: nameOf(e.witness) }) : null,
    e.ending ? t('tag.endsIt') : null,
  ].filter(Boolean);
  if (scene === 'confront') {
    stage.updateConfront();
    stage.refreshHud();
  } else {
    stage.refreshHud();
    stage.showSpeaker(e.seatId);
  }
  await dlg.say({ speaker: e.seatId, text: e.text, tags, inner: e.inner, onShown: e.claim ? () => cut.showClaim(e.seatId, e.claim) : null, voice: voiceLine(e) });
}

async function presentPass(e) {
  if (e.hidden) {
    // Spectator reveal: someone's secret decision ("wants to challenge X", "goes to find Y")
    return dlg.say({ text: () => t('n.secretDoes', { who: nameOf(e.seatId), what: sys(e.text) }), tone: 'secret', inner: e.inner, quick: 900 });
  }
  stage.refreshHud();
  stage.showSpeaker(e.seatId, { silent: true });
  await dlg.say({ speaker: e.seatId, text: '...', tags: () => [t('tag.staysSilent')], inner: e.inner, quick: S.settings.auto ? 0 : 1400 });
}

export { seat };
