// UI-only data about each character: accent color and placeholder silhouette.
// Names, titles and costumes as shown come from the language tables (lang/*.js: name.<id>, title.<id>,
// costume.<id>); the engine's own (lab/prompts/characters.json) are the fallback for a character missing there.
// A character missing here still works: it gets a color from FALLBACK and a plain silhouette.

export const CAST = {
  vesper: { accent: '#8f7cff', sigil: 'raven' },
  iggy: { accent: '#ff8a2a', sigil: 'pumpkin' },
  morrow: { accent: '#d8c9a6', sigil: 'beak' },
  cass: { accent: '#cfe6ff', sigil: 'ghost' },
  laszlo: { accent: '#d2283c', sigil: 'collar' },
  rue: { accent: '#b77cff', sigil: 'hat' },
  bram: { accent: '#8fd16a', sigil: 'bolts' },
  juno: { accent: '#ffb347', sigil: 'cat' },
  otto: { accent: '#e7d4a8', sigil: 'bandage' },
  sable: { accent: '#f05a8a', sigil: 'veil' },
  nell: { accent: '#e0bd62', sigil: 'scarecrow' },
  fen: { accent: '#a9c4d6', sigil: 'reaper' },
  kit: { accent: '#ff4b3a', sigil: 'horns' },
  dov: { accent: '#7fe0a8', sigil: 'headless' },
  zara: { accent: '#4fc3ff', sigil: 'spider' },
  player: { accent: '#ffb35c', sigil: 'hood' },
};

const FALLBACK = ['#7fd1c4', '#e59f6b', '#a6b4ff', '#e57f9b', '#c9d77a'];

export function castOf(id) {
  if (CAST[id]) return CAST[id];
  let n = 0;
  for (const ch of String(id)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return { accent: FALLBACK[n % FALLBACK.length], sigil: 'plain' };
}

export const accentOf = (id) => castOf(id).accent;

// Role names, role descriptions and scan words are in the language tables (lang/*.js: role.*, blurb.*, scan.*)
