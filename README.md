# Hollow Lantern

*A masked trial between the stars.* Hollow Lantern is a single-player social-deduction game played as a trial-style
visual novel. You are the Lantern-keeper aboard the starship Hollow Lantern, at a masquerade where some of the crew are
Wolves. Every other seat is an AI character played by a large language model, each with their own personality, secret
role and plan: they talk, accuse, claim roles, lie and vote, day after day, and you have to find the Wolves before they
take the ship.

**Demo video:** https://youtu.be/dbQ27nQxI3Q

## Screenshots

![Title screen](docs/screenshots/title.jpg)

![Morning meeting: an AI character speaks](docs/screenshots/meeting.jpg)

![Post-game review: every mask taken off](docs/screenshots/review.png)

## Download and run (Windows 10/11, x64)

1. Download `HollowLantern-0.1.0-portable.exe` (about 251 MB) from this repository's
   [Releases](https://github.com/Diannian1337/hollow-lantern/releases) page and double-click it. Nothing to install.
2. Windows SmartScreen may say "Windows protected your PC", because the exe is not signed. Click **More info**, then
   **Run anyway**.
3. A picture ("Unpacking the ship…") shows for about 10 seconds while the exe unpacks itself. It does this on every
   launch.
4. A Settings window opens over the title: paste an Anthropic API key and press **Save**, or choose **Play offline**
   (canned lines, fully playable). A DeepSeek or OpenAI key can be saved there instead. Later, click the "AI:" line on
   the title screen to open Settings again.
5. Character voices are English only and are made on your CPU (about 1.3 to 1.5 GB of extra memory). A Chinese game is
   silent.

## Features

- **AI characters.** Every seat except yours is played by Claude Haiku 5.5 (Anthropic) by default, or by DeepSeek Flash
  or GPT-6 Luna (OpenAI) when only that key is saved. Without a key the game runs offline with canned lines.
- **15 original characters**, each with a costume, a personality, a speech style and catchphrases. A game has 8, 10 or
  12 players, drawn at random.
- **Roles:** Wolf, Traitor, Engineer (scans someone each evening), Doctor (learns whether the voted-out character was a
  Wolf), Guardian Angel (protects someone each evening), a Stay-behind pair, and Crew. The engine checks every role
  claim against the rules, and a real role holder can only report the truth.
- **A trial in phases:** the morning meeting, challenges and confrontations with witnesses, the vote that sends someone
  to the Cold, free-time private talks in the cabins, and the night.
- **Your moves:** speak in your own words, present a role claim (or just say it; the game reads claims out of your
  lines), challenge, call witnesses, vote, and act at night if your role can.
- **Watch mode:** a game with only AI players, with an option to reveal every secret.
- **Time rewind:** when you die, your pocket watch can take you back to an earlier moment for time shards.
- **Post-game review:** *Unmasked* shows every character's true role, fate, claims and secret plan; *Lies* lists every
  fake claim and false result with what the liar was thinking; *Full log* marks each claim TRUE or LIE.
- **An opening** on the ship's bridge, where the crew walks in with short character cards.
- **English and Simplified Chinese**, switchable at any time; each language is shown whole. The AI characters speak and
  think in the language the game started in.
- **Character voices** for the AI characters' English lines, made on your own computer with Kokoro-82M (no network, no
  key).
- **Desktop app:** one portable exe; a Settings window for the API keys (each stored with Windows' own encryption,
  never written to a log); a 16:9 game window with fullscreen (F11); a remembered window; crash recovery; a clean quit.

## How Kiro was used

The desktop app in `desktop/` was written, packaged and tested by Kiro, spec first:

- **Spec:** `.kiro/specs/desktop-app/` holds `requirements.md`, `design.md` and `tasks.md` (tasks 1 to 22, with "Done when"
  checks). Later changes (three AI providers, portable exe only, Settings reachable from inside the game,
  packaged voices, a minimized and muted test mode) were added to the spec as new requirements and tasks.
- **An earlier spec,** `.kiro/specs/hollow-lantern-core/`, is the original day-1 plan for the game. It is marked
  superseded and kept for history.
- **Steering:** `.kiro/steering/` (`product.md`, `story.md`, `structure.md`, `tech.md`, `desktop.md`) holds the
  project's standing rules: the setting, the folder layout, the tech choices, English-only files, `lab/` and
  `game-ui/` read-only for the desktop work, and automated runs always minimized and muted.
- **Hooks:** `.kiro/hooks/desktop-tests.json` runs the desktop unit tests after Kiro saves or creates a file under
  `desktop/`, and the contract test (the real game server playing a short offline game) after each spec task.
- **Headless runs:** `kiro-runs/` holds the prompt and the full log of each of the ten Kiro CLI runs
  (`kiro-cli chat --no-interactive`) that built `desktop/`: the Electron shell and its test-first modules, Settings and
  key storage, packaging into one portable exe, the voices, start-up time, and the release tests.
  `kiro-runs/voice-packaging.md` is the hand-off note for packaging the voices. Kiro kept `lab/` and `game-ui/`
  read-only; the one exception (run 6, approved) added the desktop bridge lines to the title screen and Options in
  `game-ui/`, listed in `desktop/NOTES-for-game-ui.md`.

## Repository layout

| Folder | What |
|---|---|
| `game-ui/` | The game: a plain Node server and a browser UI (16:9 stage, no build step). It imports the engine from `lab/`. |
| `lab/` | The AI engine (roles, prompts, characters, the Anthropic, DeepSeek and OpenAI providers) and a small local website for tuning prompts. |
| `desktop/` | The Electron desktop app, built by Kiro. See `desktop/README.md`. |
| `.kiro/` | Kiro specs, steering files and hooks. |
| `kiro-runs/` | Prompts and logs of the headless Kiro CLI runs. |
| `docs/` | Screenshots for this README. |

## Build from source

Needs Node.js 18.18 or newer; the voices and the desktop app need Windows x64.

1. **Engine:** `cd lab`, `npm install`. To play with a key from source, copy `.env.example` to `.env` and add your key.
2. **Game:** do not run `npm install` in `game-ui/`. For the voices, download `voice-runtime-win-x64.zip` from the
   Release and unzip it into `game-ui/` (it adds `node_modules/` and the voice model). Without it, or with
   `GAME_UI_VOICE=0`, the game runs silently. Then `cd game-ui`, `node server.js`, and open http://localhost:5180.
3. **Desktop app:** `cd desktop`, `npm install`, then `npm start` to run from source or `npm run dist` to build
   `desktop/dist/HollowLantern-0.1.0-portable.exe` (the build packs the voices, so it needs the voice runtime in
   `game-ui/`). On PowerShell, use `npm.cmd` if `npm` is blocked. Details: `desktop/README.md`.

## License and credits

MIT, see [LICENSE](LICENSE). All characters, names and art are original to this project.

Third-party components (see `game-ui/server/voice/NOTICE.md`):

- Kokoro-82M v1.0 (Apache-2.0), the speech model and voices; the kokoro-onnx export and vocabulary (MIT); voice files
  from kokoro-js (Apache-2.0).
- onnxruntime-node (MIT), which runs the model.
- phonemizer (Apache-2.0), which bundles espeak-ng (GPL-3.0-or-later) compiled to WebAssembly.
- Electron (MIT), the desktop shell.
- Fonts: Cinzel, Cormorant Garamond and Noto Serif SC (SIL Open Font License).
