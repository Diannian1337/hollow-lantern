// Scene layer: backgrounds, characters on stage, the HUD of each scene (corner controls and caption
// from hud.js, the confrontation frame, the vote board). Everything here draws from the PRESENTED
// state in store.js.
import { h, $, $$, mount } from './dom.js';
import { S, seat, nameOf, isMe, isDead, aliveIds, tallyVotes } from './store.js';
import { charImg, bgURL, hasPortrait } from './assets.js';
import { t, roleName } from './i18n.js';
import { frame, setAutoPill } from './hud.js';

const stageEl = $('#stage');
const bgEl = $('#bg');
const sceneEl = $('#scene');
const hudEl = $('#hud');

let scene = null;
let variant = '';
let bgKey = '';
let speakerId = null;
// Whose cabin a private talk is in. Kept after the talk ends so its last lines stay in the same room.
let host = null;

export const currentScene = () => scene;


// ───────────── scenes ─────────────

export function setScene(name, opts = {}) {
  const v = opts.variant || '';
  if (name === 'chat' && S.chat) host = S.chat.b;
  const key = bgFor(name, v);
  // A new private talk in another cabin rebuilds the scene even though it is still 'chat'
  if (scene === name && v === variant && key === bgKey && !opts.force) return false;
  scene = name;
  variant = v;
  bgKey = key;
  stageEl.dataset.scene = name;
  buildBg(name, v, key);
  mount(sceneEl);
  speakerId = null;
  if (name === 'confront') buildConfrontStage();
  if (name === 'vote') buildVoteBoard();
  refreshHud();
  return true;
}

const BG_KEY = { title: 'title', opening: 'bridge', meeting: 'meeting', confront: 'confront', vote: 'vote', free: 'corridor', chat: 'chat', night: 'night', end: 'ending' };
const BG_FALLBACK = { vote: 'meeting', chat: 'corridor', ending: 'meeting', bridge: 'meeting' };

// Every character has a cabin (assets/bg/room_<id>.*). A private talk happens in the cabin of the one
// who was found; the player spends the night in their own. The Pack meets on a secret channel, so it
// keeps the shared night background.
const roomOf = (id) => (id && bgURL(`room_${id}`) ? `room_${id}` : null);

function bgFor(name, v) {
  if (name === 'chat') return roomOf(host) || 'chat';
  if (name === 'night' && v !== 'pack') return roomOf(S.game?.playerSeatId) || 'night';
  return BG_KEY[name] || 'meeting';
}

function buildBg(name, v, key) {
  const url = bgURL(key) || bgURL(BG_FALLBACK[key]);
  if (url) {
    mount(bgEl, h('img.bg-img', { src: url, alt: '' }), h('div.bg-gen', h('div.vignette')));
    return;
  }
  const cls = { title: 'bg-title', meeting: 'bg-meeting', confront: 'bg-confront', vote: 'bg-vote', free: 'bg-corridor', chat: 'bg-chat', night: 'bg-night', end: 'bg-ending' }[name] || 'bg-meeting';
  mount(bgEl, h(`div.bg-gen.${cls}${v ? '.' + v : ''}`, h('div.sky'), decor(name), h('div.floor'), h('div.vignette')));
}

function decor(name) {
  switch (name) {
    case 'meeting':
    case 'vote':
      return [
        h('div.arch', { style: { left: '-40px' } }), h('div.arch', { style: { left: '210px' } }), h('div.arch', { style: { left: '1260px' } }),
        h('div.banner', { style: { left: '590px' } }), h('div.banner', { style: { left: '1230px' } }),
        h('div.porthole'),
        h('div.glow', { style: { left: '520px', top: '330px' } }), h('div.glow', { style: { left: '1160px', top: '360px' } }), h('div.glow', { style: { left: '30px', top: '420px' } }),
        h('div.table'), h('div.runner'),
      ];
    case 'confront':
      return [h('div.moon'), h('div.embers')];
    case 'free':
    case 'chat':
      return [
        h('div.pod', { style: { left: '60px' } }), h('div.pod', { style: { left: '300px', transform: 'scale(.86)', top: '160px' } }),
        h('div.pod', { style: { left: '510px', transform: 'scale(.72)', top: '190px', opacity: '.8' } }), h('div.pipe'), h('div.lamp'),
      ];
    case 'night':
      return [h('div.moon')];
    default:
      return [h('div.lantern-glow')];
  }
}

// ───────────── HUD ─────────────

export function refreshHud() {
  const kids = [];
  switch (scene) {
    case 'meeting':
      kids.push(frame(dayCaption()));
      break;
    case 'opening':
      kids.push(frame({ big: t('op.cap'), small: t('op.capSmall') }, { controls: false }));
      break;
    case 'confront':
      kids.push(frame(dayCaption()), confrontTitle(), claimsNote());
      break;
    case 'vote':
      kids.push(frame(dayCaption()), voteTitle());
      break;
    case 'free':
      kids.push(frame({ big: t('cap.freeTime'), small: t(S.freeSession === 2 ? 'cap.afternoon' : 'cap.lateMorning'), note: talksLeft() }));
      break;
    case 'chat':
      kids.push(frame({ big: t('cap.privateTalk'), small: cabinName(bgKey === `room_${host}` ? host : null) || t('cap.cryoBay'), note: t('cap.onlyTwo') }));
      break;
    case 'night':
      kids.push(frame(variant === 'pack'
        ? { big: t('cap.pack'), small: t('cap.secretChannel'), note: t('cap.onlyWolves') }
        : { big: t(S.phase === 'night' ? 'cap.night' : 'cap.evening'), small: [t('day', { n: S.day || 1 }), bgKey.startsWith('room_') ? t('cap.yourCabin') : ''].filter(Boolean).join(' · '), note: t('cap.darkWork') }));
      break;
    default:
      break;
  }
  mount(hudEl, kids);
  if (scene === 'confront') updateConfront();
  if (scene === 'vote') updateVoteBoard();
}

function cabinName(id) {
  if (!id) return '';
  return isMe(id) ? t('cap.yourCabin') : t('cap.cabinOf', { name: nameOf(id) });
}

function dayCaption() {
  const wolves = S.game?.truth ? S.game.seats.filter((s) => s.role === 'wolf' && !isDead(s.id)).length : null;
  return {
    big: t('day', { n: S.day || 1 }),
    small: S.phase ? t(`phase.${S.phase}`) : '',
    note: wolves !== null ? t('cap.wolvesRemain', { n: wolves }) : t('cap.wolvesAtStart', { n: S.game?.ui?.wolvesAtStart ?? '?' }),
  };
}

// One talk per session (late morning, afternoon); a session counts once the player has chosen
function talksLeft() {
  const p = S.game?.playerSeatId;
  if (!p || isDead(p)) return '';
  const left = Math.max(0, 3 - (S.freeSession || 1) - (S.pickedSession === `${S.day}-${S.freeSession}` ? 1 : 0));
  return t('cap.talksLeft', { n: left });
}

export const longCls = (name) => (String(name || '').length > 10 ? '.long' : '');

export function setAutoButton(on) {
  setAutoPill(on);
}

// ───────────── Meeting / night: one character on stage ─────────────

export function showSpeaker(id, { silent = false } = {}) {
  // The player is the camera: until the Lantern-keeper has art, their own lines keep the last
  // speaker on stage, dimmed, like a visual novel's protagonist
  if (isMe(id) && !hasPortrait(id) && (scene === 'meeting' || scene === 'night')) {
    $('.speaker, .night-figure', sceneEl)?.classList.add('silent');
    return;
  }
  const changed = id !== speakerId;
  speakerId = id;
  if (scene === 'meeting') {
    let el = $('.speaker', sceneEl);
    if (changed || !el) {
      el = h('div.speaker.enter', id ? charImg(id) : null);
      mount(sceneEl, el);
    }
    el.classList.toggle('silent', silent);
  } else if (scene === 'night') {
    if (changed) mount(sceneEl, id ? h('div.night-figure.enter', charImg(id)) : null);
  } else if (scene === 'chat') {
    updateChat(id);
  } else if (scene === 'confront') {
    updateConfront();
  }
}

export function clearSpeaker() {
  speakerId = null;
  if (scene === 'meeting' || scene === 'night') mount(sceneEl);
}

// ───────────── Confrontation ─────────────

function buildConfrontStage() {
  mount(sceneEl, h('div.cf-stage',
    h('div.cf-portrait.left', { id: 'cf-left' }),
    h('div.cf-portrait.right', { id: 'cf-right' }),
    boltSVG(),
    h('div', { id: 'cf-witness' })));
}

function boltSVG() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'bolt');
  svg.setAttribute('viewBox', '0 0 120 520');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M95 0 L40 170 L78 182 L20 360 L62 372 L10 520');
  svg.appendChild(p);
  return svg;
}

export function updateConfront() {
  const c = S.confront;
  if (!c || scene !== 'confront') return;
  const L = $('#cf-left');
  const R = $('#cf-right');
  if (!L || !R) return;
  if (L.dataset.id !== c.challenger) {
    L.dataset.id = c.challenger;
    mount(L, charImg(c.challenger), h('div.role-tag', t('cf.challenger')));
  }
  if (R.dataset.id !== c.accused) {
    R.dataset.id = c.accused;
    mount(R, charImg(c.accused), h('div.role-tag', t('cf.accused')));
  }
  const W = $('#cf-witness');
  if (W.dataset.id !== (c.witness || '')) {
    W.dataset.id = c.witness || '';
    mount(W, c.witness ? h('div.cf-portrait.witness', charImg(c.witness), h('div.role-tag', t('cf.witness'))) : null);
  }
  const active = c.active;
  L.classList.toggle('active', active === c.challenger);
  R.classList.toggle('active', active === c.accused);
  L.classList.toggle('idle', !!active && active !== c.challenger);
  R.classList.toggle('idle', !!active && active !== c.accused);
  const vs = $('.cf-title .vs');
  if (vs) {
    mount(vs, h('span.side', t('cf.challenger')), nameOf(c.challenger), h('span.x', t('cf.vs')), nameOf(c.accused), h('span.side.acc', t('cf.accused')),
      h('span.dash', '·'), t('cf.round', { a: c.turnRound || Math.max(1, c.rounds), b: S.game?.ui?.maxRounds || 5 }),
      c.witness ? [h('span.dash', '·'), h('span.side.wit', t('cf.witness')), nameOf(c.witness)] : null);
  }
}

function confrontTitle() {
  return h('div.cf-title', h('h1', t('cf.title')), h('div.vs'));
}

function claimsNote() {
  const lines = [];
  for (const s of S.game?.seats || []) {
    for (const c of S.claims[s.id] || []) lines.push(h('p', claimLine(s.id, c)));
  }
  return h('div.claims-note', h('div.pin'), h('h4', t('claims.title')), lines.length ? lines.slice(-7) : h('p', { style: { fontWeight: 500, fontStyle: 'italic' } }, t('claims.none')));
}

export function claimLine(id, c) {
  const v = { who: nameOf(id), role: roleName(c.role), t: c.target ? nameOf(c.target) : '' };
  if (!c.target) return t('claim.bare', v);
  if (c.role === 'guardian') return t('claim.protected', v);
  if (c.role === 'staybehind') return t('claim.partner', v);
  const wolf = c.result === 'wolf';
  return t(c.role === 'doctor' ? (wolf ? 'claim.wasWolf' : 'claim.wasHuman') : (wolf ? 'claim.isWolf' : 'claim.isHuman'), v);
}

// ───────────── Vote board ─────────────

function voteTitle() {
  return h('div.vote-title', h('h1', t(S.runoff ? 'vote.runoff' : 'vote.title')), h('p', t(S.runoff ? 'vote.runoffSub' : 'vote.sub')));
}

function candidates() {
  return S.runoff || aliveIds();
}

function buildVoteBoard() {
  mount(sceneEl, h('div.vboard', { id: 'vboard' }));
  renderVoteCards();
}

function renderVoteCards() {
  const board = $('#vboard');
  if (!board) return;
  const ids = aliveIds();
  // Up to eight in one row, more in two. The board is 1500 x 430 stage px.
  const cols = ids.length <= 8 ? ids.length : Math.ceil(ids.length / 2);
  const rows = Math.ceil(ids.length / cols);
  const cw = Math.min(196, Math.floor((1500 - (cols - 1) * 18) / cols), Math.floor((430 - (rows - 1) * 14) / rows / 1.34));
  board.style.setProperty('--cols', cols);
  board.style.setProperty('--cw', `${cw}px`);
  board.style.setProperty('--ch', `${Math.round(cw * 1.34)}px`);
  mount(board, ids.map((id) => h(`div.vcard${S.runoff && !S.runoff.includes(id) ? '.dead' : ''}${S.runoff?.includes(id) ? '.runoff' : ''}`, { dataset: { id } },
    charImg(id, 'portrait'),
    h('div.count'),
    h('div.voters'),
    h(`div.nm${isMe(id) ? '' : longCls(nameOf(id))}`, isMe(id) ? t('you') : nameOf(id)))));
  board.dataset.key = ids.join(',') + '|' + (S.runoff || []).join(',');
}

// Brings the board in line with S.votes (adds the newest voters' minis)
export function updateVoteBoard() {
  const board = $('#vboard');
  if (!board) return;
  const key = aliveIds().join(',') + '|' + (S.runoff || []).join(',');
  if (board.dataset.key !== key) renderVoteCards();
  const tally = tallyVotes();
  for (const card of $$('.vcard', board)) {
    const id = card.dataset.id;
    $('.count', card).textContent = tally[id] || '';
    const voters = Object.entries(S.votes).filter(([, to]) => to === id).map(([v]) => v);
    const box = $('.voters', card);
    const have = new Set($$('.mini', box).map((m) => m.dataset.id));
    for (const v of voters) if (!have.has(v)) box.appendChild(h('div.mini', { dataset: { id: v }, title: nameOf(v) }, charImg(v, 'avatar')));
  }
}

export function voteOut(id) {
  const card = $(`.vcard[data-id="${id}"]`);
  if (card) card.classList.add('out');
}

// Player's vote: cards become clickable. Resolves with the picked id.
export function votePick(options) {
  return new Promise((resolve) => {
    for (const card of $$('.vcard')) {
      if (!options.includes(card.dataset.id)) continue;
      card.classList.add('pickable');
      card.onclick = (ev) => {
        ev.stopPropagation();
        $$('.vcard').forEach((c) => c.classList.remove('picked'));
        card.classList.add('picked');
        resolve(card.dataset.id);
      };
    }
  });
}

export function voteUnpick() {
  for (const card of $$('.vcard')) {
    card.classList.remove('pickable', 'picked');
    card.onclick = null;
  }
}

// ───────────── Private talk ─────────────

export function updateChat(active) {
  const c = S.chat;
  if (!c || scene !== 'chat') return;
  const p = S.game?.playerSeatId;
  // The player is always on the left. Without player art the talk is seen through the player's
  // eyes: only the partner stands there, in the center.
  const [left, right] = c.b === p ? [c.b, c.a] : [c.a, c.b];
  const solo = isMe(left) && !hasPortrait(left);
  let A = $('.chat-a', sceneEl);
  let B = $('.chat-b', sceneEl);
  if (!B || B.dataset.id !== right || (A?.dataset.id || '') !== (solo ? '' : left)) {
    A = solo ? null : h('div.chat-a.enter', { dataset: { id: left } }, charImg(left));
    B = h(`div.chat-b.enter${solo ? '.solo' : ''}`, { dataset: { id: right } }, charImg(right));
    mount(sceneEl, A, B);
  }
  A?.classList.toggle('idle', !!active && active !== left);
  B.classList.toggle('idle', !!active && active !== right);
}

// ───────────── Ornaments ─────────────

export function lanternSVG(size = 60) {
  const ns = 'http://www.w3.org/2000/svg';
  const wrap = document.createElement('div');
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size * 0.9}px`;
  wrap.innerHTML = `<svg viewBox="0 0 120 108" width="100%" height="100%" xmlns="${ns}">
    <defs><radialGradient id="lg" cx="50%" cy="55%"><stop offset="0" stop-color="#ffe2a0"/><stop offset=".45" stop-color="#ff9a45"/><stop offset="1" stop-color="#8a3a0a"/></radialGradient>
    <filter id="lgl"><feGaussianBlur stdDeviation="3"/></filter></defs>
    <path d="M20 54 C10 20 110 20 100 54" fill="none" stroke="#d0a95e" stroke-width="3"/>
    <path d="M0 54 L24 54 M96 54 L120 54" stroke="#d0a95e" stroke-width="2"/>
    <circle cx="10" cy="54" r="3" fill="#d0a95e"/><circle cx="110" cy="54" r="3" fill="#d0a95e"/>
    <ellipse cx="60" cy="62" rx="30" ry="26" fill="url(#lg)" filter="url(#lgl)" opacity=".6"/>
    <ellipse cx="60" cy="62" rx="27" ry="23" fill="url(#lg)" stroke="#5a2a0a" stroke-width="2"/>
    <path d="M47 56 L54 50 L56 59 Z M73 56 L66 50 L64 59 Z" fill="#3a1606"/>
    <path d="M46 68 L52 72 L57 68 L60 73 L63 68 L68 72 L74 68 L70 77 L50 77 Z" fill="#3a1606"/>
    <rect x="56" y="34" width="8" height="8" rx="2" fill="#4a5a2a"/>
  </svg>`;
  return wrap;
}

export function speakerOnStage() {
  return speakerId;
}

// Kept for the cut-ins: where a seat is
export { seat };
