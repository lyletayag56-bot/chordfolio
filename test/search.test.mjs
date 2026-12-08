import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, searchSongs, matchRanges, sortTitle } from '../src/js/search.js';

const songs = [
  { id: 'a', title: 'Amazing Grace', artist: 'John Newton', tags: ['Hymn'], content: 'A[G]mazing [G7]grace! How [C]sweet the [G]sound\nThat saved a wretch like me' },
  { id: 'b', title: 'Red River Valley', artist: 'Traditional', tags: ['Folk'], content: 'From this [D]valley they say you are going\nWe will miss your bright eyes and sweet smile' },
  { id: 'c', title: 'The First Noel', artist: 'Traditional English carol', tags: ['Christmas'], content: "The first No[A]el, the angel did say\n'Twas to certain poor shepherds" },
  { id: 'd', title: 'Café Song', artist: 'Zoë', tags: [], content: 'Où est la gare' },
];

test('normalize strips case, accents, apostrophes and punctuation', () => {
  assert.equal(normalize("  'Twas GRACE, that—taught "), 'twas grace that taught');
  assert.equal(normalize('Café Zoë'), 'cafe zoe');
  assert.equal(normalize('주 하나님'), '주 하나님');
});

test('title matches rank above lyric matches', () => {
  const r = searchSongs(songs, 'grace');
  assert.equal(r[0].song.id, 'a');
  assert.equal(r.length, 1);
  const sweet = searchSongs(songs, 'sweet');
  assert.deepEqual(sweet.map(x => x.song.id).sort(), ['a', 'b']);
  assert.ok(sweet[0].snippet.text.includes('sweet'));
});

test('lyric phrases find songs and carry a highlighted snippet', () => {
  const r = searchSongs(songs, 'wretch like');
  assert.equal(r[0].song.id, 'a');
  assert.equal(r[0].snippet.text, 'That saved a wretch like me');
  assert.deepEqual(r[0].snippet.ranges, [[13, 24]]);
});

test('terms may be spread over fields, accents ignored', () => {
  assert.equal(searchSongs(songs, 'traditional valley')[0].song.id, 'b');
  assert.equal(searchSongs(songs, 'cafe zoe')[0].song.id, 'd');
  assert.equal(searchSongs(songs, 'twas certain')[0].song.id, 'c');
  assert.equal(searchSongs(songs, 'christmas')[0].song.id, 'c');
  assert.equal(searchSongs(songs, 'nothing like this').length, 0);
});

test('empty query returns everything unranked', () => {
  assert.equal(searchSongs(songs, '  ').length, 4);
});

test('matchRanges maps back through accents and punctuation', () => {
  assert.deepEqual(matchRanges('Où est, la gare', ['ou est']), [[0, 6]]);
});

test('sortTitle ignores leading articles', () => {
  assert.equal(sortTitle('The First Noel'), 'first noel');
  assert.equal(sortTitle('A Mighty Fortress'), 'mighty fortress');
});
