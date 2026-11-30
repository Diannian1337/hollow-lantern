// The in-game frame, laid out like a trial visual novel's. There is no dialogue box: the text sits
// on a dark shade at the bottom of the scene, between two ink flourishes. The four corners hold the
// controls:
//   top left      case file (open book + magnifier), with a small caption saying where we are
//   top right     options (gears in a curl of ink smoke)
//   bottom left   Auto and Log pills
//   bottom right  the "next line" diamond (drawn by dialogue.js, it belongs to the text)
// Everything here is generated SVG; nothing is loaded from files.
import { h, svg } from './dom.js';
import { S } from './store.js';
import { bus } from './bus.js';
import { t } from './i18n.js';
import { shardsBadge } from './rewind.js';

const IVORY = '#e9dcc4';
const INK = '#151012';

// ───────────── drawing helpers ─────────────

// Points of a spiral that winds inward from radius r at angle a0 (radians), `turns` times.
function spiral(cx, cy, r, a0, turns, dir = 1, steps = 48) {
  const pts = [];
  const end = turns * Math.PI * 2;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * end;
    const rr = r * (1 - 0.82 * (i / steps));
    pts.push([cx + rr * Math.cos(a0 + dir * t), cy + rr * Math.sin(a0 + dir * t)]);
  }
  return pts;
}
const line = (pts) => 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L');

// A stem that runs from (x0,y0) through a control point into a spiral
function scroll(x0, y0, qx, qy, cx, cy, r, a0, turns, dir) {
  const sp = spiral(cx, cy, r, a0, turns, dir);
  const [sx, sy] = sp[0];
  return `M${x0} ${y0} Q${qx} ${qy} ${sx.toFixed(1)} ${sy.toFixed(1)} ` + line(sp).replace(/^M[^L]*L/, 'L');
}

// A pointed leaf, `len` long, at (x,y), turned `rot` degrees
const leaf = (x, y, rot, len, w = 0.28) =>
  `<path transform="translate(${x} ${y}) rotate(${rot})" d="M0 0 C${len * 0.3} ${-len * w} ${len * 0.75} ${-len * w * 0.8} ${len} 0 C${len * 0.7} ${len * w * 0.45} ${len * 0.3} ${len * w * 0.5} 0 0 Z"/>`;

// A gear outline: n teeth between radius ri and ro
function gear(cx, cy, ro, ri, n, rot = 0) {
  const pts = [];
  const step = (Math.PI * 2) / n;
  for (let i = 0; i < n; i++) {
    const a = i * step + rot;
    for (const [da, r] of [[-0.5, ri], [-0.28, ro], [0.28, ro], [0.5, ri]]) {
      pts.push([cx + r * Math.cos(a + da * step), cy + r * Math.sin(a + da * step)]);
    }
  }
  return line(pts) + ' Z';
}

// Samples a cubic bezier; used to put thorns along a branch
function cubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const f = (i) => u * u * u * p0[i] + 3 * u * u * t * p1[i] + 3 * u * t * t * p2[i] + t * t * t * p3[i];
  const d = (i) => 3 * u * u * (p1[i] - p0[i]) + 6 * u * t * (p2[i] - p1[i]) + 3 * t * t * (p3[i] - p2[i]);
  return { x: f(0), y: f(1), dx: d(0), dy: d(1) };
}

function branch(p0, p1, p2, p3, width, thorns) {
  let out = `<path d="M${p0} C${p1} ${p2} ${p3}" stroke="${INK}" stroke-width="${width}" fill="none" stroke-linecap="round"/>`;
  for (let i = 1; i <= thorns; i++) {
    const t = i / (thorns + 1);
    const { x, y, dx, dy } = cubic(p0, p1, p2, p3, t);
    const len = Math.hypot(dx, dy) || 1;
    const side = i % 2 ? 1 : -1;
    const nx = (-dy / len) * side;
    const ny = (dx / len) * side;
    const tx = dx / len;
    const ty = dy / len;
    const k = width * 1.6;
    out += `<path d="M${(x - tx * k).toFixed(1)} ${(y - ty * k).toFixed(1)} L${(x + nx * k * 2.2 + tx * k).toFixed(1)} ${(y + ny * k * 2.2 + ty * k).toFixed(1)} L${(x + tx * k).toFixed(1)} ${(y + ty * k).toFixed(1)} Z" fill="${INK}"/>`;
  }
  return out;
}

// ───────────── corner pieces ─────────────

function caseFileIcon() {
  return svg('0 0 150 130', `
    <defs><radialGradient id="hud-lens" cx="45%" cy="40%"><stop offset="0" stop-color="#5a3a2a"/><stop offset=".55" stop-color="#241a1e"/><stop offset="1" stop-color="#0e0a0c"/></radialGradient></defs>
    <g fill="none" stroke="${IVORY}" stroke-linecap="round" stroke-linejoin="round">
      <path d="M8 118 C34 126 54 124 72 116 C90 124 112 126 142 118" stroke-width="2" opacity=".7"/>
      <g fill="${IVORY}" stroke="none" opacity=".8">${leaf(18, 121, 200, 16)}${leaf(34, 124, 160, 14)}${leaf(52, 122, 205, 13)}${leaf(132, 121, -20, 16)}${leaf(116, 124, 20, 14)}${leaf(98, 122, -25, 13)}</g>
      <path d="M12 86 C34 76 56 78 74 88 C92 78 114 76 136 86 L136 110 C114 100 92 102 74 112 C56 102 34 100 12 110 Z" fill="#1c1418" stroke-width="3.5"/>
      <path d="M74 88 L74 112" stroke-width="2.5"/>
      <path d="M22 92 C38 86 52 87 64 93 M22 99 C38 93 52 94 64 100 M84 93 C96 87 110 86 126 92 M84 100 C96 94 110 93 126 99" stroke-width="1.6" opacity=".5"/>
      <path d="M86 66 L108 88" stroke-width="11"/>
      <path d="M88 68 L106 86" stroke="#1c1418" stroke-width="4"/>
      <circle cx="64" cy="46" r="28" fill="url(#hud-lens)" stroke-width="5"/>
      <circle cx="64" cy="46" r="21" stroke-width="1.5" opacity=".45"/>
      <path d="M48 36 C52 28 60 25 68 26" stroke-width="3" opacity=".85"/>
    </g>
    <circle cx="64" cy="48" r="9" fill="#ff9a45" opacity=".22"/>`, 'vn-ico', 'meet');
}

function gearCorner() {
  let smoke = '';
  smoke += `<path d="${scroll(240, 0, 190, 6, 150, 44, 34, -2.6, 1.15, 1)}"/>`;
  smoke += `<path d="${scroll(240, 70, 214, 120, 168, 150, 22, -0.6, 1.2, -1)}"/>`;
  smoke += `<path d="${scroll(200, 0, 120, 4, 96, 40, 18, -2.2, 1.3, -1)}"/>`;
  smoke += `<path d="${scroll(240, 150, 236, 190, 206, 188, 14, -1.4, 1.1, 1)}"/>`;
  return svg('0 0 240 210', `
    <g fill="none" stroke-linecap="round">
      <g stroke="#3a3034" stroke-width="15">${smoke}</g>
      <g stroke="${INK}" stroke-width="9">${smoke}</g>
    </g>
    <g class="gears" stroke="${IVORY}" stroke-linejoin="round">
      <g class="g1"><path d="${gear(150, 84, 46, 37, 12)}" fill="#1c1418" stroke-width="3"/>
        <circle cx="150" cy="84" r="22" fill="none" stroke-width="3"/><circle cx="150" cy="84" r="8" fill="${IVORY}"/></g>
      <g class="g2"><path d="${gear(204, 142, 27, 21, 9, 0.2)}" fill="#1c1418" stroke-width="2.5"/>
        <circle cx="204" cy="142" r="11" fill="none" stroke-width="2.5"/><circle cx="204" cy="142" r="4" fill="${IVORY}"/></g>
    </g>`, 'vn-ico', 'meet');
}

// Dark ornaments along the bottom: a baroque scroll on the left, brambles on the right,
// and a ragged black edge between them
function bottomInk() {
  const L = [
    scroll(-10, 340, 20, 200, 96, 186, 46, 3.4, 1.25, 1),
    scroll(0, 270, 90, 250, 150, 292, 30, 3.6, 1.2, -1),
    scroll(60, 340, 140, 330, 214, 316, 20, 3.0, 1.3, 1),
    scroll(10, 150, 0, 110, 40, 96, 22, 2.8, 1.2, -1),
  ];
  const leaves = [leaf(40, 230, -70, 54, 0.32), leaf(64, 270, -40, 46), leaf(118, 248, -10, 40), leaf(20, 300, -100, 40), leaf(182, 300, 15, 34), leaf(90, 316, -30, 30)].join('');
  const scrollL = `
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <g stroke="#4c4146" stroke-width="13">${L.map((d) => `<path d="${d}"/>`).join('')}</g>
      <g stroke="#1e181b" stroke-width="8">${L.map((d) => `<path d="${d}"/>`).join('')}</g>
    </g>
    <g fill="#1e181b" stroke="#4c4146" stroke-width="2.5">${leaves}</g>`;
  const R = [
    branch([1640, 110], [1560, 140], [1500, 190], [1420, 236], 8, 7),
    branch([1420, 236], [1370, 262], [1330, 300], [1296, 350], 6, 4),
    branch([1640, 236], [1580, 232], [1530, 262], [1478, 306], 7, 5),
    branch([1560, 360], [1540, 300], [1564, 250], [1620, 214], 6, 4),
    branch([1500, 200], [1470, 150], [1480, 110], [1510, 70], 4, 4),
  ].join('');
  // A ragged black edge, deterministic so it does not jump between scenes
  let edge = 'M0 340 L0 318';
  let s = 11;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let x = 0; x <= 1600; x += 22) edge += ` L${x} ${(312 + rnd() * 22 - (x % 88 === 0 ? 18 : 0)).toFixed(0)}`;
  edge += ' L1600 340 Z';
  return svg('0 0 1600 340', `${scrollL}<g>${R}</g><path d="${edge}" fill="#050304"/>`, 'vn-ink');
}

// ───────────── frame ─────────────

// The caption under the case-file icon: big line, small line, and an optional third note
function caption({ big, small, note }) {
  return h('div.vn-where', h('div.b', big), small ? h('div.s', small) : null, note ? h('div.n', note) : null);
}

function pill(label, { id, on, onclick, title }) {
  return h(`button.vn-pill${on ? '.on' : ''}`, { id, title, onclick: (e) => { e.stopPropagation(); onclick(); } }, h('i'), h('span', label));
}

// Everything the in-game screens share. `where` is the caption: { big, small, note }.
// controls: false leaves out the case file, options, Auto and Log (the opening has its own Skip).
export function frame(where, { controls = true } = {}) {
  return [
    h('div.vn-shade'),
    bottomInk(),
    controls ? caseFileButton() : null,
    where ? caption(where) : null,
    controls ? h('button.vn-corner.tr', { title: t('hud.options'), onclick: (e) => { e.stopPropagation(); bus.emit('open', 'settings'); } }, gearCorner()) : null,
    controls ? h('div.vn-pills', autoPill(), logPill(), shardsBadge()) : null,
  ];
}

const caseFileButton = () => h('button.vn-corner.tl', { title: t('hud.caseFile'), onclick: (e) => { e.stopPropagation(); bus.emit('open', 'casefile'); } }, caseFileIcon());
const autoPill = () => pill(t('hud.auto'), { id: 'auto-btn', on: S.settings.auto, title: t('hud.autoKey'), onclick: () => bus.emit('toggle-auto') });
const logPill = () => pill(t('hud.log'), { title: t('hud.logKey'), onclick: () => bus.emit('open', 'log') });

// The case file and the Log once more, for a target picker (overlays.pickTarget). They are drawn
// above its dim layer at the same spots as on the HUD, so the player can look things up before
// choosing. An invisible Auto pill keeps Log where it sits on the HUD.
export function lookupControls() {
  const standIn = pill(t('hud.auto'), { on: S.settings.auto, onclick: () => {} });
  standIn.classList.add('stand-in');
  return [caseFileButton(), h('div.vn-pills', standIn, logPill())];
}

export function setAutoPill(on) {
  document.getElementById('auto-btn')?.classList.toggle('on', on);
}
