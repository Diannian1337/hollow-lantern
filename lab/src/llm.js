// LLM layer: Anthropic (Claude Haiku 5.5), DeepSeek (deepseek-flash), OpenAI (gpt-6-luna) + Mock.
// Every provider returns the same shape (see callModel), with the usage in Anthropic's field names.
import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';

// The providers a game can use besides 'mock' (user, 2026-11-27: DeepSeek flash and GPT Luna,
// both at their lowest reasoning effort, with prompt caching on).
export const PROVIDERS = ['anthropic', 'deepseek', 'openai'];
const PROVIDER_NAME = { anthropic: 'Anthropic', deepseek: 'DeepSeek', openai: 'OpenAI' };
const KEY_ENV = { anthropic: 'ANTHROPIC_API_KEY', deepseek: 'DEEPSEEK_API_KEY', openai: 'OPENAI_API_KEY' };
const MODEL_ENV = { anthropic: 'ANTHROPIC_MODEL', deepseek: 'DEEPSEEK_MODEL', openai: 'OPENAI_MODEL' };
const DEFAULT_MODEL = { anthropic: 'claude-haiku-5-5', deepseek: 'deepseek-flash', openai: 'gpt-6-luna' };
const known = (provider) => (PROVIDERS.includes(provider) ? provider : 'anthropic');

export const getModel = (provider = 'anthropic') => process.env[MODEL_ENV[known(provider)]] || DEFAULT_MODEL[known(provider)];
export const hasKey = (provider = 'anthropic') => Boolean(process.env[KEY_ENV[known(provider)]]);
export const keyEnvName = (provider = 'anthropic') => KEY_ENV[known(provider)];
// For a status page: { anthropic: { name, model, hasKey, keyEnv }, deepseek: {...}, openai: {...} }
export function providerStatus() {
  return Object.fromEntries(PROVIDERS.map((p) => [p, { name: PROVIDER_NAME[p], model: getModel(p), hasKey: hasKey(p), keyEnv: KEY_ENV[p] }]));
}

// One JSON Schema for every structured-output call.
// The schema is part of the cached request prefix (it is rendered before the system prompt), so a
// different schema per task would throw away the whole cache each time the task kind changes.
// Every call therefore uses this same superset; each task prompt says which fields to fill, and
// the engine reads only those. The schema never changes with the roster: the engine checks ids.
export const SCHEMA = {
  type: 'object',
  properties: {
    inner: { type: 'string' },
    silent: { type: 'boolean' },
    refuse: { type: 'boolean' },
    challenge: { type: 'boolean' },
    target: { type: 'string' },
    speech: { type: 'string' },
    claim_role: { type: 'string', enum: ['none', 'engineer', 'doctor', 'guardian', 'staybehind'] },
    claim_target: { type: 'string' },
    claim_result: { type: 'string', enum: ['wolf', 'human', 'none'] },
    witness: { type: 'string' },
    end_confrontation: { type: 'boolean' },
    evidence: { type: 'string', enum: ['none', 'weak', 'medium', 'strong'] },
  },
  required: [
    'inner', 'silent', 'refuse', 'challenge', 'target', 'speech',
    'claim_role', 'claim_target', 'claim_result', 'witness', 'end_confrontation', 'evidence',
  ],
  additionalProperties: false,
};

// The "empty" value of every field: what a task leaves in the fields it does not use
export const EMPTY_OUTPUT = Object.freeze({
  inner: '',
  silent: false,
  refuse: false,
  challenge: false,
  target: '',
  speech: '',
  claim_role: 'none',
  claim_target: '',
  claim_result: 'none',
  witness: '',
  end_confrontation: false,
  evidence: 'none',
});

let client = null;
export function hasAnthropicKey() {
  return hasKey('anthropic');
}
// Connection pool. The SDK uses Node's fetch, which keeps its connections in a global pool (an
// undici Agent) that outlives any client. Node 26 (undici 8) turns HTTP/2 on by default, and a
// broken HTTP/2 session (ERR_HTTP2_INVALID_SESSION) can stay in that pool and fail every later
// call, even from a new client. So the lab gives the SDK its own pool on plain HTTP/1.1, passed
// with each request (fetch's `dispatcher` option), and builds a fresh one after a connection error.
// Node does not export the Agent class, so it is taken from the global pool. undici 8 keeps that
// pool under '.2' and a wrapper for older code under '.1'; older versions keep it under '.1'.
const GLOBAL_POOLS = [Symbol.for('undici.globalDispatcher.2'), Symbol.for('undici.globalDispatcher.1')];
let pool = null;
let warnedNoPool = false;
function newPool() {
  void globalThis.Headers; // loading Node's fetch code creates the global pool
  const base = GLOBAL_POOLS.map((k) => globalThis[k])
    .find((d) => d && typeof d.dispatch === 'function' && d.constructor?.name !== 'Dispatcher1Wrapper');
  try {
    if (base) return new base.constructor({ allowH2: false });
  } catch {}
  if (!warnedNoPool) console.warn("[llm] could not set up an HTTP/1.1 connection pool; using Node's default");
  warnedNoPool = true;
  return null;
}
function getClient() {
  if (!client) {
    if (!pool) pool = newPool();
    // 120 s per try: at medium or high effort a call can think for a long time before it answers.
    client = new Anthropic({ timeout: 120_000, maxRetries: 2, ...(pool ? { fetchOptions: { dispatcher: pool } } : {}) });
  }
  return client;
}
// Drop the client and its pool so the next call builds fresh ones (used after a connection
// error). The old pool finishes its open requests and then closes.
function resetClient() {
  client = null;
  const old = pool;
  pool = null;
  old?.close?.().catch?.(() => {});
}
// DeepSeek and OpenAI are called with plain fetch on a pool of their own, built the same way
let compatPool = null;
function resetCompatPool() {
  const old = compatPool;
  compatPool = null;
  old?.close?.().catch?.(() => {});
}

// The API could not be used at all (network down, bad key, rate limit, server error...).
// This is different from a bad answer: retrying with feedback or using a fallback line would only
// hide the problem, so the engine stops the game at this task instead (see engine.js step()).
export class ServiceError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'ServiceError';
    this.kind = kind; // 'connection' | 'auth' | 'rate_limit' | 'server' | 'bad_request' | 'api'
  }
}

// Short human-readable explanation of each kind, shown on the page (game-ui translates these exact
// lines; for DeepSeek and OpenAI, hintFor() puts in the provider's name and key)
export const SERVICE_HINT = {
  connection: 'Could not reach the Anthropic API. Check your network or proxy, then click Retry.',
  auth: 'The API key was rejected. Fix ANTHROPIC_API_KEY in lab/.env and restart the server.',
  rate_limit: 'Rate limited by the Anthropic API. Wait a little, then click Retry.',
  server: 'The Anthropic API returned a server error or is overloaded. Wait a little, then click Retry.',
  bad_request: 'The API rejected the request as invalid. This is a bug in the lab; check the server console.',
  api: 'The Anthropic API returned an error. See the details, then click Retry.',
};

export function hintFor(provider, kind) {
  const p = known(provider);
  const base = SERVICE_HINT[kind] || SERVICE_HINT.api;
  return p === 'anthropic' ? base : base.replaceAll('Anthropic', PROVIDER_NAME[p]).replaceAll('ANTHROPIC_API_KEY', KEY_ENV[p]);
}
function serviceError(provider, kind, message) {
  const err = new ServiceError(kind, message);
  err.hint = hintFor(provider, kind);
  return err;
}

function classify(err) {
  if (err instanceof Anthropic.APIConnectionError) return 'connection'; // includes timeouts
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'auth';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limit';
  if (err instanceof Anthropic.InternalServerError || (err?.status >= 500)) return 'server';
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.NotFoundError || err instanceof Anthropic.UnprocessableEntityError) return 'bad_request';
  return 'api';
}

// "Connection error. (cause: fetch failed > ECONNRESET)": the cause chain is what tells you why
function describe(err) {
  const parts = [];
  let c = err?.cause;
  for (let i = 0; c && i < 4; i++, c = c.cause) {
    const bit = c.code || c.message;
    if (bit && !parts.includes(bit)) parts.push(bit);
  }
  const base = err?.message || String(err);
  return parts.length ? `${base} (cause: ${parts.join(' > ')})` : base;
}

/**
 * Calls the model once.
 * @param {object} req
 *   req.systemBlocks: [{ text, cache: boolean }]  system prompt blocks; a block with cache=true ends with a cache breakpoint
 *   req.userBlocks: [{ text, cache: boolean }]    the user message as content blocks (same convention)
 *   req.effort: 'low' | 'medium' | 'high' (default 'medium'); Anthropic only: DeepSeek and OpenAI
 *     always run at their lowest reasoning effort (see COMPAT_EFFORT)
 *   req.provider: 'anthropic' | 'deepseek' | 'openai' | 'mock'
 *   req.mock: () => object   produces a fake output in mock mode (missing fields get their empty value)
 * @returns {{ output: object|null, rawText: string, usage: object, stopReason: string, error?: string, ms: number }}
 *   A bad answer (refusal, cut off, not JSON) comes back with output = null and error set.
 * @throws {ServiceError} when the API cannot be used at all. A connection error is tried once
 *   more with a freshly built client before giving up.
 */
export async function callModel(req) {
  const t0 = Date.now();
  if (req.provider === 'deepseek' || req.provider === 'openai') return callCompat(req, t0);
  if (req.provider === 'mock' || !hasAnthropicKey()) {
    const output = { ...EMPTY_OUTPUT, ...req.mock() };
    return {
      output,
      rawText: JSON.stringify(output),
      usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      stopReason: 'mock',
      ms: Date.now() - t0,
    };
  }

  const toBlocks = (list) => list.map((b) =>
    b.cache
      ? { type: 'text', text: b.text, cache_control: { type: 'ephemeral' } }
      : { type: 'text', text: b.text },
  );
  const system = toBlocks(req.systemBlocks);
  const content = toBlocks(req.userBlocks);

  const params = {
    model: getModel(),
    // Haiku 5.5 thinks adaptively, and its thinking counts toward max_tokens. At medium or high effort
    // a call can think for a few thousand tokens before the JSON answer, so leave plenty of room.
    max_tokens: 16000,
    system,
    messages: [{ role: 'user', content }],
    output_config: {
      effort: req.effort || 'medium',
      format: { type: 'json_schema', schema: SCHEMA },
    },
  };

  let response;
  try {
    response = await getClient().messages.create(params);
  } catch (err) {
    const kind = classify(err);
    if (kind !== 'connection') throw new ServiceError(kind, describe(err));
    // The SDK already retried on the same client. A network or proxy change can leave it stuck,
    // so build a new client and try once more before stopping the game.
    console.warn(`[llm] ${describe(err)}; rebuilding the client and retrying once`);
    resetClient();
    try {
      response = await getClient().messages.create(params, { maxRetries: 1 });
    } catch (err2) {
      throw new ServiceError(classify(err2), `${describe(err2)} (still failing after rebuilding the client)`);
    }
  }

  const rawText = response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');

  if (response.stop_reason === 'refusal') {
    return { output: null, rawText, usage: response.usage, stopReason: 'refusal', error: 'The model refused to answer (refusal)', ms: Date.now() - t0 };
  }
  if (response.stop_reason === 'max_tokens') {
    return { output: null, rawText, usage: response.usage, stopReason: 'max_tokens', error: 'Output was cut off by max_tokens', ms: Date.now() - t0 };
  }

  let output = null;
  try {
    output = JSON.parse(rawText);
  } catch {
    return { output: null, rawText, usage: response.usage, stopReason: response.stop_reason, error: 'Failed to parse JSON', ms: Date.now() - t0 };
  }
  return { output, rawText, usage: response.usage, stopReason: response.stop_reason, ms: Date.now() - t0 };
}

// ───────────────────────── DeepSeek and OpenAI (Chat Completions over fetch) ─────────────────────────
// Both take the same request in the OpenAI Chat Completions format. The prompt keeps the Anthropic
// layout: one system message (rules, then the character card), then one user message (the speech
// log, then the task). Both APIs cache prompt prefixes on their own, so every call from the same
// character starts with the same text as its previous call and only the new part is billed in full.
//   - DeepSeek: caching is automatic and needs no field; hits come back as prompt_cache_hit_tokens.
//   - OpenAI: prompts over 1024 tokens are cached; prompt_cache_key sends calls with the same key to
//     the same cache, so each character gets its own key (the hash of its system message: the rules
//     and its card, fixed for the game). Hits come back as cached_tokens, writes as cache_write_tokens.
//     A character's first call reads nothing, also with one key per game (measured 2026-11-27): a
//     call seems to write only at its last breakpoint, so the rules alone never get cached.
//     GPT-5.6 and later read a cached prefix only where it ends at a breakpoint of the new request
//     (measured 2026-11-27: with the automatic breakpoint alone, every call reused the system message
//     only, about 81% of its input). So every part that does not change is a text part with an
//     explicit breakpoint (the rules, the card, each speech-log segment in a message of its own), and
//     the next call finds the previous call's whole log at one of them (measured: it then reads all
//     of it and writes only the new lines). Explicit mode leaves the task, which changes every
//     call, out of the cache. See OPENAI_LOG_BREAKPOINTS.
// DEEPSEEK_BASE_URL / OPENAI_BASE_URL in .env replace the official address (e.g. for a proxy)
const COMPAT_URL = {
  deepseek: () => `${(process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')}/chat/completions`,
  openai: () => `${(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '')}/chat/completions`,
};
// The lowest reasoning effort of each (user, 2026-11-27). 'none' turns thinking off on both.
// DEEPSEEK_REASONING_EFFORT (none | low | high | max) and OPENAI_REASONING_EFFORT
// (none | low | medium | high | xhigh | max) in .env override it.
const COMPAT_EFFORT = {
  deepseek: () => process.env.DEEPSEEK_REASONING_EFFORT || 'none',
  openai: () => process.env.OPENAI_REASONING_EFFORT || 'none',
};

// Breakpoints on the last 48 speech-log segments, plus the rules and the card: the 50 latest
// breakpoints are where OpenAI looks for a cached prefix. A character's previous call ended at one
// of these unless 48 or more segments were added since; then it still reads the rules and its card.
const OPENAI_LOG_BREAKPOINTS = 48;
const OPENAI_BREAKPOINT = { prompt_cache_breakpoint: { mode: 'explicit' } };

// DeepSeek has JSON mode but no JSON Schema, and JSON mode needs the word "json" and an example in
// the prompt. So its system message starts with this fixed description of SCHEMA (the same for
// every call, so it is part of the cached prefix). OpenAI gets SCHEMA itself, in strict mode.
const JSON_GUIDE = (() => {
  const enums = Object.entries(SCHEMA.properties).filter(([, v]) => v.enum)
    .map(([k, v]) => `${k} is one of ${v.enum.map((x) => JSON.stringify(x)).join(', ')}`);
  return 'Answer with one JSON object and nothing else: no Markdown, no code fence, no text before or after it. '
    + 'The object has exactly these keys, with values of these types. The task says which keys to fill; every other key keeps its empty value, as in this example:\n'
    + JSON.stringify(EMPTY_OUTPUT) + '\n'
    + `Allowed values: ${enums.join('; ')}.`;
})();

// Keeps the keys of SCHEMA only, fills a missing key with its empty value, and turns "true"/"false"
// strings into booleans. A wrong type or a value outside an enum is an error (the engine retries).
function normalizeOutput(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { error: 'The answer is not a JSON object' };
  const out = {};
  for (const [k, spec] of Object.entries(SCHEMA.properties)) {
    let v = obj[k];
    if (v === undefined || v === null) v = EMPTY_OUTPUT[k];
    if (spec.type === 'boolean' && typeof v === 'string' && /^(true|false)$/i.test(v.trim())) v = v.trim().toLowerCase() === 'true';
    if (spec.type === 'string' && typeof v === 'number') v = String(v);
    if (typeof v !== spec.type) return { error: `Field "${k}" must be a ${spec.type}` };
    if (spec.enum && !spec.enum.includes(v)) return { error: `Field "${k}" must be one of ${spec.enum.join(', ')}` };
    out[k] = v;
  }
  return { output: out };
}

// DeepSeek flash prices (USD per million tokens, api-docs.deepseek.com, 2026-11-27). Off-peak is half
// the peak price; peak is 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday (Chinese public holidays,
// which are off-peak too, are not counted here, so those days are over-estimated).
const DEEPSEEK_PRICE = { input: 0.3, output: 1.2, cacheWrite: 0.3, cacheRead: 0.006 };
function deepseekPeak(d = new Date()) {
  const day = d.getUTCDay();
  const h = d.getUTCHours();
  return day >= 1 && day <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
}
// GPT-6 Luna prices (USD per million tokens, developers.openai.com, 2026-11-27), prompts under 272K tokens
const OPENAI_PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };

// The usage in the field names the rest of the lab uses (Anthropic's): input_tokens is the uncached
// input only. The call's cost is worked out here, where the provider and the time are known.
function compatUsage(provider, u = {}) {
  const prompt = u.prompt_tokens || 0;
  const read = provider === 'deepseek'
    ? (u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0)
    : (u.prompt_tokens_details?.cached_tokens || 0);
  const write = provider === 'openai' ? (u.prompt_tokens_details?.cache_write_tokens || 0) : 0;
  const usage = {
    input_tokens: Math.max(0, prompt - read - write),
    output_tokens: u.completion_tokens || 0,
    cache_creation_input_tokens: write,
    cache_read_input_tokens: read,
    reasoning_tokens: u.completion_tokens_details?.reasoning_tokens || 0,
    provider,
  };
  const price = provider === 'deepseek' ? DEEPSEEK_PRICE : OPENAI_PRICE;
  const factor = provider === 'deepseek' && !deepseekPeak() ? 0.5 : 1;
  usage.cost_usd = factor * costWith(price, usage);
  return usage;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function errorText(body) {
  try {
    const j = JSON.parse(body);
    return j?.error?.message || j?.message || body.slice(0, 300);
  } catch {
    return body.slice(0, 300);
  }
}

// POST with up to 2 retries for a lost connection, a timeout, 429 or a server error (like the SDK)
async function postCompat(provider, body) {
  const name = PROVIDER_NAME[provider];
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(last?.wait ?? (attempt === 1 ? 1000 : 4000));
    if (!compatPool) compatPool = newPool();
    let res;
    try {
      res = await fetch(COMPAT_URL[provider](), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env[KEY_ENV[provider]]}` },
        body: JSON.stringify(body),
        // 120 s per try, as for Anthropic
        signal: AbortSignal.timeout(120_000),
        ...(compatPool ? { dispatcher: compatPool } : {}),
      });
    } catch (err) {
      // Build a fresh pool before the next try (see newPool)
      resetCompatPool();
      last = { kind: 'connection', message: `Connection error to the ${name} API: ${describe(err)}` };
      continue;
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw serviceError(provider, 'api', `The ${name} API answered with something that is not JSON: ${text.slice(0, 200)}`);
      }
    }
    const message = `${name} API HTTP ${res.status}: ${errorText(text)}`;
    const s = res.status;
    if (s === 401 || s === 403) throw serviceError(provider, 'auth', message);
    if (s === 400 || s === 404 || s === 422) throw serviceError(provider, 'bad_request', message);
    if (s === 408 || s === 409 || s === 429 || s >= 500) {
      const ra = Number(res.headers.get('retry-after'));
      last = { kind: s === 429 ? 'rate_limit' : s >= 500 ? 'server' : 'connection', message, wait: ra > 0 && ra <= 60 ? ra * 1000 : undefined };
      continue;
    }
    throw serviceError(provider, 'api', message); // e.g. DeepSeek 402: insufficient balance
  }
  throw serviceError(provider, last.kind, `${last.message} (gave up after 3 tries)`);
}

async function callCompat(req, t0) {
  const provider = req.provider;
  if (!hasKey(provider)) {
    throw serviceError(provider, 'auth', `${KEY_ENV[provider]} is not set in lab/.env, so the ${PROVIDER_NAME[provider]} API cannot be used.`);
  }
  const systemText = req.systemBlocks.map((b) => b.text).join('\n\n');
  const userText = req.userBlocks.map((b) => b.text).join('');
  const effort = COMPAT_EFFORT[provider]();
  let body;
  if (provider === 'deepseek') {
    body = {
      model: getModel('deepseek'),
      messages: [
        { role: 'system', content: JSON_GUIDE + '\n\n' + systemText },
        { role: 'user', content: userText },
      ],
      response_format: { type: 'json_object' },
      // effort 'none' turns thinking off; any other effort turns it on at that level
      thinking: { type: effort === 'none' ? 'disabled' : 'enabled' },
      ...(effort === 'none' ? {} : { reasoning_effort: effort }),
      max_tokens: effort === 'none' ? 8000 : 32000,
    };
  } else {
    const userParts = req.userBlocks.filter((b) => b.text);
    body = {
      model: getModel('openai'),
      messages: [
        // the rules and the card (the same text as systemText), each with a breakpoint
        { role: 'developer', content: req.systemBlocks.map((b, i, all) => ({ type: 'text', text: b.text + (i < all.length - 1 ? '\n\n' : ''), ...OPENAI_BREAKPOINT })) },
        // the log head and one message per log segment, then the task: the last of the engine's userBlocks
        ...userParts.map((b, i) => (i === userParts.length - 1
          ? { role: 'user', content: b.text }
          : { role: 'user', content: [{ type: 'text', text: b.text, ...(i >= userParts.length - 1 - OPENAI_LOG_BREAKPOINTS ? OPENAI_BREAKPOINT : {}) }] })),
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'turn', schema: SCHEMA, strict: true } },
      reasoning_effort: effort,
      // Reasoning tokens count toward this limit too
      max_completion_tokens: 16000,
      prompt_cache_key: 'hl-' + createHash('sha256').update(systemText).digest('hex').slice(0, 32),
      // only the breakpoints above are cached, not the task after them
      prompt_cache_options: { mode: 'explicit' },
    };
  }

  const data = await postCompat(provider, body);
  const choice = data?.choices?.[0] || {};
  const msg = choice.message || {};
  const rawText = typeof msg.content === 'string' ? msg.content : '';
  const usage = compatUsage(provider, data?.usage);
  const finish = choice.finish_reason || 'unknown';
  const done = (extra) => ({ rawText, usage, stopReason: finish, ms: Date.now() - t0, ...extra });

  if (msg.refusal) return done({ output: null, stopReason: 'refusal', error: `The model refused to answer (refusal): ${msg.refusal}` });
  if (finish === 'content_filter') return done({ output: null, error: 'The answer was stopped by the content filter' });
  if (finish === 'length') return done({ output: null, stopReason: 'max_tokens', error: 'Output was cut off by max_tokens' });
  // DeepSeek's JSON mode blanks out an answer it cannot read as JSON
  if (!rawText.trim()) return done({ output: null, error: 'Empty answer (no JSON)' });
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return done({ output: null, error: 'Failed to parse JSON' });
  }
  const n = normalizeOutput(parsed);
  if (n.error) return done({ output: null, error: n.error });
  return done({ output: n.output });
}

// ───────────────────────── Cost ─────────────────────────

function costWith(price, u) {
  return (
    ((u.input_tokens || 0) * price.input +
      (u.output_tokens || 0) * price.output +
      (u.cache_creation_input_tokens || 0) * price.cacheWrite +
      (u.cache_read_input_tokens || 0) * price.cacheRead) /
    1e6
  );
}

// Claude Haiku 5.5 prices (USD per million tokens). Cache writes estimated at 1.25x and reads at 0.1x; the official price list is authoritative.
export const PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };
export function estimateCost(u) {
  if (!u) return 0;
  // DeepSeek and OpenAI calls carry their own cost (see compatUsage)
  if (typeof u.cost_usd === 'number') return u.cost_usd;
  return (
    ((u.input_tokens || 0) * PRICE.input +
      (u.output_tokens || 0) * PRICE.output +
      (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite +
      (u.cache_read_input_tokens || 0) * PRICE.cacheRead) /
    1e6
  );
}
