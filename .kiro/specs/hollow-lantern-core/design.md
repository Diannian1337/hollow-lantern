> **SUPERSEDED (2026-11-26). Do not implement this spec.** It is the original day-1 plan (React/TypeScript rewrite, 6 characters, memory fragments). The game was built instead in `lab/` (engine + prompts) and `game-ui/` (player UI); the current work is `.kiro/specs/desktop-app/`. Kept for history only.

# Design Document

## Overview
The architecture has three layers:
1. **Engine (pure TS)**: owns all of the game's truth; deterministic and unit-testable.
2. **LLM layer**: turns "a character needs to speak now" into a prompt, gets JSON back, and hands it to the engine after validation. Switchable between Remote / Mock.
3. **UI (React + Zustand)**: renders state and collects player actions.

```
UI ──playerAction──▶ gameStore ──applyAction──▶ Engine
                         │                         │
                         │◀──pendingSpeakers───────┘
                         ▼
                    LLM provider ──JSON──▶ Engine.applyAiResponse
```

## Data Model (src/engine/types.ts)

```ts
export type CharacterId = 'vesper' | 'iggy' | 'morrow' | 'cass' | 'laszlo' | 'rue';
export type ActorId = CharacterId | 'player';
export type Role = 'crew' | 'hollow' | 'medium' | 'warden';
export type Phase = 'intro' | 'day' | 'vote' | 'night' | 'loopEnd';

export interface Character {
  id: CharacterId;
  name: string;
  mask: string;          // emoji
  title: string;         // position
  personality: string;
  speechStyle: string;
  topics: string[];      // Ask topics specific to this character (may require a fragment to unlock)
}

export type PlayerAction =
  | { type: 'accuse'; target: CharacterId }
  | { type: 'defend'; target: CharacterId }
  | { type: 'ask'; target: CharacterId; topic: string }
  | { type: 'treat'; target: CharacterId }
  | { type: 'trick'; target: CharacterId }
  | { type: 'silent' }
  | { type: 'unmask'; target: CharacterId; accusation: string };

export interface ChatMessage {
  id: string;
  speaker: ActorId | 'narrator';
  text: string;
  day: number;
  round: number;
  kind: 'speech' | 'action' | 'system' | 'fragment';
}

export interface LoopState {
  seed: number;
  rngState: number;
  loopIndex: number;            // which loop this is (starting from 1)
  isFinalLoop: boolean;
  day: number;                  // starting from 1
  round: number;                // 1..3
  phase: Phase;
  roles: Record<ActorId, Role>; // player is always 'crew'
  alive: Record<ActorId, boolean>;
  suspicion: Record<CharacterId, Record<ActorId, number>>; // observer -> suspect, 0..100
  publicSuspicion: Record<ActorId, number>;  // average over all Crew observers, used for the UI glow
  claims: Partial<Record<CharacterId, 'medium'>>;
  mediumResults: { day: number; target: ActorId; isHollow: boolean }[]; // private to the Medium
  treatTrickUsedToday: boolean;
  treatCount: Partial<Record<CharacterId, number>>;   // number of Treats this loop
  trickedWhileCrew: Partial<Record<CharacterId, boolean>>;
  askedTopics: { target: CharacterId; topic: string; day: number }[];
  accusedOnDay: Partial<Record<CharacterId, number[]>>;
  ejected: { day: number; id: ActorId | null }[];
  killed: { night: number; id: ActorId }[];
  pendingFragments: string[];   // fragments satisfied this loop, waiting for their character to speak them
  unlockedThisLoop: string[];
  revealedAtStart: { id: CharacterId; role: Role; source: 'vesper' | 'echo' }[];
  unmaskUsed: boolean;
  log: ChatMessage[];
  outcome: null | 'crewWin' | 'hollowWin' | 'playerDead' | 'playerEjected' | 'trueEnding';
}

export interface MetaState {          // localStorage key: 'hollow-lantern-meta-v1'
  loopsCompleted: number;
  fragments: string[];              // ids of unlocked fragments
  echoLetter: CharacterId | null;   // character whose role will be revealed next loop
  seenTrueEnding: boolean;
}
```

## Random Numbers (rng.ts)
mulberry32. `nextFloat(state) => [value, newState]`; the state is stored in `LoopState.rngState`, and all randomness goes through it. Normal mode seed = `Date.now()`; Demo mode seed = `20261031`.

## Loop Start (setup.ts)
`createLoop(meta, { seed, finalLoop }) => LoopState`
1. If `finalLoop`: laszlo, rue = hollow; vesper = medium; the rest crew.
2. Otherwise: hollowCount = `meta.loopsCompleted >= 2 ? 2 : 1`; if `meta.fragments` contains `vesper_2`, vesper is excluded from the candidates and fixed as crew; shuffle with rng to assign hollow and medium, the remainder crew.
3. Suspicion initialization: every observer toward everyone = 20 + rng(0..10), toward self = 0; Hollow toward their partners = 0.
4. If it contains `vesper_2`: randomly pick 1 non-vesper character, `revealedAtStart.push({id, role, source:'vesper'})`, and tell the player privately with a system message ("Vesper whispers: …").
5. If `meta.echoLetter`: publicly reveal that character's role for this loop, `source:'echo'`, and clear echoLetter (the store writes it back to meta).
6. phase = 'intro'; write the opening narration to the log.

## Phase State Machine (phases.ts)
```
intro ──start──▶ day(round1) ─▶ day(round2) ─▶ day(round3) ─▶ vote
vote ──resolve──▶ (checkWin) ─▶ night ──resolve──▶ (checkWin) ─▶ day(day+1, round1)
any checkWin hit ─▶ loopEnd
```
- `advanceRound(state)`: if round < 3 then round+1, otherwise phase='vote'.
- New day: `treatTrickUsedToday=false`, round=1.

## Player Actions (actions.ts)
`applyPlayerAction(state, action) => { state, responders: CharacterId[] }`
| Action | Suspicion effect (for each living Crew/Medium observer o) | Recorded |
|---|---|---|
| accuse T | S[o][T] += 12; S[o][player] += 3 (accusing has a cost) | accusedOnDay[T].push(day) |
| defend T | S[o][T] -= 10; if T's public suspicion > 60, S[o][player] += 6 | |
| ask T topic | No direct change | askedTopics.push |
| treat T | S[T][player] -= 15 | treatCount[T]++, treatTrickUsedToday=true |
| trick T | If T is Hollow: S[o][T] += 8 (it gives itself away); otherwise S[T][player] += 8 | If T is not Hollow, trickedWhileCrew[T]=true; treatTrickUsedToday=true |
| silent | S[o][player] += 2 | |
| unmask | See "True Ending" | unmaskUsed=true |
All values are clamped to 0..100. Hollow observers' S is not affected by the "public" effects (they know the truth), but is used for their own acting strategy.

**Responder selection**: the target (if any, and alive) is always selected; then take 1 by `publicSuspicion` from highest to lowest, then 0–1 by rng, for 2–3 in total, deduplicated. If a living AI is the Medium and has not yet claimed and (has a check result showing a Hollow, or day ≥ 2), force it into the responders and require it to claim in the prompt.

## AI Response Handling
`applyAiResponse(state, speaker, resp)`:
1. Append the speech to the log.
2. Each entry of `resp.suspicion` is clamped to ±15 and applies only to `S[speaker][*]`.
3. If `resp.claim === 'medium'`: record it in claims; write claimResult to the public log; for all Crew observers: if the result says X is Hollow → S[o][X] += 20; additionally, if someone else has already claimed Medium → S[o][*] += 10 for both claimants.
4. If pendingFragments contains a fragment belonging to this speaker → move it into unlockedThisLoop and append a `kind:'fragment'` message to the log.
5. Recompute publicSuspicion = the average of the non-Hollow AI observers' values for each person (for the UI; the player cannot see the truth, so this is fine).

## Voting (voting.ts)
- Crew/Medium AI: votes for the living, non-self character with the highest value in `S[self]`; ties are broken with rng.
- Hollow AI: votes for the living non-Hollow character with the highest publicSuspicion (following the crowd); if the highest is its own partner, it votes for the second-highest non-Hollow character.
- Tally: the character with the most votes is exiled; tie → no one is exiled.
- Returns `{ votes: Record<ActorId, ActorId>, ejected: ActorId | null }`; the UI plays back the votes one by one.

## Night (night.ts)
1. The Hollow choose a target (multiple Hollow share one target): candidates = living non-Hollow; exclude player on night 1. Priority: the real Medium who has claimed > S[any Hollow's "threat"] (the observer with the highest S toward some Hollow) > rng.
2. The Medium (if alive and not Hollow) checks: among the living characters not yet checked, the one with its highest S. The result is written to mediumResults.
3. Fake Medium (Hollow and has claimed): generate a fake result (naming a non-Hollow character), used only the next time it speaks.
4. The target dies; log system message "At dawn, only <name>'s mask was found."

## Win/Loss (endings.ts)
`checkOutcome(state)`: player dead → playerDead; player exiled → playerEjected; living Hollow = 0 → crewWin; living Hollow ≥ living non-Hollow (including the player) → hollowWin; otherwise null.

## Fragment Rules (fragments.ts)
Each rule: `{ id, owner, title, text, hint, check(state, meta, event) => boolean, requires?: string }`. Checked after every player action, exile, night, and loop end. Once satisfied: if the owner is alive, add it to pendingFragments (waiting for the owner to speak it the next time they talk); if the event occurs at loop end or the owner is already dead, unlock it directly and show narration.

| id | requires | Condition | Effect |
|---|---|---|---|
| vesper_1 | — | vesper is alive at the start of Day 3 | Unlocks Ask topic "loops" |
| vesper_2 | vesper_1 | ask vesper "loops" while vesper is alive | Branch A |
| iggy_1 | — | ask iggy "the clock" | Unlocks Ask topic "spare wick" |
| iggy_2 | iggy_1 | treat iggy ≥ 2 times this loop (across two days) | Branch B (Echo Letter) |
| morrow_1 | — | trick morrow while morrow is not Hollow | Unlocks Ask topic "the vial" |
| morrow_2 | morrow_1 | morrow is exiled and morrow is not Hollow | One of the true ending conditions |
| cass_1 | — | ask cass "costume" | Unlocks Ask topic "the ship" |
| cass_2 | cass_1 | Crew wins this loop and cass is alive | One of the true ending conditions |
| laszlo_1 | — | accuse laszlo on Day 1 | Unlocks Ask topic "the course" |
| laszlo_2 | laszlo_1 | laszlo is Hollow this loop and is exiled | One of the true ending conditions |
| rue_1 | — | treat rue | Unlocks Ask topic "the greenhouse" |
| rue_2 | rue_1 | rue is killed in a night attack, or rue is Hollow when you ask rue "the greenhouse" | One of the true ending conditions |

Base Ask topics: `last night`, `your role`, `who do you suspect`; initial character-specific topics: vesper none, iggy `the clock`, morrow none, cass `costume`, laszlo none, rue none (the rest are unlocked by fragments).

Each fragment's `text` (the body shown in the Codex, about 2–3 sentences in English) and `hint` (the vague hint shown while it is locked) are written in `src/content/fragments.ts`, with content based on the secrets in `story.md`.

## True Ending
In the final loop, Unmask appears in the ActionBar. Options: target (any living AI) + accusation ("a Hollow", "the Pale's roots", "the captain's bargain").
- cass + "the Pale's roots" → outcome = 'trueEnding'.
- Any other combination → log "The mask does not come off." and unmaskUsed=true.

## LLM Layer
### Provider Interface (llm/provider.ts)
```ts
export interface SpeakRequest {
  speaker: CharacterId;
  systemPrompt: string;
  userPrompt: string;
  fallbackKey: { action: PlayerAction['type'] | 'claim' | 'intro'; seed: number };
}
export interface AiResponse {
  speech: string;
  suspicion: Partial<Record<ActorId, number>>;
  claim: 'medium' | null;
  claimResult: { target: ActorId; isHollow: boolean } | null;
}
export interface LLMProvider { speak(req: SpeakRequest): Promise<AiResponse>; }
```
- `RemoteProvider`: POST `/api/chat` `{ system, user }`; after receiving `{ text }`, parse it with JSON extraction + zod; on failure, retry once, then fall back to Mock. Which LLM is actually called is decided by the server-side adapter layer; the client does not care.
- `MockProvider`: takes templates from `mockLines.ts` by `(speaker, action)`, selects one using the seed, and substitutes the `{target}` and `{suspect}` placeholders. For a claim, it generates a fixed-format line based on the state. Guarantees at least 3 templates per character per action.

### Prompt Building (llm/prompts.ts)
`buildPrompt(state, meta, speaker, trigger)`:
- **system**:
  ```
  You are {name}, {title} aboard the starship Hollow Lantern, at a Halloween masquerade.
  Costume: {mask desc}. Personality: {personality}. Speech style: {speechStyle}.
  Something called the Pale possesses people through masks; possessed people are "Hollow".
  SECRET (never state directly): your role is {role}. {roleInstructions}
  {privateKnowledge}
  Reply ONLY with JSON: {"speech": "...", "suspicion": {"<id>": -15..15}, "claim": "medium"|null, "claimResult": {...}|null}
  speech: 1-3 sentences, in {language}, in character. Never mention being an AI.
  ```
- roleInstructions:
  - crew: "Reason honestly from public info. Be suspicious of contradictions."
  - medium: "You checked people at night. {results}. {mustClaim ? 'Now publicly claim to be the Medium and report your result.' : 'Decide whether to reveal yourself.'}"
  - hollow: "You are secretly Hollow with {partners}. Pretend to be Crew. Deflect suspicion onto others. {fakeClaim ? 'Claim to be the Medium and report that {fakeTarget} is Hollow.' : ''}"
- privateKnowledge: only what this character should know; if pendingFragments contains this character's fragment: "You may now reveal, in your own words: {fragment.hint for speaker}".
- **user**: the most recent 20 public log entries (`Name: text`), then "The Lantern-keeper just did: {action description}. Respond."
- Unit tests SHALL assert: for any speaker, the system prompt does not contain the true role strings of other characters (except Hollow partners).

### Server (server/index.ts)
- `GET /api/health` → `{ llm: boolean, provider: 'openai'|'deepseek'|'anthropic'|null, model: string|null }` (llm = an API Key is present and the provider is valid)
- `POST /api/chat` body `{ system, user }` → `{ text: string }` (the raw text returned by the model; the client parses the JSON). Timeout 15s; errors return 502 `{ error }`.
- Read `.env` with dotenv. On startup, print the current provider and model (do not print the key).

### LLM Provider Adapter Layer (server/providers/)
```ts
// types.ts
export interface ChatRequest { system: string; user: string; maxTokens: number; temperature: number; }
export interface ChatAdapter { name: string; chat(req: ChatRequest, signal: AbortSignal): Promise<string>; }
```
`getAdapter(env)` in `providers/index.ts` returns an adapter based on `LLM_PROVIDER`; for an invalid value it throws a clear error message. Default parameters: maxTokens 300, temperature 0.9.

**openaiCompatible.ts** (shared by openai and deepseek; only the baseUrl/default model differ)
- `POST {baseUrl}/chat/completions`
- headers: `Authorization: Bearer {key}`, `Content-Type: application/json`
- body: `{ model, messages: [{role:'system',content:system},{role:'user',content:user}], max_tokens, temperature, response_format: {type:'json_object'} }`
- Returns `choices[0].message.content`
- If the service returns 400 indicating that response_format is not supported, drop that field and retry once (for compatibility with some OpenAI-compatible services).

**anthropic.ts** (native Messages API, not the OpenAI format)
- `POST {baseUrl}/v1/messages`
- headers: `x-api-key: {key}`, `anthropic-version: 2023-06-01`, `Content-Type: application/json`
- body: `{ model, max_tokens, temperature, system, messages: [{role:'user',content:user}] }`
- No JSON mode: append "Output only the JSON object, no prose." to the end of system; the return value is the concatenation of all `type==='text'` blocks in `content`.

**Client-side JSON extraction** (llm/schema.ts): first try `JSON.parse(text)`; on failure, strip ``` code fences, take the substring from the first `{` to the last `}`, and parse again; if it still fails, treat it as a validation failure (retry once → Mock).

**Testing**: use a mock `fetch` to assert that the URL, headers, and body generated for each of the three providers are correct, and that each one's response format is parsed correctly.

## Store
- `gameStore`: `loop: LoopState | null`, `busy: boolean`, `provider`; methods `startLoop(opts)`, `act(action)` (applyPlayerAction → request the responders' utterances sequentially/concurrently → applyAiResponse → advanceRound), `vote(target)`, `runNight()`, `endLoop()`.
- `metaStore`: persists MetaState; on `endLoop`, merges unlockedThisLoop into fragments and does loopsCompleted++.

## UI Screens
- **TitleScreen**: title (with flickering candlelight), GourdClock, buttons Begin / Demo / Codex / All Souls (shown conditionally).
- **GameScreen** (1280×720 layout):
  - Left: 6 CrewCards (2×3 grid) + the player card; dead cards turn gray and get cracks; cards whose role has been revealed show a role tag.
  - Center: ChatLog (typewriter effect; fragment messages have a gold border).
  - Bottom: ActionBar (action buttons → choose target → choose topic), showing "Day N · Round r/3".
  - Top right: GourdClock (small) + Codex button + mute.
- **VoteOverlay**: the player chooses a target, then a vote-by-vote animation (400ms per vote); the exiled character's card drifts away.
- **NightOverlay**: full-screen darkness + candles + text, 3 seconds.
- **LoopEndScreen**: win/loss heading, role reveal (flipping the masks one by one), new fragments, Echo Letter (if available), "Turn the Gourd Clock" button (after the rewind animation, returns to the title or starts the next loop directly).
- **CodexScreen**: 12 fragment cards, grouped by character.
- **EndingScreen**: true ending text cutscene + credits ("Built with Kiro").

## Error Handling
- LLM failure: silently fall back to Mock and add a small system notice to the log (development mode only).
- All localStorage reads and writes are wrapped in try/catch; on failure, in-memory defaults are used.

## Testing Strategy
- `engine/__tests__`: setup (role counts, vesper_2 fixing, final loop roles, reproducibility with the same seed), actions (suspicion changes and clamping for each action, treat/trick daily limit), voting (a tie means no exile, Hollow do not vote for their partners), night (no attack on the player on night 1, Medium check results are correct), endings (the four outcomes), fragments (triggering and requires for each rule), prompts (information isolation).
- An integration test that runs a full loop with MockProvider: take random actions until outcome is non-null; assert that nothing throws and that it lasts no more than 10 days.
