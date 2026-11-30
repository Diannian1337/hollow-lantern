// The automated part of the release test (README "Release test") on the portable exe, the way a judge starts it,
// but in the test window mode: HL_TEST_WINDOW=minimized (every window minimized, never focused, muted) and the guard
// (test-guard.ps1: the Volume Mixer mute, and a record of any window of the app that came to the front).
//   node scripts/release-test.mjs [--exe <portable.exe>] [--runs A,D,Q]
// Runs (each a cold start with a new throwaway user-data folder, deleted afterwards; each ends with row e):
//   A: a (first launch, first-run Settings, Play offline), b (play), n (voices on), o (English New Game voiced),
//      r (post-game review, zh then en), s (voice log lines)
//   D: d (a second launch 10 s after the first)
//   Q: q (GAME_UI_VOICE=0)
// Mock games only: every ANTHROPIC_*, DEEPSEEK_* and OPENAI_* variable is removed, no key is typed. The app is driven
// over the Chrome DevTools Protocol (--remote-debugging-port; the package's fuses turn --inspect off).
// It refuses to start while a Hollow Lantern process is running (that could be the owner's game).
import { chromium } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGuard, guardProblems, TEST_ENV } from './test-guard.mjs';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const exe = path.resolve(arg('exe', path.join(desktopDir, 'dist', `HollowLantern-${pkg.version}-portable.exe`)));
const runs = arg('runs', 'A,D,Q').split(',').map((s) => s.trim().toUpperCase());
const PORT = 9333;
const CJK = /[\u3400-\u9fff\uff00-\uffef]/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const row = (id, pass, detail, times = '') => {
  results.push({ id, pass, detail, times });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id}: ${detail}${times ? ` [${times}]` : ''}`);
};

function ps(cmd) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' }).trim();
}
const appProcesses = () => {
  const out = ps("Get-CimInstance Win32_Process -Filter \"Name='Hollow Lantern.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }");
  return out ? out.split(/\r?\n/).map((l) => ({ pid: Number(l.split('\t')[0]), cmd: l.split('\t')[1] || '' })) : [];
};
const unpackDirs = () => {
  const tmp = os.tmpdir();
  return fs.readdirSync(tmp).filter((n) => /^ns.*\.tmp$/i.test(n) && fs.existsSync(path.join(tmp, n, 'app'))).sort();
};

function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(ANTHROPIC|DEEPSEEK|OPENAI)_/i.test(k) && !/^HL_/.test(k) && k !== 'GAME_UI_VOICE') env[k] = v;
  return { ...env, ...TEST_ENV, ...extra };
}

/** Starts the portable exe; resolves with the launcher process and timing helpers. */
function launch(userData, { debug = true, extraEnv = {} } = {}) {
  const t0 = Date.now();
  // The launcher (electron-builder's NSIS portable stub, not the shell) cannot see HL_TEST_WINDOW, and its own
  // installer window took the foreground at every launch. launch-background.ps1 starts it minimized and inactive
  // with the foreground locked for the first 20 s; its exit code is the launcher's. Players double-click as before.
  const helper = path.join(desktopDir, 'scripts', 'launch-background.ps1');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Exe', exe];
  if (debug) args.push('-ArgList', `--remote-debugging-port=${PORT}`);
  const child = spawn('powershell.exe', args, { env: cleanEnv({ HL_USER_DATA: userData, ...extraEnv }), stdio: 'ignore', windowsHide: true });
  const exit = new Promise((r) => child.once('exit', (code) => r({ code, at: Date.now() })));
  // When "game server ready" first shows in desktop.log, counted from the launch
  const ready = { at: null };
  const timer = setInterval(() => {
    if (ready.at === null && /game server ready/.test(readLog(userData))) ready.at = Date.now() - t0;
    if (ready.at !== null || child.exitCode !== null) clearInterval(timer);
  }, 100);
  return { child, t0, exit, ready };
}

const logFile = (userData) => path.join(userData, 'logs', 'desktop.log');
const readLog = (userData) => {
  try {
    return fs.readFileSync(logFile(userData), 'utf8');
  } catch {
    return '';
  }
};
async function waitFor(fn, { timeout = 60_000, every = 100 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

async function connect() {
  // Connect once the game page has loaded (a page attached while still blank was not always reported under its URL)
  await waitFor(async () => {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      return list.some((t) => t.type === 'page' && String(t.url).startsWith('hollow://game/'));
    } catch {
      return false;
    }
  }, { timeout: 90_000, every: 200 });
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  const errors = [];
  const watch = (p) => {
    p.on('console', (m) => m.type() === 'error' && errors.push(`${p.url()}: ${m.text()}`));
    p.on('pageerror', (e) => errors.push(`${p.url()}: ${e}`));
  };
  ctx.pages().forEach(watch);
  ctx.on('page', watch);
  const find = (prefix) => waitFor(() => ctx.pages().find((p) => p.url().startsWith(prefix)), { timeout: 60_000 });
  return { browser, ctx, errors, find };
}

/** Exit on the title (row e): the launcher ends, the log says so, no process or unpack folder is left. */
async function quitAndCheck(name, page, run, userData, dirsBefore, guard) {
  await page.evaluate(() => {
    history.replaceState(null, '', '/');
    location.reload();
  });
  await page.locator('.title-screen2').waitFor({ state: 'visible', timeout: 30_000 });
  await guard.release(); // undo the Volume Mixer mute while the app's sessions still exist
  const t = Date.now();
  await page.locator('.t-item').nth(4).click();
  const ex = await Promise.race([run.exit, sleep(30_000).then(() => null)]);
  await sleep(1500);
  const log = readLog(userData);
  const left = appProcesses();
  const newDirs = unpackDirs().filter((d) => !dirsBefore.includes(d));
  const ok = !!ex && ex.code === 0 && /game server stopped; quitting/.test(log) && left.length === 0 && newDirs.length === 0;
  row(`e (${name})`, ok, `launcher exit code ${ex ? ex.code : 'none in 30 s'}; "game server stopped; quitting" ${/game server stopped; quitting/.test(log) ? 'logged' : 'MISSING'}; Hollow Lantern processes left: ${left.length}; unpack folders left: ${newDirs.length}`, ex ? `${secs(ex.at - t)} after Exit` : '');
}

const status = (page) => page.evaluate(async () => (await fetch('api/status')).json());
const setSettings = async (page, s) => {
  await page.evaluate((v) => localStorage.setItem('hl-settings', JSON.stringify(v)), s);
  await page.reload();
  await page.locator('.title-screen2').waitFor({ state: 'visible', timeout: 30_000 });
};
const muteSwitchCount = () => appProcesses().filter((p) => /--mute-audio/.test(p.cmd)).length;

async function playToEnd(page, lang) {
  const t = Date.now();
  const finals = [];
  const onReq = (req) => /\/api\/games\/[^/?]+\?.*final=1/.test(req.url()) && finals.push(req.url());
  page.on('request', onReq);
  await page.locator('.t-item').nth(2).click(); // Watch
  await page.keyboard.down('Control');
  try {
    await page.locator('.end-menu .btn.review').waitFor({ state: 'visible', timeout: 280_000 });
  } finally {
    await page.keyboard.up('Control');
    page.off('request', onReq);
  }
  const ms = Date.now() - t;
  const id = page.url().split('#')[1];
  const g = await page.evaluate(async (gid) => (await (await fetch(`api/games/${gid}?final=1`)).json()).game, id);
  await page.locator('.end-menu .btn.review').click();
  await page.locator('.m-review').waitFor({ state: 'visible' });
  const cards = await page.locator('.m-review .rv-card').count();
  const tabs = [];
  for (const i of [1, 2]) {
    await page.locator('.m-review .m-tab').nth(i).click();
    tabs.push((await page.locator('.m-review .m-tab').nth(i).getAttribute('class')).includes('on') && (await page.locator('.m-review').innerText()).trim().length > 0);
  }
  const text = await page.locator('.m-review').innerText();
  await page.keyboard.press('Escape');
  await page.locator('.end-menu .btn.ghost').click();
  await page.locator('.title-screen2').waitFor({ state: 'visible', timeout: 30_000 });
  return { ms, finals: finals.length, seats: g.seats.length, roles: g.seats.every((s) => typeof s.role === 'string' && s.role), cards, tabs, cjk: CJK.test(text), lang };
}

async function runA(guard) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-rt-A-'));
  const dirsBefore = unpackDirs();
  const run = launch(userData);
  try {
    const { browser, errors, find } = await connect();
    // a: first launch, first-run Settings opens by itself (minimized), Play offline closes it
    const settings = await find('hollow://shell/settings.html');
    const game = await find('hollow://game/');
    await settings.locator('#offline').waitFor({ state: 'visible', timeout: 30_000 });
    const settingsTitle = await settings.title();
    await game.locator('.title-screen2').waitFor({ state: 'visible', timeout: 60_000 });
    const tTitle = Date.now() - run.t0;
    await settings.locator('#offline').click();
    const closed = await waitFor(() => !browser.contexts()[0].pages().some((p) => p.url().startsWith('hollow://shell/settings.html')), { timeout: 10_000 });
    let log = readLog(userData);
    const gameDir = (log.match(/game-ui: (.+?); engine/) || [])[1] || '?';
    row('a', !!closed && /first run with no API key/.test(log) && /test window mode/.test(log) && /\\ns[^\\]*\.tmp\\app\\resources\\game/i.test(gameDir),
      `first-run Settings opened by itself (title "${settingsTitle}"; "first run with no API key" ${/first run with no API key/.test(log) ? 'logged' : 'MISSING'}), Play offline closed it: ${!!closed}; game from ${gameDir}; test window mode logged: ${/test window mode/.test(log)}`,
      `game server ready ${run.ready.at === null ? '?' : secs(run.ready.at)}, title ${secs(tTitle)}`);

    // b: play
    await setSettings(game, { provider: 'mock', lang: 'en', players: 8, voice: 0 });
    const titleText = await game.locator('.title-screen2').innerText();
    const st = await status(game);
    const prov = st.providers || {};
    const keyless = ['anthropic', 'deepseek', 'openai'].every((p) => prov[p] && prov[p].hasKey === false);
    const models = ['anthropic', 'deepseek', 'openai'].map((p) => prov[p]?.model).join(', ');
    await game.locator('.t-item').nth(2).click(); // Watch
    await game.waitForURL(/#[A-Za-z0-9_-]+$/, { timeout: 15_000 });
    const lines = new Set();
    await waitFor(async () => (await game.locator('#dialogue').innerText()).trim() !== '', { timeout: 30_000 });
    for (let i = 0; i < 12; i++) {
      lines.add((await game.locator('#dialogue').innerText()).trim());
      await game.locator('#dialogue').click({ force: true });
      await sleep(700);
    }
    await game.locator('.vn-corner.tr').click();
    await game.locator('.o-row', { hasText: 'Language' }).locator('.o-seg button', { hasText: '简体中文' }).click();
    const zh = await waitFor(() => game.evaluate(() => document.documentElement.dataset.lang === 'zh'), { timeout: 5_000 });
    await game.keyboard.press('Escape');
    log = readLog(userData);
    row('b', !CJK.test(titleText) && keyless && models === 'claude-haiku-5-5, deepseek-flash, gpt-6-luna' && st.voice === true && lines.size >= 10 && !!zh && !/ ERROR /.test(log) && errors.length === 0,
      `English title without Chinese: ${!CJK.test(titleText)}; /api/status no key for all three: ${keyless}, models ${models}, voice ${st.voice}; Mock Watch game: ${lines.size} different lines in 12 clicks; in-game Options → Language → 简体中文 switched the game: ${!!zh}; ERROR in desktop.log: ${/ ERROR /.test(log)}; console errors: ${errors.length}`);

    // n: voices on, through hollow://game
    row('n', st.voice === true, `/api/status through hollow://game: voice ${st.voice}`);

    // o: an English New Game is voiced (muted: the clips are made and played, nobody hears them)
    await game.addInitScript(() => {
      window.__plays = { calls: 0, resolved: 0, rejected: 0, srcs: [] };
      const orig = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function play(...a) {
        window.__plays.calls++;
        window.__plays.srcs.push(String(this.currentSrc || this.src).slice(0, 5));
        const p = orig.apply(this, a);
        Promise.resolve(p).then(() => window.__plays.resolved++, () => window.__plays.rejected++);
        return p;
      };
    });
    await setSettings(game, { provider: 'mock', lang: 'en', players: 8, voice: 1, sound: 1 });
    await game.locator('.t-item').nth(3).click(); // Options
    await game.locator('.m-tab', { hasText: 'Sound' }).click();
    const slider = await game.locator('.o-row', { hasText: 'Voices' }).locator('input.o-range').count();
    await game.keyboard.press('Escape');
    const voice = [];
    const onResp = async (r) => {
      if (!/\/api\/voice$/.test(r.url())) return;
      let body = '';
      try {
        body = r.request().postData() || '';
      } catch {}
      voice.push({ status: r.status(), type: r.headers()['content-type'] || '', warm: /"warm"/.test(body), at: Date.now() });
    };
    game.on('response', onResp);
    const errBefore = errors.length;
    const tNew = Date.now();
    await game.locator('.t-item').nth(1).click(); // New Game
    await waitFor(() => voice.filter((v) => !v.warm && v.status === 200).length >= 3, { timeout: 45_000, every: 500 });
    await sleep(3000);
    game.off('response', onResp);
    const plays = await game.evaluate(() => window.__plays);
    const clips = voice.filter((v) => !v.warm);
    const warm = voice.find((v) => v.warm);
    const firstClip = clips.find((v) => v.status === 200);
    const muteProcs = muteSwitchCount();
    row('o', slider === 1 && !!warm && warm.status === 204 && clips.length > 0 && clips.every((v) => v.status === 200 && v.type === 'audio/wav') && plays.calls > 0 && plays.resolved === plays.calls && errors.length === errBefore,
      `Options → Sound has the Voices slider: ${slider === 1}; warm ${warm ? warm.status : 'none'}; ${clips.length} clips, ${clips.filter((v) => v.status === 200 && v.type === 'audio/wav').length} of them 200 audio/wav; play() calls ${plays.calls} (${[...new Set(plays.srcs)].join(',')}), resolved ${plays.resolved}, rejected ${plays.rejected}; muted: ${muteProcs} app processes run with --mute-audio; new console errors ${errors.length - errBefore}`,
      firstClip ? `first clip ${secs(firstClip.at - tNew)} after New Game` : '');

    // r: the post-game review, zh then en
    await setSettings(game, { provider: 'mock', lang: 'zh', players: 8, voice: 0 });
    const errR = errors.length;
    const rz = await playToEnd(game, 'zh');
    await setSettings(game, { provider: 'mock', lang: 'en', players: 8, voice: 0 });
    const re = await playToEnd(game, 'en');
    const okR = (x) => x.finals > 0 && x.seats === 8 && x.roles && x.cards === 8 && x.tabs.every(Boolean);
    row('r', okR(rz) && okR(re) && !re.cjk && errors.length === errR,
      `zh: ${rz.finals} ?final=1, roles on ${rz.seats} seats ${rz.roles}, ${rz.cards} .rv-card, tabs ${rz.tabs}; en: ${re.finals} ?final=1, ${re.cards} .rv-card, tabs ${re.tabs}, Chinese in the English review: ${re.cjk}; console errors ${errors.length - errR}`,
      `to the end: ${secs(rz.ms)} (zh), ${secs(re.ms)} (en)`);

    // s: the voice log lines
    log = readLog(userData);
    const on = (log.match(/\[server\]\s+Voices: on[^\r\n]*/) || [])[0];
    const rd = (log.match(/\[server\]\s+Voices: Kokoro-82M ready in[^\r\n]*/) || [])[0];
    row('s', !!on && !!rd && !/could not load the model|voice worker/i.test(log), `${on || 'no "Voices: on"'}; ${rd || 'no "ready in"'}`);

    await quitAndCheck('A', game, run, userData, dirsBefore, guard);
    await browser.close().catch(() => {});
  } finally {
    await stopLeftovers(run);
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

async function runD(guard) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-rt-D-'));
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ version: 3, keysEnc: {}, firstRunDone: true }));
  const dirsBefore = unpackDirs();
  const run = launch(userData);
  try {
    await sleep(10_000);
    const second = launch(userData, { debug: false });
    const ex2 = await Promise.race([second.exit, sleep(90_000).then(() => null)]);
    const { browser, ctx } = await connect();
    const game = await waitFor(() => ctx.pages().find((p) => p.url().startsWith('hollow://game/')), { timeout: 60_000 });
    await game.locator('.title-screen2').waitFor({ state: 'visible', timeout: 60_000 });
    await sleep(2000);
    const log = readLog(userData);
    const readyLines = (log.match(/game server ready/g) || []).length;
    const windows = ctx.pages().filter((p) => p.url().startsWith('hollow://game/')).length;
    row('d', !!ex2 && ex2.code === 0 && readyLines === 1 && windows === 1 && !/ ERROR /.test(log),
      `second launcher ended by itself: ${ex2 ? `exit code ${ex2.code}` : 'no (90 s)'}; game windows ${windows}; "game server ready" lines ${readyLines}; "second launch: test window mode" logged: ${/second launch: test window mode/.test(log)}; ERROR in desktop.log: ${/ ERROR /.test(log)}`,
      `game server ready ${run.ready.at === null ? '?' : secs(run.ready.at)}${ex2 ? `; second launcher ended ${secs(ex2.at - second.t0)} after its start` : ''}`);
    await quitAndCheck('D', game, run, userData, dirsBefore, guard);
    await browser.close().catch(() => {});
  } finally {
    await stopLeftovers(run);
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

async function runQ(guard) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-rt-Q-'));
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ version: 3, keysEnc: {}, firstRunDone: true }));
  const dirsBefore = unpackDirs();
  const run = launch(userData, { extraEnv: { GAME_UI_VOICE: '0' } });
  try {
    const { browser, errors, find } = await connect();
    const game = await find('hollow://game/');
    await game.locator('.title-screen2').waitFor({ state: 'visible', timeout: 60_000 });
    const tTitle = Date.now() - run.t0;
    await setSettings(game, { provider: 'mock', lang: 'en', players: 8, voice: 1 });
    const st = await status(game);
    const asked = [];
    game.on('request', (r) => /\/api\/voice$/.test(r.url()) && asked.push(r.url()));
    await game.locator('.t-item').nth(3).click();
    await game.locator('.m-tab', { hasText: 'Sound' }).click();
    const slider = await game.locator('.o-row', { hasText: 'Voices' }).locator('input.o-range').count();
    const missing = await game.getByText('Character voices are not installed on this computer.').count();
    await game.keyboard.press('Escape');
    await game.locator('.t-item').nth(1).click(); // New Game
    const screens = new Set();
    const t = Date.now();
    while (Date.now() - t < 20_000) {
      const txt = (await game.locator('#dialogue').innerText().catch(() => '')).trim();
      if (txt) screens.add(txt);
      await game.mouse.click(800, 450).catch(() => {});
      await sleep(1500);
    }
    const log = readLog(userData);
    row('q', st.voice === false && asked.length === 0 && slider === 0 && missing > 0 && screens.size >= 3 && /Voices: off \(model or packages missing, or GAME_UI_VOICE=0\)/.test(log) && !/ ERROR /.test(log) && errors.length === 0,
      `/api/status voice ${st.voice}; voice requests ${asked.length}; Voices slider ${slider}; "not installed" note ${missing > 0}; English Mock New Game: ${screens.size} different lines in 20 s; "Voices: off" logged ${/Voices: off/.test(log)}; ERROR in desktop.log ${/ ERROR /.test(log)}; console errors ${errors.length}`,
      `game server ready ${run.ready.at === null ? '?' : secs(run.ready.at)}, title ${secs(tTitle)}`);
    await quitAndCheck('Q', game, run, userData, dirsBefore, guard);
    await browser.close().catch(() => {});
  } finally {
    await stopLeftovers(run);
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

/** If a run failed half-way: quit what it started (only processes started from this run's unpack folder). */
async function stopLeftovers(run) {
  if (run.child.exitCode !== null) return;
  for (const p of appProcesses()) {
    try {
      process.kill(p.pid);
    } catch {}
  }
  await Promise.race([run.exit, sleep(15_000)]);
}

async function main() {
  if (!fs.existsSync(exe)) throw new Error(`no portable exe at ${exe}`);
  if (appProcesses().length) throw new Error('a Hollow Lantern process is running; close it first (it may be the owner\'s game)');
  console.log(`release test on ${exe} (${fs.statSync(exe).size} bytes), runs ${runs.join(', ')}, HL_TEST_WINDOW=minimized`);
  // One guard for the whole run: everything this script starts is its descendant
  const guard = await startGuard({ rootPid: process.pid });
  const t0 = Date.now();
  try {
    for (const r of runs) {
      const g = { release: () => guard.release() };
      try {
        if (r === 'A') await runA(g);
        if (r === 'D') await runD(g);
        if (r === 'Q') await runQ(g);
      } catch (err) {
        row(`run ${r}`, false, `stopped: ${err?.stack || err}`);
      }
    }
  } finally {
    const summary = await guard.stop();
    const problems = guardProblems(summary);
    const muted = Array.isArray(summary?.audioSessionsMuted) ? summary.audioSessionsMuted.length : summary?.audioSessionsMuted ? 1 : 0;
    const unmuted = Array.isArray(summary?.audioSessionsUnmuted) ? summary.audioSessionsUnmuted.length : summary?.audioSessionsUnmuted ? 1 : 0;
    row('no window came to the front', problems.length === 0, problems.length ? problems.join('; ') : `the guard watched ${summary?.seconds} s (${summary?.ticks} checks, ${summary?.processesSeen} processes): no foreground window and no un-minimized window of the app or its launcher; Volume Mixer sessions muted ${muted}, unmuted again before quitting ${unmuted}`);
  }
  console.log(`\n${results.filter((r) => r.pass).length} of ${results.length} passed in ${secs(Date.now() - t0)}`);
  console.log(JSON.stringify(results, null, 2));
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
