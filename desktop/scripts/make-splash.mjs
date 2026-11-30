// Makes build/splash.bmp: the image the portable exe shows while it unpacks itself (electron-builder `portable.
// splashImage`, drawn by the NSIS BgImage plugin, which takes only .bmp). It renders a small HTML card (the game's
// bridge background, its Cinzel and Cormorant fonts) in a hidden Electron window, captures it and writes a 24-bit
// BMP (scripts/bmp.mjs). Runs in Electron (npm run splash). Skips when the file exists; pass --force to redo it.
// The text is English only: the language is not known before the app runs, and a language is never mixed.
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeBmp24 } from './bmp.mjs';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(desktopDir, 'build', 'splash.bmp');
const pub = path.resolve(desktopDir, '..', 'game-ui', 'public');
const W = 640;
const H = 360;

const b64 = (rel) => fs.readFileSync(path.join(pub, ...rel.split('/'))).toString('base64');

function html() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Cinzel; src: url(data:font/woff2;base64,${b64('assets/fonts/Cinzel.woff2')}) format('woff2'); }
@font-face { font-family: Cormorant; src: url(data:font/woff2;base64,${b64('assets/fonts/CormorantGaramond.woff2')}) format('woff2'); }
html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: #07061a; }
body { position: relative; font-family: Cormorant, serif; color: #efe6ff; }
.bg { position: absolute; inset: 0; background: url(data:image/webp;base64,${b64('assets/bg/bridge.webp')}) center / cover; }
.shade { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(7,6,26,.35) 0%, rgba(7,6,26,.55) 45%, rgba(7,6,26,.92) 100%); }
.frame { position: absolute; inset: 10px; border: 1px solid rgba(255,153,51,.45); }
h1 { position: absolute; left: 0; right: 0; top: 112px; margin: 0; text-align: center; font-family: Cinzel, serif;
  font-weight: 700; font-size: 50px; letter-spacing: 6px; color: #ffb35c; text-shadow: 0 0 18px rgba(255,140,40,.55), 0 2px 4px #000; }
.sub { position: absolute; left: 0; right: 0; top: 180px; text-align: center; font-size: 20px; font-style: italic; color: #d9c9ff; text-shadow: 0 1px 3px #000; }
.msg { position: absolute; left: 0; right: 0; bottom: 46px; text-align: center; font-size: 22px; text-shadow: 0 1px 3px #000; }
.note { position: absolute; left: 0; right: 0; bottom: 24px; text-align: center; font-size: 16px; color: #b9a9e0; text-shadow: 0 1px 3px #000; }
</style></head><body>
<div class="bg"></div><div class="shade"></div><div class="frame"></div>
<h1>HOLLOW LANTERN</h1>
<div class="sub">a masquerade among the stars</div>
<div class="msg">Unpacking the ship&hellip;</div>
<div class="note">This takes about a minute. The game opens by itself.</div>
</body></html>`;
}

async function make() {
  if (fs.existsSync(out) && !process.argv.includes('--force')) {
    console.log(`splash: ${out} exists; leaving it alone (--force to redo)`);
    return;
  }
  const win = new BrowserWindow({
    show: false,
    width: W,
    height: H,
    useContentSize: true,
    frame: false,
    paintWhenInitiallyHidden: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  await win.loadURL(`data:text/html;base64,${Buffer.from(html()).toString('base64')}`);
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)))');
  let img = await win.webContents.capturePage({ x: 0, y: 0, width: W, height: H });
  win.destroy();
  if (img.isEmpty()) throw new Error('splash: the capture is empty');
  const size = img.getSize();
  if (size.width !== W || size.height !== H) img = img.resize({ width: W, height: H, quality: 'best' });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, encodeBmp24(img.toBitmap(), W, H));
  console.log(`splash: wrote ${out} (${W}x${H}, 24-bit BMP)`);
}

app.whenReady()
  .then(make)
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => app.quit());
