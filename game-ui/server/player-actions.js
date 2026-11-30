// Player moves on top of the lab engine.
//
// The engine already handles every player turn it creates (speak, confront, testify, vote, free-time
// pick, private talk, Wolf talk, night actions) through engine.submitPlayer(). Three trial moves are
// not in the engine yet, so this module adds them without changing engine.js:
//
//   1. Raise a challenge   the engine's challenge poll only asks AI characters. Before each poll the
//                          player is offered the floor (waiting.kind = 'challenge').
//   2. Call a witness      on the player's own confrontation turn (input.witness).
//   3. Present a claim     a role claim attached to a speech, confrontation line, testimony or private
//                          message (input.claim = { role, target, result }), or made in the player's own
//                          words (read by server/claim-reader.js when input.claim is missing).
//
// TEMPORARY BRIDGE: these touch engine state directly (game.meeting, game.claims, game.facts, the
// queue) with the same shapes engine.js uses. When engine.js supports them natively, delete the
// matching branch here; the UI only depends on the request/response contract in README.md.

const MAX_WITNESSES = 2;        // engine.js MAX_WITNESSES
export const MAX_ROUNDS = 5;    // engine.js MAX_CONFRONT_ROUNDS
const NO_RESULT = ['guardian', 'staybehind']; // claims that name someone but report no Wolf/Human result

// claimReader (server/claim-reader.js): reads a claim the player makes in their own words
export function createPlayerActions(engine, ROLES, { claimReader = null } = {}) {
  const { getSeat, submitPlayer, _test } = engine;
  const alive = (game) => game.seats.filter((s) => s.alive);
  const label = (game, id) => `${getSeat(game, id).name}(${id})`;
  const addEntry = (game, e) => game.entries.push({ idx: game.entries.length, day: game.day, phase: game.phase, ...e });
  const resultText = (r) => (r === 'wolf' ? 'is a Wolf' : 'is a Human');
  const wasText = (r) => (r === 'wolf' ? 'was a Wolf' : 'was a Human');

  function playerSeat(game) {
    return game.playerSeatId ? getSeat(game, game.playerSeatId) : null;
  }

  // ── 1. Challenges ──────────────────────────────────────────────

  // Called before every engine step. Returns true when it set a player turn (the step must wait).
  function beforeStep(game) {
    if (game.done || game.waiting || game.queue[0]?.kind !== 'challenge_poll') return false;
    const me = playerSeat(game);
    const m = game.meeting;
    if (!me || !me.alive || !m || m.challengers.includes(me.id) || m.challengers.length >= game.maxChallenges) return false;
    const key = `${game.day}:${m.history.length}`;
    if (game.uiChallengeOffered === key) return false; // already asked for this round
    game.uiChallengeOffered = key;
    game.phase = 'challenge';
    game.pendingTask = { kind: 'challenge_offer', seatId: me.id };
    game.waiting = {
      kind: 'challenge',
      seatId: me.id,
      options: alive(game).filter((s) => s.id !== me.id).map((s) => s.id),
      canSkip: true,
      hint: `The floor is open (challenge ${m.challengers.length + 1} of at most ${game.maxChallenges} today). Challenge someone, or let the meeting go on.`,
    };
    return true;
  }

  function startChallenge(game, target) {
    const me = playerSeat(game);
    const m = game.meeting;
    const A = getSeat(game, target);
    m.challengers.push(me.id);
    const c = { id: `x${++game.confrontSeq}`, challenger: me.id, accused: target, round: 1, witnesses: [], lines: [] };
    m.confront = c;
    m.history.push({ challenger: me.id, accused: target });
    game.speeches.push({ day: game.day, cid: c.id, line: `-- ${label(game, me.id)} challenges ${label(game, target)} --` });
    addEntry(game, { type: 'challenge', seatId: me.id, target, text: `${me.name} challenges ${A.name}!` });
    if (game.queue[0]?.kind === 'challenge_poll') game.queue.shift();
    game.queue.unshift({ kind: 'confront_turn', seatId: me.id });
  }

  // ── 2. Witnesses ──────────────────────────────────────────────

  function witnessOptions(game) {
    const c = game.meeting?.confront;
    const me = playerSeat(game);
    if (!c || !me || c.witnesses.length >= MAX_WITNESSES) return [];
    return alive(game)
      .filter((s) => s.id !== me.id && s.id !== c.challenger && s.id !== c.accused && !c.witnesses.includes(s.id))
      .map((s) => s.id);
  }

  function addWitness(game, witness) {
    const c = game.meeting.confront;
    const me = playerSeat(game);
    c.witnesses.push(witness);
    game.queue.unshift({ kind: 'testify', seatId: witness, requestedBy: me.id });
    const entry = [...game.entries].reverse().find((e) => e.type === 'speech' && e.seatId === me.id);
    if (entry) entry.witness = witness;
    const line = [...game.speeches].reverse().find((l) => l.cid === c.id && l.line.startsWith(label(game, me.id)));
    if (line) line.line += ` (asks ${label(game, witness)} to testify)`;
  }

  // ── 3. Claims ──────────────────────────────────────────────

  // UI body -> the engine's output shape ({ claim_role, claim_target, claim_result }).
  // Unknown roles are passed through so validateClaim() explains what is wrong.
  function readClaim(game, claim) {
    if (!claim || !claim.role || claim.role === 'none') return null;
    const target = claim.target && getSeat(game, claim.target) ? String(claim.target) : '';
    const result = NO_RESULT.includes(claim.role) || !target ? 'none' : claim.result;
    return { claim_role: String(claim.role), claim_target: target, claim_result: result };
  }

  function claimProblems(game, o) {
    return o ? _test.validateClaim(game, playerSeat(game), o) : [];
  }

  function claimWhat(game, c) {
    if (!c.target) return '';
    if (c.role === 'engineer') return `that ${label(game, c.target)} ${resultText(c.result)}`;
    if (c.role === 'doctor') return `that ${label(game, c.target)}, who was sent to the Cold, ${wasText(c.result)}`;
    if (c.role === 'staybehind') return `that ${label(game, c.target)} is the other Stay-behind`;
    return `that they protected ${label(game, c.target)} at night`;
  }

  // Same wording as engine.js claimDesc()
  function claimDesc(game, c) {
    const R = ROLES[c.role].label;
    if (c.role === 'staybehind') return c.target ? `a ${R}, together with ${label(game, c.target)}` : `a ${R} (without naming the other one)`;
    if (!c.target) return `the ${R} (without reporting any result)`;
    return `the ${R} and reported ${claimWhat(game, c)}`;
  }

  // Same bookkeeping as engine.js publicClaim() / the private-claim branch of chatLine()
  function applyClaim(game, o, { privateTo = null } = {}) {
    const me = playerSeat(game);
    const claim = {
      role: o.claim_role,
      target: o.claim_target || null,
      result: o.claim_target && !NO_RESULT.includes(o.claim_role) ? o.claim_result : null,
    };
    const entry = [...game.entries].reverse().find((e) => (e.type === 'speech' || e.type === 'chat') && e.seatId === me.id);
    if (entry) entry.claim = claim;
    const mine = (game.claims[me.id] ||= []);
    if (privateTo) {
      if (!mine.some((c) => c.private && c.to === privateTo && c.role === claim.role && c.target === claim.target)) {
        mine.push({ day: game.day, ...claim, private: true, to: privateTo });
      }
      return;
    }
    const pub = mine.filter((c) => !c.private && c.role === claim.role);
    if (pub.some((c) => c.target === claim.target) || (!claim.target && pub.length)) return;
    mine.push({ day: game.day, ...claim });
    game.facts.push({
      day: game.day,
      text: `Day ${game.day}: ${label(game, me.id)} claimed to be ${claimDesc(game, claim)}.`,
    });
  }

  // A claim made in the player's own words (no claim builder). Unlike a built claim it never blocks
  // the line: a reading the rules reject is cut back to the bare role, and failing that it is no claim.
  // Naming a role the player has already claimed (in public, or to this partner in private) is no new claim:
  // it would show the claim card again and add a row to the claims table (playtest 2026-11-28).
  async function spokenClaim(game, text, privateTo = null) {
    const me = playerSeat(game);
    const heard = claimReader && me ? await claimReader.read(game, me, text) : null;
    if (!heard) return null;
    const mine = game.claims[me.id] || [];
    const known = (o) => mine.some((c) => c.role === o.claim_role && (!c.private || c.to === privateTo)
      && (!o.claim_target || c.target === o.claim_target));
    for (const c of [heard, { role: heard.role }]) {
      const o = readClaim(game, c);
      if (o && !claimProblems(game, o).length) return known(o) ? null : o;
    }
    return null;
  }

  // ── Submit ──────────────────────────────────────────────

  // Body: { text?, skip?, end?, target?, witness?, claim?: { role, target?, result? } }
  async function submit(game, input = {}) {
    const w = game.waiting;
    if (!w) throw Object.assign(new Error('It is not your turn'), { status: 409 });
    const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
    const before = game.entries.length;

    if (w.kind === 'challenge') {
      game.waiting = null;
      game.pendingTask = null;
      if (input.skip) return [];
      const target = String(input.target || '');
      if (!w.options.includes(target)) {
        game.waiting = w;
        game.pendingTask = { kind: 'challenge_offer', seatId: w.seatId };
        throw bad('Choose someone to challenge');
      }
      startChallenge(game, target);
      return game.entries.slice(before);
    }

    // Validate the extras before the engine changes anything
    const speaking = ['speak', 'confront_turn', 'testify', 'chat'].includes(w.kind) && !input.skip && !(w.kind === 'chat' && input.end);
    let claim = speaking ? readClaim(game, input.claim) : null;
    const problems = claimProblems(game, claim);
    if (problems.length) throw bad(problems.join('\n')); // one problem per line: the UI translates them one by one
    if (speaking && !claim) claim = await spokenClaim(game, input.text, w.kind === 'chat' ? w.partner : null);
    let witness = null;
    if (w.kind === 'confront_turn' && input.witness && !input.end) {
      witness = String(input.witness);
      if (!witnessOptions(game).includes(witness)) throw bad('That character cannot be called as a witness now');
    }
    const partner = w.kind === 'chat' ? w.partner : null;

    await submitPlayer(game, input);
    if (claim) applyClaim(game, claim, { privateTo: partner });
    if (witness) addWitness(game, witness);
    return game.entries.slice(before);
  }

  return { beforeStep, submit, witnessOptions, playerSeat };
}
