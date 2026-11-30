// The language of shell text follows the game page (document.documentElement.dataset.lang, set by
// game-ui/public/js/i18n.js); before the page has set it, the OS locale decides.

/** @param {Electron.BrowserWindow|null} win @param {Electron.App} app @returns {Promise<'en'|'zh'>} */
export async function getGameLang(win, app) {
  const fallback = String(app.getLocale() || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  try {
    if (!win || win.isDestroyed()) return fallback;
    if (!win.webContents.getURL().startsWith('hollow://game/')) return fallback;
    const lang = await Promise.race([
      win.webContents.executeJavaScript('document.documentElement.dataset.lang || ""', false),
      new Promise((resolve) => setTimeout(() => resolve(''), 500)),
    ]);
    return lang === 'zh' || lang === 'en' ? lang : fallback;
  } catch {
    return fallback;
  }
}
