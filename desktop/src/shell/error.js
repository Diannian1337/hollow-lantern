// The error page shown in the main window when the game server cannot run (code=start|crash|port).
import { tr } from './strings.js';

const q = new URLSearchParams(location.search);
const lang = q.get('lang') === 'zh' ? 'zh' : 'en';
const code = ['start', 'crash', 'port'].includes(q.get('code')) ? q.get('code') : 'start';
const $ = (id) => document.getElementById(id);
const api = window.hollowShell;

document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
for (const el of document.querySelectorAll('[data-t]')) el.textContent = tr(lang, el.dataset.t);
$('title').textContent = tr(lang, 'error.title');
$('what').textContent = tr(lang, `error.${code}`);
const reason = q.get('reason');
if (reason) $('reason').textContent = tr(lang, 'error.reason', { reason });

$('retry').addEventListener('click', async () => {
  for (const id of ['retry', 'logs', 'quit']) $(id).disabled = true;
  $('status').textContent = tr(lang, 'error.retrying');
  // On success the main process loads the title; on failure it loads this page again with the new reason.
  await api.retry();
});
$('logs').addEventListener('click', () => api.openLogs());
$('quit').addEventListener('click', () => api.quit());
$('retry').focus();
