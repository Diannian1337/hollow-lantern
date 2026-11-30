// Time rewind: the player's own ability (user, 2026-11-26). No AI knows about it and no prompt
// mentions it: after a rewind the characters simply live that part of the day again.
//
//   Checkpoints  five a day, each taken just before the task that starts a part of the day:
//                discussion (the opening round), challenge (on Day 1, which has no challenges, this
//                is the vote), chat1 and chat2 (the two private-talk sessions), night (the evening).
//   Shards       the player has SHARDS per game, and may rewind only when they die. Going back to the
//                latest checkpoint costs 1 shard, the one before it 2, and so on. A death with too few
//                shards, or one the player lets stand, ends the game: a loss.
//   Win          the player wins only if they are alive at the end AND their side wins (ending.js).
//   Same fate    the seed does not change: the engine's dice state is saved with each checkpoint and
//                put back. On top of that every AI answer is kept, keyed by its whole prompt (replay
//                below): while the player does what they did before, every character says and does
//                exactly what they did; a character is asked again only once what it can see differs.
//   Memory       the player keeps what they saw: each stretch a rewind undoes is kept in
//                game.rewind.past and shown in the Log as an earlier timeline.
//
// game.rewind is plain data and goes into the logs. The checkpoint snapshots (copies of the whole
// game) and the replay store are kept off the game object.
import { createHash } from 'node:crypto';

export const SHARDS = 20;
export const POINTS = ['discussion', 'challenge', 'chat1', 'chat2', 'night'];

// The task at the front of the queue that starts each part of the day (engine.js buildMeetingQueue,
// buildAfterVoteQueue). Only the first one of each kind per day makes a checkpoint.
function pointOf(task) {
  switch (task?.kind) {
    case 'speak': return 'discussion';
    case 'challenge_poll':
    case 'no_challenges': return 'challenge';
    case 'free_start': return 'chat1';
    case 'free_session': return task.session === 2 ? 'chat2' : null;
    case 'evening_start': return 'night';
    default: return null;
  }
}

// What a rewind leaves as it is: which game this is, what was spent, every timeline's call records
// (the logs keep all prompts), the dice (restored on their own) and the rewind state itself
const KEEP = new Set(['id', 'createdAt', 'rng', 'busy', 'calls', 'callSeq', 'stats', 'rewind']);
const ZERO_USAGE = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

// English template; game-ui's lang/zh-engine.js translates it
const POINT_TEXT = {
  discussion: 'the start of the discussion',
  challenge: 'the start of the challenges',
  vote: 'the start of the vote',
  chat1: 'the first private talks',
  chat2: 'the second private talks',
  night: 'the start of the evening',
};
export const pointText = (day, point) => POINT_TEXT[point === 'challenge' && day === 1 ? 'vote' : point];

export function createTimeline({ callModel }) {
  const snaps = new WeakMap();   // game -> [{ state, rng }], one per entry of game.rewind.checkpoints
  const replays = new WeakMap(); // game -> { store: Map(key -> [answers]), used: Map(key -> count) }

  const playerOf = (game) => game.seats.find((s) => s.isPlayer) || null;
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const addEntry = (game, e) => game.entries.push({ idx: game.entries.length, day: game.day, phase: game.phase, ...e });

  // A new game in player mode gets the ability
  function attach(game) {
    if (game.mode !== 'player' || !playerOf(game)) return;
    game.rewind = { shards: SHARDS, max: SHARDS, epoch: 0, checkpoints: [], past: [], jumps: [], death: null, final: null };
    snaps.set(game, []);
    // The Mock provider draws its lines from the game's dice, which the rewind restores: it repeats
    // by itself, and answering it from the store would leave its dice undrawn. Only real calls replay.
    if (game.provider !== 'mock') {
      const r = { store: new Map(), used: new Map() };
      replays.set(game, r);
      Object.defineProperty(game, 'callModel', { value: (req) => replayCall(r, req), enumerable: false, configurable: true });
    }
  }

  // ── Replay ──────────────────────────────────────────────
  // The key is everything the model is shown. The n-th time a timeline asks with the same key it gets
  // the n-th answer ever given to it, so a timeline that goes the same way gets the same answers.

  function keyOf(req) {
    const text = JSON.stringify([req.provider, req.effort, (req.systemBlocks || []).map((b) => b.text), (req.userBlocks || []).map((b) => b.text)]);
    return createHash('sha1').update(text).digest('hex');
  }

  async function replayCall(r, req) {
    const key = keyOf(req);
    const n = r.used.get(key) || 0;
    r.used.set(key, n + 1);
    const known = r.store.get(key);
    if (known && n < known.length) return { ...structuredClone(known[n]), usage: { ...ZERO_USAGE }, ms: 0, replayed: true };
    const res = await callModel(req);
    if (!r.store.has(key)) r.store.set(key, []);
    r.store.get(key).push(structuredClone(res)); // the engine may change the answer it gets
    return res;
  }

  // ── Checkpoints ─────────────────────────────────────────

  // Before every engine step (lookahead.js)
  function beforeStep(game) {
    const rw = game.rewind;
    if (!rw || game.done || game.waiting || !playerOf(game)?.alive) return;
    const point = pointOf(game.queue[0]);
    if (!point || rw.checkpoints.some((c) => c.day === game.day && c.point === point)) return;
    const state = {};
    for (const k of Object.keys(game)) if (!KEEP.has(k)) state[k] = game[k];
    rw.checkpoints.push({ day: game.day, point, at: game.entries.length });
    snaps.get(game).push({ state: structuredClone(state), rng: game.rng.state() });
  }

  // Every checkpoint of this timeline with its price, in order
  function points(game) {
    const list = game.rewind.checkpoints;
    return list.map((c, i) => ({ n: i, day: c.day, point: c.point, cost: list.length - i }));
  }

  // The checkpoints the player can afford, nearest first
  const options = (game) => points(game).filter((o) => o.cost <= game.rewind.shards).reverse();

  // After every engine step (lookahead.js) and player move (server.js). When the player has just
  // died, the game stops for their choice: a player turn of kind 'rewind'. Returns true if it stopped.
  function afterStep(game) {
    const rw = game.rewind;
    const me = playerOf(game);
    if (!rw || !me || me.alive || rw.death || rw.final) return false;
    const cause = game.votedOut.some((v) => v.target === me.id) ? 'cold' : 'killed';
    rw.death = { day: game.day, cause, at: game.entries.length };
    const opts = options(game);
    if (!opts.length) {
      end(game, 'shards');
      return true;
    }
    game.pendingTask = { kind: 'rewind_offer', seatId: me.id };
    game.waiting = {
      kind: 'rewind',
      seatId: me.id,
      cause,
      shards: rw.shards,
      options: opts,          // what may be chosen
      points: points(game),   // the whole timeline, for the picture (too dear ones greyed out)
      canSkip: true,
      hint: 'You have died. Spend time shards to go back to an earlier moment, or let it end here.',
    };
    return true;
  }

  // Body: { checkpoint: n } to go back, or { accept: true } to let the death stand
  function choose(game, input = {}) {
    const w = game.waiting;
    if (w?.kind !== 'rewind') throw Object.assign(new Error('It is not your turn'), { status: 409 });
    if (input.accept) {
      game.waiting = null;
      game.pendingTask = null;
      end(game, 'accepted');
      return;
    }
    const o = w.options.find((x) => x.n === Number(input.checkpoint));
    if (!o) throw bad('Choose a moment to go back to');
    restore(game, o);
  }

  function restore(game, o) {
    const rw = game.rewind;
    const cp = rw.checkpoints[o.n];
    const snap = snaps.get(game)[o.n];
    // What the player keeps: everything from that moment until their death
    rw.past.push({ timeline: rw.epoch + 1, from: { day: cp.day, point: cp.point }, death: rw.death, entries: game.entries.slice(cp.at) });
    rw.jumps.push({ at: new Date().toISOString(), died: rw.death, to: { day: cp.day, point: cp.point }, cost: o.cost });
    rw.shards -= o.cost;
    rw.epoch += 1;
    rw.death = null;
    // Later checkpoints belong to the timeline that is gone; the one returned to stays (it can be used again)
    rw.checkpoints = rw.checkpoints.slice(0, o.n + 1);
    snaps.get(game).length = o.n + 1;

    for (const k of Object.keys(game)) if (!KEEP.has(k)) delete game[k];
    Object.assign(game, structuredClone(snap.state));
    game.rng.setState(snap.rng);
    game.waiting = null;
    game.pendingTask = null;
    game.halt = null;
    replays.get(game)?.used.clear();

    // The player's own beat. No AI reads game.entries (prompts are built from speeches and facts).
    addEntry(game, {
      type: 'rewind',
      point: cp.point,
      cost: o.cost,
      shards: rw.shards,
      timeline: rw.epoch + 1,
      text: `Time runs backward. You are back at Day ${cp.day}, ${pointText(cp.day, cp.point)}. Only you remember what happened. (${o.cost} time shard${o.cost === 1 ? '' : 's'} spent, ${rw.shards} left)`,
    });
  }

  // The player is dead and stays dead: the game is lost. The rest of the game is not played out.
  function end(game, why) {
    const rw = game.rewind;
    rw.final = why; // 'shards' | 'accepted'
    if (game.done) return; // the death also ended the game (engine.js checkWin wrote the end line)
    game.done = true;
    game.phase = 'end';
    game.queue = [];
    addEntry(game, {
      type: 'end',
      fallen: why,
      text: why === 'shards'
        ? 'You are dead, and you have no time shards left to turn back the clock. Your story ends here.'
        : 'You let your death stand. Your story ends here.',
    });
  }

  return { attach, beforeStep, afterStep, choose };
}
