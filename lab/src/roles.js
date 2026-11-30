// Role table. To add a role later, add an entry here, a matching prompts/role_xxx.md and a line in
// prompts/roles_public.md, add it to SETUPS, and handle its nightAction in the evening flow in engine.js.
//   team:    which side the role wins with ('wolf' or 'human')
//   isWolf:  what scans see. Only real Wolves show up as "a Wolf" to the Engineer and the Doctor;
//            the Traitor is on the wolf team but is a Human.
//   claims:  which roles this role may claim (a real Engineer, Doctor, Guardian Angel or Stay-behind
//            may only claim their own role; the wolf team may lie; Crew may fake an ability role as bait)
export const ROLES = {
  wolf: {
    label: 'Wolf',
    team: 'wolf',
    isWolf: true,
    nightAction: 'kill',   // one Wolf chooses the attack each evening (see engine.js)
    claims: ['engineer', 'doctor', 'guardian', 'staybehind'],
    promptFile: 'role_wolf.md',
  },
  traitor: {
    label: 'Traitor',
    team: 'wolf',
    isWolf: false,
    nightAction: null,
    claims: ['engineer', 'doctor', 'guardian', 'staybehind'],
    promptFile: 'role_traitor.md',
  },
  engineer: {
    label: 'Engineer',
    team: 'human',
    isWolf: false,
    nightAction: 'check',
    claims: ['engineer'],
    promptFile: 'role_engineer.md',
  },
  doctor: {
    label: 'Doctor',
    team: 'human',
    isWolf: false,
    nightAction: null,     // learns automatically each morning about the character voted out the day before
    claims: ['doctor'],
    promptFile: 'role_doctor.md',
  },
  guardian: {
    label: 'Guardian Angel',
    team: 'human',
    isWolf: false,
    nightAction: 'guard',
    claims: ['guardian'],
    promptFile: 'role_guardian.md',
  },
  staybehind: {
    label: 'Stay-behind',
    plural: 'Stay-behinds',
    team: 'human',
    isWolf: false,
    nightAction: null,     // no ability: the two Stay-behinds simply know each other is a Human
    claims: ['staybehind'],
    promptFile: 'role_staybehind.md',
  },
  crew: {
    label: 'Crew',
    team: 'human',
    isWolf: false,
    nightAction: null,
    claims: ['engineer', 'doctor', 'guardian'], // only as bait
    promptFile: 'role_crew.md',
  },
};

// Roles that can be claimed
export const CLAIMABLE = ['engineer', 'doctor', 'guardian', 'staybehind'];

// Roles in every game, by number of players (user's table, 2026-11-25). Stay-behinds always come
// as a pair.
// Three preset table sizes (user, 2026-11-25): 8 (quick), 10 (standard, the default) and 12 (large).
// In each, the second miss (a non-Wolf or the Traitor sent to the Cold), with the night attacks, lets the
// Wolves draw level and win, unless the Guardian Angel has saved someone. (With 2 Wolves in 10 players it
// took a third miss, and the Humans won about 80% of the test games.) Each size adds something: 8 has the core roles,
// 10 adds the Stay-behind pair and a third Wolf, 12 adds a fourth Wolf and a second Crew member.
export const SETUPS = {
  8: { wolf: 2, traitor: 1, engineer: 1, doctor: 1, guardian: 1, staybehind: 0, crew: 2 },
  10: { wolf: 3, traitor: 1, engineer: 1, doctor: 1, guardian: 1, staybehind: 2, crew: 1 },
  12: { wolf: 4, traitor: 1, engineer: 1, doctor: 1, guardian: 1, staybehind: 2, crew: 2 },
};
export const PLAYER_COUNTS = [8, 10, 12];
export const MIN_PLAYERS = 8;
export const MAX_PLAYERS = 12;
export const DEFAULT_PLAYERS = 10;
export const DEFAULT_SETUP = SETUPS[DEFAULT_PLAYERS];

// "Wolf" / "Wolves", "Stay-behind" / "Stay-behinds", "Crew" / "Crew"
export function roleName(role, n) {
  const R = ROLES[role];
  if (n === 1 || role === 'crew') return R.label;
  return R.plural || (role === 'wolf' ? 'Wolves' : R.label + 's');
}
