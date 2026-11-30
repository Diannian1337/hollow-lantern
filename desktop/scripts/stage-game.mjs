// Copies the game files the packaged app needs into desktop/build/game (design.md "Packaging").
//   node scripts/stage-game.mjs            (npm run stage)
// Allow-list per folder, deny-list everywhere outside node_modules, webp-over-png pruning, a secret scan, and a
// check that the Anthropic SDK resolves from the staged engine. Throws (exit code 1) on any problem.
// Reads ../game-ui and ../lab, writes only to the output folder.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Top-level entries copied from each source folder (folders are copied recursively).
 * game-ui/node_modules holds the voice packages (onnxruntime-node, onnxruntime-common, phonemizer), placed by hand
 * with only the Windows x64 binaries; it is copied as it is (never npm install in game-ui).
 */
export const ALLOW = {
  'game-ui': ['server.js', 'package.json', 'server', 'public', 'node_modules'],
  lab: ['package.json', 'src', 'prompts', 'node_modules'],
};

const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.css', '.html', '.txt']);
// Anthropic sk-ant-..., DeepSeek sk-<32 hex>, OpenAI sk-proj-/sk-svcacct-/sk-admin-... and the older sk-<48>.
export const KEY_RE = /sk-ant-[a-z0-9]+-[A-Za-z0-9_-]{40,}|\bsk-[a-f0-9]{32}\b|\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|\bsk-[A-Za-z0-9]{48}\b/;
const IMAGE_EXT = ['.png', '.jpg', '.jpeg'];

/** The voice code's npm packages (game-ui/server/voice) and onnxruntime's native files, which must stay together. */
export const VOICE_PACKAGES = ['onnxruntime-node', 'phonemizer'];
export const ORT_BIN = 'node_modules/onnxruntime-node/bin/napi-v3/win32/x64';
export const ORT_FILES = ['onnxruntime_binding.node', 'onnxruntime.dll'];
// DirectML.dll (18.5 MB) is onnxruntime's GPU provider. The voices ask for the CPU provider only
// (server/voice/kokoro.js executionProviders: ['cpu']); on the build PC the server never loaded DirectML.dll, with
// or without the file (process module list), and spoke without it (README "Release test", 2026-11-29).
export const ORT_UNUSED = ['DirectML.dll'];

const isEnv = (name) => name === '.env' || name.startsWith('.env');

/**
 * Why a path is left out, or null to copy it.
 * @param {string[]} segs path segments relative to the source folder (game-ui/ or lab/)
 * @param {boolean} isDir
 * @param {(name: string) => boolean} siblingExists  a file next to this one exists
 */
function skipReason(segs, isDir, siblingExists) {
  const name = segs.at(-1);
  if (isEnv(name)) return 'env';
  const inModules = segs.includes('node_modules');
  if (inModules) {
    // Packages keep their own layout (a "logs" or "tools" folder there is code). Drop only what never runs.
    if (isDir) {
      if (name === '.bin') return 'bin';
      // onnxruntime-node's native binaries: the app runs on Windows x64 only. A full npm install would bring the
      // Linux and macOS ones too (about 200 MB); onnxruntime_binding.node, onnxruntime.dll and DirectML.dll stay
      // together in win32/x64.
      const i = segs.indexOf('napi-v3');
      if (i > 0 && segs[i - 2] === 'onnxruntime-node' && segs[i - 1] === 'bin') {
        if (segs.length === i + 2 && name !== 'win32') return 'platform';
        if (segs.length === i + 3 && name !== 'x64') return 'platform';
      }
      return null;
    }
    if (/\.d\.[cm]?ts$/.test(name) || name.endsWith('.map')) return 'types';
    if (ORT_UNUSED.includes(name) && segs.slice(-6, -1).join('/') === 'onnxruntime-node/bin/napi-v3/win32/x64') return 'unused';
    // TypeScript sources shipped next to the built .js/.mjs: Node never loads .ts files from node_modules
    if (/\.[cm]?ts$/.test(name)) return 'types';
    return null;
  }
  if (isDir) {
    if (name === 'logs' || name === 'tools' || name.startsWith('.git') || /^backup/i.test(name)) return 'deny';
    return null;
  }
  if (name.startsWith('.git') || name.endsWith('.log') || name === 'README.md' || /^SYNC-.*\.txt$/i.test(name)) return 'deny';
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_EXT.includes(ext) && siblingExists(name.slice(0, -ext.length) + '.webp')) return 'webp';
  return null;
}

function copyTree(srcRoot, label, top, outRoot, files, skipped) {
  for (const entry of top) {
    const src = path.join(srcRoot, entry);
    if (!fs.existsSync(src)) throw new Error(`stage: ${label}/${entry} is missing (looked in ${src})`);
  }
  const walk = (segs) => {
    const src = path.join(srcRoot, ...segs);
    const st = fs.statSync(src);
    const rel = [label, ...segs].join('/');
    if (st.isDirectory()) {
      if (segs.length && skipReason(segs, true, () => false)) {
        skipped.push({ path: rel + '/', why: skipReason(segs, true, () => false) });
        return;
      }
      const names = fs.readdirSync(src).sort();
      for (const n of names) walk([...segs, n]);
      return;
    }
    const why = skipReason(segs, false, (sib) => fs.existsSync(path.join(path.dirname(src), sib)));
    if (why) {
      skipped.push({ path: rel, why });
      return;
    }
    const dest = path.join(outRoot, label, ...segs);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    files.push({ path: rel, size: st.size });
  };
  for (const entry of top) walk([entry]);
}

/**
 * Fails on any .env file or key-shaped text in a tree.
 * @returns {{ files: number }} how many text files were scanned
 */
export function scanForSecrets(dir) {
  let scanned = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (isEnv(e.name)) throw new Error(`stage: refusing to package an environment file: ${rel}`);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      if (!TEXT_EXT.has(path.extname(e.name).toLowerCase())) continue;
      scanned++;
      if (KEY_RE.test(fs.readFileSync(p, 'utf8'))) {
        // Never print the match itself.
        throw new Error(`stage: secret scan failed: key-shaped text in ${rel}`);
      }
    }
  };
  walk(dir);
  return { files: scanned };
}

function hasDevDependencies(labDir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(labDir, 'package.json'), 'utf8'));
  return pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0;
}

/**
 * @param {{ gameUiDir: string, labDir: string, outDir: string, quiet?: boolean }} o
 * @returns {{ files: number, totalBytes: number, skipped: number }}
 */
export function stageGame(o) {
  try {
    return stageOnce(o);
  } catch (err) {
    // Never leave a half-staged tree (or one holding a secret) for electron-builder to pick up.
    fs.rmSync(o.outDir, { recursive: true, force: true });
    throw err;
  }
}

function stageOnce({ gameUiDir, labDir, outDir, quiet = false }) {
  const say = (m) => quiet || console.log(m);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const files = [];
  const skipped = [];

  copyTree(gameUiDir, 'game-ui', ALLOW['game-ui'], outDir, files, skipped);
  const devDeps = hasDevDependencies(labDir);
  // With devDependencies, node_modules would carry dev tools: install production dependencies only, from the lock.
  const labTop = devDeps ? ALLOW.lab.filter((e) => e !== 'node_modules').concat('package-lock.json') : ALLOW.lab;
  copyTree(labDir, 'lab', labTop, outDir, files, skipped);
  if (devDeps) {
    say('stage: lab has devDependencies; running npm ci --omit=dev in the staged copy');
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--omit=dev', '--ignore-scripts'], {
      cwd: path.join(outDir, 'lab'),
      stdio: quiet ? 'ignore' : 'inherit',
      shell: process.platform === 'win32',
    });
  }

  scanForSecrets(outDir);

  // The engine imports the SDK from lab/src/llm.js: it must resolve inside the staged tree.
  const llm = path.join(outDir, 'lab', 'src', 'llm.js');
  let resolved;
  try {
    resolved = createRequire(pathToFileURL(llm)).resolve('@anthropic-ai/sdk');
  } catch {
    throw new Error('stage: @anthropic-ai/sdk does not resolve from the staged lab/src/llm.js');
  }
  if (!path.resolve(resolved).startsWith(path.resolve(outDir) + path.sep)) {
    throw new Error(`stage: @anthropic-ai/sdk resolved outside the staged tree (${resolved})`);
  }

  // The voice packages must resolve from the staged voice code, and the native binding needs its DLLs beside it.
  const voiceEntry = path.join(outDir, 'game-ui', 'server', 'voice', 'index.js');
  if (fs.existsSync(voiceEntry)) {
    const req = createRequire(pathToFileURL(voiceEntry));
    for (const name of VOICE_PACKAGES) {
      let at;
      try {
        at = req.resolve(name);
      } catch {
        throw new Error(`stage: ${name} does not resolve from the staged game-ui/server/voice/index.js`);
      }
      if (!path.resolve(at).startsWith(path.resolve(outDir) + path.sep)) throw new Error(`stage: ${name} resolved outside the staged tree (${at})`);
    }
    const bin = path.join(outDir, 'game-ui', ...ORT_BIN.split('/'));
    for (const f of ORT_FILES) {
      if (!fs.existsSync(path.join(bin, f))) throw new Error(`stage: game-ui/${ORT_BIN}/${f} is missing (the voices need all of ${ORT_FILES.join(', ')})`);
    }
  }

  const totalBytes = files.reduce((a, f) => a + f.size, 0);
  const manifest = { createdAt: new Date().toISOString(), totalBytes, count: files.length, files, skipped };
  fs.writeFileSync(path.join(outDir, 'MANIFEST.json'), JSON.stringify(manifest, null, 1));
  say(`stage: ${files.length} files, ${(totalBytes / 1048576).toFixed(1)} MB in ${outDir} (${skipped.length} entries skipped)`);
  return { files: files.length, totalBytes, skipped: skipped.length };
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    stageGame({
      gameUiDir: path.resolve(desktopDir, '..', 'game-ui'),
      labDir: path.resolve(desktopDir, '..', 'lab'),
      outDir: path.join(desktopDir, 'build', 'game'),
    });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
