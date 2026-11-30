// Checks the character voices of a running game server (node server.js), the way the page uses them:
//   1. /api/status says voice: true; { warm: true } answers 204; the player and Chinese text answer 204
//   2. four lines asked at once all come back as audio/wav, while /api/status keeps answering quickly
//      (the model runs in a worker thread: the server must never be held up while a line is made)
//   3. a line the page drops before it is made is skipped: the line after it is made right after the one before
//   node tools/voice-server-check.mjs [base-url=http://localhost:5180]
const base = (process.argv[2] || process.env.BASE || 'http://localhost:5180').replace(/\/$/, '');
const now = () => performance.now();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const voice = (body, signal) =>
  fetch(`${base}/api/voice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });

let failures = 0;
function check(ok, what, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
}

// /api/status round trips until stop() is called; resolves to their times in ms
function pollStatus() {
  let on = true;
  const times = [];
  const done = (async () => {
    while (on) {
      const t = now();
      await (await fetch(`${base}/api/status`)).json();
      times.push(now() - t);
      await wait(100);
    }
    return times;
  })();
  return { stop: () => ((on = false), done) };
}
const worst = (a) => Math.round(Math.max(0, ...a));

// 1
const status = await (await fetch(`${base}/api/status`)).json();
check(status.voice === true, '/api/status voice: true');
if (status.voice !== true) process.exit(1);
const poll0 = pollStatus();
check((await voice({ warm: true })).status === 204, 'warm answers 204');
check((await voice({ who: 'player', text: 'hello' })).status === 204, 'the player has no voice (204)');
check((await voice({ who: 'vesper', text: '你好' })).status === 204, 'Chinese text is silent (204)');
await wait(4000); // the model loads meanwhile
const load = await poll0.stop();
check(worst(load) < 500, '/api/status keeps answering while the model loads', `worst ${worst(load)} ms`);

// 2
const lines = [
  ['vesper', 'Strange... I feel I have stood on this bridge before. The lights flicker the same way every time.'],
  ['iggy', 'Look, I fixed the reactor twice this week, and nobody even said thanks. Typical.'],
  ['morrow', 'We should keep our heads. Panic is how the last crew lost the ship.'],
  ['laszlo', 'I have checked the logs. Someone opened the airlock at three in the morning, and it was not me.'],
];
const poll1 = pollStatus();
const t1 = now();
const made = await Promise.all(
  lines.map(async ([who, text]) => {
    const r = await voice({ who, text });
    const bytes = (await r.arrayBuffer()).byteLength;
    return { who, ok: r.status === 200 && /audio\/wav/.test(r.headers.get('content-type') || '') && bytes > 44, ms: Number(r.headers.get('x-voice-ms')) };
  }),
);
const all = now() - t1;
const during = await poll1.stop();
for (const m of made) check(m.ok, `${m.who}: audio/wav`, `made in ${m.ms} ms`);
check(worst(during) < 500, '/api/status keeps answering while lines are made', `${during.length} calls in ${Math.round(all)} ms, worst ${worst(during)} ms`);

// 3: A, B, C asked in order; B is dropped at once. C should be made right after A.
const long = (s) => `${s} The engines hum, the corridors are cold, and every voice on this deck sounds a little too calm tonight.`;
const t3 = now();
const a = voice({ who: 'rue', text: long('First of three.') }).then(async (r) => (await r.arrayBuffer(), Number(r.headers.get('x-voice-ms'))));
await wait(20);
const ctrl = new AbortController();
const b = voice({ who: 'bram', text: long('Second of three, which nobody wants.') }, ctrl.signal).catch((e) => e.name);
await wait(20);
const c = voice({ who: 'juno', text: long('Third of three.') }).then(async (r) => (await r.arrayBuffer(), Number(r.headers.get('x-voice-ms'))));
await wait(50);
ctrl.abort();
const aMs = await a;
const aAt = now() - t3;
const cMs = await c;
const cAt = now() - t3;
await b;
// If B had been made, C would end about one more line later than A's end plus C's own making time.
const slack = cAt - aAt - cMs;
check(slack < Math.min(aMs, cMs) * 0.6, 'a dropped line is skipped', `A done at ${Math.round(aAt)} ms, C made in ${cMs} ms and done at ${Math.round(cAt)} ms`);

console.log(failures ? `${failures} check(s) failed` : 'all voice checks passed');
process.exit(failures ? 1 : 0);
