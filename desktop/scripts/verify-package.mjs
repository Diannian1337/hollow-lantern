// Checks dist/ after electron-builder (design.md "scripts/verify-package.mjs"):
// the game files are in dist/win-unpacked/resources/game (the voice model and runtime too) and match build/game by
// MD5, the SDK came along, no .env, no key-shaped text (staged files and the app.asar), and prints the size of the
// one download, the portable exe (warning above 300 MB). scripts/tidy-dist.mjs then removes everything else from
// dist/, win-unpacked/ included.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { scanForSecrets, KEY_RE, ORT_BIN, ORT_FILES } from './stage-game.mjs';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(desktopDir, 'dist');
const resources = path.join(dist, 'win-unpacked', 'resources');
const game = path.join(resources, 'game');
const pkg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
const WARN_MB = 300;
const MB = (n) => `${(n / 1048576).toFixed(1)} MB`;

const problems = [];
const must = (cond, msg) => {
  if (!cond) problems.push(msg);
};

for (const rel of ['game-ui/server.js', 'game-ui/package.json', 'game-ui/public/index.html', 'lab/src/engine.js', 'lab/prompts/rules.md',
  'lab/node_modules/@anthropic-ai/sdk/package.json',
  // The character voices (game-ui/server/voice): the worker thread that runs the model (NOTES item 13), the model
  // and the native runtime, whose three files stay together.
  'game-ui/server/voice/worker.js', 'game-ui/server/voice/model/kokoro-82m-v1.0-q8w.onnx', 'game-ui/server/voice/model/vocab.json', 'game-ui/server/voice/NOTICE.md',
  'game-ui/node_modules/onnxruntime-node/package.json', 'game-ui/node_modules/phonemizer/package.json',
  ...ORT_FILES.map((f) => `game-ui/${ORT_BIN}/${f}`)]) {
  must(fs.existsSync(path.join(game, ...rel.split('/'))), `missing resources/game/${rel}`);
}
must(fs.existsSync(path.join(resources, 'app.asar')), 'missing resources/app.asar');
must(fs.existsSync(path.join(dist, 'win-unpacked', `${pkg.productName}.exe`)), `missing win-unpacked/${pkg.productName}.exe`);

// Every staged game file is packed unchanged: same MD5 in resources/game as in build/game (MANIFEST.json).
const staged = path.join(desktopDir, 'build', 'game');
const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
if (fs.existsSync(path.join(staged, 'MANIFEST.json')) && fs.existsSync(game)) {
  const { files } = JSON.parse(fs.readFileSync(path.join(staged, 'MANIFEST.json'), 'utf8'));
  let differ = 0;
  for (const { path: rel } of files) {
    const a = path.join(staged, ...rel.split('/'));
    const b = path.join(game, ...rel.split('/'));
    if (!fs.existsSync(b) || md5(a) !== md5(b)) {
      differ++;
      if (differ <= 5) problems.push(`packed file differs from the staged one or is missing: ${rel}`);
    }
  }
  if (!differ) console.log(`verify: ${files.length} packed game files match build/game (MD5)`);
} else {
  problems.push('build/game/MANIFEST.json or resources/game is missing');
}

// No logs/ folder outside node_modules
const walkDirs = (d, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === 'node_modules') continue;
    const p = path.join(d, e.name);
    if (e.name === 'logs') out.push(p);
    walkDirs(p, out);
  }
  return out;
};
if (fs.existsSync(game)) {
  must(walkDirs(game).length === 0, `logs/ folder packaged: ${walkDirs(game).join(', ')}`);
  try {
    const r = scanForSecrets(game);
    console.log(`verify: secret scan passed (${r.files} text files in resources/game)`);
  } catch (err) {
    problems.push(err.message);
  }
}
// The asar holds only the shell, but check it too (binary-safe search).
if (fs.existsSync(path.join(resources, 'app.asar'))) {
  const asar = fs.readFileSync(path.join(resources, 'app.asar')).toString('latin1');
  must(!KEY_RE.test(asar), 'key-shaped text inside app.asar');
  must(!/(^|[\\/"])\.env(["\\/]|$)/m.test(asar), '.env inside app.asar');
}

const sizes = {};
const portable = `HollowLantern-${pkg.version}-portable.exe`;
for (const name of [portable]) {
  const f = path.join(dist, name);
  if (!fs.existsSync(f)) {
    problems.push(`missing dist/${name}`);
    continue;
  }
  sizes[name] = fs.statSync(f).size;
  console.log(`verify: ${f}  ${MB(sizes[name])}`);
}
// The portable exe is an NSIS launcher (it starts with an "MZ" header) around the 7z-packed app.
if (sizes[portable]) {
  const head = Buffer.alloc(2);
  const fd = fs.openSync(path.join(dist, portable), 'r');
  fs.readSync(fd, head, 0, 2, 0);
  fs.closeSync(fd);
  must(head.toString('latin1') === 'MZ', `dist/${portable} is not a Windows exe`);
  // About 263 MB since the voices (a 100 MB model) and portable.useZip; warn when it grows well past that.
  if (sizes[portable] > WARN_MB * 1048576) console.warn(`verify: warning: the portable exe is ${MB(sizes[portable])} (target: under ${WARN_MB} MB)`);
}

if (problems.length) {
  for (const p of problems) console.error(`verify: FAIL ${p}`);
  process.exit(1);
}
console.log('verify: package OK');
