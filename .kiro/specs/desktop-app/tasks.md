# Implementation Plan

Work in `desktop/` only. `game-ui/` and `lab/` are read-only (other agents are editing them; see
`.kiro/steering/structure.md`). Write pure modules test-first. After each task run `npm test` in `desktop/` and tick
the task only when its "Done when" holds. At a **Checkpoint**, stop and tell the user (in Chinese) what to try.
Never read, print or copy `lab/.env`.

- [x] 1. Scaffold the `desktop/` package
  - Create `desktop/package.json` (`"name": "hollow-lantern-desktop"`, `"version": "0.1.0"`, `"private": true`,
    `"type": "module"`, `"main": "src/main.js"`, the scripts from design.md "Scripts"), with exact pinned versions of the
    latest stable `electron`, `electron-builder` and `@playwright/test` as devDependencies.
  - Create `desktop/.gitignore` (`node_modules/`, `dist/`, `build/game/`), empty `test/`, `contract/` and `e2e/` folders, a stub
    `README.md`, and `NOTES-for-game-ui.md` with the four notes from design.md.
  - Run `npm install` in `desktop/`. If the Electron download fails, add the mirror lines from design.md to
    `desktop/.npmrc` and retry.
  - Done when: `npm install` succeeds, `npx electron --version` prints the pinned version, and `npm test` runs (no tests yet).
  - _Requirements: 9.1, 9.2_

- [x] 2. Pure modules with unit tests (test first)
  - [x] 2.1 `src/paths.js` + `test/paths.test.mjs`: source and packaged layouts, `HL_GAME_UI_DIR` / `HL_ENGINE_DIR` overrides.
    - _Requirements: 9.1, 8.2_
  - [x] 2.2 `src/ports.js` (`findFreePort`) and `src/readiness.js` (`waitForServer` with an injected fetch, timeout, interval) + tests.
    - _Requirements: 1.1, 1.2, 5.1, 5.3_
  - [x] 2.3 `src/server-env.js` + tests: inherits the base env; sets `GAME_UI_PORT`, `ENGINE_DIR`, `GAME_UI_LOGS`;
    sets `ANTHROPIC_API_KEY` only when a key is saved and never to an empty string; `ANTHROPIC_MODEL` from settings.
    - _Requirements: 4.6, 4.7, 5.1_
  - [x] 2.4 `src/restart-policy.js` + tests (restart once; fail on a second exit within 60 s).
    - _Requirements: 5.2_
  - [x] 2.5 `src/urlmap.js` + tests: `hollow://game/...` → `http://127.0.0.1:<port>/...` with query strings;
    shell file and font paths; traversal attempts (`..`, `%2e%2e`, backslashes) rejected; hop-by-hop header stripping.
    - _Requirements: 3.1, 3.2, 7.3_
  - [x] 2.6 `src/bounds.js` + tests: `initialContentSize` (1366×768, 1920×1080 at 150%, 2560×1440, 4K) and `restoreBounds`
    (visible, partly visible, off-screen, unplugged monitor).
    - _Requirements: 2.1, 2.2, 2.4_
  - [x] 2.7 `src/game-state.js` (`isGameInProgress`) + tests: no game, running, waiting for a rewind choice, done.
    - _Requirements: 4.8, 5.5_
  - [x] 2.8 `src/redact.js` + tests (keys in text, in JSON, in `x-api-key` headers).
    - _Requirements: 4.4, 5.6_
  - [x] 2.9 `src/shell/strings.js` (en + zh, every shell string: menu, dialogs, settings, error page, model notes) + a
    test that both languages have the same keys and no empty values. zh terms match `game-ui/public/js/lang/zh.js`.
    - _Requirements: 4.9_
  - [x] 2.10 `src/settings-model.js` + tests: defaults, `MODELS`, corrupt input, `resolveKeySource` precedence
    (saved > env > `lab/.env` in source mode > none). `src/dotenv-probe.js` + test on a temp fixture file (returns a
    boolean only).
    - _Requirements: 4.6, 4.7_
  - Done when: `npm test` passes and covers every pure module in design.md.

- [x] 3. Run the game server in a child process
  - [x] 3.1 Spike: in a throwaway script, `utilityProcess.fork` the real `../game-ui/server.js` and confirm it starts
    (ESM entry with top-level `await`) and answers `/api/status`. Record the result in `desktop/README.md`. If it
    fails, use the `child_process.fork` + `ELECTRON_RUN_AS_NODE` fallback from design.md.
    - _Requirements: 5.1_
  - [x] 3.2 `src/server-process.js`: start (free port, env, `stdio: 'pipe'`, readiness), `EADDRINUSE` retry (3),
    exit monitoring with `restart-policy`, `stop()` (graceful, then kill after 3 s), events for `ready`/`exit`/`failed`.
    - _Requirements: 1.1, 1.2, 5.1, 5.2, 5.3, 5.4_
  - [x] 3.3 `contract/server.contract.mjs` (`npm run test:contract`): fork the real server with plain Node using
    `server-env.js`, check `/api/status`, `/`, `/api/assets`, create a Mock auto game with 8 players, call `advance`
    until new entries arrive, stop the process.
    - _Requirements: 9.3_
  - Done when: `npm run test:contract` passes against the current `game-ui/` and `lab/`.

- [x] 4. The `hollow://` scheme
  - `src/protocol.js`: register the privileged scheme before ready; `protocol.handle` with the game proxy (Node
    `fetch`, method/headers/body passed through, streamed response, no short timeout), shell files, game fonts, 404s,
    and the localized `502 { error }` when the server is unreachable.
  - Done when: the game page loads through `hollow://game/`, a 90-second `advance` long-poll is not cut off (check by
    holding a Mock game at a player turn), and urlmap tests still pass.
  - _Requirements: 3.1, 3.2, 3.3, 7.3_

- [x] 5. The main window
  - `src/window.js` + `src/window-state.js`: options from design.md, `ready-to-show`, 16:9 aspect and minimum size,
    zoom lock, shortcuts in `before-input-event` (F11, Alt+Enter, Ctrl+Comma, Ctrl+R, Ctrl+Q, Ctrl+Shift+I in source
    mode), navigation lock and `window.open` handling, user agent token, dark native theme, window state save/restore.
  - Close guard with `game-state.js` and a localized native dialog.
  - Verify that the title screen's Exit closes the window and quits the app; if not, fix it in the shell and add a note.
  - `src/main.js` minimal wiring: single instance, `HL_USER_DATA`, scheme, server, window.
  - Done when: `npm start` opens the title screen in a 16:9 window with no white flash; New Game and Watch play Mock
    games; F11 works; the window size and position come back after a restart; Exit quits and leaves no `node`/server
    process behind (check Task Manager).
  - _Requirements: 1.1, 1.3, 1.4, 1.5, 2.1–2.6, 3.3, 3.4, 3.6, 3.7, 5.4, 5.5, 6.2, 6.3, 7.1, 7.3_

- [x] 6. **Checkpoint: the app runs from source.** Tell the user to run `cd desktop` and `npm start`, and play a
  short Mock game and (with `lab/.env`) a real game, in English and in Chinese. Wait for their feedback.
  - _Requirements: 3.1_

- [x] 7. Logging
  - `src/logger.js`: `desktop.log` in `app.getPath('logs')`, 1 MB × 2 rotation, every line through `redact.js`;
    server stdout/stderr piped in with a `[server]` prefix; start-up line with versions, mode, port and key source
    (never the key).
  - Done when: the log shows a full start/stop cycle and a test line containing a fake key comes out redacted.
  - _Requirements: 5.6, 4.4_

- [x] 8. Settings storage and the key check
  - `src/settings-store.js` (with `safeStorage`, `settings.bad.json` on corrupt input, session-only fallback) and
    `src/anthropic-check.js`, both with unit tests using fakes.
  - Done when: tests pass; a saved key survives a restart and `settings.json` holds no plain-text key.
  - _Requirements: 4.3, 4.4, 4.5_

- [x] 9. Shell pages: Settings and error page
  - `src/preload-shell.cjs` (CommonJS; exposes `window.hollowShell` only on `hollow://shell`), `src/shell-windows.js`
    (modal Settings window, IPC handlers with the sender check), `src/shell/settings.html|js`, `error.html|js`,
    `shell.css` (game palette, game fonts via `hollow://shell/game-fonts/`), a strict CSP meta tag on each page.
  - `src/lang.js`: shell text follows the game's language.
  - Save → restart the server → main window back to the title. Warning line when a game is in progress.
    First-run opening when no key is available. "Play offline (Mock)".
  - Done when: with no key, the first launch opens Settings once; a pasted key tests "valid" and, after Save, the
    title shows Claude; a bad key tests "rejected"; Clear key returns to Mock; switching the game to 简体中文 shows the
    Settings window wholly in Chinese; the error page's Try again works (test by pointing `HL_GAME_UI_DIR` at an
    empty folder).
  - _Requirements: 1.2, 1.6, 4.1–4.9, 7.2, 7.4_

- [x] 10. Menu, About and crash recovery
  - `src/menu.js`: the hidden menu from Requirement 6 in the game's language, rebuilt on each game page load; About
    dialog (version, model, Mock or Claude, Electron and Node versions); Open logs folder; Restart game server.
  - Crash flow in `main.js`: restart once and reload the title, then the error page.
  - Done when: Alt shows the menu; killing the server process in Task Manager restarts it once; killing it twice within
    a minute shows the error page.
  - _Requirements: 5.2, 6.1, 6.2, 8.4_

- [x] 11. Packaging
  - [x] 11.1 `scripts/stage-game.mjs` with a unit test on a fixture tree (allow-list, deny-list, webp-over-png,
    secret scan, `.env` refusal, sdk resolution). Run it on the real folders and check `build/game/MANIFEST.json`.
    - _Requirements: 7.5, 8.3_
  - [x] 11.2 `scripts/make-icon.mjs` → `build/icon.png` (512×512, the Lantern-keeper's face from
    `../art/portraits_v1/player.png`; skip if an icon already exists, so a designed icon can replace it).
    - _Requirements: 1.4_
  - [x] 11.3 `electron-builder.yml` from design.md and `scripts/verify-package.mjs`; `npm run dist`.
    - _Requirements: 8.1, 8.3, 7.5_
  - Done when: `desktop/dist/` holds the portable exe (before 2026-11-28 also the installer, see task 17);
    verify-package passes; the unpacked app
    (`dist/win-unpacked/Hollow Lantern.exe`) starts, plays a Mock game with no Node.js on the PATH (try from a fresh
    `cmd` with `set PATH=C:\Windows\System32`), and finds no API key on first run.

- [x] 12. End-to-end test
  - `e2e/app.spec.mjs` with Playwright's Electron support and a temp `HL_USER_DATA`, as in design.md "Testing strategy".
  - Done when: `npm run test:e2e` passes, or the README records why Playwright cannot drive this Electron version and
    the manual checklist covers the same steps.
  - _Requirements: 9.4_

- [x] 13. Kiro agent hooks
  - Create `.kiro/hooks/desktop-tests.json` (v1 format; see design.md "Kiro hooks"): after the agent saves a file under
    `desktop/src`, `desktop/scripts` or `desktop/test`, run `npm --prefix desktop test`. If Kiro offers a trigger after a
    spec task finishes, add a second hook there that runs `npm --prefix desktop run test:contract`. Check the trigger
    names in Kiro's hook panel and fix the JSON to match.
  - Done when: saving a desktop file through the agent runs the tests (visible in Kiro's output).
  - _Requirements: 9.5_

- [x] 14. Documentation and final pass
  - `desktop/README.md`: what it is; run from source; build; the portable exe; SmartScreen ("More info"
    → "Run anyway"); adding the API key; models and cost; where settings, window state and logs live
    (`%APPDATA%\Hollow Lantern\`); shortcuts; troubleshooting (Electron mirror, port, crash); the manual checklist; the
    utilityProcess spike result.
  - Update `NOTES-for-game-ui.md` with anything found during the work.
  - Run the manual checklist from design.md on the PC with a real key (a few cents of API use).
  - Done when: every box above is ticked, `npm test`, `npm run test:contract` (and `test:e2e` if supported) pass, and
    the portable exe works on the PC.
  - _Requirements: 8.5, 9.6_

- [ ] 15. **Checkpoint: hand-off.** Tell the user (in Chinese) where the portable exe is, what was
  verified, what was not, and the notes for game-ui.

- [x] 16. Three AI providers (design.md "Three AI providers")
  - Test first: `settings-model` (v2 shape, v1 migration, `PROVIDERS`, per-provider key sources), `settings-store`
    (three encrypted keys, migration rewrite, provider models), `server-env` (the six env names), `ipc-guard` (new Save
    request), `dotenv-probe` (one boolean per name), `redact` (three names, Bearer, `sk-` keys, exact values),
    `stage-game` (DeepSeek/OpenAI key shapes, `.ts` pruning), `menu` (About lists the providers with a key).
  - Then the code: the modules above, `shell-windows.js`, `main.js`, the Settings page, en + zh strings.
  - Contract: fake `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` → `hasKey: true`; an engine copy without `.env` → false; a
    `deepseek` game without a key is a Mock game. `scripts/test-staged.mjs` runs the contract on `build/game` inside
    `npm run dist`.
  - README: keys for three providers, where they go, the env names.
  - Done when: `npm test`, `npm run test:contract` and the staged contract pass, `npm run dist` passes, and the
    packaged app shows the three key fields in English and Chinese.
  - _Requirements: 10.1–10.10_

- [x] 17. Portable exe only (design.md "Amendment (portable only, 2026-11-28)")
  - `electron-builder.yml`: `portable` is the only Windows target (no `nsis`, no `zip`). `scripts/tidy-dist.mjs` runs
    last in `npm run dist` and leaves only the portable exe and `win-unpacked/` in `dist/`. verify-package checks the
    portable exe only. `test/packaging.test.mjs` checks the target list and the tidy rule. README: one download.
  - Done when: `npm test` passes and `npm run dist` leaves `dist/HollowLantern-<version>-portable.exe` and
    `dist/win-unpacked/` only.
  - _Requirements: 8.1_

- [x] 18. Key Settings reachable from inside the game (design.md "Game page desktop bridge")
  - Test first: `ipc-guard` `isGameSender` (main window top frame on `hollow://game/` only), `window.js`
    `desktopBridgeArgs` (plain version strings only); e2e: the bridge's shape, the footer, the AI line and Options →
    Game → API keys… each open Settings.
  - Then: `preload-shell.cjs` (`window.hollowDesktop` on `hollow://game`), `window.js` (`additionalArguments`),
    `shell-windows.js` (`hollow-game:openSettings`), `main.js` (passes the version). game-ui (approved exception):
    `title.js` footer and AI line, `menus.js` button under Options → AI, the en and zh strings. List the lines in
    `desktop/NOTES-for-game-ui.md`.
  - Done when: `npm test`, `npm run test:contract`, `npm run test:e2e` and `npm run dist` pass, and the release test
    rows f, g and h in the README pass (h: game-ui alone in a browser looks as before).
  - _Requirements: 7.2, 11.1–11.7_

- [x] 19. Three fixed AIs and the in-game Settings note (Requirement 12; design.md "Three AI providers",
  amendment 2026-11-28)
  - Test first: `settings-model` (version 3 shape, a version 2 file with Sonnet/Opus, provider models and a logs flag
    keeps only the keys; no model list exported), `settings-store` (update ignores model and logs fields; the old file
    is rewritten), `server-env` (no `*_MODEL` ever, inherited ones removed; logs by mode only), `ipc-guard` (Save takes
    keys only), `strings` (each provider labeled with its fixed model; the in-game note names the Cancel button; no
    model or logs strings left), `shell-windows` (getState: three providers with their models, `gameInProgress`;
    Save with a key restarts the server, Save with old fields or Cancel does not), `game-state` (a done game counts
    as finished only after the page fetched `?final=1`; the ending tracker), `protocol` (`onGameRequest`).
  - Then: `settings-model.js`, `settings-store.js`, `server-env.js`, `ipc-guard.js`, `shell-windows.js`,
    `game-state.js`, `protocol.js`, `main.js`, the Settings page (three labeled key blocks, no model picker, no logs
    checkbox, the note at the top), en + zh strings, CSS.
  - Contract: inherited `ANTHROPIC_MODEL`, `DEEPSEEK_MODEL`, `OPENAI_MODEL` do not reach the engine (`/api/status`
    reports the defaults). e2e: Ctrl+Comma on the title (three labeled fields, no other option, no note) and during
    a Mock Watch game (note; Cancel returns to the same running game).
  - README: Adding the API key, the release test rows i to m. NOTES item 11 marked reviewed (sync44).
  - Done when: `npm test`, `npm run test:contract`, `npm run test:e2e` and `npm run dist` pass, and release test rows
    a, b, d, e, f, g, i, j, k, l, m pass on the portable exe.
  - _Requirements: 4.1, 4.8, 10.3–10.5, 12.1–12.7_

- [x] 20. Voices packaged, start-up measured, judge notes (Requirement 13; `kiro-runs/voice-packaging.md`)
  - Test first: `stage-game` (game-ui `node_modules` required; other onnxruntime platforms skipped; DirectML.dll
    skipped; a missing voice package or native file fails staging), `packaging` (`portable.useZip`, dist keeps only
    the exe), `loopback-fetch` (a new connection per request, bodies, 204/HEAD, abort, no server).
  - Then: `stage-game.mjs` allow-list + voice checks, `verify-package.mjs` (model and runtime must exist, packed =
    staged by MD5, warning at 300 MB), `tidy-dist.mjs` (removes `win-unpacked/`), `electron-builder.yml`
    (`portable.useZip: true`), `src/loopback-fetch.js` wired into the proxy in `main.js`.
  - Contract: voice checks 1 to 5 and `GAME_UI_VOICE=0`. e2e: checks 1 to 4 through `hollow://game`, overlapping
    voice requests, a Mock Watch game to its end and the post-game review, Settings on the title after the ending.
  - Measured: exe size and cold start before and after the voices, then each try (DirectML, compression maximum and
    store, useZip); kept the fastest. README: "Running the game" at the top, the tries and the release test rows
    a, b, d to g, i to s. NOTES: the voices block the game server's event loop (item 13).
  - Done when: `npm test`, `npm run test:contract`, `npm run test:e2e` and `npm run dist` pass, and the release test
    rows pass on the portable exe.
  - _Requirements: 8.1, 13.1–13.6_

- [x] 21. The voice worker in the package, and the page's aborts reach the game server (NOTES item 13)
  - Facts: game-ui now makes the voices in a `worker_threads` worker (`game-ui/server/voice/worker.js`), with
    `tools/voice-server-check.mjs` (not packaged) to check it. Nothing changed in game-ui `node_modules`.
  - Rebuilt; `verify-package.mjs` now also requires `game-ui/server/voice/worker.js`. Every staged `lab/` and
    `game-ui/` file equals its source by MD5.
  - In the package (Electron's `utilityProcess`): the worker loads onnxruntime-node and speaks; game-ui's check tool
    passes against the packaged server's port. Through `hollow://game` the abort check failed: Electron 45's
    `protocol.handle` never aborts its Request's `signal` (measured with a throwaway Electron script), so the proxy
    kept the server's request open and the dropped line was made.
  - Test first: `request-aborts` (registry, webRequest wiring for `hollow://game/*` only, the tag header never
    reaches the server, an abort closes the server's connection before it answers, the handler answers 204).
  - Then: `src/request-aborts.js`, `protocol.js` (`requestSignal`), `main.js`. e2e: a dropped voice line through
    `hollow://game` is skipped (the rule of the check tool's check 3). `src/loopback-fetch.js` stays.
  - Release test run 9 (rows a, b, d, e, n, o, p, q, r, s, the voice checks and the abort check) on the new
    portable exe. NOTES item 13 resolved.
  - Done when: `npm test`, `npm run test:contract`, `npm run test:e2e` and `npm run dist` pass, and the release
    test rows pass on the portable exe.
  - _Requirements: 13.1–13.6_

- [x] 22. Test window mode for automated runs: minimized, never focused, muted (README "Test window mode")
  - Facts: test runs kept opening Hollow Lantern windows over the owner's screen while they worked on the PC.
  - Test first (`test/test-mode.test.mjs`): `HL_TEST_WINDOW=minimized` turns the mode on, nothing else does; the
    Chromium switches and webPreferences of the mode; reveal (`showInactive` then `minimize`), focus and second-launch
    helpers; message boxes answered with Cancel without a window; the Settings owner; the main and Settings windows
    with fake Electron objects in both modes (normal mode exactly as before; test mode minimized, muted, unthrottled,
    no saved maximize/fullscreen, content still 16:9, resize events while minimized change nothing).
  - Then: `src/test-mode.js`, `window.js`, `shell-windows.js`, `main.js` (switches before ready, `web-contents-created`
    mute, dialogs, second instance). Measured and fixed on the way: `minimize()` alone activated the hidden window;
    a modal Settings window over the minimized main window came to the foreground; minimized pages drew about one
    frame a second until `--disable-frame-rate-limit`; minimized content bounds are 0×0.
  - Launch helpers: `scripts/test-guard.ps1` + `test-guard.mjs` (Core Audio `ISimpleAudioVolume.SetMute` by process,
    undone before quitting since Windows remembers a mute per program path; foreground and un-minimized window watch),
    `scripts/launch-background.ps1` (the portable's NSIS launcher stub took the foreground at every launch:
    `SW_SHOWMINNOACTIVE` plus `LockSetForegroundWindow` while it starts), `scripts/release-test.mjs` (rows a, b, d,
    e, n, o, q, r, s). e2e: the mode, the guard, the 16:9 check from the page viewport and normal bounds, a
    `capturePage` screenshot, Settings minimized. `test:staged` opens no window (plain Node).
  - Steering rule (`desktop.md`): automated runs always set `HL_TEST_WINDOW=minimized`, are minimized and muted, and
    never bring a window to the front. README: build and test sections, "Test window mode", release test run 10.
  - Rebuilt with `npm run dist`; every staged `lab/` and `game-ui/` file equals its source by MD5 (1504 files).
    Release test run 10 (rows a, b, d, e, n, o, q, r, s) on the portable exe, minimized, Mock only, a throwaway
    user-data folder per run: all pass, and the guard saw no window of the app or its launcher come to the front.
  - Done when: `npm test`, `npm run test:contract`, `npm run test:e2e` and `npm run dist` pass, and the release
    test rows pass on the portable exe with no window brought to the front.
