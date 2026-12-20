// Pieces used by more than one screen.
import { esc, fmtDate, relDay, todayYmd, safeFilename } from '../util.js';
import { chordCard } from '../diagrams.js';
import { display, chordMapper, uniqueChords, transposedChordPro, parsed } from '../render.js';
import { buildChordPro, toPlainText, shiftChords } from '../chordpro.js';
import { transposeKey } from '../music.js';
import { menu, toast, dialog } from '../ui.js';

export const webSearch = q => ({
  google: 'https://www.google.com/search?q=' + encodeURIComponent(`${q} chords`),
  ug: 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + encodeURIComponent(q),
});

// What a set shows in place of a song this device does not hold: the row's title, its second line, and the
// longer note where the song would be played. See store.songMissing.
export const MISSING = {
  gone: ['Song no longer in your library', '', 'It was removed from the library. Skip to the next one, or remove it from the set.'],
  coming: ['Fetching this song…', 'It has not reached this device yet', 'This song is in the shared library but has not reached this device yet. It will show here as soon as it arrives.'],
  lost: ['Song missing from the shared library', 'Open Chordfolio on the device that added it', 'The set lists this song, but it never reached the shared library. Open Chordfolio on the device that added it and it is sent again, or remove it from the set.'],
};

export const INSTRUMENT_LABEL = { guitar: 'Guitar', ukulele: 'Ukulele', piano: 'Piano', none: 'Hide' };

export function diagramStrip(chords, instrument) {
  if (instrument === 'none' || !chords.length) return '';
  const cards = chords.map(c => chordCard(c, instrument)).filter(Boolean).join('');
  return cards ? `<div class="dgs" aria-label="Chord diagrams">${cards}</div>` : '';
}

export function instrumentPicker(current, id) {
  return `<label class="inst"><span class="sr">Chord diagrams</span><select id="${id}" aria-label="Chord diagrams">${
    Object.entries(INSTRUMENT_LABEL).map(([v, l]) => `<option value="${v}"${v === current ? ' selected' : ''}>${v === 'none' ? 'No diagrams' : l + ' chords'}</option>`).join('')
  }</select></label>`;
}

// The chart as monospace text, in the key and capo shown.
export function songText(song, opts = {}) {
  const d = display(song, opts);
  const map = chordMapper(d, opts.chordStyle || 'letters');
  return toPlainText(parsed(song), { mapChord: map, mapKey: k => transposeKey(k, d.transpose), title: song.title, artist: song.artist, key: d.key, capo: d.capo, shapes: d.shapeKey });
}

// ChordPro keeps the chords at concert pitch, in the key shown: {capo} says where the capo goes.
export function songChordPro(song, opts = {}) {
  const d = display(song, opts);
  const map = chordMapper({ ...d, shift: d.transpose, shapeKey: d.key }, 'letters');
  return buildChordPro({ ...song, key: d.key || song.key, capo: d.capo, content: transposedChordPro(song, map) });
}

// The song a row of a set shows: the library song, or the set's own version of it (see arrange.js). A set's
// own version has its words and chords, title and key; the rest comes from the library song, and it still
// shows when that song has gone.
export function itemSong(store, item) {
  const base = store.song(item.songId);
  if (!item.own) return base;
  return {
    artist: '', time: '', tempo: null, capo: 0, tags: [], copyright: '', notes: '', ...(base || {}),
    id: item.songId, title: item.own.title || (base ? base.title : 'Untitled song'), key: item.own.key || '', content: item.own.content,
    transpose: 0, own: true,
  };
}

// What a set's own version of a song starts from: the song as the set shows it now, written out in that key.
export function ownStart(store, item) {
  const song = itemSong(store, item);
  if (!song) return null;
  const d = display(song, { setKey: item.key });
  return { title: song.title, key: d.key || '', content: shiftChords(song.content || '', d.transpose, d.key) };
}

export function setText(set, store, { charts = false } = {}) {
  const lines = [`${set.name}${set.date ? ' · ' + fmtDate(set.date, { weekday: 'long' }) : ''}`, ''];
  set.items.forEach((item, i) => {
    const song = itemSong(store, item);
    if (!song) { lines.push(`${i + 1}. (song removed)`); return; }
    const d = display(song, { setKey: item.key });
    lines.push(`${i + 1}. ${song.title}${d.key ? ` (${d.key}${d.capo ? `, capo ${d.capo}` : ''})` : ''}`);
  });
  if (set.notes) lines.push('', set.notes);
  if (!charts) return lines.join('\n') + '\n';
  const out = [lines.join('\n')];
  for (const item of set.items) {
    const song = itemSong(store, item);
    if (song) out.push(songText(song, { setKey: item.key }));
  }
  return out.join('\n\n' + '-'.repeat(40) + '\n\n');
}

export function songMenuFilename(song, ext) {
  return safeFilename(song.title) + ext;
}

export function groupSets(sets) {
  const today = todayYmd();
  const upcoming = sets.filter(s => s.date && s.date >= today).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const past = sets.filter(s => s.date && s.date < today).sort((a, b) => b.date.localeCompare(a.date));
  const undated = sets.filter(s => !s.date).sort((a, b) => a.name.localeCompare(b.name));
  return { upcoming, past, undated };
}

// The list of sets in order of date, as groups with a heading each. order 'new' runs from the latest date down
// to the earliest (sets to come, then past ones); 'old' runs the other way. Sets with no date come last, in the
// order they were made.
export function orderSets(sets, order = 'new', today = todayYmd()) {
  const dir = order === 'old' ? 1 : -1;
  const byDate = (a, b) => dir * a.date.localeCompare(b.date) || a.name.localeCompare(b.name);
  const upcoming = { title: 'Coming up', list: sets.filter(s => s.date && s.date >= today).sort(byDate) };
  const past = { title: 'Past', list: sets.filter(s => s.date && s.date < today).sort(byDate) };
  const undated = { title: 'No date', list: sets.filter(s => !s.date).sort((a, b) => dir * ((a.createdAt || 0) - (b.createdAt || 0)) || a.name.localeCompare(b.name)) };
  return [...(dir < 0 ? [upcoming, past] : [past, upcoming]), undated].filter(g => g.list.length);
}

export function setLabel(set) {
  if (!set.date) return set.name;
  const rel = relDay(set.date);
  return `${set.name} · ${fmtDate(set.date)}${rel ? ` (${rel})` : ''}`;
}

// "Add to set" menu for a song, adding it in the key it is shown in.
export function addToSetMenu(anchor, ctx, song, key) {
  const { store } = ctx;
  const { upcoming, undated, past } = groupSets(store.sets());
  const list = [...upcoming, ...undated, ...past.slice(0, 5)];
  const items = [{ heading: 'Add to set' }];
  for (const s of list) {
    const has = s.items.some(i => i.songId === song.id);
    items.push({ label: s.name, value: s.id, hint: [s.date ? fmtDate(s.date) : '', has ? 'already in it' : ''].filter(Boolean).join(' · ') });
  }
  items.push({ sep: true }, { label: 'New set…', value: '__new' });
  menu(anchor, items, async v => {
    let setId = v;
    if (v === '__new') {
      setId = await newSetDialog(ctx);
      if (!setId) return;
    }
    const set = store.set(setId);
    if (!set) return;
    // a song goes into a set once
    if (set.items.some(i => i.songId === song.id)) { toast(`“${song.title}” is already in ${set.name}`, { action: 'Open set', onAction: () => ctx.navigate('set-' + setId) }); return; }
    const d = display(song);
    const item = { songId: song.id };
    if (key && key !== d.written) item.key = key;
    store.patchSet(setId, { items: [...set.items, { id: 'i-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ...item }] });
    toast(`Added to ${set.name}`, { action: 'Open set', onAction: () => ctx.navigate('set-' + setId) });
  });
}

export async function newSetDialog(ctx, preset = {}) {
  const today = todayYmd();
  const r = await dialog({
    title: 'New set',
    body: `<label class="fld"><span>Name</span><input name="name" required maxlength="120" value="${esc(preset.name || '')}" placeholder="Sunday morning, rehearsal, gig…" autocomplete="off"></label>
      <label class="fld"><span>Date</span><input name="date" type="date" value="${esc(preset.date ?? today)}"></label>`,
    actions: [{ label: 'Create set', value: 'ok', kind: 'primary' }],
    onOpen: d => d.querySelector('input[name=name]').focus(),
    collect: d => {
      const name = d.querySelector('input[name=name]').value.trim();
      if (!name) { d.querySelector('input[name=name]').focus(); return false; }
      return { name, date: d.querySelector('input[name=date]').value };
    },
  });
  if (!r) return null;
  return ctx.store.saveSet({ name: r.data.name, date: r.data.date, notes: '', items: preset.items || [] });
}

export function chordsForDiagrams(song, map) {
  return uniqueChords(song, map);
}

// Scrolls the page at a steady speed until it reaches the bottom.
export function createAutoscroll(onChange) {
  let raf = 0;
  let last = 0;
  let carry = 0;
  let speed = 3;
  const pxPerSecond = () => 6 + speed * 5;
  const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  const step = t => {
    if (!last) last = t;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    carry += pxPerSecond() * dt;
    const whole = Math.floor(carry);
    if (whole >= 1) {
      window.scrollBy(0, whole);
      carry -= whole;
    }
    if (atBottom()) { stop(); return; }
    raf = requestAnimationFrame(step);
  };
  function start() {
    if (raf || atBottom()) return;
    last = 0;
    carry = 0;
    raf = requestAnimationFrame(step);
    onChange(true);
  }
  function stop() {
    if (!raf) return;
    cancelAnimationFrame(raf);
    raf = 0;
    onChange(false);
  }
  return {
    start, stop,
    toggle() { if (raf) stop(); else start(); },
    setSpeed(s) { speed = s; },
    get running() { return !!raf; },
  };
}
