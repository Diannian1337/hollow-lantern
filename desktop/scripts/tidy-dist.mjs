// Last step of `npm run dist` (design.md "Packaging"): the app ships as one portable exe, so dist/ keeps only
// that exe. Everything else goes: win-unpacked/ (electron-builder's unpacked app, already checked by verify-package;
// 2026-11-29: only the exe may remain), builder-debug.yml, the .icon-ico cache, and the installer, blockmap and zip
// of earlier builds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The file name of the one download. */
export const portableName = (version) => `HollowLantern-${version}-portable.exe`;

/**
 * The entries of dist/ to delete. Pure.
 * @param {string[]} entries  names in dist/
 * @param {string} version  package.json version
 */
export function distLeftovers(entries, version) {
  const keep = new Set([portableName(version)]);
  return entries.filter((n) => !keep.has(n));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dist = path.join(desktopDir, 'dist');
  const { version } = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
  if (!fs.existsSync(path.join(dist, portableName(version)))) {
    console.error(`tidy: dist/${portableName(version)} is missing; nothing removed`);
    process.exit(1);
  }
  for (const name of distLeftovers(fs.readdirSync(dist), version)) {
    fs.rmSync(path.join(dist, name), { recursive: true, force: true });
    console.log(`tidy: removed dist/${name}`);
  }
  const size = fs.statSync(path.join(dist, portableName(version))).size;
  console.log(`tidy: dist/ holds only ${portableName(version)} (${(size / 1048576).toFixed(1)} MB)`);
}
