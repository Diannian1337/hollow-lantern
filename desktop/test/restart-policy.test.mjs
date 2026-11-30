import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideAfterExit, createRestartPolicy } from '../src/restart-policy.js';

test('decideAfterExit: first exit restarts', () => {
  assert.equal(decideAfterExit({ lastRestartAt: null, now: 1000 }), 'restart');
});

test('decideAfterExit: a second exit within 60 s fails, after 60 s restarts again', () => {
  assert.equal(decideAfterExit({ lastRestartAt: 1000, now: 1000 + 59_999 }), 'fail');
  assert.equal(decideAfterExit({ lastRestartAt: 1000, now: 1000 + 60_001 }), 'restart');
  assert.equal(decideAfterExit({ lastRestartAt: 1000, now: 1000 + 5_000, windowMs: 4_000 }), 'restart');
});

test('createRestartPolicy remembers the last automatic restart', () => {
  let t = 0;
  const p = createRestartPolicy({ now: () => t });
  t = 10_000;
  assert.equal(p.onUnexpectedExit(), 'restart');
  t = 30_000;
  assert.equal(p.onUnexpectedExit(), 'fail');
  p.reset(); // the user pressed Try again or restarted the server by hand
  t = 31_000;
  assert.equal(p.onUnexpectedExit(), 'restart');
  t = 100_000;
  assert.equal(p.onUnexpectedExit(), 'restart');
});
