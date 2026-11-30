import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialContentSize, restoreBounds, MIN_CONTENT } from '../src/bounds.js';

const is169 = ({ width, height }) => Math.abs(width / height - 16 / 9) < 0.005;

test('1366x768 laptop (taskbar 40 px): fits in 85% and stays 16:9', () => {
  const s = initialContentSize({ x: 0, y: 0, width: 1366, height: 728 });
  assert.ok(is169(s));
  assert.ok(s.width <= 1366 * 0.85 && s.height <= 728 * 0.85);
  assert.ok(s.width >= 960);
});

test('1920x1080 at 150% scaling (1280x680 DIP work area): 1024x576', () => {
  const s = initialContentSize({ x: 0, y: 0, width: 1280, height: 680 });
  assert.deepEqual(s, { width: 1024, height: 576 });
});

test('1366x768 at 125% (1093x574 DIP work area) is held at the 960x540 minimum', () => {
  assert.deepEqual(initialContentSize({ x: 0, y: 0, width: 1093, height: 574 }), { width: 960, height: 540 });
});

test('2560x1440 and 4K are capped at 1600x900', () => {
  assert.deepEqual(initialContentSize({ x: 0, y: 0, width: 2560, height: 1400 }), { width: 1600, height: 900 });
  assert.deepEqual(initialContentSize({ x: 0, y: 0, width: 3840, height: 2120 }), { width: 1600, height: 900 });
});

test('1920x1080 at 100%: largest 16:9 within 85%', () => {
  const s = initialContentSize({ x: 0, y: 0, width: 1920, height: 1040 });
  assert.ok(is169(s));
  assert.ok(s.height <= 1040 * 0.85);
  assert.ok(s.width > 1500 && s.width <= 1600);
});

test('a tiny screen never goes below the minimum content size', () => {
  assert.deepEqual(initialContentSize({ x: 0, y: 0, width: 800, height: 560 }), MIN_CONTENT);
});

const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const second = { workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };

test('restoreBounds keeps fully visible saved bounds and flags', () => {
  const saved = { bounds: { x: 100, y: 80, width: 1280, height: 720 }, maximized: true, fullscreen: false };
  assert.deepEqual(restoreBounds(saved, [primary], primary), saved);
});

test('restoreBounds keeps partly visible bounds when the title bar can be reached', () => {
  const saved = { bounds: { x: 1500, y: 300, width: 1280, height: 720 }, maximized: false, fullscreen: false };
  assert.deepEqual(restoreBounds(saved, [primary], primary).bounds, saved.bounds);
});

test('restoreBounds keeps bounds on a second monitor while it is connected', () => {
  const saved = { bounds: { x: 2200, y: 100, width: 1600, height: 900 }, maximized: false, fullscreen: true };
  const r = restoreBounds(saved, [primary, second], primary);
  assert.deepEqual(r, saved);
});

test('restoreBounds falls back to the centered default when the monitor was unplugged', () => {
  const saved = { bounds: { x: 2200, y: 100, width: 1600, height: 900 }, maximized: false, fullscreen: true };
  const r = restoreBounds(saved, [primary], primary);
  const size = initialContentSize(primary.workArea);
  assert.equal(r.bounds.width, size.width);
  assert.equal(r.bounds.height, size.height);
  assert.equal(r.bounds.x, Math.round((1920 - size.width) / 2));
  assert.equal(r.bounds.y, Math.round((1040 - size.height) / 2));
  assert.equal(r.fullscreen, true, 'the fullscreen flag still applies');
});

test('restoreBounds falls back when off-screen or the title bar is above the screen', () => {
  for (const b of [
    { x: -5000, y: -5000, width: 1280, height: 720 },
    { x: 100, y: -700, width: 1280, height: 720 },
    { x: 1900, y: 1030, width: 1280, height: 720 },
  ]) {
    const r = restoreBounds({ bounds: b, maximized: false, fullscreen: false }, [primary], primary);
    assert.notDeepEqual(r.bounds, b, JSON.stringify(b));
  }
});

test('restoreBounds falls back on missing or junk input', () => {
  for (const saved of [null, undefined, {}, { bounds: { x: 'a', y: 0, width: 10, height: 10 } }, { bounds: { x: 0, y: 0, width: 100, height: 50 } }]) {
    const r = restoreBounds(saved, [primary], primary);
    assert.ok(is169(r.bounds));
    assert.equal(r.maximized, false);
    assert.equal(r.fullscreen, false);
  }
});

test('restoreBounds centers the default on a primary display that is not at 0,0', () => {
  const p = { workArea: { x: -1920, y: 0, width: 1920, height: 1040 } };
  const r = restoreBounds(null, [p], p);
  assert.ok(r.bounds.x < 0 && r.bounds.x > -1920);
});
