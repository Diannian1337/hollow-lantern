# Design Document: Hollow Lantern desktop app

## Overview

The desktop app is an **Electron shell** in `desktop/` that:

1. starts the unmodified game server (`game-ui/server.js`, which imports the engine from `lab/`) in a child process
   on a free localhost port,
2. shows the unmodified game page in a 16:9 game window through a private `hollow://` scheme,
3. adds what a desktop game needs and a browser tab cannot give: an API-key settings window with OS encryption,
   fullscreen and remembered window state, crash recovery, logs, a clean quit, and one portable Windows exe.

No game logic moves. `game-ui/` and `lab/` remain the single source of truth, so every feature the web demo has
(claims, the time rewind, effort setting, zh/en, look-ahead prefetch, Retry on API failure, ...) is in the desktop
app by construction, including features other agents add later.

### Why Electron (and not Tauri or a browser launcher)

| | Electron | Tauri 2 | "Open the browser" launcher |
|---|---|---|---|
| Runs `server.js` as-is | **Yes**: Electron ships Node; ESM, top-level `await`, `node:http` and `@anthropic-ai/sdk` work unchanged | No Node inside: needs a separately bundled Node binary as a sidecar, per platform | Needs Node installed on the player's PC |
| Rendering | Same Chromium the game was built and tested in | WebView2 (Edge) on Windows: close, but not identical | Whatever browser the player has |
| Toolchain on the user's Windows PC | `npm install` only | Rust + MSVC build tools + sidecar packaging | none, but no real app |
| Desktop features (fullscreen, safeStorage, single instance, installer) | Built in (`BrowserWindow`, `safeStorage`, electron-builder NSIS/portable) | Built in | No |
| Size | ~100 MB installer | ~10 MB + Node sidecar (~40 MB) | n/a |

The deadline is Dec 4 and two other agents are still changing the game. Electron is the only option that runs the
current game with zero changes and zero porting risk. The size cost is acceptable for a game.

### Versions
- Electron: the latest stable release at implementation time (check `npm view electron version`; 42 or newer).
  Pin the exact version in `package.json`. Its bundled Node must be 20 or newer (`process.versions.node`).
- electron-builder: latest stable, pinned.
- Tests: Node's built-in `node:test`; `@playwright/test` (pinned) for the Electron end-to-end test only.
- No other runtime dependencies.

## Architecture

```
┌──────────────────────────── Electron app (desktop/) ────────────────────────────┐
│ Main process (ESM)                                                               │
│  main.js ── lifecycle, single-instance, quit                                     │
│   ├─ settings-store.js  userData/settings.json (+ safeStorage for the key)       │
│   ├─ server-process.js  fork/monitor/restart the game server  ──────────────┐    │
│   ├─ protocol.js        hollow://game/* → proxy, hollow://shell/* → files    │    │
│   ├─ window.js          main window, 16:9, fullscreen, shortcuts, close guard│    │
│   ├─ shell-windows.js   settings window, error page, IPC (sender-checked)    │    │
│   ├─ menu.js            hidden menu (Alt), About                             │    │
│   └─ logger.js          userData/logs/desktop.log (rotating, redacted)       │    │
│                                                                              │    │
│ Renderer: main window  hollow://game/  = game-ui/public (hollowDesktop only) │    │
│ Renderer: shell pages  hollow://shell/ = desktop/src/shell (narrow preload)  │    │
└──────────────────────────────────────────────────────────────────────────────┼────┘
                                                                               │ fork, env:
                                                                               ▼ GAME_UI_PORT, ENGINE_DIR,
┌────────── game server process (unchanged code) ──────────┐  GAME_UI_LOGS, ANTHROPIC_API_KEY?,
│ game-ui/server.js  → 127.0.0.1:<port>                     │  ANTHROPIC_MODEL
│   imports lab/src/engine.js, roles.js, llm.js, env.js     │
│   reads lab/prompts/* on every call                       │──── HTTPS ───▶ api.anthropic.com
└───────────────────────────────────────────────────────────┘
```

### Process model
- The game server runs in its own process, not inside the main process: a hung or crashed engine cannot freeze the
  window; a new API key or model needs a fresh process anyway (`lab/src/llm.js` caches its client and reads the
  environment once); and the server can be restarted without restarting the app.
- Primary: `utilityProcess.fork(serverEntry, [], { cwd: gameUiDir, env, stdio: 'pipe', serviceName: 'Hollow Lantern game server' })`.
- **Spike first (task 3.1):** confirm that this Electron version runs an ES-module entry with top-level `await` in a
  utility process. If it does not, use the fallback: `child_process.fork(serverEntry, [], { execPath: process.execPath,
  env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, cwd: gameUiDir, stdio: 'pipe' })`, and do not disable the
  `RunAsNode` fuse when packaging. Both expose the same small interface (below), so nothing else changes.
- The child inherits `process.env` (proxy variables and the like), then the shell's own variables are laid over it.

### The `hollow://` scheme
`protocol.registerSchemesAsPrivileged([{ scheme: 'hollow', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])`
before `app.whenReady()`, then `protocol.handle('hollow', handler)` on the default session.

- `hollow://game/<path>?<query>` → proxied to `http://127.0.0.1:<port>/<path>?<query>`.
  - Uses the main process's Node `fetch` (undici), not `net.fetch`: Node's fetch ignores the OS proxy, so a system
    proxy (common on the user's network) can never catch localhost traffic.
    **Amendment (2026-11-29, Requirement 13.4):** the proxy now uses `src/loopback-fetch.js` (`node:http`,
    `agent: false`, a new loopback connection per request; no OS proxy either). The character voices block the
    game server's event loop for seconds per clip, and undici's reused keep-alive sockets were then reset by the
    server's 5 s keep-alive timer (ECONNRESET, a 502 for the page). (Since game-ui's voice worker, NOTES item 13,
    the server no longer blocks; the loopback fetch stays.)
  - **Amendment (2026-11-29, task 21): the page's aborts.** Electron 45 never fires the `signal` of the Request that
    `protocol.handle` gets when the page aborts its fetch, so a voice line the page dropped was still made by the
    server. `src/request-aborts.js` uses the default session's `webRequest` on `hollow://game/*` only:
    `onBeforeSendHeaders` tags each request with its id (`x-hollow-request-id`), the handler reads and removes that
    header and passes the matching signal to the upstream fetch, `onErrorOccurred` (e.g. `net::ERR_ABORTED`) aborts
    it, `onCompleted` forgets it. An aborted upstream request answers an empty 204 that nobody reads.
  - Request: same method and headers minus hop-by-hop ones (`host`, `connection`, `content-length`, `keep-alive`,
    `transfer-encoding`); body read with `await req.arrayBuffer()` for non-GET/HEAD (bodies are small JSON).
  - Response: status, headers and body streamed through. `POST /api/games/:id/advance` can wait up to 90 s; the proxy
    sets no shorter timeout.
  - If the server is unreachable: `502` with `{ "error": <localized "The game server is restarting..."> }`, which
    the page already shows as an error.
- `hollow://shell/<file>` → files from `desktop/src/shell/` (settings, error page, their JS/CSS, `strings.js`).
  Paths are normalized and must stay inside that folder; anything else is 404.
- `hollow://shell/game-fonts/<file>` → read-only from `<gameUiDir>/public/assets/fonts/` and
  `<gameUiDir>/public/css/fonts-zh.css`, so shell pages can use the game's bundled fonts without copying them.
- Why a scheme instead of loading `http://127.0.0.1:<port>` directly: `localStorage` is per origin, and an origin
  includes the port. A stable `hollow://game` origin keeps the game's settings (`hl-settings`: language, effort, crew
  size, ...) and the opening's loop counter (`hl-loop`) across launches while the port changes freely.
  It also lets the shell show its own error page when the server is down.
- The game page uses only relative URLs (`/api/...`, `css/...`, `assets/...`), so it works under the new origin
  without changes. The URL hash (`#<gameId>`) works as in the browser (reload = resume).

## Components and interfaces

All files are in `desktop/`. Modules marked *pure* do not import `electron` and are unit-tested with `node --test`.

| File | Kind | Responsibility |
|---|---|---|
| `package.json` | | `"type": "module"`, `"main": "src/main.js"`, scripts (below), pinned versions |
| `src/main.js` | main | lifecycle and wiring only |
| `src/paths.js` | pure | `resolvePaths({ isPackaged, resourcesPath, desktopDir, env })` → `{ gameUiDir, engineDir, serverEntry, shellDir, fontsDir, mode: 'source' \| 'packaged' }`. Source: `../game-ui`, `../lab` (overrides `HL_GAME_UI_DIR`, `HL_ENGINE_DIR`). Packaged: `<resources>/game/game-ui`, `<resources>/game/lab` |
| `src/ports.js` | pure | `findFreePort(host = '127.0.0.1')` (listen on 0, read the port, close) |
| `src/server-process.js` | main | `createServerProcess({ paths, getEnv, logger, fork })` → `{ start(), stop(), restart(), port, state, on('exit' \| 'ready' \| 'failed') }` |
| `src/server-env.js` | pure | `buildServerEnv({ baseEnv, port, engineDir, settings, mode })` → env object (see "Environment") |
| `src/readiness.js` | pure | `waitForServer(url, { timeoutMs: 20000, intervalMs: 150, fetch })` → resolves with `/api/status` JSON or rejects with a reason |
| `src/restart-policy.js` | pure | decides after an unexpected exit: `'restart'` (first time, or more than 60 s since the last restart) or `'fail'` |
| `src/urlmap.js` | pure | `toServerUrl(hollowUrl, port)`, `shellFilePath(hollowUrl, shellDir)` (null when outside), `fontFilePath(...)`, `stripHopByHop(headers)` |
| `src/protocol.js` | main | registers the scheme and the handler, using `urlmap.js` and the current port |
| `src/bounds.js` | pure | `initialContentSize(workArea)` (largest 16:9 within 85%, max 1600×900, min 960×540); `restoreBounds(saved, displays, primary)` (saved if visible, else centered default) |
| `src/window-state.js` | main | load/save `userData/window-state.json` `{ bounds, maximized, fullscreen }` |
| `src/window.js` | main | creates the main window (options below), shortcuts, navigation lock, close guard |
| `src/game-state.js` | pure + main | `isGameInProgress(view, { endingShown })` (pure: a pending choice or not done; a done game only once its ending was fetched, see "Amendment (fixed models, in-game note)"); `createEndingTracker()`; `currentGame(win, port)` reads `location.hash` from the page and asks `GET /api/games/:id` |
| `src/lang.js` | main | `getGameLang(win)` → `'en' \| 'zh'` from `document.documentElement.dataset.lang` of the game page (via `executeJavaScript`, 500 ms timeout), else `app.getLocale()` starting with `zh`, else `en` |
| `src/shell/strings.js` | pure (ES module, also loaded by shell pages) | `{ en: {...}, zh: {...} }` with the same keys; `tr(lang, key, vars)` |
| `src/settings-model.js` | pure | defaults, `parseSettings(json)`, `PROVIDERS` (fixed models), `resolveKeySource({ saved, env, dotenvHasKey, mode })` → `'saved' \| 'env' \| 'dotenv' \| 'none'` |
| `src/settings-store.js` | main | `createSettingsStore({ file, safeStorage })` → `get()`, `getKey()` (decrypted, main process only), `setKey(key \| null)`, `update(patch)`, `encryptionAvailable` |
| `src/anthropic-check.js` | pure | `testKey(key, { fetch })` → `GET https://api.anthropic.com/v1/models` with `x-api-key` and `anthropic-version: 2023-06-01` → `{ ok, status, kind: 'valid' \| 'rejected' \| 'unreachable', message }` |
| `src/dotenv-probe.js` | pure | `dotenvHasKey(labDir)`: true when `lab/.env` has a non-empty `ANTHROPIC_API_KEY` line. Reads the file, returns only a boolean, never keeps or logs the value. Source mode only |
| `src/shell-windows.js` | main | settings window, error page navigation, `ipcMain.handle` registrations with the sender check |
| `src/preload-shell.cjs` | preload (CommonJS) | exposes `window.hollowShell` only when `location.origin === 'hollow://shell'`, and `window.hollowDesktop` (see "Game page desktop bridge") only on `hollow://game` with the `--hollow-desktop-version` switch (main window only) |
| `src/menu.js` | main | `buildMenuTemplate(strings, handlers, { dev })` (pure part) + apply |
| `src/logger.js` | main | rotating `desktop.log` (1 MB × 2) in `app.getPath('logs')`; `redact.js` applied to every line |
| `src/redact.js` | pure | replaces `sk-ant-[A-Za-z0-9_-]{8,}` and `x-api-key: ...` values with `[redacted]` |
| `src/shell/settings.html`, `settings.js`, `shell.css` | shell page | the Settings window |
| `src/shell/error.html`, `error.js` | shell page | the error page shown in the main window |
| `scripts/stage-game.mjs` | build | copies the allow-listed game files to `build/game/` (see "Packaging") |
| `scripts/verify-package.mjs` | build | checks `dist/win-unpacked` after electron-builder |
| `scripts/make-icon.mjs` | build | makes `build/icon.png` (512×512) from `../art/portraits_v1/player.png` with Electron's `nativeImage` if no icon exists yet |
| `electron-builder.yml` | build | packaging config |
| `test/*.test.mjs` | test | unit tests (`npm test`); fixture trees are created in temp folders at run time, not stored under `test/` |
| `contract/server.contract.mjs` | test | the contract test (`npm run test:contract`) |
| `e2e/app.spec.mjs` | test | Playwright Electron test (`npm run test:e2e`) |
| `README.md`, `NOTES-for-game-ui.md` | docs | |

### Scripts (`desktop/package.json`)
| Script | Does |
|---|---|
| `start` | `electron .` (source mode, live `../game-ui` and `../lab`) |
| `test` | `node --test "test/**/*.test.mjs"` (unit tests only; Node's own glob, so it works in `cmd.exe`; needs Node 21+ on PATH) |
| `test:contract` | `node --test contract/server.contract.mjs` (kept outside `test/`, because Node's default test patterns match every file under a `test/` folder) |
| `test:e2e` | `playwright test e2e` |
| `icon` | `electron scripts/make-icon.mjs` |
| `stage` | `node scripts/stage-game.mjs` |
| `dist` | `npm run stage && electron-builder --win && node scripts/verify-package.mjs` |

### Main window options
```js
new BrowserWindow({
  useContentSize: true, width, height, minWidth: 960, minHeight: 540,   // from bounds.js
  backgroundColor: '#07061a', show: false, autoHideMenuBar: true, title: 'Hollow Lantern', icon,
  webPreferences: {
    contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
    backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', spellcheck: false,
  },
});
win.setAspectRatio(16 / 9);
win.once('ready-to-show', () => win.show());
win.webContents.setVisualZoomLevelLimits(1, 1);
```
- Zoom lock: in `before-input-event`, swallow Ctrl+`=`/`+`/`-`/`0`; also reset `zoomFactor` to 1 on `zoom-changed`.
- Shortcuts in `before-input-event` (so they work with the menu bar hidden): F11 and Alt+Enter → toggle fullscreen;
  Ctrl+Comma → Settings; Ctrl+R → reload; Ctrl+Q → quit; Ctrl+Shift+I → DevTools (source mode or `HL_DEBUG=1` only).
  Never intercept Space, Enter, Ctrl alone, A, L, Tab, Esc or Ctrl+Enter (the game's keys).
- `nativeTheme.themeSource = 'dark'` (dark title bar on Windows 11). `app.setAppUserModelId('dev.kiroween.hollowlantern')`.
- `app.userAgentFallback` gets ` HollowLanternDesktop/<version>` appended (lets game-ui detect the desktop later; see notes).
- Navigation lock: `will-navigate` and `will-redirect` allow only `hollow://game/*` and `hollow://shell/*`;
  `setWindowOpenHandler` returns `{ action: 'deny' }` and opens `https:` URLs with `shell.openExternal`.
- **Exit on the title screen** calls `window.close()` in the page (`game-ui/public/js/main.js`). In Electron that
  closes the window; `window-all-closed` then quits. Verify this in task 5; if it does not close, handle it in the
  shell (for example via the `close` request the page triggers) and record it in `NOTES-for-game-ui.md`.
- Close guard: on `close`, if `currentGame()` says a game is in progress and the player has not confirmed yet,
  `preventDefault()` and show a native `dialog.showMessageBox` (localized: "Quit and lose the current game?").
  Skip the guard when the OS is ending the session.

### Environment passed to the game server (`server-env.js`)
| Variable | Value |
|---|---|
| (inherited) | everything in `process.env` |
| `GAME_UI_PORT` | the free port |
| `ENGINE_DIR` | absolute `engineDir` |
| `GAME_UI_LOGS` | `'0'` unless Settings → Save game logs is on (source mode default: on) |
| `ANTHROPIC_API_KEY` | the saved key, only if one is saved. **If none is saved, do not set or blank it**: an empty value would make `lab/src/env.js` fill it from `lab/.env`, which is right in source mode, and in packaged mode there is no `.env` |
| `ANTHROPIC_MODEL` | the Settings model, only when it differs from the default `claude-haiku-5-5` or the user chose it explicitly |
| `ELECTRON_RUN_AS_NODE` | `'1'` only for the `child_process.fork` fallback |

Never log the env object; log only variable names and the port.

### Settings window
- Modal child of the main window, about 640×600, not resizable, `hollow://shell/settings.html`, preload
  `preload-shell.cjs`, same security options, `backgroundColor` matching the game.
- Look: the game's palette (deep purple, pumpkin-orange accent), the game's fonts via `hollow://shell/game-fonts/`.
- Content: key field (password type; placeholder shows "saved key ····abcd" when one is saved, or where the current
  key comes from: environment / `lab/.env`), Test key, Clear key; Model (radio list from `MODELS` with notes); Save
  game logs (checkbox, with the logs folder path); "Play offline (Mock)" (closes with no key, marks first run done);
  Save; Cancel. When a game is in progress, a warning line above Save: "Saving restarts the game server; the current
  game will end."
- Text from `strings.js` in the game's language; `<html lang>` set to match.
- `window.hollowShell` (preload) API, every call answered by `ipcMain.handle` after checking
  `event.senderFrame.url.startsWith('hollow://shell/')`:
  - `getState()` → `{ lang, hasKey, keyLast4, keySource, encryptionAvailable, model, models, saveLogs, logsDir, gameInProgress, version, mode }`
  - `testKey(key?)` → result of `anthropic-check.js` (without `key`: the saved key, decrypted in the main process)
  - `save({ apiKey, model, saveLogs })` (`apiKey`: string = new key, `null` = clear, omitted = keep) → `{ ok, error? }`;
    on success the main process restarts the server and loads `hollow://game/` (no hash) in the main window
  - `playOffline()`, `close()`, `retry()` (error page), `openLogs()`, `quit()`

### Game page desktop bridge (Requirement 11, added 2026-11-28)
- `preload-shell.cjs` on `hollow://game`, when the renderer has the switch `--hollow-desktop-version=<v>`
  (`webPreferences.additionalArguments` of the main window only; `window.js` `desktopBridgeArgs` passes only a plain
  version string): `contextBridge.exposeInMainWorld('hollowDesktop', { isDesktop: true, version, openSettings })`.
  A sandboxed preload cannot ask the app for its version, hence the switch (`process.argv` is available there).
- `openSettings()` → `ipcRenderer.invoke('hollow-game:openSettings')`, resolved to `true`/`false`. The handler in
  `shell-windows.js` runs `openSettings()` (focuses the window when it is already open) only if
  `ipc-guard.js` `isGameSender(event, mainWin.webContents)`: the sender is the main window's webContents and the
  frame is its top frame on `hollow://game/`. Otherwise it throws and logs.
- No key, setting or state crosses the bridge. The window keeps every security option of "Main window options".
- game-ui (exception approved by the project owner; lines listed in `desktop/NOTES-for-game-ui.md` item 11) uses it
  only when it exists: title footer `title.verDesktop` ("Version {v} · Desktop" / "版本 {v} · 桌面版", "0.1.0" shown
  as "0.1"), a clickable "AI:" line with the tooltip `title.aiHint`, and an `opt.apiKeys` button in a row under
  Options → Game → AI. The AI choice still goes through `menus.js` `effectiveProvider`.
- After Save the shell restarts the server and loads `hollow://game/`; the page's `boot()` fetches `/api/status`
  again, so the "AI:" line names the new AI with no extra code. The first-run window is unchanged.

### Settings model (`userData/settings.json`)
```json
{
  "version": 1,
  "model": "claude-haiku-5-5",
  "saveLogs": false,
  "apiKeyEnc": "<base64 of safeStorage.encryptString(key)>",
  "firstRunDone": true
}
```
`MODELS`:
| id | Label | Note |
|---|---|---|
| `claude-haiku-5-5` | Claude Haiku 5.5 (recommended) | Fast and cheap. The game is tuned for it. |
| `claude-sonnet-5-5` | Claude Sonnet 5.5 | Slower, several times the cost. |
| `claude-opus-5-5` | Claude Opus 5.5 | Slowest and most expensive; for curiosity. |

A missing or corrupt file means defaults (and the corrupt file is renamed `settings.bad.json`). If `safeStorage`
cannot encrypt, the key is kept in memory for this session only, and the Settings window says so.

### Window state (`userData/window-state.json`)
`{ "bounds": { "x", "y", "width", "height" }, "maximized": false, "fullscreen": false }` (content bounds). Saved on
`close` (before the guard resolves) and debounced on `resize`/`move`.

## Sequences

**Start-up**
1. Register the `hollow` scheme as privileged. `requestSingleInstanceLock()`; if not obtained, quit (the first
   instance focuses its window on `second-instance`).
2. `whenReady` → logger → settings store → paths → `protocol.handle`.
3. Start the game server: free port → fork with env → pipe stdout/stderr to the logger → `waitForServer`.
   On `EADDRINUSE` in stderr, try a new port (3 attempts).
4. Create the main window at `hollow://game/`. On failure: load `hollow://shell/error.html?code=start`.
5. First run: if `keySource === 'none'` and not `firstRunDone`, open the Settings window after the page has loaded.

**Save settings** → write settings → `server.restart()` → main window `loadURL('hollow://game/')` → close Settings.

**Unexpected server exit** → logger records code and the last stderr lines → `restart-policy` → restart and reload
the title, or show the error page (`code=crash`, with Try again / Open logs folder / Quit).

**Quit** → close guard (if a game is in progress) → save window state → `server.stop()` (SIGTERM, then kill after
3 s) → `app.quit()`. `before-quit` and `will-quit` both make sure the child is gone.

## Packaging

### Staging (`scripts/stage-game.mjs`)
`stageGame({ gameUiDir, labDir, outDir })`, called with the source folders and `desktop/build/game`:
1. Empty `outDir`.
2. Copy by **allow-list**:
   - `game-ui/`: `server.js`, `package.json` (it carries `"type": "module"`), `server/**`, `public/**`.
   - `lab/`: `package.json`, `src/**`, `prompts/**`, `node_modules/**`.
     The lab has only production dependencies today; if `lab/package.json` ever gains `devDependencies`, run
     `npm ci --omit=dev` in the staged copy instead of copying `node_modules`.
3. Deny everywhere: `.env*`, `logs/`, `*.log`, `.git*`, `tools/`, `README.md`, `lab/public/`, `lab/server.js`,
   `lab/backup*`, `game-ui/SYNC-*.txt`.
4. Image pruning: skip `X.png`, `X.jpg` or `X.jpeg` when `X.webp` exists in the same folder (the server's asset
   manifest always picks the webp). The portraits' PNG sources are large and never served.
5. Secret scan over every staged text file (`.js .mjs .cjs .json .md .css .html .txt`): fail on
   `/sk-ant-[a-z0-9]+-[A-Za-z0-9_-]{40,}/`, or on any file named `.env`.
6. Check that `@anthropic-ai/sdk` resolves from the staged `lab/src/llm.js` (`createRequire(...).resolve`).
7. Write `outDir/MANIFEST.json` (file list, sizes, total) and print the total size.

### `electron-builder.yml`
```yaml
appId: dev.kiroween.hollowlantern
productName: Hollow Lantern
directories: { output: dist, buildResources: build }
files: ["src/**/*", "package.json"]
extraResources:
  - from: build/game
    to: game
    filter: ["**/*"]
asar: true
win:
  icon: build/icon.png
  target:
    - { target: portable, arch: [x64] }
portable:
  artifactName: HollowLantern-${version}-portable.exe
```
The game files sit outside the asar (as real files under `resources/game/`), so the game server imports them as
ordinary ES modules and the engine reads `prompts/` from disk as it does today.

**Amendment (portable start-up fix).** The portable exe took about a minute to unpack with no window, and a second
double-click rewrote the fixed `%TEMP%` unpack folder under the first copy (the server crashed with
`ERR_MODULE_NOT_FOUND`). The build now adds: `portable.splashImage: build/splash.bmp` (made by `npm run splash`),
`portable.unpackDirName: true` (a per-launch folder, `%TEMP%\nsXXXX.tmp\app`; the single-instance lock ends the
second copy), and (until 2026-11-28) a zip target. Details and measurements: `desktop/README.md` ("Portable unpack
folder").

**Amendment (portable only, 2026-11-28).** The app ships as **one portable exe**. The NSIS installer and the zip
targets are removed (and the `nsis:` section and `win.artifactName` with them). `npm run dist` ends with
`scripts/tidy-dist.mjs`, which deletes everything in `dist/` except `HollowLantern-${version}-portable.exe` and
`win-unpacked/` (electron-builder makes it on the way; verify-package checks it): `builder-debug.yml`, the
`.icon-ico` cache and old installers, blockmaps or zips. `test/packaging.test.mjs` checks that `portable` is the only
target and the tidy rule.

**Amendment (voices, start-up, 2026-11-29; Requirement 13).** Staging also copies `game-ui/node_modules` (the voice
packages, placed by hand with Windows x64 binaries only; never `npm install` there), skips other onnxruntime
platforms and `DirectML.dll` (CPU only), and fails when the voice packages do not resolve from the staged
`server/voice/index.js` or a native file is missing. `portable.useZip: true`: NSIS unpacks the files itself into the
per-launch folder (one write per file) instead of writing a 7z archive to `%TEMP%`, extracting it into a second
folder and copying that again; cold start to "game server ready" 6 to 9 s instead of 22 to 30 s, for a 251 MB exe
instead of 202 MB. verify-package also requires the model and the runtime, compares every packed game file with the
staged one by MD5 and warns above 300 MB. `tidy-dist.mjs` removes `win-unpacked/` too: only the exe remains.

### `scripts/verify-package.mjs`
After the build, in `dist/win-unpacked/resources/game/`: `game-ui/server.js`, `lab/src/engine.js`,
`lab/prompts/rules.md` and `lab/node_modules/@anthropic-ai/sdk/package.json` exist (electron-builder has been known to
drop `node_modules` from extra resources; if it does, fix the filter or copy it in an `afterPack` hook); no `.env`;
the secret scan passes; the portable exe exists and starts with `MZ`; print its size (target: under 200 MB).

### Electron download on the user's network
If `npm install` cannot download Electron, set in `desktop/.npmrc`:
`electron_mirror=https://npmmirror.com/mirrors/electron/` and
`electron_builder_binaries_mirror=https://npmmirror.com/mirrors/electron-builder-binaries/`. Only if needed.

## Contract with game-ui (what the shell relies on)
| The shell relies on | Where |
|---|---|
| `game-ui/server.js` is the entry, ESM, and starts listening on import | `game-ui/server.js` |
| `GAME_UI_PORT`, `ENGINE_DIR`, `GAME_UI_LOGS` env vars; listens on `127.0.0.1` | `game-ui/server.js` |
| `GET /api/status` → `{ model, hasKey }` once ready | `game-ui/server.js` |
| `GET /api/games/:id` → `{ game: { done, waiting, ... } }` | `game-ui/server.js`, `server/view.js` |
| The page uses relative URLs and stores settings in `localStorage` | `game-ui/public/js/api.js`, `store.js`, `opening.js` |
| `document.documentElement.dataset.lang` is the UI language | `game-ui/public/js/i18n.js` |
| Title → Exit calls `window.close()` | `game-ui/public/js/main.js` |
| Fonts in `public/assets/fonts/`, `public/css/fonts-zh.css` | `game-ui/public/` |
| `lab/src/env.js` does not override non-empty env values | `lab/src/env.js` |

`npm run test:contract` checks the API rows on every run, so drift caused by other agents shows up as a failing test,
not as a broken app.

## Language of shell text
`strings.js` holds every shell string in `en` and `zh` with identical keys (a unit test enforces it). The language
is read from the game page each time a shell window, dialog or the menu is built, and on every `did-finish-load` of
the game page (the menu is rebuilt then). zh terms match the game's tables (`game-ui/public/js/lang/zh.js`).

## Error handling
| Situation | Behavior |
|---|---|
| Server does not answer in 20 s | error page `code=start` (Try again, Open logs folder, Quit) |
| Port taken (`EADDRINUSE`) | new free port, up to 3 tries, then error page |
| Server exits unexpectedly | restart once and reload the title; a second exit within 60 s → error page `code=crash` |
| Proxy cannot reach the server | `502 { error }` to the page (the page shows its own error), the shell checks the process |
| Anthropic unreachable mid-game | unchanged game behavior: the game server answers 503 and the page shows Retry |
| Corrupt `settings.json` | renamed to `settings.bad.json`, defaults used, logged |
| `safeStorage` unavailable | session-only key, shown in Settings |
| Saved window bounds off-screen | default size centered on the primary display |

## Testing strategy
- **Unit (`npm test`)**, pure modules only, written before the code they test: `paths`, `ports`, `server-env`
  (no blank `ANTHROPIC_API_KEY`; key only when saved; logs flag), `readiness` (fake fetch), `restart-policy`,
  `urlmap` (mapping, query strings, traversal such as `hollow://shell/../main.js` and encoded `%2e%2e` rejected),
  `bounds` (small laptops, 4K, multi-monitor, off-screen), `game-state`, `settings-model` (defaults, corrupt input,
  key-source precedence), `settings-store` with a fake `safeStorage`, `anthropic-check` with a fake fetch
  (200/401/403/network error), `redact`, `strings` (same keys in en and zh, no empty values), `stage-game` on a
  fixture tree in a temp folder (allow-list, deny-list, webp-over-png, secret scan, `.env` refusal).
- **Contract (`npm run test:contract`, `contract/server.contract.mjs`)**: forks the real `game-ui/server.js` with plain Node exactly as
  `server-env.js` would configure it (free port, `ENGINE_DIR`, `GAME_UI_LOGS=0`), waits with `readiness.js`, then:
  `/api/status` shape; `/` serves HTML that loads `js/main.js`; `/api/assets` lists portraits; `POST /api/games`
  `{ mode: 'auto', provider: 'mock', players: 8 }` → a game id; a few `advance` calls return new entries; stops the
  process. Uses only Mock games, so no API key or network is needed.
- **End-to-end (`npm run test:e2e`)**: Playwright `_electron.launch({ args: ['.'], env: { ...process.env, HL_USER_DATA: <tmp> } })`
  (`main.js` honors `HL_USER_DATA` by calling `app.setPath('userData', ...)` before ready). Seed the page's
  `localStorage` `hl-settings` with `{ "provider": "mock" }` and reload, then: the title screen renders
  (`.title-screen2`); the content size is 16:9; F11 toggles fullscreen; Watch starts a game and `#dialogue` gets text
  within 30 s; the window closes from the title's Exit. If this Playwright version cannot drive this Electron version,
  record that in the README and keep the manual checklist.
- **Manual checklist (README)**: first run without a key → Settings opens; paste a key → Test → Save → title shows
  Claude; play a real game in English and in Chinese (claims, a confrontation, a private talk, a death and a rewind);
  F11; resize; restart and confirm the settings and window are remembered; kill the server process in Task Manager
  → auto-restart; the portable exe on the PC.
- **Test window mode (2026-11-29, task 22).** The owner works on the build PC while tests run. Every automated
  launch sets `HL_TEST_WINDOW=minimized` (`src/test-mode.js`): windows are revealed with `showInactive()` then
  `minimize()` and never focused, Settings is a plain window instead of modal, message boxes are answered with
  Cancel without being shown, a second launch does not raise the first window, every web contents is muted and
  unthrottled, and Chromium gets `--mute-audio` and `--disable-frame-rate-limit`. Launch scripts run beside
  `scripts/test-guard.ps1` (Volume Mixer mute by process, foreground watch) and start the portable exe through
  `scripts/launch-background.ps1` (minimized, inactive, foreground locked while it starts). Without the variable
  nothing changes. Details and measurements: README "Test window mode".

## Kiro hooks
Created in `.kiro/hooks/desktop-tests.json` (v1 format, checked against https://kiro.dev/docs/hooks.md and
https://kiro.dev/docs/ide/whats-new-v1/hooks.md; the IDE 1.0+ and Kiro CLI 3.x read the same files):
- `PostFileSave` and `PostFileCreate` with the matcher
  `(^|[\\/])desktop[\\/](src|scripts|test)[\\/].*\.(m?js|cjs|html|css)$` (a regex against the file path, written so it
  matches relative or absolute paths with either separator) run `node --test "desktop/test/**/*.test.mjs"`.
- `PostTaskExec` (after any spec task) runs `node --test desktop/contract/server.contract.mjs`.

The commands call `node` directly instead of `npm --prefix desktop ...`, because Windows PowerShell may block
`npm.ps1` ("running scripts is disabled") and the hook's shell is not known. File triggers fire only for files the
agent changes, not for saves made by hand in the editor. Hooks are loaded when a session starts.

## Three AI providers (Requirement 10)
The engine reads one key and one optional model per provider from its environment (`lab/src/llm.js` `KEY_ENV`,
`MODEL_ENV`); `GET /api/status` adds `providers: { anthropic|deepseek|openai: { name, model, hasKey, keyEnv } }`
and keeps `{ model, hasKey }` for Anthropic; `POST /api/games` takes `provider` and falls back to `'mock'` when that
provider has no key. The game page chooses the provider per game, so the shell only supplies keys and models.

- **Settings model, version 2.** `keysEnc: { anthropic, deepseek, openai }` (base64 of `safeStorage` output or
  `null`) replaces `apiKeyEnc`; `providerModels: { deepseek, openai }` (string, `''` = engine default). `model` and
  `modelExplicit` stay Anthropic's. `parseSettings` moves a version 1 `apiKeyEnc` into `keysEnc.anthropic`, and the
  store rewrites the file once in the new shape. Unknown fields are dropped as before.
- **`PROVIDERS`** (`settings-model.js`): `{ id, keyEnv, modelEnv, defaultModel }` for each provider. The default
  models there are only a fallback placeholder; the Settings page prefers `server.status.providers.<id>.model`.
- **Key sources** per provider: saved > environment > `lab/.env` (source mode; `dotenv-probe.js` returns one boolean
  per variable name). First run opens Settings only when every provider resolves to `none`.
- **`server-env.js`** sets each `*_API_KEY` only for a saved, non-blank key (never blank, as before), `ANTHROPIC_MODEL`
  as before, and `DEEPSEEK_MODEL` / `OPENAI_MODEL` only when a model is saved for them.
- **Settings page.** Three key blocks (password field, Clear key, saved/source line); Test key stays Anthropic-only
  (the DeepSeek and OpenAI keys are checked by the game itself: a rejected key halts with the game's Retry page). The
  DeepSeek and OpenAI blocks have a model text field (validated `^[A-Za-z0-9._:/-]{1,100}$`). A note says the AI is
  chosen per game in Options → AI. The window is taller and scrolls on small screens.
- **Save request:** `{ keys?: { <id>: string | null }, model?, providerModels?: { deepseek?, openai? }, saveLogs? }`;
  a key string = new key, `null` = clear, omitted = keep. Any change restarts the server.
- **Redaction:** the logger also redacts the exact values of the saved keys, besides the patterns
  (`sk-...`, `Bearer ...`, `x-api-key`, `<NAME>_API_KEY=` for the three names).
- **Staging:** node_modules `.ts` sources (never loaded by Node) are skipped as well; `scripts/test-staged.mjs` runs
  the contract test against `build/game` (`HL_GAME_UI_DIR`, `HL_ENGINE_DIR`) between `stage` and `electron-builder`.
- **Portable start time** (release test): `electronLanguages: [en-US, zh-CN]` and the `.ts` pruning took the
  portable's cold start from about 33 s to about 19 s; compression stays "normal" (README "Release test").

### Amendment (fixed models, in-game note, 2026-11-28; Requirement 12)
Supersedes the model and logs parts above and in "Settings window" / "Environment passed to the game server".

- **One fixed model per AI.** `PROVIDERS` is `{ id, name, keyEnv, modelEnv, model, modelName }` with the engine's
  defaults (`claude-haiku-5-5` "Claude Haiku 5.5", `deepseek-flash` "DeepSeek Flash", `gpt-6-luna` "GPT-6 Luna").
  `MODELS`, `DEFAULT_MODEL`, `FREE_MODEL_PROVIDERS` and `isValidModelName` are gone.
- **Settings model, version 3:** `{ version: 3, keysEnc: { anthropic, deepseek, openai }, firstRunDone }`.
  `parseSettings` keeps the keys of a version 1 or 2 file and drops `model`, `modelExplicit`, `providerModels` and
  `saveLogs`; the store rewrites the file once.
- **`server-env.js`** deletes `ANTHROPIC_MODEL`, `DEEPSEEK_MODEL` and `OPENAI_MODEL` from the inherited environment
  and never sets them. `GAME_UI_LOGS` is `1` from source, `0` in the package. (From source, `lab/src/env.js` may
  still fill a model from `lab/.env`; the shell cannot see values there. The package has no `.env`.)
- **Save request:** `{ keys?: { <id>: string | null } }`; any other field is dropped. Only a key change restarts the
  server.
- **Settings page:** the in-game note at the top (`#gameWarning`), the AI note, three blocks headed
  "<name> (<model name>)" (Test key on Anthropic's), the app log folder, then Play offline, Cancel, Save.
  `getState()` → `{ lang, providers: [{ id, name, modelName, keyEnv, hasKey, keyLast4, sessionOnly, keySource }],
  anyKey, encryptionAvailable, logsDir, gameInProgress, version, mode }`.
- **Game in progress** (`game-state.js`): the hash's game id, `GET /api/games/:id`; in progress when it has a pending
  choice or is not done. The server runs ahead of the page (lookahead), so `done` alone is not "over": the
  `hollow://game` proxy reports every request (`protocol.js` `onGameRequest`) to an ending tracker that remembers the
  ids whose `GET /api/games/<id>?final=1` the page has made (director.js `fetchTruth`, after the last line, right
  before the ending). A done game is over only once its ending was fetched. The same rule feeds the close guard and
  Restart game server. Any failure still means "no game", so the app can always be closed.

## Out of scope
macOS/Linux builds (the config may name them, untested), code signing, auto-update, Steam, game-play or prompt
changes, moving `game-ui/server/player-actions.js` into the engine, and any rewrite of `game-ui` or `lab`.

## Notes for the game-ui owners (initial content of `desktop/NOTES-for-game-ui.md`)
1. A `GAME_UI_LOG_DIR` env var would let the packaged app write game logs to `userData` instead of the install folder.
2. Supporting `GAME_UI_PORT=0` (listen on any free port and print it) would remove the shell's free-port race.
3. The title shows "Ver. 0.1 · Web demo". With the user agent token `HollowLanternDesktop/<version>` the page could
   show "Desktop" instead.
4. Anything else found while building the shell.
