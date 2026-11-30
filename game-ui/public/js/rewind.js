// Time rewind, the player's side (the rules are in server/timeline.js):
//   rewindTurn   the choice after the player's death: a moment to go back to, or let it end
//   rewindCut    the cut-in when time runs backward (the engine's 'rewind' entry)
//   shardsBadge  the time shards left, on the HUD next to Auto and Log
import { h, svg } from './dom.js';
import { S } from './store.js';
import { openModal } from './overlays.js';
import { lookupControls } from './hud.js';
import { show as showCut } from './cutins.js';
import { t } from './i18n.js';
import { sfx } from './audio.js';

const POINTS = ['discussion', 'challenge', 'chat1', 'chat2', 'night'];

// Day 1 has no challenges: its second checkpoint is the vote
export const pointName = (day, point) => t(`rw.pt.${point === 'challenge' && day === 1 ? 'vote' : point}`);

// The pocket watch on the Lantern-keeper's chest, its hands turned back
function watch(cls = '') {
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    const r1 = i % 3 ? 33 : 30;
    return `<path d="M${(50 + r1 * Math.sin(a)).toFixed(1)} ${(54 - r1 * Math.cos(a)).toFixed(1)} L${(50 + 37 * Math.sin(a)).toFixed(1)} ${(54 - 37 * Math.cos(a)).toFixed(1)}"/>`;
  }).join('');
  return svg('0 0 100 100', `
    <g fill="none" stroke="#e9dcc4" stroke-linecap="round">
      <path d="M44 8 C44 3 56 3 56 8 L56 13 L44 13 Z" fill="#1c1418" stroke-width="2.5"/>
      <path d="M50 2 L50 6" stroke-width="2.5"/>
      <circle cx="50" cy="54" r="41" fill="#1c1418" stroke-width="4"/>
      <circle cx="50" cy="54" r="41" stroke="#e8742a" stroke-width="1.2" opacity=".6"/>
      <g stroke-width="2" opacity=".8">${ticks}</g>
      <g class="hands"><path d="M50 54 L50 30" stroke-width="3.5"/><path d="M50 54 L66 62" stroke-width="2.5"/></g>
      <path class="arrow" d="M74 30 A34 34 0 0 0 26 30" stroke="#ff9a45" stroke-width="3" opacity=".9"/>
      <path class="arrow" d="M30 22 L25 31 L35 33" stroke="#ff9a45" stroke-width="3" opacity=".9" stroke-linejoin="round"/>
    </g>
    <circle cx="50" cy="54" r="3.5" fill="#ff9a45"/>`, `rw-watch${cls ? ' ' + cls : ''}`, 'meet');
}

// The shards as pips: `spend` of them (the last ones) light up as about to be spent
function pips(total, left, spend = 0) {
  return h('div.rw-pips', Array.from({ length: total }, (_, i) => h(`i${i >= left ? '.gone' : i >= left - spend ? '.spend' : ''}`)));
}

// ───────────── the choice ─────────────

// Resolves once the server has taken the choice
export function rewindTurn(w, submit) {
  const rw = S.game.rewind || {};
  const total = rw.max || 20;
  const can = new Map(w.options.map((o) => [o.n, o]));
  const points = w.points || w.options;
  return new Promise((resolve) => {
    let sel = w.options[0]?.n ?? null; // the nearest moment
    let armed = false;                 // "Let it end" asks once more
    let busy = false;
    const strip = h('div.rw-strip');
    const shardsRow = h('div.rw-shards');
    const summary = h('div.rw-summary');
    const go = h('button.btn.primary', { onclick: (e) => { e.stopPropagation(); choose({ checkpoint: sel }); } }, t('rw.go'));
    const end = h('button.btn.ghost', { onclick: (e) => { e.stopPropagation(); if (!armed) { armed = true; render(); return; } choose({ accept: true }); } });

    function render() {
      const days = [...new Set(points.map((p) => p.day))];
      strip.replaceChildren(...days.map((d) => h('div.rw-day',
        h('div.rw-dh', t('day', { n: d })),
        POINTS.map((pt) => {
          const p = points.find((x) => x.day === d && x.point === pt);
          if (!p) return h('div.rw-pt.none');
          const ok = can.has(p.n);
          return h(`button.rw-pt${ok ? '' : '.dear'}${sel === p.n ? '.sel' : ''}`, {
            disabled: !ok,
            title: ok ? '' : t('rw.tooDear'),
            onclick: (e) => { e.stopPropagation(); sel = p.n; armed = false; render(); },
          }, h('span.nm', pointName(p.day, p.point)), h('span.c', t('rw.cost', { n: p.cost })));
        }))));
      const o = can.get(sel);
      shardsRow.replaceChildren(watch(), h('div',
        h('div.rw-count', t('rw.shards', { n: w.shards, max: total })),
        pips(total, w.shards, o ? o.cost : 0)));
      summary.textContent = o ? t('rw.summary', { day: o.day, point: pointName(o.day, o.point), cost: o.cost, left: w.shards - o.cost }) : '';
      go.disabled = !o || busy;
      end.disabled = busy;
      end.textContent = t(armed ? 'rw.endSure' : 'rw.end');
      end.classList.toggle('danger', armed);
      end.classList.toggle('ghost', !armed);
    }

    async function choose(body) {
      if (busy) return;
      busy = true;
      render();
      const accepted = await submit(body);
      busy = false;
      if (accepted) {
        close();
        resolve();
      } else render();
    }

    const panel = h('div.modal.panel.rw-panel',
      h('h2', t('rw.title')),
      h('p.sub', t(w.cause === 'cold' ? 'rw.diedCold' : 'rw.diedKilled')),
      shardsRow,
      h('p.rw-how', t('rw.how')),
      strip,
      summary,
      h('p.rw-note', t('rw.memory')),
      h('div.foot', end, go));
    const close = openModal(panel, { dismiss: false, around: lookupControls() });
    sfx('lose');
    render();
  });
}

// ───────────── the cut-in ─────────────

export async function rewindCut(e) {
  sfx('rewind');
  await showCut(() => h('div.cut.rewind-cut',
    h('div.rw-rings', h('i'), h('i'), h('i')),
    watch('spin'),
    h('h1', t('rw.cutTitle')),
    h('div.rw-to', t('rw.cutTo', { day: e.day, point: pointName(e.day, e.point) })),
    h('p', t('rw.cutNote', { cost: e.cost, left: e.shards }))), { ms: 3400, min: 1200 });
}

// ───────────── the HUD ─────────────

export function shardsBadge() {
  const rw = S.game?.rewind;
  if (!rw) return null;
  return h(`div.vn-shards${rw.shards <= 3 ? '.low' : ''}`, { title: t('hud.shardsTip') }, watch(), h('b', String(rw.shards)), h('span', t('hud.shards')));
}
