// The test window mode (HL_TEST_WINDOW=minimized) for automated runs on a PC that someone is using.
// Every window opens minimized and never takes focus, timers and animation keep running while minimized, no
// sound is made, and native message boxes (which always take focus) are answered without being shown.
// Without the variable nothing here changes what the app does. No electron import: objects come in as parameters.

export const TEST_WINDOW_ENV = 'HL_TEST_WINDOW';

/** @returns {'minimized'|null} */
export function testWindowMode(env = process.env) {
  return String(env?.[TEST_WINDOW_ENV] ?? '').trim().toLowerCase() === 'minimized' ? 'minimized' : null;
}

/**
 * Chromium switches for the mode (app.commandLine.appendSwitch, before ready). Minimized on Windows, the page drew
 * about one frame a second (requestAnimationFrame, CSS animation) even with backgroundThrottling off; without the
 * frame rate limit it draws as needed (measured: 30 frames in 10 ms instead of 7 to 10 s).
 */
export function testCommandLineSwitches(mode) {
  return mode ? ['mute-audio', 'disable-frame-rate-limit'] : [];
}

/** Extra webPreferences for every window: a minimized page is not throttled (timers, rAF, audio). */
export function testWebPreferences(mode) {
  return mode ? { backgroundThrottling: false } : {};
}

/**
 * Shows a window that was created with show: false. Normal: show() (activates). Test mode: showInactive() then
 * minimize(), so it is never activated. (minimize() alone on the hidden window shows it as SW_SHOWMINIMIZED, which
 * activates it: the e2e guard caught the main window in the foreground that way.)
 */
export function revealWindow(win, mode) {
  if (!mode) {
    win.show();
    return;
  }
  win.showInactive();
  win.minimize();
}

/**
 * The Settings window's owner. Normal: modal over the main window. Test mode: a plain top-level window, because a
 * modal window over a minimized owner came to the foreground when the app had the right to take it (release test
 * run 10: the portable's launcher had just been the foreground window); a top-level window shown with
 * revealWindow never did.
 */
export function settingsOwner(parent, mode) {
  const live = !!(parent && !parent.isDestroyed());
  return mode || !live ? { parent: undefined, modal: false } : { parent, modal: true };
}

/** focus() in normal mode; nothing in test mode. */
export function focusWindow(win, mode) {
  if (!mode) win.focus();
}

/** A second launch brings the first window back. Test mode: it stays minimized and in the background. */
export function bringToFront(win, mode) {
  if (mode) return false;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return true;
}

/** Test mode: the window's page makes no sound. */
export function muteContents(webContents, mode) {
  if (mode) webContents.setAudioMuted(true);
}

/** The answer a message box gets in test mode: its cancel button (the safe choice), as if Esc was pressed. */
export function testDialogAnswer(opts = {}) {
  const pick = [opts.cancelId, opts.defaultId].find((n) => Number.isInteger(n) && n >= 0);
  return { response: pick ?? 0, checkboxChecked: false };
}

/**
 * dialog.showMessageBox, or in test mode the cancel answer without a window (a native box always takes focus).
 * @param {{ showMessageBox: Function }} dialog
 * @param {any} win  parent window or null
 * @param {object} opts
 * @param {'minimized'|null} mode
 * @param {{ info: Function }} [logger]
 */
export async function showMessageBox(dialog, win, opts, mode, logger) {
  if (mode) {
    const answer = testDialogAnswer(opts);
    logger?.info(`test window mode: message box "${opts?.title || ''}" not shown; answered button ${answer.response}`);
    return answer;
  }
  return win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
}
