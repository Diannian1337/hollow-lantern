// Shell settings (userData/settings.json): shape, defaults, parsing, where each key comes from. Pure.

/**
 * The three AIs a player can use, each with one fixed model: the engine's default (lab/src/llm.js DEFAULT_MODEL).
 * There is no model choice. The shell never passes a model variable (modelEnv is listed so server-env.js can remove
 * an inherited one), so the engine's default always applies. modelName is the label shown in Settings.
 */
export const PROVIDERS = Object.freeze([
  Object.freeze({ id: 'anthropic', name: 'Anthropic', keyEnv: 'ANTHROPIC_API_KEY', modelEnv: 'ANTHROPIC_MODEL', model: 'claude-haiku-5-5', modelName: 'Claude Haiku 5.5' }),
  Object.freeze({ id: 'deepseek', name: 'DeepSeek', keyEnv: 'DEEPSEEK_API_KEY', modelEnv: 'DEEPSEEK_MODEL', model: 'deepseek-flash', modelName: 'DeepSeek Flash' }),
  Object.freeze({ id: 'openai', name: 'OpenAI', keyEnv: 'OPENAI_API_KEY', modelEnv: 'OPENAI_MODEL', model: 'gpt-6-luna', modelName: 'GPT-6 Luna' }),
]);
export const PROVIDER_IDS = Object.freeze(PROVIDERS.map((p) => p.id));
export const providerById = (id) => PROVIDERS.find((p) => p.id === id) || null;

const emptyKeys = () => Object.fromEntries(PROVIDER_IDS.map((id) => [id, null]));

/**
 * version 3 (Requirement 10). Older files are migrated by parseSettings: version 1 had one `apiKeyEnc`
 * (Anthropic); versions 1 and 2 also held an Anthropic model choice, DeepSeek/OpenAI models and a game logs flag,
 * which are dropped (the engine defaults and the mode's logs default apply).
 * keysEnc: base64 of safeStorage.encryptString(key) per provider; never a plain key.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  version: 3,
  keysEnc: Object.freeze(emptyKeys()),
  firstRunDone: false,
});

const fresh = () => ({ ...DEFAULT_SETTINGS, keysEnc: emptyKeys() });
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * @param {string|null|undefined} text  the file contents (null/'' = no file)
 * @returns {{ settings: object, corrupt: boolean, migrated: boolean }}
 *   migrated: the file was in an older shape (the store rewrites it once).
 */
export function parseSettings(text) {
  const settings = fresh();
  if (text == null || text === '') return { settings, corrupt: false, migrated: false };
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { settings, corrupt: true, migrated: false };
  }
  if (!isObj(data)) return { settings, corrupt: true, migrated: false };
  const migrated = data.version !== 3;
  if (typeof data.firstRunDone === 'boolean') settings.firstRunDone = data.firstRunDone;
  if (isObj(data.keysEnc)) {
    for (const id of PROVIDER_IDS) if (typeof data.keysEnc[id] === 'string' && data.keysEnc[id]) settings.keysEnc[id] = data.keysEnc[id];
  }
  // version 1: the one key was Anthropic's
  if (migrated && !settings.keysEnc.anthropic && typeof data.apiKeyEnc === 'string' && data.apiKeyEnc) settings.keysEnc.anthropic = data.apiKeyEnc;
  return { settings, corrupt: false, migrated };
}

/**
 * Key precedence (requirement 4.7): saved in Settings, then the environment, then lab/.env (source mode only).
 * @param {{ saved?: boolean, env?: string, dotenvHasKey?: boolean, mode?: 'source'|'packaged' }} o
 * @returns {'saved'|'env'|'dotenv'|'none'}
 */
export function resolveKeySource({ saved, env, dotenvHasKey, mode } = {}) {
  if (saved) return 'saved';
  if (typeof env === 'string' && env.trim()) return 'env';
  if (mode === 'source' && dotenvHasKey) return 'dotenv';
  return 'none';
}

/**
 * resolveKeySource for every provider (requirement 10.4).
 * @param {{ saved?: Record<string, boolean>, env?: Record<string, string|undefined>,
 *   dotenv?: Record<string, boolean>, mode?: 'source'|'packaged' }} o
 *   env: the process environment; dotenv: dotenv-probe.js dotenvKeys() (by variable name).
 * @returns {Record<string, 'saved'|'env'|'dotenv'|'none'>}
 */
export function resolveKeySources({ saved = {}, env = {}, dotenv = {}, mode } = {}) {
  return Object.fromEntries(PROVIDERS.map((p) => [p.id, resolveKeySource({
    saved: !!saved[p.id],
    env: env[p.keyEnv],
    dotenvHasKey: !!dotenv[p.keyEnv],
    mode,
  })]));
}

/** True when at least one provider has a key from some source. */
export const anyKeySource = (sources) => Object.values(sources || {}).some((s) => s !== 'none');
