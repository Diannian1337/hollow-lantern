---
inclusion: fileMatch
fileMatchPattern: "desktop/**"
---

# Desktop shell conventions (desktop/**)

Read `.kiro/specs/desktop-app/design.md` before changing anything here.

- **The shell wraps, it does not fork the game.** `desktop/` runs `game-ui/server.js` unchanged and shows its page.
  Never copy game code into `desktop/src`, never patch `game-ui/` or `lab/` (other agents own them; see
  `structure.md`). Anything the shell needs from them goes into `desktop/NOTES-for-game-ui.md`.
- Electron main process code is ESM (`.js` with `"type": "module"`). **Preload scripts are CommonJS (`.cjs`)**,
  because sandboxed preloads cannot be ES modules.
- Every window: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`.
  The game window gets no Node and no privileged API: its only preload API is `window.hollowDesktop`
  (`isDesktop`, `version`, `openSettings()`; design.md "Game page desktop bridge"), and its one IPC call is accepted
  only from the main window's top frame on `hollow://game/`. Never pass a key or state through it. Shell pages
  (`hollow://shell/...`) get a narrow preload API,
  and every IPC handler checks that the sender frame's URL starts with `hollow://shell/`.
- The app ships as one portable exe (`npm run dist`); do not add installer or zip targets without asking.
- The API key: stored only through `safeStorage` in `settings.json` under `app.getPath('userData')`; passed to the
  server process through its environment; never sent to any renderer (the settings page only ever sees
  `hasKey` and the last 4 characters), never logged (the logger redacts `sk-ant-...`).
- Pure logic (bounds fitting, URL mapping, redaction, settings parsing, staging rules) lives in small modules with no
  `electron` import, so `node --test` can test it without Electron. Electron-facing modules receive their Electron
  objects as parameters where practical.
- User-visible shell text (menu, dialogs, settings, error page) exists in English and Simplified Chinese, in
  `desktop/src/shell/strings.js`, and follows the game's language (`document.documentElement.dataset.lang` of the
  game page; fallback `app.getLocale()`). Each language is shown whole.
- Windows is the target platform (the user's PC). Keep paths `path.join`-based and quote nothing by hand.
- **Automated runs always set `HL_TEST_WINDOW=minimized`; never bring a window to the front.** Automated runs are
  minimized and muted: every launch of the app by a test or script (e2e, release test, helpers) sets the variable
  (`scripts/test-guard.mjs` `TEST_ENV`), runs beside the guard (`scripts/test-guard.ps1`: mutes the app's audio
  sessions in the Volume Mixer, undone before the app quits, and fails on any window that came to the front or was
  shown un-minimized), and starts the portable exe through `scripts/launch-background.ps1`. Never call `focus()`,
  `show()`, `moveTop()` or a native message box in the test window mode (`src/test-mode.js`). The owner works on
  this PC while tests run. Read window sizes from `getNormalBounds()` or the page's viewport (minimized content
  bounds are 0×0) and take screenshots with `webContents.capturePage()`.
- Run `npm test` in `desktop/` after every change; `npm run test:contract` after anything that touches how the
  server is started.
