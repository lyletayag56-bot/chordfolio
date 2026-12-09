import test from 'node:test';
import assert from 'node:assert/strict';
import { makeComplexFft, demucsDsp, splitWeight, chunkPlan, separateTrack, GEOMETRY } from '../src/js/parts.js';

// A plain DFT to check the FFT against.
function dft(re, im, inv) {
  const n = re.length, s = inv ? 1 : -1, outRe = new Float64Array(n), outIm = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < n; t++) {
      const a = (s * 2 * Math.PI * k * t) / n;
      outRe[k] += re[t] * Math.cos(a) - im[t] * Math.sin(a);
      outIm[k] += re[t] * Math.sin(a) + im[t] * Math.cos(a);
    }
  }
  return [outRe, outIm];
}

// Noise with nothing at the very top of the band: the model's spectrogram leaves out the top bin, where real
// recordings have nothing either.
function noise(n, seed = 1) {
  const raw = new Float32Array(n + 4);
  let x = seed >>> 0;
  for (let i = 0; i < n + 4; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    raw[i] = ((x >>> 8) / 0x1000000 - 0.5) * 0.8;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (raw[i] + 4 * raw[i + 1] + 6 * raw[i + 2] + 4 * raw[i + 3] + raw[i + 4]) / 16;
  return out;
}

test('the FFT matches a plain DFT both ways', () => {
  for (const n of [2, 8, 64]) {
    const fft = makeComplexFft(n);
    const re = Float64Array.from(noise(n, 3)), im = Float64Array.from(noise(n, 5));
    for (const inv of [false, true]) {
      const [wantRe, wantIm] = dft(re, im, inv);
      const gotRe = re.slice(), gotIm = im.slice();
      fft(gotRe, gotIm, inv);
      for (let k = 0; k < n; k++) {
        assert.ok(Math.abs(gotRe[k] - wantRe[k]) < 1e-9 && Math.abs(gotIm[k] - wantIm[k]) < 1e-9, `n=${n} k=${k}`);
      }
    }
  }
  assert.throws(() => makeComplexFft(12));
});

// Demucs leaves out the first two frames and the last two, so only the middle of a window comes back whole: the
// ends, which get almost no weight where windows overlap, come back softer.
test('the spectrogram has the shape the model takes, and gives the middle of the window back', () => {
  for (const [segment, nfft, hop] of [[GEOMETRY.segment, GEOMETRY.nfft, GEOMETRY.hop], [5000, 256, 64]]) {
    const dsp = demucsDsp(segment, nfft, hop);
    assert.equal(dsp.bins, nfft / 2);
    assert.equal(dsp.frames, Math.ceil(segment / hop));
    const sound = new Float32Array(2 * segment);
    sound.set(noise(segment, 7));
    sound.set(noise(segment, 9), segment);
    const re = new Float32Array(2 * dsp.bins * dsp.frames), im = new Float32Array(re.length);
    dsp.stft(sound, re, im);
    const back = new Float64Array(2 * segment);
    dsp.istft(re, im, 0, back);
    const edge = (hop / 2) * 3;
    let worst = 0;
    for (const c of [0, segment]) {
      for (let i = edge; i < segment - edge; i++) worst = Math.max(worst, Math.abs(back[c + i] - sound[c + i]));
    }
    assert.ok(worst < 1e-4, `round trip off by ${worst}`);
    const gain = (from, to) => {
      let a = 0, b = 0;
      for (let i = from; i < to; i++) { a += back[i] * sound[i]; b += sound[i] * sound[i]; }
      return a / b;
    };
    assert.ok(gain(0, 8) < 0.8 && gain(segment - 8, segment) < 1, 'the ends come back softer');
  }
});

test('the spectrogram of a steady tone sits in its bin, scaled as torch.stft(normalized=True) scales it', () => {
  const segment = 5000, nfft = 256, hop = 64, dsp = demucsDsp(segment, nfft, hop);
  const bin = 20, sound = new Float32Array(2 * segment);
  for (let i = 0; i < segment; i++) {
    sound[i] = Math.cos((2 * Math.PI * bin * i) / nfft);
    sound[segment + i] = 0.5 * Math.sin((2 * Math.PI * bin * i) / nfft);
  }
  const re = new Float32Array(2 * dsp.bins * dsp.frames), im = new Float32Array(re.length);
  dsp.stft(sound, re, im);
  const f = 30, at = (c, k) => c * dsp.bins * dsp.frames + k * dsp.frames + f;
  // A Hann window sums to nfft/2, so a unit cosine gives nfft/4 in its bin, then 1/sqrt(nfft).
  const mag = (c, k) => Math.hypot(re[at(c, k)], im[at(c, k)]);
  assert.ok(Math.abs(mag(0, bin) - nfft / 4 / Math.sqrt(nfft)) < 1e-3);
  assert.ok(Math.abs(mag(1, bin) - nfft / 8 / Math.sqrt(nfft)) < 1e-3);
  assert.ok(mag(0, bin + 5) < 1e-4 && mag(1, bin + 5) < 1e-4);
});

test('windows overlap by a quarter, cover every sample once or twice, and fade as a triangle', () => {
  const segment = 1000, stride = 750;
  for (const length of [1, 999, 1000, 1001, 1750, 4321]) {
    const plan = chunkPlan(length, segment, 0.25);
    const cover = new Uint8Array(length);
    for (const { offset, size, trim, start } of plan) {
      assert.equal(start + trim, offset);
      assert.ok(size <= segment && trim >= 0 && trim + size <= segment);
      for (let i = 0; i < size; i++) cover[offset + i]++;
    }
    assert.ok(cover.every(n => n === 1 || n === 2), `length ${length}`);
    plan.forEach((c, i) => assert.equal(c.offset, i * stride));
  }
  const w = splitWeight(segment);
  assert.ok(Math.abs(w[0] - 1 / 500) < 1e-9);
  assert.equal(Math.max(...w), 1);
  for (let i = 0; i < segment; i++) assert.equal(w[i], w[segment - 1 - i]);
});

// A stand-in for the model: part `spec` gets the window's own spectrogram, part `wave` its sound, the rest nothing.
function standIn(geometry, { spec = 0, wave = 1 } = {}) {
  const dsp = demucsDsp(geometry.segment, geometry.nfft, geometry.hop);
  const count = geometry.parts.length, plane = 2 * dsp.bins * dsp.frames;
  let calls = 0;
  const run = async ({ real, imag, sound }) => {
    calls++;
    const outRe = new Float32Array(count * plane), outIm = new Float32Array(count * plane);
    const outWave = new Float32Array(count * 2 * geometry.segment);
    outRe.set(real, spec * plane);
    outIm.set(imag, spec * plane);
    outWave.set(sound, wave * 2 * geometry.segment);
    return { real: outRe, imag: outIm, wave: outWave };
  };
  return { run, calls: () => calls };
}

test('a track split by a stand-in model comes back whole, through the spectrogram and through the sound', async () => {
  const geometry = { segment: 4000, nfft: 256, hop: 64, overlap: 0.25, parts: ['a', 'b', 'c'] };
  const length = 11111; // four windows, the last one short
  const left = noise(length, 11), right = noise(length, 13);
  // Keep it free of a constant offset, which is not given back.
  const mean = (left.reduce((s, v) => s + v, 0) + right.reduce((s, v) => s + v, 0)) / (2 * length);
  for (let i = 0; i < length; i++) { left[i] -= mean; right[i] -= mean; }
  const model = standIn(geometry, { spec: 0, wave: 1 });
  const seen = [];
  const parts = await separateTrack(model.run, left, right, geometry, (done, of) => seen.push([done, of]));
  assert.equal(model.calls(), 4);
  assert.deepEqual(seen, [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.equal(parts.length, 3);
  // Through the sound: whole. Through the spectrogram: whole but for the softer window ends, which only show at
  // the track's own ends and, faintly, where windows overlap.
  const off = (p, from, to) => {
    let worst = 0;
    for (let i = from; i < to; i++) {
      worst = Math.max(worst, Math.abs(parts[p][i] / 32767 - left[i]), Math.abs(parts[p][length + i] / 32767 - right[i]));
    }
    return worst;
  };
  assert.ok(off(1, 0, length) < 2 / 32767, `part 1 off by ${off(1, 0, length)}`);
  assert.ok(off(0, 96, length - 96) < 0.01, `part 0 off by ${off(0, 96, length - 96)}`);
  assert.ok(off(0, 1500, 2500) < 2 / 32767, 'the middle of a window comes back whole');
  assert.ok(parts[2].every(v => v === 0));
});

test('a track shorter than one window, and an empty one, split too', async () => {
  const geometry = { segment: 4000, nfft: 256, hop: 64, overlap: 0.25, parts: ['a', 'b'] };
  const left = noise(1500, 17), right = noise(1500, 19);
  const parts = await separateTrack(standIn(geometry).run, left, right, geometry);
  const avg = left.reduce((s, v, i) => s + v + right[i], 0) / 3000;
  let worst = 0;
  for (let i = 0; i < 1500; i++) worst = Math.max(worst, Math.abs(parts[1][i] / 32767 - (left[i] - avg)));
  assert.ok(worst < 1e-3, `off by ${worst}`);
  const none = await separateTrack(standIn(geometry).run, new Float32Array(0), new Float32Array(0), geometry);
  assert.deepEqual(none.map(p => p.length), [0, 0]);
});
