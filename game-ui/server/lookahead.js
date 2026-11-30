// Look-ahead: the server plays the AI side of the game in the background, so the next lines are
// usually ready before the page asks for them. The page only waits when it has caught up.
//
// The runner steps the engine for as long as no player input is needed. It stops:
//   - at every player turn (game.waiting), including the challenge offer of player-actions.js,
//     because no AI may act ahead of a move the player has not made yet;
//   - when the game ends;
//   - when the API cannot be reached (the engine sets game.halt and keeps the task for a retry);
//   - when LOOKAHEAD lines the viewer can see are ready but not shown yet, so a game the page has
//     left behind stops spending API calls. The page reports what it has shown with each request;
//   - when the player has just died (timeline.js turns that into a player turn: rewind or not).
// timeline.js also saves its checkpoints here, just before the steps that start a part of the day.
//
// The runner is the only code that calls engine.step(). Player moves still go through
// actions.submit(), which only runs while game.waiting is set, so the two never overlap.

export const LOOKAHEAD = Number(process.env.GAME_UI_LOOKAHEAD) || 40;
const WAIT_MS = 90_000; // a request with nothing new to send waits at most this long

export function createLookahead({ engine, actions, timeline, ServiceError, onStep, onPause }) {
  // Runner state per game, kept off the engine's game object (which is saved to the logs)
  const states = new WeakMap();
  const st = (game) => {
    if (!states.has(game)) states.set(game, { runner: null, fault: null, shown: -1, reveal: false, wakers: [] });
    return states.get(game);
  };
  const visibleTo = (game, e) => !e.hidden || (game.mode === 'auto' && st(game).reveal);

  // Entries after `idx` that the viewer can see
  function countAfter(game, idx, max = Infinity) {
    let n = 0;
    for (let i = game.entries.length - 1; i >= 0 && game.entries[i].idx > idx && n < max; i--) {
      if (visibleTo(game, game.entries[i])) n++;
    }
    return n;
  }

  function wake(game) {
    const s = st(game);
    const list = s.wakers;
    s.wakers = [];
    for (const f of list) f();
  }

  function sleepUntilWake(game, ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      st(game).wakers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async function steps(game, s) {
    while (!game.done && !game.waiting && game.queue.length) {
      if (countAfter(game, s.shown, LOOKAHEAD) >= LOOKAHEAD) break;
      timeline.beforeStep(game); // a checkpoint, if this step starts a part of the day
      if (actions.beforeStep(game)) break; // the player is offered a move the engine has no task for
      await engine.step(game);
      timeline.afterStep(game); // the player died: stop for their choice (sets game.waiting)
      onStep(game);
      wake(game);
    }
  }

  // Starts the runner, unless it is running already or there is nothing it may do
  function run(game) {
    const s = st(game);
    if (s.runner || game.done || game.waiting || s.fault) return;
    // .catch/.finally run after s.runner is set, even when steps() ends without waiting
    s.runner = steps(game, s)
      .catch((e) => {
        s.fault = { error: e, reported: false };
        if (e instanceof ServiceError) console.error(`[halt] ${e.kind}: ${e.message}`);
        else console.error('[lookahead]', e);
      })
      .finally(() => {
        s.runner = null;
        onPause(game);
        wake(game);
      });
  }

  // POST /advance. `have` is the last entry idx the page holds, `shown` the last one it has shown.
  // Resolves as soon as there is something new for the page: a line it can see, a player turn, the
  // end, or a fault. Resolves { fault } once per fault; the next request after that is its Retry.
  async function advance(game, { have, shown, reveal }) {
    const s = st(game);
    const from = have ?? game.entries[game.entries.length - 1]?.idx ?? -1;
    s.shown = Math.max(s.shown, shown ?? from); // a caller that does not say has shown all it was sent
    s.reveal = !!reveal;
    if (s.fault?.reported) s.fault = null;
    run(game);
    const until = Date.now() + WAIT_MS;
    for (;;) {
      if (s.fault && !s.runner) {
        s.fault.reported = true;
        return { fault: s.fault.error };
      }
      if (game.done || game.waiting || countAfter(game, from, 1) || !s.runner) return {};
      const left = until - Date.now();
      if (left <= 0) return {};
      await sleepUntilWake(game, left);
    }
  }

  // Before a player move: let a runner that is just setting the turn finish
  async function settle(game) {
    const { runner } = st(game);
    if (runner) await runner;
  }

  // After a rewind the entries are back at a checkpoint, so what the page had shown no longer counts
  function reset(game) {
    const s = st(game);
    s.shown = -1;
    s.fault = null;
  }

  return { run, advance, settle, reset };
}
