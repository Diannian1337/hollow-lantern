// userData/settings.json with the API keys encrypted by the OS (Electron's safeStorage, passed in).
// No electron import, so it is unit-tested with a fake safeStorage.
// The plain keys exist only in this module's memory and in the game server's environment.
import fs from 'node:fs';
import path from 'node:path';
import { parseSettings, PROVIDER_IDS } from './settings-model.js';

// The keys have their own setters; firstRunDone is the only other setting (no model or logs choice any more).
const PATCHABLE = ['firstRunDone'];

const checkId = (id) => {
  if (!PROVIDER_IDS.includes(id)) throw new Error(`unknown provider: ${id}`);
  return id;
};

/**
 * @param {{ file: string, safeStorage: { isEncryptionAvailable(): boolean, encryptString(s: string): Buffer,
 *   decryptString(b: Buffer): string }, logger?: { info: Function, warn: Function, error: Function } }} o
 */
export function createSettingsStore({ file, safeStorage, logger = console }) {
  let encryptionAvailable = false;
  try {
    encryptionAvailable = !!safeStorage.isEncryptionAvailable();
  } catch {
    encryptionAvailable = false;
  }

  let text = null;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    text = null; // no file yet
  }
  const parsed = parseSettings(text);
  let settings = parsed.settings;
  if (parsed.corrupt) {
    const bad = path.join(path.dirname(file), 'settings.bad.json');
    try {
      fs.rmSync(bad, { force: true });
      fs.renameSync(file, bad);
    } catch {
      /* defaults apply anyway */
    }
    logger.warn(`settings.json could not be read; moved to settings.bad.json and using defaults`);
  }

  // Per provider: the decrypted key, or a session-only key when the OS cannot encrypt
  const keys = Object.fromEntries(PROVIDER_IDS.map((id) => [id, decrypt(id, settings.keysEnc[id])]));
  const sessionKeys = Object.fromEntries(PROVIDER_IDS.map((id) => [id, null]));

  function decrypt(id, enc) {
    if (!enc) return null;
    if (!encryptionAvailable) {
      logger.warn(`a saved ${id} API key exists, but the OS cannot decrypt it now; playing without it`);
      return null;
    }
    try {
      const k = safeStorage.decryptString(Buffer.from(enc, 'base64'));
      return k && k.trim() ? k.trim() : null;
    } catch {
      logger.warn(`the saved ${id} API key could not be decrypted (another user or PC?); ignoring it`);
      return null;
    }
  }

  function write() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
      fs.renameSync(tmp, file);
    } catch (err) {
      logger.error(`could not write settings.json: ${err?.message || err}`);
      throw err;
    }
  }

  if (parsed.migrated) {
    try {
      write();
      logger.info('settings.json moved to version 3 (one key per AI provider; old model and logs choices dropped)');
    } catch {
      /* the old file still reads the same next time */
    }
  }

  /** Sets one key in memory and in `settings` (no write). */
  function put(id, k) {
    const v = typeof k === 'string' ? k.trim() : '';
    const enc = { ...settings.keysEnc };
    if (!v) {
      keys[id] = null;
      sessionKeys[id] = null;
      enc[id] = null;
    } else if (encryptionAvailable) {
      enc[id] = safeStorage.encryptString(v).toString('base64');
      keys[id] = v;
      sessionKeys[id] = null;
    } else {
      sessionKeys[id] = v;
      keys[id] = null;
      enc[id] = null;
    }
    settings = { ...settings, keysEnc: enc };
  }

  const keyOf = (id) => keys[checkId(id)] || sessionKeys[id] || null;
  const copy = () => ({ ...settings, keysEnc: { ...settings.keysEnc } });

  return {
    get encryptionAvailable() {
      return encryptionAvailable;
    },
    /** A copy of the settings. Holds encrypted keys at most, never a plain one. */
    get: copy,
    /** The plain key of one provider, for the game server's environment and the key test. Main process only. */
    getKey: (id = 'anthropic') => keyOf(id),
    /** { anthropic, deepseek, openai }: plain keys or null. Main process only. */
    getKeys: () => Object.fromEntries(PROVIDER_IDS.map((id) => [id, keyOf(id)])),
    hasKey: (id = 'anthropic') => !!keyOf(id),
    hasAnyKey: () => PROVIDER_IDS.some((id) => !!keyOf(id)),
    keyLast4: (id = 'anthropic') => {
      const k = keyOf(id);
      return k ? k.slice(-4) : null;
    },
    keySessionOnly: (id = 'anthropic') => !keys[checkId(id)] && !!sessionKeys[id],
    /** Every plain key in use, for the logger's exact-value redaction. */
    secretValues: () => PROVIDER_IDS.map(keyOf).filter(Boolean),
    /** @param {string|null} k  a new key, or null/blank to clear it @param {string} [id] */
    setKey(k, id = 'anthropic') {
      put(checkId(id), k);
      write();
    },
    /** @param {Record<string, string|null>} map  several keys, one write */
    setKeys(map = {}) {
      for (const id of Object.keys(map)) checkId(id);
      for (const [id, k] of Object.entries(map)) put(id, k);
      write();
    },
    update(patch = {}) {
      const next = copy();
      for (const k of PATCHABLE) if (k in patch && typeof patch[k] === 'boolean') next[k] = patch[k];
      settings = next;
      write();
    },
  };
}
