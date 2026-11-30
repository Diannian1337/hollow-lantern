// Checks that each language is shown whole. Plays mock games straight on the engine (both engine
// languages), runs every engine-written line (system lines, turn hints, errors, what only the player
// knows; not AI speech) through the UI's sys(), and lists the lines that still show the other language.
//   node tools/lang-check.mjs [games=30] [ui=zh|en]
// Exit code 1 when something leaks. After the engine adds or changes a template, run this and add the
// missing patterns to public/js/lang/zh-engine.js.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.resolve(here, '..', process.env.ENGINE_DIR || '../lab');
const games = Number(process.argv[2]) || 30;
const ui = process.argv[3] === 'en' ? 'en' : 'zh';

// i18n.js only touches the document in setLang()
globalThis.document = { documentElement: { lang: '', dataset: {}, style: { setProperty() {} } } };
const engine = await import(pathToFileURL(path.join(ENGINE_DIR, 'src', 'engine.js')).href);
const i18n = await import(pathToFileURL(path.join(here, '..', 'public', 'js', 'i18n.js')).href);
i18n.setLang(ui);

const AI_TYPES = new Set(['speech', 'chat', 'wolf_talk']); // written by the model, in the game's language
const leaks = ui === 'zh'
  ? (s) => /[A-Za-z]{2,}/.test(s.replace(/[（(]种子 \d+[)）]/, ''))
  : (s) => /[　-〿一-鿿＀-￯]/.test(s);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// One line per template: names and numbers folded away
const seen = new Map();
function note(kind, text, names) {
  if (!text) return;
  let key = text;
  for (const n of names) key = key.split(n).join('<N>');
  key = key.replace(/\d+/g, '#').replace(/(<N> → <N> \(\w+\)(, )?)+/g, '<LIST>').replace(/(<N>: [A-Za-z -]+(, )?)+/g, '<ROLES>')
    .replace(/(<N>(, | and | or ))+<N>/g, '<NAMES>');
  if (!seen.has(key)) seen.set(key, { kind, text });
}

function move(w) {
  const o = w.options || [];
  switch (w.kind) {
    case 'speak': case 'testify': return Math.random() < 0.5 ? { skip: true } : { text: '…' };
    case 'confront_turn': case 'chat': return Math.random() < 0.3 ? { end: true } : { text: '…' };
    case 'wolf_talk': return { text: '…', target: pick(o) };
    case 'free_pick': return Math.random() < 0.4 ? { skip: true } : { target: pick(o) };
    default: return { target: pick(o) };
  }
}

for (const lang of ['en', 'zh']) {
  for (let seed = 1; seed <= games; seed++) {
    const game = engine.createGame({ seed, mode: 'player', players: [8, 10, 12][seed % 3], provider: 'mock', lang });
    const names = game.seats.map((s) => s.name).sort((a, b) => b.length - a.length);
    for (let guard = 0; !game.done && guard < 5000; guard++) {
      // What only the player knows (case file, My secrets), as it stands at each step
      for (const k of engine.view(game).playerKnowledge) note('knowledge', i18n.forPlayer(k), names);
      if (!game.waiting) {
        await engine.step(game);
        continue;
      }
      note(`hint:${game.waiting.kind}`, game.waiting.hint, names);
      try {
        await engine.submitPlayer(game, move(game.waiting));
      } catch (e) {
        note('error', e.message, names);
        break;
      }
    }
    for (const e of game.entries) if (!AI_TYPES.has(e.type)) note(`entry:${e.type}`, e.text, names);
  }
}

let bad = 0;
for (const { kind, text } of seen.values()) {
  const out = i18n.sys(text);
  if (!leaks(out)) continue;
  bad++;
  console.log(`${kind}\n  engine: ${text}\n  shown:  ${out}`);
}
console.log(`${seen.size} engine line templates, ${bad} not fully in ${ui === 'zh' ? 'Chinese' : 'English'}`);
process.exit(bad ? 1 : 0);
