import test from 'node:test';
import assert from 'node:assert/strict';
import { BEAT_NET, melBands, beatSpectrum, beatScores, followBeats } from '../src/js/beats.js';

const net = BEAT_NET;

test('the bands lie side by side up the scale, wider as they go', () => {
  const bands = melBands(net);
  assert.equal(bands.length, 128);
  assert.ok(bands.every(b => b.weights.length > 0 && b.weights.every(w => w > 0 && w <= 1)));
  for (let i = 1; i < bands.length; i++) assert.ok(bands[i].first >= bands[i - 1].first);
  assert.ok(bands[127].weights.length > 5 * bands[0].weights.length);
  assert.ok(bands[127].first + bands[127].weights.length <= net.nfft / 2 + 1);
});

test('a note shows in its own band, for as long as it sounds', () => {
  const x = new Float32Array(net.rate * 2), f = 1000;
  for (let i = net.rate * 0.5; i < net.rate * 1.5; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * f * i) / net.rate);
  const { data, frames } = beatSpectrum(x, net), row = t => Array.from(data.subarray(t * 128, (t + 1) * 128));
  assert.equal(frames, 101); // fifty a second, and one
  const middle = row(50), loudest = middle.indexOf(Math.max(...middle)), bands = melBands(net), hz = net.rate / net.nfft;
  assert.ok(bands[loudest].first * hz < f && (bands[loudest].first + bands[loudest].weights.length) * hz > f);
  assert.ok(row(5).every(v => v === 0) && row(95).every(v => v === 0), 'silence is nothing');
});

test('windows of a long song join up, every frame from the right place', async () => {
  for (const frames of [400, 1488, 1489, 1500, 3700]) {
    const data = Float32Array.from({ length: frames * 128 }, (_, i) => (i % 128 ? 0 : i / 128));
    const seen = [];
    const got = await beatScores({ data, frames }, async (input, n) => {
      assert.equal(input.length, n * 128);
      assert.ok(n <= net.window);
      seen.push(n);
      const beat = new Float32Array(n), downbeat = new Float32Array(n);
      for (let f = 0; f < n; f++) { beat[f] = input[f * 128]; downbeat[f] = -input[f * 128]; }
      return { beat, downbeat };
    }, net);
    assert.equal(got.fps, 50);
    for (let t = 0; t < frames; t++) if (got.beat[t] !== t || got.downbeat[t] !== -t) assert.fail(`frame ${t} of ${frames} is ${got.beat[t]}`);
    assert.equal(seen.length, frames <= 1488 ? 1 : frames < 3000 ? 2 : 3);
  }
});

// Scores as the network gives them for beats at these times, the first of each bar told apart, with a little noise.
function scoresFor(beats, places, secs, { weak = () => false } = {}) {
  const fps = 50, T = Math.round(secs * fps), beat = new Float32Array(T).fill(-6), downbeat = new Float32Array(T).fill(-7);
  let seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let t = 0; t < T; t++) { beat[t] += 2 * rnd(); downbeat[t] += 2 * rnd(); }
  beats.forEach((b, i) => { const f = Math.round(b * fps); if (f < T && !weak(i)) { beat[f] = 3; if (places[i] === 0) downbeat[f] = 2.5; } });
  return { beat, downbeat, fps };
}
const steady = (bpm, meter, secs, from = 0.4) => { const beats = [], places = []; for (let i = 0; from + (i * 60) / bpm < secs; i++) { beats.push(from + (i * 60) / bpm); places.push(i % meter); } return { beats, places }; };
// the places in the bar heard for these beats (a beat may be put before the first)
const placed = (got, want) => want.map(t => { const i = got.beats.findIndex(g => Math.abs(g - t) <= 0.05); return i < 0 ? null : got.places[i]; });
const near = (got, want, within = 0.03) => want.every(t => got.some(g => Math.abs(g - t) <= within));

test('beats and bars are followed, in four and in three', () => {
  for (const [bpm, meter] of [[72, 4], [120, 4], [168, 4], [96, 3], [150, 3]]) {
    const { beats, places } = steady(bpm, meter, 40), got = followBeats(scoresFor(beats, places, 40));
    assert.equal(got.meter, meter, `${bpm} in ${meter}`);
    assert.ok(near(got.beats, beats.slice(0, -1)) && got.beats.length <= beats.length + 1, `${bpm} in ${meter}: ${got.beats.length} beats for ${beats.length}`);
    assert.deepEqual(placed(got, beats).slice(0, 24), places.slice(0, 24));
  }
});

test('beats that were not heard are filled in, and a slowing band is kept up with', () => {
  const { beats, places } = steady(100, 4, 40), got = followBeats(scoresFor(beats, places, 40, { weak: i => i % 7 === 3 || (i > 20 && i < 25) }));
  assert.ok(near(got.beats, beats.slice(0, -1)));
  const slow = [], at = [];
  for (let t = 0.5, gap = 0.5, i = 0; t < 40; t += gap, gap *= 1.004, i++) { slow.push(t); at.push(i % 4); }
  const kept = followBeats(scoresFor(slow, at, 40));
  assert.ok(near(kept.beats, slow.slice(0, -1), 0.05), 'half as slow again by the end');
  assert.equal(kept.meter, 4);
});

test('a bar cut short does not throw the ones after it off', () => {
  const beats = Array.from({ length: 62 }, (_, i) => 0.4 + i * 0.5), places = beats.map((_, i) => (i < 30 ? i % 4 : (i - 30) % 4)); // bar 8 has two beats
  const got = followBeats(scoresFor(beats, places, 32));
  assert.equal(got.meter, 4);
  assert.deepEqual(placed(got, beats).slice(0, 60), places.slice(0, 60));
});

test('too little sound gives no beat', () => {
  assert.deepEqual(followBeats({ beat: new Float32Array(20), downbeat: new Float32Array(20), fps: 50 }), { beats: [], places: [], meter: 4 });
});
