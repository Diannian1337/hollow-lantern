// After an unexpected game server exit: restart once; a second exit within the window shows the error page. Pure.

export const RESTART_WINDOW_MS = 60_000;

/** @returns {'restart' | 'fail'} */
export function decideAfterExit({ lastRestartAt, now, windowMs = RESTART_WINDOW_MS }) {
  if (lastRestartAt == null) return 'restart';
  return now - lastRestartAt > windowMs ? 'restart' : 'fail';
}

export function createRestartPolicy({ now = Date.now, windowMs = RESTART_WINDOW_MS } = {}) {
  let lastRestartAt = null;
  return {
    onUnexpectedExit() {
      const t = now();
      const decision = decideAfterExit({ lastRestartAt, now: t, windowMs });
      if (decision === 'restart') lastRestartAt = t;
      return decision;
    },
    /** Forget the history (a start the user asked for: Try again, Restart game server, new settings). */
    reset() {
      lastRestartAt = null;
    },
  };
}
