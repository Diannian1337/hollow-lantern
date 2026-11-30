// Which role claims were lies, once the truth is known (the post-game review in review.js, and the Log).
//
// The engine lets a real Engineer, Doctor, Guardian Angel or Stay-behind report only the truth
// (engine.js validateClaim; the player's claims go through the same check), so a claim of one's own role
// is true. Any other claim is a fake claim (a Wolf, the Traitor, or a Crew member bluffing). A fake
// claim's report is then held against the truth: a scan or exam result against the target's real side,
// a named Stay-behind partner against that character's real role. A fake Guardian Angel protected nobody.
import { t } from './i18n.js';

const sideOf = (role) => (role === 'wolf' ? 'wolf' : 'human');

// { lie: false } for a true claim; { lie: true, real, claimed, truth?, falseResult?, partnerRole? } for a
// fake one; null when the claimer's role is not known (no truth yet)
export function judgeClaim(c, by, seats) {
  if (!c || !by?.role) return null;
  if (by.role === c.role) return { lie: false, claimed: c.role };
  const target = c.target ? seats.find((s) => s.id === c.target) : null;
  const v = { lie: true, real: by.role, claimed: c.role };
  if (target?.role && (c.role === 'engineer' || c.role === 'doctor') && c.result) {
    v.truth = sideOf(target.role);
    v.falseResult = c.result !== v.truth;
  }
  if (target?.role && c.role === 'staybehind') v.partnerRole = target.role;
  return v;
}

// Every claim line in `entries` (speeches, testimonies, private talks), judged, in order: [{ e, v }]
export function claimLines(entries, seats) {
  const out = [];
  for (const e of entries || []) {
    if (!e.claim || !e.seatId) continue;
    const by = seats.find((s) => s.id === e.seatId);
    const v = judgeClaim(e.claim, by, seats);
    if (v) out.push({ e, v });
  }
  return out;
}

// Totals for the review's headline: lie lines, liars, fake role claims and false results (each counted once)
export function lieStats(lines) {
  const lies = lines.filter((x) => x.v.lie);
  const key = (x, k) => `${x.e.seatId}|${k}`;
  return {
    lies: lies.length,
    liars: new Set(lies.map((x) => x.e.seatId)).size,
    fakes: new Set(lies.map((x) => key(x, x.v.claimed))).size,
    falseResults: new Set(lies.filter((x) => x.v.falseResult).map((x) => key(x, x.e.claim.target))).size,
    honest: lines.length - lies.length,
  };
}

// The verdict in words, one sentence per fact: [kind, text]. kind: 'true' | 'fake' | 'false' | 'luck'
export function verdictLines(v, e, nameOf) {
  const who = nameOf(e.seatId);
  const tn = e.claim.target ? nameOf(e.claim.target) : '';
  if (!v.lie) return [['true', t('rv.trueClaim', { who, real: t(`rv.as.${v.claimed}`) })]];
  const out = [['fake', t('rv.fakeClaim', { who, real: t(`rv.as.${v.real}`), claimed: t(`rv.as.${v.claimed}`) })]];
  if (v.truth) out.push([v.falseResult ? 'false' : 'luck', t(v.falseResult ? (v.truth === 'wolf' ? 'rv.reallyWolf' : 'rv.reallyHuman') : 'rv.luck', { t: tn })]);
  if (v.partnerRole) out.push([v.partnerRole === 'staybehind' ? 'luck' : 'false', t('rv.partnerIs', { t: tn, real: t(`rv.as.${v.partnerRole}`) })]);
  if (v.claimed === 'guardian' && e.claim.target) out.push(['false', t('rv.noProtect', { who, t: tn })]);
  return out;
}
