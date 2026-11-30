// Makes build/icon.png (512x512) from the Lantern-keeper's portrait: the hood with the glowing eyes, on the game's
// dark background. Runs in Electron for nativeImage (npm run icon). Skips when build/icon.png already exists, so a
// designed icon can replace it.
import { app, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(desktopDir, 'build', 'icon.png');
const src = path.resolve(desktopDir, '..', 'art', 'portraits_v1', 'player.png');
const SIZE = 512;
const BG = [0x07, 0x06, 0x1a]; // #07061a, the window background

function make() {
  if (fs.existsSync(out)) {
    console.log(`icon: ${out} exists; leaving it alone`);
    return;
  }
  const img = nativeImage.createFromPath(src);
  if (img.isEmpty()) throw new Error(`icon: cannot read ${src}`);
  const { width, height } = img.getSize();
  // The hood sits in the top middle of the 2:3 portrait: a square of 5/8 of the width from the top.
  const side = Math.round(width * 0.625);
  const crop = img.crop({ x: Math.round((width - side) / 2), y: Math.round(height * 0.01), width: side, height: side });
  const small = crop.resize({ width: SIZE, height: SIZE, quality: 'best' });
  const px = Buffer.from(small.toBitmap()); // BGRA
  for (let i = 0; i < px.length; i += 4) {
    const [b, g, r, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
    // Transparent or paper-white background -> the game's dark background.
    const white = r > 236 && g > 236 && b > 236;
    const alpha = white ? 0 : a / 255;
    px[i] = Math.round(b * alpha + BG[2] * (1 - alpha));
    px[i + 1] = Math.round(g * alpha + BG[1] * (1 - alpha));
    px[i + 2] = Math.round(r * alpha + BG[0] * (1 - alpha));
    px[i + 3] = 255;
  }
  const icon = nativeImage.createFromBitmap(px, { width: SIZE, height: SIZE });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, icon.toPNG());
  console.log(`icon: wrote ${out} (${SIZE}x${SIZE})`);
}

try {
  make();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
app.quit();
