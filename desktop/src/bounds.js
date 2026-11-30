// Window sizing. Pure. All sizes are content sizes in DIP (the window uses useContentSize).

export const MAX_CONTENT = Object.freeze({ width: 1600, height: 900 });
export const MIN_CONTENT = Object.freeze({ width: 960, height: 540 });

/** Largest 16:9 size within 85% of the work area, capped at 1600x900, never below 960x540. */
export function initialContentSize(workArea) {
  const byW = Math.floor(workArea.width * 0.85);
  const byH = Math.floor(((workArea.height * 0.85) * 16) / 9);
  // A multiple of 16 keeps width:height exactly 16:9 in whole pixels.
  const w = Math.floor(Math.min(MAX_CONTENT.width, byW, byH) / 16) * 16;
  if (w < MIN_CONTENT.width) return { ...MIN_CONTENT };
  return { width: w, height: (w / 16) * 9 };
}

function centered(workArea) {
  const { width, height } = initialContentSize(workArea);
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    width,
    height,
  };
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);

/** The title bar (top strip of the window) must overlap a work area enough to grab it. */
function reachable(b, workArea) {
  const strip = { x: b.x, y: b.y, width: b.width, height: 40 };
  const w = Math.min(strip.x + strip.width, workArea.x + workArea.width) - Math.max(strip.x, workArea.x);
  const h = Math.min(strip.y + strip.height, workArea.y + workArea.height) - Math.max(strip.y, workArea.y);
  return w >= 100 && h >= 20;
}

/**
 * @param {{ bounds?: {x,y,width,height}, maximized?: boolean, fullscreen?: boolean } | null} saved
 * @param {{ workArea: {x,y,width,height} }[]} displays
 * @param {{ workArea: {x,y,width,height} }} primary
 * @returns {{ bounds: {x,y,width,height}, maximized: boolean, fullscreen: boolean }}
 */
export function restoreBounds(saved, displays, primary) {
  const maximized = saved?.maximized === true;
  const fullscreen = saved?.fullscreen === true;
  const b = saved?.bounds;
  const valid = b && [b.x, b.y, b.width, b.height].every(num)
    && b.width >= MIN_CONTENT.width && b.height >= MIN_CONTENT.height;
  if (valid && (displays || []).some((d) => reachable(b, d.workArea))) {
    return { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, maximized, fullscreen };
  }
  return { bounds: centered(primary.workArea), maximized, fullscreen };
}
