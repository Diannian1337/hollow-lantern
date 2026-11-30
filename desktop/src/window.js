// The main game window: 16:9 content, fullscreen, zoom lock, shortcuts, navigation lock, close guard, saved state.
// Electron objects come in as parameters (design.md "Main window options").
import { initialContentSize, restoreBounds, MIN_CONTENT } from './bounds.js';
import { loadWindowState, trackWindowState } from './window-state.js';
import { revealWindow, testWebPreferences, muteContents } from './test-mode.js';

export const GAME_URL = 'hollow://game/';
export const BACKGROUND = '#07061a';

/** Is this a URL the shell's windows may show? */
export function isAllowedUrl(url) {
  return typeof url === 'string' && (url.startsWith('hollow://game/') || url.startsWith('hollow://shell/'));
}

/**
 * The renderer switch that turns on the game page's bridge (preload-shell.cjs). Only a plain version string
 * (digits, dots, letters, '-' and '+') is passed; anything else gives no switch, so no bridge.
 * @param {string} [version]
 * @returns {string[]}
 */
export function desktopBridgeArgs(version) {
  return typeof version === 'string' && /^[0-9A-Za-z.+-]{1,40}$/.test(version) ? [`--hollow-desktop-version=${version}`] : [];
}

/**
 * The shell's keys. Returns the action name or null. Never matches the game's keys: Space, Enter, Ctrl alone,
 * A, L, Tab, Esc, Ctrl+Enter.
 * @param {Electron.Input} input
 * @param {{ dev: boolean }} o
 */
export function shortcutFor(input, { dev }) {
  if (input.type !== 'keyDown') return null;
  const key = input.key || '';
  const ctrl = input.control || input.meta;
  if (key === 'F11' && !ctrl && !input.alt) return 'fullscreen';
  if (input.alt && !ctrl && !input.shift && key === 'Enter') return 'fullscreen';
  if (ctrl && !input.alt) {
    const k = key.toLowerCase();
    if (!input.shift && (key === ',' || input.code === 'Comma')) return 'settings';
    if (!input.shift && k === 'r') return 'reload';
    if (!input.shift && k === 'q') return 'quit';
    if (input.shift && k === 'i') return dev ? 'devtools' : 'swallow';
    // Browser zoom keys (the stage scales itself; zoom would crop it)
    if (['=', '+', '-', '_', '0'].includes(key) || ['NumpadAdd', 'NumpadSubtract', 'Numpad0'].includes(input.code)) return 'swallow';
  }
  return null;
}

/**
 * Keeps the content area at 16:9 while the player resizes the window.
 * macOS applies setAspectRatio to the content view. On Windows (checked on Electron 45) it applies to the outer
 * frame and ignores extraSize, so a plain 16:9 gave a 1430x776 content area. There the shell sets the frame
 * ratio that yields 16:9 content for the current size, updates it on every resize (the frame insets are fixed,
 * so the needed ratio drifts a little with size), and snaps the content to exact 16:9 when a drag ends.
 */
export function lockAspect(win, platform = process.platform) {
  if (platform === 'darwin') {
    win.setAspectRatio(16 / 9);
    return;
  }
  const free = () => win.isDestroyed() || win.isMaximized() || win.isFullScreen() || win.isMinimized();
  const update = () => {
    if (free()) return;
    const f = win.getBounds();
    const c = win.getContentBounds();
    const insetW = f.width - c.width;
    const insetH = f.height - c.height;
    win.setAspectRatio((c.width + insetW) / ((c.width * 9) / 16 + insetH));
  };
  const snap = () => {
    if (free()) return;
    const c = win.getContentBounds();
    const h = Math.round((c.width * 9) / 16);
    if (Math.abs(c.height - h) > 1) win.setContentSize(c.width, h);
    update();
  };
  snap();
  win.on('resize', update);
  win.on('resized', snap);
  win.on('unmaximize', snap);
  win.on('leave-full-screen', () => setTimeout(snap, 0));
}

/**
 * @param {{
 *   electron: { BrowserWindow: any, screen: any, shell: any },
 *   stateFile: string, icon?: string, dev: boolean,
 *   preload?: string,  preload-shell.cjs: window.hollowShell on hollow://shell pages (the error page is shown here),
 *                      window.hollowDesktop on hollow://game (needs `version`)
 *   version?: string,  the app version, passed to the game page's bridge as a renderer switch
 *   onSettings?: () => void, onQuit: () => void,
 *   isGameInProgress: () => Promise<boolean>,
 *   confirmQuit: (win) => Promise<boolean>,
 *   logger?: { info: Function, warn: Function },
 *   testMode?: 'minimized'|null,  HL_TEST_WINDOW (test-mode.js): opens minimized, never focuses, muted
 * }} o
 */
export function createMainWindow({ electron, stateFile, icon, preload, version, dev, onSettings = () => {}, onQuit, isGameInProgress, confirmQuit, logger = console, platform = process.platform, testMode = null }) {
  const { BrowserWindow, screen, shell } = electron;
  const primary = screen.getPrimaryDisplay();
  const saved = restoreBounds(loadWindowState(stateFile), screen.getAllDisplays(), primary);
  const first = initialContentSize(primary.workArea);

  const win = new BrowserWindow({
    useContentSize: true,
    width: saved.bounds.width || first.width,
    height: saved.bounds.height || first.height,
    minWidth: MIN_CONTENT.width,
    minHeight: MIN_CONTENT.height,
    backgroundColor: BACKGROUND,
    show: false,
    autoHideMenuBar: true,
    title: 'Hollow Lantern',
    icon,
    webPreferences: {
      preload,
      // Read by preload-shell.cjs on hollow://game only (window.hollowDesktop.version)
      additionalArguments: desktopBridgeArgs(version),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: false,
      zoomFactor: 1,
      ...testWebPreferences(testMode),
    },
  });
  // Content bounds, as saved: position and size of the stage area, not of the frame.
  win.setContentBounds(saved.bounds);
  lockAspect(win, platform);
  // The page title is "Hollow Lantern" too, but keep the window's title fixed whatever the page says.
  win.on('page-title-updated', (e) => e.preventDefault());

  const tracker = trackWindowState(win, stateFile, { initialBounds: saved.bounds });

  let shown = false;
  win.once('ready-to-show', () => {
    shown = true;
    if (testMode) {
      // Test mode: a saved maximized or fullscreen state is not restored (it would cover the screen)
      revealWindow(win, testMode);
      return;
    }
    if (saved.maximized) win.maximize();
    revealWindow(win, null);
    if (saved.fullscreen) win.setFullScreen(true);
  });

  const wc = win.webContents;
  muteContents(wc, testMode);
  wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
  wc.on('zoom-changed', () => wc.setZoomFactor(1));
  wc.on('did-finish-load', () => wc.setZoomFactor(1));

  wc.on('before-input-event', (event, input) => {
    const action = shortcutFor(input, { dev });
    if (!action) return;
    event.preventDefault();
    if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen());
    else if (action === 'settings') onSettings();
    else if (action === 'reload') wc.reload();
    else if (action === 'quit') onQuit();
    else if (action === 'devtools') wc.toggleDevTools();
  });

  // Navigation lock: only the shell's own origins; https links go to the default browser.
  const openOutside = (url) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
  };
  wc.on('will-navigate', (e, url) => {
    if (!isAllowedUrl(url)) {
      e.preventDefault();
      openOutside(url);
    }
  });
  wc.on('will-redirect', (e, url) => {
    if (!isAllowedUrl(url)) e.preventDefault();
  });
  wc.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());

  // Close guard: games live only in the server's memory.
  let closing = false; // a close we have decided to let through
  let checking = false;
  let sessionEnding = false;
  win.on('query-session-end', () => {
    sessionEnding = true;
  });
  win.on('session-end', () => {
    sessionEnding = true;
  });
  win.on('close', (e) => {
    tracker.saveNow();
    if (closing || sessionEnding || !shown) return;
    e.preventDefault();
    if (checking) return;
    checking = true;
    (async () => {
      let ok = true;
      try {
        if (await isGameInProgress()) ok = await confirmQuit(win);
      } catch (err) {
        logger.warn(`close guard: ${err?.message || err}`);
      }
      checking = false;
      if (ok && !win.isDestroyed()) {
        closing = true;
        win.close();
      }
    })();
  });

  return {
    win,
    /** Lets the next close through without asking (the user already confirmed elsewhere). */
    allowClose() {
      closing = true;
    },
  };
}
