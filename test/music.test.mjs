import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseChord, isChordLine, parseKey, transposeKey, transposeChord, keySpelling, chordToNashville,
  chordTones, guessKey, blockKey, keyDistance,
} from '../src/js/music.js';

test('parseChord reads roots, suffixes and bass notes', () => {
  assert.deepEqual(parseChord('F#m7b5/C#'), { root: 'F#', rootPc: 6, suffix: 'm7b5', bass: 'C#', bassPc: 1 });
  assert.equal(parseChord('C6/9').suffix, '6/9');
  assert.equal(parseChord('Bb').rootPc, 10);
  assert.equal(parseChord('E♭maj7').rootPc, 3);
  for (const c of ['G', 'Am', 'D/F#', 'Cadd9', 'Gsus4', 'A7sus4', 'Bm7', 'Fmaj7', 'C(add9)', 'E7#9', 'Dm/C', 'G5', 'D2']) {
    assert.ok(parseChord(c), c + ' should parse');
  }
  for (const w of ['Amazing', 'Be', 'Do', 'Dim', 'Add', 'Bad', 'Ed', 'Gab', 'Aug', 'I', 'the', '']) {
    assert.equal(parseChord(w), null, w + ' is not a chord');
  }
});

test('isChordLine tells chord rows from lyrics', () => {
  assert.ok(isChordLine('G        C          G'));
  assert.ok(isChordLine('  D/F#  Em7  |  Cadd9  (x2)'));
  assert.ok(isChordLine('Intro: G D Em C'));
  assert.ok(isChordLine('N.C.   G'));
  assert.ok(!isChordLine('Amazing grace, how sweet the sound'));
  assert.ok(!isChordLine('Am I wrong'));
  assert.ok(!isChordLine(''));
});

test('keys parse and transpose', () => {
  assert.deepEqual(parseKey('Bb'), { pc: 10, minor: false, tonic: 'Bb', name: 'Bb' });
  assert.equal(parseKey('f#m').name, 'F#m');
  assert.equal(parseKey('E minor').name, 'Em');
  assert.equal(parseKey('H'), null);
  assert.equal(transposeKey('G', 2), 'A');
  assert.equal(transposeKey('G', -1), 'F#');
  assert.equal(transposeKey('D', 1), 'Eb');
  assert.equal(transposeKey('Em', 5), 'Am');
  assert.equal(transposeKey('C', 0), 'C');
  assert.equal(keyDistance('G', 'A'), 2);
  assert.equal(keyDistance('G', 'E'), -3);
});

test('spelling follows the key', () => {
  const inD = keySpelling('D');
  assert.equal(inD[10], 'Bb'); // b6 in D
  assert.equal(inD[0], 'C'); // b7
  assert.equal(inD[6], 'F#');
  assert.equal(inD[8], 'G#'); // #4
  const inF = keySpelling('F');
  assert.equal(inF[10], 'Bb');
  assert.equal(inF[1], 'Db');
  const inDb = keySpelling('Db');
  assert.equal(inDb[4], 'E'); // not Fb
  assert.equal(inDb[11], 'B'); // not Cb
  const inEm = keySpelling('Em');
  assert.equal(inEm[3], 'D#'); // leading tone
  assert.equal(inEm[0], 'C');
});

test('transposeChord moves roots and bass and spells by key', () => {
  assert.equal(transposeChord('G', 2, keySpelling('A')), 'A');
  assert.equal(transposeChord('D/F#', 2, keySpelling('A')), 'E/G#');
  assert.equal(transposeChord('Em7', 3, keySpelling('Bb')), 'Gm7');
  assert.equal(transposeChord('C', 3, keySpelling('Bb')), 'Eb');
  assert.equal(transposeChord('(G7)', 5, keySpelling('C')), '(C7)');
  assert.equal(transposeChord('N.C.', 5), 'N.C.');
  assert.equal(transposeChord('G', 0), 'G');
  assert.equal(transposeChord('G', 12), 'G');
});

test('Nashville numbers', () => {
  assert.equal(chordToNashville('G', 'G'), '1');
  assert.equal(chordToNashville('Em7', 'G'), '6m7');
  assert.equal(chordToNashville('D/F#', 'G'), '5/7');
  assert.equal(chordToNashville('F', 'G'), 'b7');
  assert.equal(chordToNashville('Am', 'Am'), '6m');
});

test('chord tones and families', () => {
  assert.deepEqual(chordTones('Am7').pcs, [9, 0, 4, 7]);
  assert.equal(chordTones('Dsus4').family, 'sus4');
  assert.equal(chordTones('G7sus4').family, '7sus4');
  assert.equal(chordTones('Bdim7').family, 'dim7');
  assert.equal(chordTones('Cmaj9').family, 'maj7');
  assert.equal(chordTones('C/E').bassPc, 4);
});

test('guessKey takes the first chord', () => {
  assert.equal(guessKey(['Em', 'G', 'D']), 'Em');
  assert.equal(guessKey(['x', 'Bb', 'F']), 'Bb');
  assert.equal(guessKey([]), '');
});

test('the key of a few chords is the chart’s key when they all belong to it', () => {
  assert.equal(blockKey(['D', 'Em', 'C', 'G', 'G/B', 'Gsus'], 'G'), 'G');
  assert.equal(blockKey(['G', 'G7', 'C', '(Em)', 'D'], 'D'), 'G', 'C is not in D: the first chord says');
  assert.equal(blockKey(['Am', 'F', 'C', 'G'], 'Am'), 'Am');
  assert.equal(blockKey(['E', 'B'], ''), 'E');
  assert.equal(blockKey([], 'G'), '');
});
