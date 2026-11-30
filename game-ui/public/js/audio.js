// Sound hooks. Nothing ships yet: drop files into assets/sfx/ with these names and they play.
//   blip       a line of dialogue starts          challenge   CHALLENGE! cut-in
//   day        a new day begins                    death       someone is found dead
//   cold       someone is sent to the Cold         vote        a vote lands
//   claim      a role claim is presented           report      a night result
//   win / lose the ending                          click       a button
//   alarm      the opening: waking in the pod      static      the opening's last glitch
import { sfxURL } from './assets.js';
import { S } from './store.js';

const pool = new Map();
let last = { name: '', at: 0 };

export function sfx(name) {
  const url = sfxURL(name);
  if (!url) return;
  const vol = Number(S.settings.sound);
  if (!vol) return;
  const now = performance.now();
  if (last.name === name && now - last.at < 60) return;
  last = { name, at: now };
  try {
    let a = pool.get(name);
    if (!a) {
      a = new Audio(url);
      pool.set(name, a);
    }
    const p = a.cloneNode();
    p.volume = Math.min(1, Math.max(0, vol));
    p.play().catch(() => {});
  } catch {
    /* audio is optional */
  }
}
