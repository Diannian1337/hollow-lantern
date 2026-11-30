// Speaks every character's opening line with the real voice code (server/voice), no server needed.
// Prints how long each line took to make; with a folder, also writes the WAV files there.
//   node tools/voice-check.mjs [threads] [wav-folder]
import fs from 'node:fs';
import path from 'node:path';
import { createKokoro, SAMPLE_RATE } from '../server/voice/kokoro.js';
import { CAST } from '../server/voice/cast.js';
import en from '../public/js/lang/en.js';

const threads = Number(process.argv[2]) || 6;
const out = process.argv[3];
if (out) fs.mkdirSync(out, { recursive: true });

const t0 = performance.now();
const tts = await createKokoro({ threads });
console.log(`model loaded in ${Math.round(performance.now() - t0)} ms, ${threads} threads`);

let made = 0;
let spoken = 0;
for (const [who, cast] of Object.entries(CAST)) {
  const text = who === 'ship' ? en['op.b1'] : en[`intro.${who}`];
  const t = performance.now();
  const audio = await tts.synth(text, cast);
  const ms = performance.now() - t;
  const secs = audio.length / SAMPLE_RATE / cast.pitch;
  made += ms / 1000;
  spoken += secs;
  console.log(`${who.padEnd(7)} ${cast.voice.padEnd(12)} ${secs.toFixed(1).padStart(5)} s of speech in ${String(Math.round(ms)).padStart(5)} ms  ${text}`);
  if (out) {
    const rate = Math.round(SAMPLE_RATE * cast.pitch);
    const buf = Buffer.alloc(44 + audio.length * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + audio.length * 2, 4); buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
    buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36);
    buf.writeUInt32LE(audio.length * 2, 40);
    for (let i = 0; i < audio.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32767))), 44 + i * 2);
    fs.writeFileSync(path.join(out, `${who}.wav`), buf);
  }
}
console.log(`total: ${spoken.toFixed(1)} s of speech made in ${made.toFixed(1)} s (${(made / spoken).toFixed(2)}x real time), memory ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
