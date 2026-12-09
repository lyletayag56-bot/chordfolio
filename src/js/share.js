// The shared library this device is connected to, if any: where it is remembered, and joining or starting one.
// The device's own library stays under its own key, untouched, and comes back when the shared one is left.
import { local } from './util.js';
import { inArtifact } from './platform.js';
import { deriveKeys, openVault, cleanName, KINDS } from './vault.js';
import { createSync } from './sync.js';

export const PERSONAL_KEY = 'chordfolio.library.v1';
export const SHARED_KEY = 'chordfolio.shared.v1';
export const MIN_NAME = 3;
export const MIN_PASSWORD = 8;

// A Claude artifact may not reach other sites, and keeps each viewer's library in their account instead.
export const sharingAvailable = !inArtifact && typeof WebSocket !== 'undefined' && typeof crypto !== 'undefined' && !!crypto.subtle;

export function savedShare() {
  const s = local.get(SHARED_KEY);
  return s && s.keys && s.keys.secret && s.keys.pub && s.keys.seal && s.keys.tag && s.records ? s : null;
}

export function recordsFrom(saved) {
  const out = { songs: new Map(), sets: new Map(), meta: new Map() };
  for (const kind of KINDS) {
    for (const [id, r] of Object.entries((saved && saved.records && saved.records[kind]) || {})) {
      if (r && Number.isFinite(r.t)) out[kind].set(id, r);
    }
  }
  return out;
}

// Returns the text written, or '' when the browser would not keep it.
export function saveShare(saved, records) {
  const plain = { songs: {}, sets: {}, meta: {} };
  for (const kind of KINDS) for (const [id, r] of records[kind]) plain[kind][id] = r;
  const text = JSON.stringify({ v: 1, keys: saved.keys, since: saved.since, records: plain });
  try { window.localStorage.setItem(SHARED_KEY, text); return text; } catch { return ''; }
}

// The saved copy exactly as it is kept: another open tab may have written it since this one last looked.
export function storedShare() {
  try { return window.localStorage.getItem(SHARED_KEY) || ''; } catch { return ''; }
}

// The records in a saved copy that belongs to the same library, or null.
export function recordsIn(text, pub) {
  if (!text) return null;
  let s;
  try { s = JSON.parse(text); } catch { return null; }
  return s && s.keys && s.keys.pub === pub && s.records ? recordsFrom(s) : null;
}

export const forgetShare = () => local.remove(SHARED_KEY);

// Looks the library up in the stores and, when all is well, remembers it on this device. The page is then
// reloaded by the caller to open it. Throws { code: 'name' | 'password' | 'unreachable' | 'notfound' |
// 'exists' | 'storage', found }.
//   create  start a new library (refused with 'exists' when one answers to this name and password)
//   bring   put this device's own songs and sets into it
export async function connectShare({ name, password, create = false, bring = false, joinIfExists = false, sync = {} }) {
  if (cleanName(name).length < MIN_NAME) throw { code: 'name' };
  if (String(password || '').length < MIN_PASSWORD) throw { code: 'password' };
  const keys = await deriveKeys(name, password);
  const vault = await openVault(keys);
  const records = { songs: new Map(), sets: new Map(), meta: new Map() };
  const engine = createSync({ vault, records, ...sync });
  engine.start();
  const st = await engine.settle(sync.wait || 15000, sync.grace || 2500);
  engine.stop();
  const found = records.songs.size + records.sets.size;
  const exists = found > 0 || records.meta.size > 0;
  if (!st.caught) throw { code: 'unreachable' };
  if (create && exists && !joinIfExists) throw { code: 'exists', found };
  if (!create && !exists) throw { code: 'notfound' };
  // the library's note about itself: without it a library nobody has changed yet could not be found
  const note = records.meta.get('library');
  if (note && note.d && typeof note.d.name === 'string' && cleanName(note.d.name).toLowerCase() === keys.name.toLowerCase()) keys.name = cleanName(note.d.name);
  else if (!note) records.meta.set('library', { t: 0, d: { id: 'library', name: keys.name, started: Date.now() }, dirty: true });
  let brought = 0;
  if (bring) {
    const own = local.get(PERSONAL_KEY) || {};
    for (const kind of ['songs', 'sets']) {
      for (const doc of Object.values(own[kind] || {})) {
        if (!doc || !doc.id || records[kind].has(doc.id)) continue;
        // joining a library that exists: do not carry over this device's removals of starter songs
        if (exists && doc.deleted) continue;
        records[kind].set(doc.id, { t: 0, d: doc, dirty: true });
        brought++;
      }
    }
  }
  if (!saveShare({ keys, since: Date.now() }, records)) throw { code: 'storage' };
  return { name: keys.name, found, brought };
}
