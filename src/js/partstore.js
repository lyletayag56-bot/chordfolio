// Split songs kept on this device (IndexedDB): a record for each song, and the sound of its parts kept apart, so
// the list shows without reading any sound. And a recording put aside for a moment, while the page opens again.
const NAME = 'chordfolio-parts';
let opening = null;

function db() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser keeps no data for pages.')); return; }
    const req = indexedDB.open(NAME, 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('sound')) d.createObjectStore('sound');
      if (!d.objectStoreNames.contains('pending')) d.createObjectStore('pending');
    };
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => { d.close(); opening = null; };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('The saved songs are open in an older copy of this page.'));
  });
  opening.catch(() => { opening = null; });
  return opening;
}

const finished = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('The browser did not keep it.'));
});
const result = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const soundKey = (id, i) => `${id}/${i}`;

// The kept songs, newest first: { id, name, duration, created, names, faint, bytes, range, key, heard, words, songId }:
// heard and words are what the listening made of the song (see views/hearing.js), songId the song it became.
export async function listSplits() {
  const d = await db();
  const all = await result(d.transaction('songs').objectStore('songs').getAll());
  return all.sort((a, b) => b.created - a.created);
}

// parts: an Int16Array for each name in meta.names. They are copied as this is called, so they may be handed on
// as soon as it returns.
export async function saveSplit(meta, parts) {
  const d = await db();
  const tx = d.transaction(['songs', 'sound'], 'readwrite');
  const done = finished(tx);
  tx.objectStore('songs').put(meta);
  parts.forEach((data, i) => tx.objectStore('sound').put(data, soundKey(meta.id, i)));
  return done;
}

export async function updateSplit(id, patch) {
  const d = await db();
  const tx = d.transaction('songs', 'readwrite');
  const done = finished(tx);
  const store = tx.objectStore('songs');
  const meta = await result(store.get(id));
  if (meta) store.put({ ...meta, ...patch });
  return done;
}

export async function loadSplit(id) {
  const d = await db();
  const tx = d.transaction(['songs', 'sound']);
  const meta = await result(tx.objectStore('songs').get(id));
  if (!meta) return null;
  const parts = await Promise.all(meta.names.map((n, i) => result(tx.objectStore('sound').get(soundKey(id, i)))));
  if (parts.some(p => !(p instanceof Int16Array))) return null;
  return { meta, parts };
}

export async function deleteSplit(id) {
  const d = await db();
  const tx = d.transaction(['songs', 'sound'], 'readwrite');
  const done = finished(tx);
  const meta = await result(tx.objectStore('songs').get(id));
  tx.objectStore('songs').delete(id);
  const count = meta ? meta.names.length : 8;
  for (let i = 0; i < count; i++) tx.objectStore('sound').delete(soundKey(id, i));
  return done;
}

// One part of a kept song: name is one of its record's names.
export async function loadPart(id, name) {
  const d = await db(), tx = d.transaction(['songs', 'sound']), meta = await result(tx.objectStore('songs').get(id)), i = meta ? meta.names.indexOf(name) : -1;
  return i < 0 ? null : result(tx.objectStore('sound').get(soundKey(id, i)));
}

// A recording and what was being done with it ({ kind, file, ... }), put aside until the page has opened again; taken
// once, and only soon.
export async function keepPending(what) {
  const d = await db(), tx = d.transaction('pending', 'readwrite'), done = finished(tx);
  tx.objectStore('pending').put({ ...what, at: Date.now() }, 'now');
  return done;
}
export async function takePending(kind) {
  const d = await db(), tx = d.transaction('pending', 'readwrite'), done = finished(tx), got = await result(tx.objectStore('pending').get('now'));
  const mine = got && got.kind === kind;
  if (mine) tx.objectStore('pending').delete('now');
  await done;
  return mine && Date.now() - got.at < 120000 ? got : null;
}
