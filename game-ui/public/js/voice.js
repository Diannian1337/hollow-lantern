// Character voices (user, 2026-11-29). The game server speaks each AI line in its character's voice
// (server/voice: Kokoro-82M, made on this computer). English lines only: a line with Chinese in it stays silent.
// A line's text never waits for its voice. The voice starts as soon as its first clip is ready and stops when
// the player moves on. A long line is made and played in pieces of a sentence or a few, so it starts sooner.
// The director asks for the next few lines ahead of time (ahead), so most clips are ready before their line
// is shown. Options → Sound → Voices sets the volume (0 = off).
import { S } from './store.js';

const AHEAD = 4;        // lines asked for ahead of the line on screen
const FIRST_MIN = 40;   // the first piece of a line: sentences up to at least this many characters
const PIECE_MAX = 260;  // later pieces: sentences up to about this many characters
const TAIL_MIN = 25;    // a last piece shorter than this joins the one before it
const CJK = /[　-鿿가-힯＀-￯]/;

let available = false;
const clips = new Map(); // piece key -> { url: Promise<string|null>, ctrl: AbortController }
let current = null;      // the voice of the line on screen

/** From /api/status: whether the server can make voices at all */
export function setAvailable(v) {
  available = !!v;
}

const volume = () => {
  const v = Number(S.settings.voice ?? 0.8);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8;
};
export const isOn = () => available && volume() > 0;

// What is actually said: stage directions (*sighs*, [laughs]) are left out
function spoken(text) {
  return String(text || '').replace(/\*[^*]*\*/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

// The pieces a line is said in: { key, who, text }[], or [] when there is nothing to say in English
function piecesOf(who, text) {
  const said = spoken(text);
  if (!who || !/[A-Za-z]/.test(said) || CJK.test(said)) return [];
  const sentences = said.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)\s*/g)?.map((s) => s.trim()).filter(Boolean) || [said];
  const out = [];
  let cur = '';
  for (const s of sentences) {
    const limit = out.length ? PIECE_MAX : FIRST_MIN;
    if (cur && (out.length ? cur.length + s.length + 1 > limit : cur.length >= limit)) {
      out.push(cur);
      cur = s;
    } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push(cur);
  // A short last bit ("Line up.") sounds better said with the piece before it
  if (out.length > 1 && out.at(-1).length < TAIL_MIN && out.at(-2).length + out.at(-1).length < PIECE_MAX) {
    const tail = out.pop();
    out.push(`${out.pop()} ${tail}`);
  }
  return out.map((t) => ({ key: `${who}|${t}`, who, text: t }));
}

function fetchClip({ key, who, text }) {
  let c = clips.get(key);
  if (c) return c;
  const ctrl = new AbortController();
  const url = fetch('api/voice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ who, text }),
    signal: ctrl.signal,
  })
    .then((r) => (r.status === 200 ? r.blob() : null))
    .then((b) => (b ? URL.createObjectURL(b) : null))
    .catch(() => null);
  c = { url, ctrl };
  clips.set(key, c);
  return c;
}

function drop(key) {
  const c = clips.get(key);
  if (!c) return;
  clips.delete(key);
  c.ctrl.abort();
  c.url.then((u) => u && URL.revokeObjectURL(u));
}

/**
 * The lines coming up next, in order ({ who, text }); the first few are made now. Clips asked for earlier
 * that are no longer coming up (the player skipped past them) are dropped, so the server does not make them.
 */
export function ahead(lines) {
  if (!isOn()) return;
  const want = [];
  let n = 0;
  for (const l of lines) {
    if (n >= AHEAD) break;
    const pieces = l ? piecesOf(l.who, l.text) : [];
    if (!pieces.length) continue;
    n += 1;
    for (const p of pieces) if (!want.some((w) => w.key === p.key)) want.push(p);
  }
  const keep = new Set([...want.map((w) => w.key), ...(current?.keys || [])]);
  for (const key of [...clips.keys()]) if (!keep.has(key)) drop(key);
  for (const w of want) fetchClip(w);
}

/** Loads the server's model now (a game is starting), so the first line is not late */
export function warm() {
  if (isOn()) fetch('api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"warm":true}' }).catch(() => {});
}

/**
 * Speaks one line, for the line now on screen. Returns null (nothing to say) or a handle:
 *   started   true once the first piece plays;  playing  resolves then
 *   finished  true once it has ended, failed or been stopped;  done  resolves then
 *   stop()
 */
export function speak(who, text) {
  stop();
  const pieces = isOn() ? piecesOf(who, text) : [];
  if (!pieces.length) return null;
  const parts = pieces.map((p) => fetchClip(p));
  let audio = null;
  let finish;
  let onPlay;
  const h = {
    keys: pieces.map((p) => p.key),
    started: false,
    finished: false,
    stopped: false,
    done: new Promise((r) => (finish = r)),
    playing: new Promise((r) => (onPlay = r)),
    stop() {
      if (h.stopped) return;
      h.stopped = true;
      audio?.pause();
      end();
    },
    setVolume(v) {
      if (audio) audio.volume = v;
    },
  };
  function end() {
    if (h.finished) return;
    h.finished = true;
    for (const k of h.keys) drop(k);
    finish();
  }
  (async () => {
    for (const c of parts) {
      const url = await c.url;
      if (h.stopped) return;
      if (!url) break; // this piece failed: the rest of the line stays silent
      audio = new Audio(url);
      audio.volume = volume();
      const ended = new Promise((r) => {
        audio.onended = r;
        audio.onerror = r;
      });
      try {
        await audio.play();
      } catch {
        break; // the browser refused to play (no user gesture yet, or a bad clip)
      }
      if (!h.started) {
        h.started = true;
        onPlay();
      }
      await ended;
      if (h.stopped) return;
    }
    end();
  })();
  current = h;
  return h;
}

/** Stops the voice of the line on screen */
export function stop() {
  current?.stop();
  current = null;
}

/** The volume was changed in Options: the voice playing now follows it */
export function refreshVolume() {
  if (!isOn()) return stop();
  current?.setVolume(volume());
}
