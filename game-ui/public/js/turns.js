// The player's turns. One handler per engine `waiting.kind` (plus 'challenge', added by the server
// bridge). Each handler builds its controls, waits for a choice, and calls submit(body) with the
// request body documented in README.md. submit resolves true when the server accepted it.
import { h, $, mount } from './dom.js';
import { S, nameOf, isMe } from './store.js';
import * as stage from './stage.js';
import * as dlg from './dialogue.js';
import * as ov from './overlays.js';
import * as cut from './cutins.js';
import { claimLine } from './stage.js';
import { t, sys } from './i18n.js';
import { rewindTurn } from './rewind.js';

const controls = $('#controls');
let draft = ''; // kept if a send fails, so nothing typed is lost

// The player may act before anything of the new phase has been shown (e.g. they vote first):
// bring the right scene up, with its phase banner.
const SCENE_OF = {
  speak: ['meeting', null], challenge: ['meeting', 'challenge'], vote: ['vote', 'vote'], free_pick: ['free', 'free'],
  night_guard: ['night', 'evening'], night_check: ['night', 'evening'], night_kill: ['night', 'evening'], wolf_talk: ['night', 'evening'],
};
const BANNER = {
  vote: () => [t('banner.vote'), t('banner.voteSub'), 'vote'],
  free: () => [t('banner.free'), t('banner.freeSub'), 'free'],
  evening: () => [t('banner.evening'), t('banner.eveningSub'), 'evening'],
};

async function enterScene(w) {
  const [scene, phase] = SCENE_OF[w.kind] || [];
  if (!scene) return;
  const variant = w.kind === 'wolf_talk' ? 'pack' : '';
  if (phase && S.phase !== phase && BANNER[phase]) {
    S.phase = phase;
    stage.setScene(scene, { variant });
    await cut.sweep(BANNER[phase]);
  }
  if (phase) S.phase = phase;
  stage.setScene(scene, { variant });
}

export async function playerTurn(w, submit) {
  const handler = HANDLERS[w.kind] || pickTurn;
  // The last claim card belongs to the line before; it would sit over the stage for the whole turn
  cut.clearClaim();
  await enterScene(w);
  try {
    await handler(w, submit);
  } finally {
    mount(controls);
    stage.voteUnpick();
  }
}

// ───────────── helpers ─────────────

function btn(label, cls, onclick) {
  return h(`button.btn${cls ? '.' + cls.split(' ').join('.') : ''}`, { onclick: (e) => { e.stopPropagation(); onclick(); } }, label);
}

// The text box + a column of buttons inside the dialogue box. `quote` is the line being answered,
// shown above the box; `suggest` are ready-made lines the player can click to fill in.
function textTurn({ placeholder, hint, tone, actions, quote = null, suggest = [] }) {
  const ta = dlg.inputMode({ placeholder, hint: suggest.length ? '' : hint, tone, value: draft });
  ta.addEventListener('input', () => { draft = ta.value; });
  const box = ta.closest('.dlg');
  if (actions.length) box.appendChild(h('div.dlg-actions', actions));
  const chipRow = h('div.chips.attach');
  box.appendChild(chipRow);
  if (quote) box.appendChild(h('div.quote', h('b', isMe(quote.seatId) ? t('turn.youSaid') : nameOf(quote.seatId)), quote.text));
  if (suggest.length) {
    box.classList.add('has-suggest');
    box.appendChild(h('div.chips.suggest-in', suggest.map((p) => h('span.chip', { onclick: (e) => { e.stopPropagation(); ta.value = draft = p; ta.focus(); } }, p))));
  }
  const setChips = (list) => mount(chipRow, list);
  return { ta, setChips };
}

// The latest line the player is answering
function lastLine(filter) {
  for (let i = S.history.length - 1; i >= 0; i--) {
    const e = S.history[i];
    if ((e.type === 'speech' || e.type === 'chat') && !isMe(e.seatId) && filter(e)) return e;
    if (e.type === 'challenge' || e.type === 'system') return null;
  }
  return null;
}

function claimChip(c, onRemove) {
  return h('span.chip', { onclick: (e) => { e.stopPropagation(); onRemove(); } }, h('b', t('turn.claim')), claimLine(S.game.playerSeatId, c).replace(/^[^-]+- /, ''), h('span.x', '✕'));
}

function defaultClaimText(c) {
  const who = c.target ? nameOf(c.target) : '';
  const wolf = c.result === 'wolf';
  if (c.role === 'staybehind') return c.target ? t('say.staybehindP', { t: who }) : t('say.staybehind');
  if (!c.target) return t('say.role', { role: t(`role.${c.role}`) });
  if (c.role === 'engineer') return t(wolf ? 'say.engWolf' : 'say.engHuman', { t: who });
  if (c.role === 'doctor') return t(wolf ? 'say.docWolf' : 'say.docHuman', { t: who });
  return t('say.guard', { t: who });
}

// Draws a turn's controls with `trigger(send)` and resolves with the body passed to send(). The
// controls are drawn again when the language changes (relang); what the player typed is kept (draft).
let redraw = null;
function waitForSend(trigger) {
  return new Promise((resolve) => {
    // The buttons go at once; if the server refuses the move, the next waitForSend draws them again
    const send = (body) => { redraw = null; mount(controls); resolve(body); };
    redraw = () => trigger(send);
    trigger(send);
  });
}

// The language changed: draw the controls of the turn on screen again
export function relang() {
  redraw?.();
}

// ───────────── handlers ─────────────

async function speakTurn(w, submit) {
  stage.showSpeaker(S.game.playerSeatId);
  let claim = null;
  for (;;) {
    const body = await waitForSend((send) => {
      // eslint-disable-next-line prefer-const
      let ui;
      const showClaimChip = () => ui.setChips(claim ? [claimChip(claim, () => { claim = null; showClaimChip(); })] : []);
      ui = textTurn({
        placeholder: t('turn.speakPh'),
        hint: w.hint,
        actions: [
          btn(t('turn.speak'), 'primary', () => {
            const text = ui.ta.value.trim() || (claim ? defaultClaimText(claim) : '');
            if (!text) return ov.toast(t('turn.writeFirst'), 'info');
            send({ text, claim: claim || undefined });
          }),
          S.game.ui.claimKit?.canClaim.length ? btn(t('turn.present'), '', async () => {
            const c = await ov.claimBuilder();
            if (!c) return;
            claim = c;
            if (!ui.ta.value.trim()) ui.ta.value = draft = defaultClaimText(c);
            showClaimChip();
          }) : null,
          btn(t('turn.silent'), 'ghost', () => send({ skip: true })),
        ],
      });
      showClaimChip();
    });
    if (await submit(body)) break;
  }
  draft = '';
}

async function challengeTurn(w, submit) {
  stage.clearSpeaker();
  for (;;) {
    const body = await waitForSend((send) => {
      dlg.show({ text: sys(w.hint) });
      const box = $('.dlg');
      box.appendChild(h('div.dlg-actions',
        btn(t('turn.challenge'), 'primary pulse', async () => {
          const id = await ov.pickTarget({ title: t('turn.raiseTitle'), sub: t('turn.raiseSub'), options: w.options, confirmLabel: t('turn.raiseGo'), theme: 'kill', cancel: true });
          if (id) send({ target: id });
        }),
        btn(t('turn.letPass'), 'ghost', () => send({ skip: true }))));
    });
    if (await submit(body)) break;
  }
}

async function confrontTurn(w, submit) {
  // The header counts rounds by the challenger's lines; on the player's own turn it shows the engine's
  // round, the one this turn's hint names (it is one ahead when the player challenged and the accused has answered)
  if (S.confront && S.game.ui?.confront?.round) S.confront.turnRound = S.game.ui.confront.round;
  stage.updateConfront();
  let claim = null;
  let witness = null;
  for (;;) {
    const body = await waitForSend((send) => {
      const ui = textTurn({ placeholder: t('turn.pressPh'), hint: w.hint, actions: [], quote: lastLine((e) => !!(e.cRole || e.testimony)) });
      const chips = () => ui.setChips([
        claim ? claimChip(claim, () => { claim = null; chips(); }) : null,
        witness ? h('span.chip', { onclick: (e) => { e.stopPropagation(); witness = null; chips(); } }, h('b', t('tag.witness')), nameOf(witness), h('span.x', '✕')) : null,
      ]);
      chips();
      const wit = S.game.ui.witnessOptions || [];
      mount(controls, h('div.actbar',
        btn(t('turn.press'), 'primary', () => {
          const text = ui.ta.value.trim() || (claim ? defaultClaimText(claim) : '');
          if (!text) return ov.toast(t('turn.writeLine'), 'info');
          send({ text, witness: witness || undefined, claim: claim || undefined });
        }),
        h(`button.btn${wit.length ? '' : ''}`, { disabled: !wit.length, onclick: async (e) => {
          e.stopPropagation();
          const id = await ov.pickTarget({ title: t('turn.callTitle'), sub: t('turn.callSub'), options: wit, confirmLabel: t('turn.callGo'), cancel: true });
          if (id) { witness = id; chips(); }
        } }, t('turn.callWitness')),
        S.game.ui.claimKit?.canClaim.length ? btn(t('turn.present'), '', async () => {
          const c = await ov.claimBuilder();
          if (!c) return;
          claim = c;
          if (!ui.ta.value.trim()) ui.ta.value = draft = defaultClaimText(c);
          chips();
        }) : null,
        btn(t('turn.endConfront'), 'danger', () => send({ end: true, text: ui.ta.value.trim() || undefined }))));
    });
    if (await submit(body)) break;
  }
  draft = '';
}

async function testifyTurn(w, submit) {
  stage.updateConfront();
  let claim = null;
  for (;;) {
    const body = await waitForSend((send) => {
      const ui = textTurn({ placeholder: t('turn.testifyPh'), hint: w.hint, actions: [], quote: lastLine((e) => !!e.cRole) });
      if (claim) ui.setChips([claimChip(claim, () => { claim = null; ui.setChips([]); })]);
      mount(controls, h('div.actbar',
        btn(t('turn.testify'), 'primary', () => {
          const text = ui.ta.value.trim() || (claim ? defaultClaimText(claim) : '');
          if (!text) return ov.toast(t('turn.writeTestimony'), 'info');
          send({ text, claim: claim || undefined });
        }),
        S.game.ui.claimKit?.canClaim.length ? btn(t('turn.present'), '', async () => {
          const c = await ov.claimBuilder();
          if (!c) return;
          claim = c;
          if (!ui.ta.value.trim()) ui.ta.value = draft = defaultClaimText(c);
          ui.setChips([claimChip(c, () => { claim = null; ui.setChips([]); })]);
        }) : null,
        btn(t('turn.refuse'), 'ghost', () => send({ skip: true, text: ui.ta.value.trim() || undefined }))));
    });
    if (await submit(body)) break;
  }
  draft = '';
}

async function voteTurn(w, submit) {
  stage.updateVoteBoard();
  for (;;) {
    const body = await waitForSend((send) => {
      dlg.show({ text: sys(w.hint) });
      stage.voteUnpick();
      let picked = null;
      const go = h('button.btn.primary', { disabled: true, onclick: (e) => { e.stopPropagation(); if (picked) send({ target: picked }); } }, t('turn.castVote'));
      $('.dlg').appendChild(h('div.dlg-actions', go));
      (async () => {
        for (;;) {
          picked = await stage.votePick(w.options);
          go.disabled = false;
          go.textContent = t('turn.voteFor', { t: nameOf(picked) });
        }
      })();
    });
    if (await submit(body)) break;
  }
}

async function freePickTurn(w, submit) {
  for (;;) {
    dlg.show({ text: sys(w.hint) });
    const id = await ov.pickTarget({
      title: w.session === 2 ? t('turn.afternoon') : t('turn.lateMorning'),
      sub: t('turn.findSub'),
      options: w.options,
      skipLabel: t('turn.keepToSelf'),
      confirmLabel: t('turn.goFind'),
    });
    if (id === undefined) continue;
    if (await submit(id ? { target: id } : { skip: true })) break;
  }
}

const CHAT_PROMPTS = () => ['sug.suspect', 'sug.lastNight', 'sug.trust', 'sug.together', 'sug.claims'].map((k) => t(k));

async function chatTurn(w, submit) {
  stage.updateChat(S.game.playerSeatId);
  let claim = null;
  for (;;) {
    const body = await waitForSend((send) => {
      const ui = textTurn({
        placeholder: t('turn.chatPh', { name: nameOf(w.partner) }),
        hint: w.hint,
        tone: 'private',
        quote: lastLine((e) => e.type === 'chat' && e.seatId === w.partner),
        suggest: CHAT_PROMPTS(),
        actions: [
          btn(t('turn.sayIt'), 'primary', () => {
            const text = ui.ta.value.trim() || (claim ? defaultClaimText(claim) : '');
            if (!text) return ov.toast(t('turn.writeOrEnd'), 'info');
            send({ text, claim: claim || undefined });
          }),
          S.game.ui.claimKit?.canClaim.length ? btn(t('turn.confide'), '', async () => {
            const c = await ov.claimBuilder({ mode: 'private' });
            if (!c) return;
            claim = c;
            if (!ui.ta.value.trim()) ui.ta.value = draft = defaultClaimText(c);
            ui.setChips([claimChip(c, () => { claim = null; ui.setChips([]); })]);
          }) : null,
          btn(t('turn.endTalk'), 'ghost', () => send({ end: true })),
        ],
      });
      if (claim) ui.setChips([claimChip(claim, () => { claim = null; ui.setChips([]); })]);
    });
    if (await submit(body)) break;
  }
  draft = '';
}

async function wolfTalkTurn(w, submit) {
  for (;;) {
    const body = await waitForSend((send) => {
      const ui = textTurn({
        placeholder: t('turn.whisperPh'),
        hint: w.hint,
        tone: 'wolf',
        actions: [
          btn(t('turn.propose'), 'danger', async () => {
            const text = ui.ta.value.trim();
            if (!text) return ov.toast(t('turn.whyFirst'), 'info');
            const id = await ov.pickTarget({ title: t('turn.proposeTitle'), sub: t('turn.proposeSub'), options: w.options, confirmLabel: t('turn.proposeGo'), theme: 'kill', cancel: true });
            if (id) send({ text, target: id });
          }),
        ],
      });
    });
    if (await submit(body)) break;
  }
  draft = '';
}

const PICK_THEME = {
  night_kill: { title: 'turn.preyTitle', theme: 'kill', confirm: 'turn.attack' },
  night_guard: { title: 'turn.guardTitle', theme: 'guard', confirm: 'turn.protect' },
  night_check: { title: 'turn.scanTitle', theme: 'scan', confirm: 'turn.scan' },
};

async function pickTurn(w, submit) {
  const th = PICK_THEME[w.kind] || { title: 'turn.choose', theme: '', confirm: 'confirm' };
  for (;;) {
    dlg.show({ text: sys(w.hint) });
    const id = await ov.pickTarget({ title: t(th.title), sub: sys(w.hint), options: w.options, confirmLabel: t(th.confirm), theme: th.theme });
    if (!id) continue;
    if (await submit({ target: id })) break;
  }
}

const HANDLERS = {
  speak: speakTurn,
  challenge: challengeTurn,
  confront_turn: confrontTurn,
  testify: testifyTurn,
  vote: voteTurn,
  free_pick: freePickTurn,
  chat: chatTurn,
  wolf_talk: wolfTalkTurn,
  night_kill: pickTurn,
  night_guard: pickTurn,
  night_check: pickTurn,
  rewind: rewindTurn, // the player has died (server/timeline.js)
};

export { isMe };
