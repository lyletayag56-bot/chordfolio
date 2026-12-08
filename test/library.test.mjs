import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_SONGS, sampleSets } from '../src/js/library.js';
import { parseChordPro, chordsOf } from '../src/js/chordpro.js';
import { parseChord, parseKey, guessKey } from '../src/js/music.js';

test('every starter song parses, has chords, and is in its stated key', () => {
  const ids = new Set();
  for (const s of BUILTIN_SONGS) {
    assert.ok(!ids.has(s.id), 'duplicate id ' + s.id);
    ids.add(s.id);
    assert.match(s.id, /^[a-z0-9-]+$/);
    assert.ok(parseKey(s.key), s.title + ' key');
    const parsed = parseChordPro(s.content);
    const chords = chordsOf(parsed);
    assert.ok(chords.length >= 8, s.title + ' has chords');
    for (const c of chords) assert.ok(parseChord(c), `${s.title}: ${c}`);
    assert.equal(guessKey(chords), s.key, s.title + ' starts on its key chord');
    for (const sec of parsed.sections) {
      for (const l of sec.lines) {
        if (l.type === 'lyrics') assert.ok(l.hasLyrics, `${s.title}: chord-only line`);
      }
    }
    // no stray brackets or braces left in lyrics
    for (const sec of parsed.sections) for (const l of sec.lines) {
      if (l.type === 'lyrics') for (const seg of l.segments) assert.ok(!/[[\]{}]/.test(seg.lyric), `${s.title}: ${seg.lyric}`);
    }
  }
  assert.equal(BUILTIN_SONGS.length, 25);
});

test('sample sets point at starter songs and are dated ahead', () => {
  const today = new Date(2026, 11, 8); // Tuesday
  const sets = sampleSets(today);
  const ids = new Set(BUILTIN_SONGS.map(s => s.id));
  for (const set of sets) {
    for (const item of set.items) assert.ok(ids.has(item.songId), item.songId);
    assert.ok(set.date >= '2026-12-08', set.date);
    if (set.items.some(i => i.key)) for (const i of set.items) if (i.key) assert.ok(parseKey(i.key));
  }
  const byId = Object.fromEntries(sets.map(s => [s.id, s]));
  assert.equal(byId['sample-sunday'].date, '2026-12-13');
  assert.equal(byId['sample-campfire'].date, '2026-12-12');
  assert.equal(byId['sample-christmas-eve'].date, '2026-12-24');
  assert.equal(sampleSets(new Date(2026, 11, 26)).find(s => s.id === 'sample-christmas-eve').date, '2027-12-24');
});
