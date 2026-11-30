// menu.js: the hidden menu's template (pure part) and the About text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMenuTemplate, aboutText, aiProviders } from '../src/menu.js';
import { tr, STRINGS } from '../src/shell/strings.js';

const names = ['settings', 'restartServer', 'openLogs', 'quit', 'fullscreen', 'reload', 'devtools', 'about'];
const handlers = () => {
  const calls = [];
  const h = Object.fromEntries(names.map((n) => [n, () => calls.push(n)]));
  return { h, calls };
};
const flat = (tpl) => tpl.flatMap((m) => m.submenu.filter((i) => i.type !== 'separator'));

test('Game, View and Help menus with the items of requirement 6', () => {
  const { h } = handlers();
  const tpl = buildMenuTemplate((k) => tr('en', k), h, { dev: true });
  assert.deepEqual(tpl.map((m) => m.label), ['&Game', '&View', '&Help']);
  assert.deepEqual(tpl[0].submenu.filter((i) => i.type !== 'separator').map((i) => i.label), ['Settings…', 'Restart game server', 'Open logs folder', 'Quit']);
  assert.deepEqual(tpl[1].submenu.map((i) => i.label), ['Toggle fullscreen', 'Reload', 'Developer tools']);
  assert.deepEqual(tpl[2].submenu.map((i) => i.label), ['About Hollow Lantern']);
});

test('accelerators are shown but not registered (window.js handles the keys, so nothing fires twice)', () => {
  const { h } = handlers();
  const items = flat(buildMenuTemplate((k) => tr('en', k), h, { dev: true }));
  const acc = Object.fromEntries(items.filter((i) => i.accelerator).map((i) => [i.label, i.accelerator]));
  assert.deepEqual(acc, {
    'Settings…': 'CmdOrCtrl+,',
    Quit: 'CmdOrCtrl+Q',
    'Toggle fullscreen': 'F11',
    Reload: 'CmdOrCtrl+R',
    'Developer tools': 'CmdOrCtrl+Shift+I',
  });
  for (const i of items) if (i.accelerator) assert.equal(i.registerAccelerator, false, i.label);
});

test('Developer tools only in dev', () => {
  const { h } = handlers();
  const labels = flat(buildMenuTemplate((k) => tr('en', k), h, { dev: false })).map((i) => i.label);
  assert.ok(!labels.includes('Developer tools'));
});

test('each item calls its handler', () => {
  const { h, calls } = handlers();
  for (const i of flat(buildMenuTemplate((k) => tr('en', k), h, { dev: true }))) i.click();
  assert.deepEqual(calls.sort(), [...names].sort());
});

test('Chinese menu is wholly Chinese (only the product name stays)', () => {
  const { h } = handlers();
  const tpl = buildMenuTemplate((k) => tr('zh', k), h, { dev: true });
  const labels = [...tpl.map((m) => m.label), ...flat(tpl).map((i) => i.label)];
  for (const l of labels) assert.ok(!/[A-Za-z]{2,}/.test(l.replace(/Hollow Lantern|&[GVH]/g, '')), l);
});

test('aiProviders: the providers with a key, from /api/status (older servers: Anthropic only)', () => {
  const st = {
    model: 'claude-haiku-5-5',
    hasKey: false,
    providers: {
      anthropic: { name: 'Anthropic', model: 'claude-haiku-5-5', hasKey: false, keyEnv: 'ANTHROPIC_API_KEY' },
      deepseek: { name: 'DeepSeek', model: 'deepseek-flash', hasKey: true, keyEnv: 'DEEPSEEK_API_KEY' },
      openai: { name: 'OpenAI', model: 'gpt-6-luna', hasKey: true, keyEnv: 'OPENAI_API_KEY' },
    },
  };
  assert.deepEqual(aiProviders(st), [{ name: 'DeepSeek', model: 'deepseek-flash' }, { name: 'OpenAI', model: 'gpt-6-luna' }]);
  assert.deepEqual(aiProviders({ model: 'claude-haiku-5-5', hasKey: true }), [{ name: 'Anthropic', model: 'claude-haiku-5-5' }]);
  assert.deepEqual(aiProviders({ model: 'claude-haiku-5-5', hasKey: false }), []);
  assert.deepEqual(aiProviders(null), []);
});

test('About: version, the AI providers with a key (or Mock), Electron and Node', () => {
  const t = (k, v) => tr('en', k, v);
  const two = aboutText(t, { version: '0.1.0', providers: [{ name: 'Anthropic', model: 'claude-haiku-5-5' }, { name: 'DeepSeek', model: 'deepseek-flash' }], electron: '45.5.0', node: '24.22.3' });
  assert.equal(two.message, 'Hollow Lantern');
  assert.match(two.detail, /Version 0\.1\.0/);
  assert.match(two.detail, /Anthropic \(claude-haiku-5-5\), DeepSeek \(deepseek-flash\)/);
  assert.match(two.detail, /Electron 45\.5\.0 · Node 24\.22\.3/);
  const mock = aboutText(t, { version: '0.1.0', providers: [], electron: '1', node: '2' });
  assert.match(mock.detail, /offline \(Mock\)/);
  const down = aboutText(t, { version: '0.1.0', electron: '1', node: '2' });
  assert.ok(!/null|undefined/.test(down.detail));
  const zh = aboutText((k, v) => tr('zh', k, v), { version: '0.1.0', providers: [{ name: 'OpenAI', model: 'gpt-6-luna' }], electron: '1', node: '2' });
  assert.match(zh.detail, /OpenAI（gpt-6-luna）/);
  assert.ok(STRINGS.zh['about.title']);
});