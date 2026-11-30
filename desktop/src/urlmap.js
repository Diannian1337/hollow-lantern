// hollow:// URL mapping. Pure.
//   hollow://game/<path>?<q>                -> http://127.0.0.1:<port>/<path>?<q>
//   hollow://shell/<file>                   -> desktop/src/shell/<file>
//   hollow://shell/game-fonts/<rel>         -> game-ui/public/<rel>, only css/fonts-zh.css and assets/fonts/<file>
// The game-fonts layout mirrors game-ui/public so fonts-zh.css's relative "../assets/fonts/..." URLs resolve.
import path from 'node:path';

const HOP_BY_HOP = new Set(['host', 'connection', 'content-length', 'keep-alive', 'transfer-encoding', 'upgrade',
  'proxy-connection', 'te', 'trailer']);

function parse(url) {
  // The URL parser folds "/../" away silently; refuse any dot segment in the raw text instead of trusting that.
  if (typeof url !== 'string' || /(^|[\/\\])(\.|%2e){2}([\/\\?#]|$)/i.test(url)) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'hollow:' ? u : null;
  } catch {
    return null;
  }
}

/** @returns {string|null} */
export function toServerUrl(hollowUrl, port) {
  const u = parse(hollowUrl);
  if (!u || u.host !== 'game') return null;
  return `http://127.0.0.1:${port}${u.pathname || '/'}${u.search}`;
}

/**
 * Safe relative segments of a hollow URL path, or null. Rejects anything that could leave the folder: "..",
 * encoded dots or slashes, backslashes, NUL, empty segments.
 */
function safeSegments(u) {
  const raw = u.pathname;
  if (raw.includes('\\') || /%(2f|5c|00)/i.test(raw)) return null;
  const segs = raw.split('/').slice(1);
  const out = [];
  for (const s of segs) {
    let d;
    try {
      d = decodeURIComponent(s);
    } catch {
      return null;
    }
    if (!d || d === '.' || d === '..' || /[\\/\0:]/.test(d)) return null;
    out.push(d);
  }
  return out.length ? out : null;
}

function inside(dir, segs) {
  const root = path.resolve(dir);
  const file = path.resolve(root, ...segs);
  return file.startsWith(root + path.sep) ? file : null;
}

/** @returns {string|null} an absolute file path inside shellDir */
export function shellFilePath(hollowUrl, shellDir) {
  const u = parse(hollowUrl);
  if (!u || u.host !== 'shell') return null;
  const segs = safeSegments(u);
  if (!segs || segs[0] === 'game-fonts') return null;
  return inside(shellDir, segs);
}

/** @returns {string|null} game-ui/public/css/fonts-zh.css or a file in game-ui/public/assets/fonts/ */
export function fontFilePath(hollowUrl, gameUiDir) {
  const u = parse(hollowUrl);
  if (!u || u.host !== 'shell') return null;
  const segs = safeSegments(u);
  if (!segs || segs[0] !== 'game-fonts') return null;
  const rel = segs.slice(1);
  const pub = path.join(gameUiDir, 'public');
  if (rel.length === 2 && rel[0] === 'css' && rel[1] === 'fonts-zh.css') return inside(pub, rel);
  if (rel.length === 3 && rel[0] === 'assets' && rel[1] === 'fonts') return inside(pub, rel);
  return null;
}

/**
 * @param {Headers | Record<string,string> | Iterable<[string,string]>} headers
 * @returns {Record<string,string>} lower-cased names, hop-by-hop headers removed
 */
export function stripHopByHop(headers) {
  const entries = typeof headers?.entries === 'function' && !(headers instanceof Array)
    ? headers.entries()
    : Object.entries(headers || {});
  const out = {};
  for (const [k, v] of entries) {
    const name = k.toLowerCase();
    if (!HOP_BY_HOP.has(name)) out[name] = v;
  }
  return out;
}
