// Language. Every piece of UI text goes through t(key, vars); the tables are lang/en.js and
// lang/zh.js (same keys; a key missing from zh falls back to English).
//
// Each language is shown whole: no Chinese in an English game, no English in a Chinese one.
//   - Characters' names and titles come from the tables by seat id (name.<id>, title.<id>); the
//     engine's own name is only a fallback.
//   - The engine still writes its own narration (system lines, turn hints, errors) in English. sys()
//     shows those lines in the chosen language using the patterns in lang/zh-engine.js, and swaps every
//     character name in them (in whichever language the engine wrote it) for the chosen language's name.
//   - AI dialogue is not translated here: the rule for the engine is "reply in the language the game
//     is set to", and the chosen language is sent with every new game (api newGame: lang).
import EN from './lang/en.js';
import ZH from './lang/zh.js';
import { ZH_ENGINE } from './lang/zh-engine.js';

export const LANGS = [['en', 'English'], ['zh', '简体中文']];
const TABLES = { en: EN, zh: ZH };
const ENGINE = { zh: ZH_ENGINE };
let cur = 'en';

export const lang = () => cur;

// First run: follow the browser (Chinese browsers start in Chinese)
export const defaultLang = () => (/^zh/i.test(navigator.language || '') ? 'zh' : 'en');

export function setLang(l) {
  cur = TABLES[l] ? l : 'en';
  document.documentElement.lang = cur === 'zh' ? 'zh-CN' : 'en';
  document.documentElement.dataset.lang = cur;
  // Text that CSS draws itself (::after labels) comes from the tables too
  const css = { '--t-in-private': 'dlg.inPrivate', '--t-to-pack': 'dlg.toPack', '--t-vote-out': 'vote.out' };
  for (const [prop, key] of Object.entries(css)) document.documentElement.style.setProperty(prop, JSON.stringify(t(key)));
}

// Chinese text has no space between two Chinese characters. The zh tables put spaces around names
// and numbers ("{name} 的舱房"), which stay when the neighbour is a digit or a Latin letter.
const CJK = '\\u3000-\\u303f\\u4e00-\\u9fff\\uff00-\\uffef';
const CJK_GAP = new RegExp(`([${CJK}]) +(?=[${CJK}])`, 'g');
const tidy = (s) => (cur === 'zh' && typeof s === 'string' ? s.replace(CJK_GAP, '$1') : s);

export function t(key, vars = {}) {
  const v = TABLES[cur][key] ?? EN[key];
  if (v === undefined) return key;
  if (typeof v === 'function') return tidy(v(vars));
  return tidy(v.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '')));
}

// Role id → display name ('wolf' → 'Wolf' / '狼人'); unknown ids fall back to `fallback`
export const roleName = (r, fallback = '') => (EN[`role.${r}`] ? t(`role.${r}`) : fallback || r || '');

// A character's name, title and costume in the chosen language (the engine's own are the fallback)
export const charName = (id, fallback = '') => TABLES[cur][`name.${id}`] ?? EN[`name.${id}`] ?? fallback;
export const titleOf = (id, fallback = '') => TABLES[cur][`title.${id}`] ?? EN[`title.${id}`] ?? fallback;
export const costumeOf = (id, fallback = '') => TABLES[cur][`costume.${id}`] ?? EN[`costume.${id}`] ?? fallback;

// Every way a character's name can appear in engine text: each language's name, plus the engine's own
const NAME_IDS = Object.keys(EN).filter((k) => k.startsWith('name.')).map((k) => k.slice(5));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Latin names only match as whole words ("Kit" but not "Kitchen"); Chinese names match anywhere
const nameRe = (form) => (/^[\x00-\x7f]+$/.test(form) ? new RegExp(`(?<![A-Za-z])${esc(form)}(?![A-Za-z])`, 'g') : new RegExp(esc(form), 'g'));
export function nameForms(id, engineName = '') {
  return [...new Set([...Object.values(TABLES).map((tb) => tb[`name.${id}`]), engineName].filter(Boolean))];
}
// Where any form of the name first appears in `text` (-1 if nowhere)
export function nameAt(text, id, engineName = '') {
  let at = -1;
  for (const f of nameForms(id, engineName)) {
    const m = nameRe(f).exec(text);
    if (m && (at < 0 || m.index < at)) at = m.index;
  }
  return at;
}
// [regex, name] for every name form that is not already the chosen language's, longest first
let swaps = null;
function nameSwaps() {
  if (swaps?.lang === cur) return swaps.list;
  const list = [];
  for (const id of NAME_IDS) {
    const to = charName(id);
    for (const f of nameForms(id)) if (f !== to) list.push([f, to]);
  }
  list.sort((a, b) => b[0].length - a[0].length);
  swaps = { lang: cur, list: list.map(([f, to]) => [nameRe(f), to]) };
  return swaps.list;
}

// What only the player knows (the case file's My secrets) comes from lines the engine writes for the
// model: characters are "Name(id)" and a claim to make carries its fields (claim_role "...", ...).
// For the player: the name alone, and no fields. sys() then shows the line in the chosen language.
export const forPlayer = (text) => String(text)
  .replace(/\(([a-z][\w-]*)\)/g, (m, id) => (NAME_IDS.includes(id) ? '' : m))
  .replace(/ \(claim_role [^)]*\)/g, '');

// Joins names: "A, B, C" / "A、B、C"
export const list = (items) => items.join(t('listSep'));

// Engine narration in the chosen language (lines no pattern matches keep their wording). Several
// lines joined by newlines are translated one by one.
export function sys(text) {
  if (!text) return text;
  const lines = ENGINE[cur];
  return String(text).split('\n').map((line) => {
    let out = line;
    if (lines) {
      for (const [re, fn] of lines) {
        const m = re.exec(line);
        if (m) {
          out = fn(...m.slice(1));
          break;
        }
      }
    }
    for (const [re, to] of nameSwaps()) out = out.replace(re, to);
    return tidy(out);
  }).join('\n');
}
