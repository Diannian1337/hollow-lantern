// Test an Anthropic API key without spending tokens: GET /v1/models. Pure (fetch is injected).
import { redact } from './redact.js';

export const MODELS_URL = 'https://api.anthropic.com/v1/models';
const VERSION = '2023-06-01';

/**
 * @param {string|null|undefined} key
 * @param {{ fetch?: typeof fetch, timeoutMs?: number }} [o]
 * @returns {Promise<{ ok: boolean, status: number, kind: 'valid'|'rejected'|'unreachable', message: string }>}
 *   The message never contains the key.
 */
export async function testKey(key, { fetch = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const k = typeof key === 'string' ? key.trim() : '';
  const clean = (s) => redact(k ? String(s).split(k).join('[redacted]') : String(s)).slice(0, 300);
  if (!k) return { ok: false, status: 0, kind: 'rejected', message: 'no key' };
  // HTTP header values must be visible ASCII; anything else would throw inside fetch.
  if (!/^[\x21-\x7e]+$/.test(k)) return { ok: false, status: 0, kind: 'rejected', message: 'the key has characters an API key cannot have' };

  let res;
  try {
    res = await fetch(MODELS_URL, {
      method: 'GET',
      headers: { 'x-api-key': k, 'anthropic-version': VERSION },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    const reason = timedOut ? `timed out after ${Math.round(timeoutMs / 1000) || 1} s` : err?.cause?.code || err?.cause?.message || err?.message || 'network error';
    return { ok: false, status: 0, kind: 'unreachable', message: clean(reason) };
  }

  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.message || '';
  } catch {
    /* not JSON: the status says enough */
  }
  if (res.ok) return { ok: true, status: res.status, kind: 'valid', message: 'ok' };
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, kind: 'rejected', message: clean(detail || `HTTP ${res.status}`) };
  }
  return { ok: false, status: res.status, kind: 'unreachable', message: clean(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`) };
}
