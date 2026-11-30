---
inclusion: always
---

# Technical conventions

## Stack (as built)
- **Runtime:** Node.js ESM everywhere (`"type": "module"`, top-level `await` in `game-ui/server.js`). Node 18.18+.
- **Engine and prompts:** `lab/src/*.js`, `lab/prompts/*`. One dependency: `@anthropic-ai/sdk` (1.6.0).
- **Game UI:** zero build, zero dependencies. `node:http` server + vanilla ES modules, a fixed 1600×900 stage scaled
  to fit the window (letterboxed). No framework, no bundler, no TypeScript. Keep it that way.
- **Desktop:** Electron (see `.kiro/specs/desktop-app/design.md` and `desktop.md` steering).
- **LLM:** Anthropic Messages API, default model `claude-haiku-5-5` (`ANTHROPIC_MODEL` overrides), structured JSON
  output with one shared schema, prompt caching, `effort` low/medium/high (game-ui default: low, chosen in Options →
  AI reasoning). Without `ANTHROPIC_API_KEY` every game uses the Mock provider.

## Engine invariants (never break these)
1. **The engine owns the truth; the LLM only talks.** Roles, deaths, votes, claims and wins are computed by the
   engine. Model output is validated (`validateOutput`, `validateClaim`), retried once with feedback, then replaced by
   a fallback. It can never change the truth.
2. **Information isolation.** Each character's prompt holds only what that character knows. `game-ui/server/view.js`
   decides what the page may see; roles and inner thoughts reach the client only for the player's own knowledge, in
   spectator reveal mode, or at the ending (`?final=1`).
3. **Prompt caching layout is load-bearing:** schema → `rules.md` → character card + role → public speech log (grows
   only at the end) → task. Do not reorder, do not vary the schema per task, do not change effort mid-game.
4. **Determinism:** all dice come from the seeded PRNG; the rewind restores `rng.state()` and replays cached AI
   answers keyed by the whole prompt (`game.callModel`). Same seed + same moves = same game.
5. **The time rewind is the player's secret.** No AI prompt may ever mention rewinds, shards or checkpoints.
6. **API failures halt, they do not fake.** A `ServiceError` stops the game at that step (HTTP 503 with the game);
   the page shows Retry. Fallback lines are only for invalid answers, never for an unreachable API.
7. Prompt philosophy (user): explain facts and let the model reason; avoid hard-coded bans that kill variety. The
   exception is the fake-claim plans, which carry hard "must claim" rules.

## game-ui ↔ engine contract (what other code relies on)
- `game-ui/server.js` env: `GAME_UI_PORT` (default 5180; not `PORT`), `ENGINE_DIR` (default `../lab`),
  `GAME_UI_LOGS` (`0` = no JSON logs in `game-ui/logs/`), `GAME_UI_LOOKAHEAD` (default 40).
- It listens on `127.0.0.1` only. `GET /api/status` → `{ model, hasKey, engineDir }`. Full API in `game-ui/README.md`.
- The page uses only relative URLs (`/api/...`, `css/...`, `assets/...`) and keeps its settings in `localStorage`
  (`hl-settings`, plus the opening's loop counter). The URL hash holds the current game id (reload = resume).
- Games live in server memory; restarting the server ends them.

## UI rules
- No typewriter or text animation: lines appear whole.
- Each language is shown whole: an English game shows no Chinese and a Chinese game no English (`t(key)`,
  `lang/en.js` + `lang/zh.js` with the same keys; engine system lines are translated by `lang/zh-engine.js`).
- Keep the stage 16:9; it scales but never reflows.

## Tests and checks
- `node game-ui/tools/smoke.mjs 5 mock`: whole games through the HTTP API (catches bridge/engine drift).
- `node game-ui/tools/rewind-test.mjs`: rewind determinism without API or server.
- `node game-ui/tools/lang-check.mjs 3 zh`: engine lines that would show the wrong language.
- `node lab/tools/run_game.mjs ...`: real-model games (costs API credits; run several in parallel, never serially).
- Desktop: `npm test` in `desktop/` (node:test), see the desktop-app spec.
- Mock games need no network. The API key lives in `lab/.env` (dev) or the desktop app's encrypted settings.

## Code style
- Small modules, plain functions, JSDoc where a shape is not obvious. Comments explain why, in English.
- No new heavy dependencies in `lab/` or `game-ui/`. In `desktop/`, dependencies are limited to Electron,
  electron-builder and test tooling.
