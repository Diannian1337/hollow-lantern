// ipc-guard.js: which IPC senders are allowed, and what a Save request may hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isShellSender, isGameSender, parseSaveRequest } from '../src/ipc-guard.js';

test('the game bridge call is accepted only from the main window\'s top frame on hollow://game/', () => {
  const main = { id: 1 };
  const other = { id: 2 };
  const ev = (url, { sender = main, parent = null } = {}) => ({ sender, senderFrame: url === undefined ? undefined : { url, parent } });
  assert.equal(isGameSender(ev('hollow://game/'), main), true);
  assert.equal(isGameSender(ev('hollow://game/#g123'), main), true);
  for (const bad of ['hollow://shell/settings.html', 'hollow://gamex/', 'https://evil.example/hollow://game/', 'http://127.0.0.1:5180/',
    '', null, undefined]) {
    assert.equal(isGameSender(ev(bad), main), false, String(bad));
  }
  assert.equal(isGameSender(ev('hollow://game/', { sender: other }), main), false, 'another window');
  assert.equal(isGameSender(ev('hollow://game/', { parent: {} }), main), false, 'an iframe');
  assert.equal(isGameSender(ev('hollow://game/'), null), false, 'no main window');
  assert.equal(isGameSender(null, main), false);
  assert.equal(isGameSender({}, main), false);
});

test('only shell pages may call the shell API', () => {
  const ev = (url) => ({ senderFrame: url === undefined ? undefined : { url } });
  assert.equal(isShellSender(ev('hollow://shell/settings.html')), true);
  assert.equal(isShellSender(ev('hollow://shell/error.html?code=start&lang=en')), true);
  for (const bad of ['hollow://game/', 'hollow://game/#abc', 'hollow://shellx/settings.html', 'https://evil.example/hollow://shell/',
    'file:///C:/x.html', 'http://127.0.0.1:5180/', '', null, undefined]) {
    assert.equal(isShellSender(ev(bad)), false, String(bad));
  }
  assert.equal(isShellSender(null), false);
  assert.equal(isShellSender({}), false);
});

test('save: keys per provider: omitted keeps, null clears, a string sets (trimmed), blank keeps', () => {
  assert.deepEqual(parseSaveRequest({}), { ok: true, value: {} });
  assert.deepEqual(parseSaveRequest({ keys: { anthropic: null } }), { ok: true, value: { keys: { anthropic: null } } });
  assert.deepEqual(
    parseSaveRequest({ keys: { anthropic: '  sk-ant-abc123  ', deepseek: 'sk-ds', openai: '   ' } }),
    { ok: true, value: { keys: { anthropic: 'sk-ant-abc123', deepseek: 'sk-ds' } } },
  );
  assert.deepEqual(parseSaveRequest({ keys: { openai: '  ' } }), { ok: true, value: {} }, 'only blank fields: nothing to change');
});

test('save: keys a header cannot carry, or absurdly long, are refused and the provider is named', () => {
  for (const k of ['sk-ant-a b', 'sk-ant-\nabc', 'ключ', 'x'.repeat(600), 42, {}]) {
    const r = parseSaveRequest({ keys: { deepseek: k } });
    assert.equal(r.ok, false, String(k));
    assert.equal(r.error, 'badKey');
    assert.equal(r.provider, 'deepseek');
  }
  assert.equal(parseSaveRequest({ keys: { evil: 'x' } }).error, 'badRequest');
  assert.equal(parseSaveRequest({ keys: 'x' }).error, 'badRequest');
  assert.equal(parseSaveRequest({ keys: [] }).error, 'badRequest');
});

test('save: the old apiKey field is not accepted any more (the page sends keys)', () => {
  assert.deepEqual(parseSaveRequest({ apiKey: 'sk-ant-x' }), { ok: true, value: {} });
});

test('save: a model, provider models or a logs flag are not settings any more and are dropped', () => {
  const r = parseSaveRequest({
    keys: { anthropic: 'sk-ant-x' },
    model: 'claude-opus-5-5',
    providerModels: { deepseek: 'deepseek-pro' },
    saveLogs: true,
  });
  assert.deepEqual(r, { ok: true, value: { keys: { anthropic: 'sk-ant-x' } } });
  assert.deepEqual(parseSaveRequest({ model: 'gpt-x', saveLogs: 'yes', providerModels: 3 }), { ok: true, value: {} });
});

test('save: anything that is not a plain object is refused; unknown fields are dropped', () => {
  for (const p of [null, undefined, 'x', [], 3]) assert.equal(parseSaveRequest(p).error, 'badRequest');
  assert.deepEqual(parseSaveRequest({ evil: 1 }), { ok: true, value: {} });
});