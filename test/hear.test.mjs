import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hearChords, chordNow } from '../src/js/hear.js';
import { decimator, resample, quietCuts } from '../src/js/sound.js';
import { band, marks, chordNotes } from './synth.mjs';

const G = 'G G C G G G D D Em C G D G C G G'.split(' ');

test('a song in G is heard right: chords, tempo, bars and key', async () => {
  const b = band(G, { bpm: 100 });
  const h = await hearChords(b.samples, b.rate);
  assert.ok(marks(h, b.truth, b.beat).share > 0.95);
  assert.equal(h.tempo, 100);
  assert.equal(h.meter, 4);
  assert.equal(h.key, 'G');
  assert.equal(h.chords[0].chord, 'G');
  assert.ok(h.chords[0].beats >= 7, 'no stray chord before the first');
});

test('a waltz, a minor key and a recording tuned flat', async () => {
  const waltz = band('C C F C C C G G C C F C G G C C'.split(' '), { bpm: 132, meter: 3 });
  const w = await hearChords(waltz.samples, waltz.rate);
  assert.equal(w.meter, 3);
  assert.ok(marks(w, waltz.truth, waltz.beat).share > 0.95);

  const minor = band('Am Am F F C C G G Am Am Dm Dm E E Am Am'.split(' '), { bpm: 126 });
  const m = await hearChords(minor.samples, minor.rate);
  assert.equal(m.key, 'Am');
  assert.ok(marks(m, minor.truth, minor.beat).share > 0.95);

  const flat = band(['D', 'D', 'G', 'A', 'D A', 'Bm G', 'D A', 'G A', 'D', 'D', 'G', 'A'], { bpm: 84, cents: -30 });
  const f = await hearChords(flat.samples, flat.rate);
  assert.ok(Math.abs(f.tuning + 30) <= 8, `tuning heard as ${f.tuning}`);
  assert.ok(marks(f, flat.truth, flat.beat).share > 0.95);
});

test('the same song is heard at the rates a microphone gives', async () => {
  const b = band(G, { bpm: 100 });
  for (const rate of [16000, 14700]) {
    const x = resample(b.samples, b.rate, rate);
    const h = await hearChords(x, rate);
    assert.ok(marks(h, b.truth, b.beat).share > 0.95, `at ${rate}`);
  }
});

test('silence and very short sounds give nothing', async () => {
  assert.equal(await hearChords(new Float32Array(22050 * 20), 22050), null);
  assert.equal(await hearChords(new Float32Array(22050 * 2).fill(0.1), 22050), null);
  assert.equal(chordNow(new Float32Array(16000), 16000), '');
});

test('the chord sounding now', () => {
  const rate = 16000;
  const x = new Float32Array(rate);
  for (const midi of [45, 52, 57, 60, 64]) { // A minor
    const f = 440 * 2 ** ((midi - 69) / 12);
    for (let h = 1; h <= 4; h++) for (let i = 0; i < x.length; i++) x[i] += (0.1 / h) * Math.sin((2 * Math.PI * f * h * i) / rate);
  }
  assert.equal(chordNow(x, rate), 'Am');
  assert.deepEqual(chordNotes('Am').pcs.sort((a, b) => a - b), [0, 4, 9]);
});

test('sound arriving in pieces comes down the same as all at once', () => {
  const rate = 48000;
  const x = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate) + 0.5 * Math.sin((2 * Math.PI * 15000 * i) / rate));
  const whole = decimator(3)(x);
  const d = decimator(3);
  const parts = [];
  for (let at = 0; at < x.length; at += 128) parts.push(d(x.subarray(at, at + 128)));
  const joined = Float32Array.from(parts.flatMap(p => [...p]));
  assert.equal(joined.length, whole.length);
  for (let i = 0; i < whole.length; i += 97) assert.ok(Math.abs(joined[i] - whole[i]) < 1e-6);
  // the high note is gone, the low one kept
  let peak = 0;
  for (let i = 100; i < whole.length - 100; i++) peak = Math.max(peak, Math.abs(whole[i]));
  assert.ok(peak > 0.9 && peak < 1.1, `peak ${peak}`);
});

test('another number of samples a second leaves a note as it was, at any ratio', () => {
  const tone = (rate, f, secs = 0.5) => Float32Array.from({ length: Math.round(rate * secs) }, (_, i) => Math.sin((2 * Math.PI * f * i) / rate));
  for (const [from, to] of [[48000, 22050], [44100, 16000], [16000, 44100], [22050, 22050 * 1.013]]) {
    const y = resample(tone(from, 440), from, to), want = tone(to, 440);
    assert.equal(y.length, Math.floor((from * 0.5 * to) / from));
    let worst = 0;
    for (let i = 200; i < y.length - 200; i++) worst = Math.max(worst, Math.abs(y[i] - want[i]));
    assert.ok(worst < 0.01, `${from} to ${to}: off by ${worst}`);
  }
  // what the new rate cannot hold is taken out, not folded down
  const high = resample(tone(48000, 15000), 48000, 16000);
  assert.ok(Math.max(...high.subarray(200, 7800)) < 0.01);
  const x = tone(48000, 440);
  assert.equal(resample(x, 48000, 48000), x);
});

test('long sound is cut where it is quiet', () => {
  const rate = 16000;
  const x = Float32Array.from({ length: rate * 70 }, (_, i) => Math.sin(i / 7));
  for (let i = rate * 25; i < rate * 25.5; i++) x[i] = 0; // a gap at 25 seconds
  const cuts = quietCuts(x, rate);
  assert.equal(cuts[0], 0);
  assert.ok(Math.abs(cuts[1] / rate - 25.25) < 0.3, `cut at ${cuts[1] / rate}`);
  assert.ok(cuts.length >= 3 && x.length - cuts[cuts.length - 1] <= 29 * rate);
});
