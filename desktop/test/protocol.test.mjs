// The hollow:// handler with fakes (no Electron). The real proxy is exercised in the running app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHollowHandler, SHELL_CSP } from '../src/protocol.js';
import { STRINGS } from '../src/shell/strings.js';

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-proto-'));
  const shellDir = path.join(root, 'desktop', 'src', 'shell');
  const gameUiDir = path.join(root, 'game-ui');
  fs.mkdirSync(shellDir, { recursive: true });
  fs.mkdirSync(path.join(gameUiDir, 'public', 'assets', 'fonts'), { recursive: true });
  fs.mkdirSync(path.join(gameUiDir, 'public', 'css'), { recursive: true });
  fs.writeFileSync(path.join(shellDir, 'settings.html'), '<!doctype html><title>s</title>');
  fs.writeFileSync(path.join(root, 'desktop', 'src', 'main.js'), 'secret main');
  fs.writeFileSync(path.join(gameUiDir, 'public', 'assets', 'fonts', 'Cinzel.woff2'), 'font');
  fs.writeFileSync(path.join(gameUiDir, 'public', 'css', 'fonts-zh.css'), '@font-face{}');
  fs.writeFileSync(path.join(gameUiDir, 'public', 'css', 'game.css'), 'body{}');
  return { root, shellDir, gameUiDir };
}

test('shell files, fonts and 404s', async () => {
  const t = tree();
  const h = createHollowHandler({ getPort: () => null, paths: t });
  const page = await h(new Request('hollow://shell/settings.html'));
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal(page.headers.get('content-security-policy'), SHELL_CSP);
  assert.match(await page.text(), /<title>s<\/title>/);

  const font = await h(new Request('hollow://shell/game-fonts/assets/fonts/Cinzel.woff2'));
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  const css = await h(new Request('hollow://shell/game-fonts/css/fonts-zh.css'));
  assert.equal(css.status, 200);

  for (const url of [
    'hollow://shell/missing.html',
    'hollow://shell/../main.js',
    'hollow://shell/%2e%2e/main.js',
    'hollow://shell/game-fonts/css/game.css',
    'hollow://other/x',
  ]) {
    const r = await h(new Request(url));
    assert.equal(r.status, 404, url);
  }
  const post = await h(new Request('hollow://shell/settings.html', { method: 'POST', body: 'x' }));
  assert.equal(post.status, 404);
  fs.rmSync(t.root, { recursive: true, force: true });
});

test('game requests are proxied with method, query, headers and body; hop-by-hop headers are dropped', async () => {
  let seen;
  const srv = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen = { method: req.method, url: req.url, headers: req.headers, body };
    res.writeHead(201, { 'content-type': 'application/json', 'x-extra': 'yes' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const t = tree();
  const h = createHollowHandler({ getPort: () => port, paths: t });
  const r = await h(new Request('hollow://game/api/games/g1/player?x=1', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-custom': 'c' },
    body: JSON.stringify({ text: 'hello' }),
  }));
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('x-extra'), 'yes');
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal(seen.method, 'POST');
  assert.equal(seen.url, '/api/games/g1/player?x=1');
  assert.equal(seen.headers['x-custom'], 'c');
  assert.equal(seen.headers.host, `127.0.0.1:${port}`, 'host is the real server, not "game"');
  assert.equal(seen.body, JSON.stringify({ text: 'hello' }));
  srv.close();
  fs.rmSync(t.root, { recursive: true, force: true });
});

test('a slow long-poll is not cut off by the proxy', async () => {
  const srv = http.createServer((req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"late":true}');
    }, 1500);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const t = tree();
  const h = createHollowHandler({ getPort: () => srv.address().port, paths: t });
  const r = await h(new Request('hollow://game/api/games/g/advance', { method: 'POST' }));
  assert.deepEqual(await r.json(), { late: true });
  srv.close();
  fs.rmSync(t.root, { recursive: true, force: true });
});

test('server unreachable or not running: 502 with a localized error, and the shell is told', async () => {
  const t = tree();
  let told = 0;
  const h = createHollowHandler({
    getPort: () => 1, // nothing listens on port 1
    paths: t,
    getLang: () => 'zh',
    onUnreachable: () => told++,
  });
  const r = await h(new Request('hollow://game/api/status'));
  assert.equal(r.status, 502);
  assert.deepEqual(await r.json(), { error: STRINGS.zh['proxy.restarting'] });
  assert.equal(told, 1);

  const h2 = createHollowHandler({ getPort: () => null, paths: t });
  const r2 = await h2(new Request('hollow://game/'));
  assert.equal(r2.status, 502);
  assert.deepEqual(await r2.json(), { error: STRINGS.en['proxy.restarting'] });
  fs.rmSync(t.root, { recursive: true, force: true });
});

test('every game request is reported to onGameRequest (url, method), shell requests are not; a throwing callback is harmless', async () => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const t = tree();
  const seen = [];
  const h = createHollowHandler({ getPort: () => srv.address().port, paths: t, onGameRequest: (url, method) => seen.push([url, method]) });
  await (await h(new Request('hollow://game/api/games/g1?final=1'))).arrayBuffer();
  await (await h(new Request('hollow://shell/settings.html'))).arrayBuffer();
  assert.deepEqual(seen, [['hollow://game/api/games/g1?final=1', 'GET']]);
  const boom = createHollowHandler({ getPort: () => srv.address().port, paths: t, onGameRequest: () => { throw new Error('x'); } });
  const r = await boom(new Request('hollow://game/api/status'));
  assert.equal(r.status, 200);
  await r.arrayBuffer();
  srv.close();
  fs.rmSync(t.root, { recursive: true, force: true });
});
