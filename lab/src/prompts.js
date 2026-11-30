// Prompt file I/O. Files are re-read from disk on every call, so edits in prompts/ apply without a restart.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROMPT_DIR = path.join(here, '..', 'prompts');

export function loadText(name) {
  return fs.readFileSync(path.join(PROMPT_DIR, name), 'utf8');
}

export function loadCharacters() {
  return JSON.parse(loadText('characters.json'));
}

// Replaces {{key}} with vars[key]; unknown keys are left as-is so missing variables are easy to spot
export function render(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

const NAME_RE = /^[\w.-]+\.(md|json)$/;

export function listPromptFiles() {
  return fs
    .readdirSync(PROMPT_DIR)
    .filter((f) => NAME_RE.test(f))
    .sort()
    .map((name) => ({ name, content: loadText(name) }));
}

export function savePromptFile(name, content) {
  if (!NAME_RE.test(name)) throw Object.assign(new Error('Invalid file name'), { status: 400 });
  const full = path.join(PROMPT_DIR, name);
  if (!fs.existsSync(full)) throw Object.assign(new Error('File not found: ' + name), { status: 404 });
  if (name.endsWith('.json')) {
    // Refuse to save invalid JSON
    try {
      JSON.parse(content);
    } catch (e) {
      throw Object.assign(new Error('Invalid JSON, not saved: ' + e.message), { status: 400 });
    }
  }
  fs.writeFileSync(full, content, 'utf8');
}
