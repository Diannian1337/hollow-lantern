// logger.js: desktop.log with rotation (1 MB x 2) and redaction, in a temp folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLogger } from '../src/logger.js';

// Every temp folder a test makes is removed when the file's tests end.
const made = [];
const mkTemp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(d);
  return d;
};
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});


const tmp = () => mkTemp('hl-log-');
const FAKE_KEY = 'sk-ant-api03-' + 'x'.repeat(60);

test('writes timestamped lines with the level to desktop.log', () => {
  const dir = tmp();
  const log = createLogger({ dir, now: () => new Date('2026-11-01T10:00:00Z'), echo: false });
  log.info('hello');
  log.warn('careful');
  log.error('broken');
  const text = fs.readFileSync(path.join(dir, 'desktop.log'), 'utf8');
  assert.match(text, /^2026-11-01T10:00:00\.000Z INFO  hello$/m);
  assert.match(text, /WARN  careful$/m);
  assert.match(text, /ERROR broken$/m);
  assert.equal(log.file, path.join(dir, 'desktop.log'));
});

test('every line is redacted, including multi-line messages and errors', () => {
  const dir = tmp();
  const log = createLogger({ dir, echo: false });
  log.info(`key ${FAKE_KEY}`);
  log.error(new Error(`boom x-api-key: ${FAKE_KEY}`));
  log.warn(`line one\nANTHROPIC_API_KEY=${FAKE_KEY}`);
  const text = fs.readFileSync(path.join(dir, 'desktop.log'), 'utf8');
  assert.ok(!text.includes('sk-ant-'), text);
  assert.ok(!text.includes('x'.repeat(60)));
  assert.match(text, /\[redacted\]/);
});

test('rotates at maxBytes and keeps at most 2 files', () => {
  const dir = tmp();
  const log = createLogger({ dir, maxBytes: 200, echo: false });
  for (let i = 0; i < 50; i++) log.info(`line ${i} ${'.'.repeat(40)}`);
  const files = fs.readdirSync(dir).sort();
  assert.deepEqual(files, ['desktop.1.log', 'desktop.log']);
  for (const f of files) assert.ok(fs.statSync(path.join(dir, f)).size <= 200 + 120, f);
  assert.match(fs.readFileSync(path.join(dir, 'desktop.log'), 'utf8'), /line 49/);
});

test('an existing large log is rotated on start', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'desktop.log'), 'x'.repeat(500));
  const log = createLogger({ dir, maxBytes: 200, echo: false });
  log.info('fresh');
  assert.equal(fs.readFileSync(path.join(dir, 'desktop.log'), 'utf8').trim().endsWith('fresh'), true);
  assert.equal(fs.statSync(path.join(dir, 'desktop.1.log')).size, 500);
});

test('creates the folder, and never throws when the disk refuses', () => {
  const dir = path.join(tmp(), 'a', 'b');
  const log = createLogger({ dir, echo: false });
  log.info('made');
  assert.ok(fs.existsSync(path.join(dir, 'desktop.log')));
  const bad = createLogger({ dir: path.join(dir, 'desktop.log', 'nope'), echo: false });
  assert.doesNotThrow(() => bad.info('lost'));
});

test('echo goes to the console sink, redacted too', () => {
  const dir = tmp();
  const seen = [];
  const log = createLogger({ dir, echo: true, console: { log: (s) => seen.push(s), warn: (s) => seen.push(s), error: (s) => seen.push(s) } });
  log.info(`k ${FAKE_KEY}`);
  assert.equal(seen.length, 1);
  assert.ok(!seen[0].includes('sk-ant-'));
});

test('setSecrets: exact key values are redacted too', () => {
  const dir = tmp();
  const log = createLogger({ dir, echo: false });
  log.setSecrets(['customProxyKey42', null]);
  log.info('using customProxyKey42 now');
  const text = fs.readFileSync(path.join(dir, 'desktop.log'), 'utf8');
  assert.ok(!text.includes('customProxyKey42'));
  assert.match(text, /using \[redacted\] now/);
  assert.equal(typeof log.redact, 'function');
  assert.equal(log.redact('a customProxyKey42 b'), 'a [redacted] b');
});
