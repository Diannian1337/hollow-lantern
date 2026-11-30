> **SUPERSEDED (2026-11-26). Do not implement this spec.** It is the original day-1 plan (React/TypeScript rewrite, 6 characters, memory fragments). The game was built instead in `lab/` (engine + prompts) and `game-ui/` (player UI); the current work is `.kiro/specs/desktop-app/`. Kept for history only.

# Implementation Plan

Execute in order. Run `npm test` after completing each task. Tasks marked (Stretch) are done only after the MVP runs end to end.

- [ ] 1. Project scaffolding
  - Create a React + TypeScript project with Vite; install tailwindcss, zustand, zod, framer-motion, vitest, express, dotenv, concurrently, tsx.
  - Configure `npm run dev` to start Vite and `tsx watch server/index.ts` together; Vite proxies `/api` → `http://localhost:8787`.
  - Create `.env.example` (LLM_PROVIDER, LLM_API_KEY, LLM_MODEL, LLM_BASE_URL, with example comments for all three providers) and `.gitignore` (ignore .env; do **not** ignore .kiro).
  - Create the empty directories and files according to structure.md.
  - _Requirements: 1.2, 8.7_

- [ ] 2. Engine base types and RNG
  - 2.1 Write all of the types from design.md into `src/engine/types.ts`.
  - 2.2 Implement `rng.ts` (mulberry32, pure functions that return the new state); write tests: same seed, same sequence.
  - _Requirements: 12.1_

- [ ] 3. Content data
  - 3.1 `src/content/characters.ts`: write the 6 characters according to story.md.
  - 3.2 `src/content/fragments.ts`: id, owner, title, text, and hint for the 12 fragments (in English, 2–3 sentences each, based on the secrets in story.md).
  - 3.3 `src/content/mockLines.ts`: at least 3 templates per character × per action (accuse/defend/ask/treat/trick/silent/claim/intro), with placeholders, reflecting the speech style.
  - _Requirements: 8, 9.1_

- [ ] 4. Loop creation `setup.ts`
  - Implement createLoop: role assignment, suspicion initialization, vesper_2 ally, Echo Letter reveal, fixed final-loop roles, opening narration.
  - Tests: role counts are correct; 2 Hollow from loop 3 onward; with vesper_2, vesper is crew; same seed, same assignment; finalLoop roles are fixed.
  - _Requirements: 2.1–2.5, 10.1_

- [ ] 5. Player actions and suspicion `actions.ts` + `suspicion.ts`
  - Implement applyPlayerAction along with responder selection, publicSuspicion calculation, and clamping.
  - Tests: suspicion changes for each action; treat/trick once per day; responders include the target, number 2–3, and the logic that forces the Medium to claim.
  - _Requirements: 3.1–3.4, 3.6, 3.7_

- [ ] 6. AI response handling
  - Implement applyAiResponse: log append, suspicion delta clamped to ±15, claim handling (including two competing Medium claims), unlocking of fragments waiting to be spoken.
  - Tests: after a claim, the named character's suspicion rises; when two characters claim, both become suspected.
  - _Requirements: 3.5–3.7, 9.2_

- [ ] 7. Voting, night, win/loss, phase advancement
  - 7.1 `voting.ts`: AI voting rules + tallying (a tie means no exile).
  - 7.2 `night.ts`: Hollow target selection (excluding the player on night 1), Medium check, fake Medium results.
  - 7.3 `endings.ts`: the five checkOutcome results.
  - 7.4 `phases.ts`: advanceRound, entering the vote, entering night, new day.
  - Tests cover the cases listed in design.md "Testing Strategy".
  - _Requirements: 4, 5.1–5.4, 6_

- [ ] 8. Fragment rules `fragments.ts` (engine)
  - Implement the 12-rule table, requires dependencies, check timing, the two paths (pending / direct unlock), and the topic-unlock computation `availableTopics(target, meta, state)`.
  - Tests: at least one triggering case and one non-triggering case per rule.
  - _Requirements: 9.1–9.5_

- [ ] 9. LLM layer
  - 9.1 `schema.ts`: zod schema, speech truncated to 280.
  - 9.2 `prompts.ts`: build the system/user prompts according to design.md; test information isolation.
  - 9.3 `mockProvider.ts`: deterministic template selection.
  - 9.4 `remoteProvider.ts`: call /api/chat, parse, retry once, fall back to Mock.
  - 9.5 `server/providers/`: ChatAdapter interface, openaiCompatible (openai + deepseek), anthropic (Messages API), getAdapter selection logic; use mock fetch to test all three providers' request formats and response parsing.
  - 9.6 `server/index.ts`: /api/health (returns provider, model) and /api/chat (15s timeout, 502 errors), calling getAdapter.
  - 9.7 Client-side JSON extraction (strip code fences, slice out the braces); the title screen displays the current provider · model.
  - _Requirements: 8.1–8.9, 1.2_

- [ ] 10. Store
  - gameStore (startLoop / act / vote / runNight / endLoop, busy lock) and metaStore (localStorage persistence, try/catch).
  - Integration test: under MockProvider, run a full loop with random actions; no errors thrown, ends in ≤10 days.
  - _Requirements: 3.9, 7.4_

- [ ] 11. Theme and base components
  - theme.css: color variables, fog and starfield background animation, flickering-candlelight hover, CRT scanline overlay.
  - Components: GourdClock (candle count), CrewCard (mask, status, suspicion glow, role tag), ChatLog (typewriter, gold frame for fragments), ActionBar (three-step selection: action→target→topic).
  - _Requirements: 11.1–11.5, 3.8_

- [ ] 12. Screens and flow
  - TitleScreen, GameScreen, VoteOverlay (vote-by-vote animation, dissipation effect), NightOverlay, LoopEndScreen (role flip reveal, new fragments, Echo Letter, rewind animation), CodexScreen (including reset confirmation), EndingScreen.
  - App.tsx wires together the complete flow; developer shortcuts Shift+D, Shift+F.
  - _Requirements: 1, 4, 5.4, 7, 10, 12.2, 12.3_

- [ ] 13. Polish and demo prep
  - Check the display at 1280×720; run through Demo mode once to confirm it is reproducible.
  - README: how to play, how to configure the LLM, how Kiro was used (where the spec / steering / hooks screenshots go).
  - _Requirements: 1.5, 11.5, 12.1_

- [ ] 14. (Stretch) Warden role
  - _Requirements: 5.5_

- [ ] 15. (Stretch) Chinese/English switching (UI copy + LLM output language)

- [ ] 16. (Stretch) Sound effects and mute button
  - _Requirements: 11.6_

- [ ] 17. (Stretch) Kiro hooks
  - When `src/engine/**` is saved, automatically run the relevant tests; when `src/content/**` is saved, check consistency with story.md.
