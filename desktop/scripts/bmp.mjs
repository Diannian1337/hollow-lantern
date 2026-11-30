// A minimal 24-bit Windows bitmap writer. The portable exe's splash (NSIS BgImage plugin) needs a plain .bmp, and
// Electron's nativeImage cannot write one, so make-splash.mjs encodes its pixels here. Pure: no electron import.

/**
 * Encodes BGRA pixels (top row first, as nativeImage.toBitmap() returns them on Windows) as an uncompressed
 * 24-bit BMP (BITMAPINFOHEADER, bottom-up rows padded to 4 bytes). Alpha is dropped.
 * @param {Uint8Array} bgra width * height * 4 bytes
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
export function encodeBmp24(bgra, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`bmp: bad size ${width}x${height}`);
  }
  if (bgra.length !== width * height * 4) {
    throw new Error(`bmp: expected ${width * height * 4} bytes of BGRA, got ${bgra.length}`);
  }
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const imageSize = rowSize * height;
  const out = Buffer.alloc(54 + imageSize);
  // BITMAPFILEHEADER
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10); // pixel data offset
  // BITMAPINFOHEADER
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22); // positive: bottom-up
  out.writeUInt16LE(1, 26); // planes
  out.writeUInt16LE(24, 28); // bits per pixel
  out.writeUInt32LE(0, 30); // BI_RGB
  out.writeUInt32LE(imageSize, 34);
  out.writeInt32LE(2835, 38); // 72 dpi
  out.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 4;
    let dst = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const i = src + x * 4;
      out[dst++] = bgra[i];
      out[dst++] = bgra[i + 1];
      out[dst++] = bgra[i + 2];
    }
  }
  return out;
}
