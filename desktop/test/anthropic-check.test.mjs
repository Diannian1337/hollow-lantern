// anthropic-check.js with a fake fetch: no network, no real key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testKey, MODELS_URL } from '../src/anthropic-check.js';

const FAKE_KEY = 'sk-ant-api03-FAKE' + 'z'.repeat(40);

const reply = (status, body = {}) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('calls GET /v1/models with x-api-key and anthropic-version (no tokens spent)', async () => {
  let seen;
  const fetch = async (url, init) => {
    seen = { url, init };
    return new Response('{"data":[]}', { status: 200 });
  };
  const r = await testKey(` ${FAKE_KEY} `, { fetch });
  assert.equal(seen.url, MODELS_URL);
  assert.equal(MODELS_URL, 'https://api.anthropic.com/v1/models');
  assert.equal(seen.init.method, 'GET');
  assert.equal(seen.init.headers['x-api-key'], FAKE_KEY);
  assert.equal(seen.init.headers['anthropic-version'], '2023-06-01');
  assert.deepEqual({ ok: r.ok, status: r.status, kind: r.kind }, { ok: true, status: 200, kind: 'valid' });
});

test('401 and 403 are "rejected", with Anthropic\'s reason', async () => {
  for (const status of [401, 403]) {
    const r = await testKey(FAKE_KEY, { fetch: reply(status, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'rejected');
    assert.equal(r.status, status);
    assert.match(r.message, /invalid x-api-key/);
  }
});

test('a network error is "unreachable" with the reason', async () => {
  const fetch = async () => {
    const e = new TypeError('fetch failed');
    e.cause = { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND api.anthropic.com' };
    throw e;
  };
  const r = await testKey(FAKE_KEY, { fetch });
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'unreachable');
  assert.equal(r.status, 0);
  assert.match(r.message, /ENOTFOUND/);
});

test('a timeout is "unreachable"', async () => {
  const fetch = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const r = await testKey(FAKE_KEY, { fetch, timeoutMs: 30 });
  assert.equal(r.kind, 'unreachable');
  assert.match(r.message, /time/i);
});

test('other HTTP errors (500, 529) are "unreachable" with the status', async () => {
  const r = await testKey(FAKE_KEY, { fetch: reply(529, { error: { message: 'Overloaded' } }) });
  assert.equal(r.kind, 'unreachable');
  assert.equal(r.status, 529);
  assert.match(r.message, /529/);
  assert.match(r.message, /Overloaded/);
});

test('an empty key or one with characters a header cannot carry is rejected without a request', async () => {
  let called = 0;
  const fetch = async () => {
    called++;
    return new Response('{}', { status: 200 });
  };
  for (const k of ['', '   ', null, undefined, 'sk-ant-abc\ndef', 'sk-ant-ключ']) {
    const r = await testKey(k, { fetch });
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'rejected');
  }
  assert.equal(called, 0);
});

test('the result never contains the key', async () => {
  const echo = async () => new Response(JSON.stringify({ error: { message: `bad key ${FAKE_KEY}` } }), { status: 401 });
  const r = await testKey(FAKE_KEY, { fetch: echo });
  assert.ok(!JSON.stringify(r).includes(FAKE_KEY));
});
