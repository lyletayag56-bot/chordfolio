import test from 'node:test';
import assert from 'node:assert/strict';
import { CHORD_NET, KINDS, halveRate, chordSpectrum, chordScores, bassNotes, chordRun, songKey, bassUnder, chordName } from '../src/js/chordnet.js';

const net = CHORD_NET;
const id = name => { const m = /^([A-G]#?)(.*)$/.exec(name); return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].indexOf(m[1]) * 14 + KINDS.indexOf(m[2]); };
const notes = (secs, ...midis) => Float32Array.from({ length: Math.round(secs * net.rate) }, (_, i) => midis.reduce((s, m) => s + 0.2 * Math.sin((2 * Math.PI * 440 * 2 ** ((m - 69) / 12) * i) / net.rate), 0));

test('halving the rate keeps what is low and drops what is high', () => {
  const at = f => { const y = halveRate(Float32Array.from({ length: 8000 }, (_, i) => Math.sin((2 * Math.PI * f * i) / 22050))); return Math.max(...y.subarray(500, 3500)); };
  assert.ok(Math.abs(at(1000) - Math.SQRT2) < 0.02, `${at(1000)}`);
  assert.ok(at(8000) < 0.001);
});

test('each note shows at its own quarter-tone', () => {
  for (const midi of [31, 45, 60, 69, 84]) {
    const { data, frames } = chordSpectrum(notes(2, midi), net), row = Array.from(data.subarray(10 * 144, 11 * 144));
    assert.equal(frames, Math.floor((2 * net.rate) / net.hop) + 1);
    assert.equal(row.indexOf(Math.max(...row)), 2 * (midi - 24), `note ${midi}`);
  }
  assert.ok(chordSpectrum(new Float32Array(net.rate), net).data.every(v => Math.abs(v - Math.log(1e-6)) < 1e-3), 'silence');
});

test('the lowest note is told apart from the chord above it', () => {
  const bass = midis => { const n = bassNotes(chordSpectrum(notes(2, ...midis), net), net); return n[10]; };
  assert.equal(bass([43, 55, 59, 62]), 7); // G under G
  assert.equal(bass([47, 55, 59, 62]), 11); // B under G
  assert.equal(bass([38, 57, 62, 66]), 2); // D
});

test('the windows of a long song are averaged where they overlap', async () => {
  const frames = 250, data = Float32Array.from({ length: frames * 144 }, (_, i) => (i % 144 ? 0 : i / 144));
  let calls = 0;
  const got = await chordScores({ data, frames }, async input => {
    calls++;
    const out = new Float32Array(net.batch * net.window * net.classes);
    for (let f = 0; f < net.batch * net.window; f++) {
      const t = input[f * 144];
      out[f * net.classes + (t % 168)] = 9; // the chord says which frame it was
      out[f * net.classes + 168] = 20; // "some other chord" is never the answer
    }
    return out;
  }, net);
  assert.equal(calls, 1);
  assert.equal(got.frames, frames);
  for (let t = 0; t < frames; t++) {
    const row = Array.from(got.data.subarray(t * 169, (t + 1) * 169)), sum = row.reduce((s, v) => s + Math.exp(v), 0);
    assert.equal(row.indexOf(Math.max(...row)), t % 168);
    assert.ok(Math.abs(sum - 1) < 1e-4, 'they are likelihoods');
  }
});

// Scores for a run of chords, one to so many beats, the right one likelier than the others by `sure`.
function scoresFor(chords, beat, { sure = 4, lead = 0, wrong = {} } = {}) {
  const fps = net.rate / net.hop, secs = lead + chords.length * beat, frames = Math.ceil(secs * fps), data = new Float32Array(frames * 169).fill(-6);
  for (let t = 0; t < frames; t++) {
    const b = Math.floor((t / fps - lead) / beat), name = wrong[b] || chords[b];
    data[t * 169 + (name && name !== '-' ? id(name) : 168)] = -6 + sure;
  }
  return { data, frames, fps };
}
const grid = (n, beat, lead = 0) => ({ beats: Array.from({ length: n }, (_, i) => lead + i * beat), places: Array.from({ length: n }, (_, i) => i % 4) });
const spell = run => run.map(c => `${chordName(c.chord, { pc: 0, minor: false })}:${c.from}-${c.to}`).join(' ');

test('a run of chords is read off the beats, a slip of one beat passed over', () => {
  const song = 'G G G G C C C C D D Em Em G G G G'.split(' '), { beats, places } = grid(16, 0.5);
  assert.equal(spell(chordRun(scoresFor(song, 0.5), beats, places, 4, 8)), 'G:0-8 C:8-16 D:16-20 Em:20-24 G:24-32');
  assert.equal(spell(chordRun(scoresFor(song, 0.5, { sure: 2, wrong: { 5: 'Am', 13: 'Em' } }), beats, places, 4, 8)), 'G:0-8 C:8-16 D:16-20 Em:20-24 G:24-32');
  // silence is left out
  assert.equal(spell(chordRun(scoresFor(['-', '-', '-', '-', ...song.slice(4)], 0.5), beats, places, 4, 8)), 'C:8-16 D:16-20 Em:20-24 G:24-32');
});

test('a chord that comes half a beat early is heard where it comes', () => {
  const half = 'G G G G G G G C C C C C C C C C'.split(' '), { beats, places } = grid(8, 0.5); // in half beats: C from 3.5
  assert.equal(spell(chordRun(scoresFor(half, 0.25, { sure: 6 }), beats, places, 4, 4)), 'G:0-7 C:7-16');
  assert.equal(spell(chordRun(scoresFor(half, 0.25, { sure: 2 }), beats, places, 4, 4)), 'G:0-8 C:8-16', 'not when that is unsure');
});

test('the key comes from the chords, and from what the key network heard', () => {
  const run = (...names) => names.map(n => ({ chord: id(n) })), one = () => 1;
  assert.deepEqual(songKey(run('G', 'C', 'G', 'D', 'Em', 'C', 'D', 'G'), one), { pc: 7, minor: false });
  assert.deepEqual(songKey(run('Am', 'Dm', 'E7', 'Am', 'F', 'Dm', 'E7', 'Am'), one), { pc: 9, minor: true });
  // the same four chords sit in two keys: the sound decides. Places 0-11 are A major up to G# major, 12-23 B minor up to A# minor
  const heard = Array(24).fill(0.01);
  heard[12 + 10] = 0.7;
  assert.deepEqual(songKey(run('Am', 'F', 'C', 'G'), one, heard), { pc: 9, minor: true });
  heard[12 + 10] = 0.01;
  heard[3] = 0.7;
  assert.deepEqual(songKey(run('Am', 'F', 'C', 'G'), one, heard), { pc: 0, minor: false });
});

test('chords are named as the key spells them, with the bass where it is not the root', () => {
  assert.equal(chordName(id('F#m7'), { pc: 2, minor: false }), 'F#m7');
  assert.equal(chordName(id('A#'), { pc: 5, minor: false }), 'Bb');
  assert.equal(chordName(id('G'), { pc: 0, minor: false }, 11), 'G/B');
  assert.equal(chordName(id('G'), { pc: 0, minor: false }, 7), 'G');
});

test('the bass is written only when another note of the chord clearly holds it', () => {
  const fps = 10, held = (...runs) => Int8Array.from(runs.flatMap(([pc, n]) => Array(n).fill(pc)));
  assert.equal(bassUnder(held([11, 20]), fps, 0, 2, id('G')), 11); // G/B
  assert.equal(bassUnder(held([7, 20]), fps, 0, 2, id('G')), 7);
  assert.equal(bassUnder(held([7, 10], [11, 10]), fps, 0, 2, id('G')), 7, 'a bass that walks on to the third');
  assert.equal(bassUnder(held([1, 20]), fps, 0, 2, id('G')), 7, 'no note of the chord');
  assert.equal(bassUnder(held([2, 16], [9, 4]), fps, 0, 2, id('G')), 2, 'mostly the fifth');
  assert.equal(bassUnder(held([2, 11], [9, 9]), fps, 0, 2, id('G')), 7, 'the fifth for little more than half of it');
  assert.equal(bassUnder(new Int8Array(0), fps, 0, 2, id('G')), 7);
});
