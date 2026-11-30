# Packaging the character voices into the portable exe

For the desktop build (Kiro). Written 2026-11-29 by the game-ui voice thread. game-ui stays read-only for the
desktop agent: everything below is a change in `desktop/` only. Facts checked on the PC folder
`C:\Users\Diannian\Desktop\Kiroween` on 2026-11-29.

## What the feature is

game-ui now speaks every AI character's English lines aloud. The game server makes the audio on the player's own
computer (Kokoro-82M, an open text-to-speech model, run with onnxruntime-node on the CPU), the page fetches it from
`POST /api/voice` and plays it. Chinese games stay silent. There is no network use and no API key.

## The one required change

`desktop/scripts/stage-game.mjs` line 14:

```js
'game-ui': ['server.js', 'package.json', 'server', 'public'],
```

becomes

```js
'game-ui': ['server.js', 'package.json', 'server', 'public', 'node_modules'],
```

`server/` and `public/` are already staged, so today's build already carries the 100 MB model but stays silent,
because the two npm packages are missing and `/api/status` then reports `voice: false`.

Copy `game-ui/node_modules` as it is on the PC. **Do not run `npm install` or `npm ci` in `game-ui`.** The PC copy
was placed by hand and holds only what runs on Windows x64 (38 MB). A real install pulls the Linux and macOS
binaries too (about 200 MB more), plus install-only packages (`tar`, `global-agent`). If an install ever happens
anyway, prune `onnxruntime-node/bin/napi-v3` to `win32/x64` only, and drop `onnxruntime-node/script` and `/lib`.
The existing node_modules rules in `skipReason` (no `.bin`, `.d.ts`, `.map`, `.ts`) are right for these packages.

## (1) Every file the voice needs at runtime

Under `resources/game/game-ui/` after staging:

| Path | Size | Notes |
|---|---|---|
| `server.js` | | imports `./server/voice/index.js`, adds `voice` to `/api/status` and the `POST /api/voice` route |
| `package.json` | | now has `dependencies` (below) |
| `server/voice/index.js`, `kokoro.js`, `cast.js` | small | the voice server code |
| `server/voice/NOTICE.md` | small | third-party credits and licences; must ship |
| `server/voice/model/kokoro-82m-v1.0-q8w.onnx` | 99,707,794 B | md5 `87d84f8295a6cddb47776bfa5ab07b86` |
| `server/voice/model/vocab.json` | 917 B | |
| `server/voice/voices/*.bin` | 16 × 522,240 B | af_aoede, af_bella, af_heart, af_nicole, af_nova, af_sarah, af_sky, am_fenrir, am_liam, am_michael, am_puck, bf_emma, bf_isabella, bm_daniel, bm_fable, bm_george |
| `public/js/voice.js` and the changed page files | small | already staged with `public/` |
| `node_modules/onnxruntime-node/` | ~35 MB | `package.json`, `dist/*.js`, `bin/napi-v3/win32/x64/{onnxruntime_binding.node, onnxruntime.dll, DirectML.dll}` |
| `node_modules/onnxruntime-common/` | 1.2 MB | pure JS |
| `node_modules/phonemizer/` | 2.6 MB | pure JS with espeak-ng compiled to wasm inside `dist/phonemizer.js`; `phonemizer.cjs` is not loaded but is tiny, keep it |

`server/voice` is 108,081,508 bytes in all. Paths are fixed relative to `server/voice/`; nothing is read from
outside the game folder and nothing is written to disk.

Snapshot md5s on the PC (2026-11-29), to confirm the build took the finished state:

```
58a9cb716cd164bea5e02624191d3a03  server.js
667abe901c57b479c26228a80e07420c  package.json
2eab2eeeda8abe8324039590d0936deb  server/voice/index.js
8c98cff633c0734248bfa33a0d54a773  server/voice/kokoro.js
5c759ba0d5380e936d671c29fab479d6  server/voice/cast.js
dac1b42b96a215e622e1d2eadcfdd044  public/js/voice.js
6410ec02d29e7bcf29ece8392155387e  public/js/dialogue.js
fde2b12c7c5b26e281dcabceb2baec85  public/js/director.js
43e6ca46c7b5e1aa7918bc68d9f779b1  public/js/opening.js
a1be73a02464a9be6aea7319d33ec726  public/js/main.js
2252bff5a176ac7d41da308bfe46e0e7  public/js/menus.js
a1265a6b4d445ce6d99fcc94dc31e2f2  node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime_binding.node
ca9c782a4c72c7ee7594311200c3dd5d  node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime.dll
abc458767c27ab4691e8910714d47ed6  node_modules/onnxruntime-node/bin/napi-v3/win32/x64/DirectML.dll
```

## (2) npm dependencies

| Package | Version | Kind |
|---|---|---|
| `onnxruntime-node` | 1.21.0 (exact) | **native**, N-API (`napi-v3`), so the same binary loads in plain Node and in Electron's utilityProcess with no rebuild |
| `onnxruntime-common` | 1.21.0 | pure JS, the only runtime dependency of onnxruntime-node |
| `phonemizer` | 1.2.1 (exact) | pure JS + wasm, ESM (`import` → `dist/phonemizer.js`) |

- Droppable: every `onnxruntime-node/bin/napi-v3` folder except `win32/x64` (already gone on the PC);
  `onnxruntime-node/script` and `/lib` (install and TypeScript sources; already gone); `tar`, `global-agent` and
  their trees (install script only; not on the PC).
- `DirectML.dll` (18.5 MB raw, about 6 MB compressed): the voices use the CPU only, but keep the DLL unless you prove
  on Windows that `onnxruntime_binding.node` still loads without it (rename it, start the staged server, ask for a
  voice). If in doubt, keep it.
- `onnxruntime_binding.node` finds `onnxruntime.dll` next to itself; keep the three files together in that folder and
  do not put them inside `app.asar` (they are under `resources/game`, unpacked, as today).

## (3) Settings, env vars, and what happens when something is missing

- No new setting in the shell. Nothing to pass. The server's env from `server-env.js` is fine as it is.
- `GAME_UI_VOICE=0` turns voices off (for tests that must stay quiet, or a fallback switch). Unset = on.
- `GAME_UI_VOICE_THREADS=<n>`: CPU threads for synthesis. Default half the logical cores, at most 6.
- The player's volume lives in the page (Options → Sound → Voices, `localStorage` key `hl-settings`, field
  `voice`, default 0.8; 0 = off).
- The model loads lazily: when a New Game starts (`POST /api/voice {"warm":true}`) or at the first line. Load takes
  about 1.5 to 2 s and the server process grows by about 1 GB RAM (measured 0.95 GB on the PC).
- **Model or packages missing** (or `GAME_UI_VOICE=0`): `/api/status` has `voice: false`, `POST /api/voice` answers
  503, the page hides the Voices slider and shows a one-line note, and the game plays silently. The server does
  not crash and starts as fast as before (the voice code imports onnxruntime only when it is first used).
- **Model present but fails to load**: logged once on stderr (`Voices: could not load the model: ...`), that request
  answers 500, `/api/status` turns `voice: false`, the game continues silently.
- Startup log lines to expect: `Voices: on` (or `off`), and after the warm request
  `Voices: Kokoro-82M ready in N ms (T threads)`.

## (4) How to check it headless

Against the staged server (`node build/game/game-ui/server.js`, or inside `test-staged.mjs` / the contract test),
and again through `hollow://game` in the e2e test of the built app:

1. `GET /api/status` → `voice: true`.
2. `POST /api/voice` with `{"warm":true}` → 204.
3. `POST /api/voice` with `{"who":"vesper","text":"Strange... I feel I have stood on this bridge before."}` →
   200, `Content-Type: audio/wav`, body longer than 44 bytes (expect about 150 KB), and an `X-Voice-Ms` header.
   Allow 30 s for the first one (it may load the model); later ones take about a quarter of the clip's length.
4. `POST /api/voice` with `{"who":"player","text":"hello"}` → 204 (the player has no voice).
5. `POST /api/voice` with `{"who":"vesper","text":"你好"}` → 204 (no English words).
6. Optional, worth one check: abort a pending `/api/voice` fetch from the page and see that the server skips it
   (the proxy passes `req.signal` to the upstream fetch, so the server's `res.on('close')` should fire). If Electron
   does not abort the upstream request, voices still work; the server just makes clips nobody plays, which can
   delay the next line on a slow PC. Report it rather than changing game-ui.

By hand in the exe: start an English New Game. The ship's opening lines and every crew introduction are voiced, each
character in a different voice, and Options → Sound shows a Voices slider. A Chinese game shows the slider but stays
silent. `autoplayPolicy: 'no-user-gesture-required'` is already set in `window.js`, which the voices rely on. The
game page gets no CSP today; if one is ever added for `hollow://game`, it needs `media-src blob:`.

Useful test additions: add `game-ui/server/voice/model/kokoro-82m-v1.0-q8w.onnx` and
`game-ui/node_modules/onnxruntime-node/package.json` to the `must exist` list in `verify-package.mjs`, add checks 1 to
4 to the contract test, and update `test/stage-game.test.mjs` if it pins the allow-list.

## (5) Must not be packed

- `game-ui/tools/` (`shrink-kokoro.py`, `voice-check.mjs`): already denied by name.
- `game-ui/README.md`, logs, `backup*` folders: already denied.
- Anything under `Kiroween/tmp/` (`tts-bench`, benchmark bundles, the original fp32 model) and
  `project-files/kiroween/voice-samples`: outside the staged folders; keep it that way.
- A full-platform `node_modules` from `npm install` (see above).

## Size and start-up time

Measured compression of the new files: model about 87 MB (LZMA), voices about 5 MB, node_modules about 13 to 17 MB.
So the portable exe goes from 115 MB to about **220 MB**, over the 200 MB warning in `verify-package.mjs`. The
portable exe unpacks itself on every launch (about 20 s for 110 MB today), so expect about 35 to 45 s. Please measure
both and report them; the project owner decides if that is acceptable. Ways to win some back, if asked: drop
`DirectML.dll` after the check in (2) (about 6 MB compressed).

## More game-ui changes coming?

None from the voice work. The one likely follow-up is re-casting a voice in `server/voice/cast.js` after the user
listens (a data-only change; a rebuild picks it up). The user has said a post-game review page and short character
cards will come "later"; ask the coordinator whether those are starting before you snapshot. Close a running exe
before rebuilding.
