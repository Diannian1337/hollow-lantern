// settings-store.js with a fake safeStorage, in a temp folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSettingsStore } from '../src/settings-store.js';

// Every temp folder a test makes is removed when the file's tests end.
const made = [];
const mkTemp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(d);
  return d;
};
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});


const FAKE_KEY = 'sk-ant-api03-FAKE' + 'k'.repeat(40) + 'WXYZ';
const tmpFile = () => path.join(mkTemp('hl-set-'), 'settings.json');

/** Reversible "encryption" that never leaves the plain text in the output. */
function fakeSafeStorage({ available = true } = {}) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from('ENC:' + Buffer.from(s, 'utf8').reverse().toString('hex'), 'utf8'),
    decryptString: (b) => {
      const t = b.toString('utf8');
      if (!t.startsWith('ENC:')) throw new Error('cannot decrypt');
      return Buffer.from(t.slice(4), 'hex').reverse().toString('utf8');
    },
  };
}
const quiet = { info() {}, warn() {}, error() {} };

test('no file: defaults, no key', () => {
  const s = createSettingsStore({ file: tmpFile(), safeStorage: fakeSafeStorage(), logger: quiet });
  assert.deepEqual(s.get(), { version: 3, keysEnc: { anthropic: null, deepseek: null, openai: null }, firstRunDone: false });
  assert.equal(s.hasKey(), false);
  assert.equal(s.getKey(), null);
  assert.equal(s.keyLast4(), null);
  assert.equal(s.encryptionAvailable, true);
});

test('setKey: encrypted on disk, survives a reload, no plain text anywhere in the file', () => {
  const file = tmpFile();
  const a = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  a.setKey(`  ${FAKE_KEY}  `);
  assert.equal(a.getKey(), FAKE_KEY);
  assert.equal(a.keyLast4(), 'WXYZ');
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes(FAKE_KEY));
  assert.ok(!raw.includes('sk-ant-'));
  assert.equal(typeof JSON.parse(raw).keysEnc.anthropic, 'string');

  const b = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  assert.equal(b.getKey(), FAKE_KEY);
  assert.equal(b.get().keysEnc.anthropic, JSON.parse(raw).keysEnc.anthropic);
});

test('get() never exposes the plain key', () => {
  const s = createSettingsStore({ file: tmpFile(), safeStorage: fakeSafeStorage(), logger: quiet });
  s.setKey(FAKE_KEY);
  assert.ok(!JSON.stringify(s.get()).includes(FAKE_KEY));
});

test('setKey(null) clears the key', () => {
  const file = tmpFile();
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  s.setKey(FAKE_KEY);
  s.setKey(null);
  assert.equal(s.hasKey(), false);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).keysEnc.anthropic, null);
  assert.equal(createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet }).hasKey(), false);
});

test('an empty or blank key counts as clearing it', () => {
  const s = createSettingsStore({ file: tmpFile(), safeStorage: fakeSafeStorage(), logger: quiet });
  s.setKey(FAKE_KEY);
  s.setKey('   ');
  assert.equal(s.hasKey(), false);
});

test('no encryption: the key lives in memory for this session only', () => {
  const file = tmpFile();
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage({ available: false }), logger: quiet });
  assert.equal(s.encryptionAvailable, false);
  s.setKey(FAKE_KEY);
  assert.equal(s.getKey(), FAKE_KEY);
  assert.equal(s.hasKey(), true);
  assert.equal(s.keySessionOnly(), true);
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  assert.ok(!raw.includes(FAKE_KEY));
  assert.equal(createSettingsStore({ file, safeStorage: fakeSafeStorage({ available: false }), logger: quiet }).hasKey(), false);
});

test('a key that cannot be decrypted (another PC or user) counts as no key', () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ version: 1, apiKeyEnc: Buffer.from('garbage').toString('base64') }));
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  assert.equal(s.getKey(), null);
  assert.equal(s.hasKey(), false);
});

test('a corrupt file is renamed settings.bad.json and defaults apply', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{ not json');
  const warnings = [];
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: { ...quiet, warn: (m) => warnings.push(m) } });
  assert.equal(s.get().firstRunDone, false);
  assert.ok(fs.existsSync(path.join(path.dirname(file), 'settings.bad.json')));
  assert.equal(fs.readFileSync(path.join(path.dirname(file), 'settings.bad.json'), 'utf8'), '{ not json');
  assert.ok(warnings.length > 0);
});

test('update() writes known fields only and keeps the rest', () => {
  const file = tmpFile();
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  s.setKey(FAKE_KEY);
  s.update({ model: 'claude-opus-5-5', modelExplicit: true, providerModels: { deepseek: 'x' }, saveLogs: true, firstRunDone: true, evil: 1, apiKeyEnc: 'x' });
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(disk.firstRunDone, true);
  for (const k of ['model', 'modelExplicit', 'providerModels', 'saveLogs', 'evil', 'apiKeyEnc']) assert.ok(!(k in disk), k);
  assert.equal(s.getKey(), FAKE_KEY);
});

test('a version 2 settings.json with an old Sonnet or Opus choice: keys kept, the model and logs flag dropped', () => {
  for (const model of ['claude-sonnet-5-5', 'claude-opus-5-5']) {
    const file = tmpFile();
    const enc = fakeSafeStorage().encryptString(FAKE_KEY).toString('base64');
    fs.writeFileSync(file, JSON.stringify({
      version: 2, model, modelExplicit: true, providerModels: { deepseek: 'deepseek-pro', openai: '' }, saveLogs: true,
      keysEnc: { anthropic: enc, deepseek: null, openai: null }, firstRunDone: true,
    }));
    const s = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
    assert.equal(s.getKey('anthropic'), FAKE_KEY);
    assert.deepEqual(s.get(), { version: 3, keysEnc: { anthropic: enc, deepseek: null, openai: null }, firstRunDone: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), s.get(), 'rewritten in the new shape');
  }
});

// ── three providers (Requirement 10) ──
const FAKE_DS = 'sk-' + 'd'.repeat(28) + 'DS42';
const FAKE_OA = 'sk-proj-' + 'o'.repeat(40) + 'OA99';

test('each provider has its own encrypted key; get() and the file hold none of them in plain text', () => {
  const file = tmpFile();
  const a = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  a.setKey(FAKE_KEY, 'anthropic');
  a.setKey(FAKE_DS, 'deepseek');
  a.setKey(FAKE_OA, 'openai');
  assert.equal(a.getKey('deepseek'), FAKE_DS);
  assert.equal(a.keyLast4('openai'), 'OA99');
  assert.deepEqual(a.getKeys(), { anthropic: FAKE_KEY, deepseek: FAKE_DS, openai: FAKE_OA });
  const raw = fs.readFileSync(file, 'utf8');
  for (const k of [FAKE_KEY, FAKE_DS, FAKE_OA]) {
    assert.ok(!raw.includes(k));
    assert.ok(!JSON.stringify(a.get()).includes(k));
  }
  const b = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  assert.deepEqual(b.getKeys(), { anthropic: FAKE_KEY, deepseek: FAKE_DS, openai: FAKE_OA });
  b.setKey(null, 'deepseek');
  assert.equal(b.hasKey('deepseek'), false);
  assert.equal(b.hasKey('anthropic'), true);
  assert.equal(b.hasAnyKey(), true);
  assert.deepEqual(b.secretValues().sort(), [FAKE_KEY, FAKE_OA].sort());
});

test('setKeys writes several keys at once; an unknown provider is refused', () => {
  const file = tmpFile();
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  s.setKeys({ deepseek: FAKE_DS, openai: FAKE_OA });
  assert.equal(s.hasKey('anthropic'), false);
  assert.equal(s.getKey('openai'), FAKE_OA);
  s.setKeys({ openai: null });
  assert.equal(s.hasKey('openai'), false);
  assert.equal(s.getKey('deepseek'), FAKE_DS);
  assert.throws(() => s.setKey('x', 'evil'), /provider/);
  assert.equal(createSettingsStore({ file: tmpFile(), safeStorage: fakeSafeStorage(), logger: quiet }).hasAnyKey(), false);
});

test('a version 1 settings.json is migrated: the Anthropic key is kept, the file is rewritten', () => {
  const file = tmpFile();
  const enc = fakeSafeStorage().encryptString(FAKE_KEY).toString('base64');
  fs.writeFileSync(file, JSON.stringify({ version: 1, model: 'claude-sonnet-5-5', modelExplicit: true, saveLogs: true, apiKeyEnc: enc, firstRunDone: true }));
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet });
  assert.equal(s.getKey('anthropic'), FAKE_KEY);
  assert.equal(s.getKey(), FAKE_KEY);
  assert.ok(!('model' in s.get()));
  assert.equal(s.get().firstRunDone, true);
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(disk.version, 3);
  assert.equal(disk.keysEnc.anthropic, enc);
  assert.ok(!('apiKeyEnc' in disk));
  assert.equal(createSettingsStore({ file, safeStorage: fakeSafeStorage(), logger: quiet }).getKey('anthropic'), FAKE_KEY);
});

test('no encryption: each provider key lives in memory only', () => {
  const file = tmpFile();
  const s = createSettingsStore({ file, safeStorage: fakeSafeStorage({ available: false }), logger: quiet });
  s.setKey(FAKE_DS, 'deepseek');
  assert.equal(s.getKey('deepseek'), FAKE_DS);
  assert.equal(s.keySessionOnly('deepseek'), true);
  assert.equal(s.keySessionOnly('openai'), false);
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  assert.ok(!raw.includes(FAKE_DS));
});

