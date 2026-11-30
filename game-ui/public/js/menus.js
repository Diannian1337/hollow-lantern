// Full-screen menus, laid out like a trial visual novel's: a big title in the top left (its first
// letter larger), a brush-stroke X in the top right, torn-paper tabs down the right edge, and the
// game dimmed behind.
//   Log        the backlog, newest at the bottom
//   Options    Text / Sound / Game tabs, Restore defaults (and Quit to title in a game)
//   Case file  an open book: People, Claims, Record, Rules, My Secrets, with a filmstrip along
//              the bottom to pick a person, a day or a rule
import { h, mount, svg } from './dom.js';
import { S, seat, nameOf, isMe, isDead, saveSettings } from './store.js';
import { charImg } from './assets.js';
import { accentOf } from './cast.js';
import { t, roleName, titleOf, costumeOf, sys, forPlayer, LANGS, lang, setLang } from './i18n.js';
import { claimLine } from './stage.js';
import { openModal, closeTop } from './overlays.js';
import { bus } from './bus.js';
import { pointName } from './rewind.js';
import * as voice from './voice.js';
import { judgeClaim, verdictLines } from './lies.js';

// ───────────── shared frame ─────────────

function xMark() {
  return svg('0 0 64 64', `<g fill="#e9dcc4">
    <path d="M7 13 C20 22 36 38 57 55 L52 60 C34 45 18 30 3 17 Z"/>
    <path d="M55 5 C42 20 28 37 11 57 L6 53 C22 35 37 19 50 2 Z"/></g>`, 'm-x-ico', 'meet');
}

function bigTitle(text) {
  return h('div.m-title', h('span.f', text.slice(0, 1)), h('span.r', text.slice(1)));
}

// A name set like the in-game nameplate, small: diamond + colored initial + the rest
export function nameTag(id, cls = '') {
  const name = String(nameOf(id) || '');
  return h(`span.ntag${cls ? '.' + cls : ''}`, h('i.dia'), h('b', { style: { color: accentOf(id) } }, name.slice(0, 1)), h('span', name.slice(1)));
}

// Opens a menu. render(tab) returns the page content for a tab. Returns { show } to switch tabs.
// (Also the frame of the post-game review, review.js.)
export function openMenu(opts) {
  return menu(opts);
}
function menu({ title, cls = '', tabs = null, tab = null, render, foot = null }) {
  const page = h('div.m-page');
  const tabRow = tabs ? h('div.m-tabs') : null;
  const show = (k) => {
    tab = k;
    if (tabRow) mount(tabRow, tabs.map(([key, label]) => h(`button.m-tab${key === k ? '.on' : ''}`, { onclick: (e) => { e.stopPropagation(); show(key); } }, label)));
    mount(page, render(k));
  };
  const el = h(`div.menu${cls ? '.' + cls : ''}`,
    bigTitle(title),
    page,
    tabRow,
    foot ? h('div.m-foot', foot) : null,
    h('button.m-x', { title: t('close'), onclick: (e) => { e.stopPropagation(); closeTop(); } }, xMark()));
  openModal(el, { dismiss: false });
  show(tab);
  return { show };
}

// ───────────── Log ─────────────

// Two pages once the player has turned back time: this timeline, and the earlier ones they remember
// (server/timeline.js keeps each stretch a rewind undid, from the checkpoint to the death).
export function openLog() {
  const truth = S.ended && !!S.game?.truth;
  const entries = truth ? S.game.entries : S.history;
  const past = S.game?.rewind?.past || [];
  menu({
    title: t(truth ? 'log.truth' : 'log.title'),
    cls: 'm-log',
    tabs: past.length ? [['now', t('log.now')], ['past', t('log.past')]] : null,
    tab: 'now',
    render: (tab) => {
      const scroll = tab === 'past'
        ? h('div.l-scroll', h('p.l-note', t('log.pastNote')), past.map((p) => h('div.l-timeline',
          h('div.l-tl-head', h('b', t('log.tlHead', { n: p.timeline })), h('span', t('log.tlSpan', {
            from: t('log.tlFrom', { day: p.from.day, point: pointName(p.from.day, p.from.point) }),
            end: p.death ? t(p.death.cause === 'cold' ? 'log.tlEndCold' : 'log.tlEndKilled', { day: p.death.cause === 'cold' ? p.death.day : p.death.day - 1 }) : '',
          }))),
          logRows(p.entries, truth))))
        : h('div.l-scroll',
          truth ? h('p.l-note', t('log.truthNote')) : null,
          entries.length ? logRows(entries, truth) : h('p.l-note', t('log.empty')));
      requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
      return scroll;
    },
  });
}

export function logRows(entries, truth) {
  const rows = [];
  let day = null;
  for (const e of entries) {
    if (e.day !== day) {
      day = e.day;
      rows.push(h('div.l-day', h('span', t('day', { n: day }))));
    }
    rows.push(logRow(e, truth));
  }
  return rows;
}

function logRow(e, truth) {
  const who = e.seatId && (e.type === 'speech' || e.type === 'chat' || e.type === 'wolf_talk' || (e.type === 'pass' && !e.hidden)) ? e.seatId : null;
  const txt = e.type === 'pass' && !e.hidden ? t('log.silent') : e.text;
  if (!who) {
    const line = e.type === 'pass' ? t('n.secretDoes', { who: nameOf(e.seatId), what: sys(txt) }) : sys(txt);
    return h(`div.le.sys${e.hidden ? '.secret' : ''}${e.type === 'rewind' ? '.rewind' : ''}`, h('div.le-txt', line));
  }
  const tag = e.cRole === 'challenger' ? t('tag.challenger') : e.cRole === 'challenged' ? t('tag.accused') : e.testimony === 'given' ? t('tag.witness')
    : e.testimony === 'refused' ? t('log.refuses') : e.type === 'chat' ? t('log.private', { name: nameOf(e.target) }) : e.type === 'wolf_talk' ? t('tag.pack') : '';
  // Once the truth is known: everyone's real role by their name, and every claim marked true or a lie (lies.js)
  const real = truth ? seat(who) : null;
  const verdict = truth && e.claim ? judgeClaim(e.claim, real, S.game?.seats || []) : null;
  return h(`div.le${e.hidden ? '.secret' : ''}${verdict?.lie ? '.lie' : ''}`,
    h('i.le-ico'),
    h('div.le-head', nameTag(who), isMe(who) ? h('span.le-you', t('you')) : null,
      real?.role ? h(`span.le-role.${real.team === 'wolf' ? 'wolf' : 'human'}`, roleName(real.role, real.roleLabel || real.role)) : null,
      tag ? h('span.tag', tag) : null, e.hidden ? h('span.tag', t('tag.secret')) : null,
      verdict ? h(`span.le-mark.${verdict.lie ? 'lie' : 'true'}`, t(verdict.lie ? 'rv.lie' : 'rv.true')) : null),
    h('div.le-txt', txt),
    e.claim ? h('div.le-claim', t(e.type === 'chat' ? 'log.privateClaim' : 'log.claim', { c: claimLine(e.seatId, e.claim) })) : null,
    verdict ? h('ul.le-verdict', verdictLines(verdict, e, nameOf).map(([k, text]) => h(`li.${k}`, text))) : null,
    truth && e.inner ? h('div.le-inner', t('thinks', { t: e.inner })) : null);
}

// ───────────── Options ─────────────

export const EFFORTS = ['low', 'medium', 'high']; // the engine's reasoning effort levels
const CREW_SIZES = [8, 10, 12];

const DEFAULTS = { autoDelay: 1.0, sound: 0.6, voice: 0.8, players: 10, challenges: 3, opening: 'auto', effort: 'low' };

// The AI a new game uses: the one chosen in Options if its key is set; otherwise the first one that
// has a key (Claude, then DeepSeek, then GPT), so saving one key is enough to play; otherwise Mock.
// Mock chosen in Options stays Mock. status is /api/status (hasKey: Claude; providers: all three).
const PROVIDER_ORDER = ['anthropic', 'deepseek', 'openai'];
export function effectiveProvider(choice, status = {}) {
  const ready = (p) => (p === 'anthropic' ? !!status.hasKey : !!status.providers?.[p]?.hasKey);
  if (choice === 'mock') return 'mock';
  if (PROVIDER_ORDER.includes(choice) && ready(choice)) return choice;
  return PROVIDER_ORDER.find(ready) || 'mock';
}

export function openOptions({ inGame = false, status = {} } = {}) {
  const set = S.settings;
  const save = () => saveSettings();
  let ui = null;
  const redraw = () => ui.show(curTab);
  let curTab = 'text';

  const row = (label, ...ctl) => h('div.o-row', h('div.o-lbl', label), h('div.o-ctl', ctl));
  const slider = (key, min, max, step, fmt, onChange) => {
    const val = h('span.o-val', fmt(set[key]));
    const paint = (el) => el.style.setProperty('--p', `${((Number(set[key]) - min) / (max - min)) * 100}%`);
    const input = h('input.o-range', { type: 'range', min, max, step, value: set[key],
      oninput: (e) => { set[key] = Number(e.target.value); val.textContent = fmt(set[key]); paint(e.target); save(); onChange?.(); } });
    paint(input);
    return [val, input];
  };
  const seg = (options, current, onPick) => h('div.o-seg', options.map(([v, label]) =>
    h(`button${v === current ? '.on' : ''}`, { onclick: (e) => { e.stopPropagation(); onPick(v); redraw(); } }, label)));
  // A value box with arrows: click cycles through `options` ([value, label, disabled?])
  const cycle = (options, current, onPick, locked = false) => {
    const ok = options.filter((o) => !o[2]);
    const i = Math.max(0, ok.findIndex((o) => o[0] === current));
    const go = (d) => { if (!locked) { onPick(ok[(i + d + ok.length) % ok.length][0]); redraw(); } };
    return h(`div.o-cycle${locked ? '.locked' : ''}`,
      h('button', { onclick: (e) => { e.stopPropagation(); go(-1); } }, '◂'),
      h('span', ok[i]?.[1] ?? String(current)),
      h('button', { onclick: (e) => { e.stopPropagation(); go(1); } }, '▸'));
  };

  const PAGES = {
    text: () => [
      // Switching language reopens this menu so every label on it changes at once
      row(t('opt.language'), seg(LANGS, lang(), (v) => {
        if (v === lang()) return;
        set.lang = v;
        save();
        setLang(v);
        bus.emit('lang');
        setTimeout(() => { closeTop(); openOptions({ inGame, status }); }, 0);
      })),
      h('p.o-note', t('opt.langNote')),
      row(t('opt.autoPause'), ...slider('autoDelay', 0.4, 2.5, 0.1, (v) => `×${Number(v).toFixed(1)}`)),
      row(t('opt.autoMode'), seg([[false, t('off')], [true, t('on')]], !!set.auto, (v) => { if (!!set.auto !== v) bus.emit('toggle-auto'); })),
    ],
    sound: () => [
      row(t('opt.volume'), ...slider('sound', 0, 1, 0.05, (v) => String(Math.round(v * 10)))),
      // Character voices (voice.js): made on this computer by the game server, English lines only
      status.voice
        ? row(t('opt.voices'), ...slider('voice', 0, 1, 0.05, (v) => (Number(v) > 0 ? String(Math.round(v * 10)) : t('off')), () => voice.refreshVolume()))
        : null,
      h('p.o-note', t(status.voice ? 'opt.voicesNote' : 'opt.voicesMissing')),
    ],
    game: () => {
      const locked = inGame;
      return [
        // A provider shows only when its key is set (status.providers; DeepSeek and GPT: user, 2026-11-27)
        row(t('opt.ai'), cycle([
          ['anthropic', `Claude (${status.model || 'Haiku'})`, !status.hasKey],
          ['deepseek', `DeepSeek (${status.providers?.deepseek?.model || 'deepseek-flash'})`, !status.providers?.deepseek?.hasKey],
          ['openai', `GPT (${status.providers?.openai?.model || 'gpt-6-luna'})`, !status.providers?.openai?.hasKey],
          ['mock', t('opt.mock')],
        ], effectiveProvider(set.provider, status), (v) => { set.provider = v; save(); }, locked)),
        // Desktop app only (window.hollowDesktop, its preload): open the app's API key Settings. Saving a key there
        // restarts the game server and reloads the title, so `status` and the AI above are fresh afterwards.
        // Not during a game: the games live in the server's memory, so that restart would end the game in progress
        // (and the AI cannot change in a game anyway).
        !inGame && window.hollowDesktop?.isDesktop && typeof window.hollowDesktop.openSettings === 'function'
          ? row('', h('button.m-btn', { style: { height: '44px', marginLeft: '102px', fontSize: '22px' },
            onclick: (e) => { e.stopPropagation(); window.hollowDesktop.openSettings(); } }, t('opt.apiKeys')))
          : null,
        // How hard the model thinks before each line: higher is smarter but slower. Fixed for a whole game.
        // Claude only: DeepSeek and GPT always think at their lowest level.
        row(t('opt.effort'), cycle(EFFORTS.map((e) => [e, t(`opt.eff.${e}`)]), set.effort || 'low', (v) => { set.effort = v; save(); }, locked)),
        ['deepseek', 'openai'].includes(effectiveProvider(set.provider, status)) ? h('p.o-note', t('opt.effortClaudeOnly')) : null,
        // The engine's player presets (roles.js PLAYER_COUNTS); any other number would quietly become 10
        row(t('opt.crew'), cycle(CREW_SIZES.map((n) => [n, t('opt.players', { n })]), CREW_SIZES.includes(set.players) ? set.players : 10, (v) => { set.players = v; save(); }, locked)),
        row(t('opt.challenges'), cycle([1, 2, 3, 4, 5, 6].map((n) => [n, String(n)]), set.challenges || 3, (v) => { set.challenges = v; save(); }, locked)),
        row(t('opt.seed'), h('input.o-text', { type: 'text', placeholder: t('opt.random'), value: set.seed || '', disabled: locked,
          oninput: (e) => { set.seed = e.target.value.replace(/\D/g, ''); save(); } })),
        row(t('opt.reveal'), seg([[false, t('off')], [true, t('on')]], !!set.reveal, (v) => {
          if (inGame && S.mode === 'auto') bus.emit('reveal', v);
          else { set.reveal = v; save(); }
        })),
        // Full once: the whole opening on the first game, a short one after that
        row(t('opt.opening'), seg([['auto', t('opt.opAuto')], ['full', t('opt.opFull')], ['off', t('opt.opOff')]], set.opening || 'auto', (v) => { set.opening = v; save(); })),
        locked ? h('p.o-note', t('opt.lockedNote')) : null,
      ];
    },
  };

  const restore = h('button.m-btn', { onclick: (e) => {
    e.stopPropagation();
    Object.assign(set, DEFAULTS); // the language stays as chosen
    save();
    redraw();
  } }, t('opt.restore'));
  const quit = inGame ? h('button.m-btn.warn', { onclick: (e) => { e.stopPropagation(); closeTop(); bus.emit('quit'); } }, t('opt.quit')) : null;

  ui = menu({
    title: t('opt.title'),
    cls: 'm-options',
    tabs: [['text', t('opt.text')], ['sound', t('opt.sound')], ['game', t('opt.game')]],
    tab: 'text',
    render: (k) => { curTab = k; return h('div.o-list', PAGES[k]()); },
    foot: [restore, quit],
  });
}

// ───────────── Case file (the book) ─────────────

const TAB_LIST = () => [['people', t('tab.people')], ['claims', t('tab.claims')], ['record', t('tab.record')], ['rules', t('tab.rules')], ...(S.game?.playerSeatId ? [['secrets', t('tab.secrets')]] : [])];

export function openCaseFile(tab = 'people', who = null) {
  const seats = S.game?.seats || [];
  const st = { person: who || S.game?.playerSeatId || seats[0]?.id, day: S.day || 1, rule: 0 };
  let ui = null;
  let curTab = tab;
  // Sets a selection (person, day, rule) and redraws, optionally on another tab
  const pick = (k, v, toTab) => { st[k] = v; ui.show(toTab || curTab); };
  ui = menu({
    title: t('cf.file'),
    cls: 'm-book',
    tabs: TAB_LIST(),
    tab,
    render: (k) => {
      curTab = k;
      const [left, right, strip] = BOOK[k](st, pick);
      // A '.spread' page runs across both pages (the record flows in two columns)
      const spread = left?.classList?.contains('spread');
      return [h('div.book', h('div.pg.l', spread ? null : left), h('div.pg.r', spread ? null : right), h('div.gutter'), spread ? left : null),
        h('div.strip', h('div.film', strip))];
    },
  });
}

export function openProfile(id) {
  openCaseFile('people', id);
}

function fateOf(id) {
  if (S.cold.has(id)) return t('fate.cold');
  if (S.killed.has(id)) return t('fate.killed');
  return t('fate.alive');
}

function knownRole(s) {
  return s?.role ? h(`span.tag.${s.team === 'wolf' ? 'wolf' : 'human'}`, roleName(s.role, s.roleLabel || s.role)) : null;
}

// Filmstrip of the crew; `onPick(id)`
function crewStrip(selected, onPick) {
  return (S.game?.seats || []).map((s) => h(`button.frame${s.id === selected ? '.on' : ''}${isDead(s.id) ? '.dead' : ''}`,
    { title: nameOf(s.id), onclick: (e) => { e.stopPropagation(); onPick(s.id); } }, charImg(s.id, 'avatar')));
}

function labelStrip(items, selected, onPick) {
  return items.map(([k, top, bottom]) => h(`button.frame.lbl${k === selected ? '.on' : ''}`, { onclick: (e) => { e.stopPropagation(); onPick(k); } },
    h('b', top), bottom ? h('span', bottom) : null));
}

const BOOK = {
  people(st, pick) {
    const s = seat(st.person);
    if (!s) return [h('p', t('book.nobody')), null, null];
    const claims = (S.claims[s.id] || []).map((c) => h('li', claimLine(s.id, c).replace(/^[^-]+- /, '')));
    // What they did in the open: votes cast and challenges raised or faced
    const votes = S.history.filter((e) => e.type === 'vote' && e.seatId === s.id).map((e) => t('book.voteDay', { d: e.day, t: nameOf(e.target) }));
    const fights = S.history.filter((e) => e.type === 'challenge' && (e.seatId === s.id || e.target === s.id))
      .map((e) => (e.seatId === s.id ? t('book.challenged', { d: e.day, t: nameOf(e.target) }) : t('book.challengedBy', { d: e.day, t: nameOf(e.seatId) })));
    const left = h('div.photo-wrap',
      h('div.photo', charImg(s.id, 'portrait')),
      h('div.photo-name', nameTag(s.id, 'big')),
      h('div.photo-ttl', isMe(s.id) ? t('book.keeperYou', { title: titleOf(s.id, s.title) || t('book.keeper') }) : titleOf(s.id, s.title)));
    const right = h('div.facts',
      h('h4', t('book.status')), h('p', { class: isDead(s.id) ? 'gone' : '' }, fateOf(s.id)),
      h('h4', t('book.publicClaims')), claims.length ? h('ul', claims) : h('p.none', t('book.noneYet')),
      h('h4', t('book.votesCast')), votes.length ? h('p.small', votes.join(' · ')) : h('p.none', t('book.noneYet')),
      fights.length ? [h('h4', t('book.confrontations')), h('ul.small', fights.map((f) => h('li', f)))] : null,
      s.role ? [h('h4', t('book.knownRole')), h('p', knownRole(s), isMe(s.id) ? t('book.youParen') : s.role === 'wolf' && !S.game?.truth ? t('book.packParen') : s.role === 'staybehind' && !isMe(s.id) && !S.game?.truth ? t('book.partnerParen') : '')] : null,
      // The character card (personality + catchphrase), as on the opening
      !s.isPlayer && t(`card.${s.id}`) !== `card.${s.id}` ? [h('h4', t('book.personality')), h('p.small', t(`card.${s.id}`),
        t(`catch.${s.id}`) !== `catch.${s.id}` ? [h('br'), h('i', `“${t(`catch.${s.id}`)}”`)] : null)] : null,
      costumeOf(s.id, s.costume) ? [h('h4', t('book.costume')), h('p.small', costumeOf(s.id, s.costume))] : null);
    return [left, right, crewStrip(s.id, (id) => pick('person', id))];
  },

  claims(st, pick) {
    const seats = S.game?.seats || [];
    const left = h('div.crew-list', h('h3', t('book.crew', { a: seats.filter((s) => !isDead(s.id)).length, b: seats.length })),
      seats.map((s) => h(`div.cl-row${isDead(s.id) ? '.dead' : ''}`, { onclick: (e) => { e.stopPropagation(); pick('person', s.id, 'people'); } },
        h('div.av', charImg(s.id, 'avatar')), h('div.nm', nameOf(s.id), isMe(s.id) ? h('small', t('book.youSmall')) : null),
        h('div.st', isDead(s.id) ? fateOf(s.id) : ''), h('div.rl', knownRole(s)))));
    const byRole = {};
    for (const s of seats) for (const c of S.claims[s.id] || []) (byRole[c.role] ||= []).push(claimLine(s.id, c));
    const right = h('div.claim-book', h('h3', t('book.publicClaims')),
      Object.keys(byRole).length
        ? Object.entries(byRole).map(([r, lines]) => [h('h4', roleName(r)), h('ul', lines.map((l) => h('li', l)))])
        : h('p.none', t('claims.none')));
    return [left, right, crewStrip(st.person, (id) => pick('person', id, 'people'))];
  },

  record(st, pick) {
    const days = [...new Set(S.history.map((e) => e.day))].filter(Boolean);
    if (!days.includes(st.day)) st.day = days[days.length - 1] || 1;
    const out = [];
    let votes = [];
    const flush = () => {
      if (votes.length) out.push(h('p.votes', t('book.votes', { v: votes.join(t('listSep')) })));
      votes = [];
    };
    for (const e of S.history.filter((x) => x.day === st.day)) {
      if (e.type === 'vote') votes.push(`${nameOf(e.seatId)} → ${nameOf(e.target)}`);
      if (e.type === 'vote_result') { flush(); out.push(h('p.ev', sys(e.text))); }
      if (e.type === 'death') out.push(h('p.ev.death', sys(e.text)));
      if (e.type === 'challenge') out.push(h('p.ev.ch', sys(e.text)));
      if (e.type === 'speech' && e.claim) out.push(h('p.ev', t('book.claimEv', { c: claimLine(e.seatId, e.claim) })));
    }
    flush();
    // The record flows across both pages (two CSS columns)
    const flow = h('div.flow.spread', h('h3', t('day', { n: st.day })), out.length ? out : h('p.none', t('book.nothingDay')));
    return [flow, null, labelStrip(days.map((d) => [d, t('day', { n: d })]), st.day, (d) => pick('day', d))];
  },

  rules(st, pick) {
    const rules = RULES.filter((x) => !x.player || S.game?.rewind); // the time rule only where the player has the watch
    const r = rules[st.rule] || rules[0];
    const left = h('div.emblem', h('div.e-k', t('book.rules')), h('div.e-n', ROMAN[st.rule] || ROMAN[0]), h('div.e-t', t(r.title)), h('div.e-orn'));
    const right = h('div.rule-text', r.body());
    return [left, right, labelStrip(rules.map((x, i) => [i, t('book.rule'), ROMAN[i]]), st.rule, (i) => pick('rule', i))];
  },

  secrets(st, pick) {
    const kit = S.game?.ui?.claimKit;
    const me = seat(S.game?.playerSeatId);
    const wolf = kit?.team === 'wolf';
    const left = h('div.emblem', h('div.e-k', t('book.yourRole')), h(`div.e-n.role${wolf ? '.wolf' : ''}`, roleName(kit?.role, kit?.roleLabel || '?')),
      h('div.e-t', t(wolf ? 'sideWolf' : 'sideHuman')), h('div.e-orn'), h('p.e-blurb', kit?.role ? t(`blurb.${kit.role}`) : ''));
    const lines = (S.game?.playerKnowledge || []).filter(Boolean);
    const right = h('div.rule-text', h('h3', t('book.onlyYou')), lines.length ? lines.map((l) => h('p', sys(forPlayer(l)))) : h('p.none', t('book.nothingYet')));
    return [left, right, me ? crewStrip(me.id, (id) => pick('person', id, 'people')) : null];
  },
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V'];
const RULES = [
  {
    title: 'rule.aboard',
    body: () => {
      const setup = S.game?.ui?.setup || [];
      return [h('h3', t('rule.aboardH')), h('ul', setup.map((r) => h('li', t('rule.aboardLine', { n: r.n, role: roleName(r.role, r.label), side: t(r.team === 'wolf' ? 'sideWolf' : 'sideHuman') })))),
        h('p', t('rule.aboardP'))];
    },
  },
  {
    title: 'rule.day',
    body: () => [h('h3', t('rule.dayH')), h('p', t('rule.dayP1')), h('p', t('rule.dayP2'))],
  },
  {
    title: 'rule.end',
    body: () => [h('h3', t('rule.endH')), h('p', t('rule.endP1')), h('p', t('rule.endP2')), S.game?.rewind ? h('p', t('rule.endP3')) : null],
  },
  {
    title: 'rule.ch',
    body: () => [h('h3', t('rule.chH')),
      h('p', t('rule.chP1', { n: S.game?.ui?.maxChallenges || 3, r: S.game?.ui?.maxRounds || 5 })),
      h('p', t('rule.chP2'))],
  },
  {
    title: 'rule.time',
    player: true,
    body: () => [h('h3', t('rule.timeH')),
      h('p', t('rule.timeP1', { n: S.game?.rewind?.max || 20, left: S.game?.rewind?.shards ?? 20 })),
      h('p', t('rule.timeP2')),
      h('p', t('rule.timeP3'))],
  },
];
