// Art slots. Drop files into public/assets/ and they are used automatically (no code change):
//   assets/portraits/<characterId>.png   standing sprite, transparent background, ~1000x1500, figure facing the viewer
//   assets/avatars/<characterId>.png     square face icon, ~256x256 (optional: falls back to the portrait, cropped)
//   assets/bg/<scene>.jpg                1600x900 or larger: title, meeting, confront, vote, corridor, chat, night, ending
//   assets/sfx/<name>.mp3                see audio.js for the names
// The server lists what exists (/api/assets). Anything missing gets a generated placeholder:
// a silhouette with a costume hint and glowing eyes, tinted with the character's accent color.
import { castOf } from './cast.js';
import { h } from './dom.js';

let manifest = { portraits: {}, avatars: {}, bg: {}, sfx: {} };

export function setManifest(m) {
  manifest = { portraits: {}, avatars: {}, bg: {}, sfx: {}, ...(m || {}) };
}
export const sfxURL = (name) => manifest.sfx[name] || null;
export const bgURL = (scene) => manifest.bg[scene] || null;

const cache = new Map();

export function portraitURL(id) {
  return manifest.portraits[id] || placeholder(id, 'portrait');
}

// True when real art exists (not the generated silhouette)
export const hasPortrait = (id) => !!manifest.portraits[id];

export function avatarURL(id) {
  return manifest.avatars[id] || manifest.portraits[id] || placeholder(id, 'avatar');
}

// <img> of a character. kind 'portrait' | 'avatar'
export function charImg(id, kind = 'portrait', cls = '') {
  const real = kind === 'portrait' ? manifest.portraits[id] : manifest.avatars[id] || manifest.portraits[id];
  const img = h(`img.char-img.${kind}${cls ? '.' + cls : ''}`, { src: kind === 'portrait' ? portraitURL(id) : avatarURL(id), alt: '', draggable: false });
  // An avatar cropped from a full portrait needs a different focus point than a real face icon
  if (kind === 'avatar' && !manifest.avatars[id] && manifest.portraits[id]) img.classList.add('from-portrait');
  if (!real) img.classList.add('placeholder');
  return img;
}

// ───────────── Placeholder silhouettes (SVG, 600x900) ─────────────

function placeholder(id, kind) {
  const key = `${id}:${kind}`;
  if (!cache.has(key)) {
    const svg = silhouette(id, kind === 'avatar' ? '120 150 360 360' : '0 0 600 900');
    cache.set(key, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  }
  return cache.get(key);
}

const DARK = 'url(#body)';

function silhouette(id, viewBox) {
  const { accent: a, sigil } = castOf(id);
  const rim = `stroke="${a}" stroke-opacity=".8" stroke-width="4"`;
  const eyes = (y = 345, dx = 42) => `<g filter="url(#glow)"><ellipse cx="${300 - dx}" cy="${y}" rx="16" ry="6" fill="${a}"/><ellipse cx="${300 + dx}" cy="${y}" rx="16" ry="6" fill="${a}"/></g>`;
  const body = `<path d="M30 900 C45 700 140 600 250 578 L268 520 L332 520 L350 578 C460 600 555 700 570 900 Z" fill="${DARK}" ${rim}/>`;
  const neck = `<rect x="262" y="430" width="76" height="120" fill="${DARK}"/>`;
  const head = `<ellipse cx="300" cy="340" rx="112" ry="132" fill="${DARK}" ${rim}/>`;
  let art;
  switch (sigil) {
    case 'raven': {
      let spikes = '';
      for (let i = 0; i < 9; i++) spikes += `M${95 + i * 46} 650 L${118 + i * 46} ${560 - (i % 2) * 30} L${141 + i * 46} 650 Z `;
      art = body + `<path d="${spikes}" fill="${DARK}" ${rim}/>` + neck + head
        + `<path d="M228 300 Q300 270 372 300 L372 380 Q300 360 228 380 Z" fill="#0b080d" ${rim}/>`
        + `<path d="M272 372 L300 488 L328 372 Z" fill="#0b080d" ${rim}/>` + eyes(338, 38);
      break;
    }
    case 'pumpkin':
      art = body + neck
        + `<ellipse cx="300" cy="330" rx="158" ry="132" fill="#7a3210" stroke="${a}" stroke-width="3"/>`
        + `<ellipse cx="300" cy="330" rx="98" ry="130" fill="none" stroke="#5a2208" stroke-width="6"/>`
        + `<ellipse cx="300" cy="330" rx="40" ry="130" fill="none" stroke="#5a2208" stroke-width="6"/>`
        + `<rect x="288" y="182" width="24" height="34" rx="6" fill="#3b4a22"/>`
        + `<g filter="url(#glow)" fill="#ffd36b"><path d="M220 320 L262 270 L282 330 Z"/><path d="M380 320 L338 270 L318 330 Z"/>`
        + `<path d="M215 380 L245 400 L270 382 L300 404 L330 382 L355 400 L385 380 L360 430 L240 430 Z"/></g>`;
      break;
    case 'beak':
      art = body + neck
        + `<path d="M170 330 C170 170 430 170 430 330 L440 520 L160 520 Z" fill="${DARK}" ${rim}/>`
        + `<path d="M250 380 C330 400 430 470 480 560 C400 520 330 470 280 440 Z" fill="#cdbf9e" opacity=".85"/>`
        + `<g stroke="${a}" stroke-width="5" fill="#0b080d"><circle cx="255" cy="335" r="30"/><circle cx="345" cy="335" r="30"/></g>`
        + `<g filter="url(#glow)" fill="${a}"><circle cx="255" cy="335" r="9"/><circle cx="345" cy="335" r="9"/></g>`;
      break;
    case 'ghost':
      art = `<path d="M300 230 C190 230 165 330 165 440 L150 850 Q180 820 210 850 Q240 880 270 850 Q300 820 330 850 Q360 880 390 850 Q420 820 450 850 L435 440 C435 330 410 230 300 230 Z" fill="url(#sheet)" stroke="${a}" stroke-opacity=".7" stroke-width="3"/>`
        + `<path d="M165 560 Q120 600 135 660 Q170 620 172 600 Z M435 560 Q480 600 465 660 Q430 620 428 600 Z" fill="url(#sheet)"/>`
        + `<ellipse cx="262" cy="380" rx="20" ry="30" fill="#120c16"/><ellipse cx="338" cy="380" rx="20" ry="30" fill="#120c16"/>`
        + `<g filter="url(#glow)" fill="${a}"><circle cx="262" cy="384" r="5"/><circle cx="338" cy="384" r="5"/></g>`;
      break;
    case 'collar':
      art = body
        + `<path d="M200 610 L120 250 L262 480 Z M400 610 L480 250 L338 480 Z" fill="#1a0f14" stroke="${a}" stroke-width="4"/>`
        + neck + head
        + `<path d="M188 300 C200 190 400 190 412 300 C380 250 340 240 300 290 C260 240 220 250 188 300 Z" fill="#0b080d"/>`
        + `<path d="M285 640 L300 600 L315 640 L300 700 Z" fill="${a}" opacity=".8"/>` + eyes(350, 40);
      break;
    case 'hat':
      art = body + neck + head
        + `<path d="M190 236 L318 26 Q350 -6 372 36 L410 236 Z" fill="#160f1c" ${rim}/>`
        + `<ellipse cx="300" cy="236" rx="205" ry="36" fill="#160f1c" ${rim}/>`
        + `<path d="M205 212 L395 212" stroke="${a}" stroke-width="10" opacity=".7"/>`
        + `<circle cx="230" cy="214" r="16" fill="#e7a0c8" opacity=".85"/>` + eyes(352, 40);
      break;
    case 'bolts':
      art = body + neck
        + `<rect x="190" y="200" width="220" height="275" rx="46" fill="${DARK}" ${rim}/>`
        + `<rect x="150" y="460" width="44" height="24" rx="6" fill="#8a8f96"/><rect x="406" y="460" width="44" height="24" rx="6" fill="#8a8f96"/>`
        + `<path d="M196 272 L404 272" stroke="${a}" stroke-width="4" stroke-dasharray="2 14" opacity=".9"/>`
        + `<path d="M196 272 L404 272" stroke="#0b080d" stroke-width="3"/>`
        + `<path d="M300 200 L300 470" stroke="${a}" stroke-width="3" stroke-dasharray="10 10" opacity=".5"/>` + eyes(345, 44);
      break;
    case 'cat':
      art = body + neck + head
        + `<path d="M200 262 L214 130 L292 220 Z M400 262 L386 130 L308 220 Z" fill="${DARK}" ${rim}/>`
        + `<path d="M168 350 C168 170 432 170 432 350" fill="none" stroke="#2a2430" stroke-width="16"/>`
        + `<rect x="150" y="320" width="44" height="80" rx="18" fill="#2a2430" stroke="${a}" stroke-width="3"/><rect x="406" y="320" width="44" height="80" rx="18" fill="#2a2430" stroke="${a}" stroke-width="3"/>`
        + `<path d="M218 378 Q300 362 382 378 L372 440 Q300 474 228 440 Z" fill="#0b080d" stroke="${a}" stroke-opacity=".5" stroke-width="2"/>`
        + `<path d="M240 410 L190 400 M240 420 L188 426 M360 410 L410 400 M360 420 L412 426" stroke="${a}" stroke-width="2" opacity=".7"/>` + eyes(340, 40);
      break;
    case 'bandage': {
      let wraps = '';
      for (let i = 0; i < 9; i++) wraps += `<path d="M170 ${215 + i * 30} L430 ${190 + i * 30}" stroke="#bfae86" stroke-opacity=".45" stroke-width="15"/>`;
      art = body + neck + head + `<g clip-path="url(#headclip)">${wraps}</g>`
        + `<g filter="url(#glow)"><ellipse cx="342" cy="345" rx="16" ry="6" fill="${a}"/></g>`;
      break;
    }
    case 'veil': {
      let ribs = '';
      for (let i = 0; i < 4; i++) ribs += `<path d="M300 ${640 + i * 40} Q${235 - i * 6} ${625 + i * 40} ${205 - i * 4} ${665 + i * 40} M300 ${640 + i * 40} Q${365 + i * 6} ${625 + i * 40} ${395 + i * 4} ${665 + i * 40}" stroke="#e8e0d8" stroke-opacity=".45" stroke-width="7" fill="none"/>`;
      art = body + `<path d="M300 600 L300 800" stroke="#e8e0d8" stroke-opacity=".45" stroke-width="9"/>` + ribs + neck + head
        + `<path d="M180 260 C200 150 400 150 420 260 L470 620 Q300 560 130 620 Z" fill="#050306" opacity=".55" stroke="${a}" stroke-opacity=".35"/>`
        + `<circle cx="228" cy="218" r="30" fill="#6e0f2c"/><circle cx="228" cy="218" r="14" fill="#9b1c44"/>` + eyes(350, 40);
      break;
    }
    case 'hood':
      art = body
        + `<path d="M300 180 C150 180 140 360 175 500 L425 500 C460 360 450 180 300 180 Z" fill="${DARK}" ${rim}/>`
        + `<ellipse cx="300" cy="370" rx="80" ry="100" fill="#050306"/>`
        + `<path d="M300 640 C270 600 250 590 236 560" stroke="#c9a25a" stroke-width="4" fill="none"/>`
        + `<circle cx="300" cy="682" r="42" fill="${a}" stroke="#6b3a10" stroke-width="6"/>`
        + `<path d="M300 682 L300 652 M300 682 L322 694" stroke="#3a1d08" stroke-width="5" stroke-linecap="round"/>`;
      break;
    case 'scarecrow': {
      let straw = '';
      for (const [x, dx] of [[196, -30], [214, -18], [232, -6], [404, 30], [386, 18], [368, 6]]) straw += `M${x} 430 L${x + dx} ${500 + Math.abs(dx)} `;
      art = body
        + `<rect x="352" y="700" width="78" height="66" fill="#5a4630" stroke="${a}" stroke-width="3" stroke-dasharray="7 6" transform="rotate(-9 391 733)"/>`
        + `<rect x="160" y="780" width="60" height="54" fill="#4a3a28" stroke="${a}" stroke-width="3" stroke-dasharray="7 6" transform="rotate(7 190 807)"/>`
        + neck + head + `<path d="${straw}" stroke="#d9b65c" stroke-width="6" stroke-linecap="round" opacity=".85"/>`
        + `<path d="M222 236 L246 118 Q300 92 354 118 L378 236 Z" fill="#3a2c1c" ${rim}/>`
        + `<ellipse cx="300" cy="238" rx="196" ry="34" fill="#3a2c1c" ${rim}/>`
        + `<path d="M226 214 L374 214" stroke="#8a2a1a" stroke-width="12"/>` + eyes(350, 40);
      break;
    }
    case 'reaper':
      art = `<path d="M494 900 L462 120" stroke="#5e4c38" stroke-width="12"/>`
        + `<path d="M466 128 C400 50 250 52 140 138 C258 102 382 110 460 180 Z" fill="#c9d3dc" opacity=".9" stroke="${a}" stroke-width="3"/>`
        + body
        + `<path d="M300 168 C140 186 132 380 168 530 L432 530 C468 380 460 186 300 168 Z" fill="${DARK}" ${rim}/>`
        + `<ellipse cx="300" cy="380" rx="80" ry="102" fill="#050306"/>` + eyes(372, 30);
      break;
    case 'horns':
      art = body + neck + head
        + `<path d="M214 262 C186 200 192 146 232 112 C228 168 242 210 264 234 Z M386 262 C414 200 408 146 368 112 C372 168 358 210 336 234 Z" fill="#8a1a1a" stroke="${a}" stroke-width="3"/>`
        + `<path d="M500 900 L500 430 M462 430 L538 430 M462 430 L462 360 M500 430 L500 340 M538 430 L538 360" stroke="#c4322a" stroke-width="10" stroke-linecap="round" fill="none"/>`
        + `<path d="M120 860 C80 780 150 760 110 700 L132 690 L118 724" stroke="#c4322a" stroke-width="7" fill="none"/>` + eyes(350, 40);
      break;
    case 'headless':
      art = body
        + `<path d="M196 610 L214 452 L300 530 L386 452 L404 610 Z" fill="#1a0f14" ${rim}/>`
        + `<g filter="url(#glow)" opacity=".75"><path d="M300 520 C266 456 338 420 300 352 C284 322 312 300 300 270" stroke="${a}" stroke-width="7" fill="none" stroke-linecap="round"/></g>`
        + `<g transform="translate(0 -110)"><ellipse cx="170" cy="760" rx="78" ry="64" fill="#7a3210" stroke="${a}" stroke-width="3"/>`
        + `<ellipse cx="170" cy="760" rx="34" ry="64" fill="none" stroke="#5a2208" stroke-width="5"/>`
        + `<g filter="url(#glow)" fill="#ffd36b"><path d="M128 750 L150 724 L160 756 Z M212 750 L190 724 L180 756 Z"/><path d="M126 784 L150 796 L170 784 L190 796 L214 784 L196 812 L144 812 Z"/></g></g>`;
      break;
    case 'spider': {
      let legs = '';
      for (let i = 0; i < 4; i++) {
        legs += `M${262 - i * 6} ${600 + i * 22} C${190 - i * 30} ${560 + i * 40} ${120 - i * 20} ${620 + i * 50} ${70 - i * 6} ${740 + i * 46} `;
        legs += `M${338 + i * 6} ${600 + i * 22} C${410 + i * 30} ${560 + i * 40} ${480 + i * 20} ${620 + i * 50} ${530 + i * 6} ${740 + i * 46} `;
      }
      art = body + `<path d="${legs}" stroke="#2a1a34" stroke-width="12" fill="none"/><path d="${legs}" stroke="${a}" stroke-opacity=".55" stroke-width="3" fill="none"/>`
        + neck + head
        + `<path d="M206 252 L222 166 L252 226 L276 146 L300 218 L324 146 L348 226 L378 166 L394 252 Z" fill="#1b1022" ${rim}/>`
        + `<g filter="url(#glow)" fill="${a}"><circle cx="276" cy="300" r="5"/><circle cx="324" cy="300" r="5"/><circle cx="262" cy="318" r="4"/><circle cx="338" cy="318" r="4"/></g>` + eyes(352, 40);
      break;
    }
    default:
      art = body + neck + head + eyes();
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" preserveAspectRatio="xMidYMax meet">
<defs>
<linearGradient id="body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#564a5e"/><stop offset=".5" stop-color="#2e2534"/><stop offset="1" stop-color="#16111a"/></linearGradient>
<linearGradient id="sheet" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ece8f4"/><stop offset="1" stop-color="#6f6a85"/></linearGradient>
<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="rim" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
<clipPath id="headclip"><ellipse cx="300" cy="340" rx="112" ry="132"/></clipPath>
</defs>
<g filter="url(#rim)" opacity=".42"><ellipse cx="300" cy="420" rx="210" ry="270" fill="${a}"/></g>
${art}
</svg>`;
}
