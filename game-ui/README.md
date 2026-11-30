# Hollow Lantern · Game UI

The player-facing game window for Hollow Lantern: a trial-style visual novel UI (meeting, challenge,
confrontation, vote, the Cold, free-time private talks, night, ending) on top of the lab engine.

- Fixed **1600×900 (16:9) stage**, scaled to fit any window with letterboxing. Design for a game window, not a web page.
- **Zero build, zero dependencies.** Plain Node (ESM) server + vanilla ES modules in the browser.
- **The engine is not copied.** `server.js` imports `lab/src/*.js` at startup, so engine fixes in `lab/` apply here after a restart.
- **Layout follows a trial visual novel** (the Manosaba conventions, with our own art, logo, icons and colors):
  - Title: full-bleed key art, logo top right, a staggered hand-lettered menu bottom left, version bottom right.
  - In game: no dialogue box. The speaker stands in the center; the name sits on a diamond with the initial in the character's color, the text below it on a dark shade with ink flourishes. Corners: case file (top left, with a Day/phase caption), options gear (top right), Auto and Log pills (bottom left), the "next" diamond (bottom right). On the player's turn the text becomes a writing field and the moves are torn-paper tabs on the right.
  - Menus are full screen: big title top left, brush X top right, torn-paper tabs down the right edge. Log; Options (Text, Sound, Game); Case file as an open book with a filmstrip (People, Claims, Record, Rules, My Secrets).
- Art: painted backgrounds and character portraits are in `public/assets` (webp). Anything missing falls back to generated art, so new characters and scenes still work.

## Run

```
cd game-ui
node server.js          # http://localhost:5180
```

Requirements: Node 18+, and `lab/` next to this folder with its `node_modules` installed (`cd lab && npm install`).
For the character voices, also `npm install` here (`onnxruntime-node`, `phonemizer`; see "Character voices"). Without them the game runs silent.
The keys are read from `lab/.env` by the lab's own `env.js`; nothing is copied here: `ANTHROPIC_API_KEY`, and optionally `DEEPSEEK_API_KEY` and `OPENAI_API_KEY` (user, 2026-11-27; see the lab README, "Other providers"). Options → AI lists only the providers whose key is set. When the chosen provider (Claude if none was chosen) has no key, the page uses the first provider that has one (Claude, then DeepSeek, then GPT; `effectiveProvider` in `public/js/menus.js`), so saving one key is enough to play. Only with no key at all, or Mock chosen in Options, games use the mock provider.

This server is separate from the lab server (`lab`, port 5173). Running one does not affect the other.

| Env var | Default | Meaning |
|---|---|---|
| `GAME_UI_PORT` | `5180` | Port of this server (not `PORT`, which the lab's `.env` may set) |
| `ENGINE_DIR` | `../lab` | Where the engine lives (`src/engine.js`, `src/roles.js`, `src/llm.js`, `src/env.js`) |
| `GAME_UI_LOGS` | on | `0` disables the JSON game snapshots written to `game-ui/logs/` |
| `GAME_UI_LOOKAHEAD` | `40` | How many unshown lines the server may write ahead of the page (see API) |
| `GAME_UI_VOICE` | on | `0` turns the character voices off (the model is then never loaded) |
| `GAME_UI_VOICE_THREADS` | half the logical cores, max 6 | CPU threads for the voice model |

Smoke test (plays whole games through the HTTP API with random moves): `node tools/smoke.mjs 5 mock`

## How to play

- **Title → New Game** plays as the Lantern-keeper (seat `player`). **Watch** is spectator mode (all AI); Options → Game can turn on "reveal secrets" for watching.
- **Options → Game → Crew size** picks 8, 10 or 12 players (the engine's presets). The vote board, pickers, filmstrip and ending lay themselves out for the table size.
- Click, **Space** or **Enter** advances a line. Hold **Ctrl** to skip. **A** toggles Auto. **L** opens the log. **Tab** opens the case file. **Esc** closes a menu.
- On your turn the text becomes a writing field. **Ctrl+Enter** sends. The tabs on the right are the moves for that moment (claim a role, call a witness, end a talk, skip).
- A new game opens with **the opening** (about a minute: waking in a cryo pod, the ship's AI on the bridge, the crew walking in, a private word from the AI). Click / Space moves on a line, **Skip ▸▸** or **Esc** skips it all. From the second game on (the loop counter is kept in the browser) it is a 5-second short version. Options → Game → Opening: Full once / Always full / Off. Watch mode has no opening.
- **Options → Text → Language** switches between English and 简体中文 at any time (see "Language" below).
- Games live in server memory. The URL hash holds the game id, so a page reload resumes (Continue on the title), but restarting the server ends all games.
- **Winning** takes two things: your side wins, and you are still alive at the end.
- **Post-game review**: when a game ends, the ending's **Post-game review** button takes every mask off. *Unmasked* shows each character's true role, fate, the roles they claimed (✓ true, ✗ a lie), how many lies they told and their secret plan; *Lies* lists every fake role claim and false result in order, with what the liar was thinking (click a card or a name to see one person's); *Full log* is the whole log with each claim marked TRUE or LIE. Timelines undone by the rewind are reviewed too, apart. Lies are judged in `public/js/lies.js`: the engine lets a real role holder report only the truth, so a claim of one's own role is true, any other claim is a fake, and a fake report is held against the target's real side.
- **Character cards**: in the opening's crew walk-in each AI character shows a card with one line on their personality and their catchphrase (`card.<id>`, `catch.<id>` in the lang tables). The case file's People page shows the same under "Personality".
- **Time rewind** (see below): when you die, your pocket watch can take you back to an earlier moment of the game, for time shards. The shards left show next to Auto and Log; the case file's rule V explains it, and the Log's "Earlier" page keeps what you saw in the timelines you undid.

## File map

```
server.js                 static files + JSON API, imports the engine from ENGINE_DIR
server/player-actions.js  player moves the engine does not have yet (see "Bridge" below)
server/view.js            what the client may see: hides roles, hidden entries and inner thoughts until the end
server/lookahead.js       plays the AI side ahead in the background, stopping at every player turn
server/claim-reader.js    reads a role claim out of the player's typed words
server/timeline.js        the time rewind: checkpoints, time shards, replaying AI answers, the player's death
server/voice/             character voices (Kokoro-82M on the CPU): kokoro.js, index.js (/api/voice), worker.js, cast.js, model/, voices/
tools/smoke.mjs           headless API playthroughs
tools/rewind-test.mjs     the rewind without API or server: same moves give the same game, shards, losses
tools/lang-check.mjs       every engine line through sys(): does each language show whole?
tools/shrink-kokoro.py    makes the 100 MB voice model from the 325 MB fp32 one
tools/voice-check.mjs     speaks every character's opening line with the voice code and times it (no server)
tools/voice-server-check.mjs  against a running server: /api/voice answers, other requests are not held up, dropped lines are skipped
public/index.html         the stage: #bg, #scene, #hud, #dialogue, #controls, #cutin, #overlay, #toast
public/css/
  game.css       tokens (colors, fonts), stage, buttons, panels, generated backgrounds, modals, cut-ins, ending
  vn.css         in-game screens: frame and corners, boxless dialogue, nameplate, player-turn field and tabs,
                 speaker, confrontation, vote board, private talk, night
  menus.css      full-screen menus: log, options, case file book and filmstrip
  title.css      title screen
  opening.css    the opening (wake-up, the ship's AI, static)
  rewind.css     the time rewind: the choice after a death, the cut-in, the shards badge, earlier timelines in the Log
  review.css     the post-game review, the LIE/TRUE marks in the Log after the game, the opening's character cards
  fonts-zh.css   Chinese font subsets (generated by tools/build-zh-font.py)
public/js/
  main.js        boot, stage scaling, title screen, keyboard/mouse input
  title.js       title screen: key art (or assets/bg/title.*), logo, hand-lettered menu
  director.js    the VN loop: pulls engine entries, presents them one at a time, prefetches the next beats
  store.js       "presented state": what the player has seen so far (the HUD never runs ahead of the dialogue)
  stage.js       scenes, backgrounds, speaker, confrontation stage, vote board, private talk
  hud.js         the in-game frame: corner controls, Day/phase caption, shade and ink ornaments (SVG)
  dialogue.js    nameplate, text (shown whole, no typewriter), "next" diamond, input mode
  turns.js       one handler per player turn (speak, challenge, confront, testify, vote, free time, chat, night)
  cutins.js      full-screen moments: day card, CHALLENGE!, death, the Cold, role reveal, night report, claim card
  menus.js       full-screen menus: log, options, case file (people, claims, record, rules, secrets)
  overlays.js    modals: target picker, claim builder, error panel, toasts
  ending.js      ending screen with every role revealed, and the button to the post-game review
  review.js      the post-game review: Unmasked (one card per character), Lies, Full log
  lies.js        which claims were lies once the truth is known (used by the review and the Log)
  opening.js     the opening before Day 1 (full version on loop 1, short version after), with the character cards
  rewind.js      the time rewind: the choice after a death, the "time runs backward" cut-in, the shards badge
  i18n.js        t(key), the language switch, sys() for the engine's English narration
  lang/en.js, lang/zh.js   every UI string, same keys in both
  lang/zh-engine.js        patterns that show the engine's English system lines and hints in Chinese
  assets.js      asset manifest + placeholder silhouettes
  audio.js       sound hooks
  voice.js       character voices: asks the server for the next lines' clips, plays the line on screen
  cast.js        per-character accent colors
  api.js, bus.js, dom.js   fetch wrapper, event bus, tiny DOM helper
```

## API

All responses are `{ game, stepped? }` where `game` is the filtered client view (see `server/view.js`).

The server plays the AI side ahead in the background (`server/lookahead.js`): after a new game or a player move it keeps
stepping the engine until the next player turn, the end, an API failure, or until `GAME_UI_LOOKAHEAD` (default 40) lines
the page can see are waiting unshown. `advance` only hands out what is ready, or waits for the next line.
Errors: `400/404/409 { error }`, and `503 { error, detail, game }` when the LLM service fails (the client shows a retry panel).

| Method | Path | Body | Does |
|---|---|---|---|
| GET | `/api/status` | | `{ model, hasKey, engineDir, providers, voice }`. `model` and `hasKey` are Anthropic's (the desktop shell relies on them); `providers` is `{ anthropic\|deepseek\|openai: { name, model, hasKey, keyEnv } }`; `voice` is true when character voices can be made here |
| POST | `/api/voice` | `{ who, text }` or `{ warm: true }` | the line in `who`'s voice: `200 audio/wav` (header `X-Voice-Ms`: time to make it). `204` when `who` has no voice (the player) or the text has no English words. `{ warm: true }` loads the model now (`204`). `503` when voices are not available. One line is made at a time, in the order asked; a request the page has dropped is skipped |
| GET | `/api/assets` | | which asset files exist: `{ portraits, avatars, bg, sfx }` |
| POST | `/api/games` | `{ mode: 'player'\|'auto', provider?: 'anthropic'\|'deepseek'\|'openai'\|'mock', players?: 8\|10\|12, challenges?, effort?, seed?, lang?: 'en'\|'zh' }` | new game (the engine draws the cast at random from `characters.json`). The page sends `effort` (`low`\|`medium`\|`high`) from Options → AI reasoning, default `low` (Claude only: DeepSeek and GPT always use their lowest effort). A provider whose key is not set becomes `mock` |
| GET | `/api/games/:id` | | current view. `?reveal=1` shows every role (spectator only). `?final=1` once the game is over: the whole truth for the ending |
| POST | `/api/games/:id/advance` | | `?have=<idx>&shown=<idx>`: the last entry the page holds / has shown. Answers once there is an entry after `have` the page can see, a player turn, the end, or a failure (waits up to 90 s). Without `have`, waits for the next new line |
| POST | `/api/games/:id/player` | see below | the player's move for `game.waiting` |

Player move body: `{ text?, skip?, end?, target?, witness?, claim?: { role, target?, result? } }`

| `game.waiting.kind` | Body |
|---|---|
| `speak`, `testify` | `{ text, claim? }` or `{ skip: true }` |
| `challenge` | `{ target }` or `{ skip: true }` |
| `confront_turn` | `{ text, claim?, witness? }` or `{ end: true }` |
| `vote` | `{ target }` |
| `free_pick` | `{ target }` (who to talk to) or `{ skip: true }` |
| `chat` | `{ text, claim? }` or `{ end: true }` |
| `wolf_talk` | `{ text, target? }` (target proposes the prey) |
| `night_kill`, `night_guard`, `night_check` | `{ target }` |
| `rewind` (the player has died) | `{ checkpoint: n }` (one of `waiting.options[].n`) or `{ accept: true }` (the game ends, lost) |

`game.ui` carries what the UI needs beyond the engine state: `maxRounds`, the current `confront`
(challenger, accused, round, witnesses), `challengesToday`/`maxChallenges`, `witnessOptions`, the role `setup`,
`wolvesAtStart`, `players`, `votedOut`, and the player's `claimKit` (roles they may claim, the results they really have, and the Stay-behind `partner`).
While a game runs, `seats[].role` is only filled in for what the player's seat knows: itself, the Wolf pack (for a Wolf), the partner (for a Stay-behind).

## Time rewind

The player's own ability (decided with the user, 2026-11-26); `server/timeline.js` has all of it. No AI prompt mentions it.

- **Checkpoints**: five a day, saved just before the step that starts each part: the discussion, the challenges (the vote
  on Day 1, which has no challenges), the first private talks, the second private talks, the evening. A checkpoint is a
  copy of the whole game plus the engine's dice state (`rng.state()`), kept off the game object.
- **Shards**: 20 a game. Only a death opens the choice (`waiting.kind = 'rewind'`, with `options` the player can afford,
  nearest first, and `points` = every checkpoint with its cost). Going back to the latest checkpoint costs 1, the one
  before it 2, and so on. A death with no affordable checkpoint, or `{ accept: true }`, ends the game at once: a loss
  (`rewind.final` = `'shards'` | `'accepted'`; `winner` stays null unless that death also ended the game).
- **Same fate**: the seed does not change. Every AI answer is kept keyed by its whole prompt (`game.callModel`, a
  non-enumerable hook the engine uses when present): while the player does what they did before, every character says
  and does the same, at no API cost; a character is asked again once what it is shown differs. Mock games repeat
  through the restored dice alone.
- **Memory**: after a rewind the entries end at the checkpoint plus a `rewind` entry (`point`, `cost`, `shards`). The
  stretch that was undone is kept in `rewind.past` and sent filtered like the entries. The view carries
  `game.rewind = { shards, max, timeline, final, past }` (no checkpoints: the server runs ahead of the page).
- **Win**: the ending counts a victory only when the player is alive and their side won.

## Bridge: moves to move into the engine

`server/player-actions.js` is a **temporary bridge**. The engine lets AI characters raise challenges, call witnesses and
present role claims, but has no player entry point for them yet. The bridge adds:

1. **Raise a challenge**: before the engine's challenge poll, the player gets `waiting.kind = 'challenge'`.
2. **Call a witness** during a confrontation turn (`witness` in the body, at most 2 per confrontation).
3. **Present a role claim** with any speech (`claim` in the body), validated with the engine's own `validateClaim`, public or private (in a talk).
   Engineer and Doctor claims carry a result; Guardian Angel and Stay-behind claims name someone (protected / partner) with no result.
4. **Claims in the player's own words**: a line with no `claim` that mentions a role or ability ("I am the Engineer, I scanned
   Rue: Wolf", "我是留守人员，我的搭档是芬恩") is read by `server/claim-reader.js` (one low-effort model call; a keyword
   reading in Mock games) and recorded like a built claim. It never blocks the line: what the rules reject is cut back to the
   bare role, or dropped.

It mirrors the engine's internal shapes (`m.challengers`, `confront`, `history` entries, `publicClaim`). When the engine
gains native player support for these, delete the bridge and pass the body straight to `engine.submitPlayer`.
If the engine's internals change shape, this file is what breaks; `node tools/smoke.mjs 5 mock` catches it.

## Language

Every piece of UI text goes through `t(key, vars)` (`public/js/i18n.js`). The tables are `public/js/lang/en.js` and
`public/js/lang/zh.js`, with the same keys; a key missing from zh falls back to English. Code, file names and comments stay in English.

- The language is chosen in Options → Text → Language and saved with the settings (first run follows the browser).
  Switching redraws everything on screen at once (HUD, the line, the cut-in, the player's turn controls; the backlog is
  drawn from the entries each time it opens). Dialogue, cut-ins and turns take their text as functions for this.
- **Each language is shown whole: no Chinese in an English game, no English in a Chinese one.**
  Characters' names, titles and costumes come from the tables by seat id (`name.<id>`, `title.<id>`, `costume.<id>`);
  what the engine sends is only a fallback. `sys()` also swaps every character name inside engine text for the chosen
  language's name, whichever language the engine wrote it in.
- **The rule for the engine: output follows the selected language.** The UI sends `lang` with `POST /api/games`, and
  `server.js` passes it to `engine.createGame`. With `lang: 'zh'` the engine has every character speak and think in
  Simplified Chinese (mock lines too) and uses the Chinese names (`name_zh` in `lab/prompts/characters.json`, which
  must match `name.<id>` in `lang/zh.js`). AI lines keep the language the game started in, even if the player switches later.
- The engine's system lines, turn hints and errors are English templates in every language. `lang/zh-engine.js` shows
  them in Chinese (regex → text, first match wins, anything unmatched is shown as is; names inside may be in either
  language). When the engine adds or changes a template, add or fix its pattern here.
  `node tools/lang-check.mjs [games] [zh|en]` plays mock games straight on the engine and lists every engine line
  that would still show the other language.
- Chinese font: subsets of Noto Serif SC are bundled (`assets/fonts/NotoSerifSC-*.woff2`, `css/fonts-zh.css`), so it
  works offline. Weight 600 covers all of GB2312 (6,763 characters, so AI lines render too) plus every character in the tables; weight 800 (headings) only the tables.
  After adding Chinese text to the tables, run `python tools/build-zh-font.py` (needs internet) to rebuild them.

## Art and sound slots

Put files in `public/assets/` and restart nothing: the manifest is read per request, so a page reload picks them up.

| Slot | File | Notes |
|---|---|---|
| Portraits | `assets/portraits/<id>.webp` | transparent sprite, 1024×1536, head to thighs, facing the viewer. The in-game speaker shows the top ~70% |
| Avatars | `assets/avatars/<id>.png` | square face icon ~256×256 (optional: falls back to the portrait, cropped) |
| Backgrounds | `assets/bg/<scene>.webp` | 1920×1080, no people, calm center, darker bottom third. Scenes: `title`, `meeting`, `confront`, `vote`, `corridor`, `chat`, `night`, `cold` (Sent to the Cold), `ending` (falls back to `meeting`) |
| Bridge | `assets/bg/bridge.webp` | the opening (the ship's AI addresses the crew). Falls back to `meeting` |
| Cabins | `assets/bg/room_<id>.webp` | one per character (and `room_player`), same size. A private talk happens in the cabin of the one who was found; the player's night is in `room_player`. Missing cabins fall back to `chat` and `night` |
| Sound | `assets/sfx/<name>.mp3` | `blip`, `day`, `challenge`, `death`, `cold`, `vote`, `claim`, `report`, `win`, `lose`, `click`, and for the opening `alarm`, `static` |

Character ids: `vesper`, `iggy`, `morrow`, `cass`, `laszlo`, `rue`, `bram`, `juno`, `otto`, `sable`, `nell`, `fen`, `kit`, `dov`, `zara`, and `player` (the Lantern-keeper).
A new character in `characters.json` works with no UI change (it gets a fallback color and a plain silhouette); add an accent color in `public/js/cast.js` if you like.
`.webp`, `.png`, `.jpg` and `.svg` all work for images; when one name exists in several formats, webp wins (so a png source can sit next to it). When a background is missing the generated one is used.
Source art lives outside the game: `Kiroween/art/bg_v1/*.png` (backgrounds), PNG portraits next to the webp files.

## Character voices

Added 2026-11-29 (user: real-time AI voices for the characters, English only). Every AI line (speeches, private talks,
pack talk, and the opening's SHIP and crew lines) is spoken in its character's voice, made on this computer as the game
runs. Not voiced: the player's own lines, votes, silences, narration, and any line with Chinese in it (Chinese games are silent).

- Engine: [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) v1.0 (Apache-2.0) on the CPU with `onnxruntime-node`;
  text to phonemes with `phonemizer` (espeak-ng). Code in `server/voice/`: `kokoro.js` (text, phonemes, model),
  `index.js` (`/api/voice`: queue, cache, WAV), `worker.js` (runs the model), `cast.js` (each character's voice, speed and
  pitch), `NOTICE.md` (licenses).
- The model runs in a worker thread, never on the server's main thread: `onnxruntime-node` runs a model synchronously, so
  on the main thread each line would hold up every other request for seconds (seen in the desktop build: a reset
  connection, and dropped lines still made). `tools/voice-server-check.mjs` checks this against a running server.
- Model: `server/voice/model/kokoro-82m-v1.0-q8w.onnx`, 100 MB: the 325 MB fp32 model with its weights stored as int8/fp16,
  turned back into fp32 when it loads (`tools/shrink-kokoro.py`), so it runs at fp32 speed with nearly the same sound.
  Voices: `server/voice/voices/<voice>.bin` (only the 16 used).
- Speed (i5-12400F, Windows, 6 threads): a line takes 0.25x its spoken length to make (10 s of speech in 2.5 s).
  About 1 GB of memory once loaded. The model loads (about 1.5 s) when a game starts.
- Page side: `public/js/voice.js`. The director asks for the next 4 voiced lines ahead of time, so most are ready before
  they are shown; a long line is made and played a sentence or a few at a time. The text never waits for the voice; the
  voice stops when the player moves on; Auto (and the opening's timed lines) waits for the voice to end.
  Options → Sound → Voices sets the volume (0 = off). The option shows only when `/api/status` says `voice: true`.
- Change a voice: `server/voice/cast.js` (any English Kokoro voice; copy its `.bin` from the `kokoro-js` npm package's
  `voices/` folder into `server/voice/voices/`). `pitch` > 1 plays the clip faster and higher (the WAV header's rate).

## Wrapping it as a desktop game window

The page is self-contained, so any shell works:

- **Electron**: start `server.js` in the main process (or `fork` it), then open a `BrowserWindow` at `http://localhost:5180`
  with `width: 1600, height: 900, useContentSize: true`, and keep the aspect ratio with `win.setAspectRatio(16 / 9)`.
  Hide the menu bar (`autoHideMenuBar: true`). F11 / fullscreen works: the stage letterboxes itself.
- **Tauri** works the same way with the server as a sidecar.

Keep the window at 16:9; the stage scales but never reflows.

## Credits

Fonts: Cinzel, Cormorant Garamond and Noto Serif SC (subsets), SIL Open Font License, bundled in `public/assets/fonts/`.
Voices: Kokoro-82M (Apache-2.0), kokoro-js (Apache-2.0), ONNX Runtime (MIT), phonemizer / espeak-ng (GPL-3.0); see `server/voice/NOTICE.md`.
All characters, names and UI art are original to Hollow Lantern.
