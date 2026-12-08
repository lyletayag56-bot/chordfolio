import test from 'node:test';
import assert from 'node:assert/strict';
import { fingering, fretString, chordCard, pianoSvg } from '../src/js/diagrams.js';
import { chordTones, mod12 } from '../src/js/music.js';

const GUITAR = [40, 45, 50, 55, 59, 64];
const UKE = [67, 60, 64, 69];
const sounding = (f, tuning) => f.frets.map((v, s) => (v < 0 ? null : mod12(tuning[s] + v))).filter(v => v !== null);

test('open guitar chords use their usual shapes', () => {
  const expect = { C: 'x32010', G: '320003', D: 'xx0232', Am: 'x02210', Em: '022000', E7: '020100', Cmaj7: 'x32000', 'D/F#': '2x0232', 'G/B': 'x20003' };
  for (const [c, s] of Object.entries(expect)) assert.equal(fretString(fingering(c, 'guitar')), s, c);
});

test('barre chords move the E and A shapes up the neck', () => {
  assert.equal(fretString(fingering('F', 'guitar')), '133211');
  assert.equal(fretString(fingering('Bb', 'guitar')), 'x13331');
  assert.equal(fretString(fingering('C#m', 'guitar')), 'x46654');
  assert.equal(fretString(fingering('Cdim7', 'guitar')), 'x3424x');
  assert.equal(fretString(fingering('C9', 'guitar')), 'x32333');
  assert.deepEqual(fingering('F', 'guitar').barre, { fret: 1, from: 0, to: 5 });
  assert.equal(fingering('A', 'guitar').barre, null);
  assert.equal(fingering('Eb', 'guitar').base, 6);
});

test('every fingering only sounds notes of its chord', () => {
  const roots = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const kinds = ['', 'm', '7', 'm7', 'maj7', 'sus2', 'sus4', '7sus4', '6', 'm6', '9', 'add9', 'dim', 'dim7', 'm7b5', 'aug', '5', 'madd9', 'mmaj7'];
  for (const r of roots) for (const k of kinds) {
    const chord = r + k;
    const pcs = new Set(chordTones(chord).pcs);
    for (const [inst, tuning] of [['guitar', GUITAR], ['ukulele', UKE]]) {
      const f = fingering(chord, inst);
      assert.ok(f, `${chord} on ${inst}`);
      for (const pc of sounding(f, tuning)) assert.ok(pcs.has(pc), `${chord} on ${inst}: ${fretString(f)}`);
      assert.ok(sounding(f, tuning).includes(chordTones(chord).rootPc) || inst === 'ukulele', `${chord} root on ${inst}`);
      const fretted = f.frets.filter(v => v > 0);
      if (fretted.length) assert.ok(Math.max(...fretted) - Math.min(...fretted) <= 4, `${chord} on ${inst} span ${fretString(f)}`);
    }
  }
});

test('slash chords put the bass note lowest on guitar', () => {
  const f = fingering('C/G', 'guitar');
  assert.equal(fretString(f), '332010');
  const g = fingering('Em/C#', 'guitar');
  const low = g.frets.findIndex(v => v >= 0);
  assert.equal(mod12(GUITAR[low] + g.frets[low]), 1);
  assert.equal(fingering('Am/G', 'ukulele').bassNote, 'G');
});

test('ukulele uses its own shapes', () => {
  const expect = { C: '0003', G: '0232', F: '2010', Am: '2000', D7: '2223', Bb: '3211', Em: '0432' };
  for (const [c, s] of Object.entries(expect)) assert.equal(fretString(fingering(c, 'ukulele')), s, c);
});

test('cards and piano drawings render, escaping the name', () => {
  assert.match(chordCard('G', 'guitar'), /<svg[^>]+aria-label="G on guitar"/);
  assert.match(chordCard('G7', 'piano'), /class="pk-w on"/);
  assert.equal(chordCard('Hello', 'guitar'), '');
  assert.ok(!pianoSvg('C<b>').includes('<b>'));
});
