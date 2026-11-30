// Game engine: owns the whole truth (roles, who is alive, votes, investigation results).
// The LLM only decides "what to say" and "whom to pick"; every LLM output is validated here
// and can never change the game state on its own.
import { ROLES, SETUPS, CLAIMABLE, PLAYER_COUNTS, DEFAULT_PLAYERS, roleName } from './roles.js';
import { createRng } from './rng.js';
import { callModel, estimateCost, getModel, EMPTY_OUTPUT, ServiceError, SERVICE_HINT, PROVIDERS } from './llm.js';
import { loadText, loadCharacters, render } from './prompts.js';

const MAX_RETRIES = 1;            // how many times to regenerate after a failed validation
const SPEECH_LOG_MAX_LINES = 300; // cap on speech-log lines sent to the model; older whole days are dropped first
const SPEECH_MAX_CHARS = 400;
// Free time has two sessions a day. In each one, every living character may go and find one other
// character for a private talk, or keep to themselves; several may find the same person.
const FREE_SESSIONS = { 1: 'late morning', 2: 'afternoon' };
const CHAT_MAX_LINES = 4;         // lines in a private talk between two AI characters (2 each)
const CHAT_MAX_LINES_PLAYER = 6;  // lines in a private talk the player takes part in (3 each)
// An AI in a talk with the player cannot end it before this many lines, so the player always gets a
// second say (playtest 2026-11-28: talks often ended right after the AI's first reply). The player can end it any time.
const CHAT_MIN_LINES_PLAYER = 4;
const MAX_CONFRONT_ROUNDS = 5;    // a round = the challenger speaks, then the challenged answers
// A confrontation ends early only when both sides agree: when one side asks to end it, the other
// answers once more and either agrees (it ends) or declines (it goes on). The round cap and the
// repeat detector still stop it on their own.
const MAX_WITNESSES = 2;          // testimony requests per confrontation

// Daily cycle:
//   morning (announce deaths; the Doctor learns about yesterday's voted-out character)
//   → discussion: opening round (each character speaks or stays silent)
//   → challenges: repeated challenge rounds. In each round everyone who may still challenge
//     decides at once and rates their evidence; the requests then run one by one, strongest
//     evidence first, each as a confrontation (with witnesses)
//   → vote (someone is always eliminated)
//   → free time: two sessions (late morning, afternoon). Everyone picks one person to find, or
//     nobody; the talks then run, and only the two people in a talk know it happened
//   → evening (Guardian Angel protects, Engineer scans, Wolves talk in secret and the lead Wolf
//     picks the victim) → night → next morning
const PHASE_OF = {
  morning: 'morning',
  speak: 'discussion',
  challenge_poll: 'challenge',
  challenge_next: 'challenge',
  confront_turn: 'challenge',
  testify: 'challenge',
  confront_end: 'challenge',
  vote: 'vote',
  resolve_vote: 'vote',
  free_start: 'free',
  free_session: 'free',
  free_pick: 'free',
  free_poll: 'free',
  free_plan: 'free',
  chat_wave: 'free',
  chat_start: 'free',
  chat_line: 'free',
  chat: 'free',
  evening_start: 'evening',
  night_guard: 'evening',
  night_check: 'evening',
  wolf_talk: 'evening',
  night_kill: 'evening',
  resolve_night: 'night',
};

const PLAYER_SEAT = {
  id: 'player',
  name: 'Lantern-keeper',
  name_zh: '守灯人',
  // Not "Player": the AI characters address people by their position ("the Captain"), and "the player" leaked
  // into their lines (playtest 2026-11-28)
  title: "Keeper of the ship's lantern",
  costume: 'A pumpkin-shaped pocket watch hanging on the chest',
  personality: '',
  style: '',
};

const resultText = (r) => (r === 'wolf' ? 'is a Wolf' : 'is a Human');
const wasText = (r) => (r === 'wolf' ? 'was a Wolf' : 'was a Human');
const isWolf = (s) => !!ROLES[s.role].isWolf;
const scanOf = (s) => (isWolf(s) ? 'wolf' : 'human');
const NONE_CLAIM = Object.freeze({ claim_role: 'none', claim_target: '', claim_result: 'none' });

// Language. A game is played in English ('en', the default) or Simplified Chinese ('zh', opt-in via
// createGame({ lang: 'zh' })). In a zh game the characters go by their name_zh (characters.json),
// the models are told to write every free-text field in Chinese with fixed terms that match the UI,
// and the engine's own fixed lines (fallbacks, mock lines) are in Chinese too. Prompts, system
// lines and turn hints stay English templates (game-ui translates those by pattern).
const tr = (game, en, zh) => (game.lang === 'zh' ? zh : en);
const ROLE_ZH = { wolf: '狼人', traitor: '叛徒', engineer: '工程师', doctor: '医生', guardian: '守护天使', crew: '船员', staybehind: '留守人员' };
const resultZh = (r) => (r === 'wolf' ? '狼人' : '人类');
const LANG_ZH = `[LANGUAGE]
This game is played in Simplified Chinese (简体中文). Everything you write in a text field (speech, inner, and every other free-text field) must be natural Simplified Chinese, even though these instructions are in English. Keep JSON keys, character ids and fixed values (such as "engineer", "wolf", "human", "strong", "none") exactly as specified, in English. Call every character by the Chinese name shown in the list of everyone in this game.
Always use these words, the same ones the game screen uses: Wolf = 狼人, Traitor = 叛徒, Engineer = 工程师, Doctor = 医生, Guardian Angel = 守护天使, Crew = 船员, Stay-behind = 留守人员, Human = 人类, the Cold = 冷冻舱, the Hollow Lantern = 空灯号, challenge = 质询, confrontation = 对质, testify = 作证, claim a role = 声明身份 (a claim = 声明), scan = 扫描, examine = 检查, protect = 守护, attack = 袭击, vote = 投票, partner = 搭档, Day 2 = 第2天, Night 2 = 第2夜. A scan or exam result is the single word 狼人 or 人类. The inner thought follows the same rule: no English words in it either, not even these game terms.
Each character's speech style is given in Chinese: when you use a catchphrase, say it in Chinese, never in English.`;

// ───────────────────────── Create a game ─────────────────────────

export function createGame(opts = {}) {
  const seed = Number.isFinite(opts.seed) ? opts.seed >>> 0 : Math.floor(Math.random() * 1e9);
  const rng = createRng(seed);
  const mode = opts.mode === 'player' ? 'player' : 'auto';
  const lang = opts.lang === 'zh' ? 'zh' : 'en';

  // 8, 10 or 12 players (PLAYER_COUNTS; any other number gets the default 10); the cast is drawn at random from characters.json
  const players = PLAYER_COUNTS.includes(Number(opts.players)) ? Number(opts.players) : DEFAULT_PLAYERS;
  const setup = SETUPS[players];
  const cast = loadCharacters();
  if (cast.length < players) throw new Error(`characters.json has ${cast.length} characters, but a ${players}-player game needs ${players}`);
  const chars = rng.shuffle(cast).slice(0, players).map((c) => ({ ...c }));

  // Player mode: the player replaces one random character
  let playerSeatId = null;
  if (mode === 'player') {
    const idx = rng.int(chars.length);
    chars[idx] = { ...PLAYER_SEAT };
    playerSeatId = 'player';
  }

  // Assign roles
  const pool = [];
  for (const [role, n] of Object.entries(setup)) for (let i = 0; i < n; i++) pool.push(role);
  const roles = rng.shuffle(pool);

  const seats = chars.map((c, i) => ({
    ...c,
    name: lang === 'zh' && c.name_zh ? c.name_zh : c.name,
    // zh: the speech style and the catchphrases in Chinese, so nobody says the English ones
    ...(lang === 'zh' && c.style_zh ? { style: c.style_zh } : {}),
    ...(lang === 'zh' && c.signature_zh ? { signature: c.signature_zh } : {}),
    isPlayer: c.id === 'player',
    alive: true,
    role: roles[i],
  }));
  const plans = assignPlans(seats, seed, setup);

  const game = {
    id: Math.random().toString(36).slice(2, 10),
    createdAt: new Date().toISOString(),
    seed,
    rng,
    mode,
    lang,                  // 'en' | 'zh': the language the characters speak (see LANG_ZH)
    players,
    setup,                 // role -> how many (SETUPS in roles.js)
    maxChallenges: clampInt(opts.challenges, 1, 8, 5),
    effort: ['low', 'medium', 'high'].includes(opts.effort) ? opts.effort : 'medium', // default 'medium' (user, 2026-11-26); fixed for the whole game
    // 'anthropic' | 'deepseek' | 'openai' | 'mock' (anything else: 'anthropic'); see PROVIDERS in llm.js
    provider: opts.provider === 'mock' || PROVIDERS.includes(opts.provider) ? opts.provider : 'anthropic',
    model: getModel(PROVIDERS.includes(opts.provider) ? opts.provider : 'anthropic'),
    seats,
    playerSeatId,
    day: 1,
    phase: 'morning',
    queue: [],
    entries: [],
    speeches: [],          // public log lines { day, line, cid? }
    facts: [],             // public facts { day, text }
    engineerResults: [],   // Engineer-only: { day, target, result }
    doctorResults: [],     // Doctor-only: { day (of the vote), target, result }
    guards: [],            // Guardian-only: { day, target, outcome? }
    wolfKills: [],         // Wolf-only: { day, target, by, outcome? ('died' | 'survived') }
    wolfTalks: [],         // Wolf-only evening talk: { day, seatId, text, target }
    votedOut: [],          // { day, target } everyone sent to the Cold
    claims: {},            // seatId -> [{ day, role, target, result, private?, to? }]
    plans,                 // seatId -> { kind ('engineer' | 'doctor' | 'staybehind' | 'decoy' | 'lurk' for the Wolf team, 'reveal' for the real Engineer), day } (see assignPlans)
    chats: [],             // private talks { id, day, session, a (who went to find), with, lines: [{ seatId, text }], done }
    freeChoices: {},       // "day-session" -> { seatId: target id or null (keeps to themselves) }
    meeting: null,         // today's meeting { order, challengers, history, confront, pending, roundStarted }
    confrontSeq: 0,
    votes: {},             // today's votes: seatId -> target
    nightKill: null,
    nightGuard: null,
    calls: {},
    callSeq: 0,
    waiting: null,
    pendingTask: null,
    winner: null,
    halt: null,          // set when the API could not be reached; the next step() retries
    done: false,
    busy: false,
    stats: { calls: 0, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cost: 0 },
  };

  game.queue.push({ kind: 'morning' });
  return game;
}

// ───────────────────────── Advance ─────────────────────────

// Run one unit of work. If it is the human player's turn, set `waiting` and return.
export async function step(game) {
  if (game.done || game.waiting) return [];
  const task = game.queue.shift();
  if (!task) return [];
  const before = game.entries.length;

  const seat = task.seatId ? getSeat(game, task.seatId) : null;
  if (seat && !seat.alive) return []; // skip dead seats
  setPhase(game, task.kind);

  if (seat && seat.isPlayer) {
    game.pendingTask = task;
    game.waiting = makeWaiting(game, task, seat);
    return [];
  }

  try {
    if (BATCHED.has(task.kind)) {
      await runBatch(game, takeBatch(game, task));
    } else {
      try {
        await runTask(game, task);
      } catch (err) {
        // The API is unreachable: put the task back and stop here, so nothing is skipped or faked.
        // Calling step() again retries this same task.
        if (err instanceof ServiceError) game.queue.unshift(task);
        throw err;
      }
    }
  } catch (err) {
    if (err instanceof ServiceError) haltGame(game, err, err.task || task);
    throw err;
  }
  game.halt = null;
  return game.entries.slice(before);
}

// Votes and night actions are generated at the same time (user, 2026-11-26). Nobody sees a vote
// before the tally or another character's night action before morning, so no prompt in such a
// row shows anything from the others: the answers are the same as one by one, only faster.
// A batch is the run of AI tasks at the front of the queue that may join the first one:
//   - votes: every vote in a row (one vote, or one runoff);
//   - the evening: the Guardian Angel's protection, the Engineer's scan, and the first Wolf task
//     of the night (the lead Wolf's opening line, or the attack itself when only one Wolf is left).
//     The rest of the Wolf talk stays one by one, because each Wolf answers the lines before.
// A batch stops at the player's task: the player acts in their usual place, between batches.
const BATCHED = new Set(['vote', 'night_guard', 'night_check', 'wolf_talk', 'night_kill']);
const WOLF_TASK = new Set(['wolf_talk', 'night_kill']);

function takeBatch(game, first) {
  const batch = [first];
  let wolf = WOLF_TASK.has(first.kind);
  while (game.queue.length) {
    const t = game.queue[0];
    const seat = t.seatId ? getSeat(game, t.seatId) : null;
    if (!seat || !BATCHED.has(t.kind)) break;
    if (!seat.alive) {
      game.queue.shift(); // skipped, as step() skips the tasks of dead seats
      continue;
    }
    if (seat.isPlayer) break;
    if (first.kind === 'vote' ? t.kind !== 'vote' : t.kind === 'vote') break;
    if (WOLF_TASK.has(t.kind)) {
      if (wolf) break;
      wolf = true;
    }
    batch.push(game.queue.shift());
  }
  return batch;
}

// Every task of the batch is asked at once, then the answers are recorded in queue order. If a
// call fails, the answers before it are recorded and the rest go back to the front of the queue;
// answers that did come back are kept on their task, so the retry only asks again where it failed.
async function runBatch(game, tasks) {
  const settled = await Promise.allSettled(tasks.map((t) => t.answer
    ? Promise.resolve(t.answer)
    : aiCall(game, t, t.kind === 'wolf_talk' ? 'wolf_talk' : 'target')));
  const failed = settled.findIndex((r) => r.status === 'rejected');
  const upTo = failed < 0 ? tasks.length : failed;
  for (let i = 0; i < upTo; i++) {
    const t = tasks[i];
    const res = settled[i].value;
    delete t.answer;
    if (t.kind === 'wolf_talk') recordWolfTalk(game, t, res.output, res);
    else applyTarget(game, t, res.output.target, res.output.inner, res);
  }
  if (failed < 0) return;
  const rest = tasks.slice(failed);
  rest.forEach((t, j) => {
    const r = settled[failed + j];
    // Not enumerable, so the game snapshot in the logs does not repeat the call
    if (r.status === 'fulfilled') Object.defineProperty(t, 'answer', { value: r.value, configurable: true, writable: true, enumerable: false });
  });
  game.queue.unshift(...rest);
  const err = settled[failed].reason;
  if (err && typeof err === 'object') err.task = tasks[failed];
  throw err;
}

function haltGame(game, err, task) {
  game.halt = {
    kind: err.kind,
    message: err.message,
    hint: err.hint || SERVICE_HINT[err.kind] || SERVICE_HINT.api, // err.hint: DeepSeek / OpenAI (hintFor in llm.js)
    taskKind: task.kind,
    seatId: task.seatId || null,
    at: new Date().toISOString(),
  };
}

// The human player submits their action
export async function submitPlayer(game, input = {}) {
  if (!game.waiting || !game.pendingTask) throw new Error('It is not your turn');
  const task = game.pendingTask;
  const w = game.waiting;
  const before = game.entries.length;
  const clear = () => {
    game.waiting = null;
    game.pendingTask = null;
  };
  const text = clip(input.text);
  const none = NONE_CLAIM;

  if (w.kind === 'speak') {
    if (!input.skip && !text) throw new Error('Your speech cannot be empty');
    clear();
    recordOpening(game, task, { inner: '', silent: !!input.skip, speech: text, ...none }, null);
  } else if (w.kind === 'confront_turn') {
    if (!input.end && !text) throw new Error('Your line cannot be empty');
    clear();
    afterConfrontTurn(game, task, { inner: '', speech: text || 'I have nothing more to say.', witness: '', end_confrontation: !!input.end, ...none }, null);
  } else if (w.kind === 'testify') {
    if (!input.skip && !text) throw new Error('Your testimony cannot be empty');
    clear();
    recordTestimony(game, task, { inner: '', refuse: !!input.skip, speech: text, ...none }, null);
  } else if (w.kind === 'wolf_talk') {
    if (!text) throw new Error('Say something to your partner');
    const target = String(input.target || '');
    if (!w.options.includes(target)) throw new Error('Choose a valid target to propose');
    clear();
    recordWolfTalk(game, task, { inner: '', speech: text, target }, null);
  } else if (w.kind === 'free_pick') {
    let target = null;
    if (!input.skip) {
      target = String(input.target || '');
      if (!w.options.includes(target)) throw new Error('Invalid target');
    }
    clear();
    freeChoices(game, task.session)[task.seatId] = target;
    addEntry(game, { type: 'system', text: target ? `You decide to go and find ${getSeat(game, target).name}.` : 'You decide to keep to yourself for now.' });
  } else if (w.kind === 'chat') {
    const conv = getChat(game, task.convId);
    const other = otherInChat(conv, task.seatId);
    if (input.end) {
      clear();
      endChat(game, conv, task.seatId);
    } else {
      if (!text) throw new Error('Your message cannot be empty');
      clear();
      conv.lines.push({ seatId: task.seatId, text });
      addEntry(game, { type: 'chat', seatId: task.seatId, target: other, text, convId: conv.id, session: conv.session });
      if (conv.lines.length >= chatMaxLines(game, conv)) endChat(game, conv, null);
      else {
        // The other character answers right away, in the same request
        try {
          await chatLine(game, conv);
        } catch (err) {
          if (err instanceof ServiceError) {
            // Undo the message so the player can send it again once the connection is back
            conv.lines.pop();
            game.entries.pop();
            waitFor(game, task);
            haltGame(game, err, { kind: 'chat_line', seatId: other });
          }
          throw err;
        }
        if (!conv.done) waitFor(game, { kind: 'chat', seatId: task.seatId, convId: conv.id });
      }
    }
  } else {
    const target = String(input.target || '');
    if (!w.options.includes(target)) throw new Error('Invalid target');
    clear();
    applyTarget(game, task, target, '', null);
  }
  game.halt = null;
  return game.entries.slice(before);
}

async function runTask(game, task) {
  switch (task.kind) {
    case 'morning':
      runMorning(game);
      break;
    case 'speak': {
      const res = await aiCall(game, task, 'open');
      recordOpening(game, task, res.output, res);
      break;
    }
    case 'challenge_poll':
      await runChallengePoll(game);
      break;
    case 'no_challenges':
      addEntry(game, { type: 'system', text: 'There are no challenges on Day 1. The vote begins.' });
      startVote(game);
      break;
    case 'challenge_next':
      await runNextChallenge(game);
      break;
    case 'confront_turn': {
      const res = await aiCall(game, task, 'confront');
      afterConfrontTurn(game, task, res.output, res);
      break;
    }
    case 'testify': {
      const res = await aiCall(game, task, 'testify');
      recordTestimony(game, task, res.output, res);
      break;
    }
    case 'confront_end':
      endConfrontation(game, task);
      break;
    case 'free_start':
      addEntry(game, { type: 'system', text: 'Free time. The meeting breaks up, and everyone drifts off around the ship.' });
      break;
    case 'free_session':
      addEntry(game, { type: 'system', text: task.session === 1
        ? 'Late morning. Anyone may go and find one person for a private talk, or keep to themselves.'
        : 'Afternoon. Once more, anyone may go and find one person for a private talk, or keep to themselves.' });
      break;
    case 'free_poll':
      await runFreePoll(game, task.session);
      break;
    case 'free_plan':
      planChats(game, task.session);
      break;
    case 'chat_wave':
      await runChatWave(game, task.convIds);
      break;
    case 'chat_start': {
      // A talk the player takes part in
      const conv = getChat(game, task.convId);
      announceChat(game, conv);
      const first = nextInChat(conv);
      if (getSeat(game, first).isPlayer) waitFor(game, { kind: 'chat', seatId: first, convId: conv.id });
      else game.queue.unshift({ kind: 'chat_line', convId: conv.id });
      break;
    }
    case 'chat_line': {
      const conv = getChat(game, task.convId);
      if (conv.done) break;
      await chatLine(game, conv);
      // Hand over to the player if it is their turn to answer
      const next = nextInChat(conv);
      if (!conv.done && getSeat(game, next).isPlayer) waitFor(game, { kind: 'chat', seatId: next, convId: conv.id });
      break;
    }
    case 'evening_start':
      addEntry(game, { type: 'system', text: 'Evening. The lights dim, and everyone heads back toward their cabins.' });
      break;
    case 'wolf_talk': {
      const res = await aiCall(game, task, 'wolf_talk');
      recordWolfTalk(game, task, res.output, res);
      break;
    }
    case 'vote':
    case 'night_kill':
    case 'night_check':
    case 'night_guard': { // normally run through runBatch (see takeBatch); kept for single tasks
      const res = await aiCall(game, task, 'target');
      applyTarget(game, task, res.output.target, res.output.inner, res);
      break;
    }
    case 'resolve_vote':
      resolveVote(game, task);
      break;
    case 'resolve_night':
      resolveNight(game);
      break;
  }
}

// ───────────────────────── Task queue ─────────────────────────

// Morning meeting: the opening round, then challenge rounds (queued one at a time)
function buildMeetingQueue(game) {
  const alive = aliveSeats(game);
  const offset = (game.day - 1) % alive.length; // a different first speaker each day
  const order = [...alive.slice(offset), ...alive.slice(0, offset)].map((s) => s.id);
  game.meeting = { order, challengers: [], history: [], confront: null, pending: [], roundStarted: 0 };
  for (const id of order) game.queue.push({ kind: 'speak', seatId: id });
  // No challenges on Day 1 (user, 2026-11-26): after the opening round the vote begins.
  game.queue.push({ kind: game.day === 1 ? 'no_challenges' : 'challenge_poll' });
}

function startVote(game) {
  for (const s of aliveSeats(game)) game.queue.push({ kind: 'vote', seatId: s.id });
  game.queue.push({ kind: 'resolve_vote' });
}

// After the vote: free time (two sessions of private talks), then the evening decisions, then night
function buildAfterVoteQueue(game) {
  game.queue.push({ kind: 'free_start' });
  for (const session of [1, 2]) {
    game.queue.push({ kind: 'free_session', session });
    // The player chooses first (dead seats are skipped by step()), then every AI at once
    if (game.playerSeatId) game.queue.push({ kind: 'free_pick', seatId: game.playerSeatId, session });
    game.queue.push({ kind: 'free_poll', session });
    game.queue.push({ kind: 'free_plan', session });
  }
  game.queue.push({ kind: 'evening_start' });
  const alive = aliveSeats(game);
  for (const s of alive) if (ROLES[s.role].nightAction === 'guard') game.queue.push({ kind: 'night_guard', seatId: s.id });
  for (const s of alive) if (ROLES[s.role].nightAction === 'check') game.queue.push({ kind: 'night_check', seatId: s.id });
  // The Wolves talk in secret, then the lead Wolf (rotating each night) has the final say
  const wolves = alive.filter(isWolf);
  if (wolves.length) {
    const lead = wolves[(game.day - 1) % wolves.length];
    const order = [lead, ...wolves.filter((w) => w !== lead)];
    if (wolves.length > 1) for (const w of order) game.queue.push({ kind: 'wolf_talk', seatId: w.id, lead: lead.id });
    game.queue.push({ kind: 'night_kill', seatId: lead.id, lead: lead.id });
  }
  game.queue.push({ kind: 'resolve_night' });
}

function setPhase(game, kind) {
  game.phase = PHASE_OF[kind] || game.phase;
}

// ───────────────────────── Discussion: opening round ─────────────────────────

function recordOpening(game, task, out, res) {
  const seat = getSeat(game, task.seatId);
  if (out.silent) {
    game.speeches.push({ day: game.day, line: `${label(game, seat.id)} stays silent.` });
    addEntry(game, { type: 'pass', seatId: seat.id, text: 'stays silent', inner: out.inner || undefined, ...callMeta(res) });
    return;
  }
  const text = spoken(out.speech);
  const claim = publicClaim(game, seat, out);
  game.speeches.push({ day: game.day, line: `${label(game, seat.id)}: ${text}` });
  addEntry(game, { type: 'speech', seatId: seat.id, text, inner: out.inner || undefined, claim, ...callMeta(res) });
}

// ───────────────────────── Discussion: challenges and confrontations ─────────────────────────

// A challenge round. Everyone who may still challenge today is asked at the same time (in
// parallel) whether they want to challenge, whom, and how strong their evidence is. The requests
// are then queued, strongest evidence first (strong, medium, weak, none); within one level the
// order is drawn at random. They run one by one (runNextChallenge) until the round's queue is
// empty or the day's challenges are used up; then a new round is polled.
const EVIDENCE_RANK = { strong: 3, medium: 2, weak: 1, none: 0 };
const evidenceLevel = (e) => (e in EVIDENCE_RANK ? e : 'none');
const evidenceWords = (e) => (e === 'none' ? 'no evidence' : `${e} evidence`);

async function runChallengePoll(game) {
  const m = game.meeting;
  // The player cannot start challenges yet (only All-AI mode is fully supported for now)
  const eligible = m.order.filter((id) => {
    const s = getSeat(game, id);
    return s.alive && !s.isPlayer && !m.challengers.includes(id);
  });
  if (m.challengers.length >= game.maxChallenges) {
    addEntry(game, { type: 'system', text: `That makes ${m.challengers.length} challenges today, the most allowed. The vote begins.` });
    startVote(game);
    return;
  }
  if (!eligible.length) {
    addEntry(game, { type: 'system', text: 'Everyone who could challenge has already done so today. The vote begins.' });
    startVote(game);
    return;
  }

  const tasks = eligible.map((id) => ({ kind: 'challenge', seatId: id }));
  // Wait for every call to settle; if the API failed for any of them, the whole poll is retried later
  const settled = await Promise.allSettled(tasks.map((t) => aiCall(game, t, 'challenge')));
  const failed = settled.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  const results = settled.map((r) => r.value);

  const requests = [];
  results.forEach((res, i) => {
    const id = eligible[i];
    const out = res.output;
    const wants = out.challenge && getSeat(game, out.target);
    const evidence = evidenceLevel(out.evidence);
    addEntry(game, {
      type: 'pass',
      hidden: true,
      seatId: id,
      target: wants ? out.target : undefined,
      text: wants ? `wants to challenge ${getSeat(game, out.target).name} (${evidenceWords(evidence)})` : 'does not challenge',
      inner: out.inner || undefined,
      ...callMeta(res),
    });
    if (wants) requests.push({ challenger: id, accused: out.target, evidence });
  });

  if (!requests.length) {
    addEntry(game, { type: 'system', text: 'Nobody raises a challenge. The vote begins.' });
    startVote(game);
    return;
  }

  // Strongest evidence first; a random order within each level (seeded, so a game replays the same)
  m.pending = game.rng.shuffle(requests).sort((a, b) => EVIDENCE_RANK[b.evidence] - EVIDENCE_RANK[a.evidence]);
  m.roundStarted = 0;
  addEntry(game, {
    type: 'system',
    hidden: true,
    text: `Challenge order this round: ${m.pending.map((r) => `${getSeat(game, r.challenger).name} → ${getSeat(game, r.accused).name} (${r.evidence})`).join(', ')}`,
  });
  game.queue.push({ kind: 'challenge_next' });
}

// Start the next queued challenge of this round. The first one starts at once. Any later one was
// decided before the earlier confrontations, which may have changed things (the point was already
// answered, a claim came out, a new suspect appeared), so its challenger is asked once more, alone,
// whether to keep it, switch to another target, or drop it.
async function runNextChallenge(game) {
  const m = game.meeting;
  if (m.challengers.length >= game.maxChallenges) {
    for (const r of m.pending) {
      addEntry(game, { type: 'pass', hidden: true, seatId: r.challenger, target: r.accused, text: `wanted to challenge ${getSeat(game, r.accused).name}, but no challenges are left today` });
    }
    m.pending = [];
    addEntry(game, { type: 'system', text: `That makes ${m.challengers.length} challenges today, the most allowed. The vote begins.` });
    startVote(game);
    return;
  }
  const r = m.pending.shift();
  if (!r) {
    // The round is over. If it produced at least one confrontation, ask everyone again.
    if (m.roundStarted > 0) game.queue.push({ kind: 'challenge_poll' });
    else {
      addEntry(game, { type: 'system', text: 'Nobody else wants to challenge. The vote begins.' });
      startVote(game);
    }
    return;
  }
  let chosen = { challenger: r.challenger, accused: r.accused, evidence: r.evidence };
  if (m.roundStarted > 0) {
    const res = await aiCall(game, { kind: 'challenge', seatId: r.challenger, pending: r }, 'challenge');
    const out = res.output;
    const wants = out.challenge && getSeat(game, out.target);
    const evidence = evidenceLevel(out.evidence);
    addEntry(game, {
      type: 'pass',
      hidden: true,
      seatId: r.challenger,
      target: wants ? out.target : undefined,
      text: !wants
        ? `no longer wants to challenge ${getSeat(game, r.accused).name}`
        : out.target === r.accused
          ? `still wants to challenge ${getSeat(game, out.target).name} (${evidenceWords(evidence)})`
          : `now wants to challenge ${getSeat(game, out.target).name} instead of ${getSeat(game, r.accused).name} (${evidenceWords(evidence)})`,
      inner: out.inner || undefined,
      ...callMeta(res),
    });
    if (!wants) {
      game.queue.push({ kind: 'challenge_next' });
      return;
    }
    chosen = { challenger: r.challenger, accused: out.target, evidence };
  }
  m.roundStarted++;
  m.challengers.push(chosen.challenger);
  const c = { id: `x${++game.confrontSeq}`, challenger: chosen.challenger, accused: chosen.accused, evidence: chosen.evidence, round: 1, witnesses: [], lines: [] };
  m.confront = c;
  m.history.push({ challenger: c.challenger, accused: c.accused });
  const C = getSeat(game, c.challenger);
  const A = getSeat(game, c.accused);
  game.speeches.push({ day: game.day, cid: c.id, line: `-- ${label(game, C.id)} challenges ${label(game, A.id)} --` });
  addEntry(game, { type: 'challenge', seatId: C.id, target: A.id, text: `${C.name} challenges ${A.name}!` });
  game.queue.push({ kind: 'confront_turn', seatId: C.id });
}

function afterConfrontTurn(game, task, out, res) {
  const c = game.meeting.confront;
  const seat = getSeat(game, task.seatId);
  const isChallenger = seat.id === c.challenger;
  const text = spoken(out.speech);
  const claim = publicClaim(game, seat, out);
  const witness = out.witness && witnessOptions(game, c, seat).includes(out.witness) ? out.witness : null;
  // Ending needs both sides. A wish to end counts only once both have spoken at least once.
  // If the other side asked to end on their last line, this wish agrees and the confrontation ends;
  // otherwise it is a request, and the other side answers once more and decides.
  const wantsEnd = !!out.end_confrontation && c.lines.length >= 1;
  const asker = c.endRequest && c.endRequest !== seat.id ? c.endRequest : null;
  const ending = wantsEnd && !!asker;
  const request = wantsEnd && !asker;
  c.endRequest = request ? seat.id : null;
  const repeat = isRepeat(c, seat.id, text);

  c.lines.push({ seatId: seat.id, text, endRequest: request || undefined, endAgreed: ending || undefined });
  game.speeches.push({
    day: game.day,
    cid: c.id,
    line: `${label(game, seat.id)} [${isChallenger ? 'challenger' : 'challenged'}]: ${text}${witness ? ` (asks ${label(game, witness)} to testify)` : ''}${request ? ' (asks to end the confrontation)' : ''}${ending ? ' (agrees to end the confrontation)' : ''}`,
  });
  addEntry(game, {
    type: 'speech',
    seatId: seat.id,
    text,
    inner: out.inner || undefined,
    claim,
    cRole: isChallenger ? 'challenger' : 'challenged',
    witness: witness || undefined,
    ending: ending || undefined,
    endRequest: request || undefined,
    ...callMeta(res),
  });

  const next = [];
  if (witness) {
    c.witnesses.push(witness);
    next.push({ kind: 'testify', seatId: witness, requestedBy: seat.id });
  }
  const lastTurn = !isChallenger && c.round >= MAX_CONFRONT_ROUNDS;
  if (ending || repeat || lastTurn) {
    next.push({ kind: 'confront_end', reason: ending ? 'ended' : repeat ? 'repeat' : 'limit', by: seat.id, asker: asker || undefined });
  } else {
    if (!isChallenger) c.round += 1;
    next.push({ kind: 'confront_turn', seatId: isChallenger ? c.accused : c.challenger });
  }
  game.queue.unshift(...next);
}

function recordTestimony(game, task, out, res) {
  const c = game.meeting.confront;
  const seat = getSeat(game, task.seatId);
  if (out.refuse) {
    const text = spoken(out.speech) || 'I would rather not get involved.';
    c.lines.push({ seatId: seat.id, text, witness: 'refused' });
    game.speeches.push({ day: game.day, cid: c.id, line: `${label(game, seat.id)} refuses to testify: ${text}` });
    addEntry(game, { type: 'speech', seatId: seat.id, text, inner: out.inner || undefined, testimony: 'refused', ...callMeta(res) });
    return;
  }
  const text = spoken(out.speech);
  const claim = publicClaim(game, seat, out);
  c.lines.push({ seatId: seat.id, text, witness: 'given' });
  game.speeches.push({ day: game.day, cid: c.id, line: `${label(game, seat.id)} [witness]: ${text}` });
  addEntry(game, { type: 'speech', seatId: seat.id, text, inner: out.inner || undefined, claim, testimony: 'given', ...callMeta(res) });
}

function endConfrontation(game, task) {
  const m = game.meeting;
  const c = m.confront;
  m.confront = null;
  const C = getSeat(game, c.challenger).name;
  const A = getSeat(game, c.accused).name;
  const why = {
    ended: task.asker
      ? `${getSeat(game, task.asker).name} and ${getSeat(game, task.by).name} agree to end the confrontation.`
      : `${getSeat(game, task.by).name} ends the confrontation.`,
    repeat: 'The argument is going in circles, so the confrontation is stopped.',
    limit: `The confrontation has run its ${MAX_CONFRONT_ROUNDS} rounds and is stopped.`,
  }[task.reason];
  m.history[m.history.length - 1].rounds = c.round;
  addEntry(game, { type: 'system', text: `${why} (${C} vs ${A})` });
  game.speeches.push({ day: game.day, cid: c.id, line: `-- The confrontation between ${label(game, c.challenger)} and ${label(game, c.accused)} ends --` });
  game.queue.push({ kind: 'challenge_next' });
}

function witnessOptions(game, c, seat) {
  if (c.witnesses.length >= MAX_WITNESSES) return [];
  return aliveSeats(game)
    .filter((s) => s.id !== seat.id && s.id !== c.challenger && s.id !== c.accused && !c.witnesses.includes(s.id))
    .map((s) => s.id);
}

// Very rough loop detector: the same speaker says almost the same thing again
function isRepeat(c, seatId, text) {
  const words = (t) => {
    const s = String(t).toLowerCase();
    const set = new Set(s.match(/[a-z']+/g) || []);
    // Chinese text: every pair of adjacent characters counts as a word
    for (const run of s.match(/[\u3400-\u9fff]+/g) || []) for (let i = 0; i + 1 < run.length; i++) set.add(run.slice(i, i + 2));
    return set;
  };
  const now = words(text);
  if (now.size < 4) return false;
  return c.lines
    .filter((l) => l.seatId === seatId && !l.witness)
    .some((l) => {
      const prev = words(l.text);
      let same = 0;
      for (const w of now) if (prev.has(w)) same++;
      return same / Math.max(now.size, prev.size) >= 0.8;
    });
}

// ───────────────────────── Resolution ─────────────────────────

// A role claim read from an output, or null. Claimable roles: Engineer and Doctor report a
// result about someone; the Guardian Angel names someone they protected.
function readClaim(game, out) {
  const role = out.claim_role;
  if (!CLAIMABLE.includes(role)) return null;
  // Saying which role you have, without reporting any result
  if (!out.claim_target) return { role, target: null, result: null };
  if (!getSeat(game, out.claim_target)) return null;
  if (role === 'guardian' || role === 'staybehind') return { role, target: out.claim_target, result: null };
  if (!['wolf', 'human'].includes(out.claim_result)) return null;
  return { role, target: out.claim_target, result: out.claim_result };
}

// "that Iggy(iggy) is a Human" / "that Rue(rue), sent to the Cold, was a Wolf" / "that they protected Cass(cass)"
function claimWhat(game, c) {
  if (!c.target) return '';
  if (c.role === 'engineer') return `that ${label(game, c.target)} ${resultText(c.result)}`;
  if (c.role === 'doctor') return `that ${label(game, c.target)}, who was sent to the Cold, ${wasText(c.result)}`;
  if (c.role === 'staybehind') return `that ${label(game, c.target)} is the other Stay-behind`;
  return `that they protected ${label(game, c.target)} at night`;
}

// What a claim says, after "claimed to be": "the Engineer and reported that Iggy(iggy) is a Human",
// "a Stay-behind, together with Rue(rue)", "the Doctor (without reporting any result)"
function claimDesc(game, c, { you = false } = {}) {
  const R = ROLES[c.role].label;
  if (c.role === 'staybehind') return c.target ? `a ${R}, together with ${label(game, c.target)}` : `a ${R} (without naming the other one)`;
  if (!c.target) return `the ${R} (without reporting any result)`;
  const what = claimWhat(game, c);
  return `the ${R} and reported ${you ? what.replace(/^that they /, 'that you ') : what}`;
}

function publicClaim(game, seat, out) {
  const claim = readClaim(game, out);
  if (!claim) return undefined;
  // Repeating a report already made in public adds nothing new to the facts,
  // and neither does naming the role again after having claimed it
  const pub = (game.claims[seat.id] || []).filter((c) => !c.private && c.role === claim.role);
  if (pub.some((c) => c.target === claim.target) || (!claim.target && pub.length)) return claim;
  (game.claims[seat.id] ||= []).push({ day: game.day, ...claim });
  game.facts.push({
    day: game.day,
    text: `Day ${game.day}: ${label(game, seat.id)} claimed to be ${claimDesc(game, claim)}.`,
  });
  return claim;
}

function applyTarget(game, task, target, inner, res) {
  const seat = getSeat(game, task.seatId);
  const t = getSeat(game, target);
  if (task.kind === 'vote') {
    game.votes[seat.id] = target;
    addEntry(game, { type: 'vote', seatId: seat.id, target, text: `${seat.name} → ${t.name}`, inner: inner || undefined, ...callMeta(res) });
  } else if (task.kind === 'night_kill') {
    game.nightKill = target;
    game.wolfKills.push({ day: game.day, target, by: seat.id });
    const wolvesHidden = !aliveSeats(game).some((s) => s.isPlayer && isWolf(s));
    addEntry(game, { type: 'night', hidden: wolvesHidden, seatId: seat.id, target, text: `[Wolf] ${seat.name} decides: the Wolves attack ${t.name}`, inner: inner || undefined, ...callMeta(res) });
  } else if (task.kind === 'night_guard') {
    game.nightGuard = target;
    game.guards.push({ day: game.day, target });
    addEntry(game, { type: 'night', hidden: !seat.isPlayer, seatId: seat.id, target, text: `[Guardian Angel] ${seat.name} protects ${t.name} tonight`, inner: inner || undefined, ...callMeta(res) });
  } else if (task.kind === 'night_check') {
    const result = scanOf(t);
    game.engineerResults.push({ day: game.day, target, result });
    addEntry(game, {
      type: 'night',
      hidden: !seat.isPlayer,
      seatId: seat.id,
      target,
      text: `[Engineer] ${seat.name} investigated ${t.name}: ${result === 'wolf' ? 'a Wolf!' : 'a Human'}`,
      inner: inner || undefined,
      ...callMeta(res),
    });
  }
}

// Secret evening talk between the Wolves before the attack. Only Wolves see it; it is logged.
function recordWolfTalk(game, task, out, res) {
  const seat = getSeat(game, task.seatId);
  const text = spoken(out.speech) || '...';
  const target = getSeat(game, out.target) ? out.target : undefined;
  game.wolfTalks.push({ day: game.day, seatId: seat.id, text, target });
  const wolvesHidden = !aliveSeats(game).some((s) => s.isPlayer && isWolf(s));
  addEntry(game, { type: 'wolf_talk', hidden: wolvesHidden, seatId: seat.id, target, text, inner: out.inner || undefined, ...callMeta(res) });
}

function wolfTalkText(game, seat) {
  const lines = game.wolfTalks.filter((t) => t.day === game.day);
  if (aliveSeats(game).filter(isWolf).length < 2) return '(you are the only living Wolf: there is no secret talk tonight)';
  if (!lines.length) return '(nobody has spoken yet: you speak first)';
  return lines.map((t) => `${t.seatId === seat.id ? 'You' : label(game, t.seatId)}: ${t.text}${t.target ? ` [proposes ${label(game, t.target)}]` : ''}`).join('\n');
}

// Someone is always eliminated, Day 1 included. A tie at the top leads to one runoff vote
// between the tied characters; if the runoff is tied again, one of them is chosen at random.
function resolveVote(game, task) {
  const isRunoff = !!task.runoff;
  const tally = {};
  for (const t of Object.values(game.votes)) tally[t] = (tally[t] || 0) + 1;
  const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  const detail = Object.entries(game.votes).map(([v, t]) => `${getSeat(game, v).name}→${getSeat(game, t).name}`).join(', ');
  game.facts.push({ day: game.day, text: `Day ${game.day} ${isRunoff ? 'runoff votes' : 'votes'}: ${detail}.` });
  game.votes = {};

  const top = sorted.length ? sorted[0][1] : 0;
  const tied = sorted.filter(([, n]) => n === top).map(([id]) => id);
  let out;
  if (tied.length === 1) {
    out = tied[0];
    const s = getSeat(game, out);
    addEntry(game, { type: 'vote_result', target: out, text: `${s.name} is sent to the Cold with ${top} votes.` });
  } else if (!isRunoff) {
    addEntry(game, { type: 'vote_result', text: `The vote is tied between ${joinNames(tied.map((id) => getSeat(game, id).name))}. Everyone votes again, choosing only between them.` });
    game.facts.push({ day: game.day, text: `Day ${game.day}: the vote was tied between ${joinNames(tied.map((id) => label(game, id)))}, so a runoff vote was held.` });
    // Runoff: every living character votes again, then resolve (pushed to the front of the queue)
    const runoffTasks = aliveSeats(game).map((s) => ({ kind: 'vote', seatId: s.id, runoff: tied }));
    game.queue.unshift(...runoffTasks, { kind: 'resolve_vote', runoff: tied });
    return;
  } else {
    out = game.rng.pick(tied);
    const names = joinNames(tied.map((id) => getSeat(game, id).name));
    addEntry(game, { type: 'vote_result', target: out, text: `The runoff is tied again between ${names}. The Cold chooses by lot: ${getSeat(game, out).name} is sent away.` });
  }

  getSeat(game, out).alive = false;
  game.votedOut.push({ day: game.day, target: out });
  game.facts.push({ day: game.day, text: `Day ${game.day}: ${label(game, out)} was voted out and sent to the Cold (eliminated; role not revealed).` });
  if (checkWin(game)) return;
  buildAfterVoteQueue(game);
}

// Night: everyone sleeps. The Wolf's attack is revealed the next morning.
function resolveNight(game) {
  addEntry(game, { type: 'system', text: 'Night. Everyone is asleep, and the corridors go dark.' });
  game.day += 1;
  game.queue.push({ kind: 'morning' });
}

// Morning: everyone gathers, last night's victim is announced, then the meeting starts
function runMorning(game) {
  const victim = game.nightKill;
  const guarded = game.nightGuard;
  game.nightKill = null;
  game.nightGuard = null;
  if (game.day === 1) {
    addEntry(game, { type: 'system', text: `Day 1, morning. The masquerade aboard the Hollow Lantern has just begun, and everyone gathers in the ballroom as the lights flicker... (seed ${game.seed})` });
    addEntry(game, { type: 'system', text: `Roles aboard tonight: ${setupText(game)}. Everyone knows these numbers, but not who has which role.` });
    if (game.playerSeatId) {
      const me = getSeat(game, game.playerSeatId);
      const partners = isWolf(me) ? game.seats.filter((s) => s !== me && isWolf(s)).map((s) => s.name) : [];
      addEntry(game, { type: 'system', text: `You are the ${me.name}. Your role this game: ${ROLES[me.role].label}.${partners.length ? ` Your fellow Wolf: ${joinNames(partners)}.` : ''}` });
    }
    addEntry(game, { type: 'system', text: 'Everyone is here. Nobody has died yet, but someone will still be voted out today.' });
  } else {
    addEntry(game, { type: 'system', text: `Day ${game.day}, morning. Everyone gathers in the ballroom.` });
    const kill = game.wolfKills.find((k) => k.day === game.day - 1);
    const guard = game.guards.find((g) => g.day === game.day - 1);
    if (victim && victim !== guarded) {
      const s = getSeat(game, victim);
      s.alive = false;
      if (kill) kill.outcome = 'died';
      if (guard) guard.outcome = 'someone_died';
      addEntry(game, { type: 'death', target: victim, text: `${s.name} never arrives. Their mask is found lying in the corridor... ${s.name} is dead.` });
      game.facts.push({ day: game.day, text: `Night of Day ${game.day - 1}: ${label(game, victim)} was attacked and killed.` });
    } else {
      if (kill) kill.outcome = 'survived';
      if (guard) guard.outcome = victim ? 'saved' : 'quiet';
      addEntry(game, { type: 'system', text: 'Everyone is here. The night passed quietly: nobody died.' });
      game.facts.push({ day: game.day, text: `Night of Day ${game.day - 1}: nobody was killed. The Wolves did attack someone, but the Guardian Angel had protected that same character, so the attack failed.` });
    }
    // The Doctor examines whoever was sent to the Cold yesterday
    const doc = aliveSeats(game).find((s) => s.role === 'doctor');
    const lv = game.votedOut.find((v) => v.day === game.day - 1);
    if (doc && lv) {
      const t = getSeat(game, lv.target);
      const result = scanOf(t);
      game.doctorResults.push({ day: lv.day, target: t.id, result });
      addEntry(game, { type: 'night', hidden: !doc.isPlayer, seatId: doc.id, target: t.id, text: `[Doctor] ${doc.name} examines ${t.name}, who was sent to the Cold yesterday: ${result === 'wolf' ? 'a Wolf!' : 'a Human'}` });
    }
  }
  if (checkWin(game)) return;
  buildMeetingQueue(game);
}

function checkWin(game) {
  const alive = aliveSeats(game);
  const wolves = alive.filter(isWolf).length;
  const others = alive.length - wolves; // the Traitor counts as a Human here
  let winner = null;
  if (wolves === 0) winner = 'human';
  else if (wolves >= others) winner = 'wolf';
  if (!winner) return false;

  game.winner = winner;
  game.done = true;
  game.phase = 'end';
  game.queue = [];
  const reveal = game.seats.map((s) => `${s.name}: ${ROLES[s.role].label}`).join(', ');
  addEntry(game, {
    type: 'end',
    text: `${winner === 'human' ? 'The Humans win! Every Wolf has been sent to the Cold.' : 'The Wolves win (and the Traitor with them)... the Lantern goes dark.'}  Roles: ${reveal}`,
  });
  return true;
}

// ───────────────────────── Free time: private conversations ─────────────────────────
// Two sessions a day (late morning, afternoon). In each session every living character chooses
// one person to go and find, or nobody; several may choose the same person. Then the talks run.
// Only the two people in a talk know it happened and what was said.

function getChat(game, id) {
  return game.chats.find((c) => c.id === id);
}

function waitFor(game, task) {
  game.pendingTask = task;
  game.waiting = makeWaiting(game, task, getSeat(game, task.seatId));
}

function freeChoices(game, session) {
  return (game.freeChoices[`${game.day}-${session}`] ||= {});
}

const otherInChat = (conv, seatId) => (conv.a === seatId ? conv.with : conv.a);
// Whoever went to find the other speaks first, then they take turns
const nextInChat = (conv) => (conv.lines.length % 2 === 0 ? conv.a : conv.with);
const chatHasPlayer = (game, conv) => !!(getSeat(game, conv.a).isPlayer || getSeat(game, conv.with).isPlayer);
const chatMaxLines = (game, conv) => (chatHasPlayer(game, conv) ? CHAT_MAX_LINES_PLAYER : CHAT_MAX_LINES);

// Every living AI character decides at the same time whom to find (or nobody).
// Choices already made are kept, so a retry after an API failure only asks the rest.
async function runFreePoll(game, session) {
  const choices = freeChoices(game, session);
  const ids = aliveSeats(game).filter((s) => !s.isPlayer && !(s.id in choices)).map((s) => s.id);
  const settled = await Promise.allSettled(ids.map((id) => aiCall(game, { kind: 'free_poll', seatId: id, session }, 'visit')));
  settled.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    const id = ids[i];
    const out = r.value.output;
    const target = out.target && getSeat(game, out.target) ? out.target : null;
    choices[id] = target;
    addEntry(game, {
      type: 'pass',
      hidden: true,
      seatId: id,
      target: target || undefined,
      text: target ? `goes to find ${getSeat(game, target).name}` : 'keeps to themselves',
      inner: out.inner || undefined,
      ...callMeta(r.value),
    });
  });
  const failed = settled.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

// Turn the choices into talks, in speaking order, and group them into waves. Talks in one wave
// share nobody, so they run at the same time. A character in several talks has them one after
// another, in speaking order, and remembers the earlier ones.
function planChats(game, session) {
  const choices = freeChoices(game, session);
  const order = (game.meeting?.order || game.seats.map((s) => s.id)).filter((id) => getSeat(game, id).alive);
  const convs = [];
  for (const id of order) {
    const t = choices[id];
    if (!t || t === id || !getSeat(game, t)?.alive) continue;
    const conv = { id: `t${game.chats.length + 1}`, day: game.day, session, a: id, with: t, lines: [], done: false };
    game.chats.push(conv);
    convs.push(conv);
  }
  if (!convs.length) {
    addEntry(game, { type: 'system', text: `The ${FREE_SESSIONS[session]} passes quietly.` });
    return;
  }
  const lastWave = {};
  const waves = [];
  for (const c of convs) {
    const w = Math.max(lastWave[c.a] ?? -1, lastWave[c.with] ?? -1) + 1;
    (waves[w] ||= []).push(c);
    lastWave[c.a] = lastWave[c.with] = w;
  }
  const tasks = [];
  for (const wave of waves) {
    // At most one talk per wave can involve the player; it runs step by step
    const mine = wave.find((c) => chatHasPlayer(game, c));
    if (mine) tasks.push({ kind: 'chat_start', convId: mine.id });
    const ai = wave.filter((c) => c !== mine);
    if (ai.length) tasks.push({ kind: 'chat_wave', convIds: ai.map((c) => c.id) });
  }
  game.queue.unshift(...tasks);
}

// Entries of a talk between two AIs are hidden (they show with "Show truth") and are held back
// until the talk is over, so talks running at the same time do not interleave in the log
function chatEntry(game, conv, e) {
  const entry = { ...e, convId: conv.id, session: conv.session };
  if (chatHasPlayer(game, conv)) addEntry(game, entry);
  else (conv.log ||= []).push({ ...entry, hidden: true });
}

function announceChat(game, conv) {
  if (conv.announced) return;
  conv.announced = true;
  const A = getSeat(game, conv.a);
  const B = getSeat(game, conv.with);
  const text = A.isPlayer ? `You find ${B.name} and pull them aside for a private talk.`
    : B.isPlayer ? `${A.name} comes to find you for a private talk.`
      : `${A.name} finds ${B.name} for a private talk.`;
  chatEntry(game, conv, { type: 'system', text });
}

function endChat(game, conv) {
  if (conv.done) return;
  conv.done = true;
  const A = getSeat(game, conv.a);
  const B = getSeat(game, conv.with);
  const me = A.isPlayer ? A : B.isPlayer ? B : null;
  chatEntry(game, conv, { type: 'system', text: me ? `You and ${(me === A ? B : A).name} part ways.` : `${A.name} and ${B.name} part ways.` });
  for (const e of conv.log || []) addEntry(game, e);
  delete conv.log;
}

// One AI line in a talk: whoever's turn it is speaks
async function chatLine(game, conv) {
  announceChat(game, conv);
  const speaker = getSeat(game, nextInChat(conv));
  const other = otherInChat(conv, speaker.id);
  const res = await aiCall(game, { kind: 'chat_line', seatId: speaker.id, convId: conv.id }, 'chat');
  const out = res.output;
  const text = spoken(out.speech);
  conv.lines.push({ seatId: speaker.id, text });

  // A claim made in private is remembered (and must stay consistent), but it is not a public fact
  const claim = readClaim(game, out) || undefined;
  if (claim) {
    const mine = (game.claims[speaker.id] ||= []);
    const same = mine.some((c) => c.private && c.to === other && c.role === claim.role && c.target === claim.target);
    if (!same) mine.push({ day: game.day, ...claim, private: true, to: other });
  }
  chatEntry(game, conv, { type: 'chat', seatId: speaker.id, target: other, text, inner: out.inner || undefined, claim, ...callMeta(res) });
  const canEnd = !chatHasPlayer(game, conv) || conv.lines.length >= CHAT_MIN_LINES_PLAYER;
  if ((out.end_confrontation && canEnd) || conv.lines.length >= chatMaxLines(game, conv)) endChat(game, conv);
}

// The talks of one wave between AI characters, all at the same time. Lines already said are
// kept, so a retry after an API failure carries on where each talk stopped.
async function runChatWave(game, convIds) {
  const convs = convIds.map((id) => getChat(game, id)).filter((c) => !c.done);
  const settled = await Promise.allSettled(convs.map(async (conv) => {
    while (!conv.done) await chatLine(game, conv);
  }));
  const failed = settled.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

// ───────────────────────── AI calls + validation ─────────────────────────

const FB = (game) => tr(game, '(validation failed, fallback used)', '（校验失败，使用了备用回答）');
const FALLBACKS = {
  open: (game) => ({ inner: FB(game), silent: true, speech: '' }),
  speak: (game) => ({ inner: FB(game), speech: tr(game, '...(stays silent for a moment) I want to hear what the rest of you think.', '……（沉默了一会儿）我想听听其他人怎么看。') }),
  challenge: (game) => ({ inner: FB(game), challenge: false, target: '', evidence: 'none' }),
  confront: (game) => ({ inner: FB(game), speech: tr(game, 'I have said what I needed to say.', '该说的我已经说了。'), witness: '', end_confrontation: true }),
  testify: (game) => ({ inner: FB(game), refuse: true, speech: tr(game, 'I would rather not get involved.', '我不想卷进来。') }),
  visit: (game) => ({ inner: FB(game), target: '' }),
  chat: (game) => ({ inner: FB(game), speech: tr(game, 'I should get going. Let us talk again later.', '我该走了，回头再聊。'), end_confrontation: true }),
};

// Dice for a random fallback, drawn from the seed and the call itself (who, what, the prompt) instead of
// game.rng. In a batch the answers come back in any order, and a draw on game.rng there would shift every
// later roll of the game with that order; this way the same seed and the same answers roll the same
// (game-ui's time rewind relies on it).
function callDice(game, key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return createRng((game.seed ^ h) >>> 0);
}

async function aiCall(game, task, schema) {
  const seat = getSeat(game, task.seatId);
  const systemBlocks = buildSystemBlocks(game, seat);
  const record = { id: `c${++game.callSeq}`, seatId: seat.id, kind: task.kind, attempts: [], fallback: false };
  game.calls[record.id] = record;

  // The speech log is the same for every attempt; only the task part (with feedback) changes
  const logBlocks = speechLogBlocks(game);
  const cachedText = logBlocks.map((b) => b.text).join('');
  let feedback = '';
  let output = null;
  let styleOnly = null; // an answer whose only problem was a borrowed signature word
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const taskText = (logBlocks.length === 1 ? '(The speech log is empty: nobody has spoken yet.)\n' : '')
      + `\n[YOUR TASK NOW] You are ${seat.name} (${seat.id}). Think and speak as ${seat.name}, in the first person.${game.lang === 'zh' ? ' Write every text field in Simplified Chinese, the inner thought included.' : ''}\n` + buildTaskPrompt(game, task, seat, feedback) + '\n';
    const t0 = Date.now();
    let res;
    try {
      // game.callModel (not enumerable, so never in the logs) lets game-ui answer a call from an earlier
      // timeline after the player rewinds time (game-ui/server/timeline.js); the prompt never says so.
      res = await (game.callModel || callModel)({
        provider: game.provider,
        systemBlocks,
        userBlocks: [...logBlocks, { text: taskText, cache: false }],
        effort: game.effort,
        mock: () => mockOutput(game, task, seat),
      });
    } catch (err) {
      if (!(err instanceof ServiceError)) throw err;
      // Not a bad answer: the API could not be used. No retry with feedback, no fallback.
      addUsage(game, null);
      record.serviceError = err.kind;
      record.attempts.push({
        systemBlocks,
        user: cachedText + taskText,
        userCachedChars: cachedText.length,
        userLogBlocks: logBlocks.length,
        rawText: '',
        output: null,
        usage: null,
        stopReason: 'error',
        error: `${err.kind}: ${err.message}`,
        violations: [],
        ms: Date.now() - t0,
      });
      throw err;
    }
    addUsage(game, res.usage);

    if (res.output && game.lang === 'zh') normalizeIds(game, res.output);
    const violations = res.output ? validateOutput(game, task, seat, schema, res.output) : [res.error || 'No output was returned.'];
    record.attempts.push({
      systemBlocks,
      user: cachedText + taskText,
      userCachedChars: cachedText.length,
      userLogBlocks: logBlocks.length,
      rawText: res.rawText,
      output: res.output,
      usage: res.usage,
      stopReason: res.stopReason,
      error: res.error,
      violations,
      ms: res.ms,
    });

    if (!violations.length) {
      output = res.output;
      break;
    }
    if (!styleOnly && violations.every((x) => x.startsWith(STYLE))) styleOnly = res.output;
    feedback = `\n\nWARNING: your previous answer had problems. Fix them and answer again:\n${violations.map((v) => '- ' + v).join('\n')}`;
  }

  if (!output && styleOnly) output = styleOnly;
  const req = !output && schema === 'open' && task.kind === 'speak' ? requiredClaim(game, seat) : null;
  if (req) {
    // The plan's claim is required, so the fallback makes it
    record.fallback = true;
    const res = req.role === 'doctor' ? helpfulResult(game, seat, req.target) : 'none';
    output = {
      ...EMPTY_OUTPUT,
      inner: tr(game, '(validation failed, fallback used: the planned claim)', '（校验失败，使用了备用回答：计划中的跳身份）'),
      speech: game.lang === 'zh'
        ? mockClaimLine(game, { claim_role: req.role, claim_target: req.role === 'engineer' ? '' : req.target, claim_result: res })
        : req.role === 'engineer'
          ? 'I am the Engineer. I will tell you what I find.'
          : req.role === 'staybehind'
            ? `${getSeat(game, req.target).name} and I are the Stay-behinds, so I know they are a Human.`
            : `I am the Doctor. ${getSeat(game, req.target).name}, whom we sent to the Cold, was ${res === 'wolf' ? 'a Wolf' : 'a Human'}.`,
      claim_role: req.role,
      claim_target: req.target || '',
      claim_result: res,
    };
  }
  const cc = !output && schema === 'confront' ? requiredCounterClaim(game, task, seat) : null;
  if (cc) {
    // The counter-claim is required, so the fallback makes it, with the first scan result if there is one
    record.fallback = true;
    const r = game.engineerResults[0];
    const names = joinNames(cc.fakes.map((id) => getSeat(game, id).name));
    output = {
      ...EMPTY_OUTPUT,
      inner: tr(game, '(validation failed, fallback used: the required counter-claim)', '（校验失败，使用了备用回答：必须的对跳）'),
      speech: tr(game,
        `I am the real Engineer, and ${names} ${cc.fakes.length === 1 ? 'is' : 'are'} lying. ${r ? `I scanned ${getSeat(game, r.target).name}: ${r.result === 'wolf' ? 'a Wolf' : 'a Human'}.` : 'I have not scanned anyone yet, but I will.'}`,
        `我才是真正的工程师，${cc.fakes.map((id) => getSeat(game, id).name).join('、')}在撒谎。${r ? `我扫描了${getSeat(game, r.target).name}：${resultZh(r.result)}。` : '我还没有扫描过任何人，但我会去扫描。'}`),
      claim_role: 'engineer',
      claim_target: r ? r.target : '',
      claim_result: r ? r.result : 'none',
    };
  }
  if (!output) {
    record.fallback = true;
    output = {
      ...EMPTY_OUTPUT,
      ...(schema === 'target' || schema === 'wolf_talk'
        ? { inner: tr(game, '(validation failed, random choice used)', '（校验失败，随机选择）'), speech: schema === 'wolf_talk' ? tr(game, 'Let us not waste time. I have a name in mind.', '别浪费时间了，我心里已经有人选了。') : '', target: callDice(game, `${seat.id}|${task.kind}|${record.attempts[record.attempts.length - 1]?.user || ''}`).pick(targetOptions(game, { ...task, kind: schema === 'wolf_talk' ? 'night_kill' : task.kind }, seat)) }
        : FALLBACKS[schema](game)),
    };
  }
  return { output, record };
}

function validateOutput(game, task, seat, schema, o) {
  switch (schema) {
    case 'target':
      return validateTarget(game, task, seat, o.target);
    case 'wolf_talk': {
      const v = String(o.speech || '').trim() ? styleViolations(game, seat, o.speech) : ['speech must not be empty.'];
      return v.concat(validateTarget(game, { ...task, kind: 'night_kill' }, seat, o.target));
    }
    case 'open': {
      const req = task.kind === 'speak' ? requiredClaim(game, seat) : null;
      if (req) {
        const L = ROLES[req.role].label;
        const v = o.silent ? ['Your bold plan requires you to speak in this opening round.'] : validateSpeech(game, seat, o);
        if (o.claim_role !== req.role) v.push(req.real
          ? 'Your plan is to claim to be the Engineer in this speech, on Day 1. Say it, and set claim_role "engineer" (no target and no result on Day 1). If someone has already claimed Engineer, say that they are lying.'
          : req.role === 'engineer'
          ? 'Your bold plan requires you to claim to be the Engineer in this speech: nobody has claimed Engineer yet. Say it, and set claim_role "engineer" (no target and no result on Day 1).'
          : req.role === 'staybehind'
            ? `Your bold plan requires you to claim in this speech that you and ${getSeat(game, req.target).name} are the two Stay-behinds: nobody has claimed to be a Stay-behind yet. Say it, and set claim_role "staybehind" and claim_target "${req.target}".`
            : `Your bold plan requires you to claim to be the Doctor in this speech, with a result for ${getSeat(game, req.target).name}: set claim_role "doctor", claim_target "${req.target}" and claim_result.`);
        else if (req.target && o.claim_target !== req.target) v.push(req.role === 'staybehind'
          ? `Name your packmate ${getSeat(game, req.target).name} as the other Stay-behind (claim_target "${req.target}").`
          : `Report your Doctor result for ${getSeat(game, req.target).name} (claim_target "${req.target}").`);
        return v;
      }
      return o.silent ? [] : validateSpeech(game, seat, o);
    }
    case 'speak':
      return validateSpeech(game, seat, o);
    case 'chat':
      return validateSpeech(game, seat, o);
    case 'visit':
      return o.target ? validateTarget(game, { ...task, kind: 'free_pick' }, seat, o.target) : [];
    case 'testify':
      return validateSpeech(game, seat, o, { allowEmpty: !!o.refuse });
    case 'challenge': {
      if (!o.challenge) return [];
      const t = getSeat(game, o.target);
      if (!t) return [`target "${o.target}" is not a valid character id.`];
      if (t.id === seat.id) return ['You cannot challenge yourself.'];
      if (!t.alive) return [`${t.name} has already been eliminated and cannot be challenged.`];
      return [];
    }
    case 'confront': {
      const v = validateSpeech(game, seat, o);
      const cc = requiredCounterClaim(game, task, seat);
      if (cc && o.claim_role !== 'engineer') v.push(counterClaimText(game, cc));
      else if (cc && cc.results.length && !cc.results.includes(o.claim_target)) v.push(`Report one of your scan results with the claim: claim_target must be one of ${cc.results.join(', ')}, with its true claim_result.`);
      if (o.witness) {
        const c = game.meeting.confront;
        const opts = witnessOptions(game, c, seat);
        const t = getSeat(game, o.witness);
        if (!opts.includes(o.witness)) {
          if (c.witnesses.length >= MAX_WITNESSES) v.push('No more witnesses can be called in this confrontation. Set witness to an empty string.');
          else if (!t) v.push(`witness "${o.witness}" is not a valid character id.`);
          else v.push(`${t.name} cannot be called as a witness. Options: ${opts.join(', ') || 'none'}, or an empty string.`);
        }
      }
      return v;
    }
  }
  return [];
}

// zh games: a model sometimes writes a character's Chinese name, or "name(id)", where an id belongs.
// Map those back to the id before validation, so a right answer is not thrown away.
function normalizeIds(game, out) {
  for (const k of ['target', 'witness', 'claim_target']) {
    const v = typeof out[k] === 'string' ? out[k].trim() : '';
    if (!v || getSeat(game, v)) continue;
    const m = v.match(/[(（]\s*([a-z]+)\s*[)）]\s*$/);
    const s = (m && getSeat(game, m[1])) || game.seats.find((x) => x.name === v || x.name_zh === v);
    if (s) out[k] = s.id;
  }
}

// Another character's signature words ("signature" in characters.json) must not turn up in this
// character's speech. A soft check: if the retries run out on it alone, the answer is still used.
const STYLE = 'Speech style: ';
const escapeRegExp = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function styleViolations(game, seat, speech) {
  const v = [];
  for (const s of game.seats) {
    if (s.id === seat.id) continue;
    for (const w of s.signature || []) {
      // (\b only works next to Latin letters, so a Chinese catchphrase is matched anywhere)
      const re = /^[\x00-\x7f]+$/.test(w) ? new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i') : new RegExp(escapeRegExp(w), 'i');
      if (re.test(speech || '')) v.push(`${STYLE}"${w}" is ${s.name}'s signature word, not yours. Say it in your own words, without "${w}", even when you talk to or about ${s.name}.`);
    }
  }
  return v;
}

function validateSpeech(game, seat, o, { allowEmpty = false } = {}) {
  const v = styleViolations(game, seat, o.speech);
  if (!allowEmpty && !String(o.speech || '').trim()) v.push('speech must not be empty.');
  v.push(...validateClaim(game, seat, o));
  // In public a Wolf never gives itself away; in a private talk it may choose to (for example to its partner)
  return v;
}

// Keeps every claim, true or false, consistent with the game and with what this character said before.
// Lies are allowed for some roles, but they must be lies that could be true.
function validateClaim(game, seat, o) {
  const role = o.claim_role;
  if (!role || role === 'none') return [];
  if (!CLAIMABLE.includes(role)) return [`claim_role must be "none", "engineer", "doctor", "guardian" or "staybehind".`];
  const R = ROLES[seat.role];
  const L = ROLES[role].label;
  const v = [];
  if (!game.setup[role]) return [`There is no ${L} in this game, so nobody can claim to be one.`];
  if (!R.claims.includes(role)) {
    v.push(R.claims.length ? `You are the ${R.label}. You can only claim your own role.` : `As ${R.label} you cannot claim to be the ${L}.`);
    return v;
  }
  const mine = game.claims[seat.id] || [];
  const other = mine.find((c) => c.role !== role);
  if (other) v.push(`You already claimed to be the ${ROLES[other.role].label}. You cannot now claim to be the ${L} as well.`);
  // Only naming the role, with no result: nothing more to check
  if (!o.claim_target) return v;
  const t = getSeat(game, o.claim_target);
  if (!t) return [...v, `claim_target "${o.claim_target}" is not a valid character id.`];
  if (t.id === seat.id) return [...v, `You cannot report on yourself.`];
  if (role === 'staybehind') {
    const named = mine.find((c) => c.role === 'staybehind' && c.target);
    if (named && named.target !== t.id) v.push(`You already named ${getSeat(game, named.target).name} as the other Stay-behind. You cannot change your partner.`);
    if (seat.role === 'staybehind') {
      const partner = game.seats.find((s) => s.role === 'staybehind' && s.id !== seat.id);
      if (partner && partner.id !== t.id) v.push(`Your fellow Stay-behind is ${partner.name}, not ${t.name}. A real Stay-behind always names the real partner.`);
    }
    return v;
  }
  if (role !== 'guardian' && !['wolf', 'human'].includes(o.claim_result)) v.push(`When claim_role is "${role}", claim_result must be "wolf" or "human".`);
  const prev = mine.find((c) => c.role === role && c.target === t.id);
  const nights = game.day - 1; // evenings that have passed before today's
  const distinct = new Set(mine.filter((c) => c.role === role && c.target).map((c) => c.target));

  if (role === 'engineer') {
    if (isWolf(seat) && isWolf(t) && o.claim_result === 'wolf' && !prev) v.push(`${t.name} is your packmate: calling them "a Wolf" hurts your own pack. Report a result that helps the Wolves.`);
    if (prev && prev.result !== o.claim_result) v.push(`You already reported that ${t.name} ${resultText(prev.result)}. You cannot change your story.`);
    if (!prev && distinct.size + 1 > nights) v.push(nights ? `Only ${nights} evening${nights > 1 ? 's have' : ' has'} passed, so an Engineer can have investigated at most ${nights} character${nights > 1 ? 's' : ''}, and you have already reported ${distinct.size}.` : 'It is Day 1: no investigation has happened yet, so there is no Engineer result to report.');
    if (seat.role === 'engineer') {
      const r = game.engineerResults.find((x) => x.target === t.id);
      if (!r) v.push(`You have not investigated ${t.name}, so you cannot report a result for ${t.name}.`);
      else if (r.result !== o.claim_result) v.push(`Your real result is that ${t.name} ${resultText(r.result)}. The Engineer must report truthfully.`);
    }
  } else if (role === 'doctor') {
    const vo = game.votedOut.find((x) => x.target === t.id && x.day < game.day);
    if (!vo) v.push(`${t.name} was not sent to the Cold on an earlier day, so a Doctor cannot have examined them. The Doctor only examines characters voted out on earlier days.`);
    if (prev && prev.result !== o.claim_result) v.push(`You already reported that ${t.name} ${wasText(prev.result)}. You cannot change your story.`);
    if (seat.role === 'doctor' && vo) {
      const r = game.doctorResults.find((x) => x.target === t.id);
      if (!r) v.push(`You have not examined ${t.name} yet.`);
      else if (r.result !== o.claim_result) v.push(`Your real result is that ${t.name} ${wasText(r.result)}. The Doctor must report truthfully.`);
    }
  } else if (role === 'guardian') {
    if (!prev && distinct.size + 1 > nights) v.push(nights ? `Only ${nights} night${nights > 1 ? 's have' : ' has'} passed, so a Guardian Angel can have protected at most ${nights} character${nights > 1 ? 's' : ''}, and you have already named ${distinct.size}.` : 'It is Day 1: nobody has been protected yet.');
    if (seat.role === 'guardian' && !game.guards.some((g) => g.target === t.id)) v.push(`You have never protected ${t.name}. The Guardian Angel must report truthfully.`);
  }
  return v;
}

function validateTarget(game, task, seat, target) {
  const options = targetOptions(game, task, seat);
  if (options.includes(target)) return [];
  const t = getSeat(game, target);
  if (!t) return [`target "${target}" is not a valid character id. Options: ${options.join(', ')}.`];
  if (t.id === seat.id) return ['You cannot choose yourself.'];
  if (!t.alive) return [`${t.name} has already been eliminated and cannot be chosen.`];
  if (task.kind === 'night_kill' && isWolf(t)) return ['You cannot attack a Wolf: Wolves never attack each other.'];
  if (task.kind === 'night_guard' && t.id === seat.id) return ['You cannot protect yourself.'];
  if (task.kind === 'night_check') return [`You have already investigated ${t.name}. Choose someone you have not investigated yet.`];
  if (task.kind === 'vote' && game.day === 1 && t.isPlayer) return [`Nobody may vote for ${t.name} on Day 1. Vote for someone else.`];
  if (task.kind === 'vote' && task.runoff) return [`This is a runoff vote. You must vote for one of: ${options.join(', ')}.`];
  return [`Invalid target. Options: ${options.join(', ')}.`];
}

function targetOptions(game, task, seat) {
  let opts = aliveSeats(game).filter((s) => s.id !== seat.id);
  if (task.kind === 'vote' && task.runoff) opts = opts.filter((s) => task.runoff.includes(s.id));
  // Nobody may vote for the player on Day 1 (user, 2026-11-26). rules.md says so ({{day1VoteRule}}).
  if (task.kind === 'vote' && game.day === 1) opts = opts.filter((s) => !s.isPlayer);
  if (task.kind === 'night_kill' || task.kind === 'wolf_talk') opts = opts.filter((s) => !isWolf(s));
  if (task.kind === 'night_check') {
    const unchecked = opts.filter((s) => !game.engineerResults.some((r) => r.target === s.id));
    if (unchecked.length) opts = unchecked;
  }
  return opts.map((s) => s.id);
}

// ───────────────────────── Prompt building (information isolation) ─────────────────────────

// Prompt layout, from most to least stable (prompt caching is a prefix match):
//   [schema]          one JSON schema for every call (llm.js), rendered first by the API
//   system block 1    general rules: identical for every character        -> cache breakpoint
//   system block 2    character card + secret role: fixed for the game    -> cache breakpoint
//   user blocks       the public speech log, one block per segment, append-only -> breakpoint on the last
//   user last block   the task: situation, private knowledge, instructions (changes every call, not cached)
// Each character's next call reads its previous call's cache entry and only pays for the new segments.
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'];
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Variables for rules.md: the same for every character in a game, so the block still caches across them
function rulesVars(game) {
  const W = game.setup.wolf;
  const summaries = {};
  for (const line of loadText('roles_public.md').split(/\r?\n/)) {
    const m = line.match(/^(\w+):\s*(.+)$/);
    if (m && !line.startsWith('#')) summaries[m[1]] = m[2].trim();
  }
  return {
    maxChallenges: game.maxChallenges,
    playerCount: game.seats.length,
    playerWord: NUMBER_WORDS[game.seats.length] || String(game.seats.length),
    wolfCount: W,
    wolvesHiding: W === 1 ? 'One Wolf is hiding' : `${capital(NUMBER_WORDS[W] || String(W))} Wolves are hiding`,
    setupText: setupText(game),
    roleList: Object.entries(game.setup).filter(([, n]) => n > 0)
      .map(([role, n]) => `- ${ROLES[role].label} (${n}): ${summaries[role] || ''}`).join('\n'),
    // Nobody may vote for the player on Day 1 (user, 2026-11-26); empty when nobody plays
    day1VoteRule: game.playerSeatId
      ? ` On Day 1, nobody may vote for ${label(game, game.playerSeatId)}: every Day-1 vote, the runoff included, must go to someone else. From Day 2 on, ${label(game, game.playerSeatId)} can be voted for like anyone else.`
      : '',
  };
}

// Variables for role_*.md: they depend on the setup only (the card stays fixed for the game)
function roleVars(game, seat) {
  const W = game.setup.wolf;
  const pair = game.setup.staybehind > 0;
  return {
    packIntro: W === 1
      ? 'You are the only Wolf in this game: you have no pack, and you hunt alone.'
      : W === 2
        ? 'There are 2 Wolves: you and one packmate. You know each other; your packmate is listed under what you privately know.'
        : `There are ${W} Wolves: you and ${W - 1} packmates, your pack. You all know each other; your packmates are listed under what you privately know.`,
    pairNote: !pair ? ''
      : seat.role === 'wolf'
        ? '\n- There is one pair of Stay-behinds: two Humans who know each other for certain, with no other ability. Attacking them gains you little, so spend your attacks on the ability holders; a revealed pair mostly matters because it leaves fewer places for you to hide, so cast doubt on it when you can. You can also pose as a Stay-behind pair together with a packmate, or claim to be one to cast doubt on the real pair. A fake pair works like a fake Engineer: claim it on Day 1 if no one has claimed to be a Stay-behind yet. If a pair has already claimed, a second pair that appears later usually reads as the copy, so either contest it that same day or drop it. The real Stay-behinds will know you are lying and will say so, so be ready to call them the fake pair.'
        : '\n- Fake-claim Stay-behind and name someone you believe is a Wolf as your partner: it vouches for them and casts doubt on the real pair, and the Wolves will know it was you. The real Stay-behinds will know it is a lie and say so, and the one you named may deny it, so use it when that doubt helps the Wolves more than it costs you.',
  };
}

function buildSystemBlocks(game, seat) {
  const roster = game.seats.map((s) => `- ${s.id}: ${s.name} (${s.title})`).join('\n');
  const role = ROLES[seat.role];
  const notMine = game.seats.filter((s) => s.id !== seat.id && s.signature?.length)
    .map((s) => s.signature.map((w) => `"${w}" (${s.name})`).join(', '));
  const card = render(loadText('character.md'), {
    ...seat,
    notYours: notMine.length ? `Signature words of other characters, never yours: ${notMine.join(', ')}. Never use them, not even when you talk to that character, quote them or tease them.` : '',
    roster,
    roleLabel: role.label,
    roleBrief: render(loadText(role.promptFile), roleVars(game, seat)).trim(),
  });
  return [
    { text: render(loadText('rules.md'), rulesVars(game)).trim() + (game.lang === 'zh' ? '\n\n' + LANG_ZH : ''), cache: true },
    { text: card.trim(), cache: true },
  ];
}

const TASK_FILES = {
  speak: 'task_speak.md',
  challenge: 'task_challenge.md',
  confront_turn: 'task_confront.md',
  testify: 'task_testify.md',
  vote: 'task_vote.md',
  night_kill: 'task_night_kill.md',
  night_check: 'task_night_check.md',
  night_guard: 'task_night_guard.md',
  wolf_talk: 'task_wolf_talk.md',
  chat_line: 'task_chat.md',
  free_poll: 'task_free_visit.md',
};

function buildTaskPrompt(game, task, seat, feedback) {
  const conv = task.convId ? getChat(game, task.convId) : null;
  const c = ['confront_turn', 'testify'].includes(task.kind) ? game.meeting?.confront : null;
  const runoffNote = task.kind === 'vote' && task.runoff
    ? `\n\nRUNOFF: the first vote today was tied between ${joinNames(task.runoff.map((id) => label(game, id)))}. Someone must be sent to the Cold, so you may only vote for one of them${task.runoff.includes(seat.id) ? ' (other than yourself)' : ''}.`
    : '';
  const isChallenger = c && seat.id === c.challenger;
  const other = c ? (isChallenger ? c.accused : c.challenger) : null;
  const wOpts = c && task.kind === 'confront_turn' ? witnessOptions(game, c, seat) : [];
  const cc = requiredCounterClaim(game, task, seat);
  const counterNote = cc ? `RULE FOR THIS ANSWER: ${counterClaimText(game, cc)}` : '';

  return render(loadText(TASK_FILES[task.kind]), {
    day: game.day,
    name: seat.name,
    alive: aliveSeats(game).map((s) => `- ${s.id}: ${s.name}${s.id === seat.id ? ' (you)' : ''}`).join('\n'),
    publicFacts: [statusLine(game), ...game.facts.map((f) => '- ' + f.text)].join('\n'),
    // The secret role first, apart from the ship position, so that no one takes "Captain" for a role.
    privateKnowledge: `Your secret role: ${ROLES[seat.role].label}${seat.role === 'crew' ? ' (a Human with no special ability)' : ''}. Your position on the ship (${seat.title}) is only your job aboard, never your role.\n`
      + privateKnowledge(game, seat, { excludeConv: conv?.id }),
    ownClaims: ownClaims(game, seat),
    runoffNote,
    // free time: whom to find, and private talks
    sessionName: FREE_SESSIONS[conv ? conv.session : task.session] || '',
    talksToday: talksTodayText(game, seat, conv),
    partner: conv ? label(game, otherInChat(conv, seat.id)) : '',
    partnerName: conv ? getSeat(game, otherInChat(conv, seat.id)).name : '',
    chatSituation: conv
      ? (conv.a === seat.id
        ? `You went to find ${label(game, conv.with)} for a private talk.`
        : `${label(game, conv.a)} came to find you for a private talk.`)
      : '',
    chatTurn: conv
      ? (!conv.lines.length
        ? `You speak first: say why you came, or what you want from ${getSeat(game, conv.with).name}.`
        : `This is line ${conv.lines.length + 1} of at most ${chatMaxLines(game, conv)} in this talk.${chatHasPlayer(game, conv) && conv.lines.length + 1 < CHAT_MIN_LINES_PLAYER ? ` The talk goes on after your line, and ${getSeat(game, otherInChat(conv, seat.id)).name} will answer, so do not say goodbye yet.` : ''}`)
      : '',
    conversation: conv ? conversationText(game, conv, seat) : '',
    // challenges
    challengesToday: challengesToday(game),
    maxChallenges: game.maxChallenges,
    challengesLeft: game.meeting ? Math.max(0, game.maxChallenges - game.meeting.challengers.length) : game.maxChallenges,
    pendingNote: task.kind === 'challenge' && task.pending
      ? `\n\n[YOUR WAITING CHALLENGE]\nAt the start of this challenge round you asked to challenge ${label(game, task.pending.accused)} (you rated your evidence: ${task.pending.evidence}). Other challenges went first, and the public speech log shows what was said since. Only you are deciding now. Keep your challenge, challenge someone else instead, or pass if it no longer makes sense, for example because your point was already raised and answered.`
      : '',
    challenger: c ? label(game, c.challenger) : '',
    accused: c ? label(game, c.accused) : '',
    side: c ? `${label(game, seat.id)}, ${isChallenger ? 'the challenger' : seat.id === c.accused ? 'the one being challenged' : 'a witness'}` : '',
    otherName: other ? getSeat(game, other).name : '',
    round: c ? c.round : '',
    maxRounds: MAX_CONFRONT_ROUNDS,
    sideGuide: isChallenger
      ? 'As the challenger, press your point: ask direct questions, point out contradictions, and ask for explanations.'
      : `As the one being challenged, answer the accusation: defend yourself and explain, or turn the question back on the challenger if you have a good reason.${counterNote ? `\n\n${counterNote}` : ''}`,
    witnessOptions: wOpts.length ? wOpts.map((id) => label(game, id)).join(', ') : '(none: no more witnesses can be called)',
    endNote: c && task.kind === 'confront_turn' && c.endRequest && c.endRequest === other
      ? `\n\n${getSeat(game, other).name} has asked to end the confrontation. Answer their last line, then decide. If you agree, set end_confrontation to true: your line closes the confrontation and nobody answers it, so do not raise anything new in it. If you still have something to say, or a question that needs an answer, set it to false and the confrontation goes on.`
      : '',
    requester: task.requestedBy ? label(game, task.requestedBy) : '',
    confrontation: c ? confrontationText(game, c, seat) : '',
    // evening (Wolves)
    wolfTalk: ['wolf_talk', 'night_kill'].includes(task.kind) ? wolfTalkText(game, seat) : '',
    leadNote: task.kind === 'wolf_talk'
      ? (task.lead === seat.id ? 'You speak first tonight, and you will make the final decision after the rest of your pack answers.' : `${label(game, task.lead)} leads tonight and will make the final decision after hearing the pack.`)
      : '',
    packNote: task.kind === 'night_kill'
      ? (aliveSeats(game).filter(isWolf).length < 2 ? 'You are the only living Wolf: the decision is yours alone.' : 'Take your pack\'s views into account, but the decision is yours.')
      : '',
    feedback,
  }).trim().replace(/ in English\b/g, game.lang === 'zh' ? ' in Simplified Chinese' : ' in English');
}

// "2 Wolves, 1 Traitor, 1 Engineer, 1 Doctor, 1 Guardian Angel, 2 Stay-behinds and 2 Crew"
function setupText(game) {
  return joinNames(Object.entries(game.setup).filter(([, n]) => n > 0).map(([role, n]) => `${n} ${roleName(role, n)}`));
}

// The Wolves know there is a Traitor but not who. Because they know exactly who
// the Wolves are, any scan or exam report that gets a Wolf/Human wrong is a lie
// they can see through. List those for them (public claims, and private ones
// told to this Wolf in free time).
function traitorClues(game, seat) {
  const others = game.seats.filter((s) => !isWolf(s)).length;
  const lines = [`There is exactly one Traitor among the other ${others} characters (it may already be dead). You are not told who it is.`];
  const lies = [];
  for (const s of game.seats) {
    if (isWolf(s)) continue;
    for (const c of game.claims[s.id] || []) {
      if (c.private && c.to !== seat.id) continue;
      if (c.role === 'staybehind') {
        // A Wolf can never be a Stay-behind, so naming one as the partner is a lie
        const t = getSeat(game, c.target);
        if (t && isWolf(t)) lies.push(`- Day ${c.day}: ${label(game, s.id)} ${c.private ? 'privately told you they are' : 'claimed to be'} ${claimDesc(game, c)}, but ${t.name} is a Wolf, so this is a lie. Crew never fake this claim, so ${s.name} is almost certainly the Traitor.`);
        continue;
      }
      if (c.role !== 'engineer' && c.role !== 'doctor') continue;
      const t = getSeat(game, c.target);
      if (!t || (c.result === 'wolf') === isWolf(t)) continue;
      const truth = isWolf(t) ? `${t.name} is a Wolf` : `${t.name} is not a Wolf`;
      lies.push(`- Day ${c.day}: ${label(game, s.id)} ${c.private ? 'privately told you they are' : 'claimed to be'} the ${ROLES[c.role].label} and reported ${claimWhat(game, c)}, but ${truth}.`);
    }
  }
  if (lies.length) {
    lines.push('Claims you know are false (so the speaker is not what they claim; most likely the Traitor, or a Crew member bluffing). Never reveal that you know this:');
    lines.push(...lies);
  }
  return lines;
}

// A Stay-behind knows the other one for certain, so every other Stay-behind claim is a lie
function stayBehindKnowledge(game, seat) {
  const partner = game.seats.find((s) => s.role === 'staybehind' && s.id !== seat.id);
  const lines = [];
  if (!partner) return ['You are a Stay-behind, but your partner is not in this game.'];
  lines.push(partner.alive
    ? `Your fellow Stay-behind is ${label(game, partner.id)}. You know for certain that ${partner.name} is a Human, and ${partner.name} knows the same about you. Nobody else knows this unless one of you says so.`
    : `Your fellow Stay-behind ${label(game, partner.id)} is gone, but you still know for certain that ${partner.name} was a Human. The two of you were the Stay-behind pair, and that does not change now that ${partner.name} is gone.`);
  const lies = [];
  for (const s of game.seats) {
    if (s.id === seat.id || s.id === partner.id) continue;
    for (const c of game.claims[s.id] || []) {
      if (c.role !== 'staybehind' || (c.private && c.to !== seat.id)) continue;
      lies.push(`- Day ${c.day}: ${label(game, s.id)} ${c.private ? 'privately told you they are' : 'claimed to be'} ${claimDesc(game, c)}. That is a lie: the Stay-behinds are you and ${partner.name}. Only the Wolves and the Traitor fake this claim.`);
    }
  }
  if (lies.length) lines.push('Stay-behind claims you know are false:', ...lies);
  return lines;
}

// ───────────────────────── Bold plans for the Wolf team ─────────────────────────
// Left to themselves, the AI Wolves and Traitor almost never fake a claim, and fake claims are what
// make the game fun. So at the start the AI Traitor, and often one AI Wolf, is handed a bold plan
// (fake-claim a role by a given day, act as a decoy, or lie low and strike late). It shows in their private knowledge, and in
// their Wolf partner's, until it is carried out or too late. A player in those roles gets no plan.
// Uses its own random stream, so the role assignment for a seed stays the same.
const PLAN_CHANCE = { traitor: 0.8, wolf: 0.6, engineer: 0.4 };
const PLAN_KINDS = {
  // Weighted by what each fake claim earned the Wolf side in rounds 12-13 (user, 2026-11-25): a fake
  // Engineer won 8 of 11 games; a Wolf's fake Doctor was caught 7 times in 12, each time costing a Wolf;
  // the Traitor's fake Doctor costs the Wolves nothing even when caught; a fake pair almost never fires.
  // The Traitor's lie-low and decoy plans were dropped (user, 2026-11-25): in rounds 12-14 the 8 lurkers
  // never made a claim and only 1 of 4 decoys drew a vote. Their weight went to the two fake claims.
  traitor: [['engineer', 0.55], ['doctor', 0.45]],
  wolf: [['engineer', 0.7], ['doctor', 0.3]],
  // with a Stay-behind pair in the game and at least two Wolves, two Wolves may pose as the pair
  wolfWithPair: [['engineer', 0.65], ['doctor', 0.25], ['staybehind', 0.1]],
};
export const PLAN_LABEL = { engineer: 'fake-claim Engineer', doctor: 'fake-claim Doctor', decoy: 'act like a Wolf to draw votes off the Wolves', lurk: 'lie low, then strike at the key moment', staybehind: 'pose as the Stay-behind pair', reveal: 'claim Engineer (real)' };
// The role a plan claims: the real Engineer's 'reveal' plan claims Engineer
const planRole = (p) => (p.kind === 'reveal' ? 'engineer' : p.kind);
// "fake-claim Engineer by Day 2", "lie low, then strike at the key moment"
export function planDesc(p) {
  return `${PLAN_LABEL[p.kind] || p.kind}${p.day ? ` on Day ${p.day}` : ''}`;
}

function assignPlans(seats, seed, setup) {
  const r = createRng((seed ^ 0x5bd1e995) >>> 0);
  const weighted = (list) => {
    let x = r.next();
    for (const [k, w] of list) if ((x -= w) < 0) return k;
    return list[list.length - 1][0];
  };
  // A fake Engineer claims on Day 1 (only if nobody has claimed Engineer first); a fake Doctor on Day 2,
  // the first morning a Doctor can report. A fake Stay-behind pair claims on Day 1, like a fake Engineer.
  const dayFor = (kind) => (kind === 'doctor' ? 2 : 1);
  const plans = {};
  const traitor = seats.find((s) => s.role === 'traitor' && !s.isPlayer);
  if (traitor && r.next() < PLAN_CHANCE.traitor) {
    const kind = weighted(PLAN_KINDS.traitor);
    plans[traitor.id] = { kind, day: kind === 'decoy' || kind === 'lurk' ? null : dayFor(kind) };
  }
  const wolves = seats.filter((s) => s.role === 'wolf' && !s.isPlayer);
  if (wolves.length && r.next() < PLAN_CHANCE.wolf) {
    const pair = setup.staybehind > 0 && seats.filter((s) => s.role === 'wolf').length >= 2;
    // Never two fake Doctor plans in one game: if the Traitor plans to fake the Doctor, the Wolf plan is something else
    let list = pair ? PLAN_KINDS.wolfWithPair : PLAN_KINDS.wolf;
    if (traitor && plans[traitor.id]?.kind === 'doctor') {
      const rest = list.filter(([k]) => k !== 'doctor');
      const sum = rest.reduce((n, [, w]) => n + w, 0);
      list = rest.map(([k, w]) => [k, w / sum]);
    }
    const kind = weighted(list);
    const w = r.pick(wolves);
    plans[w.id] = { kind, day: dayFor(kind) };
    // The fake pair: the planner names a packmate (the player too, if the player is a Wolf)
    if (kind === 'staybehind') plans[w.id].partner = r.pick(seats.filter((s) => s.role === 'wolf' && s.id !== w.id)).id;
  }
  // The real Engineer sometimes claims on Day 1 too, so that a Day-1 Engineer claim is really
  // ambiguous (the rules tell everyone that a real Engineer may do this)
  const engineer = seats.find((s) => s.role === 'engineer' && !s.isPlayer);
  if (engineer && r.next() < PLAN_CHANCE.engineer) plans[engineer.id] = { kind: 'reveal', day: 1 };
  return plans;
}

// Where a fake Engineer / Doctor / Stay-behind plan stands:
//   'done'      the planner has publicly claimed the role
//   'off'       the planner claimed another role, (Engineer) someone else claimed Engineer first,
//               or (Stay-behind) the packmate to be named is gone
//   'contested' (Stay-behind, on its day) another pair claimed first: contesting it today or dropping
//               the plan is now the planner's own choice
//   'expired'   its day has passed without the claim
//   'pending'   otherwise
function planState(game, id, p) {
  const pub = (sid) => (game.claims[sid] || []).filter((c) => !c.private);
  const role = planRole(p);
  if (pub(id).some((c) => c.role === role)) return 'done';
  // Any claim of another role, even in private, rules the plan out: nobody may switch roles
  if ((game.claims[id] || []).some((c) => c.role !== role)) return 'off';
  if (p.kind === 'engineer' && game.seats.some((s) => s.id !== id && pub(s.id).some((c) => c.role === 'engineer'))) return 'off';
  if (p.kind === 'staybehind') {
    if (!getSeat(game, p.partner)?.alive) return 'off';
    if (game.seats.some((s) => s.id !== id && s.id !== p.partner && pub(s.id).some((c) => c.role === 'staybehind'))) return game.day <= p.day ? 'contested' : 'expired';
  }
  if (game.day > p.day) return 'expired';
  return 'pending';
}

// The claim a bold plan requires in this character's opening-round speech today, or null.
// Fake Engineer: Day 1, as long as nobody has claimed Engineer yet. Fake Stay-behind pair: Day 1, naming
// the packmate, as long as no other pair has claimed yet. Fake Doctor: Day 2, with a result for whoever
// was sent to the Cold on Day 1, even if someone already claimed Doctor.
function requiredClaim(game, seat) {
  const p = game.plans?.[seat.id];
  if (!p || seat.isPlayer || !seat.alive || !['engineer', 'doctor', 'staybehind', 'reveal'].includes(p.kind)) return null;
  if (game.day !== p.day || planState(game, seat.id, p) !== 'pending' || !game.setup[planRole(p)]) return null;
  if (p.kind === 'reveal') return { role: 'engineer', real: true };
  if (p.kind === 'engineer') return { role: 'engineer' };
  if (p.kind === 'staybehind') return { role: 'staybehind', target: p.partner };
  const vo = game.votedOut.find((v) => v.day === p.day - 1);
  return vo ? { role: 'doctor', target: vo.target } : null;
}

// The real Engineer has not claimed in public, someone else has, and now the real Engineer is the one
// being challenged (user, 2026-11-25): the answer must counter-claim, with a scan result if there is one.
// Waiting for a first scan before counter-claiming is a fair play, so nothing forces a claim before this.
function requiredCounterClaim(game, task, seat) {
  if (task.kind !== 'confront_turn' || seat.isPlayer || !seat.alive || seat.role !== 'engineer' || !game.setup.engineer) return null;
  const c = game.meeting?.confront;
  if (!c || c.accused !== seat.id) return null;
  const pubEng = (id) => (game.claims[id] || []).some((x) => !x.private && x.role === 'engineer');
  if (pubEng(seat.id)) return null;
  const fakes = game.seats.filter((s) => s.id !== seat.id && pubEng(s.id)).map((s) => s.id);
  if (!fakes.length) return null;
  return { fakes, results: game.engineerResults.map((r) => r.target) };
}

function counterClaimText(game, req) {
  const names = joinNames(req.fakes.map((id) => getSeat(game, id).name));
  const one = req.fakes.length === 1;
  return `You are the real Engineer, ${names} ${one ? 'has' : 'have'} claimed your role, and now you are the one being challenged. In this answer you counter-claim: say that you are the Engineer and that ${names} ${one ? 'is' : 'are'} lying, and set claim_role "engineer"${req.results.length ? `, with claim_target and claim_result for one of your scans (${joinNames(req.results.map((id) => getSeat(game, id).name), 'or')})${req.results.length > 1 ? '. Name your other results in the speech too' : ''}` : ' (no target and no result: you have not scanned anyone yet)'}. Going to the Cold in silence would leave the lie standing for good.`;
}

// A report that helps the Wolf team when the model fails to give one (fallback only)
function helpfulResult(game, seat, targetId) {
  const t = getSeat(game, targetId);
  if (isWolf(seat)) return isWolf(t) ? 'human' : 'wolf';
  return 'wolf';
}

// The plan text for this character, or [] once the plan is done with
const PLAN_HEAD = 'YOUR BOLD PLAN (you decided on it before the game began; carry it out unless it would clearly ruin your team):';
function planLines(game, seat) {
  const out = [];
  const p = game.plans?.[seat.id];
  const pubClaims = (id) => (game.claims[id] || []).filter((c) => !c.private);
  const mine = pubClaims(seat.id);
  const wolf = isWolf(seat);
  if (p && p.kind === 'decoy') {
    if (game.day <= 4) {
      out.push(PLAN_HEAD,
        '- Be the decoy: keep the votes off the Wolves by drawing them onto yourself. Act a little like a Wolf when it shields one: be evasive, and defend the characters you believe are Wolves.',
        '- When someone you think is a Wolf is about to be sent to the Cold, step in front of them: argue for yourself as the target, and you may even "confess" to being a Wolf to take the vote. Any scan shows you as a Human, so an Engineer who scans you will look like a liar.',
        '- Being sent to the Cold yourself costs your team little: a day\'s vote spent on you is a vote not spent on a Wolf, and one fewer Human-side character is alive.');
    }
  } else if (p && p.kind === 'lurk') {
    if (!mine.length) {
      out.push(PLAN_HEAD,
        '- Lie low, then strike. For now, play an ordinary Crew member: say a little each day without committing to anything, make no role claim yet, and work out who the Wolves are from whom they protect, whom they push and how they vote.',
        '- Save one decisive move for the moment it can swing the game: when someone you believe is a Wolf is about to be sent to the Cold, or when the Wolf team is one vote from winning. Then strike: fake-claim Engineer or Doctor with a result that saves that Wolf or sinks a Human, or give the testimony that turns the vote.',
        '- Before then, let the Wolves recognize you if you safely can, for example with a hint in private to someone you believe is a Wolf, so that they do not attack you by mistake.');
    } else {
      out.push('YOUR BOLD PLAN: you lay low and have now made your move with a role claim. Keep the story consistent, and use it to protect the Wolves.');
    }
  } else if (p && p.kind === 'staybehind') {
    const mate = getSeat(game, p.partner);
    const state = planState(game, seat.id, p);
    if (state === 'done') {
      out.push(`YOUR BOLD PLAN: you carried it out and publicly claimed that you and ${mate.name} are the two Stay-behinds. Keep vouching for ${mate.name}, never vote for ${mate.name}, and defend the claim when challenged. If the real Stay-behinds speak up, call them the fake pair.`);
    } else if (state === 'pending') {
      out.push(PLAN_HEAD,
        `- Pose as the Stay-behind pair together with your packmate ${label(game, mate.id)}. Claim it in your opening-round speech today: say that you and ${mate.name} are the two Stay-behinds (claim_role "staybehind", claim_target "${mate.id}"). This is required, as long as nobody has claimed to be a Stay-behind before you speak. If someone does before your turn, you will be told, and then the choice is yours. ${mate.name} knows the plan and will confirm it.`,
        `- Claiming first matters: when two pairs claim, the Humans tend to believe the pair that spoke first and to read the later one as the copy.`,
        `- From then on, vouch for each other and never vote for each other. Anyone the two of you agree on will look clean to the Humans.`,
        `- If the real Stay-behinds then call you liars, hold firm and say that they are the fake pair: the Humans cannot see which pair is real.`);
    } else if (state === 'contested') {
      const first = game.seats.filter((s) => s.id !== seat.id && s.id !== mate.id && pubClaims(s.id).some((c) => c.role === 'staybehind'));
      out.push(`YOUR BOLD PLAN HAS CHANGED: ${joinNames(first.map((s) => label(game, s.id)))} already claimed to be ${first.length > 1 ? 'the Stay-behinds' : 'a Stay-behind'} before you spoke. A second pair that claims later usually reads as the copy, so the Humans tend to believe the first one. The choice is yours now, and only for today:`,
        `- Contest it today: say that you and ${mate.name} are the real Stay-behinds and that they are lying (claim_role "staybehind", claim_target "${mate.id}"). ${mate.name} will back you. This splits the Humans' trust, but they will test both pairs hard.`,
        `- Or drop the plan and play on as an ordinary guest, never claiming to be a Stay-behind.`,
        `- Decide in your inner thought by whom it helps: whether the doubt it casts on the first pair is worth the attention it draws to you and ${mate.name}.`);
    }
  } else if (p && p.kind === 'reveal') {
    if (planState(game, seat.id, p) === 'pending' && game.day === p.day) {
      const fake = game.seats.find((s) => s.id !== seat.id && pubClaims(s.id).some((c) => c.role === 'engineer'));
      out.push('YOUR PLAN (you decided on it before the game began):',
        '- Claim to be the Engineer in your opening-round speech today (claim_role "engineer", with no target and no result: your first scan is tonight). This is required.',
        fake
          ? `- ${label(game, fake.id)} has already claimed to be the Engineer, so they are lying: say so plainly. A counter-claim on Day 1 splits the Humans now, but it stops the lie from standing unchallenged.`
          : '- Claiming first takes the role before a fake can: a planned fake does not claim a role that someone already holds. Everyone knows that a real Engineer may claim on Day 1.',
        '- The cost is that the Wolves learn who you are and may attack you at night. From Day 2 on, report each scan result truthfully.');
    }
  } else if (p) {
    const L = ROLES[p.kind].label;
    const state = planState(game, seat.id, p);
    const help = wolf
      ? (p.kind === 'engineer'
        ? 'Before you report, decide in your inner thought whom to name and which word helps your pack. Good reports: "a Human" about a packmate who is under suspicion, to clear them; "a Wolf" about a Human who is dangerous to you, such as a believable Engineer, Doctor or Guardian Angel, or someone close to the truth. Avoid naming the one you think is the Traitor as "a Wolf", and avoid accusing someone the Humans already know is not a Wolf, because that exposes the lie.'
        : 'Before you report, decide in your inner thought which word helps your pack. If the one sent to the Cold was a Human, calling them "a Wolf" makes the Humans think a Wolf is gone and relax. If they were your packmate, "a Human" makes the Humans doubt their own vote, while "a Wolf" is the truth and buys you trust. Choose what helps the pack most right now.')
      : (p.kind === 'engineer'
        ? 'Before you report, decide in your inner thought whom to name and which word helps the Wolves. Good reports: "a Human" about someone you believe is a Wolf, to protect them (the Wolves will see it and may recognize you); "a Wolf" about someone you are fairly sure is a Human, best one who threatens your Wolf guesses. Never call someone you suspect is a Wolf "a Wolf", and avoid accusing someone the Humans already know is not a Wolf, because that exposes the lie. Be careful with a role claim that already helps the Wolves, such as a Doctor who said the one sent to the Cold was "a Wolf": it may be a Wolf\'s own fake, so naming that claimer "a Wolf" may sink a Wolf.'
        : 'Before you report, decide in your inner thought which word helps the Wolves. If you believe the one sent to the Cold was a Human, calling them "a Wolf" makes the Humans think a Wolf is gone and stop looking. If you believe they were a Wolf, calling them "a Human" makes the Humans doubt their own vote and turn on each other.');
    if (state === 'done') {
      out.push(`YOUR BOLD PLAN: you carried it out and publicly claimed to be the ${L}. Keep the story alive and consistent, and defend it when challenged.`);
      if (p.kind === 'engineer') out.push(`- Each day, report one new invented scan result (one per evening that has passed) and never change an earlier one. Every result must help the Wolves; none may be random.`, `- ${help}`);
      else out.push(`- Each morning after a vote, report an invented result for whoever was sent to the Cold the day before, and never change an earlier one. Every result must help the Wolves; none may be random.`, `- ${help}`);
    } else if (state === 'off' && p.kind === 'engineer' && game.day === p.day) {
      const first = game.seats.find((s) => s.id !== seat.id && pubClaims(s.id).some((c) => c.role === 'engineer'));
      if (first) out.push(`YOUR BOLD PLAN IS OFF: you meant to fake-claim the Engineer today, but ${label(game, first.id)} has already claimed it. Do not claim Engineer yourself: ${wolf ? (isWolf(first) ? `${first.name} is your packmate, and two claims from your pack would expose you both` : `${first.name} is either the real Engineer or the Traitor making the same move, and a second claim from the Wolf team would collide with it`) : `${first.name} is either the real Engineer or a Wolf making the same move, and a second claim from the Wolf team would collide with it`}. Play on as your role suggests, and judge the claim by whom it helps.`);
    } else if (state === 'pending' && game.day <= p.day) {
      out.push(PLAN_HEAD);
      if (p.kind === 'engineer') {
        out.push(game.day === p.day
          ? '- Claim to be the Engineer in your opening-round speech today (claim_role "engineer", with no target and no result: no scan has happened yet on Day 1). This is required, as long as nobody has claimed Engineer before you speak. If someone does claim it before your turn, you will be told, and you do not claim it.'
          : `- Claim to be the Engineer in your opening-round speech on Day ${p.day}, as long as nobody has claimed Engineer before you.`,
        '- From Day 2 on, report one invented scan result per evening that has passed, and keep the story consistent.',
        `- ${help}`);
      } else {
        const vo = game.votedOut.find((v) => v.day === p.day - 1);
        out.push(game.day === p.day
          ? `- Claim to be the Doctor in your opening-round speech today, and report an invented result for ${vo ? label(game, vo.target) : 'whoever was sent to the Cold yesterday'}, who was sent to the Cold yesterday (claim_role "doctor", claim_target, claim_result). This is required, even if someone has already claimed Doctor: then say that you are the real Doctor and that they are lying.`
          : `- On Day ${p.day}, claim to be the Doctor in your opening-round speech and report an invented result for whoever is sent to the Cold on Day ${p.day - 1}. Claim it even if someone else claims Doctor first; then say that they are lying.`,
        '- From then on, report a result each morning after a vote, and keep the story consistent.',
        `- ${help}`);
      }
    }
  }
  if (wolf) {
    for (const [id, q] of Object.entries(game.plans || {})) {
      const s = getSeat(game, id);
      if (id === seat.id || !s || !isWolf(s) || !s.alive) continue;
      const claimed = pubClaims(id).some((c) => c.role === q.kind);
      if (q.kind === 'staybehind') {
        const st = planState(game, id, q);
        if (q.partner !== seat.id) {
          if (claimed || st === 'pending' || st === 'contested') out.push(`Your pack's plan: ${s.name} ${claimed ? 'claims' : 'means to claim'} to be a Stay-behind together with ${getSeat(game, q.partner).name}. Back the story up.`);
          continue;
        }
        const confirmed = mine.some((c) => c.role === 'staybehind');
        if (confirmed) out.push(`Your pack's plan: you and ${s.name} both claim to be the two Stay-behinds. Keep vouching for each other and never vote for each other.`);
        else if (claimed) out.push(`Your pack's plan: ${s.name} has publicly claimed that the two of you are the Stay-behinds. Confirm it the next time you speak: say that you and ${s.name} are the Stay-behinds (claim_role "staybehind", claim_target "${s.id}").`);
        else if (st === 'pending') out.push(`Your pack's plan: you agreed before the game that ${s.name} will claim, in their opening-round speech on Day ${q.day}, that the two of you are the Stay-behinds, unless someone else claims to be a Stay-behind first. Do not claim it before ${s.name} does. When ${s.name} claims, confirm it at once (claim_role "staybehind", claim_target "${s.id}"), and from then on vouch for each other.`);
        else if (st === 'contested') out.push(`Your pack's plan: ${s.name} meant to claim that the two of you are the Stay-behinds, but another pair claimed first. ${s.name} may still contest it today, or drop the plan. Follow ${s.name}'s lead: confirm only if ${s.name} claims, and do not claim it on your own.`);
        continue;
      }
      const st = planState(game, id, q);
      if (st === 'done') out.push(`Your pack's plan: ${s.name} is making a fake ${ROLES[q.kind].label} claim. Back it up when it helps, but not so hard that you look linked.`);
      else if (st === 'pending') out.push(`Your pack's plan: you agreed before the game that ${s.name} will fake-claim the ${ROLES[q.kind].label} on Day ${q.day}${q.kind === 'engineer' ? ', unless someone claims Engineer first' : ', even if someone else claims Doctor'}. Do not claim that role yourself. Back the claim up, but not so hard that you look linked.`);
    }
  }
  return out;
}

// What only this character knows. withChats=false is used for the player's own sidebar,
// where private conversations are already visible in the log.
function privateKnowledge(game, seat, { withChats = true, excludeConv = null } = {}) {
  const lines = [];
  if (seat.role === 'wolf') {
    const partners = game.seats.filter((s) => s !== seat && isWolf(s));
    if (!partners.length) lines.push('You are the only Wolf in this game. You have no packmate: you hunt alone.');
    for (const p of partners) lines.push(p.alive ? `${label(game, p.id)} is a fellow Wolf, one of your pack. You know each other; nobody else knows any of you.` : `Your fellow Wolf ${label(game, p.id)} has been eliminated.`);
    if (partners.length && partners.every((p) => !p.alive)) lines.push('You are the last Wolf.');
    for (const k of game.wolfKills) {
      const who = k.by === seat.id ? 'you chose to attack' : `${getSeat(game, k.by).name} chose to attack`;
      const how = k.outcome === 'died' ? `; ${getSeat(game, k.target).name} died` : k.outcome === 'survived' ? `, but ${getSeat(game, k.target).name} survived: someone must have protected them` : '';
      lines.push(`- Night of Day ${k.day}: ${who} ${label(game, k.target)}${how}`);
    }
    lines.push(...traitorClues(game, seat));
  } else if (seat.role === 'traitor') {
    lines.push('You are the Traitor: a Human who secretly serves the Wolves. You do not know who the Wolves are, and they do not know you. The Engineer and the Doctor would see you as a Human.');
  } else if (seat.role === 'engineer') {
    if (!game.engineerResults.length) lines.push('You have not investigated anyone yet.');
    for (const r of game.engineerResults) lines.push(`- Evening of Day ${r.day}: you investigated ${label(game, r.target)}, who ${resultText(r.result)}`);
  } else if (seat.role === 'doctor') {
    if (!game.doctorResults.length) lines.push('You have not examined anyone yet. Each morning you examine whoever was sent to the Cold the day before.');
    for (const r of game.doctorResults) lines.push(`- Morning after Day ${r.day}: you examined ${label(game, r.target)}, who was sent to the Cold on Day ${r.day} and ${wasText(r.result)}`);
  } else if (seat.role === 'guardian') {
    if (!game.guards.length) lines.push('You have not protected anyone yet.');
    for (const g of game.guards) {
      const how = g.outcome === 'saved' ? `. Nobody died that night, so the Wolves must have attacked ${getSeat(game, g.target).name} and you saved them (this proves ${getSeat(game, g.target).name} is not a Wolf, though they could still be the Traitor)` : g.outcome === 'someone_died' ? '. Someone else was killed that night: the Wolves simply attacked another character. Your protection still worked for the one you protected; this is not a failure and says nothing against you' : '';
      lines.push(`- Evening of Day ${g.day}: you protected ${label(game, g.target)}${how}`);
    }
  } else if (seat.role === 'staybehind') {
    lines.push(...stayBehindKnowledge(game, seat));
  } else {
    lines.push('You have no extra information.');
  }
  const plan = planLines(game, seat);
  if (plan.length) lines.push('', ...plan);

  if (withChats) {
    const mine = game.chats.filter((c) => c.id !== excludeConv && c.lines.length && (c.a === seat.id || c.with === seat.id));
    if (mine.length) {
      lines.push('', 'Private conversations you have had (only you and the other person know what was said):');
      for (const c of mine) {
        const other = otherInChat(c, seat.id);
        lines.push(`- Day ${c.day}, ${FREE_SESSIONS[c.session] || 'free time'}, ${c.a === seat.id ? `you went to find ${label(game, other)}` : `${label(game, other)} came to find you`}:`);
        lines.push(conversationText(game, c, seat).split('\n').map((l) => '    ' + l).join('\n'));
      }
    }
  }
  return lines.join('\n');
}

// First line of the public facts: who is alive, and what that tells everyone
function statusLine(game) {
  const W = game.setup.wolf;
  const alive = aliveSeats(game);
  const name = (id) => getSeat(game, id).name;
  const cold = game.votedOut.map((v) => v.target);
  const killed = game.wolfKills.filter((k) => k.outcome === 'died').map((k) => k.target);
  const out = [];

  out.push(`- Now: Day ${game.day}. ${alive.length} of ${game.seats.length} characters are alive. `
    + (cold.length ? `Sent to the Cold: ${joinNames(cold.map(name))} (roles not revealed). ` : 'Nobody has been sent to the Cold yet. ')
    + (killed.length ? `Killed at night: ${joinNames(killed.map(name))} (so never Wolves, since Wolves do not attack each other; one of them could still have been the Traitor).` : 'Nobody has been killed at night yet.'));

  // Counting Wolves from what has been said in public (reports can be lies, so this stays conditional)
  const reported = new Map(); // character sent to the Cold -> who reported them as a Wolf
  for (const s of game.seats) {
    for (const c of game.claims[s.id] || []) {
      if (c.private || !c.target || c.result !== 'wolf' || !cold.includes(c.target)) continue;
      if (!reported.has(c.target)) reported.set(c.target, []);
      reported.get(c.target).push(`${s.name} as ${ROLES[c.role].label}`);
    }
  }
  const wolfReports = [...reported].map(([t, by]) => `${name(t)} (by ${by.join(' and ')})`);
  const k = reported.size;
  const wolves = (n) => `${n} ${n === 1 ? 'Wolf' : 'Wolves'}`;
  if (W === 1) {
    out.push('- Wolf count: there was 1 Wolf at the start, and the game ends as soon as it is gone. The game is not over, so the Wolf is still alive'
      + (k ? `. So every report that someone sent to the Cold was a Wolf is false: ${joinNames(wolfReports)}.` : '.'));
  } else {
    out.push(`- Wolf count: there were ${W} Wolves at the start, and the game ends as soon as none are left. The game is not over, so 1 to ${W} Wolves are alive now. `
      + (!k
        ? `Nobody sent to the Cold has been reported as a Wolf, so as far as anyone has said, ${W === 2 ? 'both' : `all ${W}`} may still be alive.`
        : `Characters sent to the Cold and publicly reported as a Wolf: ${joinNames(wolfReports)}. Each one who really was a Wolf leaves one fewer. `
          + (k < W
            ? `If ${k === 1 ? 'that report is' : 'all of these reports are'} true, ${wolves(W - k)} ${W - k === 1 ? 'is' : 'are'} still alive.`
            : `The game is not over, so at most ${W - 1} of these ${k} characters can really have been Wolves.`)));
  }

  // Who has claimed which role in public, and whether anyone contests it
  const parts = CLAIMABLE.filter((role) => game.setup[role] > 0).map((role) => {
    const who = game.seats.filter((s) => (game.claims[s.id] || []).some((c) => !c.private && c.role === role));
    const label = ROLES[role].label;
    if (!who.length) return `${label}: nobody`;
    const real = game.setup[role];
    const partnerOf = (s) => (game.claims[s.id] || []).find((c) => !c.private && c.role === role && c.target)?.target;
    const names = joinNames(who.map((s) => s.name + (s.alive ? '' : ' (gone)') + (role === 'staybehind' && partnerOf(s) ? `, naming ${name(partnerOf(s))}` : '')));
    if (role === 'staybehind') {
      return who.length <= real
        ? `${roleName(role, real)}: ${names} (${who.length === 1 ? 'nobody else claims it' : 'nobody else claims it; a real pair names each other'})`
        : `${roleName(role, real)}: ${names} (${who.length} claimers: only ${real} can be real, and the real ones name each other)`;
    }
    return who.length === 1
      ? `${label}: ${names} (nobody else claims it)`
      : `${label}: ${names} (${who.length} claimers: only one can be real)`;
  });
  out.push(`- Role claims so far: ${parts.join('; ')}.`);
  return out.join('\n');
}

// Whom this character has already had a private talk with today
function talksTodayText(game, seat, current) {
  const mine = game.chats.filter((c) => c.day === game.day && c !== current && c.lines.length && (c.a === seat.id || c.with === seat.id));
  if (!mine.length) return '(none yet)';
  return mine.map((c) => `- ${FREE_SESSIONS[c.session]}: with ${label(game, otherInChat(c, seat.id))} (${c.a === seat.id ? 'you went to find them' : 'they came to find you'})`).join('\n');
}

function conversationText(game, conv, seat) {
  if (!conv.lines.length) return '(nothing said yet)';
  return conv.lines.map((l) => `${l.seatId === seat.id ? 'You' : getSeat(game, l.seatId).name}: ${l.text}`).join('\n');
}

function confrontationText(game, c, seat) {
  if (!c.lines.length) return '(nothing said yet: you speak first)';
  return c.lines
    .map((l) => {
      const who = l.seatId === seat.id ? 'You' : label(game, l.seatId);
      if (l.witness === 'refused') return `${who} (asked to testify, refused): ${l.text}`;
      if (l.witness === 'given') return `${who} (witness): ${l.text}`;
      const mark = l.endRequest ? ' [asks to end the confrontation]' : '';
      return `${who} (${l.seatId === c.challenger ? 'challenger' : 'challenged'}): ${l.text}${mark}`;
    })
    .join('\n');
}

function challengesToday(game) {
  const h = game.meeting?.history || [];
  if (!h.length) return '(none yet)';
  return h.map((x) => `- ${label(game, x.challenger)} challenged ${label(game, x.accused)}`).join('\n');
}

function ownClaims(game, seat) {
  const c = game.claims[seat.id] || [];
  if (!c.length) return '(none)';
  return c
    .map((x) => (x.private
      ? `- On Day ${x.day} you privately told ${label(game, x.to)} that you are ${claimDesc(game, x, { you: true })}`
      : `- On Day ${x.day} you publicly claimed to be ${claimDesc(game, x, { you: true })}`))
    .join('\n');
}

// The public speech log as user-message blocks, built so that it only ever grows at the end:
// - one block per segment: a single line, or a whole confrontation (challenge, turns, testimony, end)
// - the confrontation in progress is left out (the task shows it separately) and is appended
//   as one segment once it is over
// - when the log gets too long, whole old days are dropped, so the prefix changes only then
// Every task kind sees the same log, so the cache entry written by one call is read by the next,
// whatever its kind. The last block carries the cache breakpoint; segments stay few enough that
// the API's 20-block lookback always reaches the previous call's entry.
function speechLogBlocks(game) {
  const skip = game.meeting?.confront?.id;
  const segs = [];
  for (const s of game.speeches) {
    if (skip && s.cid === skip) continue;
    const last = segs[segs.length - 1];
    if (s.cid && last && last.cid === s.cid) last.lines.push(s.line);
    else segs.push({ day: s.day, cid: s.cid, lines: [s.line] });
  }
  let total = segs.reduce((n, x) => n + x.lines.length, 0);
  let droppedTo = 0;
  while (total > SPEECH_LOG_MAX_LINES && segs.some((x) => x.day !== segs[0].day)) {
    const d = segs[0].day;
    while (segs[0].day === d) total -= segs.shift().lines.length;
    droppedTo = d;
  }

  const head = '[PUBLIC SPEECH LOG]\nEverything said aloud at the meetings so far, oldest first. Lines marked [challenger], [challenged] or [witness] are from confrontations.\n'
    + (droppedTo ? `(Days 1 to ${droppedTo} are left out to keep this short.)\n` : '');
  // No placeholder block when the log is empty: it would not be a prefix of the next call's log.
  // The task part says so instead.
  const blocks = [{ text: head }];
  let day = null;
  for (const x of segs) {
    const dayHead = x.day !== day ? `\n[Day ${x.day}]\n` : '';
    day = x.day;
    blocks.push({ text: dayHead + x.lines.join('\n') + '\n' });
  }
  blocks[blocks.length - 1].cache = true;
  return blocks;
}

// ───────────────────────── Mock ─────────────────────────

const MOCK_LINES = [
  '{X} has been dodging questions all day.',
  'I want to hear everyone before I say more.',
  '{X}, where exactly were you last night?',
  'I trust {X} for now. Their story has been consistent.',
  'I have no idea yet. I want to hear everyone first.',
  'If you ask me, {X} answered a little too fast, like it was rehearsed.',
];

const MOCK_CHAT_LINES = [
  'Between you and me, I do not trust {X}.',
  'I would rather not say much here. Just keep an eye on {X}.',
  'Why are you asking me? Fine. I think {X} is hiding something.',
  'I believe you, for now. Do you believe me?',
];

const MOCK_CHALLENGER_LINES = [
  '{X}, you still have not answered me. Why did you vote the way you did?',
  'Your story keeps shifting, {X}. Which version is true?',
  '{X}, explain why you were so quick to accuse others this morning.',
];

const MOCK_ACCUSED_LINES = [
  'I have answered you already, {X}. You are the one dodging.',
  'That is not what I said. Check the log yourself, {X}.',
  'If I were a Wolf, would I be standing here arguing with you, {X}?',
];

const MOCK_TESTIMONY_LINES = [
  'For what it is worth, {X} has seemed honest to me.',
  'I noticed {X} hesitating earlier. Make of that what you will.',
];

// The same mock lines in Chinese, for zh games
const MOCK_ZH = {
  lines: [
    '{X}今天一整天都在回避问题。',
    '我想先听听大家怎么说，再多讲。',
    '{X}，你昨晚到底在哪儿？',
    '我暂时相信{X}，{X}的说法一直前后一致。',
    '我还没头绪，想先听听所有人的意见。',
    '要我说，{X}回答得有点太快了，像是排练过一样。',
  ],
  chat: [
    '就你我之间说，我不信任{X}。',
    '这里我不想多说。你留意一下{X}就好。',
    '你为什么问我？好吧，我觉得{X}在隐瞒什么。',
    '我暂时相信你。那你相信我吗？',
  ],
  challenger: [
    '{X}，你还是没回答我。你为什么那样投票？',
    '{X}，你的说法一直在变。到底哪个版本是真的？',
    '{X}，解释一下你今天早上为什么那么急着指控别人。',
  ],
  accused: [
    '我已经回答过你了，{X}。在回避的是你。',
    '我可没那么说过。你自己去翻记录，{X}。',
    '{X}，如果我是狼人，我还会站在这里跟你争吗？',
  ],
  testimony: [
    '不管有没有用，我觉得{X}一直挺诚实的。',
    '我刚才注意到{X}犹豫了一下。你们自己判断吧。',
  ],
};
const mockLines = (game, en, zhKey) => (game.lang === 'zh' ? MOCK_ZH[zhKey] : en);

// A role claim the mock may make right now, always one that passes validateClaim (or null)
function mockClaim(game, seat) {
  const roll = () => game.rng.next();
  const mine = game.claims[seat.id] || [];
  const nights = game.day - 1;
  const others = aliveSeats(game).filter((s) => s.id !== seat.id);
  const claimedRole = mine[0]?.role;
  const can = (role) => game.setup[role] > 0 && ROLES[seat.role].claims.includes(role) && (!claimedRole || claimedRole === role);
  const fresh = (role) => new Set(mine.filter((c) => c.role === role && c.target).map((c) => c.target)).size < nights;
  const lastEng = game.engineerResults[game.engineerResults.length - 1];
  const lastDoc = game.doctorResults[game.doctorResults.length - 1];
  const saved = game.guards.filter((g) => g.outcome === 'saved').pop();

  if (seat.role === 'engineer' && lastEng) return { claim_role: 'engineer', claim_target: lastEng.target, claim_result: lastEng.result };
  if (seat.role === 'doctor' && lastDoc) return { claim_role: 'doctor', claim_target: lastDoc.target, claim_result: lastDoc.result };
  if (seat.role === 'guardian' && saved && roll() < 0.5) return { claim_role: 'guardian', claim_target: saved.target, claim_result: 'none' };
  // A real Stay-behind sometimes reveals the pair
  if (seat.role === 'staybehind' && !mine.length && roll() < 0.12) {
    const mate = game.seats.find((s) => s.role === 'staybehind' && s.id !== seat.id);
    return { claim_role: 'staybehind', claim_target: mate.id, claim_result: 'none' };
  }
  // The fake Stay-behind pair: the planner claims, the packmate confirms
  for (const [id, q] of Object.entries(game.plans || {})) {
    if (q.kind !== 'staybehind' || !can('staybehind') || mine.length) continue;
    // (the planner's own Day-1 claim is the required claim below; once another pair claimed first, contest it half the time)
    if (id === seat.id && planState(game, id, q) === 'contested' && roll() < 0.5) return { claim_role: 'staybehind', claim_target: q.partner, claim_result: 'none' };
    if (q.partner === seat.id && (game.claims[id] || []).some((c) => !c.private && c.role === 'staybehind') && roll() < 0.8) return { claim_role: 'staybehind', claim_target: id, claim_result: 'none' };
  }
  // A Wolf's fake result never calls a packmate "a Wolf"
  const fakeResult = (tid) => (isWolf(seat) && isWolf(getSeat(game, tid)) ? 'human' : roll() < 0.5 ? 'wolf' : 'human');
  // A bold plan (see assignPlans): the required claim always, later reports most of the time
  const req = requiredClaim(game, seat);
  if (req) return { claim_role: req.role, claim_target: req.target || '', claim_result: req.role === 'doctor' ? helpfulResult(game, seat, req.target) : 'none' };
  const plan = game.plans?.[seat.id];
  if (plan && (plan.kind === 'engineer' || plan.kind === 'doctor') && planState(game, seat.id, plan) === 'done' && can(plan.kind) && roll() < 0.8) {
    if (plan.kind === 'engineer') {
      const pool2 = others.filter((s) => !mine.some((c) => c.target === s.id));
      if (fresh('engineer') && pool2.length) { const t = game.rng.pick(pool2).id; return { claim_role: 'engineer', claim_target: t, claim_result: fakeResult(t) }; }
    } else {
      const vo = game.votedOut.filter((v) => v.day < game.day && !mine.some((c) => c.target === v.target)).pop();
      if (vo) return { claim_role: 'doctor', claim_target: vo.target, claim_result: helpfulResult(game, seat, vo.target) };
    }
  }
  const team = ROLES[seat.role].team;
  // The wolf team sometimes fakes a claim; Crew rarely claims as bait
  if ((team === 'wolf' && roll() < 0.2) || (seat.role === 'crew' && roll() < 0.05)) {
    const pool = ['engineer', 'doctor', 'guardian'].filter(can);
    const role = pool.length ? game.rng.pick(pool) : null;
    if (role === 'doctor') {
      const vo = game.votedOut.filter((v) => v.day < game.day && !mine.some((c) => c.target === v.target)).pop();
      if (vo) return { claim_role: 'doctor', claim_target: vo.target, claim_result: roll() < 0.5 ? 'wolf' : 'human' };
    } else if (role && fresh(role)) {
      const pool2 = others.filter((s) => !mine.some((c) => c.target === s.id));
      const t = pool2.length ? game.rng.pick(pool2) : null;
      if (t) return { claim_role: role, claim_target: t.id, claim_result: role === 'guardian' ? 'none' : fakeResult(t.id) };
    }
  }
  return null;
}

function mockClaimLine(game, c) {
  if (game.lang === 'zh') {
    if (c.claim_role === 'staybehind') { const m = getSeat(game, c.claim_target).name; return `${m}和我是留守人员，所以我知道${m}是人类。`; }
    if (!c.claim_target) return `我是${ROLE_ZH[c.claim_role]}。我查到什么会告诉大家。`;
    const z = getSeat(game, c.claim_target).name;
    if (c.claim_role === 'engineer') return `我是工程师。我的扫描结果是：${z}是${resultZh(c.claim_result)}。`;
    if (c.claim_role === 'doctor') return `我是医生。被我们送进冷冻舱的${z}是${resultZh(c.claim_result)}。`;
    return `我是守护天使。我保护了${z}，所以${z}不是狼人。`;
  }
  if (c.claim_role === 'staybehind') return `${getSeat(game, c.claim_target).name} and I are the Stay-behinds, so I know they are a Human.`;
  if (!c.claim_target) return `I am the ${ROLES[c.claim_role].label}. I will report what I find.`;
  const n = getSeat(game, c.claim_target).name;
  if (c.claim_role === 'engineer') return `I am the Engineer. My scan says ${n} is ${c.claim_result === 'wolf' ? 'a Wolf' : 'a Human'}.`;
  if (c.claim_role === 'doctor') return `I am the Doctor. ${n}, whom we sent to the Cold, was ${c.claim_result === 'wolf' ? 'a Wolf' : 'a Human'}.`;
  return `I am the Guardian Angel. I protected ${n}, so ${n} is no Wolf.`;
}

function mockOutput(game, task, seat) {
  const others = aliveSeats(game).filter((s) => s.id !== seat.id);
  const roll = () => game.rng.next();

  if (task.kind === 'speak') {
    const c = mockClaim(game, seat);
    if (c) return { inner: tr(game, '(mock) making a claim', '（模拟）跳身份'), silent: false, speech: mockClaimLine(game, c), ...c };
    if (roll() < 0.25) return { inner: tr(game, '(mock) staying quiet this round', '（模拟）这一轮保持沉默'), silent: true, speech: '' };
    const x = game.rng.pick(others);
    return { inner: tr(game, `(mock) picking on ${x.name} at random`, `（模拟）随便挑${x.name}的刺`), silent: false, speech: game.rng.pick(mockLines(game, MOCK_LINES, 'lines')).replaceAll('{X}', x.name) };
  }
  if (task.kind === 'challenge') {
    if (task.pending) {
      if (roll() < 0.7) return { inner: tr(game, '(mock) I still want to', '（模拟）我还是想质询'), challenge: true, target: task.pending.accused, evidence: task.pending.evidence };
      return { inner: tr(game, '(mock) my point was already made', '（模拟）我的意思已经说过了'), challenge: false, target: '', evidence: 'none' };
    }
    if (roll() < 0.3) {
      const x = game.rng.pick(others);
      return { inner: tr(game, `(mock) I want to press ${x.name}`, `（模拟）我想追问${x.name}`), challenge: true, target: x.id, evidence: game.rng.pick(['strong', 'medium', 'weak', 'none']) };
    }
    return { inner: tr(game, '(mock) nothing to challenge', '（模拟）没什么要质询的'), challenge: false, target: '', evidence: 'none' };
  }
  if (task.kind === 'confront_turn') {
    const c = game.meeting.confront;
    const isChallenger = seat.id === c.challenger;
    const other = getSeat(game, isChallenger ? c.accused : c.challenger);
    const wOpts = witnessOptions(game, c, seat);
    const witness = wOpts.length && roll() < 0.25 ? game.rng.pick(wOpts) : '';
    const end = c.endRequest && c.endRequest !== seat.id ? roll() < 0.7 : c.lines.length >= 2 && roll() < 0.25;
    const lines = isChallenger ? mockLines(game, MOCK_CHALLENGER_LINES, 'challenger') : mockLines(game, MOCK_ACCUSED_LINES, 'accused');
    const cc = requiredCounterClaim(game, task, seat);
    if (cc) {
      const r = game.engineerResults[0];
      const claim = { claim_role: 'engineer', claim_target: r ? r.target : '', claim_result: r ? r.result : 'none' };
      return { inner: tr(game, '(mock) counter-claiming the Engineer', '（模拟）对跳工程师'), speech: mockClaimLine(game, claim), witness: '', end_confrontation: false, ...claim };
    }
    return { inner: tr(game, `(mock) ${isChallenger ? 'pressing' : 'defending against'} ${other.name}`, `（模拟）${isChallenger ? '追问' : '回应'}${other.name}`), speech: game.rng.pick(lines).replaceAll('{X}', other.name), witness, end_confrontation: end };
  }
  if (task.kind === 'testify') {
    const c = game.meeting.confront;
    if (roll() < 0.3) return { inner: tr(game, '(mock) staying out of it', '（模拟）置身事外'), refuse: true, speech: tr(game, 'I would rather not take sides.', '我不想站队。') };
    // The Traitor sometimes "confesses" to being a Wolf to shield the real ones
    if (seat.role === 'traitor' && roll() < 0.2) return { inner: tr(game, '(mock) drawing fire as a fake Wolf', '（模拟）假装狼人吸引火力'), refuse: false, speech: tr(game, 'Fine. I am a Wolf. Now leave the others alone.', '好吧，我是狼人。现在别为难其他人了。') };
    const x = getSeat(game, game.rng.pick([c.challenger, c.accused]));
    return { inner: tr(game, `(mock) testifying about ${x.name}`, `（模拟）为${x.name}作证`), refuse: false, speech: game.rng.pick(mockLines(game, MOCK_TESTIMONY_LINES, 'testimony')).replaceAll('{X}', x.name) };
  }
  if (task.kind === 'free_poll') {
    // Wolves like to find their partner; everyone else picks someone at random, or nobody
    const partner = isWolf(seat) ? others.find((s) => isWolf(s)) : null;
    if (partner && roll() < 0.3) return { inner: tr(game, '(mock) checking in with my partner', '（模拟）去找同伴碰个头'), target: partner.id };
    if (roll() < 0.4) return { inner: tr(game, '(mock) keeping to myself', '（模拟）自己待着'), target: '' };
    return { inner: tr(game, '(mock) going to talk', '（模拟）去找人聊聊'), target: game.rng.pick(others).id };
  }
  if (task.kind === 'chat_line') {
    const conv = getChat(game, task.convId);
    const other = otherInChat(conv, seat.id);
    const end = conv.lines.length >= 2 && roll() < 0.3;
    const c = conv.lines.length <= 1 ? mockClaim(game, seat) : null;
    if (c) return { inner: tr(game, '(mock) telling them in private', '（模拟）私下告诉对方'), speech: tr(game, 'Keep this quiet. ', '这事别声张。') + mockClaimLine(game, c), ...c, end_confrontation: end };
    // A role reveal with no result, e.g. the Guardian Angel telling someone they trust
    const claimed = (game.claims[seat.id] || [])[0]?.role;
    const canGuard = game.setup.guardian > 0 && ROLES[seat.role].claims.includes('guardian') && (!claimed || claimed === 'guardian');
    if (conv.lines.length <= 1 && roll() < 0.1 && canGuard) return { inner: tr(game, '(mock) revealing my role', '（模拟）透露身份'), speech: tr(game, 'Between us: I am the Guardian Angel.', '就你我知道：我是守护天使。'), claim_role: 'guardian', claim_target: '', claim_result: 'none' };
    if (isWolf(seat) && isWolf(getSeat(game, other)) && roll() < 0.5) return { inner: tr(game, '(mock) planning with my partner', '（模拟）和同伴商量计划'), speech: tr(game, 'We stick together. I will push suspicion elsewhere tomorrow.', '我们抱团行动。明天我会把怀疑引到别人身上。'), end_confrontation: end };
    const pool = others.filter((s) => s.id !== other);
    const x = game.rng.pick(pool.length ? pool : others);
    return { inner: tr(game, `(mock) private talk about ${x.name}`, `（模拟）私下聊${x.name}`), speech: game.rng.pick(mockLines(game, MOCK_CHAT_LINES, 'chat')).replaceAll('{X}', x.name), end_confrontation: end };
  }
  if (task.kind === 'wolf_talk') {
    const prev = game.wolfTalks.filter((t) => t.day === game.day && t.target).pop();
    const opts = targetOptions(game, task, seat);
    const t = prev && roll() < 0.6 ? prev.target : game.rng.pick(opts);
    return { inner: tr(game, '(mock) proposing a target', '（模拟）提议目标'), speech: prev && t === prev.target ? tr(game, `Agreed, ${getSeat(game, t).name} it is.`, `同意，就${getSeat(game, t).name}。`) : tr(game, `I say we go for ${getSeat(game, t).name} tonight.`, `我提议今晚动${getSeat(game, t).name}。`), target: t };
  }
  if (task.kind === 'night_kill') {
    const prop = game.wolfTalks.filter((t) => t.day === game.day && t.seatId !== seat.id && t.target).pop();
    const opts = targetOptions(game, task, seat);
    const t = prop && opts.includes(prop.target) && roll() < 0.7 ? prop.target : game.rng.pick(opts);
    return { inner: tr(game, '(mock) final decision', '（模拟）最终决定'), target: t };
  }
  const opts = targetOptions(game, task, seat);
  return { inner: tr(game, '(mock) random choice', '（模拟）随机选择'), target: game.rng.pick(opts) };
}

// ───────────────────────── Helpers ─────────────────────────

function makeWaiting(game, task, seat) {
  const w = { kind: task.kind, seatId: seat.id, options: [], hint: '' };
  switch (task.kind) {
    case 'speak':
      w.canSkip = true;
      w.hint = `Day ${game.day}, opening round. Say something, or stay silent.`;
      break;
    case 'confront_turn': {
      const c = game.meeting.confront;
      const other = getSeat(game, seat.id === c.challenger ? c.accused : c.challenger);
      w.canEnd = true;
      w.hint = `${seat.id === c.challenger ? 'You challenged' : 'You are challenged by'} ${other.name}. Round ${c.round} of ${MAX_CONFRONT_ROUNDS}.`
        + (c.endRequest === other.id ? ` ${other.name} has asked to end the confrontation: end it too, or answer and keep going.` : '');
      w.endRequested = c.endRequest === other.id;
      break;
    }
    case 'testify':
      w.canSkip = true;
      w.hint = `${getSeat(game, task.requestedBy).name} asks you to testify. You may refuse.`;
      break;
    case 'vote':
      w.options = targetOptions(game, task, seat);
      w.hint = task.runoff
        ? `Runoff vote: the first vote was tied. Choose between ${joinNames(task.runoff.map((id) => getSeat(game, id).name), 'or')}.`
        : 'Vote for the character you think is a Wolf. Someone will be sent to the Cold today.';
      break;
    case 'night_kill':
      w.options = targetOptions(game, task, seat);
      w.hint = 'You lead the Wolves tonight. Choose who to attack; your partner has had their say.';
      break;
    case 'night_guard':
      w.options = targetOptions(game, task, seat);
      w.hint = 'You are the Guardian Angel. Choose who to protect tonight (not yourself).';
      break;
    case 'wolf_talk':
      w.options = targetOptions(game, task, seat);
      w.needsText = true;
      w.hint = `Secret Wolf talk. ${task.lead === seat.id ? 'You lead tonight: propose a target; you decide after your partner answers.' : `${getSeat(game, task.lead).name} leads tonight. Propose a target and say why.`}`;
      break;
    case 'night_check':
      w.options = targetOptions(game, task, seat);
      w.hint = 'You are the Engineer. Before going to sleep, choose who to investigate.';
      break;
    case 'free_pick':
      w.options = targetOptions(game, task, seat);
      w.canSkip = true;
      w.session = task.session;
      w.hint = `Free time, ${FREE_SESSIONS[task.session]}: choose someone to go and find for a private talk, or keep to yourself.`;
      break;
    case 'chat': {
      const conv = getChat(game, task.convId);
      const max = chatMaxLines(game, conv) / 2;
      w.partner = otherInChat(conv, seat.id);
      w.turn = conv.lines.filter((l) => l.seatId === seat.id).length + 1;
      w.maxTurns = max;
      w.canEnd = true;
      w.hint = `Private talk with ${getSeat(game, w.partner).name} (${FREE_SESSIONS[conv.session]}), your message ${w.turn} of ${max}. Only the two of you know this talk is happening.`;
      break;
    }
  }
  return w;
}

function callMeta(res) {
  if (!res) return {};
  const r = res.record;
  const last = r.attempts[r.attempts.length - 1];
  const allViolations = r.attempts.flatMap((a) => a.violations);
  return {
    callId: r.id,
    retries: r.attempts.length - 1 || undefined,
    violations: allViolations.length ? allViolations : undefined,
    fallback: r.fallback || undefined,
    usage: sumUsage(r.attempts.map((a) => a.usage)),
    lastStop: last?.stopReason,
  };
}

function sumUsage(list) {
  const u = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  for (const x of list) if (x) for (const k of Object.keys(u)) u[k] += x[k] || 0;
  return u;
}

function addUsage(game, u) {
  game.stats.calls += 1;
  if (!u) return;
  for (const k of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']) game.stats[k] += u[k] || 0;
  game.stats.cost += estimateCost(u);
}

function addEntry(game, e) {
  game.entries.push({ idx: game.entries.length, day: game.day, phase: game.phase, ...e });
}

function clip(t) {
  const s = String(t || '').trim();
  return s.length > SPEECH_MAX_CHARS ? s.slice(0, SPEECH_MAX_CHARS) + '…' : s;
}

// An AI line as it is said. The rules ask for no stage directions, but a model sometimes writes one anyway
// ("*hums softly* I am the Engineer"): it is left out, so the dialogue, the log, the review and the other
// characters see only the spoken words (real-key test 2026-11-29). A line that is nothing but one keeps it.
function spoken(t) {
  const s = String(t || '');
  const words = s.replace(/\*(?=\S)[^*\n]{1,80}(?<=\S)\*/g, ' ').replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:!?，。；：！？])/g, '$1').trim();
  return clip(words || s);
}

export function getSeat(game, id) {
  return game.seats.find((s) => s.id === id);
}
function aliveSeats(game) {
  return game.seats.filter((s) => s.alive);
}
function label(game, id) {
  const s = getSeat(game, id);
  return s ? `${s.name}(${s.id})` : id;
}
// ['A', 'B', 'C'] -> 'A, B and C'
function joinNames(list, word = 'and') {
  return list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} ${word} ${list[list.length - 1]}`;
}
function clampInt(v, lo, hi, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

// ───────────────────────── Public view ─────────────────────────

export function view(game) {
  const me = game.playerSeatId ? getSeat(game, game.playerSeatId) : null;
  return {
    id: game.id,
    seed: game.seed,
    mode: game.mode,
    players: game.players,
    setup: game.setup,
    maxChallenges: game.maxChallenges,
    effort: game.effort,
    provider: game.provider,
    model: game.model,
    day: game.day,
    phase: game.phase,
    winner: game.winner,
    done: game.done,
    seats: game.seats.map((s) => ({
      id: s.id,
      name: s.name,
      title: s.title,
      costume: s.costume,
      isPlayer: s.isPlayer,
      alive: s.alive,
      role: s.role,
      roleLabel: ROLES[s.role].label,
      team: ROLES[s.role].team,
      claims: (game.claims[s.id] || []).filter((c) => !c.private),
      plan: game.plans?.[s.id] ? planDesc(game.plans[s.id]) : null,
    })),
    playerSeatId: game.playerSeatId,
    entries: game.entries,
    waiting: game.waiting,
    halt: game.halt || null,
    playerKnowledge: me ? [`Your role: ${ROLES[me.role].label}`, ...privateKnowledge(game, me, { withChats: false }).split('\n')] : [],
    stats: { ...game.stats },
  };
}

// Full snapshot for the log files (drops the non-serializable rng)
export function snapshot(game) {
  const { rng, busy, ...rest } = game;
  return rest;
}

// Internal helpers exposed for the lab's own tests only
export const _test = { validateClaim, readClaim, targetOptions, privateKnowledge, styleViolations, assignPlans, validateOutput, requiredClaim, requiredCounterClaim, planState };
