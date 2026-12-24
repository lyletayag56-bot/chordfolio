// The beat and the bars of a recording, heard by a small neural network: Beat This! (Foscarin, Schlüter and Widmer,
// ISMIR 2024), its "small" model, MIT licence. Here is what the network needs to be given, and how its scores are
// turned into beats and bars. These functions also run inside a worker, as text (see ears.js): they may use only
// each other, and makeComplexFft.
import { makeComplexFft } from './parts.js';

export const BEAT_NET = Object.freeze({ rate: 22050, nfft: 1024, hop: 441, bands: 128, low: 30, high: 11000, window: 1500, border: 6 });

// Triangular filters evenly spaced on the mel scale as Slaney drew it, over the bins of an FFT: { first, weights }
// for each band.
export function melBands({ rate, nfft, bands, low, high }) {
  const toMel = f => (f < 1000 ? (3 * f) / 200 : 15 + (Math.log(f / 1000) * 27) / Math.log(6.4));
  const toHz = m => (m < 15 ? (200 * m) / 3 : 1000 * Math.exp(((m - 15) * Math.log(6.4)) / 27));
  const a = toMel(low), b = toMel(high);
  const at = Array.from({ length: bands + 2 }, (_, i) => toHz(a + ((b - a) * i) / (bands + 1)));
  const bins = (nfft >> 1) + 1, step = Math.floor(rate / 2) / (bins - 1);
  return Array.from({ length: bands }, (_, m) => {
    const weights = [];
    let first = -1;
    for (let k = 0; k < bins; k++) {
      const f = k * step, w = Math.min((f - at[m]) / (at[m + 1] - at[m]), (at[m + 2] - f) / (at[m + 2] - at[m + 1]));
      if (w > 0) { if (first < 0) first = k; weights.push(w); }
    }
    return { first: Math.max(0, first), weights };
  });
}

// The network's view of the sound: 50 frames a second of 128 bands. x: one channel at 22 050 samples a second.
export function beatSpectrum(x, net) {
  const { nfft, hop, bands } = net, half = nfft >> 1, frames = Math.floor(x.length / hop) + 1, n = x.length;
  const fft = makeComplexFft(nfft), filters = melBands(net);
  const win = Float64Array.from({ length: nfft }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nfft));
  const re = new Float64Array(nfft), im = new Float64Array(nfft), mags = [new Float64Array(half + 1), new Float64Array(half + 1)];
  const data = new Float32Array(frames * bands), scale = 1 / Math.sqrt(nfft);
  const at = i => { // past either end the sound is mirrored
    if (i < 0) i = -i;
    if (i >= n) i = 2 * (n - 1) - i;
    return i >= 0 && i < n ? x[i] : 0;
  };
  for (let f = 0; f < frames; f += 2) {
    // two frames at a time, as the two halves of one complex sound
    for (let i = 0; i < nfft; i++) {
      re[i] = at(f * hop - half + i) * win[i];
      im[i] = f + 1 < frames ? at((f + 1) * hop - half + i) * win[i] : 0;
    }
    fft(re, im, false);
    for (let k = 0; k <= half; k++) {
      const j = k ? nfft - k : 0;
      mags[0][k] = 0.5 * scale * Math.hypot(re[k] + re[j], im[k] - im[j]);
      mags[1][k] = 0.5 * scale * Math.hypot(im[k] + im[j], re[j] - re[k]);
    }
    for (let g = 0; g < 2 && f + g < frames; g++) {
      for (let m = 0; m < bands; m++) {
        const { first, weights } = filters[m];
        let s = 0;
        for (let i = 0; i < weights.length; i++) s += weights[i] * mags[g][first + i];
        data[(f + g) * bands + m] = Math.log1p(1000 * s);
      }
    }
  }
  return { data, frames };
}

// The network over a whole song, window by window. run(window, frames), a window being frames x bands, gives
// { beat, downbeat }: a score a frame. Gives the same for the song, and how many frames there are a second.
export async function beatScores(spect, run, net, onProgress = () => {}) {
  const { window: size, border, bands } = net, T = spect.frames, starts = [];
  for (let s = -border; s < T - border; s += size - 2 * border) starts.push(s);
  if (T > size - 2 * border) starts[starts.length - 1] = T - (size - border);
  const beat = new Float32Array(T).fill(-1000), downbeat = new Float32Array(T).fill(-1000);
  // later windows first, so that where two meet the earlier one is kept
  for (let w = starts.length - 1; w >= 0; w--) {
    const from = starts[w];
    const frames = Math.min(size, Math.max(0, -from) + Math.min(from + size, T) - Math.max(from, 0) + Math.max(0, Math.min(border, from + size - T)));
    const input = new Float32Array(frames * bands);
    for (let f = 0; f < frames; f++) {
      const t = from + f;
      if (t >= 0 && t < T) input.set(spect.data.subarray(t * bands, (t + 1) * bands), f * bands);
    }
    const got = await run(input, frames);
    for (let f = border; f < frames - border; f++) {
      const t = from + f;
      if (t >= 0 && t < T) { beat[t] = got.beat[f]; downbeat[t] = got.downbeat[f]; }
    }
    onProgress((starts.length - w) / starts.length);
  }
  return { beat, downbeat, fps: net.rate / net.hop };
}

// The beats and bars that explain the scores best, chosen for the song as a whole: a pointer moves through bars of
// three or four beats at a pace that changes little from one beat to the next (the bar-pointer model of Whiteley,
// Cemgil and Godsill, 2006, with the tempo changes at beats of Krebs, Böck and Widmer, 2015). A bar may be cut
// short, as songs now and then do, at a price. Gives { beats: [seconds], places: [0 for the first beat of a bar, 1
// for the second, ...], meter }.
export function followBeats({ beat, downbeat, fps }, { slowest = 55, fastest = 215, meters = [3, 4], steady = 100, near = 16, cut = 12 } = {}) {
  const T = beat.length;
  if (T < fps * 2) return { beats: [], places: [], meter: 4 };
  const shortest = Math.max(2, Math.round((60 * fps) / fastest)), longest = Math.round((60 * fps) / slowest);
  const paces = longest - shortest + 1; // a pace: how many frames a beat lasts
  const base = new Int32Array(paces + 1);
  for (let i = 0; i < paces; i++) base[i + 1] = base[i] + shortest + i;
  const per = base[paces]; // the places within one beat, at every pace
  // what it costs to go from one pace to another at a beat
  const turn = new Float64Array(paces * paces);
  for (let a = 0; a < paces; a++) {
    let sum = 0;
    for (let b = 0; b < paces; b++) sum += Math.exp(-steady * Math.abs((shortest + b) / (shortest + a) - 1));
    for (let b = 0; b < paces; b++) turn[b * paces + a] = -steady * Math.abs((shortest + b) / (shortest + a) - 1) - Math.log(sum);
  }
  const sigmoid = v => 1 / (1 + Math.exp(-v)), eps = 1e-5;
  const pb = new Float64Array(T), pd = new Float64Array(T); // a beat inside a bar, the first beat of one
  for (let t = 0; t < T; t++) {
    const d = sigmoid(downbeat[t]) * (1 - eps) + eps / 2, b = sigmoid(beat[t]) * (1 - eps) + eps / 2;
    pd[t] = d;
    pb[t] = Math.max(b - d, eps / 2);
  }
  let best = null;
  for (const meter of meters) {
    const S = per * meter;
    let cur = new Float64Array(S).fill(-Math.log(S)), next = new Float64Array(S);
    const back = new Uint8Array(T * meter * paces); // the pace come from ...
    const short = new Uint8Array(T * paces); // ... and, onto a first beat, how many beats early (0: a whole bar)
    for (let t = 0; t < T; t++) {
      const off = Math.log(Math.max(1e-12, 1 - pb[t] - pd[t]) / (near - 1)), on = Math.log(pb[t]), first = Math.log(pd[t]);
      for (let k = 0; k < meter; k++) {
        const here = k * per, hit = k === 0 ? first : on;
        for (let p = 0; p < paces; p++) {
          const len = shortest + p, s0 = here + base[p], edge = len / near;
          // onto the beat, from the end of the one before, at whatever pace that was
          let top = -Infinity, arg = 0, early = 0;
          for (let e = 0; e < (k === 0 ? meter - 1 : 1); e++) {
            const before = ((k + 2 * meter - 1 - e) % meter) * per, price = e ? cut : 0;
            for (let q = 0; q < paces; q++) {
              const v = cur[before + base[q + 1] - 1] + turn[p * paces + q] - price;
              if (v > top) { top = v; arg = q; early = e; }
            }
          }
          next[s0] = top + hit;
          back[(t * meter + k) * paces + p] = arg;
          if (k === 0) short[t * paces + p] = early;
          for (let i = 1; i < len; i++) next[s0 + i] = cur[s0 + i - 1] + (i < edge ? hit : off);
        }
      }
      [cur, next] = [next, cur];
    }
    let end = 0;
    for (let s = 1; s < S; s++) if (cur[s] > cur[end]) end = s;
    if (!best || cur[end] > best.score) best = { score: cur[end], meter, end, back, short };
  }
  // back along the best way through
  const { meter, back, short } = best;
  let k = Math.floor(best.end / per), p = 0, t = T - 1;
  const rest = best.end - k * per;
  while (base[p + 1] <= rest) p++;
  let i = rest - base[p];
  const beats = [], places = [];
  while (t >= 0) {
    const on = t - i; // the frame this beat began at
    if (on < 0) break;
    // the beat is where it was heard: the strongest moment while the pointer is on it
    let top = on;
    const edge = Math.max(1, Math.ceil((shortest + p) / near)), act = k === 0 ? pd : pb;
    for (let f = on; f < Math.min(T, on + edge); f++) if (act[f] > act[top]) top = f;
    beats.push(top / fps);
    places.push(k);
    const from = back[(on * meter + k) * paces + p];
    k = (k + 2 * meter - 1 - (k === 0 ? short[on * paces + p] : 0)) % meter;
    p = from;
    i = shortest + p - 1;
    t = on - 1;
  }
  return { beats: beats.reverse(), places: places.reverse(), meter };
}
