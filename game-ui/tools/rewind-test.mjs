// Checks the time rewind (server/timeline.js) without the API and without the HTTP server.
//   node tools/rewind-test.mjs [games=20]
// Each game is played with a fixed player policy until the player dies, then rewound:
//   1. same moves again  -> every line after the checkpoint is the same, the player dies the same way,
//                           and (with a stand-in model) no AI is asked again: all answers are replayed;
//   2. other moves       -> lines before the player's first different move are still the same;
//   3. shards run out    -> the next death ends the game as a loss;
//   4. "let it stand"    -> ends the game as a loss.
// The stand-in "model" answers with the engine's mock lines, drawn from dice seeded by the prompt, so an
// answer depends on the prompt alone (like a real model, as far as replay is concerned). Like the real API
// it answers after a random delay (so answers in a batch arrive in any order), and some of its picks are
// invalid, so validation retries and random fallbacks happen inside batches too.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.resolve(here, '..', process.env.ENGINE_DIR || '../lab');
const load = (rel) => import(pathToFileURL(path.join(ENGINE_DIR, rel)).href);
const engine = await load('src/engine.js');
const { ROLES } = await load('src/roles.js');
const { createRng } = await load('src/rng.js');
const { EMPTY_OUTPUT } = await load('src/llm.js');
const { createPlayerActions } = await import('../server/player-actions.js');
const { createTimeline, SHARDS } = await import('../server/timeline.js');

const GAMES = Number(process.argv[2]) || 20;
let current = null; // the game being played (the stand-in model draws its dice on it)
let modelCalls = 0;
async function standInModel(req) {
  modelCalls++;
  const h = createHash('sha1').update(JSON.stringify([req.systemBlocks.map((b) => b.text), req.userBlocks.map((b) => b.text)])).digest();
  const saved = current.rng;
  current.rng = createRng(h.readUInt32LE(0));
  let output;
  try {
    output = { ...EMPTY_OUTPUT, ...req.mock() };
  } finally {
    current.rng = saved;
  }
  if (output.target && h[4] % 5 === 0) output.target = 'nobody'; // an invalid pick: retry, then perhaps the fallback
  await new Promise((r) => setTimeout(r, Math.random() * 4));
  return { output, rawText: JSON.stringify(output), usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, stopReason: 'end_turn', ms: 0 };
}

const actions = createPlayerActions(engine, ROLES);
const timeline = createTimeline({ callModel: standInModel });

// The player's moves: a function of the turn alone (and of `variant`), so the same turn gets the same move
function policy(game, variant) {
  const w = game.waiting;
  const o = w.options || [];
  const pickBy = (salt) => o[(game.day * 7 + salt + variant * 3) % Math.max(1, o.length)];
  const text = `Line ${variant}: Day ${game.day}, I keep my eyes open.`;
  switch (w.kind) {
    case 'challenge': return { skip: true };
    case 'speak': return { text };
    case 'confront_turn': return { text };
    case 'testify': return { text };
    case 'chat': return { end: true };
    case 'free_pick': return { skip: true };
    case 'wolf_talk': return { text, target: pickBy(1) };
    default: return { target: pickBy(2) };
  }
}

// Plays until the game ends or the player must choose whether to rewind
async function playUntilChoice(game, variant) {
  let guard = 0;
  while (!game.done || game.waiting) {
    if (guard++ > 5000) throw new Error('runaway game');
    if (game.waiting?.kind === 'rewind') return 'rewind';
    if (game.waiting) {
      await actions.submit(game, policy(game, variant));
      timeline.afterStep(game);
      continue;
    }
    if (!game.queue.length) throw new Error('empty queue');
    timeline.beforeStep(game);
    if (actions.beforeStep(game)) continue;
    await engine.step(game);
    timeline.afterStep(game);
  }
  return 'done';
}

const sig = (e) => `${e.type}|${e.seatId || ''}|${e.target || ''}|${e.text}`;
const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };
let tested = 0;
let replayGames = 0;

for (let seed = 1; tested < GAMES && seed < 400; seed++) {
  for (const provider of ['anthropic', 'mock']) {
    const game = engine.createGame({ mode: 'player', provider, seed, players: [8, 10, 12][seed % 3] });
    current = game;
    timeline.attach(game);
    if ((await playUntilChoice(game, 0)) !== 'rewind') continue; // the player survived: nothing to rewind
    tested += provider === 'mock' ? 0 : 1;
    const tag = `seed ${seed} ${provider}`;
    const w = game.waiting;
    ok(w.options[0].cost === 1, `${tag}: the latest checkpoint should cost 1`);
    ok(w.shards === SHARDS, `${tag}: a fresh game should have ${SHARDS} shards`);
    const first = game.entries.map(sig);
    const firstEntries = game.entries.slice();
    const deathAt = game.rewind.death.at;

    // 1. The earliest affordable checkpoint, same moves
    const far = w.options[w.options.length - 1];
    const cpAt = game.rewind.checkpoints[far.n].at;
    timeline.choose(game, { checkpoint: far.n });
    ok(game.rewind.shards === SHARDS - far.cost, `${tag}: shards after the jump`);
    ok(game.entries.length === cpAt + 1 && game.entries[cpAt].type === 'rewind', `${tag}: entries cut back to the checkpoint + the rewind line`);
    ok(game.rewind.past.length === 1 && game.rewind.past[0].entries.length === deathAt - cpAt, `${tag}: the lost stretch is kept`);
    const callsBefore = modelCalls;
    const r1 = await playUntilChoice(game, 0);
    const again = game.entries.map(sig);
    // What the player sees comes in the same order. Talks between two AIs run at the same time and are
    // logged (hidden) as each one ends, so across them only the set of lines has to match.
    const firstShown = first.slice(cpAt, deathAt).filter((x, i) => !firstEntries[cpAt + i].hidden);
    const againShown = again.slice(cpAt + 1, cpAt + 1 + (deathAt - cpAt)).filter((x, i) => !game.entries[cpAt + 1 + i]?.hidden);
    ok(firstShown.length === againShown.length && firstShown.every((x, i) => x === againShown[i]), `${tag}: the same moves should show the player the same lines after a rewind`);
    const sorted = (a) => [...a].sort().join('\n');
    ok(sorted(first.slice(cpAt, deathAt)) === sorted(again.slice(cpAt + 1, cpAt + 1 + (deathAt - cpAt))), `${tag}: the same moves should give the same lines (hidden ones included) after a rewind`);
    ok(r1 === 'rewind' || (game.done && game.rewind.final === 'shards'), `${tag}: the player should die again the same way`);
    if (provider === 'anthropic') {
      ok(modelCalls === callsBefore, `${tag}: ${modelCalls - callsBefore} AI calls were made again (expected 0, all replayed)`);
      replayGames++;
    }
    if (r1 !== 'rewind') continue;

    // 2. Back to the nearest checkpoint, other moves: the lines before the player's first move match
    const near = game.waiting.options[0];
    const cp2 = game.rewind.checkpoints[near.n].at;
    const before2 = game.entries.map(sig);
    timeline.choose(game, { checkpoint: near.n });
    await playUntilChoice(game, 1);
    const after2 = game.entries.map(sig);
    let k = 0;
    while (cp2 + k < before2.length && cp2 + 1 + k < after2.length && !/\|player\|/.test(before2[cp2 + k]) && before2[cp2 + k] === after2[cp2 + 1 + k]) k++;
    const firstMine = before2.slice(cp2).findIndex((x) => x.includes('|player|'));
    ok(firstMine < 0 || k >= firstMine, `${tag}: lines before the player's first move should repeat (matched ${k}, first move at ${firstMine})`);

    // 3./4. Spend everything, or let it stand
    let rounds = 0;
    while (game.waiting?.kind === 'rewind' && rounds++ < 40) {
      if (rounds === 3 && seed % 2) {
        timeline.choose(game, { accept: true });
        ok(game.done && game.rewind.final === 'accepted', `${tag}: letting it stand ends the game`);
        break;
      }
      const o = game.waiting.options[game.waiting.options.length - 1];
      timeline.choose(game, { checkpoint: o.n });
      await playUntilChoice(game, 2 + rounds);
    }
    ok(game.done, `${tag}: the game should end`);
    const me = game.seats.find((s) => s.isPlayer);
    if (!me.alive) ok(['shards', 'accepted'].includes(game.rewind.final), `${tag}: a dead player's game ends as a loss (final=${game.rewind.final})`);
    ok(game.rewind.shards >= 0, `${tag}: shards never go below zero`);
    console.log(`${tag}: died ${game.rewind.past.length}x, jumps ${game.rewind.jumps.map((j) => `D${j.to.day}/${j.to.point}(-${j.cost})`).join(' ')}, shards left ${game.rewind.shards}, end: ${me.alive ? `alive, winner ${game.winner}` : `dead (${game.rewind.final})`}`);
  }
}

console.log(`\n${tested} games with a death (stand-in model), ${replayGames} replay checks, model calls ${modelCalls}`);
if (failures.length) {
  console.log(`FAILED (${failures.length}):\n` + failures.slice(0, 40).join('\n'));
  process.exit(1);
}
console.log('All checks passed.');
