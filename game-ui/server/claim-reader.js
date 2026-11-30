// Reads a role claim out of the player's own words. Typing "I am the Engineer, I scanned Rue: Wolf"
// (or "我是留守人员，我的搭档是芬恩") counts the same as presenting the claim with the claim builder.
//
// A line that mentions no role or ability word is passed over without a call. Otherwise one short
// low-effort model call fills the engine's claim fields (claim_role, claim_target, claim_result).
// In Mock games a simple keyword reading stands in for the model, so the path can be tested offline.
// The caller validates the result like any other claim; a failed or unclear reading is no claim.

const HINT = /engineer|doctor|guardian|angel|stay[- ]?behind|scan|examin|protect|guard|partner|工程师|医生|守护|天使|留守|搭档|扫描|扫了|查验|查了|验了|检查|守了|保护/i;

const SYSTEM = `You read one line that a player in a social-deduction game aboard a starship has just said, and report whether the speaker claims a special role for themselves.

The roles that can be claimed:
- engineer: each evening scans one character and learns "wolf" or "human".
- doctor: each morning learns whether a character sent to the Cold on an earlier day was a "wolf" or a "human".
- guardian (the Guardian Angel): protects one character each night.
- staybehind (a Stay-behind): there are two, and each knows who the other one is.

Fill claim_role, claim_target and claim_result. Leave every other field empty: "" for text, false for yes/no fields, "none" for evidence.
- Only a claim about the speaker themselves counts ("I am the Engineer", "我是工程师", "I'm one of the Stay-behinds"). Reporting a result of one's own ability counts as claiming that role, even without naming it: "I scanned you, Laszlo, and you are a Wolf" is an engineer claim (target laszlo, result wolf), "I protected Nell last night" a guardian claim, "我昨晚守了奈尔" too. Saying that someone else holds a role, asking about a role, doubting or quoting someone else's claim, a denial ("I am not the Doctor") or a hypothetical ("if I were the Engineer") is no claim: claim_role "none".
- engineer: claim_target is the id of the character the speaker says they scanned, and claim_result what they say the scan showed. If they report several scans, use the last one. With no scan reported, claim_target is "" and claim_result "none".
- doctor: claim_target is the id of the character sent to the Cold whose result they report, and claim_result that result.
- guardian: claim_target is the id of the character they say they protected, if they name one. claim_result is "none".
- staybehind: claim_target is the id of the other Stay-behind they name as their partner, if they name one. claim_result is "none".
- Use only ids from the character list. Names may be written in English or in Chinese. Wolf, 狼, 狼人 mean "wolf"; Human, 人类, 好人 mean "human".`;

export function createClaimReader({ callModel }) {
  function castList(game) {
    return game.seats.map((s) => `${s.id}: ${s.name}${s.alive ? '' : ' (no longer aboard)'}`).join('\n');
  }

  // Mock: the first role word decides the role, the first other character named is the target
  function mockReading(game, me, text) {
    const role = /stay[- ]?behind|留守|搭档|partner/i.test(text) ? 'staybehind'
      : /engineer|scan|工程师|扫描|扫了|查验|查了|验了/i.test(text) ? 'engineer'
        : /doctor|examin|医生|检查/i.test(text) ? 'doctor'
          : /guardian|angel|protect|guard|守护|天使|守了|保护/i.test(text) ? 'guardian'
            : 'none';
    // Only "I am ..." lines; "X is the Engineer" or "I am not ..." is no claim
    if (role === 'none' || !/我是|我就是|我才是|\bI am\b|\bI'm\b|my partner|我的搭档/i.test(text) || /\bnot\b|不是/i.test(text)) return { claim_role: 'none' };
    let target = '';
    let at = Infinity;
    for (const s of game.seats) {
      const i = s.id === me.id ? -1 : text.indexOf(s.name);
      if (i >= 0 && i < at) { at = i; target = s.id; }
    }
    const result = role === 'engineer' || role === 'doctor'
      ? (/wolf|狼/i.test(text) ? 'wolf' : /human|人类|好人/i.test(text) ? 'human' : 'none')
      : 'none';
    return { claim_role: role, claim_target: target, claim_result: result };
  }

  // Returns { role, target, result } (the claim builder's shape) or null
  async function read(game, me, text) {
    const line = String(text || '').trim();
    if (!line || !HINT.test(line)) return null;
    let res;
    try {
      // game.callModel: after a rewind the same words get the same reading (server/timeline.js)
      res = await (game.callModel || callModel)({
        provider: game.provider,
        effort: 'low',
        systemBlocks: [{ text: SYSTEM, cache: true }],
        userBlocks: [{ text: `Characters (id: name):\n${castList(game)}\n\nThe speaker is ${me.name} (${me.id}).\n\nWhat they said:\n${line}`, cache: false }],
        mock: () => mockReading(game, me, line),
      });
    } catch (e) {
      console.warn(`[claim-reader] ${e.message}`); // the line still goes through, as words only
      return null;
    }
    const o = res?.output;
    if (!o || !o.claim_role || o.claim_role === 'none') return null;
    return { role: o.claim_role, target: o.claim_target || '', result: o.claim_result || 'none' };
  }

  return { read };
}
