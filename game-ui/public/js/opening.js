// The opening, played before Day 1 of a player's game (about a minute; all of it can be skipped):
//   1. wake       black screen, lines one after another: an alarm, life support rebooting, a cryo pod, no memory
//   2. broadcast  the bridge; the ship's AI (SHIP) explains where everyone stands
//   3. crew       everyone walks in, one at a time, with one line each (lang tables: intro.<id>)
//   4. private    SHIP speaks to the player alone: "...We meet again. This is loop N, isn't it?"
//   5. glitch     static, then Day 1
// The loop counter is kept in this browser. Loop 2 and later get a short version ("You wake again.",
// the loop number, static). Options > Game > Opening can force the full version or turn it off.
// Skip ▸▸ (top right) or Esc skips the rest; a click, Space or Enter moves on one line.
// SHIP and the crew speak their lines aloud in English (voice.js; the ship's voice is 'ship').
import { h, $, mount, sleep } from './dom.js';
import { S } from './store.js';
import * as stage from './stage.js';
import * as dlg from './dialogue.js';
import { charImg } from './assets.js';
import { sfx } from './audio.js';
import { t, lang, charName, titleOf } from './i18n.js';
import { accentOf } from './cast.js';
import * as voice from './voice.js';

const LOOP_KEY = 'hl-loop';
const SHIP = () => ({ name: t('op.ship'), title: t('op.shipTitle'), acc: '#7fe3ff' });

let run = null; // { skipped, skip(), poke } while the opening plays

export const active = () => !!run;

// A click / Space / Enter during the black-screen parts. Returns true when the opening used it.
export function poke() {
  if (!run?.poke) return false;
  run.poke();
  return true;
}

export function skip() {
  run?.skip();
}

function nextLoop() {
  let n = 1;
  try {
    n = (Number(localStorage.getItem(LOOP_KEY)) || 0) + 1;
    localStorage.setItem(LOOP_KEY, String(n));
  } catch {
    /* private mode: every game is loop 1 */
  }
  return n;
}

// How long a line stays before moving on by itself (a Chinese character carries more than a Latin letter)
const readMs = (text) => 1000 + text.length * (lang() === 'zh' ? 115 : 45);

// Plays the opening (S.game must already be set). Resolves when Day 1 may begin.
export async function playOpening() {
  const pref = S.settings.opening || 'auto';
  if (pref === 'off') return;
  const loop = nextLoop();
  const full = pref === 'full' || loop === 1;

  let wake;
  const skipped = new Promise((r) => { wake = r; });
  run = { skipped: false, poke: null, skip: () => { if (!run || run.skipped) return; run.skipped = true; wake(); } };
  const layer = h('div.layer.op-layer');
  const skipBtn = h('button.op-skip', { onclick: (e) => { e.stopPropagation(); run?.skip(); } }, t('op.skip'));
  layer.appendChild(skipBtn);
  $('#stage').appendChild(layer);
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    run?.skip();
  };
  window.addEventListener('keydown', onKey, true);
  // Every wait races the skip; after a skip the steps below fall straight through
  const step = (p) => Promise.race([p, skipped]);
  const over = () => run.skipped;

  try {
    if (full) await fullOpening(layer, loop, step, over);
    else await shortOpening(layer, loop, step, over);
    if (!over()) await step(glitch(layer));
  } finally {
    window.removeEventListener('keydown', onKey, true);
    dlg.reset();
    dlg.hide();
    // Black until the director's Day 1 card replaces it, so the bridge does not flash in between
    mount($('#cutin'), h('div.cut.black'));
    layer.remove();
    mount($('#scene'));
    $('#stage').classList.remove('op-private', 'op-glitching');
    run = null;
  }
}

// ───────────── the full version ─────────────

async function fullOpening(layer, loop, step, over) {
  // Every voiced line, in order: the next few are made while the earlier ones play (the first while the wake lines show)
  const crew = S.game.seats.filter((x) => !x.isPlayer);
  const intro = (id) => (t(`intro.${id}`) === `intro.${id}` ? t('intro.default') : t(`intro.${id}`));
  const lines = [
    ...['op.b1', 'op.b2', 'op.b3', 'op.b4', 'op.b5'].map((k) => ({ who: 'ship', text: t(k) })),
    ...crew.map((s) => ({ who: s.id, text: intro(s.id) })),
    { who: 'ship', text: t('op.again1') },
    { who: 'ship', text: t('op.again2', { n: loop }) },
  ];
  let vi = 0;
  const voiced = () => {
    voice.ahead(lines.slice(vi));
    return lines[vi++];
  };
  voice.ahead(lines);

  // 1. wake
  const black = h('div.op-black', h('div.op-lines'));
  layer.prepend(black);
  sfx('alarm');
  await step(showLines($('.op-lines', black), ['op.wake1', 'op.wake2', 'op.wake3', 'op.wake4']));
  if (over()) return;
  black.classList.add('out');

  // 2. broadcast on the bridge
  stage.setScene('opening', { force: true });
  const holo = shipHolo();
  mount($('#scene'), holo);
  await step(sleep(700));
  black.remove();
  for (const k of ['op.b1', 'op.b2', 'op.b3', 'op.b4', 'op.b5']) {
    if (over()) return;
    await step(dlg.say({ plate: SHIP, text: () => t(k), tone: 'ship', quick: readMs(t(k)), voice: voiced() }));
  }

  // 3. the crew walks in, each with a character card (personality + catchphrase) beside them
  holo.classList.add('docked');
  for (const s of crew) {
    if (over()) return;
    $('.op-crew')?.remove();
    $('.cc-card')?.remove();
    $('#scene').appendChild(h('div.speaker.enter.op-crew', charImg(s.id)));
    const card = charCard(s);
    if (card) $('#scene').appendChild(card);
    const text = () => intro(s.id);
    // The card is read too: the line stays a little longer than the line alone would
    await step(dlg.say({ speaker: s.id, text, quick: readMs(text()) + (card ? 1600 : 0), voice: voiced() }));
  }
  if (over()) return;

  // 4. SHIP, to the player alone
  $('.op-crew')?.remove();
  $('.cc-card')?.remove();
  holo.classList.remove('docked');
  holo.classList.add('close');
  $('#stage').classList.add('op-private');
  await step(sleep(500));
  for (const text of [() => t('op.again1'), () => t('op.again2', { n: loop })]) {
    if (over()) return;
    await step(dlg.say({ plate: SHIP, text, tone: 'ship private', quick: readMs(text()) + 600, voice: voiced() }));
  }
}

// ───────────── loop 2 and later ─────────────

async function shortOpening(layer, loop, step, over) {
  const black = h('div.op-black', h('div.op-lines'), h('div.op-loop'));
  layer.prepend(black);
  sfx('alarm');
  await step(showLines($('.op-lines', black), ['op.loopWake']));
  if (over()) return;
  $('.op-loop', black).textContent = t('op.loop', { n: loop });
  $('.op-loop', black).classList.add('on');
  await step(waitOrPoke(2200));
}

// ───────────── pieces ─────────────

// A character's card for the walk-in: name, position, a one-line personality and their catchphrase
// (lang tables: card.<id>, catch.<id>). None for a character without a card.
export function charCard(s) {
  const has = (k) => t(k) !== k;
  if (!has(`card.${s.id}`)) return null;
  const name = String(charName(s.id, s.name));
  return h('div.cc-card', { style: { '--acc': accentOf(s.id) } },
    h('div.cc-nm', h('b', name.slice(0, 1)), name.slice(1)),
    h('div.cc-ttl', titleOf(s.id, s.title)),
    h('div.cc-p', t(`card.${s.id}`)),
    has(`catch.${s.id}`) ? h('div.cc-q', h('small', t('book.catchphrase')), `“${t(`catch.${s.id}`)}”`) : null);
}

// Shows the lines in `box` one after another, each whole at once. A poke moves on to the next line.
async function showLines(box, keys, { gap = 1500 } = {}) {
  for (const k of keys) {
    if (!run || run.skipped) return;
    box.appendChild(h('p', t(k)));
    await waitOrPoke(gap);
  }
}

function waitOrPoke(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      if (run) run.poke = null;
      resolve();
    }
    if (run) run.poke = finish;
  });
}

// The ship's AI: a ring of light with an eye in it, drawn here (no art file needed)
function shipHolo() {
  const ticks = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    const r1 = i % 4 ? 182 : 170;
    return `<line x1="${(200 + Math.cos(a) * r1).toFixed(1)}" y1="${(200 + Math.sin(a) * r1).toFixed(1)}" x2="${(200 + Math.cos(a) * 192).toFixed(1)}" y2="${(200 + Math.sin(a) * 192).toFixed(1)}"/>`;
  }).join('');
  const el = h('div.op-holo');
  el.innerHTML = `<svg viewBox="0 0 400 400" aria-hidden="true">
    <defs><radialGradient id="op-eye" cx="50%" cy="50%"><stop offset="0" stop-color="#e8fdff"/><stop offset=".35" stop-color="#7fe3ff"/><stop offset="1" stop-color="#0a3a52" stop-opacity="0"/></radialGradient></defs>
    <g class="spin" fill="none" stroke="#7fe3ff" stroke-width="2" opacity=".75">${ticks}<circle cx="200" cy="200" r="196" stroke-dasharray="6 10"/></g>
    <g class="spin2" fill="none" stroke="#7fe3ff" opacity=".55"><circle cx="200" cy="200" r="140" stroke-width="1.5" stroke-dasharray="80 30 10 30"/></g>
    <circle cx="200" cy="200" r="96" fill="url(#op-eye)" opacity=".55"/>
    <path class="lid" d="M110 200 Q200 140 290 200 Q200 260 110 200 Z" fill="rgba(6,20,28,.7)" stroke="#bff4ff" stroke-width="3"/>
    <g class="pupil"><circle cx="200" cy="200" r="24" fill="#7fe3ff" opacity=".9"/><ellipse cx="200" cy="200" rx="5" ry="19" fill="#06202c"/><circle cx="192" cy="191" r="4" fill="#fff"/></g>
  </svg>`;
  return el;
}

// Static over the scene, which shakes and splits, then black
let noiseURL = '';
function noise() {
  if (noiseURL) return noiseURL;
  const c = document.createElement('canvas');
  c.width = c.height = 200;
  const x = c.getContext('2d');
  const img = x.createImageData(200, 200);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  noiseURL = c.toDataURL();
  return noiseURL;
}

async function glitch(layer) {
  sfx('static');
  const stageEl = $('#stage');
  layer.appendChild(h('div.op-glitch', h('div.noise', { style: { backgroundImage: `url(${noise()})` } }), h('div.bars')));
  stageEl.classList.add('op-glitching');
  try {
    await sleep(1150);
  } finally {
    stageEl.classList.remove('op-glitching');
  }
}
