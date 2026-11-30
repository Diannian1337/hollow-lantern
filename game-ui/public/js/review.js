// The post-game review (user, 2026-11-28): once the game is over and the whole truth has arrived (the
// director asks for it with ?final=1), every mask comes off. Opened from the ending screen.
//   Unmasked   every character: true role, fate, what they claimed (true or a lie), lies told, the secret plan
//   Lies       every fake claim and false result in the order they were told, with what the liar was thinking
//   Full log   the whole truth, every claim marked true or a lie (menus.logRows)
// Lies are judged in lies.js. A timeline the player undid by turning back time is reviewed too, apart.
import { h } from './dom.js';
import { S, nameOf, isMe } from './store.js';
import { charImg } from './assets.js';
import { t, roleName, titleOf } from './i18n.js';
import { claimLine } from './stage.js';
import { openMenu, logRows, nameTag } from './menus.js';
import { claimLines, lieStats, verdictLines } from './lies.js';

// The review needs every role: only the final truth has them
export const canReview = () => !!(S.game?.truth && S.game.seats?.length && S.game.seats.every((s) => s.role));

const seatOf = (id) => S.game.seats.find((s) => s.id === id);

// The engine's secret plans (engine.js PLAN_LABEL, sent as "fake-claim Engineer on Day 1") in the chosen language
const PLANS = [[/^fake-claim Engineer/, 'engineer'], [/^fake-claim Doctor/, 'doctor'], [/^act like a Wolf/, 'decoy'],
  [/^lie low/, 'lurk'], [/^pose as the Stay-behind/, 'staybehind'], [/^claim Engineer \(real\)/, 'reveal']];
function planText(plan) {
  if (!plan) return '';
  const hit = PLANS.find(([re]) => re.test(plan));
  if (!hit) return '';
  const day = /on Day (\d+)/.exec(plan)?.[1];
  return t(`rv.plan.${hit[1]}`) + (day ? t('rv.planDay', { d: day }) : '');
}

function fateOf(g, id) {
  const cold = g.entries.find((e) => e.type === 'vote_result' && e.target === id);
  if (cold) return ['cold', t('rv.fateCold', { d: cold.day })];
  const dead = g.entries.find((e) => e.type === 'death' && e.target === id);
  if (dead) return ['killed', t('rv.fateKilled', { d: dead.day - 1 })];
  return ['alive', t('rv.fateAlive')];
}

function roleTag(s) {
  return h(`span.rv-role.${s.team === 'wolf' ? 'wolf' : 'human'}`, roleName(s.role, s.roleLabel || s.role));
}

// The claim lines of the final timeline and of every undone one
function collect() {
  const g = S.game;
  const now = claimLines(g.entries, g.seats);
  const past = (g.rewind?.past || []).map((p) => ({ timeline: p.timeline, lines: claimLines(p.entries, g.seats) }));
  return { now, past };
}

export function openReview(tab = 'cast') {
  if (!canReview()) return;
  const st = { who: null };
  const data = collect();
  let ui = null;
  const pick = (who, toTab) => { st.who = who; ui.show(toTab); };
  ui = openMenu({
    title: t('rv.title'),
    cls: 'm-review',
    tabs: [['cast', t('rv.tabCast')], ['lies', t('rv.tabLies')], ['log', t('rv.tabLog')]],
    tab,
    render: (k) => PAGES[k](data, st, pick),
  });
}

const PAGES = {
  cast(data, st, pick) {
    const g = S.game;
    const stats = lieStats(data.now);
    const bySeat = (id) => data.now.filter((x) => x.e.seatId === id);
    const cards = g.seats.map((s) => {
      const lines = bySeat(s.id);
      const lies = lines.filter((x) => x.v.lie).length;
      // One row per role claimed: true, or the fake it was
      const roles = [...new Set(lines.map((x) => x.e.claim.role))];
      const [fate, fateText] = fateOf(g, s.id);
      const plan = planText(s.plan);
      return h(`div.rv-card.${s.team === 'wolf' ? 'wolf' : 'human'}${fate !== 'alive' ? '.gone' : ''}${s.isPlayer ? '.me' : ''}`,
        { onclick: (e) => { e.stopPropagation(); if (lies) pick(s.id, 'lies'); } },
        h('div.rv-pic', charImg(s.id, 'portrait'), lies ? h('div.rv-liar', t('rv.liesN', { n: lies })) : null),
        h('div.rv-nm', s.isPlayer ? t('rv.you') : nameOf(s.id)),
        h('div.rv-ttl', s.isPlayer ? '' : titleOf(s.id, s.title)),
        roleTag(s),
        h(`div.rv-fate.${fate}`, fateText),
        roles.length
          ? h('div.rv-claims', roles.map((r) => {
            const lie = lines.some((x) => x.e.claim.role === r && x.v.lie);
            return h(`div.rv-claim.${lie ? 'lie' : 'true'}`, h('b', lie ? '✗' : '✓'), t(lie ? 'rv.claimedFake' : 'rv.claimedTrue', { role: roleName(r) }));
          }))
          : h('div.rv-claims.none', t('rv.noClaims')),
        plan ? h('div.rv-plan', t('rv.planLbl'), ' ', plan) : null);
    });
    const big = g.seats.length > 10;
    return h('div.rv-cast',
      h('p.rv-head', stats.lies ? t('rv.headline', stats) : t('rv.noLies')),
      h(`div.rv-grid${big ? '.big' : ''}`, { style: { gridTemplateColumns: `repeat(${Math.ceil(g.seats.length / 2)}, minmax(0, 1fr))` } }, cards),
      h('p.rv-note', t('rv.castNote')));
  },

  lies(data, st, pick) {
    const lies = (list) => list.filter((x) => x.v.lie && (!st.who || x.e.seatId === st.who));
    const now = lies(data.now);
    const past = data.past.map((p) => ({ ...p, lines: lies(p.lines) })).filter((p) => p.lines.length);
    const liars = [...new Set([...data.now, ...data.past.flatMap((p) => p.lines)].filter((x) => x.v.lie).map((x) => x.e.seatId))];
    const filter = liars.length > 1
      ? h('div.rv-filter',
        h(`button.rv-chip${st.who ? '' : '.on'}`, { onclick: (e) => { e.stopPropagation(); pick(null, 'lies'); } }, t('rv.everyone')),
        liars.map((id) => h(`button.rv-chip${st.who === id ? '.on' : ''}`, { onclick: (e) => { e.stopPropagation(); pick(id, 'lies'); } }, nameOf(id))))
      : null;
    const scroll = h('div.l-scroll.rv-scroll',
      filter,
      now.length || past.length ? null : h('p.l-note', t('rv.noLies')),
      lieRows(now),
      past.map((p) => [h('div.rv-tl', t('rv.pastTl', { n: p.timeline })), lieRows(p.lines)]));
    return scroll;
  },

  log() {
    const past = S.game.rewind?.past || [];
    return h('div.l-scroll', h('p.l-note', t('rv.logNote')), logRows(S.game.entries, true),
      past.map((p) => [h('div.rv-tl', t('rv.pastTl', { n: p.timeline })), logRows(p.entries, true)]));
  },
};

function lieRows(list) {
  const rows = [];
  let day = null;
  for (const { e, v } of list) {
    if (e.day !== day) {
      day = e.day;
      rows.push(h('div.l-day', h('span', t('day', { n: day }))));
    }
    const s = seatOf(e.seatId);
    const where = e.type === 'chat' ? t('rv.inPrivate', { name: nameOf(e.target) }) : e.testimony ? t('tag.witness') : e.cRole ? t('rv.inConfront') : '';
    rows.push(h('div.rv-lie',
      h('div.rv-lie-head', nameTag(e.seatId), isMe(e.seatId) ? h('span.le-you', t('you')) : null, s ? roleTag(s) : null, where ? h('span.tag', where) : null, h('span.rv-stamp', t('rv.lie'))),
      h('div.rv-said', `“${e.text}”`),
      h('div.rv-claimline', t('rv.claimed', { c: claimLine(e.seatId, e.claim) })),
      h('ul.rv-verdict', verdictLines(v, e, nameOf).map(([k, text]) => h(`li.${k}`, text))),
      e.inner ? h('div.le-inner', t('thinks', { t: e.inner })) : null));
  }
  return rows;
}
