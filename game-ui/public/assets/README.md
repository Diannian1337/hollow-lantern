# Asset slots

Drop files here and reload the page. Nothing else to change: the server lists what exists (`/api/assets`),
and anything missing falls back to a generated placeholder.

| Folder | File name | Size and notes |
|---|---|---|
| `portraits/` | `<characterId>.png` | Standing sprite, transparent background, about 1000×1500 (2:3), figure facing the viewer, head in the top third |
| `avatars/` | `<characterId>.png` | Square face icon, about 256×256. Optional: without it the portrait is cropped |
| `bg/` | `<scene>.jpg` | 1600×900 or larger. Scenes: `title`, `meeting`, `confront`, `vote`, `corridor`, `chat`, `night`, `ending` (`vote` falls back to `meeting`, `chat` to `corridor`, `ending` to `title`) |
| `sfx/` | `<name>.mp3` | `blip`, `day`, `challenge`, `death`, `cold`, `vote`, `claim`, `report`, `win`, `lose`, `click` |

Character ids: `vesper`, `iggy`, `morrow`, `cass`, `laszlo`, `rue`, `bram`, `juno`, `otto`, `sable`,
`nell`, `fen`, `kit`, `dov`, `zara`, and `player` (the Lantern-keeper).

`.png`, `.webp`, `.jpg` and `.svg` all work for images; `.mp3`, `.ogg` and `.wav` for sound.
`fonts/` holds the bundled UI fonts (Cinzel, Cormorant Garamond; SIL Open Font License).
