// Plays one All-AI game from the command line, without the web page, and writes the usual logs
// (logs/<time>_<id>.md and .json).
//
// Usage: node tools/run_game.mjs [--players P] [--days N] [--seed S] [--env path/to/.env] [--mock] [--provider X]
//   --players P  8, 10 or 12 players (default 10; roles per size in src/roles.js)
//   --days N   stop once the free time of Day N is over (default: play to the end)
//   --seed S   fixed seed for roles and order (default: random)
//   --env F    read ANTHROPIC_API_KEY from another .env file (default: this lab's .env)
//   --mock     no API calls, canned lines only
//   --provider X  anthropic (default), deepseek or openai; needs ANTHROPIC_API_KEY, DEEPSEEK_API_KEY or OPENAI_API_KEY
//   --lang L   en (default) or zh: the language the characters speak
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : undefined;
};

// Load the .env first (values already set in the real environment win), then the engine
const envFile = path.resolve(opt('env') || path.join(here, '..', '.env'));
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env) || process.env[m[1]] === '') process.env[m[1]] = v;
  }
}
const { createGame, step } = await import('../src/engine.js');
const { writeLogs, LOG_DIR } = await import('../src/logs.js');
const { hasKey, keyEnvName, PROVIDERS } = await import('../src/llm.js');

const mock = args.includes('--mock');
const provider = opt('provider') || 'anthropic';
if (!PROVIDERS.includes(provider)) {
  console.error(`Unknown --provider ${provider}. Use one of: ${PROVIDERS.join(', ')}.`);
  process.exit(1);
}
if (!mock && !hasKey(provider)) {
  console.error(`No ${keyEnvName(provider)} found (looked in ${envFile}). Use --mock to run without the API.`);
  process.exit(1);
}
const days = Number(opt('days')) || Infinity;
const seed = opt('seed') !== undefined ? Number(opt('seed')) : undefined;

const g = createGame({ mode: 'auto', seed, players: opt('players'), provider: mock ? 'mock' : provider, lang: opt('lang') });
const t0 = Date.now();
let fails = 0;
let lastDay = 0;
while (!g.done) {
  try {
    await step(g);
    fails = 0;
  } catch (e) {
    // The API could not be reached: the engine kept the task, so wait and try it again
    if (++fails > 5) {
      console.error('Giving up after repeated API errors:', e.message);
      break;
    }
    console.error(`API problem (${e.message}); retrying in ${5 * fails}s`);
    await new Promise((r) => setTimeout(r, 5000 * fails));
  }
  if (g.day !== lastDay) {
    lastDay = g.day;
    console.log(`Day ${g.day}... (${g.stats.calls} calls so far, ${Math.round((Date.now() - t0) / 1000)}s)`);
    writeLogs(g);
  }
  // The day number moves on at the end of the night, before the next morning starts, so stop on
  // the evening of Day N, or once a later day has really begun
  if ((g.day === days && g.phase === 'evening') || (g.day > days && g.phase !== 'night')) break;
}
writeLogs(g);

const st = g.stats;
const input = st.input_tokens + st.cache_creation_input_tokens + st.cache_read_input_tokens;
const base = `${g.createdAt.slice(0, 19).replace(/[:T]/g, '-')}_${g.id}`;
console.log(JSON.stringify({
  id: g.id,
  seed: g.seed,
  players: g.players,
  day: g.day,
  winner: g.winner,
  calls: st.calls,
  cost: Number(st.cost.toFixed(4)),
  cacheReadShare: input ? `${((st.cache_read_input_tokens / input) * 100).toFixed(1)}%` : '-',
  privateTalks: g.chats.length,
  seconds: Math.round((Date.now() - t0) / 1000),
  log: path.join(LOG_DIR, base + '.md'),
}, null, 2));
