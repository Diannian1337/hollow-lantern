// Hollow Lantern · AI Lab: local server (Node built-ins + the Anthropic SDK only)
import './src/env.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame, step, submitPlayer, view } from './src/engine.js';
import { hasAnthropicKey, getModel, ServiceError, providerStatus } from './src/llm.js';
import { listPromptFiles, savePromptFile } from './src/prompts.js';
import { writeLogs, LOG_DIR } from './src/logs.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, 'public');
const PORT = Number(process.env.PORT) || 5173;
const games = new Map();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

function send(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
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
  if (!g) throw Object.assign(new Error('Game not found (start a new game after a server restart)'), { status: 404 });
  return g;
}

// Runs one advancing action. If the API could not be reached, the game has stopped at that task
// (engine sets game.halt); answer 503 with the game so the page can show it and offer Retry.
async function advance(res, game, fn) {
  let newEntries;
  try {
    newEntries = await withLock(game, fn);
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    writeLogs(game);
    console.error(`[halt] ${e.kind}: ${e.message}`);
    return send(res, 503, { error: `${game.halt?.hint || 'The Anthropic API could not be reached.'} (${e.message})`, halt: game.halt, game: view(game) });
  }
  writeLogs(game);
  return send(res, 200, { game: view(game), newEntries });
}

// Only one request per game may run at a time
async function withLock(game, fn) {
  if (game.busy) throw Object.assign(new Error('The previous step is still running'), { status: 409 });
  game.busy = true;
  try {
    return await fn();
  } finally {
    game.busy = false;
  }
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;

  if (method === 'GET' && parts[1] === 'status') {
    return send(res, 200, { model: getModel(), hasKey: hasAnthropicKey(), defaultProvider: hasAnthropicKey() ? 'anthropic' : 'mock', providers: providerStatus() });
  }

  if (parts[1] === 'prompts') {
    if (method === 'GET' && parts.length === 2) return send(res, 200, { files: listPromptFiles() });
    if (method === 'PUT' && parts.length === 3) {
      const body = await readBody(req);
      savePromptFile(decodeURIComponent(parts[2]), String(body.content ?? ''));
      return send(res, 200, { ok: true });
    }
  }

  if (parts[1] === 'games') {
    if (method === 'POST' && parts.length === 2) {
      const body = await readBody(req);
      const seed = body.seed === '' || body.seed == null ? undefined : Number(body.seed);
      const game = createGame({ ...body, seed });
      games.set(game.id, game);
      writeLogs(game);
      return send(res, 200, view(game));
    }
    const game = getGame(parts[2]);
    if (method === 'GET' && parts.length === 3) return send(res, 200, view(game));
    if (method === 'POST' && parts[3] === 'step') {
      return advance(res, game, () => step(game));
    }
    if (method === 'POST' && parts[3] === 'player') {
      const body = await readBody(req);
      return advance(res, game, () => submitPlayer(game, body));
    }
    if (method === 'GET' && parts[3] === 'calls' && parts[4]) {
      const rec = game.calls[parts[4]];
      if (!rec) return send(res, 404, { error: 'Call not found' });
      return send(res, 200, rec);
    }
  }
  send(res, 404, { error: 'Unknown endpoint' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    // Static files
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    send(res, e.status || 500, { error: e.message || String(e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Hollow Lantern · AI Lab is running: http://localhost:${PORT}`);
  console.log(`  Model: ${getModel()} | API key: ${hasAnthropicKey() ? 'loaded' : 'not set (using Mock)'}`);
  for (const [id, p] of Object.entries(providerStatus())) if (id !== 'anthropic') console.log(`  ${p.name}: ${p.model} | ${p.keyEnv}: ${p.hasKey ? 'loaded' : 'not set'}`);
  console.log(`  Log folder: ${LOG_DIR}\n`);
});
