// Full-screen moments: day cards, phase banners, CHALLENGE!, deaths, the Cold, role reveal,
// night reports, the claim card. Each returns a promise that resolves when it is over.
// A click or Space skips ahead (after a short minimum so nothing flashes by unseen).
// Each cut-in is built by a function, and texts passed in may be functions too: the cut-in on screen
// is built again when the language changes (relang), so it switches with everything else.
import { h, $, mount, sleep } from './dom.js';
import { S, nameOf, seat, isMe } from './store.js';
import { charImg, bgURL } from './assets.js';
import { t, roleName, list, sys } from './i18n.js';
import { sfx } from './audio.js';
import { claimLine } from './stage.js';

const root = $('#cutin');
let skipper = null;
let held = null;      // { el, make } for the cut-in on screen
let claimShown = null; // [seatId, claim] for the claim card on screen

const val = (x) => (typeof x === 'function' ? x() : x);

// Returns true when a cut-in consumed the skip
export function skip() {
  if (!skipper) return false;
  skipper();
  return true;
}

export const active = () => !!skipper;

// The language changed: build the cut-in and the claim card on screen again
export function relang() {
  if (held && !held.el.classList.contains('out')) held.el.replaceChildren(...held.make().childNodes);
  if (claimShown && document.querySelector('#claim-card')) showClaim(...claimShown, { quiet: true });
}

async function hold(make, { ms = 1800, min = 500, click = true, auto = true } = {}) {
  const el = make();
  held = { el, make };
  mount(root, el);
  const t0 = performance.now();
  await new Promise((resolve) => {
    let timer = null;
    const done = () => {
      if (performance.now() - t0 < min) return;
      clearTimeout(timer);
      skipper = null;
      resolve();
    };
    if (click) {
      el.addEventListener('click', (e) => { e.stopPropagation(); done(); });
      skipper = done;
    }
    if (auto || S.settings.auto) timer = setTimeout(() => { skipper = null; resolve(); }, ms);
  });
  el.classList.add('out');
  if (held?.el === el) held = null;
  await sleep(380);
  if (el.parentNode === root) root.removeChild(el);
}

// A cut-in built elsewhere (rewind.js): make() returns the element, opts as for hold()
export const show = (make, opts) => hold(make, opts);

export async function dayCard(day, sub = () => t('n.dayMorning')) {
  sfx('day');
  await hold(() => h('div.cut.black', h('div.daycard', h('div.d', t('day', { n: day })), h('div.line'), h('div.p', val(sub)))), { ms: 2200, min: 800 });
}

// card: a function returning [title, sub, theme]
export async function sweep(card) {
  const theme = card()[2] || '';
  await hold(() => {
    const [title, sub] = card();
    return h('div.cut', h(`div.sweep.${theme}`, h('h1', title), sub ? h('p', sub) : null));
  }, { ms: 1600, min: 600 });
}

export async function challenge(by, target) {
  sfx('challenge');
  await hold(() => h('div.cut.challenge-cut',
    h('div.tgt', charImg(target)),
    h('div.slash'),
    h('div.who', charImg(by)),
    h('h1', t('cut.challenge')),
    h('div.line', isMe(by) ? t('cut.youPoint', { target: nameOf(target) }) : t('cut.points', { by: nameOf(by), target: isMe(target) ? t('youLc') : nameOf(target) }))), { ms: 1900, min: 900 });
}

const CRACK = 'M260 0 L232 120 L290 210 L240 330 L300 430 L262 560 M232 120 L160 160 M290 210 L380 236 M240 330 L170 380 M300 430 L390 470';

export async function death(id, text) {
  sfx('death');
  await hold(() => {
    const crack = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    crack.setAttribute('class', 'crack');
    crack.setAttribute('viewBox', '0 0 520 640');
    crack.innerHTML = `<path d="${CRACK}"/>`;
    return h('div.cut.death-cut', h('div.pic', charImg(id)), crack, h('h1', t(isMe(id) ? 'cut.taken' : 'cut.found')), h('p', val(text)));
  }, { ms: 4200, min: 1500, auto: false });
}

export async function cold(id, text) {
  sfx('cold');
  const bg = bgURL('cold');
  await hold(() => h('div.cut.cold-cut', bg ? h('img.cut-bg', { src: bg, alt: '' }) : null, h('div.pic', charImg(id)), h('div.frost'), h('h1', t('cut.cold')), h('p', val(text))), { ms: 4000, min: 1400, auto: false });
}

export async function stamp(title, small = '') {
  await hold(() => h('div.cut', h('div.stamp', val(title), val(small) ? h('small', val(small)) : null)), { ms: 1400, min: 500 });
}

// Day 1: who you are this game
export async function roleReveal() {
  const meSeat = S.game.seats.find((s) => s.isPlayer);
  const kit = S.game.ui.claimKit;
  const wolfTeam = kit.team === 'wolf';
  const make = () => {
    const partners = S.game.seats.filter((s) => !s.isPlayer && s.role === 'wolf').map((s) => nameOf(s.id));
    const mate = kit.partner ? nameOf(kit.partner) : null;
    return h('div.cut', { style: { background: 'rgba(0,0,0,.82)' } },
      h('div.role-card.panel',
        h('div.k', t('cut.secretRole', { name: nameOf(meSeat.id) })),
        h(`h1.${wolfTeam ? 'wolf' : 'human'}`, roleName(kit.role, kit.roleLabel)),
        h('div.team', t(wolfTeam ? 'cut.teamWolf' : 'cut.teamHuman')),
        h('div.blurb', kit.role ? t(`blurb.${kit.role}`) : ''),
        kit.role === 'wolf' ? h('div.partners', partners.length ? t('cut.pack', { names: list(partners) }) : t('cut.alone')) : null,
        mate ? h('div.partners', { style: { color: 'var(--human)' } }, t('cut.partner', { name: mate })) : null,
        S.game.rewind ? h('div.goal', t('cut.goal', { n: S.game.rewind.max || 20 })) : null,
        h('div', { style: { marginTop: '26px' } }, h('button.btn.primary', t('cut.takeSeat')))));
  };
  const card = make();
  held = { el: card, make };
  mount(root, card);
  const t0 = performance.now();
  await new Promise((resolve) => {
    // A stray click right as the card appears must not dismiss it unseen
    skipper = () => { if (performance.now() - t0 < 1200) return; skipper = null; resolve(); };
    card.addEventListener('click', (e) => { if (!e.target.closest('.btn')) return; e.stopPropagation(); skipper?.(); });
  });
  card.classList.add('out');
  if (held?.el === card) held = null;
  await sleep(380);
  card.remove();
}

// A night result only the player sees: a scan, a protection, an attack order, the Doctor's exam
export async function report(e) {
  sfx('report');
  const target = e.target;
  await hold(() => {
    const tn = nameOf(target);
    let kicker = t('rep.report');
    let head = '';
    let cls = '';
    let line = e.text.replace(/^\[[^\]]+\]\s*/, '');
    if (/^\[Engineer\]/.test(e.text)) {
      kicker = t('rep.scan');
      cls = /a Wolf/.test(e.text) ? 'wolf' : 'human';
      head = t(cls === 'wolf' ? 'role.wolf' : 'human');
      line = t(cls === 'wolf' ? 'rep.isWolf' : 'rep.isHuman', { t: tn });
    } else if (/^\[Doctor\]/.test(e.text)) {
      kicker = t('rep.exam');
      cls = /a Wolf/.test(e.text) ? 'wolf' : 'human';
      head = t(cls === 'wolf' ? 'role.wolf' : 'human');
      line = t(cls === 'wolf' ? 'rep.wasWolf' : 'rep.wasHuman', { t: tn });
    } else if (/^\[Guardian Angel\]/.test(e.text)) {
      kicker = t('rep.guard');
      head = t('rep.protected');
      line = t('rep.watch', { t: tn });
    } else if (/^\[Wolf\]/.test(e.text)) {
      kicker = t('rep.pack');
      cls = 'wolf';
      head = t('rep.marked');
      line = isMe(e.seatId) ? t('rep.youPrey', { t: tn }) : t('rep.prey', { who: nameOf(e.seatId), t: tn });
    } else line = sys(line);
    return h('div.cut', { style: { background: 'rgba(0,0,0,.78)' } },
      h('div.report.panel', h('div.k', kicker), target ? h('div.pic', charImg(target)) : null, h(`h1.${cls}`, head), h('p', line)));
  }, { ms: 3600, min: 900, auto: false });
}

// The claim card sits next to the dialogue until the next line
export function showClaim(seatId, c, { quiet = false } = {}) {
  clearClaim();
  claimShown = [seatId, c];
  if (!quiet) sfx('claim');
  const role = roleName(c.role);
  const tn = c.target ? nameOf(c.target) : '';
  let what = t(c.role === 'staybehind' ? 'cc.noPartner' : 'cc.noResult');
  if (c.target && c.role === 'guardian') what = t('cc.protected', { t: tn });
  else if (c.target && c.role === 'staybehind') what = t('cc.partner', { t: tn });
  else if (c.target) {
    const wolf = c.result === 'wolf';
    what = h('span', t(c.role === 'doctor' ? 'cc.was' : 'cc.is', { t: tn }), h(`span.${wolf ? 'wolf' : 'human'}`, t(wolf ? 'cc.wolf' : 'cc.human')));
  }
  // In a confrontation the card lands on the claimer's side, below the faces: the accused's on the right,
  // the challenger's and a witness's on the left
  const side = S.confront && document.getElementById('stage')?.dataset.scene === 'confront' && S.confront.accused === seatId ? '.at-r' : '';
  const el = h(`div.claim-card${side}`, { id: 'claim-card', title: claimLine(seatId, c) },
    h('div.k', isMe(seatId) ? t('cc.youClaim') : t('cc.claims', { name: nameOf(seatId) })), h('div.r', role), h('div.w', what));
  document.querySelector('#hud').appendChild(el);
}

export function clearClaim() {
  document.querySelector('#claim-card')?.remove();
}

export function clearAll() {
  skipper = null;
  held = null;
  claimShown = null;
  mount(root);
  clearClaim();
}

export { seat };
