// Client state. Two kinds:
//   S.game          the latest game view from the server (may run ahead of what is on screen,
//                   because the next beats are fetched while the player is still reading)
//   S.seen / S.*    what has been PRESENTED so far (who is dead, claims, votes, the confrontation
//                   on stage...). The HUD always draws from this, never from S.game directly, so
//                   nothing is spoiled before its moment.

import { t, charName, nameAt } from './i18n.js';

export const S = {
  game: null,
  mode: 'player',      // 'player' | 'auto' (watch)
  reveal: false,       // watch mode: also show secret talks, night actions and inner thoughts
  settings: loadSettings(),
  // presented state
  day: 0,
  phase: null,
  dead: new Set(),
  cold: new Set(),     // sent to the Cold by vote
  killed: new Set(),   // killed at night
  claims: {},          // seatId -> [{ role, target, result, day }]
  votes: {},           // current vote: voter -> target
  runoff: null,        // ids in a runoff, or null
  confront: null,      // { challenger, accused, rounds, witness, active }
  chat: null,          // { a, b, session }
  history: [],         // presented entries, for the backlog
  lastIdx: -1,         // idx of the last entry put in the presentation queue
  shownIdx: -1,        // idx of the last entry presented
  ended: false,        // the ending is on screen (S.game then holds the whole truth)
};

export function resetPresented() {
  Object.assign(S, {
    day: 0,
    phase: null,
    dead: new Set(),
    cold: new Set(),
    killed: new Set(),
    claims: {},
    votes: {},
    runoff: null,
    confront: null,
    chat: null,
    history: [],
    lastIdx: -1,
    shownIdx: -1,
    ended: false,
    // set by applyState; cleared so a rewind or a new game does not inherit them
    freeSession: undefined,
    pickedSession: undefined,
    talksToday: 0,
    lastVotes: undefined,
  });
}

function loadSettings() {
  const d = { autoDelay: 1.0, auto: false, sound: 0.6, voice: 0.8 };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem('hl-settings') || '{}') };
  } catch {
    return d;
  }
}

export function saveSettings() {
  try {
    localStorage.setItem('hl-settings', JSON.stringify(S.settings));
  } catch {
    /* private mode */
  }
}

// ───────── selectors ─────────

export const seat = (id) => S.game?.seats.find((s) => s.id === id) || null;
// The player's seat has no character name of its own; it is shown as "Lantern-keeper" in the chosen language
export const nameOf = (id) => { const s = seat(id); return s?.isPlayer ? t('name.player') : charName(id, s?.name || id); };
export const me = () => (S.game?.playerSeatId ? seat(S.game.playerSeatId) : null);
export const isMe = (id) => !!id && id === S.game?.playerSeatId;
export const isDead = (id) => S.dead.has(id);
export const aliveIds = () => (S.game?.seats || []).filter((s) => !S.dead.has(s.id)).map((s) => s.id);

// Bookkeeping for one entry, without any visuals (also used to fast-forward on resume)
export function applyState(e) {
  // A new day starts its free time at the late morning again (the HUD must not show yesterday's afternoon)
  if (e.day !== S.day) S.freeSession = 1;
  S.day = e.day;
  S.phase = e.phase;
  switch (e.type) {
    case 'challenge':
      S.confront = { challenger: e.seatId, accused: e.target, rounds: 0, witness: null, active: e.seatId };
      break;
    case 'speech':
      if (S.confront && e.phase === 'challenge') {
        S.confront.active = e.seatId;
        S.confront.turnRound = null; // the round the player's own turn showed (turns.js) is overtaken by the lines
        if (e.cRole === 'challenger') S.confront.rounds += 1;
        if (e.testimony) S.confront.witness = e.seatId;
        else if (e.cRole) S.confront.witness = null;
      }
      if (e.claim) addClaim(e.seatId, e.claim, e.day);
      break;
    case 'system':
      if (S.confront && e.phase === 'challenge') S.confront = null; // the only system line inside a confrontation is its end
      if (e.phase === 'free' && /^(Late morning|Free time)\./.test(e.text)) S.freeSession = 1;
      if (e.phase === 'free' && /^Afternoon\./.test(e.text)) S.freeSession = 2;
      if (e.phase === 'free' && /^You decide to/.test(e.text)) S.pickedSession = `${e.day}-${S.freeSession}`;
      if (e.phase === 'free' && /part ways/.test(e.text)) S.chat = null;
      if (e.phase === 'free' && /^You find .+ for a private talk|comes to find you for a private talk|\bfinds\b.+for a private talk/.test(e.text)) S.chat = chatFromText(e.text, e);
      break;
    case 'chat': {
      // Keep who found whom (the talk is in the cabin of the one found). A reply only swaps who speaks.
      const pair = S.chat ? [S.chat.a, S.chat.b] : [];
      if (!(pair.includes(e.seatId) && pair.includes(e.target))) S.chat = { a: e.seatId, b: e.target, session: e.session };
      break;
    }
    case 'vote':
      S.votes[e.seatId] = e.target;
      break;
    case 'vote_result':
      if (e.target) {
        S.dead.add(e.target);
        S.cold.add(e.target);
        S.runoff = null;
      } else {
        // A tie: the runoff is between the most-voted characters
        const tally = tallyVotes();
        const top = Math.max(...Object.values(tally));
        S.runoff = Object.keys(tally).filter((k) => tally[k] === top);
      }
      S.lastVotes = { ...S.votes };
      S.votes = {};
      break;
    case 'death':
      S.dead.add(e.target);
      S.killed.add(e.target);
      break;
  }
  S.history.push(e);
}

// One row per claim: naming the role again adds nothing, and a report (with a name) replaces the
// bare role claim it follows
function addClaim(id, c, day) {
  const list = (S.claims[id] ||= []);
  const same = (x) => x.role === c.role && (x.target || null) === (c.target || null);
  if (list.some(same)) return;
  if (!c.target && list.some((x) => x.role === c.role)) return;
  if (c.target) {
    const bare = list.findIndex((x) => x.role === c.role && !x.target);
    if (bare >= 0) list.splice(bare, 1);
  }
  list.push({ ...c, day });
}

export function tallyVotes(votes = S.votes) {
  const t = {};
  for (const target of Object.values(votes)) t[target] = (t[target] || 0) + 1;
  return t;
}

// "You find Rue and pull them aside" / "Rue comes to find you" / "Rue finds Bram for a private talk."
function chatFromText(text, e) {
  const seats = S.game?.seats || [];
  const named = seats
    .filter((s) => !s.isPlayer)
    .map((s) => ({ id: s.id, at: nameAt(text, s.id, s.name) }))
    .filter((x) => x.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((x) => x.id);
  const p = S.game?.playerSeatId;
  if (/^You find/.test(text)) return { a: p, b: named[0], session: e.session };
  if (/find you/.test(text)) return { a: named[0], b: p, session: e.session };
  return { a: named[0], b: named[1], session: e.session };
}
