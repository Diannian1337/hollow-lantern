// Hollow Lantern · Game UI server
// Serves the player-facing game window (public/) and a small JSON API on top of the lab engine.
// The engine is NOT copied: it is imported from ENGINE_DIR (default ../lab), so every fix made in the
// lab applies here after a restart. See README.md for the API contract.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.resolve(here, process.env.ENGINE_DIR || '../lab');
const PUBLIC = path.join(here, 'public');
const ASSETS = path.join(PUBLIC, 'assets');
const LOG_DIR = path.join(here, 'logs');
// Not PORT: the lab's .env (loaded below) may set PORT for the lab itself.
const PORT = Number(process.env.GAME_UI_PORT) || 5180;

const load = (rel) => import(pathToFileURL(path.join(ENGINE_DIR, rel)).href);
await load('src/env.js'); // reads ENGINE_DIR/.env (the API key lives there)
const engine = await load('src/engine.js');
const { ROLES } = await load('src/roles.js');
const llm = await load('src/llm.js');
const { hasAnthropicKey, getModel, ServiceError, callModel } = llm;
// DeepSeek and OpenAI (user, 2026-11-27). An older lab/src/llm.js has Anthropic only.
const PROVIDERS = llm.PROVIDERS || ['anthropic'];
const hasKey = llm.hasKey || ((p) => p === 'anthropic' && hasAnthropicKey());
const providerStatus = llm.providerStatus || (() => ({ anthropic: { name: 'Anthropic', model: getModel(), hasKey: hasAnthropicKey(), keyEnv: 'ANTHROPIC_API_KEY' } }));
// The provider a new game asks for ('anthropic' when none or an unknown one is given), or Mock when
// its key is not set, as before for Anthropic
function pickProvider(asked) {
  if (asked === 'mock') return 'mock';
  const p = PROVIDERS.includes(asked) ? asked : 'anthropic';
  return hasKey(p) ? p : 'mock';
}
const { createPlayerActions } = await import('./server/player-actions.js');
const { clientView } = await import('./server/view.js');
const { createLookahead } = await import('./server/lookahead.js');
const { createClaimReader } = await import('./server/claim-reader.js');
const { createTimeline } = await import('./server/timeline.js');
const { voiceAvailable, handleVoice } = await import('./server/voice/index.js');

const actions = createPlayerActions(engine, ROLES, { claimReader: createClaimReader({ callModel }) });
const timeline = createTimeline({ callModel });
const games = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function send(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Request body is not valid JSON'), { status: 400 });
  }
}

function getGame(id) {
  const g = games.get(id);
  if (!g) throw Object.assign(new Error('Game not found. The server was probably restarted; start a new game.'), { status: 404 });
  return g;
}

async function withLock(game, fn) {
  if (game.busy) throw Object.assign(new Error('The previous step is still running'), { status: 409 });
  game.busy = true;
  try {
    return await fn();
  } finally {
    game.busy = false;
  }
}

// Every game is saved as one JSON file (full truth, every prompt) for debugging.
function writeLog(game) {
  if (process.env.GAME_UI_LOGS === '0') return;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const base = `${game.createdAt.slice(0, 19).replace(/[:T]/g, '-')}_${game.id}`;
    fs.writeFileSync(path.join(LOG_DIR, base + '.json'), JSON.stringify(engine.snapshot(game), null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to write log:', e.message);
  }
}

// While the AI side runs ahead, the log is rewritten at most every LOG_EVERY_MS, and whenever it pauses
const LOG_EVERY_MS = 10_000;
const lastLog = new WeakMap();
function writeLogSoon(game) {
  if (Date.now() - (lastLog.get(game) || 0) < LOG_EVERY_MS) return;
  lastLog.set(game, Date.now());
  writeLog(game);
}
const ahead = createLookahead({ engine, actions, timeline, ServiceError, onStep: writeLogSoon, onPause: writeLog });

// If the API could not be reached the engine has stopped at that task (game.halt); answer 503 with
// the game so the page can show it and offer Retry.
function sendHalt(res, game, opts, e) {
  writeLog(game);
  console.error(`[halt] ${e.kind}: ${e.message}`);
  return send(res, 503, { error: game.halt?.hint || 'The Anthropic API could not be reached.', detail: e.message, game: clientView(engine, ROLES, actions, game, opts) });
}

// The player's move. Once it is in, the AI side carries on in the background.
async function playerMove(res, game, opts, body) {
  await ahead.settle(game);
  // The player has died and chooses: go back in time (server/timeline.js) or let it end
  if (game.waiting?.kind === 'rewind') {
    await withLock(game, async () => timeline.choose(game, body));
    ahead.reset(game);
    writeLog(game);
    ahead.run(game);
    return send(res, 200, { game: clientView(engine, ROLES, actions, game, opts) });
  }
  let newEntries;
  try {
    newEntries = await withLock(game, () => actions.submit(game, body));
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    return sendHalt(res, game, opts, e);
  }
  timeline.afterStep(game);
  writeLog(game);
  ahead.run(game);
  return send(res, 200, { game: clientView(engine, ROLES, actions, game, opts), stepped: newEntries.length });
}

// Answers with the game as soon as it holds something new for the page (see lookahead.js)
async function advance(res, game, opts) {
  const { fault } = await ahead.advance(game, opts);
  if (fault instanceof ServiceError) return sendHalt(res, game, opts, fault);
  if (fault) throw fault;
  return send(res, 200, { game: clientView(engine, ROLES, actions, game, opts) });
}

function assetManifest() {
  const pick = (dir, exts) => {
    const full = path.join(ASSETS, dir);
    if (!fs.existsSync(full)) return {};
    // When one name exists in several formats, the first in `exts` wins (webp before the png source)
    const map = {};
    const rank = {};
    for (const f of fs.readdirSync(full)) {
      const ext = path.extname(f).toLowerCase();
      const r = exts.indexOf(ext);
      const name = path.basename(f, path.extname(f));
      if (r < 0 || (name in rank && rank[name] <= r)) continue;
      rank[name] = r;
      map[name] = `assets/${dir}/${f}`;
    }
    return map;
  };
  const img = ['.webp', '.png', '.jpg', '.jpeg', '.svg'];
  return {
    portraits: pick('portraits', img),
    avatars: pick('avatars', img),
    bg: pick('bg', img),
    sfx: pick('sfx', ['.mp3', '.ogg', '.wav']),
  };
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;
  const num = (k) => (url.searchParams.has(k) && Number.isFinite(Number(url.searchParams.get(k))) ? Number(url.searchParams.get(k)) : undefined);
  const opts = {
    reveal: url.searchParams.get('reveal') === '1',
    final: url.searchParams.get('final') === '1', // the ending: every role and secret, once the game is over
    have: num('have'),   // advance: the last entry idx the page holds
    shown: num('shown'), // advance: the last entry idx the page has shown
  };

  if (method === 'GET' && parts[1] === 'status') {
    // model and hasKey stay Anthropic's (the desktop shell relies on them); providers adds every provider
    // voice: character voices can be made on this computer (server/voice)
    return send(res, 200, { model: getModel(), hasKey: hasAnthropicKey(), engineDir: ENGINE_DIR, providers: providerStatus(), voice: voiceAvailable() });
  }
  if (method === 'POST' && parts[1] === 'voice' && parts.length === 2) return handleVoice(req, res, await readBody(req));
  if (method === 'GET' && parts[1] === 'assets') return send(res, 200, assetManifest());

  if (parts[1] === 'games') {
    if (method === 'POST' && parts.length === 2) {
      const body = await readBody(req);
      const seed = body.seed === '' || body.seed == null ? undefined : Number(body.seed);
      const game = engine.createGame({
        mode: body.mode === 'auto' ? 'auto' : 'player',
        provider: pickProvider(body.provider),
        challenges: body.challenges,
        players: body.players, // 8, 10 or 12 (anything else becomes 10); the engine draws the cast at random
        effort: body.effort,
        seed,
        // The language the player chose (en | zh). The engine has every character speak and think in it
        // (in zh games seat names are Chinese too); its system lines stay English templates, which the UI translates.
        lang: body.lang === 'zh' ? 'zh' : 'en',
      });
      timeline.attach(game); // player mode: time shards and checkpoints
      games.set(game.id, game);
      writeLog(game);
      ahead.run(game); // Day 1 starts being written while the opening plays
      return send(res, 200, { game: clientView(engine, ROLES, actions, game, opts) });
    }
    const game = getGame(parts[2]);
    if (method === 'GET' && parts.length === 3) return send(res, 200, { game: clientView(engine, ROLES, actions, game, opts) });
    if (method === 'POST' && parts[3] === 'advance') return advance(res, game, opts);
    if (method === 'POST' && parts[3] === 'player') return playerMove(res, game, opts, await readBody(req));
  }
  send(res, 404, { error: 'Unknown endpoint' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const p = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.message || String(e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Hollow Lantern · Game UI: http://localhost:${PORT}`);
  console.log(`  Engine: ${ENGINE_DIR}`);
  console.log(`  Model: ${getModel()} | API key: ${hasAnthropicKey() ? 'loaded' : 'not set (Mock only)'}`);
  for (const [id, p] of Object.entries(providerStatus())) if (id !== 'anthropic') console.log(`  ${p.name}: ${p.model} | ${p.keyEnv}: ${p.hasKey ? 'loaded' : 'not set'}`);
  console.log(`  Voices: ${voiceAvailable() ? 'on (Kokoro-82M, loads with the first line)' : 'off (model or packages missing, or GAME_UI_VOICE=0)'}`);
  console.log('');
});
