import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortcutFor, isAllowedUrl, desktopBridgeArgs } from '../src/window.js';

test('the game page bridge switch carries only a plain version string', () => {
  assert.deepEqual(desktopBridgeArgs('0.1.0'), ['--hollow-desktop-version=0.1.0']);
  assert.deepEqual(desktopBridgeArgs('1.2.3-beta.1+build5'), ['--hollow-desktop-version=1.2.3-beta.1+build5']);
  for (const bad of [undefined, null, '', 42, '0.1 --inspect', '0.1"', 'x'.repeat(41)]) {
    assert.deepEqual(desktopBridgeArgs(bad), [], String(bad));
  }
});

const key = (k, mods = {}) => ({ type: 'keyDown', key: k, code: mods.code || '', control: false, alt: false, shift: false, meta: false, ...mods });

test('shell shortcuts', () => {
  const dev = { dev: false };
  assert.equal(shortcutFor(key('F11'), dev), 'fullscreen');
  assert.equal(shortcutFor(key('Enter', { alt: true }), dev), 'fullscreen');
  assert.equal(shortcutFor(key(',', { control: true, code: 'Comma' }), dev), 'settings');
  assert.equal(shortcutFor(key('r', { control: true }), dev), 'reload');
  assert.equal(shortcutFor(key('R', { control: true }), dev), 'reload');
  assert.equal(shortcutFor(key('q', { control: true }), dev), 'quit');
});

test('developer tools only in dev; otherwise the key is swallowed', () => {
  assert.equal(shortcutFor(key('I', { control: true, shift: true }), { dev: true }), 'devtools');
  assert.equal(shortcutFor(key('I', { control: true, shift: true }), { dev: false }), 'swallow');
});

test('browser zoom keys are swallowed', () => {
  for (const [k, code] of [['=', 'Equal'], ['+', 'Equal'], ['-', 'Minus'], ['0', 'Digit0'], ['+', 'NumpadAdd'], ['-', 'NumpadSubtract']]) {
    assert.equal(shortcutFor(key(k, { control: true, code }), { dev: false }), 'swallow', `${k} ${code}`);
  }
});

test("the game's keys are never taken", () => {
  for (const input of [
    key(' '),
    key('Enter'),
    key('Control', { control: true }),
    key('a'),
    key('A', { shift: true }),
    key('l'),
    key('Tab'),
    key('Escape'),
    key('Enter', { control: true }),
    key('0'),
    key('r'),
    key('q'),
    key(','),
    key('F11', { type: 'keyUp' }),
  ]) {
    assert.equal(shortcutFor(input, { dev: true }), null, JSON.stringify(input));
  }
});

test('only the shell origins are allowed', () => {
  assert.equal(isAllowedUrl('hollow://game/'), true);
  assert.equal(isAllowedUrl('hollow://game/#abc'), true);
  assert.equal(isAllowedUrl('hollow://shell/settings.html'), true);
  assert.equal(isAllowedUrl('http://127.0.0.1:5180/'), false);
  assert.equal(isAllowedUrl('https://example.com/'), false);
  assert.equal(isAllowedUrl('file:///C:/x.html'), false);
  assert.equal(isAllowedUrl('hollow://gamex/'), false);
  assert.equal(isAllowedUrl(undefined), false);
});
