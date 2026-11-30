// userData/window-state.json: { bounds: {x,y,width,height} (content bounds, normal state), maximized, fullscreen }.
// No electron import; the file path is passed in.
import fs from 'node:fs';
import path from 'node:path';

/** @returns {object|null} the saved state, or null when missing or unreadable (bounds.js validates the shape) */
export function loadWindowState(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

/** Atomic write (temp file + rename), so a crash mid-write cannot leave half a file. */
export function saveWindowState(file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Tracks a BrowserWindow and saves its state: debounced on resize/move, at once on close.
 * The normal-state content bounds are remembered while the window is neither maximized, fullscreen nor minimized,
 * so a maximized window still comes back to its old size when un-maximized after a restart.
 */
export function trackWindowState(win, file, { initialBounds, debounceMs = 500 } = {}) {
  let normal = initialBounds || null;
  let timer = null;
  const snapshot = () => {
    if (!win.isDestroyed() && !win.isMaximized() && !win.isFullScreen() && !win.isMinimized()) normal = win.getContentBounds();
    return {
      bounds: normal,
      maximized: !win.isDestroyed() && win.isMaximized(),
      fullscreen: !win.isDestroyed() && win.isFullScreen(),
    };
  };
  const saveNow = () => {
    clearTimeout(timer);
    timer = null;
    if (win.isDestroyed()) return;
    saveWindowState(file, snapshot());
  };
  const later = () => {
    snapshot();
    clearTimeout(timer);
    timer = setTimeout(saveNow, debounceMs);
  };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, later);
  return { saveNow };
}
