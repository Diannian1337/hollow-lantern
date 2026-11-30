import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildServerEnv } from '../src/server-env.js';

const base = { PATH: '/bin', HTTPS_PROXY: 'http://proxy:8080' };
const MODEL_ENVS = ['ANTHROPIC_MODEL', 'DEEPSEEK_MODEL', 'OPENAI_MODEL'];

test('inherits the base env and sets port, engine dir and logs flag', () => {
  const env = buildServerEnv({ baseEnv: base, port: 5321, engineDir: '/lab', mode: 'packaged' });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.HTTPS_PROXY, 'http://proxy:8080');
  assert.equal(env.GAME_UI_PORT, '5321');
  assert.equal(env.ENGINE_DIR, '/lab');
  assert.equal(env.GAME_UI_LOGS, '0');
  assert.ok(!('GAME_UI_LOOKAHEAD' in env), 'look-ahead stays at the server default');
});

test('does not mutate the base env', () => {
  const b = { ...base, ANTHROPIC_MODEL: 'claude-opus-5-5' };
  const copy = { ...b };
  buildServerEnv({ baseEnv: b, port: 1, engineDir: '/lab', mode: 'source', apiKeys: { anthropic: 'sk-ant-x' } });
  assert.deepEqual(b, copy);
});

test('game logs follow the mode only: on from source, off in the package (no Settings choice)', () => {
  assert.equal(buildServerEnv({ baseEnv: {}, port: 1, engineDir: '/l', mode: 'source' }).GAME_UI_LOGS, '1');
  assert.equal(buildServerEnv({ baseEnv: {}, port: 1, engineDir: '/l', mode: 'packaged' }).GAME_UI_LOGS, '0');
  // A logs flag saved by an older version is ignored
  const old = buildServerEnv({ baseEnv: {}, port: 1, engineDir: '/l', mode: 'packaged', settings: { saveLogs: true } });
  assert.equal(old.GAME_UI_LOGS, '0');
});

test('ANTHROPIC_API_KEY is set only when a key is saved', () => {
  const withKey = buildServerEnv({ baseEnv: {}, port: 1, engineDir: '/l', mode: 'source', apiKeys: { anthropic: 'sk-ant-abc' } });
  assert.equal(withKey.ANTHROPIC_API_KEY, 'sk-ant-abc');
  const none = buildServerEnv({ baseEnv: {}, port: 1, engineDir: '/l', mode: 'source' });
  assert.ok(!('ANTHROPIC_API_KEY' in none));
});

test('a saved key wins over the inherited one; with no saved key the inherited key passes through', () => {
  const envKey = { ANTHROPIC_API_KEY: 'sk-ant-from-env' };
  const saved = buildServerEnv({ baseEnv: envKey, port: 1, engineDir: '/l', mode: 'source', apiKeys: { anthropic: 'sk-ant-saved' } });
  assert.equal(saved.ANTHROPIC_API_KEY, 'sk-ant-saved');
  const inherited = buildServerEnv({ baseEnv: envKey, port: 1, engineDir: '/l', mode: 'source', apiKeys: { anthropic: null } });
  assert.equal(inherited.ANTHROPIC_API_KEY, 'sk-ant-from-env');
});

test('ANTHROPIC_API_KEY is never set to an empty string by the shell', () => {
  for (const apiKey of ['', '   ', null, undefined]) {
    const env = buildServerEnv({ baseEnv: {}, port: 1, engineDir: '/l', mode: 'source', apiKeys: { anthropic: apiKey, deepseek: apiKey, openai: apiKey } });
    for (const n of ['DEEPSEEK_API_KEY', 'OPENAI_API_KEY']) assert.ok(!(n in env), n);
    assert.ok(!('ANTHROPIC_API_KEY' in env), `apiKey=${JSON.stringify(apiKey)}`);
  }
});

test('no model variable ever reaches the server: inherited ones are removed, saved ones ignored', () => {
  const inherited = { ANTHROPIC_MODEL: 'claude-opus-5-5', DEEPSEEK_MODEL: 'deepseek-pro', OPENAI_MODEL: 'gpt-x', KEEP: 'y' };
  for (const mode of ['source', 'packaged']) {
    const env = buildServerEnv({
      baseEnv: inherited,
      port: 1,
      engineDir: '/l',
      mode,
      // what an older settings.json held; the shell no longer reads it
      settings: { model: 'claude-sonnet-5-5', modelExplicit: true, providerModels: { deepseek: 'deepseek-pro', openai: 'gpt-x' } },
      apiKeys: { anthropic: 'sk-ant-k', deepseek: 'sk-d', openai: 'sk-o' },
    });
    for (const n of MODEL_ENVS) assert.ok(!(n in env), `${mode}: ${n}`);
    assert.equal(env.KEEP, 'y');
  }
});

test('ELECTRON_RUN_AS_NODE only for the child_process fallback', () => {
  const a = buildServerEnv({ baseEnv: { ELECTRON_RUN_AS_NODE: '1' }, port: 1, engineDir: '/l', mode: 'source' });
  assert.ok(!('ELECTRON_RUN_AS_NODE' in a));
  const b = buildServerEnv({ baseEnv: {}, port: 1, engineDir: '/l', mode: 'source', runAsNode: true });
  assert.equal(b.ELECTRON_RUN_AS_NODE, '1');
});

test('DeepSeek and OpenAI keys go out as DEEPSEEK_API_KEY and OPENAI_API_KEY, each only when saved', () => {
  const env = buildServerEnv({
    baseEnv: { OPENAI_API_KEY: 'from-env' },
    port: 1,
    engineDir: '/l',
    mode: 'packaged',
    apiKeys: { deepseek: ' sk-ds-fake ', openai: null },
  });
  assert.equal(env.DEEPSEEK_API_KEY, 'sk-ds-fake');
  assert.equal(env.OPENAI_API_KEY, 'from-env', 'no saved OpenAI key: the inherited one passes through');
  assert.ok(!('ANTHROPIC_API_KEY' in env));
  const both = buildServerEnv({ baseEnv: { OPENAI_API_KEY: 'from-env' }, port: 1, engineDir: '/l', mode: 'packaged', apiKeys: { openai: 'sk-oa-saved' } });
  assert.equal(both.OPENAI_API_KEY, 'sk-oa-saved');
});
