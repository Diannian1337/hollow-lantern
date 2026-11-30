// The ending: who won, every mask removed, and the way back.
// The player wins only if they are alive at the end AND their side won (user, 2026-11-26). A player who
// died and did not (or could not) turn back time loses at once; the rest of the game is not played out,
// so there may be no winning side (g.winner null).
import { h, $, mount } from './dom.js';
import { S, isDead, nameOf } from './store.js';
import * as stage from './stage.js';
import * as dlg from './dialogue.js';
import { charImg } from './assets.js';
import { t, roleName, sys } from './i18n.js';
import { bus } from './bus.js';
import { sfx } from './audio.js';
import { canReview, openReview } from './review.js';

export function showEnding() {
  S.ended = true;
  const g = S.game;
  stage.setScene('end');
  dlg.hide();
  const me = g.seats.find((s) => s.isPlayer);
  const dead = !!me && !me.alive;
  const won = me ? !dead && me.team === g.winner : null;
  sfx(won === false ? 'lose' : 'win');
  const end = [...g.entries].reverse().find((e) => e.type === 'end');
  const human = g.winner === 'human';
  const final = g.rewind?.final; // 'shards' | 'accepted' when the player's death ended it
  const fallen = !g.winner;
  // Why a dead player lost: their death, and why it could not be undone
  const why = dead ? t(final === 'shards' ? 'end.whyShards' : final === 'accepted' ? 'end.whyAccepted' : 'end.whyDied') : null;
  mount($('#hud'), h('div.ending',
    fallen
      ? h('h1.wolf', t('end.fallen'))
      : h(`h1.${human ? 'human' : 'wolf'}`, t(human ? 'end.burns' : 'end.dark')),
    h('div.sub', fallen ? t(S.cold.has(me?.id) ? 'end.fallenCold' : 'end.fallenKilled') : t(human ? 'end.humanSub' : 'end.wolfSub')),
    won === null ? null : h(`div.verdict.${won ? 'win' : 'lose'}`, t(won ? 'end.victory' : 'end.defeat')),
    why ? h('div.why', why) : null,
    h(`div.reveal${g.seats.length > 10 ? '.two-rows' : ''}`, { style: g.seats.length > 10 ? { width: `${Math.ceil(g.seats.length / 2) * 150}px` } : {} }, g.seats.map((s, i) => {
      const dead = isDead(s.id) || !s.alive;
      return h(`div.rcard.${s.team === 'wolf' ? 'wolf' : 'human'}${dead ? '.dead' : ''}${s.isPlayer ? '.me' : ''}`, { style: { animationDelay: `${i * 0.08}s` } },
        dead ? h('div.fate', t(S.killed.has(s.id) ? 'end.killed' : 'end.cold')) : null,
        charImg(s.id),
        h('div.nm', s.isPlayer ? t('you') : nameOf(s.id)),
        h('div.rl', roleName(s.role, s.roleLabel || '?')));
    })),
    h('div.end-menu',
      // The post-game review (review.js): every role, every lie. Without the final truth, the Log as far as it goes
      canReview()
        ? h('button.btn.review', { onclick: () => openReview() }, t('end.review'))
        : h('button.btn', { onclick: () => bus.emit('open', 'log') }, t('end.truth')),
      h('button.btn.primary', { onclick: () => bus.emit('again') }, t('end.again')),
      h('button.btn.ghost', { onclick: () => bus.emit('quit') }, t('end.title'))),
    end ? h('div', { style: { display: 'none' } }, sys(end.text)) : null));
}
