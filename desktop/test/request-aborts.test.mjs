import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createAbortRegistry, attachWebRequest, anySignal, REQUEST_ID_HEADER, GAME_FILTER } from '../src/request-aborts.js';
import { createHollowHandler } from '../src/protocol.js';
import { loopbackFetch } from '../src/loopback-fetch.js';

test('registry: open gives a live signal; abort fires it and forgets the id; close forgets without firing', () => {
  const r = createAbortRegistry();
  assert.equal(r.signalFor(7), null);
  assert.equal(r.signalFor(null), null);
  r.open(7);
  r.open('8');
  const s7 = r.signalFor('7');
  const s8 = r.signalFor(8);
  assert.equal(s7.aborted, false);
  r.abort(7);
  assert.equal(s7.aborted, true);
  assert.equal(r.signalFor(7), null);
  r.close(8);
  assert.equal(s8.aborted, false);
  assert.equal(r.size(), 0);
  r.abort(99); // unknown ids are harmless
  r.close(99);
  assert.equal(r.size(), 0);
});

test('attachWebRequest: only hollow://game, tags the request id as a header, abort on error, forget on completion', () => {
  const on = {};
  const wr = {
    onBeforeSendHeaders: (filter, fn) => (on.before = { filter, fn }),
    onErrorOccurred: (filter, fn) => (on.error = { filter, fn }),
    onCompleted: (filter, fn) => (on.done = { filter, fn }),
  };
  const r = createAbortRegistry();
  attachWebRequest(wr, r);
  for (const k of ['before', 'error', 'done']) assert.deepEqual(on[k].filter, GAME_FILTER);
  assert.deepEqual(GAME_FILTER.urls, ['hollow://game/*']);
  let out;
  on.before.fn({ id: 41, requestHeaders: { Accept: '*/*' } }, (x) => (out = x));
  assert.deepEqual(out, { requestHeaders: { Accept: '*/*', [REQUEST_ID_HEADER]: '41' } });
  const s = r.signalFor('41');
  on.error.fn({ id: 41, error: 'net::ERR_ABORTED' });
  assert.equal(s.aborted, true);
  on.before.fn({ id: 42, requestHeaders: {} }, () => {});
  const s2 = r.signalFor('42');
  on.done.fn({ id: 42 });
  assert.equal(s2.aborted, false);
  assert.equal(r.size(), 0);
});

test('anySignal: none, one, or the first of several to abort', () => {
  assert.equal(anySignal([null, undefined]), undefined);
  const a = new AbortController();
  assert.equal(anySignal([null, a.signal]), a.signal);
  const b = new AbortController();
  const both = anySignal([a.signal, b.signal]);
  assert.equal(both.aborted, false);
  b.abort();
  assert.equal(both.aborted, true);
});

test('proxy: the tag header never reaches the server, and a dropped request closes the server connection', async () => {
  const seen = [];
  let closed;
  const closedP = new Promise((r) => (closed = r));
  const srv = http.createServer(async (req, res) => {
    for await (const _ of req); // read the body
    seen.push(req.headers);
    if (req.url === '/api/voice') {
      res.on('close', () => closed(res.writableEnded)); // never answered: only the client can end it
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-abort-'));
  const reg = createAbortRegistry();
  const unreachable = [];
  const h = createHollowHandler({
    getPort: () => srv.address().port,
    paths: { shellDir: root, gameUiDir: root },
    fetch: loopbackFetch,
    requestSignal: (id) => reg.signalFor(id),
    onUnreachable: (e) => unreachable.push(e),
  });

  reg.open('5');
  const ok = await h(new Request('hollow://game/api/status', { headers: { [REQUEST_ID_HEADER]: '5' } }));
  assert.equal(await ok.text(), 'ok');
  assert.equal(seen[0][REQUEST_ID_HEADER], undefined);
  reg.close('5');

  reg.open('6');
  const pending = h(new Request('hollow://game/api/voice', {
    method: 'POST', headers: { 'content-type': 'application/json', [REQUEST_ID_HEADER]: '6' }, body: '{"who":"vesper","text":"Hi."}',
  }));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(seen[1][REQUEST_ID_HEADER], undefined);
  const t = Date.now();
  reg.abort('6'); // what onErrorOccurred does when the page drops the request
  // The page is gone, so the answer is never read: an empty 204, not a 502, and nothing reported as unreachable
  assert.equal((await pending).status, 204);
  assert.deepEqual(unreachable, []);
  assert.equal(await closedP, false, 'the server saw the connection close before it answered');
  assert.ok(Date.now() - t < 1000);

  // A handler whose requestSignal throws still proxies
  const h2 = createHollowHandler({ getPort: () => srv.address().port, paths: { shellDir: root, gameUiDir: root }, fetch: loopbackFetch,
    requestSignal: () => { throw new Error('boom'); } });
  assert.equal(await (await h2(new Request('hollow://game/api/status'))).text(), 'ok');
  srv.close();
  fs.rmSync(root, { recursive: true, force: true });
});
