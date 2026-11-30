// Where the game lives. Pure: no electron import, so it is unit-tested with node --test.
import path from 'node:path';

/**
 * @param {{ isPackaged: boolean, resourcesPath?: string, desktopDir: string, env?: Record<string, string|undefined> }} o
 *   desktopDir: the app folder (desktop/ from source, resources/app.asar when packaged).
 * @returns {{ gameUiDir: string, engineDir: string, serverEntry: string, shellDir: string, fontsDir: string,
 *   mode: 'source' | 'packaged' }}
 *   fontsDir is game-ui/public: shell pages may read only css/fonts-zh.css and assets/fonts/* from it (urlmap.js).
 */
export function resolvePaths({ isPackaged, resourcesPath, desktopDir, env = {} }) {
  const override = (name) => {
    const v = env[name];
    return typeof v === 'string' && v.trim() ? path.resolve(desktopDir, v.trim()) : null;
  };
  let gameUiDir;
  let engineDir;
  if (isPackaged) {
    // The overrides are a developer tool; a packaged app always runs the game it was built with.
    gameUiDir = path.join(resourcesPath, 'game', 'game-ui');
    engineDir = path.join(resourcesPath, 'game', 'lab');
  } else {
    gameUiDir = override('HL_GAME_UI_DIR') || path.resolve(desktopDir, '..', 'game-ui');
    engineDir = override('HL_ENGINE_DIR') || path.resolve(desktopDir, '..', 'lab');
  }
  return {
    gameUiDir,
    engineDir,
    serverEntry: path.join(gameUiDir, 'server.js'),
    shellDir: path.join(desktopDir, 'src', 'shell'),
    fontsDir: path.join(gameUiDir, 'public'),
    mode: isPackaged ? 'packaged' : 'source',
  };
}
