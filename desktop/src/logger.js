// desktop.log: the shell's own log plus the game server's stdout/stderr ("[server] ..." lines).
// At most 2 files of maxBytes (desktop.log, desktop.1.log); every line goes through redact.js.
// No electron import: main.js passes app.getPath('logs'). Writes are synchronous, so the last lines before a crash
// are on disk; the volume is small (a few lines per game step).
import fs from 'node:fs';
import path from 'node:path';
import { redact } from './redact.js';

const LEVEL = { info: 'INFO ', warn: 'WARN ', error: 'ERROR' };

const text = (m) => (m instanceof Error ? m.stack || m.message : typeof m === 'string' ? m : String(m));

/**
 * @param {{ dir: string, maxBytes?: number, now?: () => Date, echo?: boolean, console?: Pick<Console,'log'|'warn'|'error'> }} o
 *   echo: also print to the console (source mode, so `npm start` shows the log).
 */
export function createLogger({ dir, maxBytes = 1024 * 1024, now = () => new Date(), echo = false, console: sink = globalThis.console }) {
  const file = path.join(dir, 'desktop.log');
  const old = path.join(dir, 'desktop.1.log');
  let size = 0;
  let ok = true;
  let secrets = []; // the exact key values in use (setSecrets), removed besides the patterns
  const clean = (s) => redact(s, secrets);
  try {
    fs.mkdirSync(dir, { recursive: true });
    size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  } catch {
    ok = false;
  }

  const rotate = () => {
    try {
      fs.rmSync(old, { force: true });
      fs.renameSync(file, old);
    } catch {
      /* keep appending to the current file */
    }
    size = 0;
  };

  function write(level, msg) {
    const body = clean(text(msg));
    const out = body
      .split(/\r?\n/)
      .map((l) => `${now().toISOString()} ${LEVEL[level]} ${l}`)
      .join('\n') + '\n';
    if (echo) {
      try {
        sink[level === 'info' ? 'log' : level](body);
      } catch {
        /* a closed console must not break the app */
      }
    }
    if (!ok) return;
    const bytes = Buffer.byteLength(out);
    if (size > 0 && size + bytes > maxBytes) rotate();
    try {
      fs.appendFileSync(file, out);
      size += bytes;
    } catch {
      /* a full or locked disk must not break the app */
    }
  }

  return {
    file,
    dir,
    info: (m) => write('info', m),
    warn: (m) => write('warn', m),
    error: (m) => write('error', m),
    /** @param {Array<string|null|undefined>} list  the plain keys in use (main process only; never logged) */
    setSecrets(list) {
      secrets = (list || []).filter((v) => typeof v === 'string' && v.length >= 8);
    },
    /** redact.js with the current secrets (error page reasons, IPC messages) */
    redact: (s) => clean(s),
  };
}
