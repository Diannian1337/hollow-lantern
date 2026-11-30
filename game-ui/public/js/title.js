// Title screen, laid out like a trial visual novel's: full-bleed key art, the logo in the top
// right, a staggered hand-lettered menu in the bottom left, the version in the bottom right.
//
// Key art: if assets/bg/title.(jpg|png|webp) exists it is used as is (a finished key visual).
// Until then the art is composed here from the character portraits: the crew behind the bars of
// the cryo deck, one masked figure in front, a hanging jack-o'-lantern, moths, embers, fallen masks.
import { h, $, mount, svg } from './dom.js';
import { bgURL, portraitURL } from './assets.js';
import { t } from './i18n.js';

const HERO = 'vesper';                                          // the figure in front
const CROWD = ['laszlo', 'sable', 'otto', 'kit', 'rue', 'dov']; // behind the bars

// ───────────── key art ─────────────

// The cryo deck: tall bars, a cross beam, cables sagging between them
function bars() {
  let b = '';
  const xs = [40, 190, 330, 1060, 1210, 1380, 1530];
  for (const x of xs) {
    b += `<rect x="${x}" y="0" width="34" height="760" fill="url(#bar)"/>`;
    b += `<rect x="${x - 6}" y="96" width="46" height="16" fill="#2a2230"/><rect x="${x - 6}" y="560" width="46" height="16" fill="#2a2230"/>`;
  }
  b += '<rect x="0" y="60" width="1600" height="22" fill="#1d1622"/>';
  const cables = [[0, 120, 420, 150], [180, 110, 640, 130], [980, 100, 1600, 120], [1200, 130, 1600, 210]];
  for (const [x1, y1, x2, sag] of cables) b += `<path d="M${x1} ${y1} Q${(x1 + x2) / 2} ${y1 + sag} ${x2} ${y1 + 10}" stroke="#1a1218" stroke-width="7" fill="none"/>`;
  return svg('0 0 1600 900', `<defs><linearGradient id="bar" x1="0" x2="1"><stop offset="0" stop-color="#16121c"/><stop offset=".45" stop-color="#4a4054"/><stop offset=".6" stop-color="#2a2230"/><stop offset="1" stop-color="#0c0a10"/></linearGradient></defs>${b}`, 'ta-bars');
}

// The jack-o'-lantern lamp on its chain, the only warm light in the room
function lamp() {
  let chain = '';
  for (let y = 0; y < 330; y += 22) chain += `<ellipse cx="60" cy="${y + 11}" rx="${y % 44 ? 4 : 7}" ry="10" fill="none" stroke="#6a5a48" stroke-width="3"/>`;
  return svg('0 0 120 520', `
    <defs>
      <radialGradient id="jl" cx="50%" cy="55%"><stop offset="0" stop-color="#fff0b0"/><stop offset=".4" stop-color="#ffa040"/><stop offset="1" stop-color="#7a2c06"/></radialGradient>
    </defs>
    ${chain}
    <path d="M40 338 L80 338 L74 352 L46 352 Z" fill="#3a2c1c" stroke="#8a6a3a" stroke-width="2"/>
    <ellipse cx="60" cy="410" rx="56" ry="58" fill="url(#jl)" stroke="#4a1a04" stroke-width="3"/>
    <path d="M60 352 C40 380 40 440 60 468 M60 352 C80 380 80 440 60 468" stroke="#a4400c" stroke-width="3" fill="none" opacity=".7"/>
    <path d="M28 398 L44 380 L50 404 Z M92 398 L76 380 L70 404 Z" fill="#2a0c02"/>
    <path d="M24 424 L36 432 L46 424 L54 434 L60 424 L66 434 L74 424 L84 432 L96 424 L86 448 L34 448 Z" fill="#2a0c02"/>`, 'ta-lamp');
}

function moth(i) {
  const wing = (dir) => `<path d="M0 0 C${dir * 30} -28 ${dir * 58} -16 ${dir * 54} 6 C${dir * 46} 20 ${dir * 20} 16 0 4 Z" fill="#e8742a" stroke="#3a1206" stroke-width="2"/>
    <circle cx="${dir * 34}" cy="-4" r="6" fill="#3a1206"/><circle cx="${dir * 34}" cy="-4" r="2.5" fill="#ffd36b"/>
    <path d="M0 6 C${dir * 22} 18 ${dir * 30} 34 ${dir * 18} 40 C${dir * 8} 38 ${dir * 2} 22 0 10 Z" fill="#b84a14" stroke="#3a1206" stroke-width="2"/>`;
  const el = svg('-64 -40 128 90', `<g class="w l">${wing(-1)}</g><g class="w r">${wing(1)}</g>
    <ellipse cx="0" cy="12" rx="5" ry="16" fill="#2a1208"/><path d="M-2 -4 C-8 -18 -14 -22 -18 -22 M2 -4 C8 -18 14 -22 18 -22" stroke="#2a1208" stroke-width="2" fill="none"/>`, `ta-moth m${i}`);
  return el;
}

// Masks lying on the floor, in the foreground
function fallenMasks() {
  const domino = (x, y, r, s, c) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})">
    <path d="M-90 -20 C-60 -48 -20 -40 0 -22 C20 -40 60 -48 90 -20 C96 10 70 34 40 30 C20 28 10 14 0 12 C-10 14 -20 28 -40 30 C-70 34 -96 10 -90 -20 Z" fill="${c}" stroke="#0a0608" stroke-width="5"/>
    <ellipse cx="-44" cy="-4" rx="20" ry="12" fill="#07050a"/><ellipse cx="44" cy="-4" rx="20" ry="12" fill="#07050a"/></g>`;
  const skull = (x, y, r) => `<g transform="translate(${x} ${y}) rotate(${r})">
    <path d="M-60 -40 C-60 -96 60 -96 60 -40 L52 10 L22 20 L-22 20 L-52 10 Z" fill="#d8ccb4" stroke="#0a0608" stroke-width="5"/>
    <ellipse cx="-24" cy="-30" rx="16" ry="20" fill="#120c0e"/><ellipse cx="24" cy="-30" rx="16" ry="20" fill="#120c0e"/>
    <path d="M0 -6 L-8 8 L8 8 Z" fill="#120c0e"/><path d="M-24 22 L-24 10 M-8 24 L-8 10 M8 24 L8 10 M24 22 L24 10" stroke="#0a0608" stroke-width="4"/></g>`;
  return svg('0 0 1600 900', `
    <defs><linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b0709" stop-opacity="0"/><stop offset=".35" stop-color="#0b0709" stop-opacity=".85"/><stop offset="1" stop-color="#050304"/></linearGradient></defs>
    <rect x="0" y="640" width="1600" height="260" fill="url(#floor)"/>
    ${domino(1040, 846, -14, 0.85, '#6a1a1a')}
    ${skull(1190, 842, 18)}
    ${domino(900, 876, 22, 0.7, '#2e2440')}
    ${domino(1300, 888, -30, 0.5, '#a8863e')}
    <path d="M880 900 L930 812 L960 830 L1010 760 L1030 790" stroke="#1a1012" stroke-width="10" fill="none"/>`, 'ta-fore');
}

function keyArt() {
  const finished = bgURL('title');
  if (finished) return [h('img.ta-full', { src: finished, alt: '' }), h('div.ta-vignette')];
  const crowd = CROWD.map((id, i) => h(`img.ta-crowd.c${i}`, { src: portraitURL(id), alt: '' }));
  const embers = Array.from({ length: 26 }, (_, i) => h('i.ta-ember', { style: {
    left: `${(i * 61) % 1600}px`, animationDelay: `${(i * 0.73) % 9}s`, animationDuration: `${7 + (i % 5)}s`,
  } }));
  return [
    h('div.ta-sky'),
    h('div.ta-glow'),
    ...crowd,
    bars(),
    h('div.ta-haze'),
    h('img.ta-hero', { src: portraitURL(HERO), alt: '' }),
    lamp(),
    h('div.ta-lamplight'),
    ...[0, 1, 2, 3, 4, 5].map(moth),
    h('div.ta-embers', embers),
    fallenMasks(),
    h('div.ta-vignette'),
  ];
}

// ───────────── logo and menu ─────────────

function logo() {
  const bracket = (flip) => svg('0 0 520 40', `<path d="M10 ${flip ? 8 : 32} C120 ${flip ? 8 : 32} 200 ${flip ? 32 : 8} 260 ${flip ? 32 : 8} C320 ${flip ? 32 : 8} 400 ${flip ? 8 : 32} 510 ${flip ? 8 : 32}" stroke="#e9dcc4" stroke-width="3" fill="none"/>
    <circle cx="260" cy="${flip ? 32 : 8}" r="6" fill="#e8742a"/><circle cx="10" cy="${flip ? 8 : 32}" r="4" fill="#e9dcc4"/><circle cx="510" cy="${flip ? 8 : 32}" r="4" fill="#e9dcc4"/>`, 't-bracket');
  const icon = () => svg('0 0 40 52', `<path d="M20 2 L20 10" stroke="#e9dcc4" stroke-width="3"/><path d="M8 14 L32 14 L28 20 L12 20 Z" fill="#e9dcc4"/>
    <ellipse cx="20" cy="34" rx="16" ry="15" fill="#e8742a" stroke="#e9dcc4" stroke-width="2"/><path d="M12 32 L16 27 L18 33 Z M28 32 L24 27 L22 33 Z M12 39 L28 39 L24 44 L16 44 Z" fill="#2a0c02"/>`, 't-icon');
  return h('div.t-logo',
    bracket(false),
    // Two lines in English ("Hollow" / "Lantern"); the Chinese logo is one line (logo.l1 is empty)
    t('logo.l1') ? h('div.t-l1', t('logo.l1')) : null,
    h('div.t-l2', icon(), h('span', t('logo.l2')), icon()),
    bracket(true),
    h('div.t-sub', t('title.sub')));
}

// Hand-lettered look: every letter sits a little off its line
function lettered(text, seed) {
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  return text.split('\n').map((line) => h('span.t-line', [...line].map((ch) => (ch === ' '
    ? ' '
    : h('span.t-ch', { style: { transform: `translateY(${(rnd() * 6 - 3).toFixed(1)}px) rotate(${(rnd() * 10 - 5).toFixed(1)}deg)` } }, ch)))));
}

// Positions follow a loose wave, as if the words were written by hand on the floor of the scene
const SLOTS = [
  { left: 56, bottom: 84, rot: -4 },
  { left: 236, bottom: 132, rot: -2 },
  { left: 418, bottom: 72, rot: 3 },
  { left: 590, bottom: 118, rot: -3 },
  { left: 790, bottom: 70, rot: 4 },
];

export function renderTitle({ resume, aiLine, onContinue, onNew, onWatch, onOptions, onExit }) {
  mount($('#bg'), h('div.title-art', keyArt()));
  const items = [
    { text: t('title.continue'), on: onContinue, off: !resume, hint: resume ? t('day', { n: resume.day }) : '' },
    { text: t('title.new'), on: onNew },
    { text: t('title.watch'), on: onWatch },
    { text: t('title.options'), on: onOptions },
    { text: t('title.exit'), on: onExit },
  ];
  const menu = h('div.t-menu', items.map((it, i) => {
    const slot = SLOTS[i];
    return h(`button.t-item${it.off ? '.off' : ''}`, {
      style: { left: `${slot.left}px`, bottom: `${slot.bottom}px`, transform: `rotate(${slot.rot}deg)`, animationDelay: `${0.9 + i * 0.12}s` },
      disabled: !!it.off,
      onclick: (e) => { e.stopPropagation(); it.on?.(); },
    }, h('span.t-blot'), h('span.t-word', lettered(it.text, i + 3)), it.hint ? h('span.t-hint', it.hint) : null);
  }));
  mount($('#hud'), h('div.title-screen2', logo(), menu, h('div.t-foot', aiStatus(aiLine), h('div.t-ver', versionLine()))));
}

// Desktop app only (window.hollowDesktop, set by the desktop app's preload): the footer says "Desktop" instead of
// "Web demo", and the AI line opens the app's API key Settings. In a browser there is no bridge and both stay as
// they were. game-ui has no version of its own, so the desktop label uses the app's ("0.1.0" shows as "0.1").
const desktop = () => (window.hollowDesktop?.isDesktop ? window.hollowDesktop : null);
function versionLine() {
  const d = desktop();
  if (!d) return t('title.ver');
  return t('title.verDesktop', { v: String(d.version || '').replace(/^(\d+\.\d+)\.0$/, '$1') });
}
function aiStatus(text) {
  const d = desktop();
  if (!d || typeof d.openSettings !== 'function') return h('div', text);
  const el = h('div.t-ai', {
    title: t('title.aiHint'),
    role: 'button',
    style: { cursor: 'pointer', pointerEvents: 'auto' },
    onclick: (e) => { e.stopPropagation(); d.openSettings(); },
    onmouseenter: () => Object.assign(el.style, { color: '#e9dcc4', textDecoration: 'underline' }),
    onmouseleave: () => Object.assign(el.style, { color: '', textDecoration: '' }),
  }, text);
  return el;
}
