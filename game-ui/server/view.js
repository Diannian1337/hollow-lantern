// What the page receives. engine.view() is the lab's debug view and contains the whole truth
// (every role, hidden talks, inner thoughts). While a game is running, the player and a spectator
// without "reveal" only get what their seat could know. The full truth is sent once the game is over
// and the page asks for it (?final=1): the server runs ahead of the page, so "done" can arrive while
// the page is still showing the last day.
import { MAX_ROUNDS } from './player-actions.js';
import { SHARDS } from './timeline.js';

const DEBUG_FIELDS = ['callId', 'usage', 'violations', 'retries', 'fallback', 'lastStop'];

export function clientView(engine, ROLES, actions, game, opts = {}) {
  const v = engine.view(game);
  const me = actions.playerSeat(game);
  const truth = (game.done && opts.final) || (game.mode === 'auto' && opts.reveal);
  const meWolf = !!(me && ROLES[me.role].isWolf);
  // What the player's seat knows for certain: a Wolf knows the pack, a Stay-behind knows the partner
  const known = (s) => s.isPlayer || (meWolf && ROLES[s.role].isWolf) || (me?.role === 'staybehind' && s.role === 'staybehind');

  if (!truth) {
    v.seats = v.seats.map((s) => (known(s)
      ? { ...s, plan: null }
      : { ...s, role: null, roleLabel: null, team: null, plan: null }));
  }
  const forViewer = (list) => list
    .filter((e) => truth || !e.hidden)
    .map((e) => {
      const out = { ...e };
      for (const k of DEBUG_FIELDS) delete out[k];
      if (!truth) delete out.inner;
      return out;
    });
  v.entries = forViewer(v.entries);
  v.truth = truth;

  // Time rewind (server/timeline.js). Checkpoints are not sent: the server runs ahead of the page,
  // and the choice lists the ones that can be used (game.waiting.options).
  const rw = game.rewind;
  v.rewind = rw
    ? {
      shards: rw.shards,
      max: rw.max || SHARDS,
      timeline: rw.epoch + 1,
      final: rw.final,
      past: rw.past.map((p) => ({ timeline: p.timeline, from: p.from, death: p.death, entries: forViewer(p.entries) })),
    }
    : null;

  const m = game.meeting;
  const c = m?.confront;
  // Role counts are public knowledge ("2 Wolves, 1 Traitor, ..."). game.setup comes from roles.js SETUPS.
  const setup = {};
  if (game.setup) for (const [role, n] of Object.entries(game.setup)) { if (n > 0) setup[role] = n; }
  else for (const s of game.seats) setup[s.role] = (setup[s.role] || 0) + 1;
  v.ui = {
    maxRounds: MAX_ROUNDS,
    confront: c ? { challenger: c.challenger, accused: c.accused, round: c.round, witnesses: [...c.witnesses] } : null,
    challengesToday: m ? m.challengers.length : 0,
    maxChallenges: game.maxChallenges,
    witnessOptions: v.waiting?.kind === 'confront_turn' ? actions.witnessOptions(game) : [],
    players: game.seats.length,
    setup: Object.entries(setup).map(([role, n]) => ({ role, label: ROLES[role].label, team: ROLES[role].team, n })),
    wolvesAtStart: setup.wolf || 0,
    votedOut: game.votedOut.map((x) => ({ ...x })),
    claimKit: me ? claimKit(game, me, ROLES) : null,
  };
  return v;
}

// Everything the claim builder needs to offer only claims the engine will accept
function claimKit(game, me, ROLES) {
  const role = me.role;
  return {
    role,
    roleLabel: ROLES[role].label,
    team: ROLES[role].team,
    // Only roles that exist in this game's setup can be claimed
    canClaim: ROLES[role].claims.filter((r) => !game.setup || game.setup[r] > 0).map((r) => ({ role: r, label: ROLES[r].label })),
    partner: role === 'staybehind' ? game.seats.find((s) => s.role === 'staybehind' && s.id !== me.id)?.id || null : null,
    nights: game.day - 1,
    engineerResults: role === 'engineer' ? game.engineerResults.map((r) => ({ ...r })) : [],
    doctorResults: role === 'doctor' ? game.doctorResults.map((r) => ({ ...r })) : [],
    guards: role === 'guardian' ? game.guards.map((g) => ({ day: g.day, target: g.target })) : [],
    myClaims: (game.claims[me.id] || []).map((c) => ({ ...c })),
  };
}
