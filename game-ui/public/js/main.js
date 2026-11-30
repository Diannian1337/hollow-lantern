// Boot: fit the 1600x900 stage to the window, build generated textures, show the title screen,
// and route global input (click / Space / Enter to advance, Ctrl to skip, A = auto, L = log, Esc).
import { h, $, mount } from './dom.js';
import { api } from './api.js';
import { S, saveSettings } from './store.js';
import { setManifest } from './assets.js';
import * as stage from './stage.js';
import * as dlg from './dialogue.js';
import * as cut from './cutins.js';
import * as ov from './overlays.js';
import * as director from './director.js';
import * as turns from './turns.js';
import { bus } from './bus.js';
import { renderTitle } from './title.js';
import * as menus from './menus.js';
import { t, setLang, defaultLang, lang } from './i18n.js';
import * as opening from './opening.js';
import * as voice from './voice.js';

const stageEl = $('#stage');
let status = { hasKey: false, model: '' };

// ───────────── window ─────────────

function fitStage() {
  const s = Math.min(window.innerWidth / 1600, window.innerHeight / 900);
  stageEl.style.transform = `scale(${s})`;
}
window.addEventListener('resize', fitStage);
fitStage();

// ───────────── generated textures (used until real backgrounds exist) ─────────────

function makeTextures() {
  const c = document.createElement('canvas');
  c.width = 1600;
  c.height = 900;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 900);
  g.addColorStop(0, '#07061a');
  g.addColorStop(1, '#0d0714');
  x.fillStyle = g;
  x.fillRect(0, 0, 1600, 900);
  const neb = [[420, 300, 420, 'rgba(120,80,220,.22)'], [1000, 420, 520, 'rgba(70,90,200,.18)'], [1250, 200, 300, 'rgba(200,90,160,.12)'], [700, 650, 380, 'rgba(60,40,120,.2)']];
  for (const [cx, cy, r, col] of neb) {
    const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = rg;
    x.fillRect(0, 0, 1600, 900);
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1400; i++) {
    const r = rnd() < 0.96 ? rnd() * 1.1 + 0.2 : rnd() * 1.8 + 1;
    const sx = rnd() * 1600;
    const sy = rnd() * 900;
    if (r > 1.6) {
      const halo = x.createRadialGradient(sx, sy, 0, sx, sy, r * 5);
      halo.addColorStop(0, 'rgba(210,210,255,.35)');
      halo.addColorStop(1, 'rgba(210,210,255,0)');
      x.fillStyle = halo;
      x.fillRect(sx - r * 5, sy - r * 5, r * 10, r * 10);
    }
    x.fillStyle = `rgba(${220 + rnd() * 35},${215 + rnd() * 40},255,${0.35 + rnd() * 0.65})`;
    x.beginPath();
    x.arc(sx, sy, r, 0, Math.PI * 2);
    x.fill();
  }
  document.documentElement.style.setProperty('--stars', `url(${c.toDataURL('image/jpeg', 0.88)})`);

  const n = document.createElement('canvas');
  n.width = n.height = 160;
  const y = n.getContext('2d');
  const img = y.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 10;
  }
  y.putImageData(img, 0, 0);
  document.documentElement.style.setProperty('--noise', `url(${n.toDataURL()})`);
}

// ───────────── title ─────────────

async function titleScreen() {
  director.stop();
  cut.clearAll();
  ov.closeAll();
  mount($('#controls'));
  stage.setScene('title', { force: true });
  dlg.hide();
  let resume = null;
  const id = location.hash.slice(1);
  if (id) {
    try {
      resume = (await api.get(id)).game;
      if (resume.done && !resume.waiting) resume = null; // a death can end the game and still offer a rewind
    } catch {
      resume = null;
    }
  }
  titleResume = resume;
  drawTitle();
}

let titleResume = null;
// The AI the next game uses: the provider chosen in Options if its key is set, otherwise the first
// one with a key, otherwise Mock (menus.effectiveProvider). Older settings hold only 'anthropic' or 'mock'.
const gameProvider = () => menus.effectiveProvider(S.settings.provider, status);
function drawTitle() {
  const resume = titleResume;
  const p = gameProvider();
  const provider = p === 'mock' ? t('title.offline') : p === 'anthropic' ? status.model : (status.providers?.[p]?.model || p);
  // No key for any provider (Mock chosen on purpose is not "missing")
  const missing = S.settings.provider !== 'mock' && p === 'mock';
  renderTitle({
    resume,
    aiLine: t('title.ai', { p: provider }) + (missing ? t('title.noKey') : ''),
    onContinue: () => resumeGame(resume),
    onNew: () => newGame('player'),
    onWatch: () => newGame('auto'),
    onOptions: () => menus.openOptions({ inGame: false, status }),
    // A desktop shell (Electron/Tauri) listens for 'exit'; a browser tab can only close itself if it opened itself
    onExit: () => { bus.emit('exit'); window.close(); ov.toast(t('title.closeToExit'), 'info'); },
  });
}

async function newGame(mode) {
  const set = S.settings;
  S.mode = mode;
  S.reveal = mode === 'auto' && !!set.reveal;
  try {
    const r = await api.newGame({
      mode,
      provider: gameProvider(),
      challenges: set.challenges || 3,
      effort: set.effort || 'low', // Options → AI reasoning
      players: set.players || 10,
      seed: set.seed || undefined,
      // The engine is to write its narration and the characters' lines in this language
      lang: lang(),
    }, { reveal: S.reveal });
    history.replaceState(null, '', `#${r.game.id}`);
    voice.warm(); // the voice model loads while the opening plays
    $('#hud').innerHTML = '';
    if (mode === 'player') {
      S.game = r.game;
      await opening.playOpening();
    }
    director.start(r.game);
  } catch (e) {
    ov.toast(e.message || String(e));
  }
}

function resumeGame(game) {
  S.mode = game.mode;
  S.reveal = game.mode === 'auto' && !!S.settings.reveal;
  $('#hud').innerHTML = '';
  director.start(game, { resume: true });
}

// ───────────── global input ─────────────

function advanceAny() {
  if (ov.isOpen()) return;
  if (opening.poke()) return;
  if (!cut.skip()) dlg.advance();
}

stageEl.addEventListener('click', (e) => {
  if (e.target.closest('button, input, textarea, select, .modal, .menu, .chip, .vcard')) return;
  advanceAny();
});

let skipTimer = null;
window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('textarea, input, select')) return;
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    advanceAny();
  } else if (e.key === 'Escape') {
    ov.closeTop();
  } else if (e.key === 'Control' && !skipTimer) {
    skipTimer = setInterval(advanceAny, 90); // hold Ctrl to skip through lines
  } else if (opening.active()) {
    // no menus during the opening (the case file would show the secret role early)
  } else if ((e.key === 'a' || e.key === 'A') && S.game && !ov.isOpen()) {
    bus.emit('toggle-auto');
  } else if ((e.key === 'l' || e.key === 'L') && S.game && !ov.isOpen()) {
    menus.openLog();
  } else if (e.key === 'Tab' && S.game && !ov.isOpen()) {
    e.preventDefault();
    menus.openCaseFile();
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === 'Control') {
    clearInterval(skipTimer);
    skipTimer = null;
  }
});
window.addEventListener('blur', () => {
  clearInterval(skipTimer);
  skipTimer = null;
});

bus.on('open', (what, arg) => {
  if (what === 'log') menus.openLog();
  if (what === 'casefile') menus.openCaseFile();
  if (what === 'profile') menus.openProfile(arg);
  if (what === 'settings') menus.openOptions({ inGame: true, status });
});
bus.on('toggle-auto', () => {
  S.settings.auto = !S.settings.auto;
  saveSettings();
  stage.setAutoButton(S.settings.auto);
  dlg.rearm();
});
bus.on('reveal', (on) => {
  S.reveal = on;
  S.settings.reveal = on;
  saveSettings();
});
bus.on('quit', () => {
  history.replaceState(null, '', location.pathname);
  titleScreen();
});
bus.on('again', () => newGame(S.mode));
// The language changed in Options: redraw what is on screen now (the HUD, the line, the cut-in, the turn's controls)
bus.on('lang', () => {
  if (stage.currentScene() === 'title') return drawTitle();
  stage.refreshHud();
  dlg.relang();
  cut.relang();
  turns.relang();
});

// ───────────── boot ─────────────

(async function boot() {
  setLang(S.settings.lang || defaultLang());
  makeTextures();
  try {
    status = await api.status();
  } catch {
    status = { hasKey: false };
  }
  voice.setAvailable(status.voice);
  try {
    setManifest(await api.assets());
  } catch {
    setManifest(null);
  }
  await document.fonts?.ready;
  titleScreen();
})();
