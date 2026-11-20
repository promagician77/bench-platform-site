// One way for the pages to call the API, whichever mode they run in:
//   server: fetch() to /api with an HttpOnly session cookie
//   demo:   the same API in a browser worker (see worker.js)
const MODE = (window.BENCH_CONFIG && window.BENCH_CONFIG.mode) || 'demo';
let worker = null;
let seq = 0;
const waiting = new Map();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const w = waiting.get(e.data.id);
      if (w) { waiting.delete(e.data.id); w(e.data.res); }
    };
  }
  return worker;
}
const viaWorker = (msg) => new Promise((res) => { const id = ++seq; waiting.set(id, res); getWorker().postMessage({ id, ...msg }); });

export class ApiError extends Error {
  constructor(status, body) { super(body.error || 'Request failed'); this.status = status; this.body = body; }
}

export async function api(method, path, { query, body } = {}) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')) : '';
  let status, data;
  if (MODE === 'server') {
    const r = await fetch(path + qs, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'bench' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    status = r.status;
    data = await r.json().catch(() => ({}));
  } else {
    const res = await viaWorker({ req: { method, path, query: query ? Object.fromEntries(new URLSearchParams(qs.slice(1))) : {}, body, token: sessionStorage.getItem('bench-token') } });
    if (res.token) sessionStorage.setItem('bench-token', res.token);
    if (res.clear) sessionStorage.removeItem('bench-token');
    status = res.status;
    data = res.body;
  }
  if (status >= 400) throw new ApiError(status, data || {});
  return data;
}

export const mode = MODE;
export async function resetDemo() {
  sessionStorage.removeItem('bench-token');
  return viaWorker({ reset: true });
}
