// The library and the sets, kept in the viewer's private store when the page runs as a Claude artifact,
// otherwise in this browser, or, when the device has joined a shared library, in step with the other devices. Starter songs and sample sets ship with the page and are never written out:
// what is saved for them is only what the viewer changed (a patch) or that they removed them (a tombstone).
import { BUILTIN_SONGS, sampleSets } from './library.js';
import { local, uid, cleanId } from './util.js';
import { use, inArtifact } from './platform.js';
import { PERSONAL_KEY as LOCAL_KEY, SHARED_KEY, savedShare, recordsFrom, saveShare, storedShare, recordsIn, forgetShare } from './share.js';
import { openVault } from './vault.js';
import { createSync } from './sync.js';

const PREFS_KEY = 'chordfolio.prefs.v1';

export const PREF_DEFAULTS = {
  instrument: 'guitar', // guitar | ukulele | piano | none
  chordStyle: 'letters', // letters | nashville
  fontSize: 19,
  columns: true,
  expandChorus: true,
  scrollSpeed: 3,
  setOrder: 'new', // the list of sets: new (latest date first) | old (earliest date first)
  relay: '', // address of the viewer's own relay for fetching chord pages (see relay/worker.js)
};

export const SONG_FIELDS = ['title', 'artist', 'key', 'time', 'tempo', 'capo', 'transpose', 'tags', 'copyright', 'notes', 'content'];
const VIEW_FIELDS = ['transpose', 'capo'];
const SONG_DEFAULTS = { title: '', artist: '', key: '', time: '', tempo: null, capo: 0, transpose: 0, tags: [], copyright: '', notes: '', content: '' };
const SET_FIELDS = ['name', 'date', 'notes', 'items'];

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ERRORS = {
  quota_exceeded: 'Your saved library is full. Delete some songs or sets to save more.',
  invalid_argument: 'This copy of Chordfolio can only read your library, so changes are not being saved.',
  revoked: 'The connection to your saved library was lost. Changes made now will not be saved.',
  resource_exhausted: 'Saving is busy. Your last change may not have been saved; try it again in a moment.',
  local: 'This browser would not save your changes (storage is full or blocked).',
  too_large: 'One song or set is too long to share. It is kept on this device only; shorten it to share it.',
};

function sanitizeSong(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const f of SONG_FIELDS) {
    if (!(f in raw)) continue;
    const v = raw[f];
    if (f === 'tags') out.tags = Array.isArray(v) ? v.map(t => String(t).trim()).filter(Boolean).slice(0, 20) : String(v || '').split(',').map(t => t.trim()).filter(Boolean);
    else if (f === 'tempo') out.tempo = Number(v) > 0 ? Math.round(Number(v)) : null;
    else if (f === 'capo' || f === 'transpose') out[f] = Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0;
    else out[f] = String(v ?? '');
  }
  return out;
}

// The longest chart a set keeps as its own version of a song. A set is shared as one piece, so this is kept
// well under what the shared stores take (see MAX_SEALED in vault.js).
export const OWN_MAX = 20000;

// A fault once made a set take a press on a web result's Add button as a song of its own, and keep the
// result's place in the list ("0", "1", …) as that song. No song has ever had such a name: they are left out.
const realItem = i => !!(i && i.songId) && !/^\d+$/.test(String(i.songId));

function sanitizeSet(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const items = Array.isArray(raw.items) ? raw.items : [];
  const seen = new Set();
  return {
    name: String(raw.name || 'Untitled set').slice(0, 120),
    date: /^\d{4}-\d{2}-\d{2}$/.test(raw.date || '') ? raw.date : '',
    notes: String(raw.notes || ''),
    items: items.filter(realItem).map(i => {
      let id = cleanId(i.id) || uid('i');
      while (seen.has(id)) id = uid('i');
      seen.add(id);
      const item = { id, songId: String(i.songId) };
      if (i.key) item.key = String(i.key);
      if (i.notes) item.notes = String(i.notes);
      // the song as changed for this set only (see views/arrange.js): its own words and chords, title and key
      if (i.own && typeof i.own === 'object' && typeof i.own.content === 'string') {
        item.own = { title: String(i.own.title || '').slice(0, 200), key: String(i.own.key || '').slice(0, 8), content: i.own.content.slice(0, OWN_MAX) };
      }
      return item;
    }),
  };
}

export function createStore({ today = new Date() } = {}) {
  const builtinSongs = new Map(BUILTIN_SONGS.map(s => [s.id, s]));
  const builtinSets = new Map(sampleSets(today).map(s => [s.id, s]));
  const docs = { songs: new Map(), sets: new Map() };
  let prefs = { ...PREF_DEFAULTS, ...(local.get(PREFS_KEY) || {}) };
  const changedPrefs = new Set();
  const listeners = new Set();
  let cache = {};
  const ready = { songs: false, sets: false, prefs: false };
  const deferred = { songs: [], sets: [] };
  const writing = { songs: new Set(), sets: new Set() };
  const state = { mode: 'starting', message: '', error: '', loading: true };
  let backend = null;
  let share = null; // { name, stores, open, caught, pending, synced, ... } while a shared library is open
  let leaveShare = null;
  let absent = null; // in a shared library: why a song a set lists is not here

  const emit = what => {
    cache = {};
    for (const fn of listeners) {
      try { fn(what); } catch (e) { console.error(e); }
    }
  };
  const setState = patch => { Object.assign(state, patch); emit('status'); };

  // --- merged views ---------------------------------------------------------------------

  function songs() {
    if (cache.songs) return cache.songs;
    const out = [];
    for (const b of builtinSongs.values()) {
      const u = docs.songs.get(b.id);
      if (u && u.deleted) continue;
      const edited = !!u && Object.keys(u).some(k => SONG_FIELDS.includes(k) && !VIEW_FIELDS.includes(k));
      out.push(u ? { ...b, ...u, id: b.id, builtin: true, edited } : { ...b, builtin: true, edited: false });
    }
    for (const [id, u] of docs.songs) {
      if (builtinSongs.has(id) || u.deleted) continue;
      out.push({ ...SONG_DEFAULTS, ...u, id, builtin: false, edited: false });
    }
    cache.songs = out;
    cache.songMap = new Map(out.map(s => [s.id, s]));
    return out;
  }
  const song = id => { songs(); return cache.songMap.get(id) || null; };

  function sets() {
    if (cache.sets) return cache.sets;
    const out = [];
    for (const b of builtinSets.values()) {
      const u = docs.sets.get(b.id);
      if (u && u.deleted) continue;
      out.push(u ? { ...b, ...u, id: b.id, sample: true } : { ...b, sample: true });
    }
    for (const [id, u] of docs.sets) {
      if (builtinSets.has(id) || u.deleted) continue;
      out.push({ name: 'Untitled set', date: '', notes: '', items: [], ...u, id, sample: false });
    }
    for (const s of out) if (Array.isArray(s.items) && !s.items.every(realItem)) s.items = s.items.filter(realItem);
    cache.sets = out;
    cache.setMap = new Map(out.map(s => [s.id, s]));
    return out;
  }
  const set = id => { sets(); return cache.setMap.get(id) || null; };

  function tags() {
    const counts = new Map();
    for (const s of songs()) for (const t of s.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
    return [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
  }

  const hiddenStarters = () =>
    [...docs.songs.values()].filter(d => d.deleted && builtinSongs.has(d.id)).length +
    [...docs.sets.values()].filter(d => d.deleted && builtinSets.has(d.id)).length;

  // --- changes ----------------------------------------------------------------------------

  // fn edits the map of saved documents and returns the ids it touched. Before the store has answered,
  // a change shows at once but is only written once the saved copy is known, applied again on top of it.
  function change(kind, fn) {
    const before = new Map();
    const ids = fn(docs[kind], before);
    emit(kind);
    if (!ready[kind]) {
      deferred[kind].push(fn);
      return;
    }
    for (const id of ids) {
      if (before.has(id) && same(before.get(id), docs[kind].get(id))) continue;
      persist(kind, id);
    }
  }

  function persist(kind, id) {
    if (!backend) return;
    writing[kind].add(id);
    backend.write(kind, id, () => docs[kind].get(id) || null, () => writing[kind].delete(id));
  }

  function remember(map, before, id) {
    if (!before.has(id)) before.set(id, clone(map.get(id)));
  }

  function songDoc(id, merged, prevDoc, touch) {
    const b = builtinSongs.get(id);
    const now = Date.now();
    if (b) {
      const patch = { id };
      for (const f of SONG_FIELDS) if (merged[f] !== undefined && !same(merged[f], b[f])) patch[f] = clone(merged[f]);
      if (Object.keys(patch).length === 1) return null;
      patch.updatedAt = touch ? now : (prevDoc && prevDoc.updatedAt) || 0;
      return patch;
    }
    const doc = { id, createdAt: (prevDoc && prevDoc.createdAt) || merged.createdAt || now, updatedAt: touch ? now : (prevDoc && prevDoc.updatedAt) || now };
    for (const f of SONG_FIELDS) doc[f] = clone(merged[f] ?? SONG_DEFAULTS[f]);
    return doc;
  }

  function currentSong(map, id) {
    const b = builtinSongs.get(id);
    const u = map.get(id);
    if (u && u.deleted) return null;
    if (b) return { ...b, ...(u || {}) };
    return u ? { ...SONG_DEFAULTS, ...u } : null;
  }

  function newSongId(title) {
    const base = cleanId(title).slice(0, 40) || 'song';
    let id;
    do id = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    while (song(id) || docs.songs.has(id) || builtinSongs.has(id));
    return id;
  }

  function saveSong(input) {
    const fields = sanitizeSong(input);
    const id = input.id && (song(input.id) || docs.songs.has(input.id)) ? input.id : newSongId(fields.title);
    change('songs', (map, before) => {
      remember(map, before, id);
      const prev = map.get(id);
      const base = currentSong(map, id) || { ...SONG_DEFAULTS };
      const doc = songDoc(id, { ...base, ...fields }, prev && !prev.deleted ? prev : null, true);
      if (doc) map.set(id, doc); else map.delete(id);
      return [id];
    });
    return id;
  }

  function patchSong(id, fields, { touch = false } = {}) {
    const clean = sanitizeSong(fields);
    change('songs', (map, before) => {
      const base = currentSong(map, id);
      if (!base) return [];
      remember(map, before, id);
      const doc = songDoc(id, { ...base, ...clean }, map.get(id), touch);
      if (doc) map.set(id, doc); else map.delete(id);
      return [id];
    });
  }

  function restoreDoc(kind, id, prev) {
    change(kind, (map, before) => {
      remember(map, before, id);
      if (prev) map.set(id, clone(prev)); else map.delete(id);
      return [id];
    });
  }

  // Returns a function that undoes the removal.
  function deleteSong(id) {
    const prev = clone(docs.songs.get(id));
    change('songs', (map, before) => {
      remember(map, before, id);
      if (builtinSongs.has(id)) map.set(id, { id, deleted: true, updatedAt: Date.now() });
      else map.delete(id);
      return [id];
    });
    return () => restoreDoc('songs', id, prev);
  }

  function resetSong(id) {
    if (!builtinSongs.has(id)) return null;
    const prev = clone(docs.songs.get(id));
    change('songs', (map, before) => {
      remember(map, before, id);
      map.delete(id);
      return [id];
    });
    return () => restoreDoc('songs', id, prev);
  }

  function duplicateSong(id) {
    const s = song(id);
    if (!s) return null;
    return saveSong({ ...s, id: null, title: s.title + ' (copy)' });
  }

  function importSongs(list) {
    const ids = [];
    for (const raw of list) {
      const fields = sanitizeSong(raw);
      if (!fields || !(fields.content || '').trim()) continue;
      ids.push(saveSong({ ...SONG_DEFAULTS, ...fields, title: fields.title || 'Untitled song', id: null }));
    }
    return ids;
  }

  function newSetId(name) {
    const base = cleanId(name).slice(0, 40) || 'set';
    let id;
    do id = `set-${base}-${Math.random().toString(36).slice(2, 6)}`;
    while (set(id) || docs.sets.has(id));
    return id;
  }

  function currentSet(map, id) {
    const b = builtinSets.get(id);
    const u = map.get(id);
    if (u && u.deleted) return null;
    if (b) return { ...clone(b), ...(u || {}) };
    return u ? { name: 'Untitled set', date: '', notes: '', items: [], ...u } : null;
  }

  function saveSet(input) {
    const clean = sanitizeSet(input);
    const id = input.id && set(input.id) ? input.id : newSetId(clean.name);
    change('sets', (map, before) => {
      remember(map, before, id);
      const prev = currentSet(map, id);
      const now = Date.now();
      map.set(id, { id, ...clean, createdAt: (prev && prev.createdAt) || now, updatedAt: now });
      return [id];
    });
    return id;
  }

  function patchSet(id, fields) {
    change('sets', (map, before) => {
      const cur = currentSet(map, id);
      if (!cur) return [];
      remember(map, before, id);
      const next = { ...cur };
      for (const f of SET_FIELDS) if (f in fields) next[f] = clone(fields[f]);
      const clean = sanitizeSet(next);
      map.set(id, { id, ...clean, createdAt: cur.createdAt || Date.now(), updatedAt: Date.now() });
      return [id];
    });
  }

  function deleteSet(id) {
    const prev = clone(docs.sets.get(id));
    change('sets', (map, before) => {
      remember(map, before, id);
      if (builtinSets.has(id)) map.set(id, { id, deleted: true, updatedAt: Date.now() });
      else map.delete(id);
      return [id];
    });
    return () => restoreDoc('sets', id, prev);
  }

  function duplicateSet(id) {
    const s = set(id);
    if (!s) return null;
    return saveSet({ name: s.name + ' (copy)', date: s.date, notes: s.notes, items: s.items.map(i => ({ ...i, id: uid('i') })) });
  }

  function restoreStarters() {
    for (const kind of ['songs', 'sets']) {
      const builtins = kind === 'songs' ? builtinSongs : builtinSets;
      change(kind, (map, before) => {
        const ids = [];
        for (const [id, d] of map) {
          if (d.deleted && builtins.has(id)) { remember(map, before, id); map.delete(id); ids.push(id); }
        }
        return ids;
      });
    }
  }

  // --- backup -------------------------------------------------------------------------------

  function exportBackup() {
    return {
      app: 'chordfolio',
      version: 1,
      exportedAt: new Date().toISOString(),
      songs: [...docs.songs.values()].map(clone),
      sets: [...docs.sets.values()].map(clone),
      prefs: { ...prefs },
    };
  }

  function importBackup(data) {
    if (!data || data.app !== 'chordfolio' || !Array.isArray(data.songs)) throw new Error('This file is not a Chordfolio backup.');
    let nSongs = 0, nSets = 0;
    change('songs', (map, before) => {
      const ids = [];
      for (const raw of data.songs) {
        const id = cleanId(raw && raw.id);
        if (!id) continue;
        remember(map, before, id);
        if (raw.deleted) { if (builtinSongs.has(id)) map.set(id, { id, deleted: true, updatedAt: Date.now() }); continue; }
        const fields = sanitizeSong(raw);
        const doc = builtinSongs.has(id) ? { id, ...fields, updatedAt: Number(raw.updatedAt) || 0 } : { ...SONG_DEFAULTS, ...fields, id, createdAt: Number(raw.createdAt) || Date.now(), updatedAt: Number(raw.updatedAt) || Date.now() };
        map.set(id, doc);
        ids.push(id);
        nSongs++;
      }
      return ids;
    });
    if (Array.isArray(data.sets)) {
      change('sets', (map, before) => {
        const ids = [];
        for (const raw of data.sets) {
          const id = cleanId(raw && raw.id);
          if (!id) continue;
          remember(map, before, id);
          if (raw.deleted) { if (builtinSets.has(id)) map.set(id, { id, deleted: true, updatedAt: Date.now() }); continue; }
          map.set(id, { id, ...sanitizeSet(raw), createdAt: Number(raw.createdAt) || Date.now(), updatedAt: Number(raw.updatedAt) || Date.now() });
          ids.push(id);
          nSets++;
        }
        return ids;
      });
    }
    if (data.prefs && typeof data.prefs === 'object') setPrefs(data.prefs);
    return { songs: nSongs, sets: nSets };
  }

  // --- preferences --------------------------------------------------------------------------

  let prefsTimer = null;
  function setPrefs(patch) {
    const next = { ...prefs };
    for (const k of Object.keys(PREF_DEFAULTS)) if (k in patch && typeof patch[k] === typeof PREF_DEFAULTS[k]) next[k] = patch[k];
    if (same(next, prefs)) return;
    for (const k of Object.keys(next)) if (!same(next[k], prefs[k])) changedPrefs.add(k);
    prefs = next;
    local.set(PREFS_KEY, prefs);
    emit('prefs');
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => {
      if (backend && backend.writePrefs && ready.prefs) {
        backend.writePrefs({ ...prefs });
        changedPrefs.clear();
      }
    }, 800);
  }

  function adoptPrefs(saved) {
    const next = { ...PREF_DEFAULTS };
    for (const k of Object.keys(PREF_DEFAULTS)) if (saved && typeof saved[k] === typeof PREF_DEFAULTS[k]) next[k] = saved[k];
    for (const k of changedPrefs) next[k] = prefs[k];
    const pending = changedPrefs.size > 0 && !same(next, saved);
    prefs = next;
    local.set(PREFS_KEY, prefs);
    emit('prefs');
    return pending;
  }

  // --- backends -----------------------------------------------------------------------------

  function receive(kind, entries, authoritative) {
    const next = new Map();
    for (const [id, d] of entries) next.set(id, d);
    for (const id of writing[kind]) {
      if (docs[kind].has(id)) next.set(id, docs[kind].get(id));
      else next.delete(id);
    }
    docs[kind].clear();
    for (const [id, d] of next) docs[kind].set(id, d);
    if (!ready[kind]) {
      const pending = deferred[kind];
      if (authoritative) {
        ready[kind] = true;
        deferred[kind] = [];
        // replay the changes made while loading, now on top of what is really saved
        setTimeout(() => { for (const fn of pending) change(kind, fn); }, 0);
      } else {
        for (const fn of pending) fn(docs[kind], new Map());
      }
    }
    emit(kind);
    if (ready.songs && ready.sets && state.loading) setState({ loading: false, message: '' });
  }

  function useLocal(note) {
    const load = () => {
      const data = local.get(LOCAL_KEY) || {};
      for (const kind of ['songs', 'sets']) {
        const entries = Object.values(data[kind] || {}).filter(d => d && d.id).map(d => [d.id, d]);
        receive(kind, entries, true);
      }
    };
    let timer = null;
    const flush = () => {
      timer = null;
      const out = { version: 1, songs: {}, sets: {} };
      for (const kind of ['songs', 'sets']) for (const [id, d] of docs[kind]) out[kind][id] = d;
      if (!local.set(LOCAL_KEY, out)) setState({ error: ERRORS.local });
      for (const kind of ['songs', 'sets']) writing[kind].clear();
    };
    backend = {
      kind: 'local',
      write() {
        if (!timer) timer = setTimeout(flush, 120);
      },
    };
    window.addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); flush(); } });
    window.addEventListener('storage', e => { if (e.key === LOCAL_KEY) load(); });
    ready.prefs = true;
    load();
    setState({ mode: 'local', loading: false, message: note || '' });
  }

  async function useDb(db, uidValue) {
    const base = 'data/users/' + uidValue;
    const cols = { songs: db.collection(base + '/lists/songs'), sets: db.collection(base + '/lists/sets') };
    const prefsRef = db.doc(base + '/prefs');
    const queue = new Map();

    const attempt = async op => {
      try { return await op(); } catch (e) {
        if (e && (e.code === 'unavailable' || e.code === 'resource_exhausted')) {
          await sleep(500 + Math.random() * 1000);
          return op();
        }
        throw e;
      }
    };
    const fail = e => {
      const code = e && e.code;
      setState({ error: ERRORS[code] || 'A change could not be saved. Check your connection and try again.' });
    };
    const write = (key, op, done) => {
      const q = queue.get(key);
      if (q) { q.next = op; q.dones.push(done); return; }
      const entry = { next: op, dones: [done] };
      queue.set(key, entry);
      (async () => {
        while (entry.next) {
          const run = entry.next;
          entry.next = null;
          try { await attempt(run); } catch (e) { fail(e); }
        }
        queue.delete(key);
        for (const d of entry.dones) d && d();
      })();
    };

    backend = {
      kind: 'db',
      write(kind, id, get, done) {
        write(kind + '/' + id, () => {
          const body = get();
          return body ? cols[kind].doc(id).set(clone(body)) : cols[kind].doc(id).delete();
        }, done);
      },
      writePrefs(p) {
        write('prefs', () => prefsRef.set(p), null);
      },
    };
    setState({ mode: 'db', loading: true, message: 'Loading your library…' });

    const slow = setTimeout(() => {
      if (state.loading) setState({ message: 'Your saved library has not loaded yet. Changes you make now will be saved once it does.' });
    }, 10000);

    for (const kind of ['songs', 'sets']) {
      cols[kind].onSnapshot(
        snap => {
          receive(kind, snap.docs.map(d => [d.id, d.data()]), !snap.metadata.fromCache);
          if (ready.songs && ready.sets) clearTimeout(slow);
        },
        err => {
          clearTimeout(slow);
          setState({ loading: false, error: ERRORS[err && err.code] || 'Your saved library could not be loaded. Showing the starter songs.' });
        },
      );
    }
    prefsRef.onSnapshot(
      snap => {
        if (snap.metadata.fromCache && !ready.prefs) {
          if (snap.exists) adoptPrefs(snap.data());
          return;
        }
        const first = !ready.prefs;
        ready.prefs = true;
        const pending = adoptPrefs(snap.exists ? snap.data() : null);
        if (first && pending) backend.writePrefs({ ...prefs });
        if (first) changedPrefs.clear();
      },
      () => { ready.prefs = false; },
    );
  }

  // A document from another device, made safe to keep.
  function cleanDoc(kind, id, raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.deleted) return { id, deleted: true, updatedAt: Number(raw.updatedAt) || 0 };
    if (kind === 'songs') {
      const doc = { id, ...sanitizeSong(raw), updatedAt: Number(raw.updatedAt) || 0 };
      if (!builtinSongs.has(id)) doc.createdAt = Number(raw.createdAt) || doc.updatedAt;
      return doc;
    }
    return { id, ...sanitizeSet(raw), createdAt: Number(raw.createdAt) || 0, updatedAt: Number(raw.updatedAt) || 0 };
  }

  function useShared(saved) {
    const records = recordsFrom(saved);
    let engine = null;
    let timer = null;
    let lastText = storedShare();
    const lent = new Set(); // unsent changes made in another open tab, which that tab sends itself
    let lentTimer = null;

    // Every tab of this browser keeps the whole library under one name, each from its own memory. What
    // another tab wrote there is taken in before this one writes, so neither wipes out the other's songs.
    function merge(text) {
      if (text === lastText) return false;
      lastText = text;
      const theirs = recordsIn(text, saved.keys.pub);
      if (!theirs) return true; // emptied or unreadable: this tab's copy has to be written again
      const moved = new Set();
      let borrowed = false;
      for (const kind of Object.keys(records)) {
        for (const [id, o] of theirs[kind]) {
          const key = kind + '\n' + id;
          const mine = records[kind].get(id);
          let take;
          if (!mine) take = true;
          else if (mine.dirty && !lent.has(key)) take = false; // changed here and not yet sent: that stands
          else if (o.dirty) take = mine.dirty ? !same(mine.d, o.d) : o.t >= mine.t; // a change made to an older copy than this one is left to that tab
          else take = o.t > mine.t || (!!mine.dirty && o.t >= mine.t);
          if (!take) continue;
          const r = { t: o.t, d: o.d === undefined ? null : o.d };
          if (o.dirty) { r.dirty = true; lent.add(key); borrowed = true; } else lent.delete(key);
          records[kind].set(id, r);
          if (kind !== 'songs' && kind !== 'sets') continue;
          const doc = r.d && cleanDoc(kind, id, r.d);
          if (doc) docs[kind].set(id, doc); else docs[kind].delete(id);
          moved.add(kind);
        }
      }
      for (const kind of moved) emit(kind);
      // if that tab was closed before it could send them, this one does
      if (borrowed && !lentTimer) lentTimer = setTimeout(() => {
        lentTimer = null;
        let any = false;
        for (const key of lent) {
          const [kind, id] = key.split('\n');
          const r = records[kind].get(id);
          if (r && r.dirty) any = true;
        }
        lent.clear();
        if (any && engine) engine.touch();
      }, 4000);
      for (const kind of Object.keys(records)) {
        for (const [id, r] of records[kind]) {
          const o = theirs[kind].get(id);
          if (!o || r.t > o.t || (r.dirty && !o.dirty)) return true; // this tab holds what the saved copy lacks
        }
      }
      return false;
    }
    const flush = () => {
      timer = null;
      merge(storedShare());
      const text = saveShare(saved, records);
      if (text) lastText = text; else setState({ error: ERRORS.local });
    };
    const saveSoon = () => { if (!timer) timer = setTimeout(flush, 150); };
    backend = {
      kind: 'shared',
      write(kind, id, get, done) {
        const doc = get();
        const r = records[kind].get(id) || { t: 0 };
        r.d = doc ? clone(doc) : null; // null marks a removal, which the other devices must hear of too
        r.dirty = true;
        records[kind].set(id, r);
        lent.delete(kind + '\n' + id);
        saveSoon();
        if (engine) engine.touch();
        if (done) done();
      },
    };
    window.addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); flush(); } });
    window.addEventListener('storage', e => {
      if (e.key !== SHARED_KEY) return;
      // left, or joined to another library, in another tab
      if (!e.newValue || !e.newValue.includes(saved.keys.pub)) { location.reload(); return; }
      if (merge(storedShare())) saveSoon();
    });

    // A set can list a song this device was never given. It is asked for by name; until the stores have had
    // time to answer, the set says the song is on its way rather than gone.
    const asked = new Map();
    let lookTimer = null;
    const WAIT = 8000;
    function look() {
      lookTimer = null;
      if (!engine) return;
      for (const s of sets()) {
        for (const item of s.items || []) {
          const id = item.songId;
          if (builtinSongs.has(id) || records.songs.has(id) || asked.has(id)) continue;
          asked.set(id, 0);
          engine.need('songs', id);
        }
      }
      const pending = [...asked].filter(([id, at]) => !at && !records.songs.has(id));
      if (pending.length && share && share.caught) {
        const at = Date.now();
        for (const [id] of pending) asked.set(id, at);
        setTimeout(() => emit('songs'), WAIT + 50);
      }
    }
    const lookSoon = () => { if (!lookTimer) lookTimer = setTimeout(look, 200); };
    listeners.add(what => { if (what === 'sets' || what === 'songs' || what === 'status') lookSoon(); });
    absent = id => {
      if (builtinSongs.has(id) || records.songs.has(id)) return 'gone';
      const at = asked.get(id);
      return at && Date.now() - at >= WAIT ? 'lost' : 'coming';
    };
    ready.prefs = true;
    for (const kind of ['songs', 'sets']) {
      const entries = [];
      for (const [id, r] of records[kind]) {
        const doc = r.d && cleanDoc(kind, id, r.d);
        if (doc) entries.push([id, doc]);
      }
      receive(kind, entries, true);
    }
    share = { name: saved.keys.name, stores: 0, open: 0, caught: 0, pending: 0, synced: false, offline: false, lastSync: 0, refused: '' };
    setState({ mode: 'shared', loading: false, message: '' });

    const fresh = new Set();
    let freshTimer = null;
    let stateTimer = null;
    let latest = null;
    openVault(saved.keys).then(vault => {
      engine = createSync({
        vault,
        records,
        save: saveSoon,
        onRemote(kind, id, d) {
          if (kind !== 'songs' && kind !== 'sets') return;
          const doc = d && cleanDoc(kind, id, d);
          if (doc) docs[kind].set(id, doc); else docs[kind].delete(id);
          fresh.add(kind);
          // a library arriving for the first time brings hundreds of these: tell the views once
          if (!freshTimer) freshTimer = setTimeout(() => { freshTimer = null; for (const k of fresh) emit(k); fresh.clear(); }, 60);
        },
        onProblem(kind, id, code) { setState({ error: ERRORS[code] || 'A change could not be shared.' }); },
        onState(st) {
          latest = st;
          if (!stateTimer) stateTimer = setTimeout(() => {
            stateTimer = null;
            const next = { name: saved.keys.name, ...latest };
            const moved = ['open', 'caught', 'pending', 'synced', 'offline', 'refused'].some(k => next[k] !== share[k]);
            share = next;
            if (moved) emit('status');
          }, 250);
        },
      });
      engine.start();
      lookSoon();
    }).catch(() => setState({ error: 'The shared library could not be opened in this browser.' }));

    leaveShare = () => {
      if (engine) engine.stop();
      clearTimeout(timer);
      forgetShare();
    };
  }

  async function start() {
    if (!inArtifact) {
      const saved = savedShare();
      if (saved) useShared(saved); else useLocal('');
      return;
    }
    setState({ mode: 'connecting', loading: true, message: 'Loading your library…' });
    const slow = setTimeout(() => {
      if (state.mode === 'connecting') setState({ message: 'Still reaching your saved library. Changes you make now will be saved once it answers.' });
    }, 10000);
    const [db, user] = await Promise.all([use('db'), use('user')]);
    clearTimeout(slow);
    let id = null;
    if (db && user) {
      try { id = await user.id(); } catch { id = null; }
    }
    if (db && id) useDb(db, id);
    else useLocal(local.ok() ? 'Sign in to keep your songs in your account. For now they are saved in this browser only.' : 'Your changes cannot be saved here. Sign in to keep your songs.');
  }

  return {
    start,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    status: () => ({ ...state, ready: { ...ready }, shared: share ? { ...share } : null }),
    // Stops sharing on this device. The caller reloads the page, which opens the device's own library again.
    leaveShared() { if (leaveShare) leaveShare(); },
    clearError() { if (state.error) setState({ error: '' }); },
    songs, song, sets, set, tags,
    // Why a song a set lists is not here: 'gone' (removed), 'coming' (a shared library is still fetching it),
    // 'lost' (no store of the shared library has it), or '' when it is here.
    songMissing: id => (song(id) ? '' : absent ? absent(id) : 'gone'),
    prefs: () => prefs,
    setPrefs,
    saveSong, patchSong, deleteSong, resetSong, duplicateSong, importSongs,
    saveSet, patchSet, deleteSet, duplicateSet,
    restoreStarters, hiddenStarters,
    exportBackup, importBackup,
    isBuiltinSong: id => builtinSongs.has(id),
  };
}
