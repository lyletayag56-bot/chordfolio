import test from 'node:test';
import assert from 'node:assert/strict';
import { pageData, searchResults, extractSong, decodeEntities, splitTitle, cleanUrl, searchUrl } from '../src/js/webimport.js';
import { parseChordPro, chordsOf } from '../src/js/chordpro.js';
import { searchPage, tabPage, prePage, noChartPage, TAB_URL } from './fixtures.mjs';

const chordsIn = content => chordsOf(parseChordPro(content));

test('search results keep the versions that are charts, best first within a song', () => {
  const res = searchResults(pageData(searchPage));
  assert.deepEqual(res.map(r => `${r.artist}|${r.kind}|${r.version}`), [
    'Misc Traditional|Chords|2', 'Misc Traditional|Chords|1', 'Misc Traditional|Ukulele Chords|1', 'The Valley Band|Chords|1',
  ]);
  assert.equal(res[0].url, TAB_URL);
  assert.equal(res[0].key, 'E');
  assert.equal(res[0].votes, 310);
});

test('a song page becomes a chart, its capo shapes raised to the key heard', () => {
  const s = extractSong({ url: TAB_URL, html: tabPage });
  assert.equal(s.title, 'Red River Valley');
  assert.equal(s.artist, '', 'a "Misc" artist is no artist');
  assert.equal(s.key, 'E');
  assert.equal(s.capo, 2);
  assert.deepEqual(chordsIn(s.content).slice(0, 3), ['E', 'B7', 'E']);
  assert.match(s.content, /\{start_of_verse: Verse 1\}\nFrom \[E\]this valley/);
  assert.match(s.content, /start_of_chorus/);
  assert.equal(s.copyright, 'Imported from tabs.ultimate-guitar.com');
});

test('any page with its chart in a <pre> can be read', () => {
  const s = extractSong({ url: 'https://www.somechords.example/oh-susanna', html: prePage });
  assert.equal(s.title, 'Oh! Susanna');
  assert.equal(s.artist, 'Stephen Foster');
  assert.equal(s.key, 'G');
  assert.match(s.content, /I \[G\]came from Alabama/);
  assert.match(s.content, /I'\[G\]m going to Louisiana/, 'entities in the page are read as text');
  assert.equal(s.copyright, 'Imported from somechords.example');
  assert.equal(extractSong({ url: 'https://x.example/', html: noChartPage }), null);
});

test('what the browser button sends is read the same way', () => {
  const store = decodeEntities(/data-content="([^"]*)"/.exec(tabPage)[1]);
  assert.equal(extractSong({ url: TAB_URL, title: 'x', store, pres: [], selection: '' }).key, 'E');
  const fromPre = extractSong({ url: 'https://x.example/s', title: 'My Tune chords | Site', store: '', pres: ['menu', 'G        C       D\nSome words to sing here\nG        D       G\nAnd some more words too\n'], selection: '' });
  assert.equal(fromPre.title, 'My Tune');
  assert.deepEqual(chordsIn(fromPre.content).slice(0, 3), ['G', 'C', 'D']);
  const fromSel = extractSong({ url: 'https://x.example/s', title: 'Page', store: '', pres: [], selection: 'Am       F\nThese are the words selected\nC        G\nBy the person on the page\n' });
  assert.deepEqual(chordsIn(fromSel.content), ['Am', 'F', 'C', 'G']);
  assert.equal(extractSong({ url: '', title: '', store: '{broken', pres: [], selection: '' }), null);
});

test('small helpers', () => {
  assert.equal(decodeEntities('I&#39;m &amp; you&#x27;re &quot;ok&quot;'), 'I\'m & you\'re "ok"');
  assert.deepEqual(splitTitle('Oh! Susanna Chords by Stephen Foster @ Somewhere'), { title: 'Oh! Susanna', artist: 'Stephen Foster' });
  assert.deepEqual(splitTitle('Clementine (Chords)'), { title: 'Clementine', artist: '' });
  assert.equal(cleanUrl('example.com/song'), 'https://example.com/song');
  assert.equal(cleanUrl('javascript:alert(1)'), '');
  assert.equal(searchUrl(' red river '), 'https://www.ultimate-guitar.com/search.php?search_type=title&value=red%20river');
});
