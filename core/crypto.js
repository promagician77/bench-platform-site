// Encryption and passwords with WebCrypto, so the same code runs in Node and in a
// browser worker.
//
// Envelope encryption: a master key (Azure Key Vault in production) wraps one data
// key per survey year; each answer is encrypted with AES-256-GCM using that year's
// key. The company, year and metric are bound in as associated data, so a value
// copied onto another company's row fails to decrypt instead of being misread.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = {
  from: (buf) => {
    const a = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
    return btoa(s);
  },
  to: (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0)),
};

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function randomToken(n = 32) {
  return b64.from(randomBytes(n)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(text) {
  return b64.from(await subtle.digest('SHA-256', enc.encode(text)));
}

export async function importMasterKey(raw) {
  return subtle.importKey('raw', raw, { name: 'AES-KW' }, false, ['wrapKey', 'unwrapKey']);
}

export async function newMasterKey() {
  return subtle.generateKey({ name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

export async function newDataKey(master) {
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const wrapped = await subtle.wrapKey('raw', key, master, { name: 'AES-KW' });
  return { key, wrapped: b64.from(wrapped) };
}

export async function unwrapDataKey(master, wrapped) {
  return subtle.unwrapKey('raw', b64.to(wrapped), master, { name: 'AES-KW' }, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

// Re-wraps a data key under a new master key (key rotation without touching data).
export async function rewrap(oldMaster, newMaster, wrapped) {
  const key = await unwrapDataKey(oldMaster, wrapped);
  return b64.from(await subtle.wrapKey('raw', key, newMaster, { name: 'AES-KW' }));
}

export async function encryptValue(key, aad, value) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(value)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return b64.from(out);
}

export async function decryptValue(key, aad, blob) {
  const bytes = b64.to(blob);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: enc.encode(aad) }, key, bytes.subarray(12));
  return JSON.parse(dec.decode(pt));
}

export const aadFor = (companyId, year, metric) => `${companyId}|${year}|${metric}`;

// Passwords: PBKDF2-HMAC-SHA256, 600,000 iterations, random 16-byte salt.
export const PBKDF2_ITERATIONS = 600000;

export async function hashPassword(password, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(16);
  const bits = await derive(password, salt, iterations);
  return `pbkdf2$${iterations}$${b64.from(salt)}$${b64.from(bits)}`;
}

async function derive(password, salt, iterations) {
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
}

export async function verifyPassword(password, stored) {
  const [kind, it, salt, hash] = String(stored || '').split('$');
  if (kind !== 'pbkdf2') return false;
  const bits = b64.from(await derive(password, b64.to(salt), Number(it)));
  if (bits.length !== hash.length) return false;
  let x = 0;
  for (let i = 0; i < bits.length; i++) x |= bits.charCodeAt(i) ^ hash.charCodeAt(i);
  return x === 0;
}
