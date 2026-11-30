// Runs the contract test (contract/server.contract.mjs) against the staged game in build/game instead of the
// sibling folders: the real game server and engine start from the copy electron-builder will pack, and play Mock
// games. A file or dependency the allow-list missed fails here, before the build (Requirement 10.9).
//   node scripts/test-staged.mjs            (npm run test:staged; part of npm run dist)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const staged = path.join(desktopDir, 'build', 'game');
for (const rel of ['game-ui/server.js', 'lab/src/engine.js']) {
  if (!fs.existsSync(path.join(staged, ...rel.split('/')))) {
    console.error(`test-staged: ${rel} is not in build/game; run npm run stage first`);
    process.exit(1);
  }
}

const r = spawnSync(process.execPath, ['--test', path.join('contract', 'server.contract.mjs')], {
  cwd: desktopDir,
  stdio: 'inherit',
  env: { ...process.env, HL_GAME_UI_DIR: path.join(staged, 'game-ui'), HL_ENGINE_DIR: path.join(staged, 'lab') },
});
if (r.status !== 0) {
  console.error('test-staged: the staged game failed the contract test');
  process.exit(r.status || 1);
}
console.log('test-staged: the staged game passed the contract test (Mock games from build/game)');
