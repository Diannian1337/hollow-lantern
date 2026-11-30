// Two ways to start the game server, behind one small interface. No electron import: utilityProcess is passed in.
//
// A forker is (entry, { cwd, env }) => child, where child is
//   { pid, stdout, stderr, exited, onExit(cb(code)), kill(force: boolean) }
// onExit calls back at once when the child has already exited.
//
// utilityForker is the primary (task 3.1 spike: Electron 45's utility process runs server.js, an ES module with
// top-level await). nodeForker is the child_process fallback, and what the contract test uses with plain Node.
import { fork as cpFork } from 'node:child_process';

function exitTracker(subscribe) {
  let exited = false;
  let code = null;
  const waiting = [];
  subscribe((c) => {
    exited = true;
    code = c;
    for (const cb of waiting.splice(0)) cb(c);
  });
  return {
    get exited() {
      return exited;
    },
    onExit(cb) {
      if (exited) queueMicrotask(() => cb(code));
      else waiting.push(cb);
    },
  };
}

/** @param {import('electron').UtilityProcess} utilityProcess  electron's `utilityProcess` module */
export function utilityForker(utilityProcess) {
  return (entry, { cwd, env }) => {
    const p = utilityProcess.fork(entry, [], { cwd, env, stdio: 'pipe', serviceName: 'Hollow Lantern game server' });
    // p.pid is set only once the process has spawned (and cleared when it exits): read it late, remember it.
    let lastPid;
    const pidNow = () => (lastPid = p.pid ?? lastPid);
    const t = exitTracker((done) => p.once('exit', (code) => done(code)));
    return {
      get pid() {
        return pidNow();
      },
      stdout: p.stdout,
      stderr: p.stderr,
      get exited() {
        return t.exited;
      },
      onExit: t.onExit,
      kill: (force) => {
        if (t.exited) return;
        const pid = pidNow();
        // utilityProcess.kill() terminates the process; force also goes through the OS by pid.
        if (force && pid) {
          try {
            process.kill(pid, 'SIGKILL');
            return;
          } catch {
            /* already gone */
          }
        }
        p.kill();
      },
    };
  };
}

/**
 * @param {{ execPath?: string }} [o]  execPath: the Node binary, or Electron's with ELECTRON_RUN_AS_NODE=1 in the env
 *   (server-env.js `runAsNode`).
 */
export function nodeForker({ execPath = process.execPath } = {}) {
  return (entry, { cwd, env }) => {
    const p = cpFork(entry, [], { cwd, env, execPath, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    const t = exitTracker((done) => p.once('exit', (code, signal) => done(code ?? (signal ? -1 : 0))));
    return {
      pid: p.pid,
      stdout: p.stdout,
      stderr: p.stderr,
      get exited() {
        return t.exited;
      },
      onExit: t.onExit,
      kill: (force) => {
        if (t.exited) return;
        try {
          p.kill(force ? 'SIGKILL' : 'SIGTERM');
        } catch {
          /* already gone */
        }
      },
    };
  };
}
