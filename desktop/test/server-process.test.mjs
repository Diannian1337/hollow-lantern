// server-process.js with a fake child process and a fake fetch (the real server runs in the contract test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createServerProcess } from '../src/server-process.js';
import { createRestartPolicy } from '../src/restart-policy.js';

const quiet = { info() {}, warn() {}, error() {} };

/** A fake game server world: ports that are "taken", processes that serve, crash or hang. */
function world({ taken = [], ignoreTerm = false } = {}) {
  const live = new Map(); // port -> child
  const children = [];
  let nextPort = 4000;
  const fork = (entry, { env }) => {
    const port = Number(env.GAME_UI_PORT);
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const cbs = [];
    let exited = false;
    const child = {
      pid: 1000 + children.length,
      stdout,
      stderr,
      env,
      get exited() {
        return exited;
      },
      onExit: (cb) => (exited ? queueMicrotask(() => cb(0)) : cbs.push(cb)),
      kill: (force) => {
        if (ignoreTerm && !force) return;
        child.exit(force ? -1 : 0);
      },
      exit(code) {
        if (exited) return;
        exited = true;
        live.delete(port);
        stdout.end();
        stderr.end();
        for (const cb of cbs.splice(0)) cb(code);
      },
    };
    children.push(child);
    setTimeout(() => {
      if (taken.includes(port)) {
        stderr.write('Error: listen EADDRINUSE: address already in use 127.0.0.1\n');
        child.exit(1);
      } else {
        stdout.write(`listening ${port}\n`);
        live.set(port, child);
      }
    }, 5);
    return child;
  };
  const fetch = async (url) => {
    const port = Number(new URL(url).port);
    if (!live.has(port)) throw new Error('ECONNREFUSED');
    return { ok: true, status: 200, json: async () => ({ model: 'claude-haiku-5-5', hasKey: false }) };
  };
  const findFreePort = async () => nextPort++;
  return { fork, fetch, findFreePort, children, live };
}

const make = (w, extra = {}) =>
  createServerProcess({
    paths: { serverEntry: '/g/server.js', gameUiDir: '/g' },
    getEnv: (port) => ({ GAME_UI_PORT: String(port), ENGINE_DIR: '/lab' }),
    logger: quiet,
    fork: w.fork,
    fetch: w.fetch,
    findFreePort: w.findFreePort,
    readyTimeoutMs: 500,
    ...extra,
  });

test('start: becomes ready and reports the port and status', async () => {
  const w = world();
  const sp = make(w);
  const ready = new Promise((r) => sp.on('ready', r));
  const status = await sp.start();
  assert.equal(status.hasKey, false);
  assert.equal(sp.state, 'ready');
  assert.equal(sp.port, 4000);
  assert.equal((await ready).restarted, false);
  await sp.stop();
  assert.equal(sp.state, 'stopped');
  assert.equal(w.live.size, 0);
});

test('EADDRINUSE: retries on a new port, up to 3 tries', async () => {
  const w = world({ taken: [4000, 4001] });
  const sp = make(w);
  await sp.start();
  assert.equal(sp.port, 4002);
  assert.equal(w.children.length, 3);
  await sp.stop();
});

test('EADDRINUSE three times: fails with code "port"', async () => {
  const w = world({ taken: [4000, 4001, 4002] });
  const sp = make(w);
  const failed = new Promise((r) => sp.on('failed', r));
  await assert.rejects(sp.start(), (e) => e.code === 'port');
  assert.equal((await failed).code, 'port');
  assert.equal(sp.state, 'failed');
  assert.equal(w.children.length, 3);
});

test('a server that never answers: fails with code "start" and is killed', async () => {
  const w = world();
  const sp = make(w, { fetch: async () => { throw new Error('ECONNREFUSED'); }, readyTimeoutMs: 60 });
  await assert.rejects(sp.start(), (e) => e.code === 'start' && /did not answer/.test(e.message));
  assert.ok(w.children[0].exited);
});

test('unexpected exit: restarts once; a second exit within 60 s fails with code "crash"', async () => {
  const w = world();
  let t = 0;
  const sp = make(w, { restartPolicy: createRestartPolicy({ now: () => t }) });
  await sp.start();
  const firstPid = sp.pid;

  const restarted = new Promise((r) => sp.on('ready', (e) => e.restarted && r(e)));
  t = 1000;
  w.children[0].exit(3);
  const ev = await restarted;
  assert.equal(ev.restarted, true);
  assert.equal(sp.state, 'ready');
  assert.notEqual(sp.pid, firstPid);

  const failed = new Promise((r) => sp.on('failed', r));
  t = 30_000;
  w.children[1].exit(3);
  assert.equal((await failed).code, 'crash');
  assert.equal(sp.state, 'failed');
  assert.equal(w.children.length, 2);
});

test('restart() forgets the crash history and starts a fresh process', async () => {
  const w = world();
  let t = 0;
  const sp = make(w, { restartPolicy: createRestartPolicy({ now: () => t }) });
  await sp.start();
  const re = new Promise((r) => sp.on('ready', (e) => e.restarted && r()));
  w.children[0].exit(1);
  await re;
  await sp.restart();
  assert.equal(sp.state, 'ready');
  const again = new Promise((r) => sp.on('ready', (e) => e.restarted && r()));
  t = 10; // within 60 s of the automatic restart, but restart() reset it
  w.children.at(-1).exit(1);
  await again;
  assert.equal(sp.state, 'ready');
  await sp.stop();
});

test('stop(): an exit it caused is not "unexpected"', async () => {
  const w = world();
  const sp = make(w);
  await sp.start();
  let exits = 0;
  sp.on('exit', () => exits++);
  await sp.stop();
  assert.equal(exits, 0);
  assert.equal(w.children.length, 1);
});

test('stop(): a child that ignores the graceful kill is force-killed after 3 s', async () => {
  const w = world({ ignoreTerm: true });
  const sp = make(w);
  await sp.start();
  const t0 = Date.now();
  await sp.stop();
  const took = Date.now() - t0;
  assert.ok(took >= 2900 && took < 4500, `took ${took} ms`);
  assert.ok(w.children[0].exited);
});
