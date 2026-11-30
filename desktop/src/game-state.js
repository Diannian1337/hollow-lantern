// Is a game in progress in the main window? No electron import: the window is passed in.
//
// The server runs ahead of the page (game-ui/server/lookahead.js; view.js says so too): `done` can be true on the
// server while the page is still showing the last day, and a fast Mock game can be done while the page is
// replaying its first lines. The page asks for GET /api/games/<id>?final=1 only once every line has been shown
// (game-ui/public/js/director.js fetchTruth, right before the ending). The shell sees that request in its
// hollow://game proxy, so a done game counts as finished only after the page has fetched its ending.

/**
 * @param {{ done?: boolean, waiting?: object|null } | null | undefined} view  the `game` of GET /api/games/:id
 * @param {{ endingShown?: boolean }} [page]  endingShown: the page has fetched this game's ending (?final=1)
 */
export function isGameInProgress(view, { endingShown = false } = {}) {
  if (!view) return false;
  // A pending choice (a rewind after a death included) keeps the game alive even if `done` is set.
  if (view.waiting) return true;
  if (!view.done) return true;
  return !endingShown;
}

/** The game id the page keeps in its URL hash, or null. Ids are plain tokens. */
export function gameIdFromHash(hash) {
  const id = String(hash || '').replace(/^#/, '');
  return /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null;
}

const GAME_PATH = /^\/api\/games\/([A-Za-z0-9_-]{1,100})$/;

/**
 * Remembers which games' endings the page has fetched (GET hollow://game/api/games/<id>?final=1).
 * Fed by the hollow:// proxy (protocol.js onGameRequest). Holds ids only, at most `limit` of them.
 */
export function createEndingTracker({ limit = 200 } = {}) {
  const ended = new Set();
  return {
    observe(url, method = 'GET') {
      if (method !== 'GET') return;
      let u;
      try {
        u = new URL(String(url));
      } catch {
        return;
      }
      if (u.protocol !== 'hollow:' || u.host !== 'game' || u.searchParams.get('final') !== '1') return;
      const m = GAME_PATH.exec(u.pathname);
      if (!m) return;
      ended.delete(m[1]);
      ended.add(m[1]);
      while (ended.size > limit) ended.delete(ended.values().next().value);
    },
    hasEnded: (id) => typeof id === 'string' && ended.has(id),
  };
}

/** The game id in the window's URL hash, or null. */
export function windowGameId(win) {
  try {
    if (!win || win.isDestroyed()) return null;
    return gameIdFromHash(new URL(win.webContents.getURL()).hash);
  } catch {
    return null;
  }
}

/**
 * Asks the game server for the game shown in the window. Any failure means "no game": the app must always be
 * closable, even when the server is gone.
 * @returns {Promise<object|null>} the `game` view or null
 */
export async function currentGame(win, port, { fetch = globalThis.fetch, timeoutMs = 2000 } = {}) {
  try {
    if (!port) return null;
    const id = windowGameId(win);
    if (!id) return null;
    const res = await fetch(`http://127.0.0.1:${port}/api/games/${id}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.game || null;
  } catch {
    return null;
  }
}
