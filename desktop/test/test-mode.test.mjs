// test-mode.js and its use in window.js and shell-windows.js: HL_TEST_WINDOW=minimized opens every window minimized,
// never focuses, mutes, keeps the page unthrottled and answers message boxes without showing them.
// Without the variable the shipped behaviour is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  testWindowMode, testCommandLineSwitches, testWebPreferences, revealWindow, focusWindow, bringToFront,
  muteContents, testDialogAnswer, showMessageBox, settingsOwner,
} from '../src/test-mode.js';
import { createMainWindow } from '../src/window.js';
import { createShellWindows } from '../src/shell-windows.js';
import { guardProblems, TEST_ENV } from '../scripts/test-guard.mjs';

/** A BrowserWindow double that records calls in order. */
function fakeWinClass() {
  const created = [];
  class FakeWin {
    constructor(opts) {
      this.opts = opts;
      this.calls = [];
      this.handlers = {};
      this.minimized = false;
      this.contentBounds = { x: 100, y: 80, width: opts.width, height: opts.height };
      const rec = (name) => (...a) => this.calls.push([name, ...a]);
      this.webContents = {
        calls: this.calls,
        on: () => {},
        setVisualZoomLevelLimits: () => Promise.resolve(),
        setZoomFactor: () => {},
        setWindowOpenHandler: () => {},
        setAudioMuted: rec('setAudioMuted'),
        getURL: () => '',
      };
      for (const n of ['show', 'showInactive', 'focus', 'restore', 'maximize', 'setFullScreen', 'setMenu', 'setAspectRatio']) this[n] = rec(n);
      created.push(this);
    }
    minimize() {
      this.calls.push(['minimize']);
      this.minimized = true;
    }
    on(ev, fn) {
      (this.handlers[ev] ||= []).push(fn);
    }
    once(ev, fn) {
      this.on(ev, fn);
    }
    emit(ev, ...a) {
      for (const fn of this.handlers[ev] || []) fn(...a);
    }
    isDestroyed() {
      return false;
    }
    isVisible() {
      return !!this.visible;
    }
    isMinimized() {
      return this.minimized;
    }
    isMaximized() {
      return false;
    }
    isFullScreen() {
      return false;
    }
    getBounds() {
      return { ...this.contentBounds, width: this.contentBounds.width + 16, height: this.contentBounds.height + 39 };
    }
    getContentBounds() {
      return { ...this.contentBounds };
    }
    setContentBounds(b) {
      this.contentBounds = { ...b };
    }
    setContentSize(w, h) {
      this.contentBounds = { ...this.contentBounds, width: w, height: h };
    }
    loadURL() {
      return Promise.resolve();
    }
    static fromWebContents() {
      return null;
    }
  }
  return { FakeWin, created };
}

const workArea = { x: 0, y: 0, width: 1707, height: 912 };
const screen = { getPrimaryDisplay: () => ({ workArea, bounds: workArea }), getAllDisplays: () => [{ workArea, bounds: workArea }], getDisplayMatching: () => ({ workArea }) };
const quiet = { info() {}, warn() {}, error() {} };

function mainWindow(testMode, state) {
  const { FakeWin, created } = fakeWinClass();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-tm-'));
  const stateFile = path.join(dir, 'window-state.json');
  if (state) fs.writeFileSync(stateFile, JSON.stringify(state));
  const { win } = createMainWindow({
    electron: { BrowserWindow: FakeWin, screen, shell: {} },
    stateFile,
    dev: false,
    onQuit() {},
    isGameInProgress: async () => false,
    confirmQuit: async () => true,
    logger: quiet,
    platform: 'win32',
    testMode,
  });
  // The window-state tracker saves 500 ms after a resize: remove the folder after that, or the save makes it again
  const cleanup = () => new Promise((r) => setTimeout(r, 700)).then(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { win, created, cleanup };
}

test('the mode is on only for HL_TEST_WINDOW=minimized', () => {
  assert.equal(testWindowMode({ HL_TEST_WINDOW: 'minimized' }), 'minimized');
  assert.equal(testWindowMode({ HL_TEST_WINDOW: ' Minimized ' }), 'minimized');
  for (const v of [undefined, '', '0', '1', 'hidden', 'true']) assert.equal(testWindowMode({ HL_TEST_WINDOW: v }), null, String(v));
  assert.equal(testWindowMode({}), null);
});

test('test mode: --mute-audio, no frame rate limit and no background throttling; normal mode: nothing extra', () => {
  assert.deepEqual(testCommandLineSwitches('minimized'), ['mute-audio', 'disable-frame-rate-limit']);
  assert.deepEqual(testCommandLineSwitches(null), []);
  assert.deepEqual(testWebPreferences('minimized'), { backgroundThrottling: false });
  assert.deepEqual(testWebPreferences(null), {});
});

test('revealWindow: show() normally; showInactive then minimize in test mode, never show() or focus()', () => {
  const { FakeWin } = fakeWinClass();
  const a = new FakeWin({ width: 10, height: 10 });
  revealWindow(a, null);
  assert.deepEqual(a.calls, [['show']]);
  const b = new FakeWin({ width: 10, height: 10 });
  revealWindow(b, 'minimized');
  assert.deepEqual(b.calls, [['showInactive'], ['minimize']]);
});

test('settingsOwner: modal over the live main window normally; a plain window in test mode or without a main window', () => {
  const main = { isDestroyed: () => false };
  assert.deepEqual(settingsOwner(main, null), { parent: main, modal: true });
  assert.deepEqual(settingsOwner(main, 'minimized'), { parent: undefined, modal: false });
  assert.deepEqual(settingsOwner(null, null), { parent: undefined, modal: false });
  assert.deepEqual(settingsOwner({ isDestroyed: () => true }, null), { parent: undefined, modal: false });
});

test('focusWindow and bringToFront do nothing in test mode', () => {
  const { FakeWin } = fakeWinClass();
  const a = new FakeWin({ width: 10, height: 10 });
  focusWindow(a, 'minimized');
  assert.equal(bringToFront(a, 'minimized'), false);
  assert.deepEqual(a.calls, []);
  const b = new FakeWin({ width: 10, height: 10 });
  b.minimized = true;
  focusWindow(b, null);
  assert.equal(bringToFront(b, null), true);
  assert.deepEqual(b.calls, [['focus'], ['restore'], ['show'], ['focus']]);
});

test('muteContents mutes only in test mode', () => {
  const calls = [];
  const wc = { setAudioMuted: (m) => calls.push(m) };
  muteContents(wc, null);
  muteContents(wc, 'minimized');
  assert.deepEqual(calls, [true]);
});

test('message boxes: test mode answers the cancel button without showing anything', async () => {
  assert.deepEqual(testDialogAnswer({ buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1 }), { response: 1, checkboxChecked: false });
  assert.equal(testDialogAnswer({ defaultId: 2 }).response, 2);
  assert.equal(testDialogAnswer({ buttons: ['OK'] }).response, 0);
  let shown = 0;
  const dialog = { showMessageBox: async () => (shown++, { response: 0 }) };
  const logged = [];
  const r = await showMessageBox(dialog, {}, { title: 'Quit?', cancelId: 1 }, 'minimized', { info: (m) => logged.push(m) });
  assert.equal(r.response, 1);
  assert.equal(shown, 0);
  assert.match(logged[0], /not shown; answered button 1/);
  const n = await showMessageBox(dialog, {}, { title: 'Quit?', cancelId: 1 }, null, quiet);
  assert.equal(n.response, 0);
  assert.equal(shown, 1);
});

test('main window, normal mode: shown with show() on ready-to-show, as before', (t) => {
  const { win, created, cleanup } = mainWindow(null);
  t.after(cleanup);
  assert.equal(created.length, 1);
  assert.equal(win.opts.webPreferences.backgroundThrottling, false);
  assert.equal(win.opts.show, false);
  win.emit('ready-to-show');
  assert.deepEqual(win.calls.filter(([n]) => ['show', 'showInactive', 'minimize', 'focus'].includes(n)), [['show']]);
  assert.deepEqual(win.webContents.calls.filter(([n]) => n === 'setAudioMuted'), []);
});

test('main window, test mode: minimized without focus, muted, not throttled; content stays 16:9', (t) => {
  const { win, cleanup } = mainWindow('minimized', { bounds: { x: 50, y: 40, width: 1376, height: 774 }, maximized: true, fullscreen: true });
  t.after(cleanup);
  assert.equal(win.opts.webPreferences.backgroundThrottling, false);
  assert.deepEqual(win.webContents.calls.filter(([n]) => n === 'setAudioMuted'), [['setAudioMuted', true]]);
  win.emit('ready-to-show');
  // A saved maximized or fullscreen state is not restored: both would put the window over the screen
  assert.deepEqual(win.calls.filter(([n]) => ['show', 'showInactive', 'minimize', 'focus', 'maximize', 'setFullScreen'].includes(n)), [['showInactive'], ['minimize']]);
  const c = win.getContentBounds();
  assert.equal(c.width, 1376);
  assert.ok(Math.abs(c.height - (c.width * 9) / 16) <= 1);
  // Resize events while minimized leave the size and the aspect lock alone
  const before = win.calls.length;
  win.emit('resize');
  win.emit('resized');
  assert.equal(win.calls.length, before);
  assert.deepEqual(win.getContentBounds(), c);
});

function shellWindows(testMode) {
  const { FakeWin, created } = fakeWinClass();
  const main = new FakeWin({ width: 1376, height: 774 });
  const sw = createShellWindows({
    electron: { BrowserWindow: FakeWin, ipcMain: { handle() {} }, shell: {}, screen },
    preload: 'p.cjs',
    getMainWin: () => main,
    store: { get: () => ({ firstRunDone: true }), update() {}, hasKey: () => false },
    getLang: async () => 'en',
    getKeySources: () => ({}),
    isGameInProgress: async () => false,
    testKey: async () => ({}),
    envKey: () => null,
    applySettings: async () => {},
    retry: async () => {},
    openLogs() {},
    quit() {},
    info: { version: '0.1.0', mode: 'source', logsDir: '' },
    logger: quiet,
    testMode,
  });
  return { sw, main, created };
}

test('Settings window, test mode: minimized without focus, muted, not throttled; reopening and closing focus nothing', async () => {
  const { sw, main, created } = shellWindows('minimized');
  const w = await sw.openSettings();
  assert.equal(created.length, 2);
  assert.equal(w.opts.webPreferences.backgroundThrottling, false);
  assert.deepEqual(w.webContents.calls.filter(([n]) => n === 'setAudioMuted'), [['setAudioMuted', true]]);
  assert.equal(w.opts.modal, false);
  assert.equal(w.opts.parent, undefined);
  w.emit('ready-to-show');
  assert.deepEqual(w.calls.filter(([n]) => ['show', 'showInactive', 'minimize', 'focus'].includes(n)), [['showInactive'], ['minimize']]);
  await sw.openSettings(); // already open: no focus()
  assert.equal(w.calls.filter(([n]) => n === 'focus').length, 0);
  w.emit('closed');
  assert.equal(main.calls.filter(([n]) => n === 'focus').length, 0);
});

test('Settings window, normal mode: show() and focus as before, no mute', async () => {
  const { sw, main } = shellWindows(null);
  const w = await sw.openSettings();
  assert.equal(w.opts.webPreferences.backgroundThrottling, undefined);
  assert.deepEqual(w.webContents.calls.filter(([n]) => n === 'setAudioMuted'), []);
  assert.equal(w.opts.modal, true);
  assert.equal(w.opts.parent, main);
  w.emit('ready-to-show');
  assert.deepEqual(w.calls.filter(([n]) => ['show', 'showInactive', 'minimize', 'focus'].includes(n)), [['show']]);
  await sw.openSettings();
  assert.equal(w.calls.filter(([n]) => n === 'focus').length, 1);
  w.emit('closed');
  assert.equal(main.calls.filter(([n]) => n === 'focus').length, 1);
});

test('the launch helpers set the mode, and the guard summary reads as problems', () => {
  assert.deepEqual(TEST_ENV, { HL_TEST_WINDOW: 'minimized' });
  assert.equal(testWindowMode(TEST_ENV), 'minimized');
  assert.deepEqual(guardProblems(null), []);
  assert.deepEqual(guardProblems({ foregroundEvents: [], shownUnminimized: [], audioSessionsMuted: [{ t: 1, session: 'x' }] }), []);
  // ConvertTo-Json turns a one-item array into an object
  assert.deepEqual(guardProblems({ foregroundEvents: { t: 2.5, window: '12|34|Hollow Lantern' }, shownUnminimized: [{ t: 3, window: '12|34|Hollow Lantern|1391x812' }] }), [
    'came to the front at 2.5 s: 12|34|Hollow Lantern',
    'shown un-minimized at 3 s: 12|34|Hollow Lantern|1391x812',
  ]);
  assert.deepEqual(guardProblems({ error: 'no summary' }), ['no summary']);
});