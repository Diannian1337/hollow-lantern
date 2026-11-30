// Kokoro-82M text-to-speech on this computer's CPU (onnxruntime-node). English only.
//   text -> phonemes (espeak-ng, through the `phonemizer` package) -> token ids -> ONNX model -> 24 kHz audio
// The text normalization and the phoneme fixes follow kokoro-js 1.2.1 (Apache-2.0, hexgrad and Xenova); see NOTICE.md.
//
// Model: model/kokoro-82m-v1.0-q8w.onnx is Kokoro v1.0 (the kokoro-onnx export, inputs tokens/style/speed, output
// audio) with its big weights stored as int8 or fp16 and turned back into fp32 when the model loads (Cast and Mul
// on constants, which ONNX Runtime folds away). It is 100 MB instead of 325 MB and runs at fp32 speed.
// tools/shrink-kokoro.py makes it. Voices: voices/<id>.bin, 510 x 256 float32 style vectors, one row per input length.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MODEL_FILE = path.join(here, 'model', 'kokoro-82m-v1.0-q8w.onnx');
export const VOCAB_FILE = path.join(here, 'model', 'vocab.json');
export const VOICES_DIR = path.join(here, 'voices');
export const SAMPLE_RATE = 24000;

const MAX_TOKENS = 510; // the model's limit, without the two pad tokens
const CHUNK_TOKENS = 300; // longer lines are spoken in pieces of about this many tokens (voices are best at 100-200)

// ───────────── text ─────────────

// Stutters ("Th-the", "I-I", "p-people") would be spelled out as letters: say the word twice instead
function unstutter(text) {
  return text.replace(/\b([A-Za-z]{1,3})-(?=([A-Za-z]+))/g, (m, a, w) => (w.toLowerCase().startsWith(a.toLowerCase()) ? `${w}, ` : m));
}

function splitNum(s) {
  if (s.includes('.')) return s;
  if (s.includes(':')) {
    const [h, m] = s.split(':').map(Number);
    return m === 0 ? `${h} o'clock` : m < 10 ? `${h} oh ${m}` : `${h} ${m}`;
  }
  const year = parseInt(s.slice(0, 4), 10);
  if (year < 1100 || year % 1000 < 10) return s;
  const left = s.slice(0, 2);
  const right = parseInt(s.slice(2, 4), 10);
  const suffix = s.endsWith('s') ? 's' : '';
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (right === 0) return `${left} hundred${suffix}`;
    if (right < 10) return `${left} oh ${right}${suffix}`;
  }
  return `${left} ${right}${suffix}`;
}

function money(s) {
  const unit = s[0] === '$' ? 'dollar' : 'pound';
  if (isNaN(Number(s.slice(1)))) return `${s.slice(1)} ${unit}s`;
  if (!s.includes('.')) return `${s.slice(1)} ${unit}${s.slice(1) === '1' ? '' : 's'}`;
  const [whole, frac] = s.slice(1).split('.');
  const cents = parseInt(frac.padEnd(2, '0'), 10);
  const small = s[0] === '$' ? (cents === 1 ? 'cent' : 'cents') : cents === 1 ? 'penny' : 'pence';
  return `${whole} ${unit}${whole === '1' ? '' : 's'} and ${cents} ${small}`;
}

function decimal(s) {
  const [a, b] = s.split('.');
  return `${a} point ${b.split('').join(' ')}`;
}

export function normalize(text) {
  return unstutter(String(text))
    .replace(/[‘’]/g, "'")
    .replace(/[«»“”]/g, '"')
    .replace(/[^\S \n]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/\bD[Rr]\.(?= [A-Z])/g, 'Doctor')
    .replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, 'Mister')
    .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, 'Miss')
    .replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, 'Mrs')
    .replace(/\betc\.(?! [A-Z])/gi, 'etc')
    .replace(/\b(y)eah?\b/gi, "$1e'a")
    .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, splitNum)
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, money)
    .replace(/\d*\.\d+/g, decimal)
    .replace(/(?<=\d)-(?=\d)/g, ' to ')
    .replace(/(?<=\d)S/g, ' S')
    .replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
    .replace(/(?<=X')S\b/g, 's')
    .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (m) => m.replace(/\./g, '-'))
    .replace(/(?<=[A-Z])\.(?=[A-Z])/g, '-')
    .trim();
}

const PUNCT = ';:,.!?¡¿—…"«»“”(){}[]';
const PUNCT_RUN = new RegExp(`(\\s*[${PUNCT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]+\\s*)+`, 'g');

// Sentences, for lines too long for one pass
function sentences(text) {
  return text.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)\s*/g)?.map((s) => s.trim()).filter(Boolean) || [text];
}

// ───────────── the engine ─────────────

/**
 * Loads the model (about 1 s) and returns { synth(text, { voice, speed }) -> Float32Array at SAMPLE_RATE }.
 * One synth runs at a time per engine; the caller queues (index.js).
 * @param {{ threads?: number }} [o]
 */
export async function createKokoro({ threads = 4 } = {}) {
  const [ortModule, { phonemize }] = await Promise.all([import('onnxruntime-node'), import('phonemizer')]);
  const ort = ortModule.default || ortModule;
  const session = await ort.InferenceSession.create(MODEL_FILE, {
    executionProviders: ['cpu'],
    intraOpNumThreads: threads,
    interOpNumThreads: 1,
    graphOptimizationLevel: 'all',
  });
  const vocab = JSON.parse(fs.readFileSync(VOCAB_FILE, 'utf8'));
  const packs = new Map();

  function pack(voice) {
    if (!/^[a-z]{2}_[a-z]+$/.test(voice)) throw new Error(`Bad voice id: ${voice}`);
    if (!packs.has(voice)) {
      const buf = fs.readFileSync(path.join(VOICES_DIR, `${voice}.bin`));
      packs.set(voice, new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    }
    return packs.get(voice);
  }

  // American voices (a*) use en-us, British (b*) en (en-gb)
  async function toPhonemes(text, british) {
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(PUNCT_RUN)) {
      if (last < m.index) parts.push({ punct: false, t: text.slice(last, m.index) });
      if (m[0].length) parts.push({ punct: true, t: m[0] });
      last = m.index + m[0].length;
    }
    if (last < text.length) parts.push({ punct: false, t: text.slice(last) });
    const said = await Promise.all(parts.map(async ({ punct, t }) => (punct ? t : (await phonemize(t, british ? 'en' : 'en-us')).join(' '))));
    let p = said.join('')
      .replace(/ʲ/g, 'j')
      .replace(/r/g, 'ɹ')
      .replace(/x/g, 'k')
      .replace(/ɬ/g, 'l')
      .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
      .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z');
    if (!british) p = p.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
    return p.trim();
  }

  const tokens = (p) => [...p].map((c) => vocab[c]).filter((id) => id !== undefined);

  async function run(ids, voice, speed) {
    const n = Math.min(ids.length, MAX_TOKENS);
    const styles = pack(voice);
    const style = styles.slice(n * 256, n * 256 + 256);
    const input = BigInt64Array.from([0, ...ids.slice(0, n), 0].map(BigInt));
    const out = await session.run({
      tokens: new ort.Tensor('int64', input, [1, input.length]),
      style: new ort.Tensor('float32', style, [1, 256]),
      speed: new ort.Tensor('float32', [speed], [1]),
    });
    return out.audio.data;
  }

  async function synth(text, { voice, speed = 1 } = {}) {
    const british = voice.startsWith('b');
    const clean = normalize(text);
    if (!/[A-Za-z]/.test(clean)) return new Float32Array(0);
    let ids = tokens(await toPhonemes(clean, british));
    if (ids.length <= CHUNK_TOKENS) return run(ids, voice, speed);
    // Too long for one pass: whole sentences, grouped up to CHUNK_TOKENS each
    const pieces = [];
    let group = [];
    for (const s of sentences(clean)) {
      ids = tokens(await toPhonemes(s, british));
      if (group.length && group.length + ids.length + 1 > CHUNK_TOKENS) {
        pieces.push(group);
        group = [];
      }
      group = group.length ? [...group, vocab[' '], ...ids] : ids;
    }
    if (group.length) pieces.push(group);
    const audio = [];
    for (const ids2 of pieces) audio.push(await run(ids2, voice, speed));
    const out = new Float32Array(audio.reduce((a, b) => a + b.length, 0));
    let at = 0;
    for (const a of audio) {
      out.set(a, at);
      at += a.length;
    }
    return out;
  }

  return { synth };
}
