// The hollow:// scheme (design.md "The hollow:// scheme").
//   hollow://game/*   -> proxied to the game server on 127.0.0.1:<current port>
//   hollow://shell/*  -> the shell's own pages (desktop/src/shell) and the game's fonts
// A stable origin keeps the page's localStorage (settings, loop counter) while the server port changes.
// The handler is built without importing electron, so it is unit-tested with fakes; register*() take electron's
// `protocol` module as a parameter.
import fs from 'node:fs/promises';
import path from 'node:path';
import { toServerUrl, shellFilePath, fontFilePath, stripHopByHop } from './urlmap.js';
import { tr } from './shell/strings.js';
import { REQUEST_ID_HEADER, anySignal } from './request-aborts.js';

export const SCHEME = 'hollow';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

// Shell pages also carry this as a <meta> tag; the header covers anything served from hollow://shell.
export const SHELL_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

// Response headers that must not be copied: Node's fetch has already decoded the body and framed it.
const DROP_RESPONSE = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);
const NULL_BODY = new Set([101, 204, 205, 304]);

/** Called before app.whenReady(). */
export function registerPrivileged(protocol) {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

/**
 * @param {{
 *   getPort: () => number|null,
 *   paths: { shellDir: string, gameUiDir: string },
 *   getLang?: () => 'en'|'zh',
 *   fetch?: typeof fetch,
 *   readFile?: (file: string) => Promise<Buffer>,
 *   onUnreachable?: (err: Error) => void,
 *   onGameRequest?: (url: string, method: string) => void,   every hollow://game request (game-state.js ending tracker)
 *   requestSignal?: (id: string|null) => AbortSignal|null,   aborts when the page drops request <id> (request-aborts.js)
 * }} o
 * @returns {(req: Request) => Promise<Response>}
 */
export function createHollowHandler({ getPort, paths, getLang = () => 'en', fetch = globalThis.fetch, readFile = fs.readFile, onUnreachable = () => {}, onGameRequest = () => {}, requestSignal = () => null }) {
  const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

  async function game(req) {
    try {
      onGameRequest(req.url, req.method || 'GET');
    } catch {
      /* the callback must not break the request */
    }
    const port = getPort();
    const target = port ? toServerUrl(req.url, port) : null;
    if (port && !target) return notFound();
    if (!target) return unreachable(new Error('the game server is not running'));
    const method = req.method || 'GET';
    const upHeaders = stripHopByHop(req.headers);
    // req.signal never fires in Electron 45 when the page aborts; the webRequest id tagged on by
    // request-aborts.js gives a signal that does. The tag stays inside the shell.
    const id = upHeaders[REQUEST_ID_HEADER] ?? null;
    delete upHeaders[REQUEST_ID_HEADER];
    let dropped = null;
    try {
      dropped = requestSignal(id);
    } catch {
      /* no signal: the request still goes through */
    }
    const signal = anySignal([req.signal, dropped]);
    const init = {
      method,
      headers: upHeaders,
      redirect: 'manual',
      // No timeout of our own: POST .../advance long-polls up to 90 s, and undici's defaults are 300 s.
      signal,
    };
    if (method !== 'GET' && method !== 'HEAD') init.body = await req.arrayBuffer();
    let res;
    try {
      res = await fetch(target, init);
    } catch (err) {
      // The page went away: nothing to answer. A response (not a throw: Electron logs a rejected handler as an
      // error) that nobody reads.
      if (err?.name === 'AbortError' && signal?.aborted) return new Response(null, { status: 204 });
      return unreachable(err);
    }
    const headers = new Headers();
    for (const [k, v] of res.headers) if (!DROP_RESPONSE.has(k.toLowerCase())) headers.append(k, v);
    const body = NULL_BODY.has(res.status) || method === 'HEAD' ? null : res.body;
    return new Response(body, { status: res.status, statusText: res.statusText, headers });
  }

  function unreachable(err) {
    try {
      onUnreachable(err);
    } catch {
      /* the callback must not break the response */
    }
    return new Response(JSON.stringify({ error: tr(getLang(), 'proxy.restarting') }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  async function shell(req) {
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') return notFound();
    const file = fontFilePath(req.url, paths.gameUiDir) || shellFilePath(req.url, paths.shellDir);
    if (!file) return notFound();
    let data;
    try {
      data = await readFile(file);
    } catch {
      return notFound();
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
    if (type.startsWith('text/html')) headers['content-security-policy'] = SHELL_CSP;
    return new Response(req.method === 'HEAD' ? null : data, { status: 200, headers });
  }

  return async function handle(req) {
    let host;
    try {
      host = new URL(req.url).host;
    } catch {
      return notFound();
    }
    if (host === 'game') return game(req);
    if (host === 'shell') return shell(req);
    return notFound();
  };
}

/** After app.whenReady(): serve hollow:// on the default session. */
export function registerHandler(protocol, handler) {
  protocol.handle(SCHEME, handler);
}
