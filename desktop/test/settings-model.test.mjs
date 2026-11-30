import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_SETTINGS, PROVIDERS, PROVIDER_IDS,
  parseSettings, resolveKeySource, resolveKeySources, anyKeySource,
} from '../src/settings-model.js';
import { dotenvHasKey, dotenvKeys } from '../src/dotenv-probe.js';
import * as settingsModel from '../src/settings-model.js';

test('defaults (version 3: one encrypted key per provider, no model and no logs choice)', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    version: 3,
    keysEnc: { anthropic: null, deepseek: null, openai: null },
    firstRunDone: false,
  });
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS.keysEnc));
});

test('PROVIDERS: three fixed AIs, in this order, with the env names the game server reads (lab/src/llm.js)', () => {
  assert.deepEqual(PROVIDER_IDS, ['anthropic', 'deepseek', 'openai']);
  assert.deepEqual(PROVIDERS.map((p) => [p.id, p.name, p.keyEnv, p.modelEnv, p.model, p.modelName]), [
    ['anthropic', 'Anthropic', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'claude-haiku-5-5', 'Claude Haiku 5.5'],
    ['deepseek', 'DeepSeek', 'DEEPSEEK_API_KEY', 'DEEPSEEK_MODEL', 'deepseek-flash', 'DeepSeek Flash'],
    ['openai', 'OpenAI', 'OPENAI_API_KEY', 'OPENAI_MODEL', 'gpt-6-luna', 'GPT-6 Luna'],
  ]);
  assert.ok(Object.isFrozen(PROVIDERS) && PROVIDERS.every(Object.isFrozen));
});

test('no model list and no model choice are exported any more', () => {
  for (const name of ['MODELS', 'DEFAULT_MODEL', 'FREE_MODEL_PROVIDERS', 'isValidModelName']) assert.ok(!(name in settingsModel), name);
});

test('parseSettings reads a valid version 3 file', () => {
  const data = { version: 3, keysEnc: { anthropic: 'QUJD', deepseek: 'REVG', openai: null }, firstRunDone: true };
  const { settings, corrupt, migrated } = parseSettings(JSON.stringify(data));
  assert.equal(corrupt, false);
  assert.equal(migrated, false);
  assert.deepEqual(settings, data);
});

test('parseSettings: a version 2 file with Sonnet, Opus, provider models and a logs flag keeps only the keys', () => {
  for (const model of ['claude-sonnet-5-5', 'claude-opus-5-5']) {
    const v2 = {
      version: 2,
      model,
      modelExplicit: true,
      providerModels: { deepseek: 'deepseek-pro', openai: 'gpt-x' },
      saveLogs: true,
      keysEnc: { anthropic: 'QUJD', deepseek: null, openai: 'T1BF' },
      firstRunDone: true,
    };
    const { settings, corrupt, migrated } = parseSettings(JSON.stringify(v2));
    assert.equal(corrupt, false);
    assert.equal(migrated, true, 'rewritten once in the new shape');
    assert.deepEqual(settings, { version: 3, keysEnc: { anthropic: 'QUJD', deepseek: null, openai: 'T1BF' }, firstRunDone: true });
  }
});

test('parseSettings migrates a version 1 file: the Anthropic key is kept, the model is dropped', () => {
  const v1 = { version: 1, model: 'claude-sonnet-5-5', modelExplicit: true, saveLogs: false, apiKeyEnc: 'QUJD', firstRunDone: true };
  const { settings, corrupt, migrated } = parseSettings(JSON.stringify(v1));
  assert.equal(corrupt, false);
  assert.equal(migrated, true);
  assert.deepEqual(settings, { version: 3, keysEnc: { anthropic: 'QUJD', deepseek: null, openai: null }, firstRunDone: true });
  // A version 1 file without a key migrates too (only the shape changes)
  assert.equal(parseSettings(JSON.stringify({ version: 1, model: 'claude-haiku-5-5' })).migrated, true);
});

test('parseSettings: missing file (null/empty) means defaults, not corrupt, nothing to migrate', () => {
  for (const input of [null, undefined, '']) {
    const r = parseSettings(input);
    assert.equal(r.corrupt, false);
    assert.equal(r.migrated, false);
    assert.deepEqual(r.settings, structuredClone({ ...DEFAULT_SETTINGS, keysEnc: { ...DEFAULT_SETTINGS.keysEnc } }));
  }
});

test('parseSettings: invalid JSON or a non-object is corrupt and gives defaults', () => {
  for (const input of ['{not json', '[1,2]', '"str"', '42', 'null']) {
    const r = parseSettings(input);
    assert.equal(r.corrupt, true, input);
    assert.deepEqual(r.settings, parseSettings(null).settings);
  }
});

test('parseSettings: bad field types fall back field by field; unknown provider -> ignored', () => {
  const { settings, corrupt } = parseSettings(JSON.stringify({
    version: 3,
    keysEnc: { anthropic: 12, deepseek: '', evil: 'QUJD' },
    firstRunDone: 1,
    extra: 'x',
  }));
  assert.equal(corrupt, false);
  assert.deepEqual(settings, parseSettings(null).settings);
});

test('parseSettings never shares state with DEFAULT_SETTINGS', () => {
  const a = parseSettings(null).settings;
  a.keysEnc.deepseek = 'x';
  a.firstRunDone = true;
  const b = parseSettings(null).settings;
  assert.equal(b.keysEnc.deepseek, null);
  assert.equal(b.firstRunDone, false);
});

﻿test('resolveKeySource precedence: saved > env > lab/.env (source only) > none', () => {
  assert.equal(resolveKeySource({ saved: true, env: 'sk-ant-x', dotenvHasKey: true, mode: 'source' }), 'saved');
  assert.equal(resolveKeySource({ saved: false, env: 'sk-ant-x', dotenvHasKey: true, mode: 'source' }), 'env');
  assert.equal(resolveKeySource({ saved: false, env: '', dotenvHasKey: true, mode: 'source' }), 'dotenv');
  assert.equal(resolveKeySource({ saved: false, env: '  ', dotenvHasKey: false, mode: 'source' }), 'none');
  assert.equal(resolveKeySource({ saved: false, env: undefined, dotenvHasKey: true, mode: 'packaged' }), 'none');
  assert.equal(resolveKeySource({}), 'none');
});

test('resolveKeySources: the same precedence for each provider, from its own env name', () => {
  const r = resolveKeySources({
    saved: { anthropic: false, deepseek: true, openai: false },
    env: { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: '' },
    dotenv: { OPENAI_API_KEY: true },
    mode: 'source',
  });
  assert.deepEqual(r, { anthropic: 'env', deepseek: 'saved', openai: 'dotenv' });
  const packaged = resolveKeySources({ saved: {}, env: {}, dotenv: { DEEPSEEK_API_KEY: true }, mode: 'packaged' });
  assert.deepEqual(packaged, { anthropic: 'none', deepseek: 'none', openai: 'none' });
  assert.equal(anyKeySource(packaged), false);
  assert.equal(anyKeySource({ ...packaged, openai: 'env' }), true);
  assert.deepEqual(resolveKeySources(), { anthropic: 'none', deepseek: 'none', openai: 'none' });
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hl-dotenv-'));

test('dotenvHasKey: true only for a non-empty ANTHROPIC_API_KEY line; returns a boolean', () => {
  const cases = [
    ['ANTHROPIC_API_KEY=abc\n', true],
    ['# c\nPORT=5173\r\n  ANTHROPIC_API_KEY = "abc"  \r\n', true],
    ["ANTHROPIC_API_KEY='x'", true],
    ['ANTHROPIC_API_KEY=\n', false],
    ['ANTHROPIC_API_KEY=""\n', false],
    ['ANTHROPIC_API_KEY=   \n', false],
    ['# ANTHROPIC_API_KEY=abc\n', false],
    ['OTHER_ANTHROPIC_API_KEY=abc\n', false],
    ['PORT=1\n', false],
  ];
  for (const [text, want] of cases) {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, '.env'), text);
    const got = dotenvHasKey(dir);
    assert.equal(typeof got, 'boolean');
    assert.equal(got, want, JSON.stringify(text));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dotenvKeys: one boolean per key name, nothing else', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '.env'), 'ANTHROPIC_API_KEY=\n# DEEPSEEK_API_KEY=x\nOPENAI_API_KEY=abc\nDEEPSEEK_MODEL=m\n');
  const r = dotenvKeys(dir);
  assert.deepEqual(r, { ANTHROPIC_API_KEY: false, DEEPSEEK_API_KEY: false, OPENAI_API_KEY: true });
  for (const v of Object.values(r)) assert.equal(typeof v, 'boolean');
  assert.deepEqual(dotenvKeys(path.join(dir, 'missing')), { ANTHROPIC_API_KEY: false, DEEPSEEK_API_KEY: false, OPENAI_API_KEY: false });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dotenvHasKey: no file or no folder -> false', () => {
  const dir = tmp();
  assert.equal(dotenvHasKey(dir), false);
  assert.equal(dotenvHasKey(path.join(dir, 'missing')), false);
  assert.equal(dotenvHasKey(null), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
