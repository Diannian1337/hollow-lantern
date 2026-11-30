// Does lab/.env hold a non-empty value for each API key name? Source mode only. Pure.
// Returns booleans and nothing else: the values are never kept, returned or logged.
// The parsing mirrors lab/src/env.js (same line pattern, same quote stripping).
import fs from 'node:fs';
import path from 'node:path';

export const KEY_NAMES = Object.freeze(['ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY']);

/**
 * @param {string|null|undefined} labDir
 * @param {readonly string[]} [names]
 * @returns {Record<string, boolean>}
 */
export function dotenvKeys(labDir, names = KEY_NAMES) {
  const found = Object.fromEntries(names.map((n) => [n, false]));
  if (!labDir) return found;
  let text;
  try {
    text = fs.readFileSync(path.join(labDir, '.env'), 'utf8');
  } catch {
    return found;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || !(m[1] in found)) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    found[m[1]] = v.trim().length > 0; // a later line wins, as in env.js
  }
  return found;
}

/** @param {string|null|undefined} labDir */
export const dotenvHasKey = (labDir) => dotenvKeys(labDir, ['ANTHROPIC_API_KEY']).ANTHROPIC_API_KEY;
