// The portable exe's start-up safety (README "Portable unpack folder"): a splash .bmp, a per-launch unpack folder,
// and that it is the only Windows target. Checks electron-builder.yml as text (no YAML dependency), the dist tidy
// step and the BMP writer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeBmp24 } from '../scripts/bmp.mjs';
import { distLeftovers, portableName } from '../scripts/tidy-dist.mjs';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const yml = fs.readFileSync(path.join(desktopDir, 'electron-builder.yml'), 'utf8');

/** The lines of a top-level YAML section (until the next unindented key). */
function section(name) {
  const lines = yml.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `${name}:`);
  assert.notEqual(start, -1, `electron-builder.yml has no ${name}: section`);
  const out = [];
  for (const l of lines.slice(start + 1)) {
    if (/^\S/.test(l)) break;
    if (!/^\s*#/.test(l)) out.push(l);
  }
  return out.join('\n');
}

test('portable unpacks its files directly with NSIS (useZip: true), not through a 7z archive copied to %TEMP%', () => {
  // README "Release test": 9 s instead of 30 s to "game server ready" with the voices
  assert.match(section('portable'), /^\s+useZip:\s*true\s*$/m);
});

test('portable unpacks into a per-launch folder (unpackDirName: true)', () => {
  // electron-builder 26: a string or a falsy value (false too) selects one fixed %TEMP% folder shared by all launches.
  assert.match(section('portable'), /^\s+unpackDirName:\s*true\s*$/m);
});

test('portable shows a splash .bmp that exists and is a 24-bit bitmap', () => {
  const m = section('portable').match(/^\s+splashImage:\s*(\S+)\s*$/m);
  assert.ok(m, 'portable.splashImage is set');
  assert.match(m[1], /\.bmp$/);
  const bmp = fs.readFileSync(path.join(desktopDir, ...m[1].split('/')));
  assert.equal(bmp.toString('ascii', 0, 2), 'BM');
  assert.equal(bmp.readUInt16LE(28), 24);
  assert.equal(bmp.readUInt32LE(30), 0);
});

test('win builds the portable exe only (no installer, no zip)', () => {
  const win = section('win');
  const targets = [...win.matchAll(/-\s*target:\s*([a-z0-9-]+)/g)].map((m) => m[1]);
  assert.deepEqual(targets, ['portable']);
  assert.ok(!/^nsis:/m.test(yml), 'no nsis: section');
  assert.ok(!/^zip:/m.test(yml), 'no zip: section');
  assert.match(section('portable'), /^\s+artifactName:\s*HollowLantern-\$\{version\}-portable\.exe\s*$/m);
});

test('npm run dist ends by leaving only the portable exe in dist', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.dist, /electron-builder --win && node scripts\/verify-package\.mjs && node scripts\/tidy-dist\.mjs$/);
  assert.equal(portableName('0.1.0'), 'HollowLantern-0.1.0-portable.exe');
  assert.deepEqual(
    distLeftovers(['HollowLantern-0.1.0-portable.exe', 'win-unpacked', 'HollowLantern-0.1.0-win-x64.zip', 'HollowLantern-Setup-0.1.0.exe',
      'HollowLantern-Setup-0.1.0.exe.blockmap', 'builder-debug.yml', '.icon-ico', 'HollowLantern-0.0.9-portable.exe'], '0.1.0'),
    ['win-unpacked', 'HollowLantern-0.1.0-win-x64.zip', 'HollowLantern-Setup-0.1.0.exe', 'HollowLantern-Setup-0.1.0.exe.blockmap', 'builder-debug.yml',
      '.icon-ico', 'HollowLantern-0.0.9-portable.exe'],
  );
  assert.deepEqual(distLeftovers(['HollowLantern-0.1.0-portable.exe'], '0.1.0'), []);
});

test('encodeBmp24 writes headers, bottom-up rows and 4-byte row padding', () => {
  // 3x2: top row red, green, blue; bottom row white, black, grey (BGRA in).
  const px = Uint8Array.from([
    0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255,
    255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 255,
  ]);
  const b = encodeBmp24(px, 3, 2);
  const row = 12; // 9 bytes of pixels padded to 12
  assert.equal(b.length, 54 + row * 2);
  assert.equal(b.readUInt32LE(2), b.length);
  assert.equal(b.readUInt32LE(10), 54);
  assert.equal(b.readInt32LE(18), 3);
  assert.equal(b.readInt32LE(22), 2);
  assert.equal(b.readUInt32LE(34), row * 2);
  // First stored row is the bottom one.
  assert.deepEqual([...b.subarray(54, 54 + 9)], [255, 255, 255, 0, 0, 0, 128, 128, 128]);
  assert.deepEqual([...b.subarray(54 + 9, 54 + 12)], [0, 0, 0]);
  assert.deepEqual([...b.subarray(54 + row, 54 + row + 9)], [0, 0, 255, 0, 255, 0, 255, 0, 0]);
});

test('encodeBmp24 rejects a wrong buffer size', () => {
  assert.throws(() => encodeBmp24(new Uint8Array(5), 1, 1), /expected 4 bytes/);
  assert.throws(() => encodeBmp24(new Uint8Array(0), 0, 1), /bad size/);
});

test('only the en-US and zh-CN Electron locales are packed (the game ships in English and Chinese)', () => {
  // README "Release test": 55 locale files (49 MB) cost about 10 s on every portable start
  assert.match(yml, /^electronLanguages:\s*\[\s*en-US\s*,\s*zh-CN\s*\]\s*$/m);
  // compression stays electron-builder's default ("normal"): "store" was barely faster for a 3x larger exe
  assert.ok(!/^compression:/m.test(yml), 'no compression override');
});