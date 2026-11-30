# Requirements Document

## Introduction

Hollow Lantern is played today in a browser: `game-ui/server.js` (port 5180) serves the game page and a JSON API, and
imports the game engine and prompts from `lab/`. This feature turns it into a **local desktop window application**
for Windows that a player (or a hackathon judge) downloads as one portable `.exe` and plays without installing,
and without Node.js, a browser or a terminal.

The desktop app is a **shell** (Electron) around the existing game. `game-ui/` and `lab/` stay the single source of
truth for every game feature and are not modified by this feature: other agents keep editing them while this work
happens, and the desktop app must keep working with their latest version. Everything new lives in `desktop/`.

Terms: *shell* = the Electron app in `desktop/`. *Game server* = `game-ui/server.js` running in a child process.
*Game page* = `game-ui/public/index.html` shown in the main window. *Shell pages* = the shell's own settings and
error pages. *Mock mode* = games without an API key (canned lines).

## Requirements

### Requirement 1: Start the game as a desktop app

**User Story:** As a player, I want to double-click Hollow Lantern and land on its title screen in a game window, so
that it feels like a game and not a web page.

#### Acceptance Criteria

1. WHEN the player starts the app THEN the shell SHALL start the game server, wait until it answers
   `GET /api/status`, and show the game page's title screen in the main window.
2. WHEN the game server has not answered within 20 seconds THEN the shell SHALL show its error page with the reason,
   a "Try again" button and an "Open logs folder" button.
3. The main window SHALL be shown only once the page is ready to paint, with the game's dark background color
   (`#07061a`) behind it, so no white flash appears.
4. The main window SHALL be titled "Hollow Lantern" and use the app icon.
5. WHEN a second copy of the app is started THEN the shell SHALL focus the running window instead of starting another
   game server.
6. The app SHALL start in Mock mode with no configuration when no API key is available (Requirement 4).

### Requirement 2: A proper 16:9 game window

**User Story:** As a player, I want the window to keep the game's 16:9 shape, go fullscreen, and remember how I left
it, so that the stage is never cropped or stretched.

#### Acceptance Criteria

1. On first launch the content area SHALL be the largest 16:9 size that fits within 85% of the primary display's work
   area, capped at 1600×900.
2. The window SHALL keep a 16:9 content aspect ratio while resizing, with a minimum content size of 960×540.
3. WHEN the player presses F11 or Alt+Enter THEN the shell SHALL toggle fullscreen; the game page letterboxes itself.
4. The shell SHALL save the window's bounds, maximized and fullscreen state on close and restore them on the next
   launch. IF the saved bounds are not visible on any connected display THEN the shell SHALL fall back to the
   first-launch size, centered on the primary display.
5. The page SHALL NOT be zoomable (no Ctrl+wheel, Ctrl+plus/minus/0 or pinch zoom); the stage scales itself.
6. The menu bar SHALL be hidden; pressing Alt SHALL reveal it (Requirement 6).

### Requirement 3: Every current game feature works unchanged

**User Story:** As a player, I want the desktop app to be the same game as the web demo, so that nothing is lost.

#### Acceptance Criteria

1. The shell SHALL serve the unmodified `game-ui` page and API, so that every current feature works as in the browser:
   New Game and Watch, the opening, meetings, challenges and confrontations with witnesses, role claims (built and
   typed in the player's own words), votes and runoffs, private talks, Wolf talk, night actions, the time rewind with
   time shards, Log, Case file, Options (language, AI reasoning effort, crew size 8/10/12, challenges per day, seed,
   reveal, opening), the look-ahead prefetch, the Retry panel when the API fails, and the ending with every role revealed.
2. The game page's own settings and the opening's loop counter (both in `localStorage`) SHALL persist across app
   launches, independent of the port the game server happens to use.
3. WHEN the page is reloaded (Ctrl+R or the menu) during a game THEN the game SHALL resume from the URL hash, as in
   the browser.
4. Sound effects SHALL be allowed to play before the player's first click (the opening's alarm).
5. Typing in the player's writing field SHALL work with a Chinese IME.
6. WHEN the player chooses Exit on the title screen THEN the app SHALL quit (Requirement 5.4 applies).
7. The shell SHALL NOT keep the page in the background-throttled state when the window is minimized or hidden, so
   that Watch mode and Auto keep running.

### Requirement 4: AI settings (API key and model)

**User Story:** As a player, I want to paste my Anthropic API key once in a settings window, so that the characters
are played by Claude, without editing files.

#### Acceptance Criteria

1. The shell SHALL offer a Settings window (menu Game → Settings…, shortcut Ctrl+Comma) with: Anthropic API key
   (masked), Test key, Clear key, Save, Cancel, and a "Play offline (Mock)" choice. (Amended 2026-11-28 by
   Requirement 12: no Model and no Save game logs setting.)
2. WHEN the app starts and no API key is available from any source and the first-run flag is not set THEN the shell
   SHALL open the Settings window over the title screen once, and set the flag when it is closed either way.
3. The shell SHALL store the API key only encrypted with the operating system's key store (`safeStorage`). IF
   encryption is not available THEN the shell SHALL keep the key for the current session only and say so in the
   Settings window.
4. The full saved key SHALL never be sent to any page, written to any log, or shown again; the Settings window shows
   only whether a key is saved and its last 4 characters.
5. WHEN the player presses Test key THEN the shell SHALL call the Anthropic models endpoint with that key (no tokens
   are spent) and show "valid", "rejected (401/403)" or "could not reach Anthropic" with the reason.
6. (Superseded 2026-11-28 by Requirement 12.1: one fixed model per AI, no model choice.) The Model setting offered
   Claude Haiku 5.5, Sonnet 5.5 and Opus 5.5 and passed the choice as `ANTHROPIC_MODEL`.
7. Key precedence SHALL be: the key saved in Settings, then `ANTHROPIC_API_KEY` from the environment, then (when
   running from source only) `lab/.env` as read by the engine itself.
8. WHEN Save changes a key THEN the shell SHALL restart the game server with the new
   environment and return the main window to the title screen. IF a game is in progress THEN the Settings window
   SHALL say before saving that the game will end (Requirement 12.6).
9. The Settings window and every shell dialog SHALL be shown wholly in the game's current language (English or
   Simplified Chinese), never mixed.

### Requirement 5: The game server process

**User Story:** As a player, I want the game to recover when something breaks and to leave nothing running when I
quit, so that the app behaves like a normal program.

#### Acceptance Criteria

1. The shell SHALL run the game server in a separate process, bound to `127.0.0.1` on a free port chosen at start-up,
   with `ENGINE_DIR` pointing at the engine and `GAME_UI_LOOKAHEAD` left at its default.
2. WHEN the game server process exits unexpectedly THEN the shell SHALL restart it once automatically and reload the
   title screen; IF it exits again within 60 seconds THEN the shell SHALL show the error page instead.
3. IF the game server fails to start because its port is taken THEN the shell SHALL retry with another free port, up
   to 3 times.
4. WHEN the app quits (window closed, Exit, Ctrl+Q, or the OS ending the session) THEN the shell SHALL stop the game
   server within 3 seconds, killing it if it does not exit.
5. WHEN the player closes the window during an unfinished game THEN the shell SHALL ask for confirmation, because
   games live only in the server's memory and are lost on quit.
6. The shell SHALL write its own log and the game server's stdout/stderr to `desktop.log` in the app's logs folder,
   keep at most 2 files of 1 MB, and redact anything that looks like an Anthropic key.

### Requirement 6: Menu and shortcuts

**User Story:** As a player, I want a few desktop commands, so that I can reach settings and recover without a terminal.

#### Acceptance Criteria

1. The hidden menu SHALL contain: Game → Settings… (Ctrl+Comma), Restart game server, Open logs folder, Quit (Ctrl+Q);
   View → Toggle fullscreen (F11), Reload (Ctrl+R), Developer tools (Ctrl+Shift+I, only when running from source or
   with `HL_DEBUG=1`); Help → About Hollow Lantern (version, engine model, Mock or Claude).
2. The shortcuts F11, Alt+Enter, Ctrl+Comma, Ctrl+R and Ctrl+Q SHALL work while the menu bar is hidden.
3. The shell SHALL NOT take any key the game uses (Space, Enter, Ctrl, A, L, Tab, Esc, Ctrl+Enter).

### Requirement 7: Security

**User Story:** As a player, I want the app to be safe to run, so that a page or a model answer cannot reach my
computer or my key.

#### Acceptance Criteria

1. Every window SHALL run with context isolation, the renderer sandbox, Node integration off and web security on.
2. The game page SHALL get no Node and no privileged API. Its only preload API SHALL be the desktop bridge of
   Requirement 11 (no keys, no state). Shell pages SHALL get a narrow preload API, and the main process SHALL
   reject IPC calls whose sender is not a shell page (or, for the bridge's one call, not the main window's top frame
   on the game page).
3. Navigation SHALL be limited to the shell's own origins; `window.open` SHALL be denied, and an `https:` link SHALL
   open in the default browser instead.
4. Shell pages SHALL carry a Content Security Policy that allows only their own scripts and styles.
5. The packaged app SHALL contain no `.env` file, no `logs/` folder and no text that matches an Anthropic key; the
   packaging step SHALL fail if it finds one.

### Requirement 8: Windows package (one portable exe)

**User Story:** As a hackathon judge, I want a single exe, so that I can try the game in a minute.

#### Acceptance Criteria

1. `npm run dist` in `desktop/` SHALL build exactly one download into `desktop/dist/`: a portable `.exe`
   (`HollowLantern-<version>-portable.exe`). It SHALL build no installer and no zip, and SHALL leave nothing else in
   `desktop/dist/` except electron-builder's `win-unpacked/` folder. (Changed 2026-11-28 with the project owner: the
   NSIS installer and the zip were dropped. Changed 2026-11-29: `win-unpacked/` is removed too, once
   verify-package has checked it, so only the portable exe remains.)
2. The packaged app SHALL run on a Windows PC with no Node.js installed, and SHALL be fully playable offline in Mock mode.
3. The package SHALL contain only the files the game needs at runtime (an explicit allow-list from `game-ui/` and
   `lab/`, plus `lab`'s production dependency `@anthropic-ai/sdk`), and SHALL skip a `.png`/`.jpg` image when an
   image with the same name in `.webp` sits beside it (the game always serves the `.webp`).
4. The app version SHALL come from `desktop/package.json` and show in Help → About.
5. `desktop/README.md` SHALL explain how to run the portable exe, how to add the API key, where settings and logs live, and that
   the unsigned build triggers a Windows SmartScreen prompt ("More info" → "Run anyway").

### Requirement 9: Developer workflow and tests

**User Story:** As a developer (or Kiro), I want to run the desktop app straight from the live source and test it,
so that changes made by other agents to `game-ui/` and `lab/` show up immediately and breakage is caught.

#### Acceptance Criteria

1. `npm start` in `desktop/` SHALL run the app against the sibling `../game-ui` and `../lab` folders (overridable with
   `HL_GAME_UI_DIR` and `HL_ENGINE_DIR`). Static file edits SHALL show after Reload; engine edits after Restart game server.
2. `npm test` SHALL run the unit tests (Node's built-in test runner, no Electron needed).
3. `npm run test:contract` SHALL start the real `game-ui/server.js` the way the shell does, check the API contract the
   shell relies on, and play a short Mock game through the API.
4. `npm run test:e2e` SHALL launch the real Electron app (Playwright's Electron support), with a throwaway user-data
   folder, and check the title screen, the 16:9 window, fullscreen, a Mock Watch game producing dialogue, and Exit.
5. Agent hooks in `.kiro/hooks/` SHALL run the desktop unit tests after the agent saves a file under `desktop/`.
6. Anything the shell would like changed in `game-ui/` or `lab/` SHALL be written to `desktop/NOTES-for-game-ui.md`,
   not done.

### Requirement 10: Three AI providers (Anthropic, DeepSeek, OpenAI)

**User Story:** As a player, I want to save an API key for Anthropic, DeepSeek or OpenAI (or several), so that I can
pick, inside the game, which AI plays the characters.

The engine (`lab/src/llm.js`) and the game server (`game-ui/server.js`) already support the three providers. The
player picks the provider per game in the game's own Options → AI, which lists DeepSeek and GPT only when their key
is set. The shell only supplies the keys (since Requirement 12, no models).

#### Acceptance Criteria

1. The Settings window SHALL have one API key field per provider (Anthropic, DeepSeek, OpenAI), each masked, each
   with its own Clear key button and its own "saved key ····abcd" line. The shell SHALL NOT add a provider picker of
   its own.
2. Each key SHALL be stored separately, encrypted with `safeStorage` (Requirement 4.3 and 4.4 apply to every key).
3. (Superseded 2026-11-28 by Requirement 12.1.) The Settings window kept the Haiku/Sonnet/Opus choice for Anthropic
   and offered an optional model field for DeepSeek and for OpenAI.
4. Saved keys SHALL reach the game server only as the environment variables it reads:
   `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `OPENAI_API_KEY` (no model variable: Requirement 12.2).
   Key precedence (Requirement 4.7) SHALL hold per provider. WHEN Save changes any key THEN the shell SHALL
   restart the game server (Requirement 4.8).
5. WHEN the shell reads a `settings.json` written by an earlier version THEN it SHALL keep the saved keys (and,
   since Requirement 12, drop any saved model or logs choice).
6. The first-run Settings window SHALL open only when no provider has a key from any source; any one key is enough,
   and "Play offline (Mock)" SHALL still work with none.
7. No key of any provider SHALL appear in `desktop.log`, on the error page, in a package or in the README: the log
   redaction SHALL cover the three key variable names, `Bearer` tokens and `sk-` shaped keys, and the packaging
   secret scan SHALL cover DeepSeek and OpenAI key shapes.
8. `npm run test:contract` SHALL check that `GET /api/status` reports `providers.<id>.hasKey` true for DeepSeek and
   OpenAI when fake keys are in the server's environment, and false when they are not (using an engine copy with no
   `.env`), and that a game asked for a provider with no key is played by Mock.
9. The staged game (`build/game`) SHALL contain every `lab/` and `game-ui/` file and dependency the engine needs at
   run time, proven by running a Mock game from the staged folder before `electron-builder` runs.
10. Every new shell string SHALL exist in English and Simplified Chinese (Requirement 4.9).

### Requirement 11: Reach the key Settings from inside the game

**User Story:** As a player of the desktop app, I want to find where to enter my API key from the game itself, so
that I am not stuck in offline mode after the first-run window is gone. (Added 2026-11-28: the project owner saw
"AI: 离线模式 · 未找到 API 密钥" and found no way in. game-ui changes for this one were approved as an exception.)

#### Acceptance Criteria

1. The main window's preload SHALL expose to the game page (`hollow://game`) through `contextBridge` only
   `window.hollowDesktop = { isDesktop: true, version, openSettings() }`, keeping context isolation, the sandbox,
   Node integration off and the `hollow://` origin. The main process SHALL accept `openSettings` only from the main
   window's top frame on `hollow://game/`.
2. WHEN `window.hollowDesktop` exists THEN the title footer SHALL say "Version 0.1 · Desktop" / "版本 0.1 · 桌面版"
   (the version from the bridge, since game-ui has none), the title's "AI:" line SHALL open the key Settings on click
   and show a hover hint, and Options → Game → AI SHALL have an "API keys…" / "API 密钥…" button that opens it.
   Each language SHALL be shown whole.
3. WHEN `window.hollowDesktop` does not exist (a normal browser) THEN game-ui SHALL look and behave exactly as before.
4. The game's AI choice SHALL keep going through `effectiveProvider` in `game-ui/public/js/menus.js`.
5. WHEN the player saves a key THEN the title's "AI:" line SHALL name the new AI without a manual reload.
6. The first-run Settings window SHALL stay as it is (Requirement 4.2: once, only on the first run).
7. `desktop/NOTES-for-game-ui.md` SHALL list exactly which game-ui lines were changed and why.

### Requirement 12: Three fixed AIs, nothing to choose; Settings during a game

**User Story:** As a judge, I want to paste one Anthropic key and press Save, with nothing else to understand or
change. As a player in the middle of a game, I want to know that saving Settings ends that game before I do it.
(Added 2026-11-28 by the project owner.)

#### Acceptance Criteria

1. The Settings window (first run and later) SHALL show exactly three key fields, in this order, each labeled with
   its fixed model: Anthropic (Claude Haiku 5.5, the default), DeepSeek (DeepSeek Flash), OpenAI (GPT-6 Luna); plus
   Test key (Anthropic), Clear key, Save, Cancel and Play offline. It SHALL have no model choice, no model field, no
   Save game logs checkbox, no Advanced section and no other option.
2. The shell SHALL NOT pass `ANTHROPIC_MODEL`, `DEEPSEEK_MODEL` or `OPENAI_MODEL` to the game server and SHALL remove
   them from the environment the server inherits, so the engine defaults (`claude-haiku-5-5`, `deepseek-flash`,
   `gpt-6-luna`) always apply. A model saved in an older `settings.json` SHALL be ignored; its keys SHALL be kept.
3. Game logs SHALL keep their default: on when running from source, off in the package (no setting).
4. A judge SHALL need only to paste an Anthropic key and press Save.
5. The Settings window's AI note SHALL say that in a few lines, in English and Simplified Chinese, each whole.
6. WHEN the Settings window opens while a game is in progress (from Ctrl+Comma, the hidden menu or the game page)
   THEN it SHALL show a note, in the game's language, that saving a key change ends the current game and that Cancel
   keeps it. Saving SHALL NOT be blocked. Cancel SHALL leave the game running. On the title screen no note SHALL show.
7. "In progress" SHALL be decided without changing game-ui: the game id in the page's URL hash, asked of
   `GET /api/games/:id`; a pending choice or a game not done is in progress; a game the server reports done counts as
   finished only once the page has fetched its ending (`GET /api/games/:id?final=1`, seen in the `hollow://game`
   proxy), because the server runs ahead of the page.

### Requirement 13: Character voices and the post-game review in the package; start-up time

**User Story:** As a judge, I want the downloaded exe to speak the characters' English lines and show the post-game
review, like the game from source, and to start without a long wait. (Added 2026-11-29; the features themselves are
game-ui's: `server/voice`, `public/js/review.js`, `public/js/lies.js`, `public/css/review.css`.)

#### Acceptance Criteria

1. The package SHALL carry the voice code, the Kokoro-82M model and voices (`game-ui/server/voice`, its `NOTICE.md`
   included) and `game-ui/node_modules` as placed on the build PC (onnxruntime-node with only its Windows x64
   binaries, onnxruntime-common, phonemizer). Staging SHALL never run `npm install` or `npm ci` in `game-ui`, and
   SHALL leave out other platforms' onnxruntime binaries. `onnxruntime_binding.node` and `onnxruntime.dll` SHALL stay
   together in `bin/napi-v3/win32/x64`, outside `app.asar`. `DirectML.dll` MAY be left out, because the voices use
   onnxruntime's CPU provider only (checked: the server never loads it, and speaks without it).
2. Staging SHALL fail when onnxruntime-node or phonemizer does not resolve from the staged `server/voice/index.js`, or
   when one of the two native files is missing. verify-package SHALL require the model and
   `onnxruntime-node/package.json`, and SHALL check that every packed game file equals the staged one (MD5).
3. The contract test (and so `test:staged`) SHALL check: `/api/status` `voice: true`; `POST /api/voice {warm}` 204; a
   Vesper line 200 `audio/wav` with a body and `X-Voice-Ms`; the player and a Chinese text 204; with
   `GAME_UI_VOICE=0` `voice: false`, 503, and a Mock game still plays. The e2e test SHALL check the first four through
   `hollow://game`, and SHALL play a Mock Watch game to its end and open the post-game review (one card per seat,
   tabs Lies and Full log, no console errors).
4. The `hollow://game` proxy SHALL NOT fail a request because the game server's event loop was busy making a clip
   (it opens a new loopback connection per request; reused keep-alive sockets were reset).
5. The portable exe's cold start (to "game server ready") SHALL be measured before and after the voices and kept as
   short as possible without dropping a feature; every try SHALL get a row in the README's Release test table.
6. The top of `desktop/README.md` SHALL tell a judge how to run the game in a few lines: the one exe, the SmartScreen
   prompt, the measured splash time, the API key or Play offline, and that voices are English only and use the CPU
   (about 1 GB of extra memory).
