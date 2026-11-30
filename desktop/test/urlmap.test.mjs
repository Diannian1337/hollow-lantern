import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { toServerUrl, shellFilePath, fontFilePath, stripHopByHop } from '../src/urlmap.js';

const shellDir = path.resolve('/app/src/shell');
const gameUiDir = path.resolve('/work/game-ui');

test('toServerUrl maps hollow://game paths and queries to the local server', () => {
  assert.equal(toServerUrl('hollow://game/', 5180), 'http://127.0.0.1:5180/');
  assert.equal(toServerUrl('hollow://game/index.html', 5180), 'http://127.0.0.1:5180/index.html');
  assert.equal(
    toServerUrl('hollow://game/api/games/abc/advance?have=3&shown=2', 4000),
    'http://127.0.0.1:4000/api/games/abc/advance?have=3&shown=2',
  );
  assert.equal(toServerUrl('hollow://game/css/game.css?v=1#frag', 1), 'http://127.0.0.1:1/css/game.css?v=1');
});

test('toServerUrl refuses other hosts and schemes', () => {
  assert.equal(toServerUrl('hollow://shell/settings.html', 1), null);
  assert.equal(toServerUrl('https://example.com/', 1), null);
  assert.equal(toServerUrl('not a url', 1), null);
});

test('shellFilePath maps files inside the shell folder', () => {
  assert.equal(shellFilePath('hollow://shell/settings.html', shellDir), path.join(shellDir, 'settings.html'));
  assert.equal(shellFilePath('hollow://shell/error.html?code=start', shellDir), path.join(shellDir, 'error.html'));
  assert.equal(shellFilePath('hollow://shell/sub/a.js', shellDir), path.join(shellDir, 'sub', 'a.js'));
});

test('shellFilePath rejects traversal, encoded traversal and backslashes', () => {
  for (const url of [
    'hollow://shell/../main.js',
    'hollow://shell/%2e%2e/main.js',
    'hollow://shell/%2E%2E/main.js',
    'hollow://shell/a/%2e%2e/%2e%2e/main.js',
    'hollow://shell/..%2fmain.js',
    'hollow://shell/..%5cmain.js',
    'hollow://shell/a\\..\\..\\main.js',
    'hollow://shell/%5c..%5cmain.js',
    'hollow://shell/x%00.html',
    'hollow://shell/',
    'hollow://shell',
    'hollow://game/settings.html',
    'hollow://shell/game-fonts/assets/fonts/Cinzel.woff2',
  ]) {
    assert.equal(shellFilePath(url, shellDir), null, url);
  }
});

test('fontFilePath serves only the game fonts and fonts-zh.css', () => {
  assert.equal(
    fontFilePath('hollow://shell/game-fonts/assets/fonts/Cinzel.woff2', gameUiDir),
    path.join(gameUiDir, 'public', 'assets', 'fonts', 'Cinzel.woff2'),
  );
  assert.equal(
    fontFilePath('hollow://shell/game-fonts/css/fonts-zh.css', gameUiDir),
    path.join(gameUiDir, 'public', 'css', 'fonts-zh.css'),
  );
  for (const url of [
    'hollow://shell/game-fonts/css/game.css',
    'hollow://shell/game-fonts/assets/fonts/../../js/main.js',
    'hollow://shell/game-fonts/assets/fonts/%2e%2e/%2e%2e/js/main.js',
    'hollow://shell/game-fonts/assets/fonts/sub/x.woff2',
    'hollow://shell/game-fonts/assets/fonts/..%5c..%5cserver.js',
    'hollow://shell/settings.html',
    'hollow://game/game-fonts/assets/fonts/Cinzel.woff2',
  ]) {
    assert.equal(fontFilePath(url, gameUiDir), null, url);
  }
});

test('stripHopByHop drops hop-by-hop headers from objects and Headers', () => {
  const input = {
    Host: 'game',
    Connection: 'keep-alive',
    'Content-Length': '12',
    'Keep-Alive': 'timeout=5',
    'Transfer-Encoding': 'chunked',
    'Content-Type': 'application/json',
    Accept: '*/*',
  };
  assert.deepEqual(stripHopByHop(input), { 'content-type': 'application/json', accept: '*/*' });
  const h = new Headers(input);
  assert.deepEqual(stripHopByHop(h), { 'content-type': 'application/json', accept: '*/*' });
});
