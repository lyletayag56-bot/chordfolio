// A shared library's keys, and how one of its songs or sets is sealed for the public stores.
//
// The library's name and password are stretched into three keys: one that signs every change (the stores
// refuse a change to the library without it), one that encrypts what is sent (the stores hold only scrambled
// text), and one that names each item without giving its title away. The password itself is never kept.
import { sha256, concat, hex, unhex, secretFrom, publicKey, sign } from './schnorr.js';

export const KIND = 30078; // "application data": a store keeps the newest item for each key and label
// What a library holds: its songs, its sets, and one note about itself (its name, and that it exists).
export const KINDS = ['songs', 'sets', 'meta'];
export const MAX_SEALED = 100000; // characters; the stores refuse much larger messages
const ROUNDS = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const cleanName = name => String(name || '').trim().replace(/\s+/g, ' ');

const b64 = bytes => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

// The keys, as plain text that can be kept on this device. Takes a second or so: the stretching is slow on
// purpose, so that guessing passwords is slow too.
export async function deriveKeys(name, password, rounds = ROUNDS) {
  const shown = cleanName(name);
  const salt = enc.encode('chordfolio shared library v1\n' + shown.toLowerCase());
  const base = await crypto.subtle.importKey('raw', enc.encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const master = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, 256));
  const part = async label => sha256(concat(master, enc.encode(label)));
  const secret = secretFrom(await part('sign'));
  return { name: shown, secret: hex(secret), pub: hex(publicKey(secret)), seal: hex(await part('seal')), tag: hex(await part('tag')) };
}

// The keys ready for use.
export async function openVault(keys) {
  const aes = await crypto.subtle.importKey('raw', unhex(keys.seal), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { name: keys.name, pub: keys.pub, secret: unhex(keys.secret), aes, tag: keys.tag };
}

// The label an item is stored under: the same on every device, and meaningless without the keys.
export async function labelOf(vault, kind, id) {
  return hex(await sha256(enc.encode(`${vault.tag}\n${kind}\n${id}`))).slice(0, 40);
}

// record: { k: one of KINDS, id, t: time of the change in ms, d: the saved document, or null once deleted }
export async function seal(vault, record) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = enc.encode(JSON.stringify({ k: record.k, id: record.id, t: record.t, d: record.d ?? null }));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, vault.aes, plain));
  const content = b64(concat(iv, sealed));
  if (content.length > MAX_SEALED) throw { code: 'too_large' };
  const event = { pubkey: vault.pub, created_at: Math.floor(record.t / 1000), kind: KIND, tags: [['d', await labelOf(vault, record.k, record.id)]], content };
  const id = await sha256(enc.encode(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content])));
  event.id = hex(id);
  event.sig = hex(await sign(id, vault.secret));
  return event;
}

// The record inside an item from a store, or null when it was not made with this library's keys.
export async function unseal(vault, event) {
  try {
    if (!event || event.kind !== KIND || event.pubkey !== vault.pub || typeof event.content !== 'string' || event.content.length > MAX_SEALED * 2) return null;
    const raw = unb64(event.content);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, vault.aes, raw.subarray(12));
    const r = JSON.parse(dec.decode(plain));
    if (!r || !KINDS.includes(r.k) || typeof r.id !== 'string' || !r.id || !Number.isFinite(r.t)) return null;
    const label = (event.tags || []).find(t => Array.isArray(t) && t[0] === 'd');
    if (!label || label[1] !== await labelOf(vault, r.k, r.id)) return null;
    return { k: r.k, id: r.id, t: r.t, d: r.d && typeof r.d === 'object' ? r.d : null };
  } catch { return null; }
}
