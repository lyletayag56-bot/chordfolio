import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeText } from '../src/js/importtext.js';
import { sniffHeader, toPlainText, buildChordPro, chordsOf, parseChordPro } from '../src/js/chordpro.js';
import { display, chordMapper, parsed, transposedChordPro } from '../src/js/render.js';
import { BUILTIN_SONGS } from '../src/js/library.js';

const chordsIn = content => chordsOf(parseChordPro(content));

test('a sheet that names a capo is raised to concert pitch, and keeps its capo', () => {
  const a = analyzeText('My Song\nSomeone\nCapo: 2nd fret\n\nG          C        D\nWords of the song go here\n');
  assert.equal(a.capo, 2);
  assert.equal(a.key, 'A');
  assert.deepEqual(chordsIn(a.content), ['A', 'D', 'E']);
  // shown with its capo, the chords are the ones on the sheet
  const d = display({ id: 'x', content: a.content, key: a.key, capo: a.capo });
  assert.deepEqual(chordsIn(a.content).map(chordMapper(d)), ['G', 'C', 'D']);
});

test('the key a sheet names may be the shapes or the sound: the chords decide', () => {
  const body = '\n\nG       Em        C        D\nWords of the song go here and more\n';
  assert.equal(analyzeText('Song\nKey: G\nCapo: 2' + body).key, 'A', 'key of the shapes');
  assert.equal(analyzeText('Song\nKey: A\nCapo: 2' + body).key, 'A', 'key heard');
  assert.equal(analyzeText('Song\nKey: Em\nCapo 3' + body).key, 'Gm', 'relative minor of the shapes');
});

test('ChordPro keeps its chords as written, with the capo only for showing them', () => {
  const a = analyzeText('{title: X}\n{key: A}\n{capo: 2}\n[A]Words [D]here\n');
  assert.equal(a.format, 'chordpro');
  assert.equal(a.key, 'A');
  assert.equal(a.capo, 2);
  assert.deepEqual(chordsIn(a.content), ['A', 'D']);
});

test('a capo the viewer types in reads the pasted chords as shapes too', () => {
  const a = analyzeText('C        F\nSome words here\n', '', { capo: 3 });
  assert.equal(a.capo, 3);
  assert.equal(a.key, 'Eb');
  assert.deepEqual(chordsIn(a.content), ['Eb', 'Ab']);
  assert.deepEqual(chordsIn(analyzeText('C        F\nSome words here\n', '', { capo: 0 }).content), ['C', 'F']);
});

test('several facts on one header line', () => {
  const { info } = sniffHeader('Song Title\nThe Band\nKey: A   Capo: 2 (G shapes)   Tempo: 96\n\nG\nWords');
  assert.equal(info.key, 'A');
  assert.equal(info.capo, 2);
  assert.equal(info.tempo, 96);
  assert.equal(info.artist, 'The Band');
});

// A starter song played in A with a capo on 2 (G shapes) goes out as text and ChordPro and comes back the same.
test('exports come back in as the same song', () => {
  const src = { ...BUILTIN_SONGS.find(s => s.id === 'pd-amazing-grace'), transpose: 2, capo: 2 };
  const d = display(src);
  assert.equal(d.key, 'A');
  assert.equal(d.shapeKey, 'G');
  const concert = chordsIn(transposedChordPro(src, chordMapper({ ...d, shift: d.transpose, shapeKey: d.key })));

  const text = toPlainText(parsed(src), { mapChord: chordMapper(d), title: src.title, artist: src.artist, key: d.key, capo: d.capo, shapes: d.shapeKey });
  assert.match(text, /^Key: A {3}Capo: 2 \(G shapes\)$/m);
  const fromText = analyzeText(text);
  assert.equal(fromText.title, 'Amazing Grace');
  assert.equal(fromText.key, 'A');
  assert.equal(fromText.capo, 2);
  assert.deepEqual(chordsIn(fromText.content), concert);

  const cho = buildChordPro({ ...src, key: d.key, capo: d.capo, content: transposedChordPro(src, chordMapper({ ...d, shift: d.transpose, shapeKey: d.key })) });
  const fromCho = analyzeText(cho);
  assert.equal(fromCho.key, 'A');
  assert.equal(fromCho.capo, 2);
  assert.deepEqual(chordsIn(fromCho.content), concert);
});
