// The dialogue: nameplate, text, click/Space to advance, Auto mode, and the text-input
// mode used on the player's turn. There is no box: the name and text sit on the shade at the bottom
// of the scene (hud.js). The nameplate is a diamond behind the speaker's initial, in their color,
// then the rest of the name, their title, and a thin rule. The "next" mark is a small diamond at the
// bottom right. A line appears all at once (no typewriter effect: the user found it tiring).
// Text, tags and nameplates may be given as functions: the line on screen is drawn again from them
// when the language changes (relang), so it switches with everything else.
// A line may be voiced (voice.js): the text still appears at once; the voice stops when the line is left,
// and Auto (or a `quick` line) waits for the voice to finish before moving on.
import { h, $, mount, svg, sleep } from './dom.js';
import { S, seat, isMe, nameOf } from './store.js';
import { t, titleOf, sys } from './i18n.js';
import { accentOf } from './cast.js';
import { sfx } from './audio.js';
import * as voice from './voice.js';

const VOICE_GAP = 350;   // ms after a voice ends before Auto moves on
const VOICE_LATE = 1500; // ms past the reading time to wait for a voice that has not started yet

const root = $('#dialogue');
let box = null;
let pending = null;  // { resolve, text, quick, timer } while waiting for the player to advance
let gen = 0;         // bumped by reset(): a line from before it never waits for the player
let redraw = null;   // draws the line on screen again (relang)

const val = (x) => (typeof x === 'function' ? x() : x);

function ensureBox() {
  if (!box) {
    box = h('div.dlg', { onclick: (e) => { if (!box.classList.contains('input')) { e.stopPropagation(); advance(); } } });
    root.appendChild(box);
  }
  box.classList.remove('hidden');
  return box;
}

// In a confrontation the accused stands on the right, so their nameplate goes there too
function sideCls(id) {
  return id && S.confront?.accused === id && document.getElementById('stage')?.dataset.scene === 'confront' ? ' side-r' : '';
}

export function plateFor(id) {
  const s = seat(id);
  if (!s) return null;
  return plateOf({ name: nameOf(id), title: isMe(id) ? t('you') : titleOf(id, s.title), acc: accentOf(id) });
}

// A nameplate for someone who has no seat (the ship's AI in the opening)
function plateOf({ name, title, acc }) {
  name = String(name || '');
  return [
    h('div.dia', { style: { '--acc': acc } }),
    h('div.nm', h('span.first', { style: { color: acc } }, name.slice(0, 1)), h('span.rest', name.slice(1))),
    h('div.ttl', title || ''),
    h('div.rule'),
  ];
}

// Font size steps for long lines (the text area is about 940 x 170 stage px)
function sizeClass(len) {
  return len > 430 ? 's3' : len > 310 ? 's2' : len > 230 ? 's1' : '';
}

function nextMark() {
  return svg('0 0 60 60', `<g fill="none" stroke="#e9dcc4" stroke-linejoin="round">
    <path d="M30 3 L57 30 L30 57 L3 30 Z" stroke-width="2.5"/>
    <path d="M30 13 L47 30 L30 47 L13 30 Z" stroke-width="1.2" opacity=".6"/>
    <path d="M21 26 L30 35 L39 26" stroke="#ff9a45" stroke-width="3.5" stroke-linecap="round"/></g>`, 'next', 'meet');
}

// Shows one line and resolves when the player advances (click, Space/Enter) or Auto moves on.
//   speaker  seat id, or null for narration
//   text     the line (engine narration is translated here by sys()); may be a function
//   tone     '' | 'private' | 'wolf' | 'secret'
//   tags     small labels at the top right ('Challenger', 'Secret'...); may be a function
//   inner    an inner thought (spectator reveal mode)
//   quick    ms: move on by itself after this long (votes, short notices)
//   onShown  called once the line is on screen (used for the claim card)
//   plate    { name, title, acc } or a function returning it: a nameplate for a speaker without a seat (the ship's AI)
//   voice    { who, text }: speak this line in who's voice (voice.js); text is what is said
export async function say({ speaker = null, text = '', tone = '', tags = [], inner = '', quick = 0, onShown, plate = null, voice: spoken = null } = {}) {
  const b = ensureBox();
  const my = gen;
  const opts = { speaker, text, tone, tags, inner, plate };
  const line = drawLine(b, opts);
  redraw = () => { drawLine(b, opts); if (pending) b.classList.add('ready'); };
  // A line the player just sent is on screen already (echo) and has made its sound
  const again = echoed === `${speaker}|${line}`;
  echoed = null;
  if ((speaker || plate) && line && !again) sfx('blip');
  if (my !== gen) return;
  const v = spoken ? voice.speak(spoken.who, spoken.text) : null;
  onShown?.();
  b.classList.add('ready');
  try {
    await waitAdvance(line, quick, v);
  } finally {
    v?.stop();
  }
  b.classList.remove('ready');
}

// Draws one line into the box (nameplate, tags, text, inner thought, "next" mark); returns its text
function drawLine(b, { speaker = null, text = '', tone = '', tags = [], inner = '', plate = null }) {
  let line = String(val(text) ?? '');
  if (!speaker && !plate) line = sys(line);
  const tagList = val(tags) || [];
  b.className = `dlg${speaker || plate ? '' : ' narration'}${tone ? ' ' + tone : ''}${sideCls(speaker)}`;
  mount(b,
    h('div.plate', speaker ? plateFor(speaker) : plate ? plateOf(val(plate)) : null),
    tagList.length ? h('div.meta', tagList.map((tag) => h('span.tag', tag))) : null,
    h('div.body', h(`div.text${sizeClass(line.length) ? '.' + sizeClass(line.length) : ''}`, line), h('div.inner', inner ? t('thinks', { t: inner }) : '')),
    nextMark());
  fitText(b);
  return line;
}

// A long line (a player's four-line speech, a long inner thought) must not run under the Auto / Log /
// time shards pills at the bottom left (hud.js): the font steps down until the text ends above them.
export function fitText(b = box) {
  const body = b && $('.body', b);
  const text = body && $('.text', body);
  if (!text || !body.clientHeight) return;
  const inner = $('.inner', body);
  text.style.fontSize = '';
  if (inner) inner.style.fontSize = '';
  let max = body.clientHeight;
  const pills = document.querySelector('#hud .vn-pills');
  const br = body.getBoundingClientRect();
  const scale = br.height / body.clientHeight || 1;
  if (pills) {
    const pr = pills.getBoundingClientRect();
    if (pr.width && pr.right > br.left && pr.top > br.top) max = Math.min(max, (pr.top - br.top) / scale - 4);
  }
  const height = () => text.offsetHeight + (inner && inner.textContent ? inner.offsetHeight + 6 : 0);
  let size = parseFloat(getComputedStyle(text).fontSize) || 31;
  const innerSize = inner ? parseFloat(getComputedStyle(inner).fontSize) || 21 : 0;
  const start = size;
  while (height() > max && size > 15) {
    size -= 1;
    text.style.fontSize = `${size}px`;
    if (inner) inner.style.fontSize = `${Math.max(13, Math.round((innerSize * size) / start))}px`;
  }
}

// The player's own line, on screen the moment it is sent. The server answers a move only once what
// it starts is written (the reply in a private talk, the reading of a spoken claim), which can take
// a few seconds; until then small dots sit where the "next" mark will be. thinking(false) ends them.
// The same line is then presented as usual (say), without a second sound.
let echoed = null;
let echoing = false;
export function echo({ speaker, text, tone = '', tags = [] }) {
  const b = ensureBox();
  const opts = { speaker, text, tone, tags };
  const draw = () => {
    const line = drawLine(b, opts);
    if (echoing) b.appendChild(h('div.thinking.at-next', h('i'), h('i'), h('i')));
    return line;
  };
  echoing = true;
  const line = draw();
  redraw = draw;
  echoed = `${speaker}|${line}`;
  if (line) sfx('blip');
}

// Narration that stays on screen without waiting (e.g. while the player decides)
export function show({ speaker = null, text = '', tone = '' } = {}) {
  const b = ensureBox();
  let line = String(val(text) ?? '');
  if (!speaker) line = sys(line);
  b.className = `dlg${speaker ? '' : ' narration'}${tone ? ' ' + tone : ''}${sideCls(speaker)}`;
  mount(b, h('div.plate', speaker ? plateFor(speaker) : null), h('div.body', h(`div.text${sizeClass(line.length) ? '.' + sizeClass(line.length) : ''}`, line)));
  fitText(b);
  redraw = null; // a player's turn draws its own controls again (turns.relang)
}

// The language changed: draw the line on screen again in it
export function relang() {
  const note = box && $('.wait-note', box);
  if (note && thinkNote) note.textContent = thinkNote();
  // The dots alone (thinking) leave nothing to draw again: thinking() clears redraw
  if (box && !box.classList.contains('hidden') && !box.classList.contains('input')) redraw?.();
}

function autoDelay(text) {
  return (1100 + text.length * 32) * (Number(S.settings.autoDelay) || 1);
}

function waitAdvance(text, quick, v = null) {
  return new Promise((resolve) => {
    pending = { resolve, text, quick, voice: v, timer: null, armed: 0 };
    arm();
  });
}

function arm() {
  if (!pending) return;
  const p = pending;
  clearTimeout(p.timer);
  const my = ++p.armed;
  const live = () => pending === p && p.armed === my; // a click or a later arm() ends this wait
  const ms = p.quick || (S.settings.auto ? autoDelay(p.text) : 0);
  if (!ms) return;
  p.timer = setTimeout(() => {
    if (!live()) return;
    if (p.voice) waitVoice(p.voice, live);
    else advance();
  }, ms);
}

// The reading time is over: move on once the voice has finished too. A voice that has not started a moment
// later (the computer is busy) is given up on, so a line never hangs.
async function waitVoice(v, live) {
  if (!v.started && !v.finished) await Promise.race([v.playing, v.done, sleep(VOICE_LATE)]);
  if (!live()) return;
  if (!v.started) v.stop();
  else await v.done;
  if (!live()) return;
  await sleep(VOICE_GAP);
  if (live()) advance();
}

// Called when Auto is switched on or off while a line is waiting
export function rearm() {
  arm();
}

// Click / Space / Enter
export function advance() {
  if (pending) {
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    p.resolve();
  }
}

// Drops the line on screen: nothing waits for the player any more (used when the opening is skipped)
export function reset() {
  gen++;
  voice.stop();
  if (pending) {
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    p.resolve();
  }
}

export function isWaiting() {
  return !!pending;
}

// "Someone is thinking": shown while the next line is being generated. `note` (a function returning
// text) says what is going on when the lines being written are ones this viewer will not see.
// It takes over the box, the player's text field too: a move that was just sent shows the dots.
let thinkNote = null;
export function thinking(on, note = null) {
  const b = ensureBox();
  const old = $('.thinking', b);
  if (!on) {
    echoing = false;
    old?.remove();
    $('.wait-note', b)?.remove();
    thinkNote = null;
    return;
  }
  if (old) return;
  b.className = 'dlg narration';
  redraw = null;
  thinkNote = note;
  mount(b, note ? h('div.wait-note', note()) : null, h('div.thinking', h('i'), h('i'), h('i')));
}

// Player's turn: the box becomes a text field. Returns the <textarea>.
export function inputMode({ placeholder = t('input.default'), value = '', hint = '', tone = '' } = {}) {
  const b = ensureBox();
  redraw = null;
  // The field and its nameplate stay on the left even when the player is the accused: on the right the
  // nameplate would run into the column of buttons
  b.className = `dlg input${tone ? ' ' + tone : ''}`;
  const ta = h('textarea', { placeholder, maxLength: 400, spellcheck: false });
  ta.value = value;
  ta.addEventListener('click', (e) => e.stopPropagation());
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    // Ctrl+Enter sends (the main button of this turn)
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      document.querySelector('.dlg-actions .btn.primary:not(:disabled), .actbar .btn.primary:not(:disabled)')?.click();
    }
  });
  mount(b, h('div.plate', plateFor(S.game?.playerSeatId)), ta, hint ? h('div.hint', sys(hint)) : null);
  setTimeout(() => ta.focus(), 30);
  return ta;
}

export function hide() {
  voice.stop();
  if (box) box.classList.add('hidden');
}
