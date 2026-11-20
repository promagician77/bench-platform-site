// Demo mode: the real server code (core/api.js) running in a background worker in
// the visitor's browser, on SQLite compiled to WebAssembly. Data and the encryption
// master key stay in this browser (IndexedDB). Nothing is sent anywhere.
import initSqlJs from './vendor/sql-wasm-esm.js';
import { wrapSqlJs } from '../core/db.js';
import { createApi } from '../core/api.js';
import { seed } from '../core/seed.js';
import { newMasterKey } from '../core/crypto.js';

const STORE = 'bench-demo-v1';
let api = null;
let raw = null;
let ready = null;

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(STORE, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kv(op, key, value) {
  const d = await idb();
  return new Promise((res, rej) => {
    const tx = d.transaction('kv', op === 'get' ? 'readonly' : 'readwrite');
    const st = tx.objectStore('kv');
    const r = op === 'get' ? st.get(key) : op === 'del' ? st.delete(key) : st.put(value, key);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function boot(fresh) {
  const SQL = await initSqlJs({ locateFile: () => new URL('./vendor/sql-wasm.wasm', import.meta.url).href });
  let master = fresh ? null : await kv('get', 'master');
  const bytes = fresh ? null : await kv('get', 'db');
  if (!master || !bytes) {
    master = await newMasterKey(); // non-extractable: the browser will not hand out its bytes
    raw = new SQL.Database();
    api = createApi({ db: wrapSqlJs(raw), master });
    await seed(api, wrapSqlJs(raw));
    await kv('put', 'master', master);
    await save();
  } else {
    raw = new SQL.Database(bytes);
    raw.exec('PRAGMA foreign_keys = ON;');
    api = createApi({ db: wrapSqlJs(raw), master });
  }
}

let saveTimer = null;
async function save() {
  clearTimeout(saveTimer);
  await kv('put', 'db', raw.export());
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { queue = queue.then(save); }, 250);
}

// One request at a time, so a save never lands in the middle of another request's transaction.
let queue = Promise.resolve();
async function onRequest({ id, req, reset }) {
  try {
    if (reset) {
      ready = boot(true);
      await ready;
      return self.postMessage({ id, res: { status: 200, body: { ok: true } } });
    }
    if (!ready) ready = boot(false);
    await ready;
    const res = await api.handle(req);
    // Changes are written to IndexedDB before the page is told they are saved.
    if (req.method !== 'GET') await save();
    else if (/\/api\/(report|admin\/(submission|export))/.test(req.path)) saveSoon(); // audit entries for views and exports
    delete res.internal;
    self.postMessage({ id, res });
  } catch (err) {
    self.postMessage({ id, res: { status: 500, body: { error: 'The demo could not start: ' + err.message } } });
  }
}
self.onmessage = (e) => { queue = queue.then(() => onRequest(e.data)); };
