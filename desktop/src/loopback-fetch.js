// A fetch for the hollow://game proxy that opens a new connection to the game server for every request
// (node:http, agent: false) instead of reusing keep-alive sockets like Node's fetch does.
// Why (README "Release test", 2026-11-29): the character voices used to run onnxruntime synchronously on the game
// server's main thread, which blocked its event loop for seconds per clip. When it unblocked, Node's 5 s
// keep-alive timer for an idle socket fired before the server read a request that was sent on that socket
// meanwhile, so the socket was reset and Node's fetch failed with ECONNRESET (the page then saw a 502). A fresh
// loopback connection has no idle timer; it waits in the listen backlog until the server is free. Measured:
// three overlapping /api/voice requests, ECONNRESET on one in every round with Node's fetch, none with this.
// game-ui now runs the voices in a worker thread (NOTES item 13, resolved), so the server no longer blocks; this
// module stays because it costs nothing on loopback and keeps the proxy safe if anything blocks the server again.
// Supports what protocol.js uses: method, headers, an ArrayBuffer body, signal. Never follows redirects.
import http from 'node:http';
import { Readable } from 'node:stream';

const NULL_BODY = new Set([101, 204, 205, 304]);

const abortError = () => new DOMException('This operation was aborted', 'AbortError');

/**
 * @param {string} url  http://127.0.0.1:<port>/...
 * @param {{ method?: string, headers?: Record<string,string>, body?: ArrayBuffer|Uint8Array|null, signal?: AbortSignal }} [init]
 * @param {{ request?: typeof http.request }} [deps]  for tests
 * @returns {Promise<Response>}
 */
export function loopbackFetch(url, init = {}, { request = http.request } = {}) {
  const { method = 'GET', headers = {}, body = null, signal } = init;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const h = {};
    for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() !== 'host') h[k] = v;
    const data = body == null ? null : Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : body);
    if (data) h['content-length'] = String(data.length);
    let settled = false;
    const req = request(url, { method, headers: h, agent: false }, (res) => {
      settled = true;
      const out = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (Array.isArray(v)) for (const x of v) out.append(k, x);
        else if (v != null) out.append(k, String(v));
      }
      const status = res.statusCode || 502;
      const noBody = NULL_BODY.has(status) || method === 'HEAD';
      if (noBody) res.resume();
      resolve(new Response(noBody ? null : Readable.toWeb(res), { status, statusText: res.statusMessage || '', headers: out }));
    });
    const onAbort = () => {
      req.destroy(abortError());
      if (!settled) reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    req.on('close', () => signal?.removeEventListener('abort', onAbort));
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(signal?.aborted ? abortError() : Object.assign(new TypeError('fetch failed'), { cause: err }));
    });
    req.end(data || undefined);
  });
}
