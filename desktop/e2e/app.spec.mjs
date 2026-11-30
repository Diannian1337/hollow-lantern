// End-to-end (npm run test:e2e): launches the real app from source with Playwright's Electron support and a
// throwaway user-data folder. Mock games only: no API key and no network needed.
// The app runs in the test window mode (HL_TEST_WINDOW=minimized: minimized, never focused, muted), and a guard
// (scripts/test-guard.ps1) mutes its audio sessions and fails the run if any of its windows came to the front.
// Shortcut keys go through webContents.sendInputEvent: Playwright's own key events do not reach the main
// process's before-input-event, where the shell handles F11.
import { test, expect, _electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGuard, guardProblems, TEST_ENV } from '../scripts/test-guard.mjs';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let app;
let page;
let userData;
let exited = false;
let guard;
const consoleErrors = [];

test.beforeAll(async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-e2e-'));
  // No first-run Settings window over the title (it would depend on whether this PC has a key somewhere).
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ version: 1, firstRunDone: true }));
  // The guard watches this test process's descendants: the app and everything it starts
  guard = await startGuard({ rootPid: process.pid });
  app = await _electron.launch({ args: ['.'], cwd: desktopDir, env: { ...process.env, ...TEST_ENV, HL_USER_DATA: userData } });
  app.process().once('exit', () => {
    exited = true;
  });
  page = await app.firstWindow();
  await page.waitForURL(/^hollow:\/\/game\//, { timeout: 30_000 });
  // 8 seats keep the Watch game short enough to play to its end; voice volume 0 keeps the CPU free while lines are
  // skipped (the voice API itself is checked directly below).
  await page.evaluate(() => localStorage.setItem('hl-settings', JSON.stringify({ provider: 'mock', lang: 'en', players: 8, voice: 0 })));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.reload();
});

test.afterAll(async () => {
  await guard?.release();
  if (app && !exited) await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
  const summary = await guard?.stop();
  console.log(`test guard: ${JSON.stringify(summary)}`);
  expect(guardProblems(summary), 'no window of the app may come to the front or be shown un-minimized').toEqual([]);
});

const win = (fn, arg) => app.evaluate(({ BrowserWindow }, [src, a]) => {
  const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('hollow://game/'));
  return new Function('w', 'a', `return (${src})(w, a);`)(w, a);
}, [fn.toString(), arg]);

const pressKey = (keyCode) => win((w, k) => {
  w.webContents.sendInputEvent({ type: 'keyDown', keyCode: k });
  w.webContents.sendInputEvent({ type: 'keyUp', keyCode: k });
}, keyCode);

test.describe.configure({ mode: 'serial' });

test('the title screen renders in a window titled Hollow Lantern', async () => {
  await expect(page.locator('.title-screen2')).toBeVisible({ timeout: 30_000 });
  expect(await win((w) => w.getTitle())).toBe('Hollow Lantern');
  expect(await page.evaluate(() => typeof window.hollowShell)).toBe('undefined');
  expect(await page.evaluate(() => document.documentElement.dataset.lang)).toBe('en');
});

test('test window mode: the window is minimized, not focused, muted and not throttled; the page keeps running', async () => {
  const s = await win((w) => ({
    min: w.isMinimized(),
    focused: w.isFocused(),
    muted: w.webContents.isAudioMuted(),
    throttling: w.webContents.getBackgroundThrottling(),
    bounds: w.getBounds(),
    content: w.getContentBounds(),
    normal: w.getNormalBounds(),
    size: w.getContentSize(),
  }));
  // A screenshot works while minimized (capturePage draws the page, not the screen)
  const shot = await win(async (w) => { const img = await w.webContents.capturePage(); const sz = img.getSize(); return { ...sz, empty: img.isEmpty(), bytes: img.toPNG().length }; });
  const p = await page.evaluate(() => new Promise((r) => {
    let n = 0;
    const t0 = performance.now();
    const tick = () => (++n < 30 ? requestAnimationFrame(tick) : r({ frames: n, ms: performance.now() - t0, vis: document.visibilityState, w: innerWidth, h: innerHeight }));
    requestAnimationFrame(tick);
  }).then(async (raf) => { const t1 = performance.now(); for (let i = 0; i < 20; i++) await new Promise((x) => setTimeout(x, 10)); return { ...raf, timers20x10ms: performance.now() - t1 }; }));
  const msg = JSON.stringify({ s, p, shot });
  expect(s.min, msg).toBe(true);
  expect(s.focused, msg).toBe(false);
  expect(s.muted, msg).toBe(true);
  expect(s.throttling, msg).toBe(false);
  expect(p.vis, msg).toBe('visible');
  // Minimized, Chromium on Windows drew about 1 frame a second until --disable-frame-rate-limit (test-mode.js)
  expect(p.ms, msg).toBeLessThan(3_000);
  expect(p.timers20x10ms, msg).toBeLessThan(2_000);
  // The screenshot is the whole 16:9 page (in device pixels)
  expect(shot.empty, msg).toBe(false);
  expect(Math.abs(shot.height - (shot.width * 9) / 16), msg).toBeLessThanOrEqual(2);
  expect(Math.round(shot.width / p.w * 100) / 100, msg).toBeGreaterThanOrEqual(1);
});

test('the game page gets the desktop bridge: "Desktop" footer, and the AI line and Options open Settings', async () => {
  expect(await page.evaluate(() => ({ d: window.hollowDesktop?.isDesktop, v: window.hollowDesktop?.version, keys: Object.keys(window.hollowDesktop || {}).sort() })))
    .toEqual({ d: true, v: '0.1.0', keys: ['isDesktop', 'openSettings', 'version'] });
  await expect(page.locator('.t-foot .t-ver')).toHaveText('Version 0.1 \u00b7 Desktop');
  const settingsOpen = () => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter((x) => {
      // A window being closed may still be listed with its webContents already destroyed
      try {
        return !x.isDestroyed() && !x.webContents.isDestroyed() && x.webContents.getURL().startsWith('hollow://shell/settings.html');
      } catch {
        return false;
      }
    }).length);
  const closeSettings = () => app.evaluate(({ BrowserWindow }) => {
    for (const x of BrowserWindow.getAllWindows()) if (!x.isDestroyed() && x.webContents.getURL().startsWith('hollow://shell/')) x.close();
  });
  await expect(page.locator('.t-foot .t-ai')).toHaveAttribute('title', 'Click to enter or change the API keys');
  await page.locator('.t-foot .t-ai').click();
  await expect.poll(settingsOpen, { timeout: 10_000 }).toBe(1);
  await closeSettings();
  await expect.poll(settingsOpen, { timeout: 10_000 }).toBe(0);
  await page.locator('.t-item').nth(3).click(); // Options
  await page.locator('.m-tab', { hasText: 'Game' }).click();
  await page.getByRole('button', { name: 'API keys\u2026' }).click();
  await expect.poll(settingsOpen, { timeout: 10_000 }).toBe(1);
  await closeSettings();
  await expect.poll(settingsOpen, { timeout: 10_000 }).toBe(0);
  await page.keyboard.press('Escape');
});

test('voices through hollow://game: status, warm, a Vesper line as WAV, the player gets 204; Options shows Voices', async () => {
  test.setTimeout(90_000);
  const r = await page.evaluate(async () => {
    const post = (b) => fetch('api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const status = await (await fetch('api/status')).json();
    const warm = await post({ warm: true });
    const line = await post({ who: 'vesper', text: 'Strange... I feel I have stood on this bridge before.' });
    const wav = new Uint8Array(await line.arrayBuffer());
    const player = await post({ who: 'player', text: 'hello' });
    return {
      voice: status.voice,
      warm: warm.status,
      line: line.status,
      type: line.headers.get('content-type'),
      ms: line.headers.get('x-voice-ms'),
      bytes: wav.length,
      riff: String.fromCharCode(...wav.slice(0, 4)),
      player: player.status,
    };
  });
  expect(r.voice).toBe(true);
  expect(r.warm).toBe(204);
  expect(r.line).toBe(200);
  expect(r.type).toBe('audio/wav');
  expect(r.ms).toMatch(/^\d+$/);
  expect(r.bytes).toBeGreaterThan(44);
  expect(r.riff).toBe('RIFF');
  expect(r.player).toBe(204);
  await page.locator('.t-item').nth(3).click(); // Options
  await page.locator('.m-tab', { hasText: 'Sound' }).click();
  await expect(page.locator('.o-row', { hasText: 'Voices' }).locator('input.o-range')).toHaveCount(1);
  await page.keyboard.press('Escape');
});

test('overlapping voice requests through hollow://game all succeed (no reset socket while a clip is made)', async () => {
  // Before game-ui moved the voices into a worker thread (NOTES item 13), each clip blocked the game server's event
  // loop for seconds, and the proxy's reused keep-alive sockets were reset (ECONNRESET, the page got 502). The proxy
  // still opens a new connection per request (loopback-fetch.js); this test guards that request path.
  test.setTimeout(150_000);
  const statuses = await page.evaluate(async () => {
    const long = (tag) => `Line ${tag}. The lantern burns low tonight, and every mask in this hall hides a story of its own. We should be careful who we trust before the night comes again.`;
    const post = (text) => fetch('api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ who: 'fen', text }) })
      .then(async (r) => (await r.arrayBuffer(), r.status));
    const tag = Date.now();
    // Sockets that have just gone idle (as during play): the proxy used to reuse them for the requests below
    await Promise.all([post(`Warm up ${tag}.`), fetch('api/status').then((r) => r.json())]);
    const a = post(long(`${tag} alpha`));
    await new Promise((r) => setTimeout(r, 50));
    const b = post(long(`${tag} bravo`));
    await new Promise((r) => setTimeout(r, 50));
    const c = post(`Short line ${tag} charlie.`);
    return Promise.all([a, b, c]);
  });
  expect(statuses).toEqual([200, 200, 200]);
});

test('a voice line the page drops through hollow://game is not made (the abort reaches the game server)', async () => {
  // Electron's protocol.handle never aborts its Request's signal; request-aborts.js passes the page's abort on.
  // Lines A, B, C are asked in order and B is dropped at once: C must end about C's own time after A, not B's too.
  // The same rule as game-ui/tools/voice-server-check.mjs check 3.
  test.setTimeout(120_000);
  const r = await page.evaluate(async () => {
    const tag = Date.now();
    const long = (s) => `${s} ${tag}. The engines hum, the corridors are cold, and every voice on this deck sounds a little too calm tonight.`;
    const post = (who, text, signal) => fetch('api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ who, text }), signal });
    const t0 = performance.now();
    const timed = (who, text) => post(who, text).then(async (res) => (await res.arrayBuffer(), { at: performance.now() - t0, ms: Number(res.headers.get('x-voice-ms')) }));
    const a = timed('rue', long('First of three'));
    await new Promise((x) => setTimeout(x, 20));
    const ctrl = new AbortController();
    const b = post('bram', long('Second of three, which nobody wants'), ctrl.signal).then(() => 'answered', (e) => e.name);
    await new Promise((x) => setTimeout(x, 20));
    const c = timed('juno', long('Third of three'));
    await new Promise((x) => setTimeout(x, 50));
    ctrl.abort();
    const [ra, rb, rc] = await Promise.all([a, b, c]);
    return { aAt: ra.at, aMs: ra.ms, b: rb, cAt: rc.at, cMs: rc.ms };
  });
  expect(r.b).toBe('AbortError');
  const slack = r.cAt - r.aAt - r.cMs;
  expect(slack, JSON.stringify(r)).toBeLessThan(Math.min(r.aMs, r.cMs) * 0.6);
});
test('the content area is 16:9 and at least 960x540', async () => {
  // Minimized (the test window mode), Windows reports 0x0 content bounds; the page still has the window's content
  // size (zoom is locked at 1), and the normal (restored) frame bounds hold it plus the frame.
  const state = await win((w) => ({ content: w.getContentBounds(), normal: w.getNormalBounds(), min: w.isMinimized(), vis: w.isVisible(), fs: w.isFullScreen() }));
  const v = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const b = state.min ? v : state.content;
  const msg = JSON.stringify({ ...state, viewport: v });
  expect(b.width, msg).toBeGreaterThanOrEqual(960);
  expect(Math.abs(b.height - (b.width * 9) / 16), msg).toBeLessThanOrEqual(1);
  expect(v, msg).toEqual({ width: b.width, height: b.height });
  // The restored frame is the content plus the frame (a few pixels at the sides, the title bar on top)
  expect(state.normal.width - b.width, msg).toBeGreaterThanOrEqual(0);
  expect(state.normal.width - b.width, msg).toBeLessThan(40);
  expect(state.normal.height - b.height, msg).toBeGreaterThanOrEqual(0);
  expect(state.normal.height - b.height, msg).toBeLessThan(80);
});

test('F11 toggles fullscreen', async () => {
  await pressKey('F11');
  await expect.poll(() => win((w) => w.isFullScreen()), { timeout: 5_000 }).toBe(true);
  // Long enough for the guard (100 ms ticks) to see the window if fullscreen brought it up
  await page.waitForTimeout(600);
  await pressKey('F11');
  await expect.poll(() => win((w) => w.isFullScreen()), { timeout: 5_000 }).toBe(false);
});

const settingsPage = async () => {
  await expect.poll(() => app.windows().some((p) => p.url().startsWith('hollow://shell/settings.html')), { timeout: 10_000 }).toBe(true);
  const p = app.windows().find((x) => x.url().startsWith('hollow://shell/settings.html'));
  await expect(p.locator('#form')).toBeVisible({ timeout: 10_000 });
  return p;
};
const settingsGone = () => expect.poll(() => app.windows().filter((p) => p.url().startsWith('hollow://shell/settings.html')).length, { timeout: 10_000 }).toBe(0);
const ctrlComma = () => win((w) => {
  w.webContents.sendInputEvent({ type: 'keyDown', keyCode: ',', modifiers: ['control'] });
  w.webContents.sendInputEvent({ type: 'keyUp', keyCode: ',', modifiers: ['control'] });
});

test('Ctrl+Comma on the title: three key fields with their fixed models, no model or logs option, no game note', async () => {
  await ctrlComma();
  const s = await settingsPage();
  // Test window mode: the Settings window is minimized and not focused too
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .filter((x) => x.webContents.getURL().startsWith('hollow://shell/settings.html'))
    .map((x) => ({ min: x.isMinimized(), focused: x.isFocused(), muted: x.webContents.isAudioMuted(), throttling: x.webContents.getBackgroundThrottling() }))))
    .toEqual([{ min: true, focused: false, muted: true, throttling: false }]);
  await expect(s.locator('input[type=password]')).toHaveCount(3);
  await expect(s.locator('.provider h2')).toHaveText(['Anthropic (Claude Haiku 5.5)', 'DeepSeek (DeepSeek Flash)', 'OpenAI (GPT-6 Luna)']);
  await expect(s.locator('input[type=radio], input[type=checkbox], input[type=text], select')).toHaveCount(0);
  await expect(s.getByRole('button', { name: 'Test key' })).toHaveCount(1);
  await expect(s.locator('#gameWarning')).toBeHidden();
  await s.locator('#cancel').click();
  await settingsGone();
});

test('Watch starts a Mock game and dialogue appears', async () => {
  await page.locator('.t-item').nth(2).click(); // Continue, New Game, Watch, Options, Exit
  await expect(page).toHaveURL(/#[A-Za-z0-9_-]+$/, { timeout: 15_000 });
  await expect.poll(() => page.locator('#dialogue').innerText(), { timeout: 30_000 }).not.toBe('');
});

test('Ctrl+Comma during the game: Settings shows the note; Cancel returns to the same game, still running', async () => {
  const before = page.url();
  await ctrlComma();
  const s = await settingsPage();
  await expect(s.locator('#gameWarning')).toBeVisible();
  await expect(s.locator('#gameWarning')).toContainText('Cancel keeps it');
  await s.locator('#cancel').click();
  await settingsGone();
  expect(page.url()).toBe(before);
  const id = before.split('#')[1];
  const g = await page.evaluate(async (gid) => (await (await fetch(`/api/games/${gid}`)).json()).game, id);
  expect(g.id).toBe(id);
  expect(!(g.done && !g.waiting)).toBe(true);
});

test('the Watch game plays to its end (Ctrl held); the post-game review opens with every role and its three tabs', async () => {
  test.setTimeout(300_000);
  // The review's files are served
  for (const p of ['js/review.js', 'js/lies.js', 'css/review.css']) {
    expect(await page.evaluate(async (u) => (await fetch(u)).status, p), p).toBe(200);
  }
  const id = page.url().split('#')[1];
  const finals = [];
  const onReq = (req) => /\/api\/games\/[^/?]+\?.*final=1/.test(req.url()) && finals.push(req.url());
  page.on('request', onReq);
  await page.keyboard.down('Control'); // hold Ctrl: the game skips through its lines
  try {
    await expect(page.locator('.end-menu .btn.review')).toBeVisible({ timeout: 280_000 });
  } finally {
    await page.keyboard.up('Control');
    page.off('request', onReq);
  }
  expect(finals.length).toBeGreaterThan(0);
  const g = await page.evaluate(async (gid) => (await (await fetch(`api/games/${gid}?final=1`)).json()).game, id);
  expect(g.done).toBe(true);
  expect(g.seats.length).toBe(8);
  expect(g.seats.every((s) => typeof s.role === 'string' && s.role)).toBe(true);

  const errorsBefore = consoleErrors.length;
  await page.locator('.end-menu .btn.review').click();
  await expect(page.locator('.m-review')).toBeVisible();
  await expect(page.locator('.m-review .rv-card')).toHaveCount(8);
  for (const i of [1, 2]) {
    await page.locator('.m-review .m-tab').nth(i).click();
    await expect(page.locator('.m-review .m-tab').nth(i)).toHaveClass(/\bon\b/);
  }
  await page.waitForTimeout(300);
  expect(consoleErrors.slice(errorsBefore)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.m-review')).toHaveCount(0);

  // Back to the title from the ending: the game is over, so Settings shows no in-game note
  await page.locator('.end-menu .btn.ghost').click();
  await expect(page.locator('.title-screen2')).toBeVisible({ timeout: 30_000 });
  await ctrlComma();
  const s = await settingsPage();
  await expect(s.locator('#gameWarning')).toBeHidden();
  await s.locator('#cancel').click();
  await settingsGone();
});
test('Exit on the title closes the app', async () => {
  // Back to the title through a reload of the bare URL (the game is then resumable, so Exit would ask:
  // a new page load without the hash has no game in progress).
  await page.evaluate(() => {
    history.replaceState(null, '', '/');
    location.reload();
  });
  await expect(page.locator('.title-screen2')).toBeVisible({ timeout: 30_000 });
  await guard.release(); // undo the Volume Mixer mute while the app's audio session still exists
  const exitCode = new Promise((r) => app.process().once('exit', (code) => r(code)));
  await page.locator('.t-item').nth(4).click();
  expect(await exitCode).toBe(0);
});
