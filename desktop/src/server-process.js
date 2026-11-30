// Starts, watches, restarts and stops the game server (game-ui/server.js) in its own process.
// No electron import: the forker comes from forkers.js, so the contract test drives this with plain Node.
import { EventEmitter } from 'node:events';
import { findFreePort as defaultFindFreePort } from './ports.js';
import { waitForServer } from './readiness.js';
import { createRestartPolicy } from './restart-policy.js';

const MAX_PORT_TRIES = 3;
const STOP_GRACE_MS = 3000;
const TAIL_LINES = 40;

/** "Anthropic claude-haiku-5-5, DeepSeek deepseek-flash" or "none (Mock only)", from /api/status. Names only, no keys. */
function withKey(st) {
  const list = st?.providers && typeof st.providers === 'object'
    ? Object.values(st.providers).filter((p) => p?.hasKey).map((p) => `${p.name} ${p.model}`)
    : st?.hasKey ? [`Anthropic ${st.model}`] : [];
  return list.join(', ') || 'none (Mock only)';
}

/**
 * @param {{
 *   paths: { serverEntry: string, gameUiDir: string },
 *   getEnv: (port: number) => Record<string,string> | Promise<Record<string,string>>,
 *   logger?: { info: Function, warn: Function, error: Function },
 *   fork: (entry: string, o: { cwd: string, env: object }) => any,
 *   findFreePort?: () => Promise<number>,
 *   readyTimeoutMs?: number,
 *   restartPolicy?: ReturnType<typeof createRestartPolicy>,
 *   fetch?: typeof fetch,
 * }} o
 *
 * Events: 'ready' { port, status, restarted }, 'exit' { code, unexpected, decision, tail },
 *         'failed' { code: 'start'|'port'|'crash', reason, tail }.
 */
export function createServerProcess({
  paths,
  getEnv,
  logger = console,
  fork,
  findFreePort = defaultFindFreePort,
  readyTimeoutMs = 20000,
  restartPolicy = createRestartPolicy(),
  fetch = globalThis.fetch,
}) {
  const events = new EventEmitter();
  let child = null;
  let port = null;
  let state = 'stopped'; // stopped | starting | ready | stopping | failed
  let status = null;
  let starting = null;
  let tail = [];
  let lastFailure = null;

  const pushTail = (line) => {
    tail.push(line);
    if (tail.length > TAIL_LINES) tail.shift();
  };

  function pipe(stream, level) {
    if (!stream) return;
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        pushTail(line);
        logger[level](`[server] ${line}`);
      }
    });
    stream.on('end', () => {
      if (buf.trim()) {
        pushTail(buf);
        logger[level](`[server] ${buf}`);
      }
      buf = '';
    });
  }

  async function spawnOnce() {
    tail = [];
    const p = await findFreePort();
    const env = await getEnv(p);
    logger.info(`starting game server on 127.0.0.1:${p} (env: ${Object.keys(env).filter((k) => /^(GAME_UI_|ENGINE_DIR$|(ANTHROPIC|DEEPSEEK|OPENAI)_(MODEL|API_KEY)$|ELECTRON_RUN_AS_NODE$)/.test(k)).join(', ')})`);
    const c = fork(paths.serverEntry, { cwd: paths.gameUiDir, env });
    const ac = new AbortController();
    let exited = false;
    let exitCode = null;
    c.onExit((code) => {
      exited = true;
      exitCode = code;
      ac.abort(new Error(`the server process exited with code ${code}`));
    });
    pipe(c.stdout, 'info');
    pipe(c.stderr, 'warn');
    try {
      const st = await waitForServer(`http://127.0.0.1:${p}/api/status`, { timeoutMs: readyTimeoutMs, signal: ac.signal, fetch });
      return { child: c, port: p, status: st };
    } catch (err) {
      if (!exited) {
        await killAndWait(c);
      } else {
        await new Promise((r) => setTimeout(r, 50)); // let the last stderr lines arrive
      }
      const portTaken = tail.some((l) => l.includes('EADDRINUSE'));
      const e = new Error(err.message);
      e.portTaken = portTaken;
      e.exitCode = exitCode;
      throw e;
    }
  }

  function killAndWait(c) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve();
        }
      };
      c.onExit(finish);
      const timer = setTimeout(() => {
        logger.warn('game server did not exit in 3 s; killing it');
        c.kill(true);
        setTimeout(finish, 500);
      }, STOP_GRACE_MS);
      c.kill(false);
    });
  }

  function watch(c) {
    c.onExit((code) => {
      if (child !== c) return; // a stop() or a replaced child
      child = null;
      port = null;
      status = null;
      if (state === 'stopping') return;
      const decision = restartPolicy.onUnexpectedExit();
      logger.error(`game server exited unexpectedly (code ${code}); ${decision === 'restart' ? 'restarting it once' : 'giving up'}`);
      state = 'stopped';
      events.emit('exit', { code, unexpected: true, decision, tail: [...tail] });
      if (decision === 'restart') {
        start({ restarted: true }).catch(() => {});
      } else {
        state = 'failed';
        lastFailure = { code: 'crash', reason: `exit code ${code}`, tail: [...tail] };
        events.emit('failed', lastFailure);
      }
    });
  }

  async function doStart({ restarted = false } = {}) {
    state = 'starting';
    lastFailure = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= MAX_PORT_TRIES; attempt++) {
      try {
        const r = await spawnOnce();
        if (state !== 'starting') {
          // stop() was called while starting
          await killAndWait(r.child);
          return null;
        }
        child = r.child;
        port = r.port;
        status = r.status;
        state = 'ready';
        watch(child);
        logger.info(`game server ready on 127.0.0.1:${port}, pid ${child.pid ?? '?'} (AI with a key: ${withKey(status)})`);
        events.emit('ready', { port, status, restarted });
        return status;
      } catch (err) {
        lastErr = err;
        if (state !== 'starting') return null;
        if (err.portTaken && attempt < MAX_PORT_TRIES) {
          logger.warn(`port taken; trying another (attempt ${attempt + 1} of ${MAX_PORT_TRIES})`);
          continue;
        }
        break;
      }
    }
    state = 'failed';
    lastFailure = { code: lastErr?.portTaken ? 'port' : 'start', reason: lastErr?.message || 'unknown', tail: [...tail] };
    logger.error(`game server failed to start: ${lastFailure.reason}`);
    events.emit('failed', lastFailure);
    const e = new Error(lastFailure.reason);
    e.code = lastFailure.code;
    throw e;
  }

  function start(opts) {
    if (state === 'ready') return Promise.resolve(status);
    if (!starting) starting = doStart(opts).finally(() => { starting = null; });
    return starting;
  }

  async function stop() {
    if (starting) {
      state = 'stopping';
      await starting.catch(() => {});
    }
    const c = child;
    state = 'stopping';
    if (c) {
      logger.info('stopping game server');
      await killAndWait(c);
    }
    child = null;
    port = null;
    status = null;
    state = 'stopped';
  }

  /** A restart the user asked for (Settings saved, menu, Try again): forgets the crash history. */
  async function restart() {
    restartPolicy.reset();
    await stop();
    return start();
  }

  return {
    start,
    stop,
    restart,
    get port() {
      return port;
    },
    get state() {
      return state;
    },
    get status() {
      return status;
    },
    get pid() {
      return child?.pid ?? null;
    },
    get lastFailure() {
      return lastFailure;
    },
    on: (ev, fn) => events.on(ev, fn),
    off: (ev, fn) => events.off(ev, fn),
  };
}
