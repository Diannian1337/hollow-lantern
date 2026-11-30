// scripts/stage-game.mjs on a fixture tree built in a temp folder (never the real game folders).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stageGame, scanForSecrets } from '../scripts/stage-game.mjs';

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


// Built at run time so this file itself never holds key-shaped text.
const KEY_LIKE = ['sk', 'ant', 'api03', 'A'.repeat(60)].join('-');

function put(root, rel, content = 'x') {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}

function fixture() {
  const root = mkTemp('hl-stage-');
  const ui = path.join(root, 'game-ui');
  const lab = path.join(root, 'lab');
  // game-ui
  put(ui, 'server.js', 'import "./server/view.js";');
  put(ui, 'package.json', '{"type":"module"}');
  put(ui, 'server/view.js', 'export {}');
  put(ui, 'public/index.html', '<script src="js/main.js"></script>');
  put(ui, 'public/js/main.js', '');
  put(ui, 'public/assets/portraits/vesper.webp', 'w');
  put(ui, 'public/assets/portraits/vesper.png', 'p'.repeat(1000));
  put(ui, 'public/assets/bg/room.jpg', 'j');
  put(ui, 'public/assets/bg/room.webp', 'w');
  put(ui, 'public/assets/bg/only.png', 'keep me');
  put(ui, 'public/SYNC-notes.txt', 'n');
  put(ui, 'public/debug.log', 'l');
  put(ui, 'logs/game-1.json', '{}');
  put(ui, 'tools/smoke.mjs', '');
  put(ui, 'README.md', '#');
  put(ui, 'SYNC-1.txt', '');
  put(ui, '.env', 'NOPE=1');
  // game-ui/node_modules: the voice packages (as placed by hand, plus a Linux binary a full install would add)
  put(ui, 'node_modules/phonemizer/package.json', '{"name":"phonemizer","main":"dist/phonemizer.cjs"}');
  put(ui, 'node_modules/phonemizer/dist/phonemizer.cjs', '');
  put(ui, 'node_modules/onnxruntime-node/package.json', '{"name":"onnxruntime-node","main":"dist/index.js"}');
  put(ui, 'node_modules/onnxruntime-node/dist/index.js', '');
  put(ui, 'node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime_binding.node', 'b');
  put(ui, 'node_modules/onnxruntime-node/bin/napi-v3/win32/arm64/onnxruntime_binding.node', 'b');
  put(ui, 'node_modules/onnxruntime-node/bin/napi-v3/linux/x64/onnxruntime_binding.node', 'b');
  // lab
  put(lab, 'package.json', '{"type":"module","dependencies":{"@anthropic-ai/sdk":"1.6.0"}}');
  put(lab, 'src/llm.js', 'import Anthropic from "@anthropic-ai/sdk";');
  put(lab, 'src/.env.local', 'NOPE=1');
  put(lab, 'prompts/rules.md', '# rules');
  put(lab, 'node_modules/@anthropic-ai/sdk/package.json', '{"name":"@anthropic-ai/sdk","main":"index.js"}');
  put(lab, 'node_modules/@anthropic-ai/sdk/index.js', 'module.exports = {}');
  put(lab, 'node_modules/@anthropic-ai/sdk/index.d.ts', 'export {}');
  put(lab, 'node_modules/@anthropic-ai/sdk/index.js.map', '{}');
  put(lab, 'node_modules/@opentelemetry/api/dist/logs/NoopLogger.mjs', 'export {}');
  put(lab, 'node_modules/some/tools/x.js', '');
  put(lab, 'node_modules/some/README.md', '#');
  put(lab, 'node_modules/.bin/tsc', '');
  put(lab, '.env', 'NOPE=1');
  put(lab, 'server.js', '');
  put(lab, 'public/index.html', '');
  put(lab, 'backup_1/engine.js', '');
  put(lab, 'logs/a.json', '');
  put(lab, 'tools/run_game.mjs', '');
  return { root, ui, lab, out: path.join(root, 'out') };
}

const listAll = (dir) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(dir, p).split(path.sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
};

test('copies the allow-list only, skips the deny-list, prefers webp over png/jpg', () => {
  const f = fixture();
  const r = stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true });
  assert.deepEqual(listAll(f.out), [
    'MANIFEST.json',
    'game-ui/node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime_binding.node',
    'game-ui/node_modules/onnxruntime-node/dist/index.js',
    'game-ui/node_modules/onnxruntime-node/package.json',
    'game-ui/node_modules/phonemizer/dist/phonemizer.cjs',
    'game-ui/node_modules/phonemizer/package.json',
    'game-ui/package.json',
    'game-ui/public/assets/bg/only.png',
    'game-ui/public/assets/bg/room.webp',
    'game-ui/public/assets/portraits/vesper.webp',
    'game-ui/public/index.html',
    'game-ui/public/js/main.js',
    'game-ui/server.js',
    'game-ui/server/view.js',
    'lab/node_modules/@anthropic-ai/sdk/index.js',
    'lab/node_modules/@anthropic-ai/sdk/package.json',
    'lab/node_modules/@opentelemetry/api/dist/logs/NoopLogger.mjs',
    'lab/node_modules/some/README.md',
    'lab/node_modules/some/tools/x.js',
    'lab/package.json',
    'lab/prompts/rules.md',
    'lab/src/llm.js',
  ]);
  const m = JSON.parse(fs.readFileSync(path.join(f.out, 'MANIFEST.json'), 'utf8'));
  assert.equal(m.files.length, 21);
  assert.ok(m.skipped.some((s) => s.path.endsWith('napi-v3/linux/') && s.why === 'platform'));
  assert.ok(m.skipped.some((s) => s.path.endsWith('napi-v3/win32/arm64/') && s.why === 'platform'));
  assert.equal(m.totalBytes, m.files.reduce((a, x) => a + x.size, 0));
  assert.equal(r.totalBytes, m.totalBytes);
  assert.ok(m.skipped.some((s) => s.path === 'game-ui/public/assets/portraits/vesper.png' && s.why === 'webp'));
});

test('empties the output folder first', () => {
  const f = fixture();
  put(f.out, 'stale/file.txt', 'old');
  stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true });
  assert.ok(!fs.existsSync(path.join(f.out, 'stale')));
});

test('fails on key-shaped text in a staged file, and names the file', () => {
  const f = fixture();
  put(f.ui, 'public/js/config.js', `const k = "${KEY_LIKE}";`);
  assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true }), /secret.*game-ui\/public\/js\/config\.js/is);
});

test('the secret scan also covers node_modules and every text type', () => {
  const f = fixture();
  put(f.lab, 'node_modules/some/leak.cjs', KEY_LIKE);
  assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true }), /leak\.cjs/);
});

test('scanForSecrets refuses any .env file in a tree', () => {
  const f = fixture();
  put(f.out, 'lab/.env', 'X=1');
  assert.throws(() => scanForSecrets(f.out), /\.env/);
  const clean = mkTemp('hl-clean-');
  put(clean, 'a/b.js', 'const ok = "sk-ant-short";');
  assert.deepEqual(scanForSecrets(clean), { files: 1 });
});

test('fails when the SDK does not resolve from the staged lab/src/llm.js', () => {
  const f = fixture();
  fs.rmSync(path.join(f.lab, 'node_modules', '@anthropic-ai'), { recursive: true });
  assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true }), /@anthropic-ai\/sdk/);
});

test('fails clearly when a required entry is missing', () => {
  const f = fixture();
  fs.rmSync(path.join(f.ui, 'server.js'));
  assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true }), /server\.js/);
});

// DeepSeek: "sk-" + 32 hex; OpenAI: "sk-proj-..." and the older "sk-" + 48 letters and digits. Built at run time.
const DS_LIKE = ['sk', '0123456789abcdef'.repeat(2)].join('-');
const OA_LIKE = ['sk', 'proj', 'Z'.repeat(50)].join('-');
const OA_OLD = ['sk', 'A1b2C3d4'.repeat(6)].join('-');

test('the secret scan also finds DeepSeek and OpenAI shaped keys', () => {
  for (const k of [DS_LIKE, OA_LIKE, OA_OLD]) {
    const f = fixture();
    put(f.ui, 'public/js/leak.js', `x = "${k}"`);
    assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true }), /leak\.js/, k.slice(0, 8));
  }
  const clean = mkTemp('hl-clean-');
  put(clean, 'a.js', 'const re = /sk-[a-f0-9]{32}/; const task = "task-0123456789abcdef0123456789abcdef"; const env = "DEEPSEEK_API_KEY";');
  assert.deepEqual(scanForSecrets(clean), { files: 1 });
});
test('node_modules TypeScript sources (.ts .mts .cts) are skipped: Node never loads them from a package', () => {
  const f = fixture();
  put(f.lab, 'node_modules/@anthropic-ai/sdk/src/client.ts', 'export {}');
  put(f.lab, 'node_modules/@anthropic-ai/sdk/src/core.mts', 'export {}');
  put(f.lab, 'node_modules/@anthropic-ai/sdk/src/core.cts', 'export {}');
  put(f.ui, 'public/js/typed.ts', 'outside node_modules: kept');
  stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true });
  const all = listAll(f.out);
  assert.ok(!all.some((p) => p.includes('node_modules') && /\.[cm]?ts$/.test(p)), all.join('\n'));
  assert.ok(all.includes('game-ui/public/js/typed.ts'));
  const m = JSON.parse(fs.readFileSync(path.join(f.out, 'MANIFEST.json'), 'utf8'));
  assert.ok(m.skipped.some((x) => x.path.endsWith('src/client.ts') && x.why === 'types'));
});
test('voices: the packages must resolve from the staged server/voice; the binding and onnxruntime.dll stay together; no DirectML.dll', () => {
  const f = fixture();
  put(f.ui, 'server/voice/index.js', 'export {}');
  put(f.ui, 'node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime.dll', 'd');
  put(f.ui, 'node_modules/onnxruntime-node/bin/napi-v3/win32/x64/DirectML.dll', 'd');
  stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true });
  // DirectML.dll is the GPU provider; the voices run on the CPU only, so it is left out
  const all = listAll(f.out);
  assert.ok(all.includes('game-ui/node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime.dll'));
  assert.ok(!all.some((p) => p.endsWith('DirectML.dll')), 'DirectML.dll skipped');
  const m = JSON.parse(fs.readFileSync(path.join(f.out, 'MANIFEST.json'), 'utf8'));
  assert.ok(m.skipped.some((x) => x.path.endsWith('win32/x64/DirectML.dll') && x.why === 'unused'));
  fs.rmSync(path.join(f.ui, 'node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime.dll'));
  assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true }), /onnxruntime\.dll is missing/);
  assert.ok(!fs.existsSync(f.out), 'no half-staged tree');
  put(f.ui, 'node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime.dll', 'd');
  fs.rmSync(path.join(f.ui, 'node_modules', 'phonemizer'), { recursive: true });
  // A new output folder: Node caches resolved paths per folder within one process.
  assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out + '2', quiet: true }), /phonemizer does not resolve/);
});

test('game-ui/node_modules is required (without it the packaged game would be silent)', () => {
  const f = fixture();
  fs.rmSync(path.join(f.ui, 'node_modules'), { recursive: true });
  assert.throws(() => stageGame({ gameUiDir: f.ui, labDir: f.lab, outDir: f.out, quiet: true }), /game-ui\/node_modules is missing/);
});