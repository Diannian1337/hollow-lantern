// Tells the hollow://game proxy when the page has dropped a request, so the proxy can close its connection to the
// game server too.
// Why (README "Character voices", 2026-11-29): in Electron 45 the Request that protocol.handle passes to the handler
// never fires its `signal` when the page aborts its fetch (measured: still not aborted 3 s after the page's
// AbortError). So the game server never saw the close of a voice line the page had skipped and made it anyway.
// Electron's webRequest does see it: onErrorOccurred reports net::ERR_ABORTED at once. Its request id is not on the
// handler's Request, so onBeforeSendHeaders adds it as a header (REQUEST_ID_HEADER), which the handler reads and
// removes before it forwards the request.
// No electron import: main.js passes session.webRequest to attachWebRequest().

export const REQUEST_ID_HEADER = 'x-hollow-request-id';
export const GAME_FILTER = { urls: ['hollow://game/*'] };

/** @returns {{ open(id): void, signalFor(id): AbortSignal|null, abort(id): void, close(id): void, size(): number }} */
export function createAbortRegistry() {
  const live = new Map(); // webRequest id (string) -> AbortController
  return {
    /** onBeforeSendHeaders: the request is on its way to the handler. */
    open(id) {
      live.set(String(id), new AbortController());
    },
    /** The handler: the signal of this request, or null if it is unknown (or already finished). */
    signalFor(id) {
      return id == null ? null : live.get(String(id))?.signal ?? null;
    },
    /** onErrorOccurred: the page dropped the request (or it failed); stop the upstream request. */
    abort(id) {
      const c = live.get(String(id));
      live.delete(String(id));
      c?.abort();
    },
    /** onCompleted: nothing to stop any more. */
    close(id) {
      live.delete(String(id));
    },
    size: () => live.size,
  };
}

/**
 * Wires the registry to a session's webRequest for hollow://game/* only. Every request ends in onCompleted or
 * onErrorOccurred, so the registry never keeps an entry for a finished request.
 * @param {{ onBeforeSendHeaders: Function, onErrorOccurred: Function, onCompleted: Function }} webRequest
 * @param {ReturnType<typeof createAbortRegistry>} registry
 */
export function attachWebRequest(webRequest, registry) {
  webRequest.onBeforeSendHeaders(GAME_FILTER, (details, callback) => {
    registry.open(details.id);
    callback({ requestHeaders: { ...details.requestHeaders, [REQUEST_ID_HEADER]: String(details.id) } });
  });
  webRequest.onErrorOccurred(GAME_FILTER, (details) => registry.abort(details.id));
  webRequest.onCompleted(GAME_FILTER, (details) => registry.close(details.id));
}

/** The first signal that aborts aborts the result; nulls are ignored. */
export function anySignal(signals) {
  const list = signals.filter(Boolean);
  if (list.length <= 1) return list[0];
  return AbortSignal.any(list);
}
