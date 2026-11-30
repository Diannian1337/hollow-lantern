// HTTP API of server.js. Every call that changes a game answers { game } (see README).

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `HTTP ${status}`);
    this.status = status;
    this.body = body || {};
  }
}

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ApiError(0, { error: 'The game server cannot be reached. Is it still running?' });
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// reveal: spectator sees everything. final: the game is over, send the whole truth.
// have / shown (advance): the last entry idx the page holds / has shown, so the server knows how far
// ahead it is and answers as soon as there is something new.
function q(opts = {}) {
  const p = new URLSearchParams();
  if (opts.reveal) p.set('reveal', '1');
  if (opts.final) p.set('final', '1');
  if (opts.have != null) p.set('have', String(opts.have));
  if (opts.shown != null) p.set('shown', String(opts.shown));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const api = {
  status: () => call('GET', '/api/status'),
  assets: () => call('GET', '/api/assets'),
  newGame: (body, opts) => call('POST', `/api/games${q(opts)}`, body),
  get: (id, opts) => call('GET', `/api/games/${encodeURIComponent(id)}${q(opts)}`),
  advance: (id, opts) => call('POST', `/api/games/${encodeURIComponent(id)}/advance${q(opts)}`), // waits for the next beat
  submit: (id, body, opts) => call('POST', `/api/games/${encodeURIComponent(id)}/player${q(opts)}`, body),
};
