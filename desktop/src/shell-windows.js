// The Settings window and the shell's IPC (design.md "Settings window"). Electron objects come in as parameters.
// Every handler first checks that the caller is a hollow://shell page (ipc-guard.js). The game page has one call
// only, hollow-game:openSettings (its window.hollowDesktop bridge), accepted from the main window's top frame.
import { isShellSender, isGameSender, parseSaveRequest } from './ipc-guard.js';
import { PROVIDERS, anyKeySource } from './settings-model.js';
import { BACKGROUND } from './window.js';
import { tr } from './shell/strings.js';
import { revealWindow, focusWindow, testWebPreferences, muteContents, settingsOwner } from './test-mode.js';

export const SETTINGS_URL = 'hollow://shell/settings.html';

/**
 * @param {{
 *   electron: { BrowserWindow: any, ipcMain: any, shell: any, screen: any },
 *   preload: string,
 *   getMainWin: () => any,
 *   store: ReturnType<typeof import('./settings-store.js').createSettingsStore>,
 *   getLang: () => Promise<'en'|'zh'>,
 *   getKeySources: () => Record<string, 'saved'|'env'|'dotenv'|'none'>,   per provider
 *   onKeysChanged?: () => void,   the saved keys changed (the logger's redaction list)
 *   isGameInProgress: () => Promise<boolean>,
 *   testKey: (key: string) => Promise<object>,
 *   envKey: (provider: string) => string|null,
 *   applySettings: () => Promise<void>,   restarts the server and shows the title
 *   retry: () => Promise<void>,
 *   openLogs: () => void,
 *   quit: () => void,
 *   info: { version: string, mode: string, logsDir: string },
 *   logger: { info: Function, warn: Function, error: Function },
 *   testMode?: 'minimized'|null,  HL_TEST_WINDOW (test-mode.js)
 * }} o
 */
export function createShellWindows(o) {
  const { electron, preload, getMainWin, store, logger } = o;
  const { BrowserWindow, ipcMain } = electron;
  let settingsWin = null;

  function settingsHeight(parent) {
    try {
      const display = parent && !parent.isDestroyed() ? electron.screen.getDisplayMatching(parent.getBounds()) : electron.screen.getPrimaryDisplay();
      return Math.max(480, Math.min(860, display.workArea.height - 60));
    } catch {
      return 700;
    }
  }

  function markFirstRunDone() {
    try {
      if (!store.get().firstRunDone) store.update({ firstRunDone: true });
    } catch {
      /* logged by the store */
    }
  }

  async function openSettings() {
    if (settingsWin && !settingsWin.isDestroyed()) {
      focusWindow(settingsWin, o.testMode);
      return settingsWin;
    }
    const parent = getMainWin();
    const lang = await o.getLang();
    const win = new BrowserWindow({
      // Modal over the game window (a plain window in the test window mode, see test-mode.js)
      ...settingsOwner(parent, o.testMode),
      width: 680,
      // Three key blocks: taller than before, but never taller than the screen (the page scrolls then)
      height: settingsHeight(parent),
      useContentSize: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      backgroundColor: BACKGROUND,
      autoHideMenuBar: true,
      title: tr(lang, 'settings.title'),
      webPreferences: {
        preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        ...testWebPreferences(o.testMode),
      },
    });
    settingsWin = win;
    win.setMenu(null);
    win.on('page-title-updated', (e) => e.preventDefault());
    const wc = win.webContents;
    muteContents(wc, o.testMode);
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-redirect', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', (e) => e.preventDefault());
    // No zoom here either (Ctrl+wheel would break the fixed layout).
    wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
    wc.on('zoom-changed', () => wc.setZoomFactor(1));
    win.once('ready-to-show', () => revealWindow(win, o.testMode));
    win.on('closed', () => {
      if (settingsWin === win) settingsWin = null;
      markFirstRunDone();
      const main = getMainWin();
      if (main && !main.isDestroyed()) focusWindow(main, o.testMode);
    });
    await win.loadURL(SETTINGS_URL);
    return win;
  }

  function closeSettings() {
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
  }

  const handlers = {
    async getState() {
      const sources = o.getKeySources();
      return {
        lang: await o.getLang(),
        // Per provider: never a key, only whether one is saved, its last 4 characters and where the key in use comes
        // from; and the one fixed model it plays with (no model choice)
        providers: PROVIDERS.map((p) => ({
          id: p.id,
          name: p.name,
          modelName: p.modelName,
          keyEnv: p.keyEnv,
          hasKey: store.hasKey(p.id),
          keyLast4: store.keyLast4(p.id),
          sessionOnly: store.keySessionOnly(p.id),
          keySource: sources[p.id],
        })),
        anyKey: anyKeySource(sources),
        encryptionAvailable: store.encryptionAvailable,
        logsDir: o.info.logsDir,
        // The page shows the "saving ends the current game; Cancel keeps it" note when true
        gameInProgress: await o.isGameInProgress(),
        version: o.info.version,
        mode: o.info.mode,
      };
    },

    async testKey(_e, typed) {
      // Anthropic only (design.md "Three AI providers")
      const key = typeof typed === 'string' && typed.trim() ? typed : store.getKey('anthropic') || o.envKey('anthropic');
      if (!key) return { ok: false, status: 0, kind: 'nokey', message: 'no key' };
      const r = await o.testKey(key);
      logger.info(`key test: ${r.kind}${r.status ? ` (HTTP ${r.status})` : ''}`);
      return r;
    },

    async save(_e, req) {
      const p = parseSaveRequest(req);
      if (!p.ok) return { ok: false, error: p.error, provider: p.provider };
      const v = p.value;
      let changed = false;
      try {
        if (v.keys) {
          for (const [id, k] of Object.entries(v.keys)) if (k !== null || store.hasKey(id)) changed = true;
          store.setKeys(v.keys);
          o.onKeysChanged?.();
        }
        store.update({ firstRunDone: true });
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
      logger.info(`settings saved (${changed ? 'restarting the game server' : 'nothing to apply'}); keys saved: ${PROVIDERS.filter((x) => store.hasKey(x.id)).map((x) => x.id).join(', ') || 'none'}`);
      if (changed) {
        try {
          await o.applySettings();
        } catch (err) {
          logger.error(`applying settings: ${err?.message || err}`);
        }
      }
      setTimeout(closeSettings, 0);
      return { ok: true };
    },

    playOffline() {
      markFirstRunDone();
      setTimeout(closeSettings, 0);
    },

    close(e) {
      const w = BrowserWindow.fromWebContents(e.sender);
      if (w && w === settingsWin) setTimeout(closeSettings, 0);
    },

    async retry() {
      await o.retry();
    },

    openLogs() {
      o.openLogs();
    },

    quit() {
      o.quit();
    },
  };

  // The game page's one call (preload-shell.cjs window.hollowDesktop): open the key Settings. Main window only.
  ipcMain.handle('hollow-game:openSettings', async (event) => {
    const main = getMainWin();
    if (!isGameSender(event, main && !main.isDestroyed() ? main.webContents : null)) {
      logger.warn(`IPC hollow-game:openSettings refused: sender ${event?.senderFrame?.url || '?'}`);
      throw new Error('not allowed');
    }
    logger.info('settings opened from the game page');
    await openSettings();
  });

  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(`hollow:${name}`, async (event, ...args) => {
      if (!isShellSender(event)) {
        logger.warn(`IPC hollow:${name} refused: sender ${event?.senderFrame?.url || '?'}`);
        throw new Error('not allowed');
      }
      return fn(event, ...args);
    });
  }

  return {
    openSettings,
    closeSettings,
    get settingsWin() {
      return settingsWin && !settingsWin.isDestroyed() ? settingsWin : null;
    },
  };
}
