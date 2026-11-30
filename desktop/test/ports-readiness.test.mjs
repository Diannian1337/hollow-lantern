import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { findFreePort } from '../src/ports.js';
import { waitForServer } from '../src/readiness.js';

test('findFreePort returns a port that can be bound on 127.0.0.1', async () => {
  const port = await findFreePort();
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
  const srv = net.createServer();
  await new Promise((resolve, reject) => srv.once('error', reject).listen(port, '127.0.0.1', resolve));
  await new Promise((resolve) => srv.close(resolve));
});

test('findFreePort gives different ports while the first is held', async () => {
  const a = await findFreePort();
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(a, '127.0.0.1', resolve));
  const b = await findFreePort();
  assert.notEqual(a, b);
  await new Promise((resolve) => srv.close(resolve));
});

const okResponse = (body) => ({ ok: true, status: 200, json: async () => body });

test('waitForServer resolves with the status JSON once the server answers', async () => {
  let calls = 0;
  const fetch = async (url) => {
    calls++;
    assert.equal(url, 'http://127.0.0.1:1234/api/status');
    if (calls < 3) throw new Error('ECONNREFUSED');
    return okResponse({ model: 'm', hasKey: false });
  };
  const status = await waitForServer('http://127.0.0.1:1234/api/status', { fetch, intervalMs: 1, timeoutMs: 1000 });
  assert.deepEqual(status, { model: 'm', hasKey: false });
  assert.equal(calls, 3);
});

test('waitForServer keeps polling on non-2xx answers', async () => {
  let calls = 0;
  const fetch = async () => (++calls < 2 ? { ok: false, status: 500, json: async () => ({}) } : okResponse({ hasKey: true }));
  const status = await waitForServer('http://x/api/status', { fetch, intervalMs: 1, timeoutMs: 1000 });
  assert.equal(status.hasKey, true);
});

test('waitForServer rejects with a reason after the timeout', async () => {
  const fetch = async () => {
    throw new Error('ECONNREFUSED');
  };
  await assert.rejects(
    waitForServer('http://x/api/status', { fetch, intervalMs: 5, timeoutMs: 40 }),
    (err) => /did not answer/i.test(err.message) && /ECONNREFUSED/.test(err.message) && err.code === 'TIMEOUT',
  );
});

test('waitForServer stops early when aborted (the process exited)', async () => {
  const ac = new AbortController();
  const fetch = async () => {
    throw new Error('ECONNREFUSED');
  };
  setTimeout(() => ac.abort(new Error('server exited with code 1')), 20);
  const t0 = Date.now();
  await assert.rejects(
    waitForServer('http://x/api/status', { fetch, intervalMs: 5, timeoutMs: 5000, signal: ac.signal }),
    (err) => /exited/.test(err.message) && err.code === 'ABORTED',
  );
  assert.ok(Date.now() - t0 < 2000);
});
