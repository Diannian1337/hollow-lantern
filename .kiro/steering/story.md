---
inclusion: always
---

# World, terms and characters (original setting)

The data lives in code; this file is the summary. Character data: `lab/prompts/characters.json`
(`name`, `name_zh`, `title`, `costume`, `personality`, `style`, `style_zh`, signature words).
UI names and titles: `game-ui/public/js/lang/en.js` and `zh.js` (`name.<id>`, `title.<id>`, `costume.<id>`).
If this file and the code disagree, the code wins.

## Setting
Halloween night. The deep-space liner **Hollow Lantern** has lost power and contact with every port inside a purple
nebula. A masquerade ball is under way, and everyone wears a mask or costume. Something formless in the nebula slips
into people's minds through their masks; the possessed are called **Wolves**. By day they pass as guests; at night
they attack one person, and next morning only that person's mask is found.

The player is the **Lantern-keeper** (seat id `player`, zh 守灯人). The opening: they wake in a cryo pod with no memory,
the ship's AI addresses the crew on the bridge, the cast walks in one by one, and the AI has a private word with the
player. From the second game on, the opening is a short "we meet again, loop N" version (loop counter kept locally).
The Lantern-keeper wears a pumpkin-shaped pocket watch: the time rewind.

## Terms (use these exact words in UI, prompts and docs)
| English | zh (UI) | Meaning |
|---|---|---|
| Wolf / the Wolves / the Pack | 狼人 | the possessed; Wolf team |
| Traitor | 叛徒 | Human by role, wins with the Wolves, scans as Human, does not know the Wolves |
| Engineer | 工程师 | scans one character each evening: Wolf or Human |
| Doctor | 医生 | each morning learns whether yesterday's voted-out character was a Wolf or a Human |
| Guardian Angel | 守护天使 | protects one character each evening (not themselves) |
| Stay-behind (pair) | 留守人员 | two Humans who know each other; may claim "X and I are the Stay-behinds" |
| Crew | 船员 | no ability |
| sent to the Cold | 送入冷冻舱 | eliminated by vote (sealed into a cryo pod) |
| claim | 声明 | saying you hold a role, optionally with a result |
| challenge / confrontation | 质询 / 对质 | the Day 2+ one-on-one argument; either side may call a witness |
| time shards | 时间碎片 | the player's rewind currency (20 a game) |

Role names are only labels for an ability; a character's ship job (Captain, Pharmacist, ...) is not a role.
The exact zh strings are in `game-ui/public/js/lang/zh.js`; they win over this table.

## The cast (15 AI characters + the player)
| id | Name (zh) | Ship job | Costume | Personality |
|---|---|---|---|---|
| vesper | Vesper (薇丝帕) | Navigator | raven mask, black feathered cape | calm, quiet, observant; feels she has seen this moment before |
| iggy | Iggy (伊吉) | Ship's Mechanic | welding helmet carved like a jack-o'-lantern | warm, talkative, joker; stutters when nervous |
| morrow | Morrow (茉萝) | Ship's Pharmacist | plague-doctor beak mask | polite, rational; avoids talking about herself |
| cass | Cass (卡斯) | Stowaway kid | bedsheet ghost, no visible feet | innocent, curious; strange questions |
| laszlo | Laszlo (拉斯洛) | Captain | vampire cape, high collar | commanding, arrogant |
| rue | Rue (露) | Botanist | witch hat, soil on her cuffs | gentle, mysterious; plant metaphors |
| bram | Bram (布拉姆) | Security Chief | patchwork monster mask, neck bolts | gruff, suspicious, secretly soft |
| juno | Juno (朱诺) | Radio Operator | cat ears, whiskered half-mask | quick, nosy, playful gossip |
| otto | Otto (奥托) | Galley Cook | mummy bandages with sauce stains | cheerful, anxious peacemaker |
| sable | Sable (塞布尔) | Lounge Singer | skeleton bodysuit, black lace veil | dramatic, charming ("darling") |
| nell | Nell (奈尔) | Ship's Archivist | scarecrow hat, burlap patches | shy, precise; remembers every word |
| fen | Fen (芬恩) | Ship's Chaplain | grim reaper hood, cardboard scythe | serene, oddly cheerful about death |
| kit | Kit (基特) | Deckhand | devil horns, tail, plastic pitchfork | hot-headed, loyal, quick to say sorry |
| dov | Dov (多夫) | Stage Magician | headless-horseman coat, pumpkin head under one arm | playful showman, loves misdirection |
| zara | Zara (扎拉) | Purser | spider-queen crown, eight-legged cape | sharp, businesslike; keeps score of debts |
| player | Lantern-keeper (守灯人) | (the player) | pumpkin-shaped pocket watch on the chest | whoever the player is |

Each character uses only their own catchphrases (the engine checks signature words). Portraits:
`game-ui/public/assets/portraits/<id>.webp`; each character also has a cabin background `bg/room_<id>.webp`.

## Visual identity
Deep-space purples and blues, pumpkin orange, ghostly accents; painted backgrounds; serif type (Cinzel, Cormorant
Garamond, Noto Serif SC); torn-paper panels and hand-lettered menus. The layout follows trial visual-novel conventions
(boxless dialogue, centered speaker, corner controls, full-screen menus) with all art, logo and colors original.
