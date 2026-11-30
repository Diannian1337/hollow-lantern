import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGameInProgress, gameIdFromHash, currentGame, createEndingTracker } from '../src/game-state.js';

test('no game', () => {
  assert.equal(isGameInProgress(null), false);
  assert.equal(isGameInProgress(undefined), false);
  assert.equal(isGameInProgress(null, { endingShown: true }), false);
});

test('running game', () => {
  assert.equal(isGameInProgress({ id: 'g', done: false, waiting: null }), true);
  assert.equal(isGameInProgress({ id: 'g', done: false, waiting: { kind: 'speak' } }), true);
});

test('waiting for a rewind choice counts as in progress', () => {
  assert.equal(isGameInProgress({ id: 'g', done: false, waiting: { kind: 'rewind', options: [] } }), true);
  assert.equal(isGameInProgress({ id: 'g', done: true, waiting: { kind: 'rewind' } }), true);
  assert.equal(isGameInProgress({ id: 'g', done: true, waiting: { kind: 'rewind' } }, { endingShown: true }), true);
});

test('done on the server but the page is still showing it (the server runs ahead): in progress', () => {
  assert.equal(isGameInProgress({ id: 'g', done: true, waiting: null }), true);
  assert.equal(isGameInProgress({ id: 'g', done: true }, { endingShown: false }), true);
});

test('finished game whose ending the page has fetched: not in progress', () => {
  assert.equal(isGameInProgress({ id: 'g', done: true, waiting: null }, { endingShown: true }), false);
  assert.equal(isGameInProgress({ id: 'g', done: true }, { endingShown: true }), false);
});

test('the ending tracker notes GET /api/games/<id>?final=1 through the hollow://game proxy only', () => {
  const t = createEndingTracker();
  t.observe('hollow://game/api/games/g1', 'GET');
  t.observe('hollow://game/api/games/g1?reveal=1', 'GET');
  t.observe('hollow://game/api/games/g1/advance?have=3&shown=3&final=1', 'POST');
  t.observe('hollow://shell/api/games/g1?final=1', 'GET');
  t.observe('hollow://game/api/games/g1?final=1', 'POST');
  assert.equal(t.hasEnded('g1'), false);
  t.observe('hollow://game/api/games/g1?reveal=1&final=1', 'GET');
  assert.equal(t.hasEnded('g1'), true);
  t.observe('hollow://game/api/games/g2?final=1');
  assert.equal(t.hasEnded('g2'), true, 'method defaults to GET');
  for (const bad of ['not a url', '', null, undefined, 'hollow://game/api/games/../x?final=1']) t.observe(bad, 'GET');
  assert.equal(t.hasEnded('x'), false);
  assert.equal(t.hasEnded(null), false);
});

test('the ending tracker forgets the oldest ids beyond its limit', () => {
  const t = createEndingTracker({ limit: 3 });
  for (const id of ['a', 'b', 'c', 'd']) t.observe(`hollow://game/api/games/${id}?final=1`, 'GET');
  assert.deepEqual(['a', 'b', 'c', 'd'].map(t.hasEnded), [false, true, true, true]);
});

test('gameIdFromHash', () => {
  assert.equal(gameIdFromHash('#abc123'), 'abc123');
  assert.equal(gameIdFromHash(''), null);
  assert.equal(gameIdFromHash('#'), null);
  assert.equal(gameIdFromHash('#../x'), null);
  assert.equal(gameIdFromHash('#a b'), null);
});

const fakeWin = (hash) => ({
  isDestroyed: () => false,
  webContents: { getURL: () => `hollow://game/${hash}` },
});

test('currentGame asks the server for the game in the URL hash', async () => {
  const fetch = async (url) => {
    assert.equal(url, 'http://127.0.0.1:5000/api/games/g1');
    return { ok: true, json: async () => ({ game: { id: 'g1', done: false } }) };
  };
  const game = await currentGame(fakeWin('#g1'), 5000, { fetch });
  assert.equal(game.id, 'g1');
  assert.equal(isGameInProgress(game), true);
});

test('currentGame returns null with no hash, on 404, or when the server is gone', async () => {
  assert.equal(await currentGame(fakeWin(''), 5000, { fetch: async () => assert.fail('no fetch') }), null);
  assert.equal(await currentGame(fakeWin('#g'), 5000, { fetch: async () => ({ ok: false, status: 404 }) }), null);
  assert.equal(await currentGame(fakeWin('#g'), 5000, { fetch: async () => { throw new Error('ECONNREFUSED'); } }), null);
  assert.equal(await currentGame(fakeWin('#g'), null, { fetch: async () => assert.fail('no fetch') }), null);
  assert.equal(await currentGame(null, 5000), null);
});
