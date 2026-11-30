// Plays whole games through the HTTP API with random player moves (Mock provider by default).
// Exercises every player turn, including the bridge moves (challenge, witness, claim).
//   node tools/smoke.mjs [games=3] [provider=mock] [players=random 8|10|12]
const BASE = process.env.BASE || 'http://localhost:5180';
const games = Number(process.argv[2]) || 3;
const provider = process.argv[3] || 'mock';
const players = () => Number(process.argv[4]) || [8, 10, 12][Math.floor(Math.random() * 3)];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

async function call(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j.error}`), { status: r.status, body: j });
  return j;
}

function playerMove(g) {
  const w = g.waiting;
  const kit = g.ui.claimKit;
  const claim = () => {
    if (!kit?.canClaim.length || Math.random() < 0.6) return undefined;
    const c = pick(kit.canClaim).role;
    if (c === 'staybehind' && Math.random() < 0.7) return { role: c, target: kit.partner || pick(g.seats.filter((s) => !s.isPlayer)).id };
    return { role: c };
  };
  switch (w.kind) {
    case 'challenge': return Math.random() < 0.5 ? { skip: true } : { target: pick(w.options) };
    case 'speak': return Math.random() < 0.2 ? { skip: true } : { text: 'I have been watching all of you closely.', claim: claim() };
    case 'confront_turn': {
      const wit = g.ui.witnessOptions;
      return Math.random() < 0.25 ? { end: true, text: 'Enough.' } : { text: 'Answer me plainly.', witness: wit.length && Math.random() < 0.4 ? pick(wit) : undefined };
    }
    case 'testify': return Math.random() < 0.3 ? { skip: true, text: 'No comment.' } : { text: 'I saw them near the cryo bay.' };
    case 'chat': return Math.random() < 0.2 ? { end: true } : { text: 'Who do you trust?' };
    case 'free_pick': return Math.random() < 0.3 ? { skip: true } : { target: pick(w.options) };
    case 'wolf_talk': return { text: 'Let us take this one.', target: pick(w.options) };
    case 'rewind': return Math.random() < 0.15 ? { accept: true } : { checkpoint: pick(w.options).n }; // the player died
    default: return { target: pick(w.options) };
  }
}

for (let n = 0; n < games; n++) {
  let { game: g } = await call('POST', '/api/games', { mode: 'player', provider, players: players() });
  const seen = {};
  let steps = 0;
  while ((!g.done || g.waiting) && steps++ < 2000) { // a death can end the game and still offer a rewind
    if (g.waiting) {
      seen[g.waiting.kind] = (seen[g.waiting.kind] || 0) + 1;
      try {
        ({ game: g } = await call('POST', `/api/games/${g.id}/player`, playerMove(g)));
      } catch (e) {
        if (e.status !== 400) throw e;
        seen['rejected'] = (seen['rejected'] || 0) + 1; // e.g. an impossible claim: try again
        g = (await call('GET', `/api/games/${g.id}`)).game;
      }
    } else {
      ({ game: g } = await call('POST', `/api/games/${g.id}/advance`));
    }
  }
  const me = g.seats.find((s) => s.isPlayer);
  const claims = g.seats.flatMap((s) => s.claims.map((c) => `${s.name}:${c.role}`));
  const rw = g.rewind ? ` timelines=${g.rewind.timeline} shards=${g.rewind.shards}${g.rewind.final ? ` final=${g.rewind.final}` : ''} alive=${me.alive}` : '';
  console.log(`game ${g.id} (${g.seats.length} players): ${g.done ? `winner=${g.winner}` : 'NOT DONE'} day=${g.day} me=${me.roleLabel}${rw} entries=${g.entries.length} turns=${JSON.stringify(seen)} claims=${claims.join(',')}`);
}
