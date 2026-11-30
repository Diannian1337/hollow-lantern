// Character voices for the game page (user, 2026-11-29: real-time AI voices, English only).
//   POST /api/voice { who, text }  ->  200 audio/wav, the line in that character's voice
//                    { warm: true } ->  204, loads the model now so the first line is not late
// The page asks for the next few lines ahead of time (public/js/voice.js), so most are ready before they are shown.
// One line is made at a time, in the order asked; a request the page has dropped meanwhile is skipped.
// The model runs in a worker thread (worker.js), so the server keeps answering every other request while a line is made.
// Off when GAME_UI_VOICE=0, or when the model or its packages (onnxruntime-node, phonemizer) are missing.
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { MODEL_FILE, VOCAB_FILE, VOICES_DIR, SAMPLE_RATE } from './kokoro.js';
import { voiceOf } from './cast.js';

const require = createRequire(import.meta.url);
const MAX_TEXT = 1200;
const CACHE_SIZE = 48;

let available = null;
let engine = null; // Promise<{ synth }>
let failed = null;
const queue = [];
let busy = false;
const cache = new Map(); // `${who}|${text}` -> wav Buffer (oldest first)

/** Whether voices can be made here at all (cheap; no model load). */
export function voiceAvailable() {
  if (available !== null) return available && !failed;
  available = false;
  if (process.env.GAME_UI_VOICE === '0') return false;
  try {
    if (!fs.existsSync(MODEL_FILE) || !fs.existsSync(VOCAB_FILE) || !fs.existsSync(VOICES_DIR)) return false;
    require.resolve('onnxruntime-node');
    require.resolve('phonemizer');
    available = true;
  } catch {
    available = false;
  }
  return available;
}

function threads() {
  const asked = Number(process.env.GAME_UI_VOICE_THREADS);
  if (asked > 0) return Math.floor(asked);
  const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  // Half the logical cores, at most 6: more barely helps (i5-12400F: 4 threads 0.31x real time, 6 0.25x, 8 0.24x)
  return Math.max(1, Math.min(6, Math.floor(cores / 2)));
}

// Starts the worker and loads the model in it. Resolves to { synth(text, cast) -> Promise<Float32Array> }.
function startWorker(n) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.js', import.meta.url));
    worker.unref(); // the HTTP server keeps the process alive; the worker must not keep it from exiting
    const pending = new Map(); // id -> { ok, no }
    let seq = 0;
    let dead = false;
    const synth = (text, cast) =>
      new Promise((ok, no) => {
        if (dead) return no(failed || new Error('the voice worker has stopped'));
        const id = ++seq;
        pending.set(id, { ok, no });
        worker.postMessage({ type: 'synth', id, text, cast });
      });
    const die = (err) => {
      if (dead) return;
      dead = true;
      failed = err;
      console.error(`  Voices: ${err.message}`);
      for (const p of pending.values()) p.no(err);
      pending.clear();
      reject(err); // no effect once loaded
    };
    worker.on('message', (m) => {
      if (m?.type === 'ready') return resolve({ synth });
      if (m?.type === 'failed') {
        die(new Error(`could not load the model: ${m.message}`));
        worker.terminate();
        return;
      }
      const p = pending.get(m?.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.type === 'done') p.ok(m.audio);
      else p.no(new Error(m.message));
    });
    worker.on('error', (err) => die(new Error(`the voice worker failed: ${err.message}`)));
    worker.on('exit', (code) => die(new Error(`the voice worker stopped (exit code ${code})`)));
    worker.postMessage({ type: 'load', threads: n });
  });
}

function getEngine() {
  if (!engine) {
    const t0 = Date.now();
    const n = threads();
    engine = startWorker(n);
    engine.then(
      () => console.log(`  Voices: Kokoro-82M ready in ${Date.now() - t0} ms (${n} threads)`),
      () => {}, // logged by startWorker
    );
  }
  return engine;
}

// 16-bit mono WAV. The sample rate in the header is SAMPLE_RATE x pitch, so the clip plays faster and higher
// (pitch > 1) or slower and lower (pitch < 1).
function wav(samples, pitch = 1) {
  const rate = Math.round(SAMPLE_RATE * pitch);
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return buf;
}

function remember(key, data) {
  cache.delete(key);
  cache.set(key, data);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      if (job.dropped()) {
        job.done(null);
        continue;
      }
      const hit = cache.get(job.key);
      if (hit) {
        job.done(hit);
        continue;
      }
      try {
        const e = await getEngine();
        const t0 = Date.now();
        const audio = await e.synth(job.text, job.cast);
        const data = wav(audio, job.cast.pitch);
        remember(job.key, data);
        job.done(data, Date.now() - t0);
      } catch (err) {
        job.fail(err);
      }
    }
  } finally {
    busy = false;
  }
}

function sendJson(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

/** POST /api/voice */
export async function handleVoice(req, res, body) {
  if (!voiceAvailable()) return sendJson(res, 503, { error: 'Voices are not available on this computer.' });
  if (body?.warm) {
    getEngine().catch(() => {});
    res.writeHead(204);
    return res.end();
  }
  const who = String(body?.who || '');
  const text = String(body?.text || '').trim().slice(0, MAX_TEXT);
  const cast = voiceOf(who);
  if (!cast || !/[A-Za-z]/.test(text)) {
    res.writeHead(204); // nothing to say (a seat without a voice, or no English words)
    return res.end();
  }
  const key = `${who}|${text}`;
  let gone = false;
  res.on('close', () => {
    gone = true;
  });
  const hit = cache.get(key);
  const made = hit ? { data: hit, ms: 0 } : await new Promise((resolve, reject) => {
    queue.push({ key, text, cast, dropped: () => gone, done: (data, ms = 0) => resolve(data && { data, ms }), fail: reject });
    pump();
  }).catch((err) => {
    if (!gone) sendJson(res, 500, { error: `Voice failed: ${err.message}` });
    return null;
  });
  if (!made || gone || res.headersSent) return;
  res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': made.data.length, 'Cache-Control': 'no-store', 'X-Voice-Ms': String(made.ms) });
  res.end(made.data);
}
