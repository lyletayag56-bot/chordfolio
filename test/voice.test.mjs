import test from 'node:test';
import assert from 'node:assert/strict';
import { voiceRange, fitToVoice, noteName, VOICES } from '../src/js/voice.js';

const RATE = 44100;

// A sung-like line: a buzzy tone with vibrato on each note, short gaps between notes, stereo, as Int16.
function sing(notes, { seconds = 0.5, gap = 0.08, level = 0.3 } = {}) {
  const per = Math.round(seconds * RATE), rest = Math.round(gap * RATE), n = notes.length * (per + rest);
  const data = new Int16Array(2 * n);
  let t = 0, phase = 0;
  for (const m of notes) {
    const f = 440 * Math.pow(2, (m - 69) / 12);
    for (let i = 0; i < per; i++, t++) {
      phase += (f * (1 + 0.01 * Math.sin((2 * Math.PI * 5.5 * i) / RATE))) / RATE;
      const p = phase % 1;
      const v = level * (Math.sin(2 * Math.PI * p) + 0.5 * Math.sin(4 * Math.PI * p) + 0.25 * Math.sin(6 * Math.PI * p)) * Math.min(1, i / 400, (per - i) / 400);
      data[t] = data[n + t] = Math.round(v * 32767);
    }
    t += rest;
  }
  return data;
}

test('the range of a sung line is heard', async () => {
  // G3 up to E5, mostly in between
  const line = [55, 59, 62, 64, 67, 69, 71, 72, 74, 76, 74, 72, 71, 67, 64, 62, 59, 57, 55, 62, 67, 71, 74, 71, 67];
  const r = await voiceRange(sing(line), RATE, { pause: () => {} });
  assert.ok(r, 'heard nothing');
  assert.ok(Math.abs(r.low - 55) <= 1 && Math.abs(r.high - 76) <= 1, `heard ${noteName(r.low)}–${noteName(r.high)}`);
  assert.ok(r.middle > 60 && r.middle < 72);
});

test('a low male line is heard in its octave', async () => {
  const line = [43, 45, 47, 48, 50, 52, 50, 48, 47, 45, 43, 47, 50, 55, 50, 47, 43, 45, 48, 52];
  const r = await voiceRange(sing(line), RATE, { pause: () => {} });
  assert.ok(Math.abs(r.low - 43) <= 1 && Math.abs(r.high - 55) <= 1, `heard ${noteName(r.low)}–${noteName(r.high)}`);
});

test('silence, and a moment of sound, give nothing', async () => {
  assert.equal(await voiceRange(new Int16Array(2 * RATE * 5), RATE, { pause: () => {} }), null);
  assert.equal(await voiceRange(sing([60, 62]), RATE, { pause: () => {} }), null);
});

test('the key change brings the tune into the singer\'s range', () => {
  const tenor = VOICES.find(v => v.id === 'tenor'); // C3–G4
  // already in range: no change
  assert.deepEqual(pick(fitToVoice({ low: 50, high: 64 }, tenor)), { semitones: 0, octave: 0, outside: 0 });
  // three too high: down three
  assert.deepEqual(pick(fitToVoice({ low: 53, high: 70 }, tenor)), { semitones: -3, octave: 0, outside: 0 });
  // a soprano's song: an octave down, then fitted
  const f = fitToVoice({ low: 62, high: 79 }, tenor);
  assert.equal(f.octave, -1);
  assert.equal(f.outside, 0);
  assert.ok(f.low >= tenor.low && f.high <= tenor.high);
  // wider than the voice: as little outside as can be
  const wide = fitToVoice({ low: 40, high: 70 }, tenor);
  assert.equal(wide.outside, 30 - (tenor.high - tenor.low));
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(70), 'Bb4');
});

const pick = f => ({ semitones: f.semitones, octave: f.octave, outside: f.outside });
