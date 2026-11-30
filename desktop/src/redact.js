// Removes anything that looks like an API key (Anthropic, DeepSeek, OpenAI) from a log line. Pure.

const KEY_NAMES = '(?:ANTHROPIC|DEEPSEEK|OPENAI)_API_KEY';

const PATTERNS = [
  // Key shapes: Anthropic sk-ant-..., DeepSeek sk-<32 hex>, OpenAI sk-proj-... / sk-<48>
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[redacted]'],
  // Header or assignment forms, whatever the value looks like: x-api-key: v, "x-api-key":"v", X-Api-Key=v
  [/(x-api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[redacted]'],
  // authorization: Bearer v (DeepSeek and OpenAI)
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]'],
  // NAME=value with a value of 8+ characters, so "DEEPSEEK_API_KEY: loaded" or "not set" stay readable
  [new RegExp(`(${KEY_NAMES}["']?\\s*[:=]\\s*["']?)[^\\s"',}]{8,}`, 'g'), '$1[redacted]'],
];

/**
 * @param {unknown} text
 * @param {Array<string|null|undefined>} [secrets]  exact values to remove too (the keys in use); under 8 characters
 *   they are ignored, since they would hit ordinary words.
 */
export function redact(text, secrets = []) {
  if (text == null) return '';
  let s = String(text);
  for (const v of secrets || []) if (typeof v === 'string' && v.length >= 8) s = s.split(v).join('[redacted]');
  for (const [re, rep] of PATTERNS) s = s.replace(re, rep);
  return s;
}
