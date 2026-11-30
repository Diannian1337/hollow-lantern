// Preload for the shell's windows (CommonJS: sandboxed preloads cannot be ES modules).
// - hollow://shell pages (Settings, error page): window.hollowShell, the Settings and error page API.
// - hollow://game (the game page, main window only): window.hollowDesktop, a tiny bridge so the game can say
//   "Desktop" and open the key Settings. It carries no key and no state; the main process accepts its one call only
//   from the main window's top frame on hollow://game/ (ipc-guard.js isGameSender).
// Every other origin gets nothing. The main process rejects hollowShell IPC from any sender that is not a
// hollow://shell page anyway.
const { contextBridge, ipcRenderer } = require('electron');

const VERSION_ARG = '--hollow-desktop-version=';

if (location.origin === 'hollow://shell') {
  const call = (name, ...args) => ipcRenderer.invoke(`hollow:${name}`, ...args);
  contextBridge.exposeInMainWorld('hollowShell', {
    getState: () => call('getState'),
    /** @param {string} [key] a key typed in the field; omitted = the key already in use */
    testKey: (key) => call('testKey', typeof key === 'string' ? key : undefined),
    /** @param {{ keys?: Record<string, string|null> }} req  the keys are the only setting */
    save: (req) => call('save', req),
    playOffline: () => call('playOffline'),
    close: () => call('close'),
    retry: () => call('retry'),
    openLogs: () => call('openLogs'),
    quit: () => call('quit'),
  });
} else if (location.origin === 'hollow://game') {
  // The version comes in as a command-line switch of this renderer (webPreferences.additionalArguments, main window
  // only), because a sandboxed preload cannot ask the app. No switch = not the main window: no bridge.
  const arg = (process.argv || []).find((a) => typeof a === 'string' && a.startsWith(VERSION_ARG));
  if (arg) {
    const version = arg.slice(VERSION_ARG.length);
    contextBridge.exposeInMainWorld('hollowDesktop', {
      isDesktop: true,
      version,
      /** Opens the shell's Settings window (API keys). Resolves to true when it was opened or focused. */
      openSettings: () => ipcRenderer.invoke('hollow-game:openSettings').then(() => true, () => false),
    });
  }
}
