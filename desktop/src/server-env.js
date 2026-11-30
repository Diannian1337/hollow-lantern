// The environment of the game server process (design.md "Environment passed to the game server"). Pure.
import { PROVIDERS } from './settings-model.js';

/**
 * @param {{ baseEnv: Record<string, string|undefined>, port: number, engineDir: string,
 *   mode: 'source'|'packaged', apiKeys?: Record<string, string|null|undefined>, runAsNode?: boolean }} o
 *   apiKeys: the keys saved in Settings per provider (decrypted in the main process).
 *   Any other field (an older caller's `settings`) is ignored.
 * @returns {Record<string, string>} Never log this object: it may hold keys. Log names only.
 */
export function buildServerEnv({ baseEnv, port, engineDir, mode, apiKeys = {}, runAsNode = false }) {
  const env = {};
  for (const [k, v] of Object.entries(baseEnv || {})) if (typeof v === 'string') env[k] = v;
  // Only the child_process fallback runs Electron as Node; never pass an inherited flag on by accident.
  delete env.ELECTRON_RUN_AS_NODE;
  // One fixed model per AI (requirement 10): the engine's defaults always apply, so no model variable is passed
  // and an inherited one is removed.
  for (const p of PROVIDERS) delete env[p.modelEnv];

  env.GAME_UI_PORT = String(port);
  env.ENGINE_DIR = engineDir;
  // Game logs: on from source, off in the package (no Settings choice).
  env.GAME_UI_LOGS = mode === 'source' ? '1' : '0';

  // A saved key wins. With none, leave the inherited value alone and never set an empty one: lab/src/env.js fills
  // missing or empty values from lab/.env, which is what source mode wants.
  for (const p of PROVIDERS) {
    const k = apiKeys?.[p.id];
    if (typeof k === 'string' && k.trim()) env[p.keyEnv] = k.trim();
  }

  if (runAsNode) env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}
