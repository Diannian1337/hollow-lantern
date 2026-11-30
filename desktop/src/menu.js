// The hidden menu (Alt shows it) and the About text. The template builder is pure; main.js applies it with
// Menu.buildFromTemplate and rebuilds it on every game page load, so it follows the game's language.
// window.js handles the shortcut keys itself (they must work with the menu hidden), so the accelerators here are
// labels only (registerAccelerator: false), so a key never fires twice.

/** "&Game" in English; "游戏(&G)" when the label does not start with a Latin letter. */
const mnemonic = (label, letter) => (/^[A-Za-z]/.test(label) ? `&${label}` : `${label}(&${letter})`);

/**
 * @param {(key: string, vars?: object) => string} t  tr bound to the language
 * @param {{ settings: Function, restartServer: Function, openLogs: Function, quit: Function, fullscreen: Function,
 *   reload: Function, devtools: Function, about: Function }} h
 * @param {{ dev: boolean }} o
 */
export function buildMenuTemplate(t, h, { dev }) {
  const item = (key, click, accelerator) => ({
    label: t(key),
    click: () => click(),
    ...(accelerator ? { accelerator, registerAccelerator: false } : {}),
  });
  const view = [item('menu.fullscreen', h.fullscreen, 'F11'), item('menu.reload', h.reload, 'CmdOrCtrl+R')];
  if (dev) view.push(item('menu.devtools', h.devtools, 'CmdOrCtrl+Shift+I'));
  return [
    {
      label: mnemonic(t('menu.game'), 'G'),
      submenu: [
        item('menu.settings', h.settings, 'CmdOrCtrl+,'),
        { type: 'separator' },
        item('menu.restartServer', h.restartServer),
        item('menu.openLogs', h.openLogs),
        { type: 'separator' },
        item('menu.quit', h.quit, 'CmdOrCtrl+Q'),
      ],
    },
    { label: mnemonic(t('menu.view'), 'V'), submenu: view },
    { label: mnemonic(t('menu.help'), 'H'), submenu: [item('menu.about', h.about)] },
  ];
}

/**
 * The AI providers that have a key, from GET /api/status (an older server reports Anthropic only).
 * @param {{ model?: string, hasKey?: boolean, providers?: Record<string, { name: string, model: string, hasKey: boolean }> }|null} status
 * @returns {{ name: string, model: string }[]}
 */
export function aiProviders(status) {
  if (!status) return [];
  if (status.providers && typeof status.providers === 'object') {
    return Object.values(status.providers).filter((p) => p?.hasKey).map((p) => ({ name: p.name, model: p.model }));
  }
  return status.hasKey ? [{ name: 'Anthropic', model: status.model }] : [];
}

/**
 * @param {(key: string, vars?: object) => string} t
 * @param {{ version: string, providers?: { name: string, model: string }[], electron: string, node: string }} info
 * @returns {{ title: string, message: string, detail: string }}
 */
export function aboutText(t, { version, providers = [], electron, node }) {
  const list = providers.map((p) => t('about.provider', { name: p.name, model: p.model || '?' })).join(t('about.listSep'));
  return {
    title: t('about.title'),
    message: t('app.name'),
    detail: [
      t('about.version', { version }),
      providers.length ? t('about.providers', { list }) : t('about.mock'),
      t('about.runtime', { electron, node }),
    ].join('\n'),
  };
}