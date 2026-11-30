---
inclusion: always
---

# Product: Hollow Lantern

## One-liner
A **masked social deduction game among the stars** (Werewolf-style) in which every other character is an LLM.
On Halloween night the deep-space liner *Hollow Lantern* drifts powerless in a purple nebula. Wolves wear human
faces among the masked guests. The player, the **Lantern-keeper**, must survive the days of meetings, challenges,
votes and private talks, and help their side win. When they die, their pumpkin-shaped **pocket watch** can turn
time back to an earlier moment of the same game, for **time shards**. Only the player remembers.

Submission for the Kiroween 2026 hackathon (Devpost, deadline Dec 4 2026, 2:00 PM PT).

## What exists today (source of truth)
- `lab/`: the game engine and the AI prompts (Node ESM, Anthropic Claude Haiku 5.5 with prompt caching, Mock fallback).
  Also a small tuning website (port 5173) that is not part of the shipped game.
- `game-ui/`: the player-facing game: a trial-style visual-novel UI on a fixed 1600×900 stage, served by a tiny Node
  server (port 5180) that imports the engine from `lab/` (no copy, no build step).
- `desktop/` (spec `.kiro/specs/desktop-app`): an Electron window that runs the game-ui server and shows the game as a
  local desktop app. This is the version judges and players download.
- `.kiro/specs/hollow-lantern-core/` is the original day-1 plan (React/TS rewrite, 6 characters, memory fragments).
  It is **superseded**; do not implement it.

## How a game plays
- 8, 10 (default) or 12 seats; the cast is drawn at random from 15 original characters; the player takes one seat
  (random secret role) or watches an all-AI game.
- Roles: Wolf, Traitor (Wolf team, scans as Human), Engineer (scans one person each evening), Doctor (learns whether
  yesterday's voted-out character was a Wolf), Guardian Angel (protects one person each evening), Stay-behind pair
  (know each other is Human), Crew.
- Each day: Morning (night victim announced) → Discussion (opening round; from Day 2 challenge rounds with one-on-one
  confrontations and witnesses) → Vote (someone is always "sent to the Cold") → Free time (two sessions of private
  talks) → Evening (secret actions, Wolf talk) → Night.
- Role claims (true or fake) are the heart of the game; the engine validates every claim for consistency.
- The player wins only if **their side wins and they are alive at the end**. Time rewind: 20 shards a game, five
  checkpoints a day (discussion, challenges/vote, private talks I, private talks II, evening); going back to the latest
  costs 1, the one before 2, and so on. Same dice after a rewind; AIs never know.

## Product rules (decided with the user; do not change without asking)
- **All AI characters are original.** Genre inspirations only (social deduction + time loops); no names, characters,
  art, music or terms from existing works.
- **Language:** every file in the repo is English (code, comments, docs, prompts). The game ships in English and
  Simplified Chinese, switchable in Options; each language is shown whole (no mixing). AI lines follow the language
  the game was started in.
- **No typewriter effect** anywhere: text appears whole, instantly.
- **Playable with no setup**: without an API key the game runs in Mock mode (canned lines) and stays fully playable.
- The engine owns the truth; the LLM only talks (see `tech.md`).

## Judging alignment (five equal criteria)
1. Impact: a complete, downloadable game showing "LLMs as players of social deduction".
2. Kiro usage: specs (this folder), steering, agent hooks, test-driven work on the desktop shell.
3. Design polish: painted backgrounds and portraits, trial-VN layout, a real desktop window (16:9, fullscreen).
4. Creativity: Werewolf × time rewind × Halloween masquerade in space.
5. Demo video: fixed seeds (Options → Game → Seed) make a game reproducible for recording.
