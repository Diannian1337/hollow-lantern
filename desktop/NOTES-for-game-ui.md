# Notes for the game-ui and lab owners

The desktop shell (`desktop/`) runs `game-ui/server.js` and `game-ui/public/` as they are. These are changes that
would make the shell simpler or better. None of them is required: the shell works around each one today. The user
decides when (and whether) any of them lands. Item 11 lists the game-ui lines the desktop agent changed once, with
the project owner's approval.

1. **`GAME_UI_LOG_DIR` env var.** `server.js` writes JSON game logs to `game-ui/logs/`. In the packaged app that is
   inside the install folder (`resources/game/game-ui/logs`); for the portable exe it is a temp folder that is
   deleted on exit. A `GAME_UI_LOG_DIR` variable would let the shell point it at `%APPDATA%\Hollow Lantern\logs\games`.
   Workaround: the packaged app sets `GAME_UI_LOGS=0` (logs on only when running from source; since 2026-11-28 there
   is no Settings choice for it).
2. **`GAME_UI_PORT=0`.** Today `Number('0') || 5180` turns 0 into 5180. Supporting 0 (listen on any free port and
   print the chosen port) would remove the small race between the shell picking a free port and the server binding
   it. Workaround: the shell picks a free port itself and retries on `EADDRINUSE` (up to 3 times).
3. **Resolved (2026-11-28): "Web demo" label in the desktop app.** Done in game-ui with the bridge of item 11:
   the title footer says "Version 0.1 · Desktop" / "版本 0.1 · 桌面版" when `window.hollowDesktop` exists.
4. **Exit on the title screen.** `main.js` calls `window.close()` and then shows the toast "close the tab to exit".
   In Electron `window.close()` closes the window (verified in task 5), but Chromium allows it only while the page
   is the window's only history entry; the shell clears the history after each load to keep it that way. Listening
   for the `exit` bus event would be sturdier, but the page gives the shell no way to hear it, and none is needed.
5. **Server start-up errors.** `server.listen()` has no `'error'` handler, so a taken port ends the process with an
   uncaught `EADDRINUSE`. The shell reads that from stderr and retries on another port; a clear exit code or message
   would be easier to rely on.
6. **Things the packaged app now relies on** (keep them, or tell the desktop owner): the asset manifest in
   `server.js` skips a missing `public/assets/<dir>` (`existsSync`), because staging drops folders that hold only a
   `.gitkeep` (today `avatars/` and `sfx/`); the server always serves the `.webp` when a `.png`/`.jpg` of the same
   name exists (staging leaves those out); `lab` has no `devDependencies` (otherwise staging runs `npm ci --omit=dev`,
   which needs network). `npm run test:contract` checks the API rows, not these.
7. **Watch mode advances on clicks** unless the game's Auto setting is on. Not a problem; noted because a judge who
   presses Watch and waits may think the game stalled. A hint on the first Watch line, or Auto on by default in
   Watch, would help.
8. **No `/api/status` version.** The About dialog shows the desktop version and the server's model. A `version`
   field (game-ui or engine) in `/api/status` would let About show which game build is packaged.
9. **Resolved (2026-11-27): default AI provider when only DeepSeek or OpenAI has a key.** It used to fall back to
   `'anthropic'`, so a player who saved only a DeepSeek key saw "AI: Offline (Mock)" until they picked DeepSeek in
   Options. game-ui now does it itself (`public/js/menus.js` `effectiveProvider`): the provider chosen in Options if
   it has a key, otherwise the first one with a key (Claude, then DeepSeek, then GPT); Mock chosen on purpose stays
   Mock. The shell's workaround is gone: the Settings note no longer asks the player to switch the AI in Options, it
   says the game uses the saved key and lists the order. Checked in the release test (a fake DeepSeek key alone →
   the title names DeepSeek).
10. **Provider keys from `lab/.env` in a package.** None: staging never copies `.env`, so a packaged game sees only
   the keys the shell passes (`ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`). Since 2026-11-28 the shell
   passes no `*_MODEL` variable and removes inherited ones, so the engine defaults always apply (one fixed model per
   AI, project owner's decision). From source, `lab/src/env.js` could still fill a `*_MODEL` from `lab/.env`.
   `DEEPSEEK_BASE_URL`, `OPENAI_BASE_URL` and `*_REASONING_EFFORT` are read by `lab/src/llm.js` but have no
   Settings field; they pass through from the environment if a developer sets them.
11. **Changed in game-ui by the desktop agent (2026-11-28; one-off exception approved by the project owner).
   Reviewed and accepted by the game-ui owner with one fix (sync44): the Options → Game "API 密钥…" / "API keys…"
   button shows only outside a game (`!inGame` in `public/js/menus.js`, MD5 `1b2841e522c39fb72f34f534bd43ed60`),
   because saving keys restarts the game server and that ends the game in progress. game-ui is read-only for the
   desktop agent again.** Why: a player of the portable exe had no visible way to enter an API key. The first-run
   Settings window had been used up, the game's own 设置 (Options) does not reach the key Settings, and Ctrl+Comma
   cannot be discovered. The desktop app's preload now gives the game page (`hollow://game`, main window only)
   `window.hollowDesktop = { isDesktop: true, version: '0.1.0', openSettings() }`. It carries no key and no state;
   `openSettings()` asks the shell to open its Settings window, and the shell accepts that call only from the main
   window's top frame on `hollow://game/`. **In a browser `window.hollowDesktop` does not exist and every line below
   does what it did before** (checked: `node game-ui/server.js` in Chrome still shows "Ver. 0.1 · Web demo" /
   "版本 0.1 · 网页演示版", a plain AI line and no API key button). No other game-ui file was touched; no CSS change
   (the two new elements use inline styles and the existing `m-btn` class). Line numbers are after the change:
   - `public/js/title.js` line 148: the footer calls `aiStatus(aiLine)` and `versionLine()` instead of
     `h('div', aiLine)` and `t('title.ver')`. Lines 151-172 (new): `versionLine()` returns `t('title.ver')` without the
     bridge, else `t('title.verDesktop', { v })` with the bridge's version ("0.1.0" shown as "0.1"; game-ui has no
     version constant). `aiStatus()` returns the same plain `div` without the bridge, else a `div.t-ai` with a
     `title` tooltip (`title.aiHint`), a pointer cursor and an underline on hover, whose click calls
     `hollowDesktop.openSettings()` (`stopPropagation`, like the menu items).
   - `public/js/menus.js` lines 190-195 (new), right after the Options → Game → AI row: without the bridge `null`
     (nothing rendered); with it a row with an empty label and an `m-btn` button `t('opt.apiKeys')` aligned under
     the AI control, which calls `hollowDesktop.openSettings()`. The AI row and `effectiveProvider` are unchanged.
   - `public/js/lang/en.js` line 95 `'title.verDesktop': 'Version {v} · Desktop'`, line 106
     `'title.aiHint': 'Click to enter or change the API keys'`, line 358 `'opt.apiKeys': 'API keys…'`.
   - `public/js/lang/zh.js` line 96 `'title.verDesktop': '版本 {v} · 桌面版'`, line 107
     `'title.aiHint': '点击输入或更改 API 密钥'`, line 359 `'opt.apiKeys': 'API 密钥…'`.
   No change was needed for the AI line after Save: the shell restarts the server and loads `hollow://game/` again,
   so `boot()` in `main.js` fetches `/api/status` anew (measured: the title named DeepSeek 0.5 s after Save).
   Things the game-ui owner might prefer: a CSS class in `title.css` / `menus.css` instead of the inline styles, and
   a version constant in game-ui (the desktop label then could use it).
12. **"Is a game still on screen?" for the shell (2026-11-28).** The shell warns before Save in Settings, Quit and
   Restart game server while a game is in progress. It reads the game id from the page's URL hash and asks
   `GET /api/games/:id`, but `done` there is the engine's state: the server runs ahead of the page (lookahead), so a
   Mock Watch game was `done` while the page was still replaying its first day (seen in the release test). Workaround
   in `desktop/src/game-state.js`: a done game counts as over only once the page has asked for
   `GET /api/games/<id>?final=1` (director.js `fetchTruth`, right before the ending), which the shell sees in its
   `hollow://game` proxy. This relies on that `final=1` request staying the page's "every line shown" step. Sturdier
   options, if the owner likes: the last `shown` idx the page reported (lookahead.js keeps it) in the
   `GET /api/games/:id` view, or a flag set when the ending is fetched.
13. **Resolved (2026-11-29, 06:40 UTC): the voices blocked the game server's event loop.** The game-ui owner moved
   the synthesis into a `worker_threads` worker (`server/voice/worker.js`, `server/voice/index.js`; check tool
   `tools/voice-server-check.mjs`, not packaged). Checked in the package (task 21, release test run 9): the worker
   loads onnxruntime-node inside Electron's `utilityProcess` (both native files loaded from the unpack folder, no
   `DirectML.dll`), `voice-server-check.mjs` run from the source folder against the packaged server's port passed
   every check, and `/api/status` answered in at most 40 ms while lines were made. The shell keeps
   `src/loopback-fetch.js`. The abort check through `hollow://game` then still failed, for a reason in the shell:
   Electron 45's `protocol.handle` never aborts its Request's `signal`, so the proxy never closed the server's
   request. Fixed in the shell (`src/request-aborts.js`, the webRequest id of each request). New abort-check result
   (A, B dropped 50 ms after it was asked, C; then the same with no abort, on a busy PC): C ended 6 ms after A's end
   plus C's own time (A 13.9 s, C done 22.4 s) against 31.7 s with B made. Nothing more is needed from game-ui.
   The history, for reference:
   onnxruntime-node 1.21's `session.run` is
   synchronous on the main thread (`dist/backend.js` wraps the native call in `setImmediate`), so while a clip is
   made (3 to 15 s for a long line on the build PC, i5-12400F) the server answers nothing else: no `advance`, no
   status, no static file. Two effects seen on the build PC:
   - **Reset requests.** When the loop unblocks, Node runs its timers before reading sockets, so a keep-alive socket
     whose 5 s idle timer ran out during the block is closed even though a new request arrived on it meanwhile; the
     client gets ECONNRESET. With plain Node's `fetch` (undici), three overlapping `/api/voice` requests lost one in
     every round; the packaged app logged "proxy: game server unreachable (fetch failed)" and the page got 502 twice.
     Workaround in the shell (done): the `hollow://game` proxy opens a new loopback connection per request
     (`desktop/src/loopback-fetch.js`); after that, no reset in the same test. A browser on `node server.js` is
     exposed too, though Chromium retries a request on a reused socket.
   - **Aborted clips are still made (optional check 6 of `kiro-runs/voice-packaging.md`).** The proxy does pass the
     page's abort upstream (the aborted request ended at 0.26 s, the server's socket closed), but the server made the
     clip anyway: a short line queued behind a long one and an aborted long one came back after 25.6 s, the same as
     with no abort (26.0 s). `pump()` takes the next job as soon as the previous `synth` resolves, before Node has
     processed the `close` event of the aborted request, which was waiting behind the block. So skipped lines still
     cost CPU and delay the next voiced line.
   Possible fixes in game-ui (none needed by the shell now): run the synthesis in a `worker_threads` worker (the
   server stays responsive, and `close` events arrive in time); or at least yield to I/O before taking the next job
   (`await new Promise((r) => setImmediate(r))` in `pump()` before `job.dropped()`), and set
   `server.keepAliveTimeout` well above the longest clip time.
14. **Voice packaging facts the build relies on (2026-11-29).** `game-ui/node_modules` is copied as it is (Windows
   x64 only; staging skips other `onnxruntime-node/bin/napi-v3/<platform>/<arch>` folders if a full install ever
   lands). `DirectML.dll` is not packed: `server/voice/kokoro.js` asks for `executionProviders: ['cpu']`, and on
   the build PC the server process never loaded `DirectML.dll` (module list), with or without the file, and spoke
   without it. If the voices ever use DirectML (GPU), tell the desktop owner. Measured in the package: the server
   process grew to 669 MB working set (763 MB private) once the model was loaded and had made a clip. With the
   worker (run 9, after the model loaded and about 20 clips): 1,287 MB working set (1,320 MB private) in one run and
   1,530 MB (2,387 MB private) in another, on a busy PC. The README told players "about 1 GB"; if the worker can
   use less memory, that would help low-RAM PCs.
