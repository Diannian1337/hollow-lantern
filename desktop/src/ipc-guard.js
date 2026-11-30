// Checks for the shell's IPC (design.md "Settings window"). Pure.
import { PROVIDER_IDS } from './settings-model.js';

/** True only when the call comes from a shell page (hollow://shell/...), never from the game page or elsewhere. */
export function isShellSender(event) {
  const url = event?.senderFrame?.url;
  return typeof url === 'string' && url.startsWith('hollow://shell/');
}

/**
 * True only for the game page's bridge call (window.hollowDesktop.openSettings): the sender must be the main
 * window's own webContents, and the calling frame its top frame on hollow://game/ (no iframe, no other page).
 * @param {any} event  an ipcMain event
 * @param {any} mainWebContents  the main window's webContents (null when there is no main window)
 */
export function isGameSender(event, mainWebContents) {
  const frame = event?.senderFrame;
  const url = frame?.url;
  return (
    !!mainWebContents &&
    event?.sender === mainWebContents &&
    !!frame &&
    !frame.parent &&
    typeof url === 'string' &&
    url.startsWith('hollow://game/')
  );
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Validates a Save request from the Settings page (design.md "Three AI providers"). Keys are the only setting;
 * anything else (an older page's model or logs fields included) is dropped.
 * keys.<provider>: omitted or blank = keep the saved key, null = clear it, string = a new key.
 * @returns {{ ok: true, value: { keys?: Record<string, string|null> } }
 *   | { ok: false, error: 'badKey'|'badRequest', provider?: string }}
 */
export function parseSaveRequest(p) {
  if (!isObj(p)) return { ok: false, error: 'badRequest' };
  const value = {};
  if ('keys' in p && p.keys !== undefined) {
    if (!isObj(p.keys)) return { ok: false, error: 'badRequest' };
    const keys = {};
    for (const [id, k] of Object.entries(p.keys)) {
      if (!PROVIDER_IDS.includes(id)) return { ok: false, error: 'badRequest' };
      if (k === undefined) continue;
      if (k === null) {
        keys[id] = null;
        continue;
      }
      if (typeof k !== 'string') return { ok: false, error: 'badKey', provider: id };
      const v = k.trim();
      if (!v) continue;
      if (v.length > 500 || !/^[\x21-\x7e]+$/.test(v)) return { ok: false, error: 'badKey', provider: id };
      keys[id] = v;
    }
    if (Object.keys(keys).length) value.keys = keys;
  }
  return { ok: true, value };
}
