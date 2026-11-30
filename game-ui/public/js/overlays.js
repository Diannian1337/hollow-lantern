// Modal panels: target picker, claim builder, the "signal lost" panel and toasts.
// The full-screen menus (log, options, case file) are in menus.js.
import { h, $, mount, sleep } from './dom.js';
import { S, nameOf, isMe } from './store.js';
import { charImg } from './assets.js';
import { claimLine } from './stage.js';
import { bus } from './bus.js';
import { lookupControls } from './hud.js';
import { t, roleName, sys } from './i18n.js';

const root = $('#overlay');
const toastRoot = $('#toast');
let stack = 0;

export const isOpen = () => root.childElementCount > 0;

export function openModal(panel, opts) {
  return open(panel, opts);
}

// `around`: elements placed on the dim layer beside the panel (positioned against the whole stage)
function open(panel, { onClose, dismiss = true, around = [] } = {}) {
  const dim = h('div.dim', { onclick: (e) => { e.stopPropagation(); if (dismiss && e.target === dim) close(); } }, panel, around);
  root.appendChild(dim);
  stack++;
  const close = () => {
    if (!dim.parentNode) return;
    dim.remove();
    stack--;
    onClose?.();
  };
  dim.close = close;
  return close;
}

export function closeTop() {
  const top = root.lastElementChild;
  if (top?.dataset.locked) return false;
  if (top?.close) {
    top.close();
    return true;
  }
  return false;
}

// Error text from the server or engine is English; sys() shows it in the chosen language
export function toast(text, kind = 'error', ms = 3200) {
  const el = h(`div.toast.${kind}`, sys(text));
  mount(toastRoot, el);
  setTimeout(() => el.remove(), ms);
}

// ───────────── Target picker ─────────────
// Resolves with the chosen id, or null when skipped (if allowed). Never resolves on a plain dismiss
// unless `cancel` is given, in which case it resolves with undefined.
// The HUD's case file and Log stay usable above it (hud.lookupControls); closing them comes back here.
export function pickTarget({ title, sub = '', options, skipLabel = '', confirmLabel = t('confirm'), theme = '', notes = {}, cancel = false }) {
  return new Promise((resolve) => {
    let sel = null;
    const go = h('button.btn.primary', { disabled: true, onclick: () => finish(sel) }, confirmLabel);
    const cards = options.map((id) => {
      const card = h('div.pcard', {
        dataset: { id },
        onclick: () => {
          sel = id;
          for (const c of cards) c.classList.toggle('sel', c === card);
          go.disabled = false;
        },
        ondblclick: () => finish(id),
      }, charImg(id), notes[id] ? h('div.note', notes[id]) : null, h(`div.nm${String(nameOf(id)).length > 10 ? '.long' : ''}`, nameOf(id)));
      return card;
    });
    // Seven to nine candidates: shrink the cards to keep one row. Ten or more: two even rows.
    const perRow = cards.length > 9 ? Math.ceil(cards.length / 2) : cards.length;
    if (cards.length > 6) {
      const w = Math.min(160, Math.floor((1240 - (perRow - 1) * 10) / perRow));
      for (const c of cards) Object.assign(c.style, { width: `${w}px`, height: `${Math.round(w * (cards.length > 9 ? 1.25 : 1.35))}px` });
    }
    const panel = h(`div.modal.panel${theme ? '.theme-' + theme : ''}`, { style: { maxWidth: '1300px' } },
      h('h2', title), sub ? h('p.sub', sub) : null,
      h('div.pgrid', { style: cards.length > 6 ? { gap: '10px', flexWrap: cards.length > 9 ? 'wrap' : 'nowrap', maxWidth: cards.length > 9 ? '1250px' : null, margin: '0 auto' } : {} }, cards),
      h('div.foot',
        cancel ? h('button.btn.ghost', { onclick: () => finish(undefined) }, t('back')) : null,
        skipLabel ? h('button.btn', { onclick: () => finish(null) }, skipLabel) : null,
        go));
    const close = open(panel, { dismiss: cancel, onClose: () => resolve(undefined), around: lookupControls() });
    function finish(v) {
      resolve(v);
      close();
    }
  });
}

// ───────────── Claim builder ─────────────
// Resolves with { role, target?, result? } or null (cancelled). Only offers claims the engine accepts
// for this role; the server re-checks and explains any it refuses.
export function claimBuilder({ mode = 'public' } = {}) {
  const kit = S.game.ui.claimKit;
  return new Promise((resolve) => {
    let role = null;
    let target = null;
    let result = null;
    const err = h('div.err');
    const preview = h('div.preview');
    const roleRow = h('div.seg');
    const targetRow = h('div.pgrid', { style: { flexWrap: 'wrap', gap: '8px', overflow: 'visible' } });
    const targetLabel = h('div.field', t('cb.reportAbout'));
    const resultLabel = h('div.field', t('cb.result'));
    const resultRow = h('div.seg');
    const go = h('button.btn.primary', { onclick: () => done() }, t(mode === 'private' ? 'turn.confide' : 'turn.present'));

    // Mirrors engine.js validateClaim(): one role per character, one new report per evening that
    // has passed (Engineer, Guardian Angel), Doctor reports only on people sent to the Cold earlier,
    // a reported result never changes, and real ability roles report the truth.
    const lockedTruth = (r) => (r === kit.role && ['engineer', 'doctor', 'guardian', 'staybehind'].includes(r));
    const noResult = (r) => r === 'guardian' || r === 'staybehind';
    const mine = kit.myClaims || [];
    const claimedRole = mine[0]?.role || null;
    const roles = claimedRole ? kit.canClaim.filter((c) => c.role === claimedRole) : kit.canClaim;
    const reported = (r) => [...new Set(mine.filter((c) => c.role === r && c.target).map((c) => c.target))];
    const prevResult = (r, id) => mine.find((c) => c.role === r && c.target === id)?.result || null;
    function targetsFor(r) {
      if (lockedTruth(r)) {
        if (r === 'engineer') return kit.engineerResults.map((x) => x.target);
        if (r === 'doctor') return kit.doctorResults.map((x) => x.target);
        if (r === 'staybehind') return kit.partner ? [kit.partner] : [];
        return [...new Set(kit.guards.map((g) => g.target))];
      }
      if (r === 'staybehind') {
        // A named partner can never change
        const named = reported(r);
        return named.length ? named : S.game.seats.filter((s) => !s.isPlayer).map((s) => s.id);
      }
      if (r === 'doctor') return (S.game.ui.votedOut || []).filter((v) => v.day < S.game.day).map((v) => v.target).filter((id) => !isMe(id));
      const done = reported(r);
      if (done.length >= kit.nights) return done;
      // A scan or a protection happens in an evening: whoever was sent to the Cold on Day 1, before the
      // first evening, was never scanned or protected by anyone
      const neverOnBoard = new Set((S.game.ui.votedOut || []).filter((v) => v.day <= 1).map((v) => v.target));
      return S.game.seats.filter((s) => !s.isPlayer && !neverOnBoard.has(s.id)).map((s) => s.id);
    }
    // A Wolf cannot call a packmate "a Wolf" in a first report (engine.js validateClaim)
    const packmate = (id) => kit.team === 'wolf' && kit.role === 'wolf' && S.game.seats.find((x) => x.id === id)?.role === 'wolf';
    function realResult(r, id) {
      if (r === 'engineer') return kit.engineerResults.find((x) => x.target === id)?.result;
      if (r === 'doctor') return kit.doctorResults.find((x) => x.target === id)?.result;
      return prevResult(r, id);
    }
    function render() {
      mount(roleRow, roles.map((c) => h(`button.btn${role === c.role ? '.on' : ''}`, { onclick: () => { role = c.role; target = targetsFor(c.role).length ? null : ''; result = null; render(); } }, roleName(c.role, c.label))));
      const ts = role ? targetsFor(role) : [];
      mount(targetRow, role
        ? [h(`div.pcard${target === '' ? '.sel' : ''}`, { style: { width: '110px', height: '140px', display: 'grid', placeItems: 'center' }, onclick: () => { target = ''; result = null; render(); } },
          h('div', { style: { textAlign: 'center', fontFamily: 'var(--display)', fontSize: '16px', padding: '8px' } }, t('cb.roleOnly'), h('br'), t(role === 'staybehind' ? 'cb.noPartner' : 'cb.noResult'))),
        ...ts.map((id) => h(`div.pcard${target === id ? '.sel' : ''}`, { style: { width: '96px', height: '140px' }, onclick: () => { target = id; result = realResult(role, id) || result; render(); } },
          charImg(id), h('div.nm', { style: { fontSize: '13px', height: '34px' } }, nameOf(id))))]
        : h('p.sub', t('cb.chooseRole')));
      targetLabel.textContent = t(role === 'staybehind' ? 'cb.yourPartner' : role === 'guardian' ? 'cb.protectedWho' : 'cb.reportAbout');
      const needsResult = role && target && !noResult(role);
      resultLabel.style.visibility = role && noResult(role) ? 'hidden' : '';
      mount(resultRow, needsResult
        ? ['human', 'wolf'].map((r) => h(`button.btn${result === r ? '.on' : ''}`, {
          disabled: (!!realResult(role, target) && realResult(role, target) !== r) || (r === 'wolf' && role === 'engineer' && !prevResult(role, target) && packmate(target)),
          onclick: () => { result = r; render(); },
        }, t(r === 'wolf' ? 'cb.wolf' : 'cb.human')))
        : []);
      const c = role ? { role, target: target || null, result: needsResult ? result : null } : null;
      preview.textContent = c ? claimLine(S.game.playerSeatId, c) : '...';
      go.disabled = !role || target === null || (needsResult && !result);
    }
    function done() {
      resolve({ role, target: target || '', result: target && !noResult(role) ? result : 'none' });
      close();
    }
    const panel = h('div.modal.panel', { style: { width: '1180px' } },
      h('h2', t(mode === 'private' ? 'cb.confide' : 'cb.present')),
      h('p.sub', kit.team === 'wolf' || kit.role === 'crew'
        ? t('cb.bluff')
        : kit.role === 'staybehind'
          ? t('cb.staybehind')
          : t('cb.truth', { role: roleName(kit.role, kit.roleLabel) })),
      h('div.field', t('cb.role')), roleRow,
      targetLabel, targetRow,
      resultLabel, resultRow,
      preview, err,
      h('div.foot', h('button.btn.ghost', { onclick: () => { resolve(null); close(); } }, t('cancel')), go));
    const close = open(panel, { onClose: () => resolve(null) });
    // Only one choice? Take it: one role to claim, and (Day 1) nothing to report yet, so role only
    if (roles.length === 1) role = roles[0].role;
    if (role && !targetsFor(role).length) target = '';
    render();
  });
}

// ───────────── Signal lost ─────────────
// Resolves when the player presses Retry.
export function haltPanel(halt, detail = '') {
  return new Promise((resolve) => {
    const panel = h('div.modal.panel.halt',
      h('h2', t('halt.title')),
      h('p', halt?.hint ? sys(halt.hint) : t('halt.default')),
      detail || halt?.message ? h('p.detail', detail || halt.message) : null,
      h('div.foot', h('button.btn.ghost', { onclick: () => { close(); bus.emit('quit'); } }, t('halt.quit')), h('button.btn.primary', { onclick: () => { close(); resolve(); } }, t('halt.retry'))));
    const close = open(panel, { dismiss: false });
    root.lastElementChild.dataset.locked = '1';
  });
}

export function closeAll() {
  while (root.lastElementChild) root.lastElementChild.remove();
  stack = 0;
}

export { sleep };
