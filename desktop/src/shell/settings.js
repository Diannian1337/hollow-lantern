// The Settings window (hollow://shell/settings.html). Talks to the main process only through window.hollowShell.
// The page never sees a saved key: per provider only whether one exists, its last 4 characters and where the key in
// use comes from. One block per AI (Anthropic, DeepSeek, OpenAI), each labeled with its one fixed model; the keys
// are the only setting.
import { tr } from './strings.js';

const api = window.hollowShell;
const $ = (id) => document.getElementById(id);

let state;
let lang = 'en';
let busy = false;
/** @type {Record<string, { clear: boolean, key: HTMLInputElement, clearBtn: HTMLButtonElement, info: HTMLElement,
 *   test?: HTMLButtonElement, result?: HTMLElement }>} */
const ui = {};
const t = (key, vars) => tr(lang, key, vars);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
};

function keyInfoText(p) {
  const u = ui[p.id];
  if (u.clear) return t('settings.keyWillClear');
  if (p.hasKey) return t('settings.keySaved', { last4: p.keyLast4 });
  if (p.keySource === 'env') return t('settings.keyFromEnv', { env: p.keyEnv });
  if (p.keySource === 'dotenv') return t('settings.keyFromDotenv');
  return t('settings.keyNone');
}

const anyTyped = () => state.providers.some((p) => ui[p.id].key.value.trim());

function renderKeys() {
  for (const p of state.providers) {
    const u = ui[p.id];
    u.key.placeholder = !u.clear && p.hasKey ? t('settings.keySaved', { last4: p.keyLast4 }) : t(`settings.keyPlaceholder.${p.id}`);
    u.info.textContent = keyInfoText(p);
    u.clearBtn.disabled = busy || (!p.hasKey && !u.key.value) || u.clear;
  }
  $('offline').hidden = state.anyKey || anyTyped();
}

function buildProvider(p) {
  const key = el('input', { id: `key-${p.id}`, type: 'password', spellcheck: false, autocomplete: 'off' });
  const clearBtn = el('button', { type: 'button', textContent: t('settings.clearKey') });
  const info = el('p', { className: 'note' });
  const u = { clear: false, key, clearBtn, info };
  ui[p.id] = u;
  const row = el('div', { className: 'row' }, key);
  const section = el('section', { className: 'provider' },
    el('h2', { textContent: t('settings.provider', { name: p.name, model: p.modelName }) }),
    el('label', { htmlFor: key.id, textContent: t(`settings.key.${p.id}`) }),
    row,
    info);
  // Test key: Anthropic only (its free models endpoint); a bad DeepSeek or OpenAI key shows up in the game itself
  if (p.id === 'anthropic') {
    u.test = el('button', { type: 'button', textContent: t('settings.testKey') });
    u.result = el('p', { className: 'note', role: 'status' });
    u.test.addEventListener('click', onTest);
    row.append(u.test);
    section.append(u.result);
  }
  row.append(clearBtn);

  key.addEventListener('input', () => {
    if (key.value) u.clear = false;
    if (u.result) u.result.textContent = '';
    renderKeys();
  });
  clearBtn.addEventListener('click', () => {
    key.value = '';
    u.clear = p.hasKey;
    if (u.result) u.result.textContent = '';
    renderKeys();
  });
  return section;
}

function render() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = t('settings.title');
  $('title').textContent = t('settings.title');
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t);
  $('providers').replaceChildren(...state.providers.map(buildProvider));
  $('desktopLog').textContent = t('settings.desktopLog', { dir: state.logsDir });
  $('noEncryption').hidden = state.encryptionAvailable;
  // Opened during a game: saving a change restarts the game server, which ends that game; Cancel keeps it
  $('gameWarning').hidden = !state.gameInProgress;
  renderKeys();
}

function setBusy(on) {
  busy = on;
  for (const id of ['save', 'cancel', 'offline']) $(id).disabled = on;
  for (const u of Object.values(ui)) {
    u.key.disabled = on;
    if (u.test) u.test.disabled = on;
  }
  renderKeys();
}

function showError(text) {
  $('saveError').textContent = text;
  $('saveError').hidden = !text;
}

async function onTest() {
  const p = state.providers.find((x) => x.id === 'anthropic');
  const u = ui.anthropic;
  const typed = u.key.value.trim();
  const out = u.result;
  if (!typed && !p.hasKey && p.keySource !== 'env') {
    out.textContent = t(p.keySource === 'dotenv' ? 'settings.test.dotenv' : 'settings.test.noKey');
    return;
  }
  out.textContent = t('settings.testing');
  out.className = 'note';
  setBusy(true);
  try {
    const r = await api.testKey(typed || undefined);
    if (r.kind === 'valid') {
      out.textContent = t('settings.test.valid');
      out.className = 'note good';
    } else if (r.kind === 'rejected') {
      out.textContent = r.status ? t('settings.test.rejected', { status: r.status }) : t('settings.error.badKey');
      out.className = 'note warn';
    } else if (r.kind === 'nokey') {
      out.textContent = t(p.keySource === 'dotenv' ? 'settings.test.dotenv' : 'settings.test.noKey');
      out.className = 'note';
    } else {
      out.textContent = t('settings.test.unreachable', { reason: r.message });
      out.className = 'note warn';
    }
  } finally {
    setBusy(false);
  }
}

async function onSave(e) {
  e.preventDefault();
  if (busy) return;
  showError('');
  const req = {};
  const keys = {};
  for (const p of state.providers) {
    const u = ui[p.id];
    const typed = u.key.value.trim();
    if (typed) keys[p.id] = typed;
    else if (u.clear) keys[p.id] = null;
  }
  if (Object.keys(keys).length) req.keys = keys;
  setBusy(true);
  $('status').textContent = t('settings.saving');
  let r;
  try {
    r = await api.save(req);
  } catch (err) {
    r = { ok: false, error: String(err?.message || err) };
  }
  if (r?.ok) return; // the main process closes this window
  setBusy(false);
  $('status').textContent = '';
  const name = state.providers.find((p) => p.id === r?.provider)?.name;
  if (r?.error === 'badKey') showError(name ? t('settings.error.badKeyFor', { provider: name }) : t('settings.error.badKey'));
  else if (r?.error === 'badRequest') showError(t('settings.error.badRequest'));
  else showError(t('settings.saveFailed', { reason: r?.error || '?' }));
}

async function main() {
  state = await api.getState();
  lang = state.lang === 'zh' ? 'zh' : 'en';
  render();
  $('form').hidden = false;
  $('form').addEventListener('submit', onSave);
  $('cancel').addEventListener('click', () => api.close());
  $('offline').addEventListener('click', () => api.playOffline());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !busy) api.close();
  });
  ui.anthropic?.key.focus();
}

main();
