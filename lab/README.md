# Hollow Lantern · AI Lab

A small local website for tuning the prompts and behavior of the werewolf AI. Games have 8, 10 or 12 players (10 by default); the cast is drawn at random from the 15 characters in `prompts/characters.json`.

**Language.** `createGame({ lang: 'zh' })` plays a game in Simplified Chinese (the default is `'en'`; game-ui passes it from its language switch). The characters go by their `name_zh` from `characters.json` (the player seat is 守灯人) and use its `style_zh` and `signature_zh` (Chinese speech style and catchphrases), a language block appended to the cached rules block tells the models to write every free-text field in Chinese with fixed terms that match the UI, the task prompts ask for speech "in Simplified Chinese", and the engine's own fixed lines (fallbacks, mock lines) are in Chinese too. Prompts, system lines and turn hints stay English templates; game-ui translates those by pattern in `game-ui/public/js/lang/zh-engine.js`, so tell the game-ui side when a template changes. In a Chinese game a Chinese name (or `name(id)`) written in an id field is mapped back to the id before validation. An English game is unchanged.

| Role | Team | Ability |
|---|---|---|
| Wolf | Wolf | Know each other. Each evening they talk in secret (when more than one is alive), then the lead Wolf (rotates every night) picks one non-Wolf to attack. |
| Traitor | Wolf (wins with the Wolves) | None. Is a Human to every scan. Does not know the Wolves, and they do not know the Traitor, but the Wolves know there is one and try to work out who. The engine lists for the Wolves every report they know is false. |
| Engineer | Human | Each evening scans one character: Wolf or Human. |
| Doctor | Human | Each morning learns whether yesterday's voted-out character was a Wolf or a Human. |
| Guardian Angel | Human | Each evening protects one character (not themselves); an attack on them fails. |
| Stay-behind (a pair) | Human | None, but the two know each other is a Human. Either may claim "X and I are the Stay-behinds" (only a claim; nothing confirms it). The Wolves and the Traitor may fake it; a real Stay-behind knows any other claim is a lie, and the engine tells them so. The Wolves are told when a non-Wolf names a Wolf as their partner (only the Traitor would). |
| Crew | Human | None. |

Roles by number of players (`SETUPS` in `src/roles.js`):

| Players | Wolf | Traitor | Engineer | Doctor | Guardian Angel | Stay-behind | Crew |
|---|---|---|---|---|---|---|---|
| 8 (quick) | 2 | 1 | 1 | 1 | 1 | 0 | 2 |
| 10 (standard, default) | 3 | 1 | 1 | 1 | 1 | 2 | 1 |
| 12 (large) | 4 | 1 | 1 | 1 | 1 | 2 | 2 |

Only these three sizes exist; any other number gets the default 10.

**Why these three:**
- **Same tension in each.** A miss is a vote that sends a non-Wolf (or the Traitor) to the Cold. After the second miss, the night attacks let the Wolves draw level and win, however many Wolves were caught before. Each night the Guardian Angel saves someone buys the Humans some slack.
- **The old setup was too easy for the Humans.** Earlier versions had 2 Wolves in 10 players. There the Wolves needed three misses, and the Humans won about 80% of the test games.
- **Each size adds something.** 8 has the core roles. 10 adds the Stay-behind pair and a third Wolf. 12 adds a fourth Wolf and a second Crew member.

`rules.md` and the role cards are filled in for the game's setup (`{{playerCount}}`, `{{setupText}}`, `{{roleList}}` from `roles_public.md`, `{{packIntro}}`, `{{pairNote}}`). Claims of a role that is not in the game are refused.

The Humans win when every Wolf is gone. The Wolf team wins when living Wolves are at least as many as everyone else alive (the Traitor counts as "everyone else").

## Getting started (Windows)

1. Install Node.js 18.18 or newer (https://nodejs.org, pick LTS).
2. Open a terminal in this folder:
   ```
   cd C:\Users\Diannian\Desktop\Kiroween\lab
   npm install
   copy .env.example .env
   ```
3. Open `.env` in a text editor and put your key after `ANTHROPIC_API_KEY=`.
4. Start the server:
   ```
   npm start
   ```
5. Open http://localhost:5173 in your browser.

Without a key the site still works and falls back to Mock mode (random canned lines), which is handy for checking the flow.

### Other providers: DeepSeek and OpenAI (user, 2026-11-27)

Pick the provider in the game form (or `--provider deepseek|openai` in `tools/run_game.mjs`). Each needs its own key in `.env`: `DEEPSEEK_API_KEY` or `OPENAI_API_KEY`. Without that key a game on that provider stops at its first call with "the key is not set" (it does not fall back to Mock).

| Provider | Model (default) | Reasoning effort | Structured output | Prompt caching |
|---|---|---|---|---|
| Anthropic | `claude-haiku-5-5` | the game's effort (low / medium / high) | JSON Schema | cache breakpoints on the rules, the card and the speech log |
| DeepSeek | `deepseek-flash` | `none` (thinking off), the lowest | JSON mode: the system prompt starts with a fixed description of the fields and an example | automatic prefix cache; hits are reported as `prompt_cache_hit_tokens` |
| OpenAI | `gpt-6-luna` | `none`, the lowest | JSON Schema, strict | explicit cache breakpoints on the rules, the card and each speech-log segment, in explicit mode; `prompt_cache_key` gives each character its own cache key (a hash of its system prompt) |

- Both new providers use Chat Completions over plain `fetch` (no new package). The prompt keeps the same layout as for Anthropic: the system message (rules, then the character card), then the speech log, then the task, so each character's next call starts with the same text as its last one and that part is read from the cache. DeepSeek gets the log and the task as one user message. OpenAI gets one user message per log segment, then the task.
- GPT-5.6 and later read a cached prefix only where it ends at a breakpoint of the new request; the automatic breakpoint alone gave about 81% (every call reused the system message only). So every part that does not change carries an explicit `prompt_cache_breakpoint` (the rules, the card and the last 48 log segments), and `prompt_cache_options: { mode: 'explicit' }` keeps the task out of the cache. Measured on 2026-11-27: each call then reads the whole of its character's previous prompt up to the task and writes only the new log lines (88.4% after each character's first call in a one-day game, about the same as DeepSeek). A character's first call reads nothing, with one key per character or one per game.
- The game's effort setting applies to Anthropic only: DeepSeek and OpenAI always run at their lowest effort. `DEEPSEEK_REASONING_EFFORT` (none / low / high / max) and `OPENAI_REASONING_EFFORT` (none / low / medium / high / xhigh / max) in `.env` override it.
- Usage is stored in the same fields as for Anthropic (cache read = the provider's cached tokens), so "Cache read" and the cache share work for all three. Each DeepSeek or OpenAI call stores its own cost (`cost_usd`): DeepSeek flash at its peak or off-peak price for the time of the call (off-peak is half; peak is 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday), GPT-6 Luna at $0.1 input / $0.01 cached / $0.125 cache write / $0.5 output per million tokens.
- DeepSeek's answer is checked field by field (unknown keys dropped, missing keys get their empty value, a wrong type or enum value is a bad answer and is retried with feedback like any other).

## How to use it

- **Game tab**: choose the number of players, then "All AI" to watch the AIs play each other, or "I'll play" to take one of the seats (your role is random).
  - Each day runs: **Morning** (last night's death is announced, the Doctor gets a result) → **Discussion** → **Challenges** → **Vote** → **Free time** → **Evening** (the Guardian Angel protects someone, the Engineer scans someone, the Wolves talk in secret and the lead Wolf picks the victim) → **Night**.
  - The secret Wolf talk is one line from each living Wolf (lead first), then the lead decides. It is only in the Wolves' prompts, is shown with "Show truth" on, and is written to the log. If you are a Wolf you take part.
  - **Discussion** is one opening round: each living character, in order, speaks or stays silent.
  - **Challenges** start on Day 2: on Day 1 the vote follows the opening round directly (system line "There are no challenges on Day 1. The vote begins."; user, 2026-11-26). From Day 2 on they come in rounds. At the start of a round, every character who has not challenged yet today is asked at the same time (parallel calls) whether to challenge someone, whom, and how strong their evidence is (`strong`, `medium`, `weak` or `none`, their own judgment; the prompt gives rough examples). The requests are queued strongest evidence first, in random order within one level, and run one by one. The first request of a round starts at once. Every later one was decided before the earlier confrontations, so its challenger is asked again, alone (one call), whether to keep it, switch target, or drop it. The challenger and the challenged then argue it out, challenger first, for at most 5 rounds. Either side may call a witness (at most 2 per confrontation), who may refuse. A confrontation stops early when one side ends it or when someone repeats themselves almost word for word. When the round's queue is empty and it ran at least one confrontation, a new round is polled. Each character challenges at most once per day; the vote starts when a round runs no confrontation, or when "Max challenges/day" is reached (default 5, up to 8). Requests still waiting then are dropped.
  - In "I'll play" mode you can speak or stay silent in the opening round, answer when you are challenged, and testify or refuse when asked. Starting a challenge yourself is not supported yet.
  - Someone is voted out every day, Day 1 included. A tie at the top triggers one runoff vote between the tied characters; if that ties again, one of them is picked at random.
  - Free time has two sessions, **late morning** and **afternoon**. In each one, every living character (you too) chooses one person to go and find, or keeps to themselves; several may choose the same person, and nobody can choose themselves. The AIs decide all at once (`task_free_visit.md`), then the talks run in speaking order. Talks that share nobody run at the same time; someone found by several people has those talks one after another and remembers the earlier ones.
  - A talk is up to 4 lines between two AIs (2 each) and up to 6 when you take part (3 each); either side can end it early. The one who came speaks first (`task_chat.md`). Only the two people in a talk know it happened: talks between AIs are hidden unless "Show truth" is on, and they only ever reach the prompts of the two people in them.
  - In private, characters may claim a role (with or without a result, e.g. "I am the Guardian Angel"); private claims are checked for consistency like public ones. A Wolf may admit to being a Wolf in private; the prompts tell it never to in public (there is no engine check for this: it misfired on lines like "I am not a Wolf"). Each `role_xxx.md` lists the private-talk moves that role may use; `rules.md` lists the ones open to everyone.
  - **Votes and night actions are generated at the same time** (user, 2026-11-26): all AI votes of a round are asked at once, and in the evening the Guardian Angel, the Engineer and the lead Wolf's opening line (or the attack, when only one Wolf is left) are asked at once. Nobody sees another vote before the tally or another night action before morning, so the answers do not change; it is only faster. The results are logged in the usual order. The rest of the Wolf talk, the free-time talks and everything in the meeting stay one by one, because there each answer depends on what came before. When you play, your own vote or night action stays in its usual place: the AIs before it are asked together, then you act, then the AIs after it.
  - "Step" runs one unit of work (one speech, a round of votes, or the night actions that can run together); "Auto-run" keeps going until the game ends or it is your turn.
  - Tick "Show truth" to see everyone's role, inner thoughts, and night actions.
  - Click any AI entry to see that call's **full prompt**, the raw model output, token usage, and validation results on the right.
- **Prompts tab**: edit the files in `prompts/` directly in the browser. Saved changes apply to the next AI call, no restart needed.
- **Logs**: every game is written to `logs/`. The `.md` file is easy to read; the `.json` file contains the full prompt and response of every call.

## Prompt structure (and caching)

Prompt caching is a prefix match, so each call's prompt is laid out from most stable to least stable:

| Part | Files | Cached? |
|---|---|---|
| Output schema | one schema in `src/llm.js`, the same for every call | Yes (the API puts it before the system prompt, so it must never change between calls) |
| System block 1: general rules | `rules.md` | Yes (shared by all characters, so it hits across characters) |
| System block 2: character card + secret role | `character.md` + `characters.json` + `role_*.md` | Yes (fixed for this character for the whole game) |
| User message, part 1: public speech log | built in `src/engine.js` (`speechLogBlocks`) | Yes (it only grows at the end, so each call reads what this character's previous call cached and pays only for the new lines) |
| User message, part 2: the current task | `task_*.md` (public facts, private knowledge, private conversations, the confrontation in progress, instructions) | No |

Why it is built this way:
- **One schema for every call.** Every task fills the same JSON fields (`inner`, `silent`, `refuse`, `challenge`, `target`, `speech`, `claim_*`, `witness`, `end_confrontation`, `evidence`) and leaves the ones it does not use empty. A different schema per task would throw away the whole cache, rules included, every time the task kind changes.
- **The public facts open with a status summary** (`statusLine` in `src/engine.js`): who is alive, who was sent to the Cold and who was killed at night (never Wolves), how many Wolves can still be alive given the public Wolf reports about characters sent to the Cold, and who claims each ability role (one claimer, or several of whom only one can be real). It is built only from public information, so it never leaks hidden roles. Real games showed the AI miscounting the remaining Wolves and voting out uncontested ability claimers without it.
- **The speech log is the same for every task kind** (all days, oldest first) and is split into blocks: one per line, or one per finished confrontation. The confrontation in progress is shown in the task part and joins the log as one block when it ends. When the log passes 200 lines, whole old days are dropped.

The top bar shows the cache hit rate. The first call for a character is a cache write; most calls after that should be cache reads. The call inspector shows the two user-message parts separately.
If cache reads stay at 0, check whether `rules.md` has become too short (Haiku 5.5 needs at least 512 tokens to cache), or whether you edited a rules file in the middle of a game. Changing the effort level also invalidates the cache, so keep it the same for a whole game. The default effort is `medium` (the engine, `src/llm.js` and the lab form all default to it); Haiku 5.5 thinks adaptively, and the thinking is billed as output tokens.

## Validation rules (in `src/engine.js`)

After every AI output, the engine checks that:

- role claims (Engineer, Doctor, Guardian Angel, Stay-behind) are allowed for the right roles and only for roles in the game: the real Engineer, Doctor, Guardian Angel and Stay-behinds may only claim their own role and must report truthfully (a Stay-behind names the real partner); Wolves and the Traitor may fake any of them; Crew may fake an ability role (not Stay-behind) as bait;
- every claim, true or fake, could be true and stays consistent: one role per character, at most one scan or protection per evening that has passed, Doctor reports only about characters voted out on earlier days, and nobody changes a result they already reported;
- vote, attack, protection and scan targets are valid living characters; Wolves never attack each other; the Guardian Angel never protects themselves; on Day 1 nobody may vote for the player (user, 2026-11-26; `rules.md` states it through `{{day1VoteRule}}`, which is empty when nobody plays);
- nobody uses another character's signature words (`signature` in `characters.json`, for example Sable's "darling"). This check is soft: if the retries run out on it alone, the answer is still used instead of a fallback.

A violation is written back into the prompt and the answer is regenerated once. If it still fails, a fallback is used (the speech becomes a short silence, the vote is random). All of this is flagged on the page.

## Bold plans for the Wolf team

Left to themselves, the AI Wolves and Traitor almost never fake a claim, and fake claims are what make the game fun. So at the start of each game (`assignPlans` in `src/engine.js`):

- the Traitor gets a plan 80% of the time: fake-claim Engineer (55%) or fake-claim Doctor (45%). The earlier lie-low and decoy plans were dropped on 2026-11-25, because in rounds 12 to 14 they almost never did anything (no lurker ever claimed, and only one decoy drew votes). The Traitor and the Wolves still do not know each other;
- one of the Wolves gets a plan 60% of the time: fake-claim Engineer (70%) or Doctor (30%); with a Stay-behind pair in the game, it may instead be to pose as the pair together with a packmate (Engineer 65%, Doctor 25%, fake pair 10%), and the packmate is told to confirm. These weights follow what each fake claim earned the Wolf team in rounds 12 and 13;
- if the Traitor's plan is a fake Doctor, the Wolf plan is never a fake Doctor too;
- the real Engineer (if an AI) gets a plan 40% of the time: claim Engineer in the Day-1 opening round, and call any earlier Engineer claim a lie. This keeps the rule "a real Engineer may also claim on Day 1" true in practice, so a Day-1 Engineer claim is really ambiguous. It is drawn after the Wolf-team plans, so a seed keeps its Wolf-team plans.

Fake Engineer, Doctor and Stay-behind plans follow one logic, the same for the Traitor and the Wolves, and the rules tell every player about it (including that a real Engineer may also claim on Day 1, so a lone Day-1 claim proves nothing):

- **Fake Engineer, Day 1.** In the opening round of Day 1, the planner must claim Engineer (role only, no result yet) in their speech, as long as nobody has claimed Engineer before their turn. If someone has, the plan is off and the planner is told not to claim it, so that two fakes do not collide. From Day 2 on they report one invented result per day.
- **Fake Doctor, Day 2.** In the opening round of Day 2, the planner must claim Doctor with a result for whoever was sent to the Cold on Day 1, even if someone already claimed Doctor.
- **Fake Stay-behind pair, Day 1.** In the opening round of Day 1, the planner must claim that they and the chosen packmate are the Stay-behinds, as long as nobody has claimed to be a Stay-behind before their turn; the packmate confirms. If a pair spoke first, the claim is no longer required: the planner is told that a later pair usually reads as the copy and chooses to contest it that same day or drop the plan.
- The "must" is checked by the engine (`requiredClaim`): an opening speech without the claim is sent back once with feedback, and if it still lacks the claim, the fallback makes the claim with a canned line.
- Every fake result must help the Wolf side. The plan text and the role prompts say what helps (clear a suspected Wolf, accuse a Human who threatens the Wolves, never accuse someone already known not to be a Wolf) and ask the planner to reason it out in the inner thought first. The engine refuses one clearly harmful report: a Wolf's fake Engineer calling a packmate "a Wolf".

The plan shows in that character's private knowledge, and a Wolf's plan also shows to the other Wolf, until it is carried out (it then turns into "keep the story going"), called off, or past its day. A player in these roles gets no plan. Plans use their own random stream, so a seed still gives the same roles. With "Show truth" on, a "Plan" badge on the seat shows the plan, and the log header lists the plans.

## When the API cannot be reached

A bad answer and an unreachable API are handled differently. Fallbacks are only for bad answers.

- **Connection error** (network or proxy change, timeout): the SDK retries twice. If it still fails, the lab builds a new client and tries once more.
- **Connection pool:** the lab gives the SDK its own connection pool on plain HTTP/1.1, passed with each request, and builds a fresh pool along with the new client after a connection error. Node 26 turns HTTP/2 on by default in its fetch pool, and a broken HTTP/2 session (`ERR_HTTP2_INVALID_SESSION`) stayed in that global pool and failed every later call of the game, even from a new client.
- **Still failing, or another API error** (bad key, rate limit, server error or overload, invalid request): the game stops at that step. Nothing is skipped and no fallback line is used.
  - Auto-run stops, the status pill turns red ("Anthropic unreachable"), and a red box above the log says what happened and where the game stopped.
  - **Retry** runs that same step again. If auto-run was on, it resumes after a successful retry.
  - If a private-talk reply fails, your message is taken back so you can send it again.
- The `.md` log marks a stopped game, and the call inspector keeps the failed attempt with the error.

## Adding roles later

Add an entry in `src/roles.js` (team, whether scans see it as a Wolf, which roles it may claim), a matching `role_xxx.md` and a line in `roles_public.md` in `prompts/`, and add it to `SETUPS` (with enough characters in `characters.json` for the largest game). Roles with an evening ability also need a task file and handling in the evening flow in `src/engine.js`. Each `role_xxx.md` lists the strategies that role may use; they are options for the AI, not rules.
