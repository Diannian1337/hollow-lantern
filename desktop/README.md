# Hollow Lantern · Desktop app

## Running the game

1. Download the one file, `HollowLantern-0.1.0-portable.exe` (251 MB), and double-click it. Nothing to install.
2. Windows SmartScreen may say "Windows protected your PC", because the exe is not signed. Click **More info**,
   then **Run anyway**.
3. A picture ("Unpacking the ship…") shows for about 10 seconds while the exe unpacks itself (6 to 10 s measured on
   the build PC). It does this on every launch.
4. A Settings window opens over the title: paste an Anthropic API key and press **Save**, or choose
   **Play offline** (canned lines, fully playable).
5. Character voices are English only and are made on your CPU (about 1.3 to 1.5 GB of extra memory). A Chinese game is
   silent.

---

An Electron shell that runs the unmodified game (`../game-ui/server.js`, which imports the engine from `../lab`) in a
separate process and shows the game page in a 16:9 game window. It adds what a desktop game needs: a Settings window
for the API keys of Anthropic, DeepSeek and OpenAI (encrypted by Windows), fullscreen, a remembered window, crash recovery, a log file, a clean
quit, and one portable Windows exe. Spec: `.kiro/specs/desktop-app/`.

Every game feature comes from `game-ui/` and `lab/` as they are. A change there shows up in the desktop app
without touching `desktop/` (from source at once; in a package after the next `npm run dist`). The one exception:
the game page gets a small desktop bridge (see "The game page's desktop bridge"), and game-ui uses it for the title
footer, the title's AI line and Options → AI (`NOTES-for-game-ui.md` item 11 lists those lines; the game-ui owner reviewed them).

## Install (players and judges)

The app ships as **one file**, built into `desktop/dist/`:

| File | What |
|---|---|
| `HollowLantern-0.1.0-portable.exe` | A single exe (251 MB) that runs without installing. **Each start takes about 6 to 10 seconds**: it first unpacks the app (447 MB in 1,524 files, the voice model included) to a temp folder. A picture with "Unpacking the ship…" shows during that time; the game window opens by itself. Starting it again meanwhile does no harm (see "Portable unpack folder"). To remove it, delete the exe (and, if you like, `%APPDATA%\Hollow Lantern\`). |

The exe is not code-signed, so Windows SmartScreen may say "Windows protected your PC". Click **More info**,
then **Run anyway**. No Node.js, browser or terminal is needed. (Earlier builds also made an NSIS installer and a
zip; they were dropped on 2026-11-28 so there is only one download.)

### Portable unpack folder

electron-builder's portable exe is an NSIS launcher that unpacks the app, runs it, waits for it to quit and then
deletes the unpacked folder. Where it unpacks is `portable.unpackDirName`:

- **Default (no value): one fixed folder per build**, `%TEMP%\<build id>`. Every launch of the same exe first deletes
  that folder and unpacks into it again. This was the bug: a second double-click during the first start rewrote the
  files the first copy was loading (the game server failed with `ERR_MODULE_NOT_FOUND` inside
  `@anthropic-ai/sdk`), and the first copy's launcher deleted the folder when it quit.
- A fixed string: the same problem, with a folder that is also shared across versions.
- `false`: the docs say "unique per launch", but in electron-builder 26.18.0 (`NsisTarget.js`) a falsy value also
  picks the per-build id.
- **`true` (chosen): the launch's own NSIS plugins folder**, `%TEMP%\nsXXXX.tmp\app`, a new random name for every
  launch, removed when that launcher ends. No launch can touch another launch's files.

With `true`, a second launch unpacks its own copy; its app then finds the first copy through Electron's single-instance
lock (`src/main.js`), brings the first window to the front and quits, and its launcher deletes its own folder.
Measured: two launches 10 s apart gave one window and one game server with no error, and no unpack folder was left
after quitting. The costs: two parallel unpacks use twice the disk space for a minute, and each start unpacks
anew (the default unpacks anew too, so the default is no faster). Since 2026-11-29 `portable.useZip: true` makes
NSIS unpack the files itself, straight into that folder (see "Release test": 6 to 9 s instead of 22 to 30 s with the
voices). The splash (`portable.splashImage`,
`build/splash.bmp`) is drawn by NSIS's BgImage plugin, which takes only `.bmp`; it shows about 0.5 s after the
double-click and closes when the app starts. Its text is English only, since the game's language is not known yet.

### Adding the API key

Without a key the game plays offline (Mock mode: canned lines, fully playable). The AI characters can be played by
three AIs, each with one fixed model: Claude Haiku 5.5 (Anthropic, the default), DeepSeek Flash (DeepSeek) or GPT-6
Luna (OpenAI). There is no model to pick: one key is enough.

| Provider | Where to get a key | Environment variable | Model (fixed, the engine's default) |
|---|---|---|---|
| Anthropic | https://console.anthropic.com/ (starts with `sk-ant-`) | `ANTHROPIC_API_KEY` | Claude Haiku 5.5, `claude-haiku-5-5` |
| DeepSeek | https://platform.deepseek.com/ (starts with `sk-`) | `DEEPSEEK_API_KEY` | DeepSeek Flash, `deepseek-flash` |
| OpenAI | https://platform.openai.com/ (starts with `sk-`) | `OPENAI_API_KEY` | GPT-6 Luna, `gpt-6-luna` |

1. On the first start (no key from any provider) the Settings window opens by itself, once. Later, any of these
   opens it: **click the "AI:" line** at the bottom right of the title screen (its tooltip says so), title →
   **Options → Game → API keys…** (zh: 设置 → 游戏 → API 密钥…; shown on the title only, not during a game),
   **Ctrl+Comma**, or Alt → Game → Settings….
2. Paste a key into the field of its provider and press **Save**. That is all a judge needs (an Anthropic key). The
   game server restarts and the title screen comes back with the new AI on its "AI:" line (no reload needed).
   For Anthropic, **Test key** checks a key first (the free models endpoint, no tokens spent); a DeepSeek or OpenAI
   key is checked by the game itself (a rejected key stops the game with Retry).
3. Opened during a game (Ctrl+Comma or the menu), Settings says at the top that saving a new or cleared key ends the
   current game, and that Cancel keeps it. Saving is not blocked; Cancel (or Esc) returns to the same game.
4. The game uses the AI whose key is saved; nothing else to do. With keys for several, it uses the one picked in
   title → Options → Game → AI, otherwise the first with a key (Claude, then DeepSeek, then GPT). Mock picked there
   on purpose stays Mock. The title's "AI:" line shows which AI the next game uses.

Each key is stored separately with Windows' own encryption (Electron `safeStorage`, DPAPI) in `settings.json`. A
key is never shown again (only its last 4 characters), never sent to a page and never written to a log (the log
redacts the three variable names, `Bearer` tokens, `sk-` shaped keys and the exact saved values). **Clear key** +
**Save** removes one key. If the PC cannot encrypt, keys are kept for that session only and Settings says so. A
`settings.json` from an earlier version is moved to the current shape (version 3) on the first start: its keys are
kept, and any saved model choice (Sonnet, Opus, a DeepSeek or OpenAI model) and logs choice are dropped.

Keys can also come from the environment variables above. Precedence, per provider: the key saved in Settings, then
the environment, then (from source only) `lab/.env` as read by the engine itself. Saved keys reach the game server
only as those variables. The shell never passes `ANTHROPIC_MODEL`, `DEEPSEEK_MODEL` or `OPENAI_MODEL` and removes
them from the environment the server inherits, so the fixed models always apply (from source, `lab/.env` could
still set one, since the engine reads that file itself).

### Cost

Each provider charges its own prices; see their sites. The game is tuned for Claude Haiku 5.5.

The game's own Options (title → Options) still decide AI reasoning effort (Claude only), crew size, language and the
rest.

## Run from source (developers)

```
cd desktop
npm install
npm start
```

On Windows PowerShell, if `npm` is blocked by the execution policy ("running scripts is disabled"), use `npm.cmd`
(`npm.cmd install`, `npm.cmd start`), or run from `cmd.exe`.

`npm start` uses the sibling folders `../game-ui` and `../lab` live (override with `HL_GAME_UI_DIR` and
`HL_ENGINE_DIR`). Static file edits show after Ctrl+R; engine edits after Alt → Game → Restart game server.
In source mode the engine reads `lab/.env` itself; the shell only checks whether that file has each of the three keys (one
boolean per variable name, for Settings and the first-run window) and never reads, keeps or passes the value.

`HL_USER_DATA=<folder>` uses another user-data folder (tests). `HL_DEBUG=1` enables developer tools in a package.
`HL_TEST_WINDOW=minimized` is the test window mode for automated runs (see "Test window mode").

## Build

```
cd desktop
npm.cmd run dist
```

This runs five steps:
1. `npm run stage` (`scripts/stage-game.mjs`) copies the game into `build/game/` by allow-list: from `game-ui/`
   `server.js`, `package.json`, `server/`, `public/`, `node_modules/` (the voice packages); from `lab/`
   `package.json`, `src/`, `prompts/`, `node_modules/`.
   It skips `.env*`, `logs/`, `tools/`, `*.log`, `.git*`, `README.md`, `SYNC-*.txt` (outside `node_modules`), and a
   `.png`/`.jpg` when a `.webp` of the same name sits beside it. In `node_modules` it skips only `.bin/`, `*.d.ts`,
   `*.map` and TypeScript sources (`*.ts`, `*.mts`, `*.cts`: Node never loads them from a package), onnxruntime-node
   binaries for other platforms than `win32/x64`, and `DirectML.dll` (onnxruntime's GPU provider; the voices use the
   CPU only, see "Character voices"). Then it scans every
   staged text file for key-shaped text (Anthropic, DeepSeek and OpenAI shapes) and any `.env` file (and fails if it finds
   one), checks that `@anthropic-ai/sdk` resolves from the staged `lab/src/llm.js` and that `onnxruntime-node` and
   `phonemizer` resolve from the staged `game-ui/server/voice/index.js` (with `onnxruntime_binding.node` and
   `onnxruntime.dll` side by side), and writes
   `build/game/MANIFEST.json`. If `lab/package.json` ever gains `devDependencies`, it runs `npm ci --omit=dev` in the
   staged copy instead of copying `node_modules`. It never runs `npm install` or `npm ci` in `game-ui`: its
   `node_modules` was placed by hand with the Windows x64 files only (`kiro-runs/voice-packaging.md`).
2. `npm run test:staged` (`scripts/test-staged.mjs`) runs the contract test against `build/game` (`HL_GAME_UI_DIR`,
   `HL_ENGINE_DIR`): the staged server and engine start, play Mock games and speak a line, so a file or dependency
   the allow-list missed fails here, before the build.
3. `electron-builder --win` (`electron-builder.yml`) builds the portable exe (with the splash, a per-launch
   unpack folder and `useZip`), the only Windows target. The game sits outside the asar, in `resources/game/`, as
   plain files (the native voice runtime too).
   Only the `en-US` and `zh-CN` Electron locales are packed (`electronLanguages`; see "Release test").
4. `scripts/verify-package.mjs` checks `dist/win-unpacked` (game files, SDK, the voice model, `vocab.json`,
   `NOTICE.md`, the voice packages and the two native files; every packed game file equal to the staged one by MD5;
   no `.env`, no `logs/`, secret scan of the game files and the asar), checks that the portable exe exists and is a
   Windows exe, and prints its size (a warning above 300 MB).
5. `scripts/tidy-dist.mjs` deletes everything in `dist/` except the portable exe: `win-unpacked/` (already checked),
   `builder-debug.yml`, the `.icon-ico` cache, and any installer, blockmap or zip left by older builds.

`npm run icon` makes `build/icon.png` (512×512, the Lantern-keeper's hood from `../art/portraits_v1/player.png` on the
game's background). It skips if the file exists, so a designed icon can replace it; delete it to regenerate.

`npm run splash` makes `build/splash.bmp` (640×360, 24-bit BMP; Windows scales it with the display): the game's
bridge background (`../game-ui/public/assets/bg/bridge.webp`) with the title in the game's fonts, rendered in a hidden
Electron window and written by `scripts/bmp.mjs` (no image library). It skips if the file exists; `npm run splash --
--force` redoes it. The file is committed, so `npm run dist` does not regenerate it.

Last build (0.1.0, 2026-11-29, task 22): 1504 game files, 136.6 MB staged (secret scan: 1411 text files in
`resources/game`); portable exe 250.7 MB (262,926,374 bytes, MD5 `8dbe13645a1650353fa5c32dc83262c5`), which unpacks to 447 MB in 1,524 files.

**Automated runs always set `HL_TEST_WINDOW=minimized` and never bring a window to the front** (the e2e test, the
release test, any helper script; see "Test window mode"). `npm run dist` itself opens no window: `test:staged` runs
the game server under plain Node, and `npm run icon` / `npm run splash` draw in hidden offscreen windows.

### Character voices

game-ui speaks the AI characters' English lines (Kokoro-82M, run by onnxruntime-node on the CPU inside the game
server; `kiro-runs/voice-packaging.md`). The shell needs no setting for it: the voice files ride along with
`game-ui/server` and `game-ui/node_modules`, and the page fetches clips from `POST /api/voice` through
`hollow://game`. `GAME_UI_VOICE=0` in the environment turns them off (the server inherits it; release test q).
`desktop.log` shows `Voices: on` at start and `Voices: Kokoro-82M ready in N ms (T threads)` once a New Game warms
the model. Measured in the package: the server process at 669 MB working set (763 MB private) after the model
loaded and made a clip. `DirectML.dll` is left out: the voices ask for the CPU provider only, and on this PC the
server process never loaded that DLL (its module list), with the file or without it, and spoke without it.

Since 2026-11-29 game-ui makes each clip in a `worker_threads` worker (`server/voice/worker.js`; NOTES item 13,
resolved), so the server keeps answering everything else while a line is made. Checked in the package: the worker
loads onnxruntime-node inside Electron's `utilityProcess`, and game-ui's `tools/voice-server-check.mjs` passes against
the packaged server (release test run 9). Before the worker, each clip blocked the server's event loop for seconds,
and the proxy's reused keep-alive sockets were reset (ECONNRESET, a 502 for the page; seen in the packaged app,
reproduced with plain Node). The proxy still opens a new loopback connection per request (`src/loopback-fetch.js`).

When the page drops a voice line (the player clicked past it), it aborts the fetch, and the game server skips a line
whose request has closed. Electron 45 does not pass that abort to the `protocol.handle` handler (its Request's
`signal` never fires), so `src/request-aborts.js` tags each `hollow://game` request with its webRequest id and aborts
the upstream request when webRequest reports the error (`net::ERR_ABORTED`). Without it the dropped line was still
made and delayed the next one by its whole making time.

## Tests

| Command | What |
|---|---|
| `npm test` | unit tests of the pure modules (Node's test runner, no Electron; Node 21+ on PATH for the glob) |
| `npm run test:contract` | starts the real `game-ui/server.js` like the shell does and plays a short Mock game over the API; checks `/api/status` `providers` (fake `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` give `hasKey: true`; an engine copy without `.env` gives false) and that a keyless provider plays Mock; the voices: `voice: true`, warm 204, a Vesper line as `audio/wav` with `X-Voice-Ms`, 204 for the player and for Chinese text, the two log lines; with `GAME_UI_VOICE=0`: `voice: false`, 503, a Mock game still plays |
| `npm run test:staged` | the contract test against the staged game in `build/game` (part of `npm run dist`) |
| `npm run test:e2e` | launches the real app (Playwright's Electron support, a throwaway user-data folder) in the test window mode (`HL_TEST_WINDOW=minimized`) beside the guard (`scripts/test-guard.ps1`, which fails the run if a window of the app came to the front or was shown un-minimized): the window minimized, not focused, muted, not throttled, `requestAnimationFrame` and timers at full speed, a `capturePage` screenshot of the whole 16:9 page; title screen, the game page's bridge (footer "Version 0.1 · Desktop"; the AI line and Options → Game → API keys… each open Settings), the voices through `hollow://game` (status, warm, a WAV, the player 204) and the Voices slider, three overlapping voice requests (all 200), a voice line dropped by the page is skipped (the abort reaches the server), 16:9, F11, Ctrl+Comma on the title (three key fields labeled with their fixed models, no other option, no game note), a Mock Watch game with dialogue, Ctrl+Comma during it (the note; Cancel returns to the same running game), the same game played to its end with Ctrl held (about 35 s) and the post-game review (`review.js`, `lies.js`, `review.css` 200; `?final=1` has a role on every seat; one `.rv-card` per seat; tabs Lies and Full log; no console error), Settings on the title after the ending (no note), Exit |

| `node scripts/release-test.mjs` | the automated release test rows a, b, d, e, n, o, q, r, s on `dist/HollowLantern-<version>-portable.exe` (runs A, D, Q; `--runs`, `--exe`), in the test window mode, launched through `scripts/launch-background.ps1`, with the guard; Mock only, a throwaway user-data folder per run; refuses to start while a Hollow Lantern process runs. Not an npm script, so `package.json` (packed into the app) stays as it is |

None of them needs an API key or network. Kiro hooks (`.kiro/hooks/desktop-tests.json`) run the unit tests after the
agent saves a file under `desktop/src`, `desktop/scripts` or `desktop/test`, and the contract test after a spec task.

### Test window mode (automated runs)

The project owner works on the build PC while tests run, so automated launches must not take the screen, the
keyboard focus or the speakers. **Automated runs are minimized and muted: they always set
`HL_TEST_WINDOW=minimized` and never bring a window to the front.** Without the variable the app behaves exactly as
before (unit tests check both). In the mode (`src/test-mode.js`, wired in `window.js`, `shell-windows.js`, `main.js`):

- Every window (main, first-run Settings, Settings, the error page, which is shown in the main window) is created
  hidden and revealed with `showInactive()` then `minimize()`; nothing calls `focus()` or `show()`. A saved maximized
  or fullscreen state is not restored at start. A second launch leaves the first window where it is (logged).
  Measured: `minimize()` alone on the hidden window activated it (the e2e guard caught the main window in the
  foreground), and a modal Settings window over the minimized main window came to the foreground once the app had
  the right to take it (release test run 10, first start). So in this mode Settings is a plain top-level window
  instead of modal (`settingsOwner`); its contents and buttons are the same.
- Native message boxes always take focus, so the quit and restart questions and About are not shown: they are
  answered with their Cancel button (the safe choice, as if Esc was pressed) and logged.
- `webPreferences.backgroundThrottling: false` on every window, plus the `--disable-frame-rate-limit` switch:
  minimized, Chromium on Windows drew about one frame a second even unthrottled (10 `requestAnimationFrame` calls
  took 7 to 10 s; with the switch 30 took 10 ms). Timers ran at full speed either way.
- No sound: `--mute-audio` and `webContents.setAudioMuted(true)` for every web contents (`web-contents-created`).
  With `--mute-audio` Chromium opened no Windows audio session at all (the guard found none to mute while the page
  played voice clips; `play()` still resolved), so the voice checks pass unchanged.
- Sizes: minimized, Windows reports content bounds of 0×0 (the cause of the earlier 0-wide e2e reading). The 16:9
  logic already leaves a minimized window alone; checks read the page's `innerWidth`/`innerHeight` (the content
  size: zoom is locked at 1) and `getNormalBounds()` (the restored frame). `webContents.capturePage()` draws the
  whole page while minimized (2064×1161 device pixels for the 1376×774 content at 150 %).

Helpers for launch scripts, in `scripts/`:

- `test-guard.ps1` (with `test-guard.mjs` for Node: `startGuard`, `release`, `stop`, `guardProblems`, `TEST_ENV`)
  runs beside a launch and watches the launching process's descendants: it mutes their audio sessions in the
  Windows Volume Mixer (Core Audio `ISimpleAudioVolume.SetMute`, by process id), and records any of their windows
  that becomes the foreground window or is visible and not minimized. Windows remembers a mute per program path
  (`HKCU\...\Audio\PolicyConfig\PropertyStore`), which would leave `npm start` muted later, so the guard undoes its
  mutes when `release()` is called before the app quits, and when it stops.
- `launch-background.ps1` starts the portable exe for the release test. The exe's launcher is electron-builder's NSIS
  stub, which `HL_TEST_WINDOW` cannot reach: its installer window ("Hollow Lantern Setup: Installing", hidden behind
  the splash) took the foreground at every launch in run 10. The helper starts it with `SW_SHOWMINNOACTIVE` and
  holds `LockSetForegroundWindow` for the first 20 s (the user's own Alt or click still unlocks it); its exit code
  is the launcher's. With both, no window of a launch came to the front or was drawn, the splash included. Players
  still double-click the exe and see the splash as before.

## Shortcuts (main window)

| Key | Does |
|---|---|
| F11, Alt+Enter | toggle fullscreen |
| Ctrl+Comma | Settings |
| Ctrl+R | reload the page (a running game resumes from the URL hash) |
| Ctrl+Q | quit (asks first if a game is in progress) |
| Alt | show the menu bar: Game (Settings, Restart game server, Open logs folder, Quit), View (Toggle fullscreen, Reload, Developer tools), Help (About) |
| Ctrl+Shift+I | developer tools (source mode, or `HL_DEBUG=1`) |

The shell never takes the game's keys (Space, Enter, Ctrl, A, L, Tab, Esc, Ctrl+Enter). Browser zoom is locked; the
stage scales itself. The menu and every dialog follow the game's language (English or 简体中文).

## Where things live

All in `%APPDATA%\Hollow Lantern\` (the same folder from source and in the package, since `package.json` has
`"productName": "Hollow Lantern"`):

| What | Where |
|---|---|
| Settings (the three encrypted keys, first-run flag) | `settings.json` (a corrupt file is moved to `settings.bad.json` and defaults apply) |
| Window size, position, maximized, fullscreen | `window-state.json` |
| The game's own settings and the opening's loop counter | `Local Storage\` (the `hollow://game` origin, so they survive whatever port the server gets) |
| App log (shell + game server output, keys redacted, 2 files of 1 MB) | `logs\desktop.log`, `logs\desktop.1.log` (Alt → Game → Open logs folder) |
| Game logs (JSON per game; on from source, off in the package; no setting) | `game-ui\logs\` of the game: `..\game-ui\logs` from source, `resources\game\game-ui\logs` inside the portable exe's temp unpack folder, so the portable's game logs are lost on exit. |

## Troubleshooting

- **`npm install` cannot download Electron:** add to `desktop/.npmrc`
  `electron_mirror=https://npmmirror.com/mirrors/electron/` and
  `electron_builder_binaries_mirror=https://npmmirror.com/mirrors/electron-builder-binaries/`.
- **"The game server did not start" / "No free port":** press Try again. The shell picks a free port on
  `127.0.0.1` each start and retries on another one up to 3 times. Firewall or antivirus tools that block local
  ports can cause this; `desktop.log` has the server's own error.
- **The game server crashed:** it restarts once by itself and the title screen comes back (games in progress are
  lost: they live only in the server's memory). A second crash within a minute shows the error page with Try again,
  Open logs folder and Quit.
- **"Could not reach Anthropic" in Test key:** the PC has no route to `api.anthropic.com` (proxy, firewall). The
  game server uses the same network, so real games would fail too (the game then shows Retry).
- **SmartScreen blocks the exe:** More info → Run anyway (the build is not signed).

## Manual checklist (needs a person; the parts with a real key cost a few cents)

1. First run without a key: the Settings window opens over the title once; Play offline closes it, and it does not
   come back on the next start.
2. Paste a real Anthropic key → Test key says "valid" → Save → the title's "AI:" line shows `claude-haiku-5-5`.
   With a real DeepSeek or OpenAI key (and no Anthropic key): Save, and the title's "AI:" line names `deepseek-flash`
   or `gpt-6-luna` at once; a game with it plays (never tested with real DeepSeek or OpenAI keys).
3. Play a real game in English and one in 简体中文 (Options → Language): claims, a confrontation, a private talk, a
   death and a time rewind. Settings, menu and dialogs follow the language, never mixed.
4. Type in the player's writing field with a Chinese IME.
5. F11, Alt+Enter; drag a window edge (stays 16:9); maximize; close and start again (window and settings come back).
6. Look for a white flash at start (there should be none).
7. Kill the game server in Task Manager (one of the child processes under "Hollow Lantern"; `desktop.log` has its
   pid on the "game server ready" line) → the title comes back.
   Kill it twice within a minute → the error page.
8. Alt → Help → About: version, the AI providers with a key and their models (or Mock), Electron and Node versions.
9. Title screen: hover the "AI:" line (tooltip, underline), click it (Settings opens); Options → Game → API keys…
   (Settings opens). The footer says "Version 0.1 · Desktop" / "版本 0.1 · 桌面版".
10. (Removed: the installer and the zip are no longer built.)
11. Portable: double-click `HollowLantern-0.1.0-portable.exe`. The "Unpacking the ship…" picture appears at once
    (centered, sharp enough at your display scaling) and the game window opens within about 10 seconds. Double-click
    it again while the picture shows: one game window comes up, no error page. After quitting, no `nsXXXX.tmp`
    folder with an `app` folder inside is left in `%TEMP%`.
12. Quit during a game asks first; afterwards no `Hollow Lantern.exe` process is left in Task Manager.
13. Voices, by ear: in an English New Game the ship's opening lines and every crew introduction are spoken, each
    character in a different voice; Options → Sound → Voices changes the volume (0 = off); a Chinese game stays
    silent. Watch Task Manager: the game server process holds about 1.3 to 1.5 GB while voices play (measured with the voice worker, task 21).

## Decisions made while building (headless runs, no one to ask)

- **Versions** (latest stable on the build day): Electron 45.5.0 (bundles Node 24.22.3), electron-builder 26.18.0,
  @playwright/test 1.65.1.
- **Server process:** `utilityProcess` (see "Spike result"). Its `pid` exists only after the `spawn` event, so
  `src/forkers.js` reads it late.
- **16:9 on Windows.** `setAspectRatio(16 / 9)` on Windows constrains the outer frame, not the content, and ignores
  `extraSize` (measured: a 1430×776 content area). `src/window.js` `lockAspect` sets the frame ratio that gives 16:9
  content for the current size, refreshes it on each `resize`, and snaps the content to exact 16:9 when a drag ends.
- **Close guard** (also used by Settings' in-game note and Restart game server). It reads the game id from the page's
  `location.hash` and asks `GET /api/games/:id`; a pending choice or a game not done is in progress. The server runs
  ahead of the page, so a game it reports done counts as over only once the page has fetched its ending
  (`?final=1`, seen in the `hollow://game` proxy; `src/game-state.js`, NOTES item 12). Any failure counts as "no game
  in progress", so the app can always be closed. Returning to the title keeps the game
  resumable (Continue), so Exit there still asks.
- **Exit on the title** works: the page's `window.close()` closes the window and the app quits. Chromium allows it
  only while the page is the window's only history entry, so the shell clears the history after every load.
- **Proxy timeout.** The `hollow://game` proxy sets no timeout of its own (it used Node's `fetch`, whose undici
  defaults are 300 s; since 2026-11-29 it uses `src/loopback-fetch.js`, plain `node:http` with no timeout, see
  "Character voices"). Checked with `fetch`: a request held 95 s by the server came back intact.
- **One preload for both windows.** The error page is shown in the main window, so the main window loads
  `preload-shell.cjs` too. It exposes `window.hollowShell` only when `location.origin === 'hollow://shell'`, and every
  IPC handler of that API rejects senders that are not `hollow://shell/` pages. On the game page it exposes only the
  desktop bridge below.

- **Settings details.** The keys are the only setting (project owner, 2026-11-28: three AIs with fixed models, no
  model picker, no logs checkbox, no Advanced section). Save restarts the game server only when a key actually
  changed. Clear key takes effect on Save. Play offline
  is shown only when no key is available from any source. Esc closes Settings. Test key without typing tests the
  saved key (or the environment's); the `lab/.env` key cannot be tested from Settings because the shell never reads it.
- **First-run flag.** Set when the Settings window closes in any way, so it opens by itself only once.
- **Start-up language.** `app.getLocale()` is empty before `ready`, so the shell picks the OS language when ready, then
  follows the game page's language on every load. The error page and dialogs use the last known language.
- **Menu.** The menu shows the accelerators as labels only (`registerAccelerator: false`): `window.js` handles the keys
  in `before-input-event`, so they work with the menu hidden and never fire twice. Restart game server asks first if a
  game is in progress. The Settings window has no menu.
- **Logs.** `desktop.log` is written synchronously (small volume; the last lines before a crash are on disk) and
  rotated at 1 MB to `desktop.1.log`. In source mode the log is also echoed to the console.
- **Packaging.** `electron-builder.yml` also packs `build/icon.png` (window and About icon at run time). Electron fuses:
  `runAsNode` off (the utility process does not need it), `NODE_OPTIONS` and `--inspect` off, app only from the
  asar, cookie encryption on. Staging leaves `logs`/`tools` folders inside `node_modules` alone: an early filter that
  dropped every folder named `logs` broke `@opentelemetry/api` (a dependency of the SDK).
- **Shared user data.** Source and packaged runs share `%APPDATA%\Hollow Lantern\` (settings, key, window, the game's
  `localStorage`). The checkpoint's earlier runs used `%APPDATA%\hollow-lantern-desktop\`, which is no longer used and
  can be deleted.
- **Hooks** call `node --test ...` directly instead of `npm --prefix desktop ...`, because PowerShell may block
  `npm.ps1`.
- **Shell fonts.** `hollow://shell/game-fonts/` mirrors `game-ui/public` but serves only `css/fonts-zh.css` and
  `assets/fonts/*`.
- **Permissions.** The game needs none; the session denies every permission request except fullscreen.

## The game page's desktop bridge

Added 2026-11-28, because a player could not find where to enter a key (the first-run window opens once, the game's
own Options did not reach the key Settings, and Ctrl+Comma cannot be discovered). On `hollow://game` in the main
window, `preload-shell.cjs` exposes through `contextBridge`:

```js
window.hollowDesktop = { isDesktop: true, version: '0.1.0', openSettings() }   // openSettings() resolves to true/false
```

- No key, no settings and no state cross it. `openSettings()` sends one IPC call, `hollow-game:openSettings`, which
  the main process accepts only when the sender is the main window's own webContents and the calling frame is its
  top frame on `hollow://game/` (`ipc-guard.js` `isGameSender`); otherwise it is refused and logged.
- The version reaches the sandboxed preload as a renderer switch (`webPreferences.additionalArguments`,
  `--hollow-desktop-version=<version>`, `window.js` `desktopBridgeArgs`, plain version strings only). The Settings
  window gets no switch, so it never has the bridge.
- The window keeps `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity` and the `hollow://` origin.
- game-ui uses it only when it exists: the footer "Version 0.1 · Desktop" / "版本 0.1 · 桌面版" (instead of the web
  demo label), a clickable "AI:" line with a tooltip, and an "API keys…" / "API 密钥…" button under Options → Game
  → AI, shown only outside a game (the game-ui owner's fix, sync44: saving keys restarts the server and ends the game). In a browser nothing changes (release test h).
- After Save the shell restarts the server and loads `hollow://game/` again, so the title's "AI:" line fetches the new
  `/api/status` by itself.
- The first-run Settings window is unchanged: it still opens by itself only once.

## What was checked, and how

Driven with Playwright's Electron support or raw Chrome DevTools Protocol, each run with a throwaway user-data folder
and Mock games. Only an obviously invalid key was ever used (Anthropic answered 401).

- Tasks 4 and 5: title at `hollow://game/`; window title, background, `ready-to-show`; first content size 1376×774
  on a 1707×912 work area; F11, Alt+Enter, zoom lock, user agent token, no background throttling; Watch and New Game;
  Ctrl+R resumes; close guard; Exit; window bounds and `localStorage` remembered; no process left behind.
- Task 7: a full start/stop cycle in `desktop.log`; a fake key printed by a fake game server came out `[redacted]`.
- Task 8: with the real `safeStorage`, a fake key survived a restart and `settings.json` held no plain text.
- Task 9: with a copy of `lab/` without `.env` (copied by a filter that skips `.env*` by name, never opening them):
  first run opened Settings once (not on the next start); the game page has no `hollowShell`; an invalid key tested
  "rejected (401)"; Save restarted the server with the key (`/api/status` `hasKey: true`, title "AI: claude-haiku-5-5");
  after a restart Settings showed "Saved key ····ABCD"; Clear key + Save returned to Mock; with the game in 简体中文
  the Settings window was wholly Chinese; with `HL_GAME_UI_DIR` pointing at an empty folder the error page appeared,
  and Try again loaded the game once a server was put there.
- Task 10: the menu (in Chinese on this PC) with the items above; Alt showed the hidden menu bar; killing the server
  process restarted it once and reloaded the title; killing it again within a minute showed the error page; Try again
  brought the title back.
- Task 11: `dist/win-unpacked/Hollow Lantern.exe` started with `PATH=C:\Windows\System32` (no `node` found), used the
  game from `resources/game`, found no key, opened first-run Settings, and played a Mock Watch game.
- Task 12: `npm run test:e2e` passes (5 tests).
- Task 16 (three providers), from source against the staged game (no `lab/.env`), fake keys only: a version 1
  `settings.json` (Sonnet chosen) opened first-run Settings with the Sonnet choice kept and the file rewritten as
  version 2; the DeepSeek and OpenAI model placeholders showed `deepseek-flash (default)` and `gpt-6-luna (default)`;
  typing a key hid Play offline; a model `bad name` was refused with the provider named; Save with a fake DeepSeek
  key and an OpenAI model gave `/api/status` `providers.deepseek.hasKey: true` and `providers.openai.model`; the file
  held no plain key and `desktop.log` did not contain it; with the game in 简体中文 the Settings window was Chinese.
  (The model choice and model fields were removed in task 19.)
- Task 19 (three fixed AIs, the in-game note): `npm test` 165 tests, `npm run test:contract` 9, `npm run test:e2e` 8
  (from source with `HL_GAME_UI_DIR` / `HL_ENGINE_DIR` on the staged game, so no `lab/.env`), then the release test
  rows i to m below on the portable exe.
- Portable start-up fix (splash, per-launch unpack folder, and the zip that was built then), on the build PC with the real exe: the splash
  window existed 0.5 s after the launch; "game server ready" came at 36.2 s and the game window at 36.6 s, from
  `%TEMP%\nsXXXX.tmp\app`. Two launches 10 s apart: the window and "game server ready" at 64 s (two unpacks
  sharing the disk), the second launcher ended by itself at about 89 s, one window, one server, no error in
  `desktop.log`. Each quit logged "game server stopped; quitting" and left no unpack folder. The unzipped zip:
  "game server ready" at 2.1 s, window at 2.4 s (unzipping with PowerShell took 36 s).

- Task 20 (voices, review, start-up; 2026-11-29): `npm test` 174 tests, `npm run test:contract` 11 (also as
  `test:staged` on `build/game`), `npm run test:e2e` 11 (from source with `HL_GAME_UI_DIR` / `HL_ENGINE_DIR` on the
  staged game, so no `lab/.env`), then release test run 8 below. DirectML: the staged server spoke with
  `DirectML.dll` deleted from a copy, and neither that copy nor the full one loaded it (process module list); the
  packaged server did not load it either. The proxy's ECONNRESET was reproduced with plain Node (one reset in every
  round of three overlapping requests with `fetch`, none with a new connection per request).

- Task 21 (the voice worker, the page's aborts; 2026-11-29): `npm test` 178 tests, `npm run test:contract` 11 (also
  as `test:staged`), `npm run test:e2e` 12 (from source on the staged game). The e2e 16:9 test read a 0-wide
  window in three runs in a row and passed in the next two, with no change in between that touches windows (the PC
  was at 54 to 94 % CPU from other programs); its failure message now carries the window state. Electron's
  `protocol.handle` signal was checked with a throwaway Electron script: the page's fetch rejected with AbortError
  at 0.3 s, the handler's `req.signal` was still not aborted 3 s later, and `webRequest.onErrorOccurred` reported
  `net::ERR_ABORTED` for the same request id at once. Then release test run 9 below.

- Task 22 (the test window mode; 2026-11-29): `npm test` 190 tests (`test/test-mode.test.mjs`: the mode switch, the
  switches, the reveal and focus helpers, the message box answer, the Settings owner, and the main and Settings
  windows built with fake Electron objects in both modes), `npm run test:contract` 11 (also as `test:staged`),
  `npm run test:e2e` 13 (from source on the staged game, minimized, the guard clean), then release test run 10 below.

Not checkable headless (see the manual checklist): a real key, real games, the absence of a white flash to the eye,
a mouse drag of the window edge, a Chinese IME, the About dialog, the tooltip as a person sees it (only its text was checked), real DeepSeek and
OpenAI keys, and whether Kiro runs the hooks. Also: how the voices sound (only that a WAV was made and `play()`
started), and the start-up time with antivirus scanning on (Defender's real-time protection is off on the build PC).

## Release test

Run on the build PC (Windows, 1707×912 work area, OS language Chinese) with the final `dist/` files,
as a judge would: no copy running, no unpack folder in `%TEMP%`, a new throwaway user-data folder (`HL_USER_DATA`)
for every cold start, Mock games only, no API key anywhere. The app was driven over the Chrome DevTools Protocol
(`--remote-debugging-port`, Playwright `connectOverCDP`; `_electron.launch` cannot attach to a package whose fuses
turn `--inspect` off). Times are from the launch to the line in `desktop.log`.

### Portable cold start: what was tried (portable target only, one change at a time, 2 runs each)

| Try | Portable exe | "game server ready" | Kept? |
|---|---|---|---|
| Before (default locales, compression "normal"), rebuilt today | 117.3 MB | 32.9 s, 33.4 s | |
| + only `en-US` and `zh-CN` locales (`electronLanguages`) | 110.0 MB | 23.3 s, 23.7 s | yes |
| + compression "store" (on top of the locales) | 331 MB | 22.7 s, 19.3 s | no: 0 to 4 s for 3× the size |
| + skip TypeScript sources in `node_modules` (356 files, 3.6 MB) | 109.7 MB | 19.3 s, 19.9 s | yes |
| + remove `dxcompiler.dll` (WebGPU shader compiler, 24.6 MB) in an afterPack hook | 103.8 MB | 19.4 s, 18.6 s | no: under 1 s, within noise, and removing a Chromium file has a risk |

Kept: the locales and the TypeScript pruning, compression "normal". The splash shows 0.1 to 0.3 s after the launch in
every run. The unpack time follows the number of bytes written more than the archive size (antivirus scans each
file as it is written).

### Start-up with the voices (2026-11-29): what was tried

One change at a time, each a cold start with a new user-data folder, measured by a script (launch → the splash
window, "game server ready" in `desktop.log`, the title screen visible on the page). Series 1 ran right after the
builds; series 2 later, on a quieter PC, for the rows that matter. Windows Defender real-time protection is **off**
on this PC (`Get-MpComputerStatus`), so antivirus scanning could not be measured here; the times are unpacking and
disk writes only.

| Try | Portable exe | "game server ready" (series 1) | (series 2) | Title screen | Kept? |
|---|---|---|---|---|---|
| Before the voices: the 2026-11-28 build | 109.7 MB | 19.2 s, 18.8 s | 17.0 s, 16.9 s | 19.6 s, 19.3 s / 17.5 s, 17.3 s | |
| + the voices (`game-ui/node_modules`, model), `DirectML.dll` kept, 7z "normal" | 210.4 MB | 30.9 s, 30.3 s | | 31.7 s, 31.1 s | needed |
| − `DirectML.dll` (not loaded with the CPU provider, see "Character voices") | 202.2 MB | 30.3 s, 30.6 s (again: 31.0 s, 30.4 s) | 22.5 s, 22.5 s | 31.2 s, 31.4 s / 23.0 s, 23.0 s | yes: 8.6 MB smaller, the time within noise |
| + compression "maximum" | 202.2 MB (1 byte more) | 32.9 s, 30.5 s | | 33.7 s, 31.2 s | no: nothing gained |
| + compression "store" | 448.7 MB | 18.3 s, 18.1 s | | 19.0 s, 18.9 s | no: 2.2× the size |
| + `portable.useZip: true` (compression "normal") | 250.7 MB | 8.8 s, 8.6 s (release test a: 8.5 s) | 6.3 s, 6.3 s, 6.2 s, 6.0 s | 10.0 s, 9.4 s / 6.7 s, 6.7 s, 6.7 s, 6.5 s | **yes** |

Why `useZip` wins: without it, the NSIS launcher writes the 7z archive (202 MB) into `%TEMP%`, extracts it with
LZMA into `7z-out\` (447 MB) and then copies `7z-out\` into `app\` (447 MB again): about 1.1 GB written. "store"
drops the LZMA work (about 12 s) and keeps the writes. With `useZip`, NSIS's own `File /r` decompresses each file
(zlib) straight into `app\`: 447 MB written once. The price is 49 MB more download than 7z "normal". With
antivirus on, every written file is scanned, so the triple write would cost more there; not measured. The splash
appeared 0.36 to 0.99 s after the launch in every run. Not dropped: `phonemizer/dist/phonemizer.cjs` (1.3 MB, never
loaded; the voice thread asked to keep it) and Chromium files (`dxcompiler.dll` was tried on 2026-11-28).

### Results with the final build

Run 10, 2026-11-29 (task 22), with the build that adds the test window mode, the exe now in `dist/` (250.7 MB,
262,926,374 bytes, MD5 `8dbe13645a1650353fa5c32dc83262c5`). Before the run, every staged file was checked by MD5
against the current sources: 1504 files (184 `game-ui`, 1320 `lab`), none different, no source file missing, every
file under `game-ui/server/` staged; verify-package found every packed file equal to the staged one. Driven by
`node scripts/release-test.mjs` (kept in `scripts/`), all in the test window mode: `HL_TEST_WINDOW=minimized`, each
launch through `scripts/launch-background.ps1`, one guard (`scripts/test-guard.ps1`) over the whole run. Three cold
starts, each with a new user-data folder in `%TEMP%` that was deleted afterwards: A (a, b, n, o, r, s), D (d) and
Q (q); each ended with e. No `ANTHROPIC_*`, `DEEPSEEK_*` or `OPENAI_*` variable was set, no key was typed, and
every game was Mock. The owner was using the PC (Chrome in the foreground before and after each probe).

| Check | Result | Times |
|---|---|---|
| a. Portable, cold first launch | pass: first-run Settings opened by itself (title "设置", the OS language; "first run with no API key" logged), minimized; Play offline closed it; the game ran from `%TEMP%\nsl660C.tmp\app\resources\game`; "test window mode" logged | "game server ready" 8.2 s, title 9.0 s. All cold starts: ready 7.3 to 8.2 s, title 7.9 to 9.0 s |
| b. Play (portable) | pass: the English title had no Chinese characters; `/api/status` no key for all three, models `claude-haiku-5-5`, `deepseek-flash`, `gpt-6-luna`, `voice: true`; Mock Watch game: 12 different lines in 12 clicks; in-game Options → Language → 简体中文 switched the running game (`data-lang` zh); no ERROR in `desktop.log`, no console error | |
| d. Double launch 10 s apart (portable) | pass: 1 game window, 1 "game server ready" line, the second launcher ended by itself (exit code 0), "second launch: test window mode, the window stays in the background" logged, no ERROR | ready 7.3 s; second launcher ended 10.4 s after its start |
| e. Quit cleanly (after A, D, Q) | pass every time: Exit on the title; launcher exit code 0; "game server stopped; quitting" logged; no `Hollow Lantern.exe` process left; no new `nsXXXX.tmp\app` folder left | 1.8 to 2.0 s after Exit |
| n. Voices on | pass: `/api/status` through `hollow://game` has `voice: true` | |
| o. English New Game is voiced (muted) | pass: Options → Sound shows the Voices slider; after New Game the warm request (204), then 5 clips, each 200 `audio/wav`; 1 `play()` on a `blob:` URL, resolved; 3 app processes run with `--mute-audio`; no console error | first clip 4.4 s after New Game |
| q. `GAME_UI_VOICE=0` | pass: `/api/status` `voice: false`; no voice request; Options → Sound has no Voices slider and says "Character voices are not installed on this computer."; an English Mock New Game played its opening (11 different lines in 20 s); "Voices: off (model or packages missing, or GAME_UI_VOICE=0)" logged; no ERROR, no console error | ready 7.4 s, title 7.9 s |
| r. Post-game review (zh, then en) | pass in both: a Mock Watch game (8 seats) to its end with Ctrl held, minimized; one `?final=1` request, a role on all 8 seats; the review opened 8 `.rv-card`; tabs 2 and 3 opened with content; the English review had no Chinese characters; no console error; then back to the title | to the end: 32.2 s (zh), 52.7 s (en) |
| s. Voice log lines | pass: `[server]   Voices: on (Kokoro-82M, loads with the first line)` and `[server]   Voices: Kokoro-82M ready in 2092 ms (6 threads)` | |
| No window came to the front | pass: the guard watched 186 s (1164 checks, 37 processes): no foreground window and no un-minimized window of the app or of its launcher (not even the splash). It found no audio session to mute (with `--mute-audio` Chromium opened none) | |

Before the fixes, the same run (first try of run 10) showed two problems, both caught by the guard: the first-run
Settings window (modal over the minimized main window) became the foreground window at 9.6 s, and the launcher's
"Hollow Lantern Setup: Installing" window came to the front at every launch. Probes of the launcher alone (12 s
each, killed afterwards): started with `SW_HIDE` its installer window was still shown; with `SW_SHOWMINNOACTIVE`
nothing was drawn but it still took the foreground; with `SW_SHOWMINNOACTIVE` and the foreground lock nothing came
to the front; with a normal start and the lock the splash showed (6 s) and nothing took the foreground.
Rows c, f to m and p were not rerun (not asked); their results are those of runs 8 and 9 below.

Run 9, 2026-11-29 (task 21), with the build that packs game-ui's voice worker and the shell's abort fix, the exe then
in `dist/` (250.7 MB, 262,924,084 bytes, MD5 `093135f89ce30a2c4ef6467417afce4b`). Before the run, every staged file
was checked by MD5 against the current sources: 1504 files (184 `game-ui`, 1320 `lab`), none different, and every
file under `game-ui/server/` is staged (`server/voice/worker.js` included; verify-package now requires it and found
every packed file equal to the staged one). Driven by a temporary Playwright script over CDP, in six cold starts,
each with a new user-data folder that was deleted afterwards: A (a, b, r, n, s, the voice checks, o, p), T1 and T2
(cold start only), D (d) and Q (q); each ended with e. No `ANTHROPIC_*`, `DEEPSEEK_*` or `OPENAI_*` variable was set,
no key was typed, and every game was Mock. **The PC was busy** during this run (other programs at 54 to 94 % CPU,
`Win32_Processor.LoadPercentage`), so start-up and voice times are slower than in run 8. An earlier build of the
same day (the worker, without the abort fix) ran A once: everything passed except the abort check through
`hollow://game` (see that row); its cold start was "game server ready" 7.0 s, title 7.5 s.

| Check | Result | Times |
|---|---|---|
| a. Portable, cold first launch | pass: first-run Settings opened by itself (title "设置", the OS language; "first run with no API key" logged), Play offline closed it; the game ran from `%TEMP%\nss5CC9.tmp\app\resources\game`, which holds `game-ui\server\voice\worker.js` | splash 0.46 s, "game server ready" 9.7 s, title 10.6 s. All cold starts: splash 0.31 to 0.46 s, ready 8.8 to 9.7 s, title 9.9 to 10.6 s |
| b. Play (portable) | pass: the English title had no Chinese characters; `/api/status` no key for all three, models `claude-haiku-5-5`, `deepseek-flash`, `gpt-6-luna`, `voice: true`; Mock Watch game: 12 different dialogue lines in 12 clicks; in-game Options → Text → 简体中文 switched the running game to Chinese (`data-lang` zh, Chinese lines); no ERROR in `desktop.log`, no console error | |
| d. Double launch 10 s apart (portable) | pass: 1 game window, 1 "game server ready" line, the second launcher ended by itself (exit code 0), no ERROR | ready 11.3 s; second launcher ended 12.1 s after its start |
| e. Quit cleanly (after A, T1, T2, D, Q) | pass every time: Exit on the title; launcher exit code 0; "game server stopped; quitting" logged; no `Hollow*` process left; no new `nsXXXX.tmp\app` folder left | 2.3 to 3.3 s after Exit (run 8: 1.5 to 1.7 s; the busy PC; the earlier build's A took 5.4 s) |
| n. Voices on | pass: `/api/status` through `hollow://game` has `voice: true` | |
| o. English New Game is voiced | pass: Options → Sound shows the Voices slider; after New Game the warm request (204), then 7 clips, each 200 `audio/wav`, the first 2.1 s after New Game; 3 `Audio.play()` calls on `blob:` URLs, all resolved; no console error | |
| p. Chinese game silent | pass: a Chinese Mock New Game, 25 s of the opening: only the warm request (204), no clip asked, no `play()`, Chinese text on screen and no English word, no console error | |
| q. `GAME_UI_VOICE=0` | pass: `/api/status` `voice: false`; no voice request; Options → Sound has no Voices slider and says "Character voices are not installed on this computer."; an English Mock New Game played its opening (8 different screens in 20 s); `desktop.log` "Voices: off (model or packages missing, or GAME_UI_VOICE=0)"; no ERROR, no console error | ready 8.8 s, title 9.9 s |
| r. Post-game review (zh, then en) | pass in both: `js/review.js`, `js/lies.js`, `css/review.css` 200; a Mock Watch game (8 seats) to its end with Ctrl held; one `?final=1` request, a role on all 8 seats; "赛后复盘" / "Post-game review" opened 8 `.rv-card`; tabs 谎言, 完整记录 / Lies, Full log opened with content; the English review had no Chinese characters; no console error; then 返回标题 / Title | to the end: 41 s (zh, counted from Watch), 50 s (en) |
| s. Voice log lines | pass: `[server] Voices: on (Kokoro-82M, loads with the first line)` and `[server] Voices: Kokoro-82M ready in 2798 ms (6 threads)` (the earlier build: 1386 ms); no "could not load the model" or "voice worker" error | |
| Voice checks through `hollow://game` | pass: warm 204; a Vesper line 200 `audio/wav`, 573,644 bytes, `RIFF`, `X-Voice-Ms` 7315; the player 204; Chinese text 204; three overlapping requests all 200, while `/api/status` answered 233 times, at most in 40 ms | overlapping: 10.7 s, 21.4 s, 27.4 s |
| game-ui's `tools/voice-server-check.mjs`, run from `game-ui/` against the packaged server (`http://127.0.0.1:<port>` from `desktop.log`) | pass, all checks: status, warm, player and Chinese 204; `/api/status` worst 10 ms while the model loaded; four lines at once all `audio/wav` (made in 3.0 to 4.1 s), `/api/status` worst 28 ms over 126 calls; "a dropped line is skipped" (A done 7.1 s, C made in 4.6 s and done 11.6 s). The earlier build passed it too | |
| The worker inside `utilityProcess` | pass: the game server process (pid from "game server ready") loaded `onnxruntime_binding.node` and `onnxruntime.dll` from the unpack folder, no `DirectML.dll`; no error from the worker in `desktop.log` | |
| Server RAM after the model loaded | 1,530 MB working set, 2,387 MB private, 28 threads (after about 20 clips); the earlier build's A: 1,287 MB / 1,320 MB. Run 8 (no worker): 669 MB / 763 MB | |
| Abort check (optional check 6) through `hollow://game` | pass: A, then B (aborted 50 ms after it was asked; the page's fetch ended with AbortError at 0.07 s), then C. C ended 6 ms after A's end plus C's own making time (A done 13.9 s, C made in 8.5 s, done 22.4 s); the same three with no abort: B made (9.4 s), C done 31.7 s. The earlier build (worker, no abort fix) failed it: C done 14.5 s against 13.9 s with no abort, because the proxy never closed the server's request (Electron's `protocol.handle` signal does not fire), which led to `src/request-aborts.js` | |

Rows c and f to m were not rerun: they cover the shell and Settings, which task 21 did not change; their
results are those of run 8 below.

Run 8, 2026-11-29, with the build that packs the voices and the post-game review (`portable.useZip`, no
`DirectML.dll`, the loopback proxy), the exe then in `dist/` (MD5 `6f9a1bfa5a8bbac87ac0b11d3494dc30`). Before the
run, every staged file was checked by MD5 against the current sources: 1503 files (183 `game-ui`, 1320 `lab`), none
different; verify-package checked that every packed file equals the staged one. The voice-only files also match the
snapshot in `kiro-runs/voice-packaging.md`: `server/voice/index.js`, `kokoro.js`, `cast.js`, the model
(`87d84f82…`), `onnxruntime_binding.node` and `onnxruntime.dll` (`DirectML.dll` matches in the source and is left
out on purpose). As expected, `menus.js`, `dialogue.js`, `director.js` and `opening.js` differ from that snapshot
(the review work) and equal the current source; `server.js`, `package.json`, `voice.js` and `main.js` match it.
Driven by a temporary Playwright script over CDP, with real key presses for Ctrl+Comma and Alt+G, Enter (Windows
`SendKeys`), in five runs: A (a, b, f, i, j, k, l, n, o, p, r, s), G (g, m part 1, in a new user-data folder),
M (m part 2, in G's folder), D (d) and Q (q); each ended with e. Every user-data folder was new and deleted
afterwards. The environment had no `ANTHROPIC_*`, `DEEPSEEK_*` or `OPENAI_*` variables except where row m sets
models on purpose; only fake keys were typed and no game ever ran with a key. Rows c and h were not asked for this
time and are from earlier runs.

| Check | Result | Times |
|---|---|---|
| a. Portable, cold first launch | pass: first-run Settings opened by itself (title "设置", the OS language), Play offline closed it; the game ran from `%TEMP%\nsc3347.tmp\app\resources\game` | splash 0.64 s, "game server ready" 8.5 s, title 9.3 s (later cold starts: 6.0 to 6.3 s, title 6.5 to 6.7 s) |
| b. Play (portable) | pass: the English title (set in `hl-settings`) had no Chinese characters; in a running game Options → Text → 简体中文 switched the game to Chinese; `/api/status` no key for all three, models `claude-haiku-5-5`, `deepseek-flash`, `gpt-6-luna`; Mock Watch game: 12 different dialogue lines in 12 clicks; no ERROR in `desktop.log`, no console error | |
| d. Double launch 10 s apart (portable) | pass: 1 window, 1 "game server ready" line, the second launcher ended by itself (exit code 0), no error | ready 6.2 s; second launcher ended 8.2 s after its start |
| e. Quit cleanly (after runs A, G, M, D, Q) | pass every time: Exit on the title; launcher exit code 0; "game server stopped; quitting" logged; no `Hollow Lantern` process left; no `nsXXXX.tmp\app` folder left | 1.5 to 1.7 s after Exit |
| f. Footer | pass: "版本 0.1 · 桌面版" in Chinese, "Version 0.1 · Desktop" in English | |
| g. Settings from inside the game | pass (run G): the AI line has the tooltip "点击输入或更改 API 密钥"; clicking it opened Settings (Esc closed it); title Options → 游戏 → "API 密钥…" opened Settings; a fake DeepSeek key + Save: the title said "AI：deepseek-flash" without any reload by the test; `/api/status` DeepSeek `hasKey: true`, Anthropic and OpenAI false; URL `hollow://game/`; the key was in neither `settings.json` nor `desktop.log`. (In run A the title said "AI：离线模式" here, because the script had picked Mock in the game's Options earlier; Mock chosen on purpose stays Mock, as designed.) | Save → DeepSeek on the title 0.6 s |
| i. Options during a Mock game | pass: in-game Options → Game has no "API keys…" (English) and, after switching to 简体中文, 游戏 has no "API 密钥…" | |
| j. Settings during a Mock game | pass: Alt+G, Enter in English and Ctrl+Comma in Chinese each opened Settings with the note at the top ("A game is in progress. Saving a new or cleared key restarts the game server and ends that game. Cancel keeps it." / "当前有一局游戏正在进行。保存新的或清除的密钥会重启游戏服务，这局游戏将会结束。按“取消”可保留这局游戏。"); Cancel returned to the same game (same URL hash, not done) | |
| k. Settings on the title | pass: Ctrl+Comma on the title, and title Options → Game → API keys…, showed no note | |
| l. First-run Settings layout | pass: exactly 3 key fields, headed "Anthropic（Claude Haiku 5.5）", "DeepSeek（DeepSeek Flash）", "OpenAI（GPT-6 Luna）"; buttons 测试密钥, 清除密钥 (one per key), 以离线模式游玩, 取消, 保存; no radio, checkbox, text field or list | |
| m. Fixed models | pass: after Save with a fake Anthropic key, `/api/status` model `claude-haiku-5-5`, `hasKey: true`, title "AI：claude-haiku-5-5". Then the folder's `settings.json` was turned into a version 2 file with `claude-sonnet-5-5` chosen (`modelExplicit`), `deepseek-pro` / `gpt-old` models and logs on, and the app was started with `ANTHROPIC_MODEL=claude-opus-5-5`, `DEEPSEEK_MODEL` and `OPENAI_MODEL` set: `/api/status` models `claude-haiku-5-5`, `deepseek-flash`, `gpt-6-luna`; both saved keys kept; the file was rewritten as `{ version: 3, keysEnc, firstRunDone }`; no Settings window | warm relaunch: title 6.5 s |
| n. Voices on | pass: `/api/status` through `hollow://game` has `voice: true` | |
| o. English New Game is voiced | pass: `POST /api/voice {warm}` 204, then the ship's opening line 200 `audio/wav` 5.7 s after New Game, and the page's `Audio.play()` resolved on its `blob:` URL; Options → Sound shows the Voices slider; no console error | |
| p. Chinese game silent | pass: a Chinese Mock New Game, 25 s of the opening: only the warm request (204), no clip asked, no `play()`, Chinese lines on screen, no console error | |
| q. `GAME_UI_VOICE=0` | pass: `/api/status` `voice: false`; the page asked for no voice; Options → Sound has no Voices slider and says "Character voices are not installed on this computer."; an English Mock New Game played its opening (3 lines in 20 s); `desktop.log` "Voices: off (model or packages missing, or GAME_UI_VOICE=0)", no ERROR, no console error | ready 6.3 s |
| r. Post-game review (zh, then en) | pass in both: `js/review.js`, `js/lies.js`, `css/review.css` 200 through `hollow://game`; a Mock Watch game (8 seats) played to its end with Ctrl held; the page made one `?final=1` request, which has a role on all 8 seats; `.end-menu .btn.review` ("赛后复盘" / "Post-game review"); clicking it opened `.m-review` with 8 `.rv-card`; tabs 2 and 3 (谎言, 完整记录 / Lies, Full log) opened with content; the English review had no Chinese characters; no console error. Then the ending's 返回标题 / Return to title and Ctrl+Comma on the title: no in-game note | to the end: 49 s (zh), 59 s (en) |
| s. Voice log lines | pass: `[server] Voices: on (Kokoro-82M, loads with the first line)` and `[server] Voices: Kokoro-82M ready in 2479 ms (6 threads)` | |
| Server RAM after the model loaded | 669 MB working set, 763 MB private (the game server process, after the warm-up and one clip); its native modules: `onnxruntime_binding.node` and `onnxruntime.dll` from the unpack folder, no `DirectML.dll` | |
| Overlapping voice requests | pass: three overlapping `/api/voice` requests through `hollow://game` all 200. In the first run of this build's predecessor (Node's `fetch` in the proxy), two of them came back 502 ("game server unreachable (fetch failed)"), which led to `src/loopback-fetch.js` | 10.0 s, 20.6 s, 26.0 s |
| Optional check 6: abort | (Corrected in run 9: through `hollow://game` the abort never reached the server, since Electron's `protocol.handle` signal does not fire; the server-side close below was seen with plain Node only.) the abort reaches the server (the aborted fetch ended at 0.26 s; with plain Node the server's socket closed at once), but the server made the clip anyway: the short line queued behind a long line and an aborted long one came back at 25.6 s, the same as with no abort (26.0 s). Cause: the synthesis blocks the server's event loop, so it takes the next job before it sees the close event (NOTES item 13). Reported, game-ui unchanged | |

**utilityProcess works.** A throwaway script ran `utilityProcess.fork('../game-ui/server.js', [], { cwd, env,
stdio: 'pipe' })` under Electron 45.5.0 (bundled Node 24.22.3). The ES-module entry with top-level `await` loaded,
the server answered `GET /api/status` about 0.5 s after the fork, and `kill()` ended it in under 10 ms. So the shell
uses `utilityProcess` (`src/forkers.js` `utilityForker`). The `child_process.fork` + `ELECTRON_RUN_AS_NODE`
fallback (`nodeForker`) stays in the code: the contract test uses it with plain Node, and it is the way out if a
later Electron breaks the utility process (the `runAsNode` fuse would then have to be turned back on).
