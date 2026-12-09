import test from 'node:test';
import assert from 'node:assert/strict';
import { makeKeyShifter, SHIFT_FRAME, SHIFT_HOP } from '../src/js/keyshift.js';

const RATE = 44100;

// A source over two arrays, silent outside them.
const over = (left, right) => (start, n, l, r) => {
  for (let i = 0; i < n; i++) {
    const t = start + i;
    l[i] = t >= 0 && t < left.length ? left[t] : 0;
    r[i] = t >= 0 && t < right.length ? right[t] : 0;
  }
};

// Shifts the whole of left/right in blocks of 128, the way the worklet does, with ratio(t) at each block.
function shiftAll(left, right, ratio, block = 128) {
  const sh = makeKeyShifter(SHIFT_FRAME, SHIFT_HOP);
  const outL = new Float32Array(left.length), outR = new Float32Array(left.length);
  const bl = new Float32Array(block), br = new Float32Array(block);
  const src = over(left, right);
  sh.reset(0);
  for (let t = 0; t < left.length; t += block) {
    const n = Math.min(block, left.length - t);
    sh.render(src, t, n, bl, br, typeof ratio === 'function' ? ratio(t) : ratio);
    outL.set(bl.subarray(0, n), t);
    outR.set(br.subarray(0, n), t);
  }
  return [outL, outR];
}

const tone = (n, ...freqs) => Float32Array.from({ length: n }, (_, i) => freqs.reduce((s, f) => s + 0.3 * Math.sin((2 * Math.PI * f * i) / RATE), 0));

// The strongest frequencies in a stretch of sound, found by a fine DFT search around the guesses.
function strength(x, from, to, f) {
  let re = 0, im = 0;
  for (let i = from; i < to; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from));
    re += x[i] * w * Math.cos((2 * Math.PI * f * i) / RATE);
    im -= x[i] * w * Math.sin((2 * Math.PI * f * i) / RATE);
  }
  return Math.hypot(re, im);
}
function peakNear(x, from, to, guess, span = 40) {
  let best = guess, top = -1;
  for (let f = guess - span; f <= guess + span; f += 0.25) {
    const s = strength(x, from, to, f);
    if (s > top) { top = s; best = f; }
  }
  return best;
}

test('at the same key, the sound comes through unchanged', () => {
  const n = RATE;
  const left = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.05) * 0.4 + Math.sin(i * 0.31) * 0.2);
  const right = Float32Array.from({ length: n }, (_, i) => Math.cos(i * 0.013) * 0.3);
  const [l, r] = shiftAll(left, right, 1);
  let worst = 0;
  for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(l[i] - left[i]), Math.abs(r[i] - right[i]));
  assert.ok(worst < 1e-5, `off by ${worst}`);
});

test('a note moves by the interval asked, on both channels', () => {
  const n = 2 * RATE;
  for (const semis of [2, -3, 5, -1]) {
    const ratio = Math.pow(2, semis / 12);
    const [l, r] = shiftAll(tone(n, 440), tone(n, 330), ratio);
    const fl = peakNear(l, RATE / 2, RATE / 2 + 16384, 440 * ratio);
    const fr = peakNear(r, RATE / 2, RATE / 2 + 16384, 330 * ratio);
    assert.ok(Math.abs(fl - 440 * ratio) < 1, `${semis}: left at ${fl}, want ${440 * ratio}`);
    assert.ok(Math.abs(fr - 330 * ratio) < 1, `${semis}: right at ${fr}, want ${330 * ratio}`);
    // nothing much is left at the old pitch
    assert.ok(strength(l, RATE / 2, RATE / 2 + 16384, 440) < 0.05 * strength(l, RATE / 2, RATE / 2 + 16384, fl));
  }
});

test('every note of a chord moves, and a low bass note too', () => {
  const n = 2 * RATE, ratio = Math.pow(2, 4 / 12);
  const [l] = shiftAll(tone(n, 110, 196, 261.63, 329.63), tone(n, 55), ratio);
  for (const f of [110, 196, 261.63, 329.63]) {
    const got = peakNear(l, RATE / 2, RATE / 2 + 32768, f * ratio, 6);
    assert.ok(Math.abs(got - f * ratio) < 1, `${f} went to ${got}, want ${f * ratio}`);
  }
});

test('the timing stays: a note starts and stops where it did, without clicks or wobble', () => {
  const n = 2 * RATE, on = Math.round(0.5 * RATE), off = Math.round(1.25 * RATE);
  const burst = Float32Array.from({ length: n }, (_, i) => (i >= on && i < off ? 0.4 * Math.sin((2 * Math.PI * 392 * i) / RATE) : 0));
  const [l] = shiftAll(burst, burst, Math.pow(2, 3 / 12));
  const rms = (from, to) => Math.sqrt(l.slice(from, to).reduce((s, v) => s + v * v, 0) / (to - from));
  const ms = RATE / 100;
  // Loud while the note sounds, quiet well before and after it.
  assert.ok(rms(on - 10 * ms, on - 5 * ms) < 0.02, 'quiet before');
  assert.ok(rms(off + 5 * ms, off + 10 * ms) < 0.02, 'quiet after');
  const steady = [];
  for (let t = on + 10 * ms; t < off - 10 * ms; t += ms) steady.push(rms(t, t + ms));
  const lo = Math.min(...steady), hi = Math.max(...steady);
  assert.ok(lo > 0.2 && hi < 0.35, `level ${lo}..${hi}`);
  assert.ok(hi / lo < 1.15, `the level wobbles ${lo}..${hi}`);
  // No sample jumps more than a smooth tone of that pitch and level could.
  let jump = 0;
  for (let i = on + 10 * ms; i < off - 10 * ms; i++) jump = Math.max(jump, Math.abs(l[i] - l[i - 1]));
  assert.ok(jump < 0.4 * 1.2 * (2 * Math.PI * 392 * Math.pow(2, 3 / 12)) / RATE, `jump ${jump}`);
});

test('changing the key while playing keeps going, and lands on the new key', () => {
  const n = 2 * RATE;
  const ratioAt = t => (t < RATE ? Math.pow(2, 2 / 12) : Math.pow(2, -2 / 12));
  const [l] = shiftAll(tone(n, 440), tone(n, 440), ratioAt);
  assert.ok(l.every(Number.isFinite));
  const before = peakNear(l, RATE / 2, RATE / 2 + 16384, 440 * Math.pow(2, 2 / 12));
  const after = peakNear(l, RATE + 8192, RATE + 8192 + 16384, 440 * Math.pow(2, -2 / 12));
  assert.ok(Math.abs(before - 493.88) < 1 && Math.abs(after - 392) < 1, `${before} then ${after}`);
});

test('starting again anywhere lines the sound up with the song', () => {
  const n = RATE, left = tone(n, 300), sh = makeKeyShifter(SHIFT_FRAME, SHIFT_HOP);
  const l = new Float32Array(128), r = new Float32Array(128);
  sh.reset(20000);
  sh.render(over(left, left), 20000, 128, l, r, 1);
  for (let i = 0; i < 128; i++) assert.ok(Math.abs(l[i] - left[20000 + i]) < 1e-5);
});
