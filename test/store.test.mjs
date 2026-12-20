import test from 'node:test';
import assert from 'node:assert/strict';

// A stand-in for the artifact runtime: window.claude.use('db' | 'user') and an in-memory document store.
function fakeDb(initial = {}) {
  const data = new Map(Object.entries(initial));
  const listeners = [];
  const clone = v => JSON.parse(JSON.stringify(v));
  const snapDoc = (path, fromCache = false) => ({
    id: path.split('/').pop(), exists: data.has(path), data: () => (data.has(path) ? Object.freeze(clone(data.get(path))) : undefined),
    metadata: { fromCache, hasPendingWrites: false },
  });
  const snapCol = (col, fromCache = false) => {
    const docs = [...data.keys()].filter(p => p.startsWith(col + '/') && p.slice(col.length + 1).indexOf('/') < 0).sort().map(p => snapDoc(p, fromCache));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache, hasPendingWrites: false }, docChanges: () => [] };
  };
  const notify = () => setTimeout(() => {
    for (const l of listeners) l.next(l.col ? snapCol(l.col) : snapDoc(l.doc));
  }, 1);
  const writes = [];
  const docRef = path => ({
    path, id: path.split('/').pop(),
    async set(body) { writes.push(['set', path]); data.set(path, clone(body)); notify(); },
    async delete() { writes.push(['delete', path]); data.delete(path); notify(); },
    async get() { return snapDoc(path); },
    onSnapshot(next) { listeners.push({ doc: path, next }); setTimeout(() => next(snapDoc(path)), 5); return () => {}; },
  });
  return {
    data, writes,
    doc: docRef,
    collection(col) {
      return {
        path: col,
        doc: id => docRef(col + '/' + id),
        onSnapshot(next) { listeners.push({ col, next }); setTimeout(() => next(snapCol(col)), 5); return () => {}; },
      };
    },
  };
}

const memoryStorage = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};

const db = fakeDb({
  // a starter song the viewer edited on another device
  'data/users/u1/lists/songs/pd-clementine': { id: 'pd-clementine', notes: 'Slow last verse', updatedAt: 5 },
});
globalThis.window = {
  claude: { use: async name => (name === 'db' ? db : name === 'user' ? { id: async () => 'u1' } : null) },
  localStorage: memoryStorage(),
  addEventListener() {},
};

const { createStore } = await import('../src/js/store.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
const P = 'data/users/u1/lists/';

test('starter songs and sample sets show before anything is saved', () => {
  const store = createStore({ today: new Date(2026, 11, 8) });
  assert.equal(store.songs().length, 25);
  assert.equal(store.sets().length, 3);
  assert.ok(store.song('pd-amazing-grace').builtin);
});

test('changes made while loading are applied on top of what is saved', async () => {
  const store = createStore({ today: new Date(2026, 11, 8) });
  store.start();
  store.patchSong('pd-clementine', { transpose: 2 });
  assert.equal(store.song('pd-clementine').transpose, 2, 'shown at once');
  await wait(40);
  const saved = db.data.get(P + 'songs/pd-clementine');
  assert.equal(saved.notes, 'Slow last verse', 'the earlier edit survives');
  assert.equal(saved.transpose, 2);
  assert.equal(store.song('pd-clementine').notes, 'Slow last verse');
  assert.equal(store.status().mode, 'db');
  assert.equal(store.status().loading, false);

  // back to the original key: the patch keeps only the notes
  store.patchSong('pd-clementine', { transpose: 0 });
  await wait(20);
  assert.deepEqual(Object.keys(db.data.get(P + 'songs/pd-clementine')).sort(), ['id', 'notes', 'updatedAt']);

  // a starter song with no changes left has no document at all
  store.patchSong('pd-amazing-grace', { capo: 3 });
  await wait(20);
  assert.equal(db.data.get(P + 'songs/pd-amazing-grace').capo, 3);
  store.patchSong('pd-amazing-grace', { capo: 0 });
  await wait(20);
  assert.ok(!db.data.has(P + 'songs/pd-amazing-grace'));

  // own songs: create, delete, undo
  const id = store.saveSong({ title: 'Morning Song', artist: 'Me', key: 'D', content: '[D]Hello [G]morning', tags: ['Mine'] });
  assert.match(id, /^morning-song-[a-z0-9]{4}$/);
  await wait(20);
  const doc = db.data.get(P + 'songs/' + id);
  assert.equal(doc.title, 'Morning Song');
  assert.deepEqual(doc.tags, ['Mine']);
  assert.ok(doc.createdAt > 0);
  assert.equal(store.songs().length, 26);
  const undo = store.deleteSong(id);
  await wait(20);
  assert.ok(!db.data.has(P + 'songs/' + id));
  assert.equal(store.songs().length, 25);
  undo();
  await wait(20);
  assert.equal(db.data.get(P + 'songs/' + id).title, 'Morning Song');

  // removing a starter song leaves a tombstone; restoring brings it back
  store.deleteSong('pd-jingle-bells');
  await wait(20);
  assert.deepEqual(Object.keys(db.data.get(P + 'songs/pd-jingle-bells')).sort(), ['deleted', 'id', 'updatedAt']);
  assert.equal(store.song('pd-jingle-bells'), null);
  assert.equal(store.hiddenStarters(), 1);
  store.restoreStarters();
  await wait(20);
  assert.ok(store.song('pd-jingle-bells'));
  assert.ok(!db.data.has(P + 'songs/pd-jingle-bells'));

  // sets: an edited sample set is saved whole; a new set gets its own document
  const sunday = store.set('sample-sunday');
  store.patchSet('sample-sunday', { items: sunday.items.slice().reverse() });
  await wait(20);
  const savedSet = db.data.get(P + 'sets/sample-sunday');
  assert.equal(savedSet.items[0].songId, 'pd-doxology');
  assert.equal(savedSet.name, 'Sunday morning');
  const setId = store.saveSet({ name: 'Rehearsal', date: '2026-12-10', items: [{ songId: id }, { songId: 'pd-silent-night', key: 'A' }] });
  await wait(20);
  assert.equal(db.data.get(P + 'sets/' + setId).items.length, 2);
  assert.equal(store.set(setId).items[1].key, 'A');

  // a burst of changes to one song is written one at a time, the last one winning
  for (let t = 1; t <= 5; t++) store.patchSong(id, { transpose: t });
  await wait(40);
  assert.equal(db.data.get(P + 'songs/' + id).transpose, 5);

  // backup round trip into a fresh browser-only store
  const backup = store.exportBackup();
  window.claude = undefined;
  const other = createStore({ today: new Date(2026, 11, 8) });
  const counts = other.importBackup(JSON.parse(JSON.stringify(backup)));
  assert.ok(counts.songs >= 2 && counts.sets >= 2);
  assert.equal(other.song(id).title, 'Morning Song');
  assert.equal(other.song('pd-clementine').notes, 'Slow last verse');
  assert.equal(other.set(setId).name, 'Rehearsal');
});

test('rows a fault left in sets (a web result\'s place in its list, kept as a song) are left out', async () => {
  window.claude = { use: async name => (name === 'db' ? db : name === 'user' ? { id: async () => 'u1' } : null) };
  const store = createStore({ today: new Date(2026, 11, 8) });
  store.start();
  await wait(30);
  const id = 'set-sunday-ab12';
  await db.doc(P + 'sets/' + id).set({ id, name: 'Sunday', date: '', notes: '', items: [{ id: 'i1', songId: 'pd-clementine' }, { id: 'i2', songId: '0' }, { id: 'i3', songId: 'no-such-song-zz99' }, { id: 'i4', songId: '12' }], createdAt: 1, updatedAt: 1 });
  await wait(30);
  assert.deepEqual(store.set(id).items.map(i => i.songId), ['pd-clementine', 'no-such-song-zz99'], 'a song that is only missing keeps its row');
  store.patchSet(id, { notes: 'Bring capos' });
  await wait(40);
  assert.deepEqual(db.data.get(P + 'sets/' + id).items.map(i => i.songId), ['pd-clementine', 'no-such-song-zz99'], 'and they are gone from the saved set once it changes');
});

test('a set keeps its own version of a song, and the library song stays as it is', async () => {
  const { itemSong, ownStart } = await import('../src/js/views/shared.js');
  window.claude = undefined;
  const store = createStore({ today: new Date(2026, 11, 8) });
  const before = store.song('pd-amazing-grace').content;
  const id = store.saveSet({ name: 'Medley night', date: '', notes: '', items: [{ id: 'i1', songId: 'pd-amazing-grace', key: 'A' }, { id: 'i2', songId: 'pd-clementine' }] });
  const item = store.set(id).items[0];
  assert.equal(itemSong(store, item), store.song('pd-amazing-grace'), 'without a version, the row shows the library song');
  const start = ownStart(store, item);
  assert.equal(start.key, 'A', 'a version starts in the key the set shows');
  assert.match(start.content, /A\[A\]mazing \[A7\]grace/);
  store.patchSet(id, { items: store.set(id).items.map(i => (i.id === 'i1' ? { id: i.id, songId: i.songId, own: { title: 'Grace medley', key: 'A', content: start.content + '\n\n{c: From “Clementine”}\n[D]Oh my darling', extra: 'x' } } : i)) });
  const kept = store.set(id).items[0];
  assert.deepEqual(Object.keys(kept.own).sort(), ['content', 'key', 'title'], 'only what a version is made of is kept');
  const shown = itemSong(store, kept);
  assert.equal(shown.title, 'Grace medley');
  assert.equal(shown.key, 'A');
  assert.match(shown.content, /Oh my darling/);
  assert.equal(shown.artist, store.song('pd-amazing-grace').artist, 'the rest comes from the library song');
  assert.equal(store.song('pd-amazing-grace').content, before, 'the library song is not changed');
  assert.equal(store.song('pd-amazing-grace').title, 'Amazing Grace');
  const copy = store.set(store.duplicateSet(id));
  assert.equal(copy.items[0].own.title, 'Grace medley', 'a copy of the set has the version too');
  // a version stands when its library song has gone
  store.patchSet(id, { items: [{ id: 'i9', songId: 'no-such-song-zz99', own: { title: 'Kept here', key: '', content: '[G]Still [C]here' } }] });
  const orphan = itemSong(store, store.set(id).items[0]);
  assert.equal(orphan.title, 'Kept here');
  assert.equal(orphan.content, '[G]Still [C]here');
  assert.equal(itemSong(store, { id: 'x', songId: 'no-such-song-zz99' }), null);
});

test('the list of sets runs from the newest date to the oldest, or the other way', async () => {
  const { orderSets } = await import('../src/js/views/shared.js');
  const sets = [
    { id: 'a', name: 'Last month', date: '2026-11-15' }, { id: 'b', name: 'Next week', date: '2026-12-27' },
    { id: 'c', name: 'Today', date: '2026-12-20' }, { id: 'd', name: 'Long ago', date: '2025-03-02' },
    { id: 'e', name: 'Ideas', date: '', createdAt: 5 }, { id: 'f', name: 'Later ideas', date: '', createdAt: 9 }, { id: 'g', name: 'New year', date: '2027-01-03' },
  ];
  const ids = order => orderSets(sets.slice(), order, '2026-12-20').map(g => [g.title, g.list.map(s => s.id).join('')]);
  assert.deepEqual(ids('new'), [['Coming up', 'gbc'], ['Past', 'ad'], ['No date', 'fe']]);
  assert.deepEqual(ids('old'), [['Past', 'da'], ['Coming up', 'cbg'], ['No date', 'ef']]);
  assert.deepEqual(ids(undefined), ids('new'), 'newest first unless asked');
  assert.deepEqual(orderSets([sets[0]], 'new', '2026-12-20').map(g => g.title), ['Past'], 'no heading for a group with nothing in it');
});
