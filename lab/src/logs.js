// After every step the whole game is written to logs/: a full JSON (with every call's full prompt and response) and a readable Markdown file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot, planDesc } from './engine.js';
import { ROLES } from './roles.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const LOG_DIR = path.join(here, '..', 'logs');

export function writeLogs(game) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const base = `${game.createdAt.slice(0, 19).replace(/[:T]/g, '-')}_${game.id}`;
    fs.writeFileSync(path.join(LOG_DIR, base + '.json'), JSON.stringify(snapshot(game), null, 2), 'utf8');
    fs.writeFileSync(path.join(LOG_DIR, base + '.md'), toMarkdown(game), 'utf8');
  } catch (e) {
    console.error('Failed to write logs:', e.message);
  }
}

function toMarkdown(game) {
  const name = (id) => game.seats.find((s) => s.id === id)?.name ?? id;
  const lines = [];
  lines.push(`# Game ${game.id}`);
  lines.push('');
  lines.push(`- Time: ${game.createdAt}`);
  lines.push(`- Seed: ${game.seed} | Players: ${game.players || game.seats.length} | Mode: ${game.mode} | Max challenges per day: ${game.maxChallenges} | Effort: ${game.effort} | Model: ${game.provider === 'mock' ? 'mock' : game.model}`);
  lines.push(`- Roles: ${game.seats.map((s) => `${s.name}=${ROLES[s.role].label}`).join(', ')}`);
  const plans = Object.entries(game.plans || {}).map(([id, p]) => `${name(id)}: ${planDesc(p)}`);
  lines.push(`- Bold plans: ${plans.length ? plans.join('; ') : 'none'}`);
  const st = game.stats;
  lines.push(`- ${st.calls} calls; input ${st.input_tokens}, cache write ${st.cache_creation_input_tokens}, cache read ${st.cache_read_input_tokens}, output ${st.output_tokens}; est. $${st.cost.toFixed(4)}`);
  if (game.halt) lines.push(`- **STOPPED: the Anthropic API could not be reached** (${game.halt.kind}, ${game.halt.at}): ${game.halt.message}`);
  lines.push('');
  let day = null;
  for (const e of game.entries) {
    if (e.day !== day) {
      day = e.day;
      lines.push(`\n## Day ${day}\n`);
    }
    const flags = [
      e.retries ? `retries: ${e.retries}` : '',
      e.fallback ? 'fallback used' : '',
      e.violations ? `checks: ${e.violations.join('; ')}` : '',
    ].filter(Boolean).join(' | ');
    // "[claims Engineer: Iggy is a Human]"
    const claimTag = (c, priv) => {
      if (!c) return '';
      const role = ROLES[c.role]?.label || 'a role';
      if (c.role === 'staybehind') return `  [${priv ? 'privately ' : ''}claims Stay-behind${c.target ? ` with ${name(c.target)}` : ''}]`;
      if (!c.target) return `  [${priv ? 'privately ' : ''}claims ${role}, no result]`;
      const what = c.role === 'guardian' ? `protected ${name(c.target)}` : `${name(c.target)} ${c.role === 'doctor' ? 'was' : 'is'} ${c.result === 'wolf' ? 'a Wolf' : 'a Human'}`;
      return `  [${priv ? 'privately ' : ''}claims ${role}: ${what}]`;
    };
    if (e.type === 'speech') {
      const tag = e.cRole || (e.testimony === 'given' ? 'witness' : e.testimony === 'refused' ? 'refuses to testify' : '');
      lines.push(`**${name(e.seatId)}**${tag ? ` [${tag}]` : ''}${e.witness ? ` (asks ${name(e.witness)} to testify)` : ''}: ${e.text}${claimTag(e.claim, false)}`);
      if (e.inner) lines.push(`> Inner thought: ${e.inner}`);
    } else if (e.type === 'chat') {
      lines.push(`**${name(e.seatId)} → ${name(e.target)} (private)**: ${e.text}${claimTag(e.claim, true)}`);
      if (e.inner) lines.push(`> Inner thought: ${e.inner}`);
    } else if (e.type === 'pass') {
      lines.push(`- ${e.hidden ? '(secret) ' : ''}${name(e.seatId)} ${e.text}${e.inner ? ` (inner thought: ${e.inner})` : ''}`);
    } else if (e.type === 'wolf_talk') {
      lines.push(`- (secret Wolf talk) **${name(e.seatId)}**${e.target ? ` [proposes ${name(e.target)}]` : ''}: ${e.text}${e.inner ? ` (inner thought: ${e.inner})` : ''}`);
    } else if (e.type === 'challenge') {
      lines.push(`\n### ${e.text}\n`);
    } else if (e.type === 'vote' || e.type === 'night') {
      lines.push(`- ${e.text}${e.inner ? ` (inner thought: ${e.inner})` : ''}`);
    } else {
      lines.push(`*${e.hidden ? '(secret) ' : ''}${e.text}*`);
    }
    if (flags) lines.push(`  ⚠ ${flags}`);
  }
  return lines.join('\n') + '\n';
}
