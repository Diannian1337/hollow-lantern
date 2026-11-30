import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS, tr } from '../src/shell/strings.js';
import { PROVIDERS } from '../src/settings-model.js';

test('en and zh have exactly the same keys', () => {
  const en = Object.keys(STRINGS.en).sort();
  const zh = Object.keys(STRINGS.zh).sort();
  assert.deepEqual(zh, en);
});

test('no empty values', () => {
  for (const lang of ['en', 'zh']) {
    for (const [k, v] of Object.entries(STRINGS[lang])) {
      assert.equal(typeof v, 'string', `${lang}.${k}`);
      assert.ok(v.trim().length > 0, `${lang}.${k} is empty`);
    }
  }
});

test('placeholders match between languages', () => {
  const vars = (s) => (s.match(/\{\w+\}/g) || []).sort();
  for (const k of Object.keys(STRINGS.en)) assert.deepEqual(vars(STRINGS.zh[k]), vars(STRINGS.en[k]), k);
});

test('each language is whole: no CJK in en, no long English words in zh text', () => {
  for (const [k, v] of Object.entries(STRINGS.en)) assert.ok(!/[\u3400-\u9fff]/.test(v), `en.${k}`);
  // Allowed Latin in zh: product and model names, API, Claude, Anthropic, key fragments, F11, Ctrl and the like.
  const allowed = /^(Hollow|Lantern|API|Anthropic|Claude|Haiku|Flash|Luna|Mock|Electron|Node|Ctrl|Alt|Enter|Esc|F11|Shift|sk|ant|lab|env|ANTHROPIC_API_KEY|DeepSeek|OpenAI|GPT|DEEPSEEK_API_KEY|OPENAI_API_KEY|deepseek|openai|proj|HTTP|SmartScreen|Windows|code|status|version|model|claude|haiku|desktop|log)$/i;
  for (const [k, v] of Object.entries(STRINGS.zh)) {
    const words = v.replace(/\{\w+\}/g, '').match(/[A-Za-z_]{3,}/g) || [];
    for (const w of words) assert.ok(allowed.test(w), `zh.${k} contains "${w}"`);
  }
});

test('tr substitutes variables and falls back to en, then to the key', () => {
  assert.equal(tr('en', 'about.version', { version: '1.2.3' }), STRINGS.en['about.version'].replace('{version}', '1.2.3'));
  assert.equal(tr('xx', 'menu.game'), STRINGS.en['menu.game']);
  assert.equal(tr('zh', 'no.such.key'), 'no.such.key');
});

test('each provider is labeled with its fixed model in both languages; no model choice strings remain', () => {
  for (const lang of ['en', 'zh']) {
    for (const p of PROVIDERS) {
      const label = tr(lang, 'settings.provider', { name: p.name, model: p.modelName });
      assert.ok(label.includes(p.name) && label.includes(p.modelName), `${lang} ${p.id}: ${label}`);
    }
    for (const k of Object.keys(STRINGS[lang])) {
      assert.ok(!k.startsWith('model.') && !/^settings\.(model|logs)/.test(k), `${lang}.${k} is left over`);
    }
    for (const v of Object.values(STRINGS[lang])) assert.ok(!/Sonnet|Opus/.test(v), `${lang}: ${v}`);
  }
  assert.equal(tr('en', 'settings.provider', { name: 'Anthropic', model: 'Claude Haiku 5.5' }), 'Anthropic (Claude Haiku 5.5)');
});

test('the in-game note says that saving ends the game and that Cancel keeps it, naming the Cancel button', () => {
  assert.match(STRINGS.en['settings.gameWarning'], /end/i);
  assert.ok(STRINGS.en['settings.gameWarning'].includes(STRINGS.en['settings.cancel']));
  assert.match(STRINGS.zh['settings.gameWarning'], /结束/);
  assert.ok(STRINGS.zh['settings.gameWarning'].includes(STRINGS.zh['settings.cancel']));
});

test('zh Mock wording matches the game (离线模式)', () => {
  assert.ok(STRINGS.zh['settings.playOffline'].includes('离线模式'));
});

test('every provider has its key label and placeholder in both languages', () => {
  for (const p of PROVIDERS) {
    for (const lang of ['en', 'zh']) {
      for (const k of [`settings.key.${p.id}`, `settings.keyPlaceholder.${p.id}`]) assert.ok(STRINGS[lang][k], `${lang} ${k}`);
    }
  }
});