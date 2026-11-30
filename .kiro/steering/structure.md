---
inclusion: always
---

# Repository structure and ownership

```
Kiroween/
├─ .kiro/
│  ├─ steering/              product, story, structure, tech (always); desktop (desktop/** only)
│  ├─ specs/desktop-app/     CURRENT spec: the Electron desktop app
│  ├─ specs/hollow-lantern-core/  SUPERSEDED day-1 plan, kept for history only
│  └─ hooks/                 agent hooks (created by the desktop-app tasks)
├─ lab/                      game engine + AI prompts (+ a prompt-tuning website on port 5173)
│  ├─ src/engine.js          the whole game: phases, AI calls, validation, plans (createGame, step, submitPlayer, view, snapshot)
│  ├─ src/roles.js           ROLES, SETUPS (8/10/12), CLAIMABLE
│  ├─ src/llm.js             Anthropic client (one shared JSON schema, prompt caching, effort), Mock, ServiceError
│  ├─ src/rng.js             seeded PRNG (state can be saved/restored for the rewind)
│  ├─ src/prompts.js         reads prompts/ from disk on every call
│  ├─ src/env.js             loads lab/.env (values already in process.env win)
│  ├─ prompts/               rules.md, role_*.md, task_*.md, characters.json, roles_public.md
│  ├─ tools/run_game.mjs     headless real-model test games
│  ├─ .env                   ANTHROPIC_API_KEY (never commit, never package)
│  └─ node_modules/          @anthropic-ai/sdk 1.6.0 (the engine's only dependency)
├─ game-ui/                  the player-facing game (zero build, vanilla ES modules)
│  ├─ server.js              static files + JSON API; imports the engine from ENGINE_DIR (default ../lab)
│  ├─ server/                player-actions (bridge), view (what the client may see), lookahead (prefetch),
│  │                         claim-reader (claims in typed text), timeline (time rewind)
│  ├─ public/                index.html, css/, js/ (director, stage, turns, menus, i18n, lang/en|zh|zh-engine), assets/
│  ├─ tools/                 smoke.mjs, rewind-test.mjs, lang-check.mjs, build-zh-font.py
│  └─ README.md              the full API contract, file map, rewind and language rules
├─ desktop/                  NEW (desktop-app spec): Electron shell that runs game-ui/server.js
├─ art/                      source art (bg_v1, portraits_v1 = old backup, concepts)
└─ screenshots/
```

## Ownership (important)
- `lab/` and `game-ui/` are **being edited in parallel by other agents** (prompt tuning, the rewind feature, UI
  fixes). For the desktop-app spec they are **read-only reference and runtime input**: do not edit, move, rename,
  reformat or "clean up" anything in them. The desktop app must work with them exactly as they are, and keep
  working when they change.
- If the desktop app needs something from them, write it down in `desktop/NOTES-for-game-ui.md` (what and why) and
  work around it inside `desktop/` meanwhile. The user decides when such a change lands.
- `desktop/` and `.kiro/` are yours.
- `lab/.env` holds a real API key. Never print it, copy it, commit it or package it.

## Repository rules (hackathon)
- `.kiro/` must be committed (judges look at it); never add it to `.gitignore`.
- Never commit `.env`, `logs/`, `node_modules/`, `desktop/dist/` or `desktop/build/game/`.
