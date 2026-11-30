// src/loopback-fetch.js against a real local http server (no Electron).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loopbackFetch } from '../src/loopback-fetch.js';

let server;
let base;
let connections = 0;
const seen = [];

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (req.url === '/empty') {
      res.writeHead(204);
      return res.end();
    }
    if (req.url === '/slow') return setTimeout(() => res.end('late'), 2000).unref();
    res.writeHead(201, { 'content-type': 'text/plain', 'x-a': '1', 'set-cookie': ['a=1', 'b=2'] });
    res.end(`echo ${req.method} ${body}`);
  });
  server.on('connection', () => connections++);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((r) => server.close(r)));

test('GET: status, headers (repeated ones kept) and the body as a stream', async () => {
  const res = await loopbackFetch(`${base}/x?y=1`, { headers: { accept: 'text/plain', host: 'game' } });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('x-a'), '1');
  assert.deepEqual(res.headers.getSetCookie(), ['a=1', 'b=2']);
  assert.equal(await res.text(), 'echo GET ');
  const last = seen.at(-1);
  assert.equal(last.url, '/x?y=1');
  assert.equal(last.headers.accept, 'text/plain');
  assert.match(last.headers.host, /^127\.0\.0\.1:\d+$/, 'the hollow:// host is not passed on');
});

test('POST with an ArrayBuffer body arrives whole, with its length', async () => {
  const body = new TextEncoder().encode('{"who":"vesper","text":"héllo"}').buffer;
  const res = await loopbackFetch(`${base}/api/voice`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal(await res.text(), 'echo POST {"who":"vesper","text":"héllo"}');
  assert.equal(seen.at(-1).headers['content-length'], String(body.byteLength));
});

test('every request opens its own connection (no keep-alive reuse)', async () => {
  const before = connections;
  for (let i = 0; i < 3; i++) await (await loopbackFetch(`${base}/n${i}`)).text();
  assert.equal(connections - before, 3);
});

test('204 and HEAD give a null body', async () => {
  const r1 = await loopbackFetch(`${base}/empty`);
  assert.equal(r1.status, 204);
  assert.equal(r1.body, null);
  const r2 = await loopbackFetch(`${base}/x`, { method: 'HEAD' });
  assert.equal(r2.body, null);
});

test('an abort before the answer rejects with AbortError', async () => {
  const ctrl = new AbortController();
  const p = loopbackFetch(`${base}/slow`, { signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 50);
  await assert.rejects(p, (e) => e.name === 'AbortError');
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(loopbackFetch(`${base}/x`, { signal: pre.signal }), (e) => e.name === 'AbortError');
});

test('no server: rejects with a TypeError "fetch failed" (the proxy then answers 502)', async () => {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  await assert.rejects(loopbackFetch(`http://127.0.0.1:${port}/`), (e) => e instanceof TypeError && e.message === 'fetch failed' && !!e.cause);
});
