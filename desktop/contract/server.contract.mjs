// Contract test (npm run test:contract): starts the real game-ui/server.js the way the shell does (server-env.js +
// server-process.js, here with plain Node instead of Electron's utility process) and checks the API the shell
// relies on (design.md "Contract with game-ui"). Mock games only: no API key or network needed.
// Fails loudly when other agents change game-ui or lab in a way that would break the desktop app.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePaths } from '../src/paths.js';
import { buildServerEnv } from '../src/server-env.js';
import { createServerProcess } from '../src/server-process.js';
import { nodeForker } from '../src/forkers.js';
import { PROVIDERS } from '../src/settings-model.js';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const paths = resolvePaths({ isPackaged: false, desktopDir, env: process.env });
const lines = [];
const logger = { info: (l) => lines.push(l), warn: (l) => lines.push(l), error: (l) => lines.push(l) };

let sp;
let base;

before(async () => {
  sp = createServerProcess({
    paths,
    // As in the shell, but game logs always off: a test must not write into game-ui/logs.
    getEnv: (port) => ({
      ...buildServerEnv({ baseEnv: process.env, port, engineDir: paths.engineDir, mode: 'source' }),
      GAME_UI_LOGS: '0',
    }),
    logger,
    fork: nodeForker(),
  });
  await sp.start();
  base = `http://127.0.0.1:${sp.port}`;
});

after(async () => {
  await sp?.stop();
});

const getJson = async (p, init) => {
  const res = await fetch(base + p, init);
  const body = await res.json();
  return { res, body };
};

test('the server is bound to 127.0.0.1 on the port the shell chose', () => {
  assert.equal(sp.state, 'ready');
  assert.ok(sp.port > 0);
  assert.ok(lines.some((l) => l.includes(String(sp.port))));
});

test('GET /api/status -> { model, hasKey, engineDir }', async () => {
  const { res, body } = await getJson('/api/status');
  assert.equal(res.status, 200);
  assert.equal(typeof body.model, 'string');
  assert.equal(typeof body.hasKey, 'boolean');
  assert.equal(path.resolve(body.engineDir), path.resolve(paths.engineDir));
});

test('GET / serves the game page, which loads js/main.js with a relative URL', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/html/);
  const html = await res.text();
  assert.match(html, /<script[^>]+src=["'](\.\/)?js\/main\.js["']/);
});

test('the fonts the shell pages borrow exist', async () => {
  for (const p of ['/css/fonts-zh.css', '/assets/fonts/Cinzel.woff2', '/assets/fonts/CormorantGaramond.woff2']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    await res.arrayBuffer();
  }
});

test('GET /api/assets lists portraits', async () => {
  const { res, body } = await getJson('/api/assets');
  assert.equal(res.status, 200);
  for (const k of ['portraits', 'avatars', 'bg', 'sfx']) assert.ok(k in body, k);
  const n = Array.isArray(body.portraits) ? body.portraits.length : Object.keys(body.portraits || {}).length;
  assert.ok(n > 0, 'some portraits');
});

test('a Mock auto game with 8 players: created, advanced, readable by id', async () => {
  const { res, body } = await getJson('/api/games', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'auto', provider: 'mock', players: 8 }),
  });
  assert.equal(res.status, 200, JSON.stringify(body).slice(0, 300));
  const game = body.game;
  assert.equal(typeof game.id, 'string');
  assert.match(game.id, /^[A-Za-z0-9_-]+$/, 'ids fit in the URL hash (game-state.js gameIdFromHash)');
  assert.equal(game.seats.length, 8);
  assert.ok(Array.isArray(game.entries));

  let have = Math.max(-1, ...game.entries.map((e) => e.idx));
  const first = have;
  for (let i = 0; i < 10 && have < first + 5; i++) {
    const r = await getJson(`/api/games/${game.id}/advance?have=${have}&shown=${have}`, { method: 'POST' });
    assert.equal(r.res.status, 200);
    for (const e of r.body.game.entries) have = Math.max(have, e.idx);
    if (r.body.game.done) break;
  }
  assert.ok(have > first, 'advance returned new entries');

  const g = await getJson(`/api/games/${game.id}`);
  assert.equal(g.res.status, 200);
  assert.equal(typeof g.body.game.done, 'boolean');
  assert.ok('waiting' in g.body.game);
});

test('GET /api/games/<unknown> -> 404 (the close guard treats it as "no game")', async () => {
  const res = await fetch(base + '/api/games/no-such-game');
  assert.equal(res.status, 404);
  await res.arrayBuffer();
});

// ── Three AI providers (Requirement 10) ──

test('GET /api/status -> providers { anthropic, deepseek, openai: { name, model, hasKey, keyEnv } }', async () => {
  const { body } = await getJson('/api/status');
  assert.ok(body.providers && typeof body.providers === 'object', 'providers');
  for (const p of PROVIDERS) {
    const s = body.providers[p.id];
    assert.ok(s, p.id);
    assert.equal(s.keyEnv, p.keyEnv, `${p.id}.keyEnv`);
    assert.equal(typeof s.name, 'string');
    assert.equal(typeof s.model, 'string');
    assert.equal(typeof s.hasKey, 'boolean');
  }
  assert.equal(body.providers.anthropic.hasKey, body.hasKey, 'hasKey stays Anthropic\'s');
  assert.equal(body.providers.anthropic.model, body.model);
});

/**
 * A copy of the engine with no .env (only the run-time folders, node_modules linked), so the "no key" case does not
 * depend on what lab/.env holds on this PC. The copy never opens .env: it copies by allow-list.
 */
function engineCopyWithoutDotenv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-contract-'));
  const lab = path.join(root, 'lab');
  for (const entry of ['package.json', 'src', 'prompts']) {
    fs.cpSync(path.join(paths.engineDir, entry), path.join(lab, entry), { recursive: true, filter: (src) => !path.basename(src).startsWith('.env') });
  }
  fs.symlinkSync(path.join(paths.engineDir, 'node_modules'), path.join(lab, 'node_modules'), 'junction');
  return { root, lab };
}

async function withServer({ engineDir, apiKeys = {}, inheritedModels = {}, extraEnv = {} }, fn) {
  // No key from this shell's own environment either
  const baseEnv = { ...process.env };
  for (const p of PROVIDERS) {
    delete baseEnv[p.keyEnv];
    delete baseEnv[p.modelEnv];
  }
  Object.assign(baseEnv, inheritedModels, extraEnv);
  const s = createServerProcess({
    paths: { ...paths, engineDir },
    getEnv: (port) => buildServerEnv({
      baseEnv,
      port,
      engineDir,
      mode: 'packaged',
      apiKeys,
    }),
    logger,
    fork: nodeForker(),
  });
  await s.start();
  try {
    await fn(`http://127.0.0.1:${s.port}`);
  } finally {
    await s.stop();
  }
}

test('fake DeepSeek and OpenAI keys in the env -> hasKey true; none -> false; a keyless provider plays Mock', async (t) => {
  const copy = engineCopyWithoutDotenv();
  t.after(() => fs.rmSync(copy.root, { recursive: true, force: true }));
  // Fake values only: nothing here ever calls the DeepSeek or OpenAI API (only /api/status is asked)
  await withServer({
    engineDir: copy.lab,
    apiKeys: { deepseek: 'fake-deepseek-key-for-the-contract-test', openai: 'fake-openai-key-for-the-contract-test' },
    // A model set in the environment (or saved by an older version) must not reach the engine
    inheritedModels: { ANTHROPIC_MODEL: 'claude-opus-5-5', DEEPSEEK_MODEL: 'deepseek-contract-model', OPENAI_MODEL: 'gpt-contract' },
  }, async (url) => {
    const st = await (await fetch(`${url}/api/status`)).json();
    assert.equal(st.providers.deepseek.hasKey, true);
    assert.equal(st.providers.openai.hasKey, true);
    assert.equal(st.providers.anthropic.hasKey, false);
    assert.equal(st.hasKey, false);
    for (const p of PROVIDERS) assert.equal(st.providers[p.id].model, p.model, `${p.id}: the engine default, never an inherited model`);
    assert.equal(st.model, 'claude-haiku-5-5');
  });
  await withServer({ engineDir: copy.lab }, async (url) => {
    const st = await (await fetch(`${url}/api/status`)).json();
    for (const p of PROVIDERS) assert.equal(st.providers[p.id].hasKey, false, p.id);
    for (const provider of ['deepseek', 'openai', 'anthropic']) {
      const res = await fetch(`${url}/api/games`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'auto', provider, players: 8 }),
      });
      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.game.provider, 'mock', `${provider} without a key becomes mock`);
    }
  });
});
// ── Character voices (game-ui/server/voice; kiro-runs/voice-packaging.md "How to check it headless", 1 to 5) ──

const postVoice = (body) => fetch(base + '/api/voice', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

test('voices: /api/status voice true; warm 204; a Vesper line is a WAV; the player and Chinese text get 204', { timeout: 90_000 }, async () => {
  const { body } = await getJson('/api/status');
  assert.equal(body.voice, true, 'voice: true (model and packages found)');

  const warm = await postVoice({ warm: true });
  assert.equal(warm.status, 204);
  await warm.arrayBuffer();

  // The first line may wait for the model (about 2 s on the build PC; 30 s allowed)
  const t0 = Date.now();
  const res = await postVoice({ who: 'vesper', text: 'Strange... I feel I have stood on this bridge before.' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.match(res.headers.get('x-voice-ms') || '', /^\d+$/);
  const wav = Buffer.from(await res.arrayBuffer());
  assert.ok(wav.length > 44, `body ${wav.length} bytes`);
  assert.equal(wav.toString('latin1', 0, 4), 'RIFF');
  assert.equal(wav.toString('latin1', 8, 12), 'WAVE');
  assert.ok(Date.now() - t0 < 30_000, 'first line within 30 s');
  assert.ok(lines.some((l) => /Voices: on/.test(l)), 'the server logged "Voices: on"');
  for (let i = 0; i < 20 && !lines.some((l) => /Voices: Kokoro-82M ready in \d+ ms/.test(l)); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(lines.some((l) => /Voices: Kokoro-82M ready in \d+ ms/.test(l)), 'the server logged "Kokoro-82M ready"');

  for (const b of [{ who: 'player', text: 'hello' }, { who: 'vesper', text: '\u4f60\u597d' }]) {
    const r = await postVoice(b);
    assert.equal(r.status, 204, JSON.stringify(b));
    await r.arrayBuffer();
  }
});

test('voices off (GAME_UI_VOICE=0): voice false, POST /api/voice 503, and a Mock game still plays', async (t) => {
  const copy = engineCopyWithoutDotenv();
  t.after(() => fs.rmSync(copy.root, { recursive: true, force: true }));
  await withServer({ engineDir: copy.lab, extraEnv: { GAME_UI_VOICE: '0' } }, async (url) => {
    const st = await (await fetch(`${url}/api/status`)).json();
    assert.equal(st.voice, false);
    const v = await fetch(`${url}/api/voice`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"warm":true}' });
    assert.equal(v.status, 503);
    await v.arrayBuffer();
    const res = await fetch(`${url}/api/games`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', provider: 'mock', players: 8 }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).game.provider, 'mock');
  });
});