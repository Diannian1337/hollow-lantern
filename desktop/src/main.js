// Hollow Lantern desktop shell: lifecycle and wiring only (design.md "Sequences").
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, safeStorage, screen, session, shell, utilityProcess, Menu } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { resolvePaths } from './paths.js';
import { buildServerEnv } from './server-env.js';
import { createServerProcess } from './server-process.js';
import { utilityForker } from './forkers.js';
import { registerPrivileged, registerHandler, createHollowHandler } from './protocol.js';
import { loopbackFetch } from './loopback-fetch.js';
import { createAbortRegistry, attachWebRequest } from './request-aborts.js';
import { createMainWindow, GAME_URL } from './window.js';
import { currentGame, isGameInProgress, createEndingTracker, windowGameId } from './game-state.js';
import { getGameLang } from './lang.js';
import { resolveKeySources, anyKeySource, PROVIDERS } from './settings-model.js';
import { dotenvKeys } from './dotenv-probe.js';
import { createSettingsStore } from './settings-store.js';
import { createShellWindows } from './shell-windows.js';
import { testKey } from './anthropic-check.js';
import { createLogger } from './logger.js';
import { tr } from './shell/strings.js';
import { buildMenuTemplate, aboutText, aiProviders } from './menu.js';
import { testWindowMode, testCommandLineSwitches, bringToFront, muteContents, showMessageBox } from './test-mode.js';

// Must come before anything reads userData (the single-instance lock lives there): lets tests use a throwaway folder.
if (process.env.HL_USER_DATA) app.setPath('userData', path.resolve(process.env.HL_USER_DATA));

// HL_TEST_WINDOW=minimized (automated runs): windows open minimized and never take focus, no sound (test-mode.js).
const testMode = testWindowMode(process.env);
for (const sw of testCommandLineSwitches(testMode)) app.commandLine.appendSwitch(sw);

registerPrivileged(protocol);

const paths = resolvePaths({
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  desktopDir: app.getAppPath(),
  env: process.env,
});
const dev = paths.mode === 'source' || process.env.HL_DEBUG === '1';
const srcDir = path.join(app.getAppPath(), 'src');

// Logs next to the settings (userData/logs), also when HL_USER_DATA moved userData.
app.setAppLogsPath(path.join(app.getPath('userData'), 'logs'));
const logger = createLogger({ dir: app.getPath('logs'), echo: dev });

/** @type {ReturnType<typeof createSettingsStore>} created once the app is ready (safeStorage needs it) */
let store = null;

/** Where each provider's key comes from: saved > environment > lab/.env (source mode; booleans only). */
const keySources = () =>
  resolveKeySources({
    saved: Object.fromEntries(PROVIDERS.map((p) => [p.id, !!store?.hasKey(p.id)])),
    env: process.env,
    dotenv: paths.mode === 'source' ? dotenvKeys(paths.engineDir) : {},
    mode: paths.mode,
  });
const keySourcesText = () => Object.entries(keySources()).map(([id, s]) => `${id} ${s}`).join(', ');
const envKey = (id) => (process.env[PROVIDERS.find((p) => p.id === id)?.keyEnv] || '').trim() || null;
/** The exact key values in use (saved and from the environment), for the logger's redaction. */
const refreshSecrets = () => logger.setSecrets([...(store ? store.secretValues() : []), ...PROVIDERS.map((p) => envKey(p.id))]);

const server = createServerProcess({
  paths,
  getEnv: (port) => buildServerEnv({
    baseEnv: process.env,
    port,
    engineDir: paths.engineDir,
    mode: paths.mode,
    apiKeys: store.getKeys(),
  }),
  logger,
  fork: utilityForker(utilityProcess),
});

let mainWin = null;
let shellWins = null;
let lang = 'en'; // set from the OS locale when ready, then from the game page on every load
let serverStopped = false;
let firstRunChecked = false;
/** Games whose ending the page has fetched (seen in the hollow://game proxy): see game-state.js. */
const endings = createEndingTracker();

const errorUrl = (code, reason) => {
  const q = new URLSearchParams({ code, lang, reason: logger.redact(reason || '').slice(0, 500) });
  return `hollow://shell/error.html?${q}`;
};

const liveMain = () => (mainWin && !mainWin.isDestroyed() ? mainWin : null);
const refreshLang = async () => {
  lang = await getGameLang(liveMain(), app);
  return lang;
};
const gameInProgress = async () => {
  const w = liveMain();
  return isGameInProgress(await currentGame(w, server.port), { endingShown: endings.hasEnded(windowGameId(w)) });
};

async function confirmQuit(win) {
  await refreshLang();
  const { response } = await showMessageBox(dialog, win, {
    type: 'warning',
    title: tr(lang, 'dialog.quitGame.title'),
    message: tr(lang, 'dialog.quitGame.message'),
    detail: tr(lang, 'dialog.quitGame.detail'),
    buttons: [tr(lang, 'dialog.quitGame.quit'), tr(lang, 'dialog.quitGame.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  }, testMode, logger);
  return response === 0;
}

function showError(code, reason) {
  const w = liveMain();
  if (w) w.loadURL(errorUrl(code, reason)).catch(() => {});
}

async function showTitle() {
  const w = liveMain();
  if (w) await w.loadURL(GAME_URL).catch((err) => logger.warn(`loading the title: ${err?.message || err}`));
}

/** Settings saved, Try again: a fresh server with the current settings, then the title screen. */
async function restartAndShowTitle() {
  try {
    await server.restart();
    await showTitle();
  } catch (err) {
    showError(err.code || 'start', err.message);
  }
}

function openLogsFolder() {
  shell.openPath(app.getPath('logs')).then((e) => e && logger.warn(`open logs folder: ${e}`));
}

async function restartServerFromMenu() {
  const w = liveMain();
  if (w && (await gameInProgress())) {
    await refreshLang();
    const { response } = await showMessageBox(dialog, w, {
      type: 'warning',
      title: tr(lang, 'dialog.restart.title'),
      message: tr(lang, 'dialog.restart.message'),
      detail: tr(lang, 'dialog.restart.detail'),
      buttons: [tr(lang, 'dialog.restart.restart'), tr(lang, 'dialog.restart.cancel')],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }, testMode, logger);
    if (response !== 0) return;
  }
  logger.info('restart game server (menu)');
  await restartAndShowTitle();
}

async function showAbout() {
  await refreshLang();
  const st = server.status;
  const a = aboutText((k, v) => tr(lang, k, v), {
    version: app.getVersion(),
    providers: aiProviders(st),
    electron: process.versions.electron,
    node: process.versions.node,
  });
  const opts = { type: 'info', title: a.title, message: a.message, detail: a.detail, buttons: [tr(lang, 'about.ok')], noLink: true };
  const iconFile = path.join(app.getAppPath(), 'build', 'icon.png');
  if (fs.existsSync(iconFile)) opts.icon = iconFile;
  const w = liveMain();
  await showMessageBox(dialog, w, opts, testMode, logger);
}

/** The hidden menu in the current language (rebuilt on every game page load). */
function applyMenu() {
  const run = (fn) => () => Promise.resolve().then(fn).catch((err) => logger.error(`menu: ${err?.message || err}`));
  const tpl = buildMenuTemplate((k, v) => tr(lang, k, v), {
    settings: run(() => shellWins.openSettings()),
    restartServer: run(restartServerFromMenu),
    openLogs: run(openLogsFolder),
    quit: run(() => app.quit()),
    fullscreen: run(() => liveMain()?.setFullScreen(!liveMain().isFullScreen())),
    reload: run(() => liveMain()?.webContents.reload()),
    devtools: run(() => liveMain()?.webContents.toggleDevTools()),
    about: run(showAbout),
  }, { dev });
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

function createWindow() {
  const iconFile = path.join(app.getAppPath(), 'build', 'icon.png');
  const { win } = createMainWindow({
    electron: { BrowserWindow, screen, shell },
    stateFile: path.join(app.getPath('userData'), 'window-state.json'),
    icon: fs.existsSync(iconFile) ? iconFile : undefined,
    preload: path.join(srcDir, 'preload-shell.cjs'),
    version: app.getVersion(),
    dev,
    onSettings: () => shellWins.openSettings().catch((err) => logger.error(`settings window: ${err?.message || err}`)),
    onQuit: () => app.quit(),
    isGameInProgress: gameInProgress,
    confirmQuit,
    logger,
    testMode,
  });
  const wc = win.webContents;
  wc.on('did-finish-load', async () => {
    // The title's Exit calls window.close(), which Chromium allows only while the page is the window's only
    // history entry; loads after a restart would add entries.
    wc.navigationHistory.clear();
    await refreshLang();
    applyMenu();
    if (!wc.getURL().startsWith(GAME_URL)) return;
    // First run with no key from any source: offer Settings once, over the title.
    if (!firstRunChecked) {
      firstRunChecked = true;
      if (!anyKeySource(keySources()) && !store.get().firstRunDone) {
        logger.info('first run with no API key: opening Settings');
        shellWins.openSettings().catch((err) => logger.error(`settings window: ${err?.message || err}`));
      }
    }
  });
  wc.on('render-process-gone', (_e, d) => logger.error(`game page process gone: ${d.reason} (${d.exitCode})`));
  win.on('closed', () => {
    if (mainWin === win) mainWin = null;
  });
  return win;
}

async function startGame() {
  try {
    await server.start();
    await showTitle();
  } catch (err) {
    showError(err.code || 'start', err.message);
  }
}

server.on('ready', ({ restarted }) => {
  // After an automatic restart the old games are gone: back to the title.
  if (restarted) showTitle();
});
server.on('failed', ({ code, reason }) => {
  if (code === 'crash') showError('crash', reason);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const w = liveMain();
    if (!w) return;
    if (!bringToFront(w, testMode)) logger.info('second launch: test window mode, the window stays in the background');
  });

  app.userAgentFallback = `${app.userAgentFallback} HollowLanternDesktop/${app.getVersion()}`;
  app.setAppUserModelId('dev.kiroween.hollowlantern');

  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark';
    // app.getLocale() is empty before ready: the start-up language (error page, before the game page has set one).
    lang = String(app.getLocale() || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';


    store = createSettingsStore({ file: path.join(app.getPath('userData'), 'settings.json'), safeStorage, logger });
    refreshSecrets();

    // The page's dropped requests (a skipped voice line) close the proxy's request to the server too
    const aborts = createAbortRegistry();
    attachWebRequest(session.defaultSession.webRequest, aborts);
    registerHandler(
      protocol,
      createHollowHandler({
        getPort: () => server.port,
        paths,
        getLang: () => lang,
        // A new connection per request: reused keep-alive sockets get reset while the voices block the server
        fetch: loopbackFetch,
        onUnreachable: (err) => logger.warn(`proxy: game server unreachable (${err?.message || err}); state ${server.state}`),
        onGameRequest: (url, method) => endings.observe(url, method),
        requestSignal: (id) => aborts.signalFor(id),
      }),
    );
    // The game needs no device or browser permission.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen'));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');

    shellWins = createShellWindows({
      electron: { BrowserWindow, ipcMain, shell, screen },
      preload: path.join(srcDir, 'preload-shell.cjs'),
      getMainWin: liveMain,
      store,
      getLang: refreshLang,
      getKeySources: keySources,
      onKeysChanged: refreshSecrets,
      isGameInProgress: gameInProgress,
      testKey: (key) => testKey(key),
      envKey,
      applySettings: restartAndShowTitle,
      retry: restartAndShowTitle,
      openLogs: openLogsFolder,
      quit: () => app.quit(),
      info: {
        version: app.getVersion(),
        mode: paths.mode,
        logsDir: app.getPath('logs'),
      },
      logger,
      testMode,
    });

    logger.info(`Hollow Lantern ${app.getVersion()} (${paths.mode}); Electron ${process.versions.electron}, Node ${process.versions.node}, Chrome ${process.versions.chrome}; key sources: ${keySourcesText()}; encryption: ${store.encryptionAvailable ? 'available' : 'unavailable'}; log: ${logger.file}`);
    logger.info(`game-ui: ${paths.gameUiDir}; engine: ${paths.engineDir}`);
    if (testMode) logger.info('test window mode (HL_TEST_WINDOW=minimized): windows minimized and never focused, audio muted, message boxes answered with Cancel');
    // Our own menu replaces Electron's default one (with its zoom and DevTools accelerators).
    applyMenu();
    mainWin = createWindow();
    startGame();
  });

  app.on('window-all-closed', () => app.quit());
  // Test mode: every page the app makes is muted (devtools included), on top of --mute-audio
  app.on('web-contents-created', (_e, wc) => muteContents(wc, testMode));

  // Quit: make sure the game server is gone (graceful, killed after 3 s) before the app exits.
  app.on('will-quit', (e) => {
    if (serverStopped) return;
    e.preventDefault();
    const hard = setTimeout(() => app.exit(0), 5000);
    server.stop().finally(() => {
      clearTimeout(hard);
      serverStopped = true;
      logger.info('game server stopped; quitting');
      app.quit();
    });
  });
}
