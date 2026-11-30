> **SUPERSEDED (2026-11-26). Do not implement this spec.** It is the original day-1 plan (React/TypeScript rewrite, 6 characters, memory fragments). The game was built instead in `lab/` (engine + prompts) and `game-ui/` (player UI); the current work is `.kiro/specs/desktop-app/`. Kept for history only.

# Requirements Document

## Introduction
Hollow Lantern is a single-player, in-browser social deduction game: together with 6 LLM-driven AI crew members, the player must find the Hollow possessed by "the Pale" aboard a Halloween ghost starship. The game is played in "loops": after each loop ends, time rewinds and roles are re-randomized, but the player keeps Memory Fragments across loops, which unlock new dialogue, branches, and the true ending. For the setting and terminology, see the steering file `story.md`.

This spec covers the MVP (to be completed within a single day, 11/25) as well as the extensions marked Stretch.

## Requirements

### Requirement 1: Start and Title Screen
**User Story:** As a player, I want to start the game as soon as I open the web page, without signing up or configuring anything.

#### Acceptance Criteria
1. WHEN the player opens the web page THEN the system SHALL display the title screen, including the game name, the Gourd Clock, and the "Begin the Night" and "Codex (Memory Archive)" buttons.
2. WHEN the page loads THEN the system SHALL call `GET /api/health`; IF it returns `llm: false` or the request fails THEN the system SHALL use Mock dialogue mode and display an "Offline spirits (mock mode)" badge in the corner.
3. WHEN the player clicks "Begin the Night" THEN the system SHALL start a new loop (Requirement 2).
4. IF a cross-loop save exists THEN the title screen SHALL display the number of completed loops (the number of extinguished candles) and the number of unlocked fragments (x/12).
5. WHEN the player clicks "Demo mode" on the title screen THEN the system SHALL start the loop with a fixed seed, guaranteeing that the same actions produce the same role assignments and night outcomes.

### Requirement 2: Loop Start and Role Assignment
**User Story:** As a player, I want the roles to be different every loop, so that every rewind brings fresh deduction.

#### Acceptance Criteria
1. WHEN a new loop starts THEN the system SHALL use seeded random numbers to assign roles among the 6 AIs: 1 Hollow in loops 1–2 and 2 Hollow from loop 3 onward; 1 Medium; the rest are Crew.
2. The player SHALL always be on the Crew side (the Lantern-keeper), and the player knows their own role.
3. IF Branch A is unlocked THEN Vesper SHALL be fixed as Crew and, at the start of Day 1, privately tell the player the true role of one other character.
4. IF an Echo Letter was written in the previous loop THEN the system SHALL, at the start of Day 1, publicly display this loop's role of the character named in the letter.
5. WHEN a loop starts THEN the system SHALL display a brief opening narration (the ball begins, the lights flicker) and then proceed to the Day 1 discussion.

### Requirement 3: Daytime Discussion
**User Story:** As a player, I want to gather clues by talking to, accusing, and showing goodwill to the AI crew members.

#### Acceptance Criteria
1. Each day SHALL have 3 discussion rounds; in each round the player SHALL choose one action: Accuse, Defend, Ask (ask someone about a topic), Treat, Trick, Stay Silent.
2. The Ask action SHALL offer a list of topics: the base topics "last night", "your role", and "who do you suspect", plus special topics unlocked by fragments and characters (e.g., "the clock", "loops", "costume").
3. Treat and Trick can be used at most 1 time per day in total.
4. WHEN the player performs an action THEN the system SHALL select 2–3 living AIs to respond: the character named always responds, and the rest are chosen from the characters with the highest suspicion / relevant to the topic.
5. Each AI's response SHALL be generated in that character's speech style and be based only on the information that character should know (Requirement 8).
6. WHEN an AI responds THEN the system SHALL update the suspicion matrix based on the response and show public suspicion in the UI as the color of each character card's "suspicion glow".
7. The Medium AI SHALL, in some round after Round 1 of Day 1, publicly claim to be the Medium and report its check results (if it is a fake Medium, i.e., a Hollow in disguise, it may lie).
8. Dialogue SHALL be displayed as a chat log; each message shows the character's avatar/mask icon and name, and AI messages have a typewriter effect.
9. WHILE waiting for an LLM response THE UI SHALL display a "Spirits whispering…" loading animation and prevent duplicate submissions.

### Requirement 4: Voting and Exile
**User Story:** As a player, I want to vote after the discussion to exile the person I suspect.

#### Acceptance Criteria
1. WHEN the 3rd discussion round ends THEN the system SHALL enter the voting phase, and the player chooses one living character to vote for.
2. Each living AI SHALL vote according to the voting rules (design.md), and the system SHALL reveal the votes one by one.
3. WHEN the votes are tallied THEN the character with the most votes SHALL be "Sent to the Cold" with a dissipation animation; IF there is a tie THEN no one is exiled ("The Cold refuses").
4. IF the player is exiled THEN this loop is lost, and the game proceeds to the loop end (Requirement 7).
5. The exiled character's role SHALL NOT be revealed (to preserve the deductive tension), unless the player has unlocked extra information from the corresponding fragment.

### Requirement 5: Night
**User Story:** As a player, I want events to happen at night, so that the next day brings new information.

#### Acceptance Criteria
1. WHEN night falls THEN the Hollow SHALL choose a living non-Hollow character to attack; that character is announced dead the next morning ("only a mask was found").
2. On the 1st night the player SHALL NOT be an attack target (protected by the Gourd Clock). After that, if the player is attacked, this loop is lost.
3. The Medium (if alive) SHALL check one character, and the result is stored only in the Medium's private memory.
4. The night SHALL be shown as a cutscene of about 3 seconds (flickering candles, footstep text), then proceed to the next day.
5. (Stretch) The Warden protects one character; the protected character cannot die that night.

### Requirement 6: Win/Loss Determination
#### Acceptance Criteria
1. WHEN all Hollow have been exiled THEN the Crew side wins.
2. WHEN the number of living Hollow ≥ the number of living non-Hollow (including the player) THEN the Hollow side wins.
3. WHEN the player dies or is exiled THEN this loop is lost.
4. Win/loss SHALL be checked after every exile and after every night.

### Requirement 7: Loop End and Rewind
**User Story:** As a player, I want every loop to end with something gained, motivating me to play another loop.

#### Acceptance Criteria
1. WHEN a loop ends THEN the system SHALL display an outcome card (win/loss), a **reveal of everyone's true role this loop**, and a list of the fragments newly unlocked this loop.
2. The system SHALL play the Gourd Clock rewind animation (one candle goes out, the screen reverses) and increment the loop count by 1.
3. IF Branch B is unlocked THEN the loop-end screen SHALL allow the player to write an Echo Letter: choose a character whose role will be revealed at the start of the next loop.
4. Cross-loop data (loop count, unlocked fragments, unlocked branches, pending Echo Letter) SHALL be saved in localStorage and not lost on page refresh.
5. The Codex page SHALL list all 12 fragments: unlocked ones show their title and content; locked ones show "???" and a one-line vague hint.
6. The Codex SHALL provide a "Reset all memories" button (requires a second confirmation).

### Requirement 8: LLM Character Dialogue
**User Story:** As a player, I want every AI crew member to have a distinct personality, and to be able to lie and reason.

#### Acceptance Criteria
1. The system SHALL build a separate prompt for each AI utterance, containing: the character's profile and speech style, this loop's public chat log (the most recent 20 messages), that character's private knowledge (its own role; a Hollow knows its partners; the Medium knows its check results), and the fragment hints it is currently allowed to reveal.
2. The prompt SHALL NOT contain the true roles of other characters (except for the private knowledge permitted above).
3. LLM output SHALL be JSON: `{ "speech": string, "suspicion": { [characterId]: number }, "claim": "medium" | null, "claimResult": {"target": id, "isHollow": boolean} | null }`; validated with zod.
4. IF output validation fails THEN the system SHALL retry once; if it still fails, Mock lines are used.
5. `speech` SHALL be truncated to at most 280 characters.
6. Hollow AIs SHALL be instructed to pose as Crew and deflect suspicion; Crew AIs SHALL be instructed to reason honestly from public information.
7. The server side SHALL only proxy requests, without exposing the API Key to the client.
8. The system SHALL support three providers, OpenAI, DeepSeek, and Anthropic, selected via the environment variable `LLM_PROVIDER`; switching providers SHALL NOT require changing any client code.
9. WHERE the mock badge is located on the title screen THE UI SHALL, in online mode, display the current provider and model name (e.g., "Spirits: deepseek · deepseek-chat").

### Requirement 9: Memory Fragments and Branches
**User Story:** As a player, I want to discover the characters' secrets through specific actions, piecing together the truth like a puzzle.

#### Acceptance Criteria
1. The system SHALL implement 12 fragments, each with a deterministic unlock condition (design.md "Fragment Rules").
2. WHEN a fragment's condition is met in the current loop THEN the system SHALL add "You may reveal: <fragment hint>" to the prompt for that character's next utterance, and after the utterance display a "✦ Memory Fragment unlocked" pop-up.
3. Some fragments SHALL unlock new Ask topics or new actions, which take effect in subsequent loops.
4. WHEN vesper_2 is unlocked THEN Branch A takes effect; WHEN iggy_2 is unlocked THEN Branch B takes effect.
5. WHEN morrow_2, cass_2, laszlo_2, and rue_2 are all unlocked THEN the title screen SHALL show an entry point to the "All Souls" final loop.

### Requirement 10: True Ending Loop
#### Acceptance Criteria
1. The final loop SHALL use fixed roles: Laszlo and Rue are Hollow, Vesper is the Medium, and the rest are Crew.
2. The player SHALL gain the Unmask action (once per loop): choose a character + an accusation.
3. WHEN the player uses Unmask on Cass and names "the Pale's roots" THEN the system SHALL play the true ending cutscene "Dawn of the Lantern" and show the credits.
4. IF Unmask is used incorrectly THEN the action is spent, and the game continues under the normal rules.

### Requirement 11: Visuals and Atmosphere
#### Acceptance Criteria
1. The whole app SHALL use a Halloween space palette: background deep purple #1a0b2e, primary pumpkin orange #ff7518, accent ghostly green #7cff6b, text bone white #f2e8d5.
2. The Gourd Clock component SHALL display the remaining candles (showing at most 13; used loops appear as extinguished).
3. Character cards SHALL display a mask icon (emoji or SVG may be used: 🐦‍⬛🎃⚕️👻🧛🧙), name, alive/dead status, and suspicion glow.
4. The background SHALL have slowly drifting fog and stars; buttons have a flickering candlelight effect on hover.
5. The interface SHALL display completely at 1280×720, suitable for screen recording.
6. (Stretch) Sound effects: clock chimes, wind, a low drone on exile; provide a mute button.

### Requirement 12: Demo and Reproducibility
#### Acceptance Criteria
1. Demo mode SHALL use a fixed seed, and lines in Mock mode are also deterministic.
2. The system SHALL provide a developer shortcut `Shift+D` that displays all characters' true roles (for development/demo use only).
3. The system SHALL provide a developer shortcut `Shift+F` that unlocks all fragments, for recording the true ending.
