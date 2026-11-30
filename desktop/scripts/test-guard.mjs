// Node side of scripts/test-guard.ps1, for automated launches (e2e, release test): starts the guard beside the
// app's process tree (mutes its audio sessions in the Volume Mixer, records any window of it that comes to the
// front or is shown un-minimized) and returns its summary when stopped. Windows only; elsewhere a no-op.
// Call release() before the app quits: Windows remembers a mute per program path, so the guard undoes its mutes while
// the sessions still exist (see test-guard.ps1).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'test-guard.ps1');

/** The environment every automated launch of the app gets (on top of the caller's). */
export const TEST_ENV = Object.freeze({ HL_TEST_WINDOW: 'minimized' });

/**
 * @param {{ rootPid?: number, processName?: string[] }} o  the app's main or launcher process, or names
 * @returns {Promise<{ release: () => Promise<void>, stop: () => Promise<object|null> }>}  resolves once watching
 */
export async function startGuard({ rootPid, processName } = {}) {
  if (process.platform !== 'win32') return { release: async () => {}, stop: async () => null };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-guard-'));
  const stopFile = path.join(dir, 'stop');
  const outFile = path.join(dir, 'summary.json');
  const readyFile = path.join(dir, 'ready');
  const releaseFile = path.join(dir, 'release');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-StopFile', stopFile, '-OutFile', outFile, '-ReadyFile', readyFile, '-ReleaseFile', releaseFile];
  if (rootPid) args.push('-RootPid', String(rootPid));
  if (processName?.length) args.push('-ProcessName', processName.join(','));
  const child = spawn('powershell.exe', args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise((r) => child.once('exit', r));
  // Wait until it is watching (Add-Type takes a second or two)
  for (let i = 0; i < 300 && !fs.existsSync(readyFile) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
  return {
    /** Unmutes what the guard muted and mutes no more (the app's own mute stays on). */
    async release() {
      if (child.exitCode !== null) return;
      fs.writeFileSync(releaseFile, '');
      for (let i = 0; i < 100 && !fs.existsSync(`${releaseFile}.done`) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    },
    async stop() {
      fs.writeFileSync(stopFile, '');
      const timer = setTimeout(() => child.kill(), 20_000);
      await exited;
      clearTimeout(timer);
      let summary = null;
      try {
        summary = JSON.parse(fs.readFileSync(outFile, 'utf8').replace(/^\uFEFF/, ''));
      } catch {
        summary = { error: `no summary (${stderr.trim().slice(0, 500) || 'guard ended early'})` };
      }
      fs.rmSync(dir, { recursive: true, force: true });
      return summary;
    },
  };
}

/** Problems in a guard summary: windows that came to the front or were shown un-minimized. */
export function guardProblems(summary) {
  if (!summary) return [];
  if (summary.error) return [summary.error];
  const list = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  return [
    ...list(summary.foregroundEvents).map((e) => `came to the front at ${e.t} s: ${e.window}`),
    ...list(summary.shownUnminimized).map((e) => `shown un-minimized at ${e.t} s${e.until > e.t ? ` (until ${e.until} s)` : ''}: ${e.window}`),
  ];
}
