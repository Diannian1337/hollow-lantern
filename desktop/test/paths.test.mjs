import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolvePaths } from '../src/paths.js';

const desktopDir = path.resolve('/work/Kiroween/desktop');

test('source mode uses the sibling game-ui and lab folders', () => {
  const p = resolvePaths({ isPackaged: false, resourcesPath: '/ignored', desktopDir, env: {} });
  assert.equal(p.mode, 'source');
  assert.equal(p.gameUiDir, path.resolve('/work/Kiroween/game-ui'));
  assert.equal(p.engineDir, path.resolve('/work/Kiroween/lab'));
  assert.equal(p.serverEntry, path.join(p.gameUiDir, 'server.js'));
  assert.equal(p.shellDir, path.join(desktopDir, 'src', 'shell'));
  assert.equal(p.fontsDir, path.join(p.gameUiDir, 'public'));
});

test('source mode honors HL_GAME_UI_DIR and HL_ENGINE_DIR (relative ones resolve from the desktop folder)', () => {
  const p = resolvePaths({
    isPackaged: false,
    desktopDir,
    env: { HL_GAME_UI_DIR: path.resolve('/elsewhere/ui'), HL_ENGINE_DIR: '../other-lab' },
  });
  assert.equal(p.gameUiDir, path.resolve('/elsewhere/ui'));
  assert.equal(p.engineDir, path.resolve('/work/Kiroween/other-lab'));
  assert.equal(p.serverEntry, path.join(path.resolve('/elsewhere/ui'), 'server.js'));
});

test('blank overrides are ignored', () => {
  const p = resolvePaths({ isPackaged: false, desktopDir, env: { HL_GAME_UI_DIR: '  ', HL_ENGINE_DIR: '' } });
  assert.equal(p.gameUiDir, path.resolve('/work/Kiroween/game-ui'));
  assert.equal(p.engineDir, path.resolve('/work/Kiroween/lab'));
});

test('packaged mode uses resources/game and ignores the overrides', () => {
  const resourcesPath = path.resolve('/apps/Hollow Lantern/resources');
  const p = resolvePaths({
    isPackaged: true,
    resourcesPath,
    desktopDir: path.join(resourcesPath, 'app.asar'),
    env: { HL_GAME_UI_DIR: '/x', HL_ENGINE_DIR: '/y' },
  });
  assert.equal(p.mode, 'packaged');
  assert.equal(p.gameUiDir, path.join(resourcesPath, 'game', 'game-ui'));
  assert.equal(p.engineDir, path.join(resourcesPath, 'game', 'lab'));
  assert.equal(p.serverEntry, path.join(resourcesPath, 'game', 'game-ui', 'server.js'));
  assert.equal(p.shellDir, path.join(resourcesPath, 'app.asar', 'src', 'shell'));
});
