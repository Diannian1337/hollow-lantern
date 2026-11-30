import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../src/redact.js';

// Built at run time so this file never holds anything shaped like a real key.
const fakeKey = ['sk', 'ant', 'api03', 'A'.repeat(20) + '_b-C' + '9'.repeat(30)].join('-');

test('redacts a key in plain text', () => {
  const out = redact(`using key ${fakeKey} now`);
  assert.equal(out, 'using key [redacted] now');
});

test('redacts a key inside JSON', () => {
  const out = redact(JSON.stringify({ apiKey: fakeKey, other: 'x' }));
  assert.ok(!out.includes(fakeKey));
  assert.ok(!out.includes('sk-ant-api03'));
  assert.ok(out.includes('"other":"x"'));
});

test('redacts x-api-key header values, whatever the key looks like', () => {
  assert.equal(redact('x-api-key: abc123secret'), 'x-api-key: [redacted]');
  assert.equal(redact('{"x-api-key":"abc123secret","a":1}'), '{"x-api-key":"[redacted]","a":1}');
  assert.equal(redact('X-Api-Key=foo'), 'X-Api-Key=[redacted]');
});

test('redacts ANTHROPIC_API_KEY assignments', () => {
  assert.equal(redact('ANTHROPIC_API_KEY=whatever'), 'ANTHROPIC_API_KEY=[redacted]');
});

test('leaves ordinary text alone', () => {
  const s = 'server listening on 127.0.0.1:5180, sk-ant is mentioned, model claude-haiku-5-5';
  assert.equal(redact(s), s);
  assert.equal(redact(''), '');
  assert.equal(redact(undefined), '');
});

// DeepSeek keys are "sk-" + 32 hex characters; OpenAI keys "sk-proj-..." (or older "sk-" + 48). Built at run time.
const fakeDeepseek = ['sk', 'a1b2c3d4'.repeat(4)].join('-');
const fakeOpenai = ['sk', 'proj', 'Q'.repeat(30) + '_x-Y' + '7'.repeat(30)].join('-');

test('redacts DeepSeek and OpenAI shaped keys', () => {
  assert.equal(redact(`ds ${fakeDeepseek} oa ${fakeOpenai}.`), 'ds [redacted] oa [redacted].');
  assert.ok(!redact(JSON.stringify({ k: fakeOpenai })).includes('QQQQ'));
});

test('redacts the three key variable names, whatever the value looks like', () => {
  for (const n of ['ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY']) {
    assert.equal(redact(`${n}=whatever1`), `${n}=[redacted]`);
    assert.equal(redact(`{"${n}":"abcdefgh12"}`), `{"${n}":"[redacted]"}`);
  }
  // The game server's start-up lines name the variables with short words: those stay readable
  assert.equal(redact('DEEPSEEK_API_KEY: loaded'), 'DEEPSEEK_API_KEY: loaded');
  assert.equal(redact('OPENAI_API_KEY: not set'), 'OPENAI_API_KEY: not set');
  assert.equal(redact('OPENAI_API_KEY is not set in lab/.env'), 'OPENAI_API_KEY is not set in lab/.env');
});

test('redacts Bearer tokens (the DeepSeek and OpenAI authorization header)', () => {
  assert.equal(redact('authorization: Bearer abc.def-123_XYZ'), 'authorization: Bearer [redacted]');
  assert.equal(redact('{"Authorization":"Bearer tok3nvalue"}'), '{"Authorization":"Bearer [redacted]"}');
});

test('redacts exact secret values passed in, even when they match no pattern', () => {
  const odd = 'plainSecretValue123';
  assert.equal(redact(`proxy key ${odd} used`, [odd]), 'proxy key [redacted] used');
  assert.equal(redact('short abc', ['abc']), 'short abc', 'values under 8 characters are ignored (they would hit ordinary words)');
  assert.equal(redact('x', [null, undefined, '']), 'x');
});
