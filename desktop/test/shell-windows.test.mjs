// shell-windows.js: what the Settings page is told (getState) and what Save and Cancel do, with fake Electron objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createShellWindows } from '../src/shell-windows.js';

const shellDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'shell');
const SHELL_EVENT = { senderFrame: { url: 'hollow://shell/settings.html' }, sender: {} };
const quiet = { info() {}, warn() {}, error() {} };

/** A store double with the real store's API (keys in memory). */
function fakeStore(keys = {}) {
  const k = { anthropic: null, deepseek: null, openai: null, ...keys };
  let s = { version: 3, keysEnc: {}, firstRunDone: false };
  return {
    encryptionAvailable: true,
    get: () => ({ ...s }),
    getKey: (id = 'anthropic') => k[id],
    getKeys: () => ({ ...k }),
    hasKey: (id = 'anthropic') => !!k[id],
    keyLast4: (id = 'anthropic') => (k[id] ? k[id].slice(-4) : null),
    keySessionOnly: () => false,
    setKeys(map) {
      for (const [id, v] of Object.entries(map)) k[id] = v;
    },
    update(patch) {
      s = { ...s, ...patch };
    },
  };
}

function setup({ inGame = false, keys } = {}) {
  const handlers = {};
  const calls = { apply: 0 };
  const electron = {
    BrowserWindow: class {
      static fromWebContents() {
        return null;
      }
    },
    ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
    shell: {},
    screen: {},
  };
  createShellWindows({
    electron,
    preload: 'p.cjs',
    getMainWin: () => null,
    store: fakeStore(keys),
    getLang: async () => 'en',
    getKeySources: () => ({ anthropic: 'none', deepseek: 'none', openai: 'none' }),
    isGameInProgress: async () => inGame,
    testKey: async () => ({ kind: 'valid' }),
    envKey: () => null,
    applySettings: async () => {
      calls.apply++;
    },
    retry: async () => {},
    openLogs: () => {},
    quit: () => {},
    info: { version: '0.1.0', mode: 'packaged', logsDir: 'C:\\logs' },
    logger: quiet,
  });
  const call = (name, ...args) => handlers[`hollow:${name}`](SHELL_EVENT, ...args);
  return { call, calls, handlers };
}

test('getState reports a game in progress (the page then shows the note), and none on the title screen', async () => {
  assert.equal((await setup({ inGame: true }).call('getState')).gameInProgress, true);
  assert.equal((await setup({ inGame: false }).call('getState')).gameInProgress, false);
});

test('getState: exactly three providers in order, each with its fixed model; no model list, model or logs choice', async () => {
  const st = await setup().call('getState');
  assert.deepEqual(st.providers.map((p) => [p.id, p.name, p.modelName]), [
    ['anthropic', 'Anthropic', 'Claude Haiku 5.5'],
    ['deepseek', 'DeepSeek', 'DeepSeek Flash'],
    ['openai', 'OpenAI', 'GPT-6 Luna'],
  ]);
  for (const k of ['models', 'model', 'saveLogs', 'gameLogsDir']) assert.ok(!(k in st), k);
  for (const p of st.providers) for (const k of ['freeModel', 'defaultModel']) assert.ok(!(k in p), `${p.id}.${k}`);
  assert.ok(!JSON.stringify(st).includes('sk-'), 'never a key');
});

test('Save with a new key restarts the game server; Save with nothing changed and Cancel keep the game', async () => {
  const a = setup({ inGame: true });
  assert.deepEqual(await a.call('save', { keys: { anthropic: 'sk-ant-fake-1234' } }), { ok: true });
  assert.equal(a.calls.apply, 1);

  const b = setup({ inGame: true });
  assert.deepEqual(await b.call('save', { model: 'claude-opus-5-5', saveLogs: true, providerModels: { deepseek: 'x' } }), { ok: true });
  assert.equal(b.calls.apply, 0, 'old model or logs fields change nothing, so no restart');

  const c = setup({ inGame: true });
  await c.call('close');
  assert.equal(c.calls.apply, 0);
});

test('settings.html: the in-game note exists and starts hidden; no model picker, no logs checkbox', () => {
  const html = fs.readFileSync(path.join(shellDir, 'settings.html'), 'utf8');
  assert.match(html, /<p id="gameWarning"[^>]*data-t="settings\.gameWarning"[^>]*hidden/);
  assert.ok(!/type="checkbox"/.test(html), 'no checkbox');
  assert.ok(!/id="logs"/.test(html));
  const js = fs.readFileSync(path.join(shellDir, 'settings.js'), 'utf8');
  assert.ok(!/radio/.test(js), 'no model radio list');
  assert.match(js, /\$\('gameWarning'\)\.hidden = !state\.gameInProgress/);
});
