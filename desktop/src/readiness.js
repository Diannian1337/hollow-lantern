// Polls GET /api/status until the game server answers. Pure: fetch is injected.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string} url  the full /api/status URL
 * @param {{ timeoutMs?: number, intervalMs?: number, fetch?: typeof fetch, signal?: AbortSignal }} [o]
 *   signal: abort to stop waiting early (for example when the server process exits).
 * @returns {Promise<object>} the status JSON. Rejects with err.code 'TIMEOUT' or 'ABORTED'.
 */
export async function waitForServer(url, { timeoutMs = 20000, intervalMs = 150, fetch = globalThis.fetch, signal } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = 'no answer yet';
  for (;;) {
    if (signal?.aborted) throw abortError(signal, last);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(Math.max(500, Math.min(3000, timeoutMs))) });
      if (res.ok) return await res.json();
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = err?.cause?.code || err?.code || err?.message || String(err);
    }
    if (signal?.aborted) throw abortError(signal, last);
    if (Date.now() >= deadline) {
      const err = new Error(`The game server did not answer within ${Math.round(timeoutMs / 1000)} s (last error: ${last}).`);
      err.code = 'TIMEOUT';
      throw err;
    }
    await sleep(intervalMs);
  }
}

function abortError(signal, last) {
  const why = signal.reason?.message || String(signal.reason || 'aborted');
  const err = new Error(`Stopped waiting for the game server: ${why} (last error: ${last}).`);
  err.code = 'ABORTED';
  return err;
}
