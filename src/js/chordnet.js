// The chords of a recording, heard by a neural network: the "2E1D" ChordNet of ChordMini (Phan, Jin, Liu and Dong,
// 2026), MIT licence. Here is what the network needs to be given, and how its scores and the beats are turned into a
// run of chords. All but the last few functions also run inside a worker, as text (see ears.js): those may use only
// each other, and makeComplexFft.
import { makeComplexFft } from './parts.js';
import { keySpelling, mod12 } from './music.js';

export const CHORD_NET = Object.freeze({ rate: 22050, hop: 2048, bins: 144, perOctave: 24, low: 440 * 2 ** (-45 / 12), window: 108, batch: 16, classes: 170 });

// Half as many samples a second, louder by √2, so that a note comes out as strong as before.
export function halveRate(x) {
  const mid = 31, h = new Float64Array(2 * mid + 1);
  let sum = 0;
  for (let i = 0; i <= 2 * mid; i++) {
    const t = i - mid, u = (Math.PI * t) / (mid + 1);
    h[i] = (t === 0 ? 0.5 : Math.sin(0.5 * Math.PI * t) / (Math.PI * t)) * (0.42 + 0.5 * Math.cos(u) + 0.08 * Math.cos(2 * u));
    sum += h[i];
  }
  const out = new Float32Array(Math.ceil(x.length / 2)), g = Math.SQRT2 / sum;
  for (let o = 0; o < out.length; o++) {
    const c = 2 * o - mid;
    let v = 0;
    for (let i = Math.max(0, -c); i <= 2 * mid && c + i < x.length; i++) v += x[c + i] * h[i];
    out[o] = v * g;
  }
  return out;
}

// How strongly each quarter-tone from C1 up six octaves sounds, about eleven times a second: a constant-Q
// transform worked out octave by octave (Schörkhuber and Klapuri, 2010) with librosa's numbers, which is what the
// network was taught on. x: one channel at 22 050 samples a second. Gives { data: frames x 144 of log strength, frames }.
export function chordSpectrum(x, net) {
  const { hop, bins, perOctave, low } = net, octaves = bins / perOctave;
  const frames = Math.floor(x.length / hop) + 1, data = new Float32Array(frames * bins);
  // the highest note lies far below half the rate, so one halving costs nothing
  let y = halveRate(x), rate = net.rate / 2, step = hop / 2;
  const top = rate, r = 2 ** (2 / perOctave), Q = (r + 1) / (r - 1); // Q: how many waves of a note its filter spans
  for (let o = octaves - 1; o >= 0; o--) {
    const notes = Array.from({ length: perOctave }, (_, i) => low * 2 ** (o + i / perOctave));
    const nfft = 2 ** Math.ceil(Math.log2((Q * rate) / notes[0])), half = nfft >> 1, fft = makeComplexFft(nfft);
    // each filter is a burst of its note under a Hann window; their spectra let one FFT a frame serve all of them
    const spectra = notes.map(f => {
      const len = (Q * rate) / f, from = Math.floor(-len / 2), n = Math.floor(len / 2) - from, start = Math.floor((nfft - n) / 2);
      const a = new Float64Array(nfft), b = new Float64Array(nfft);
      let norm = 0;
      for (let i = 0; i < n; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n), turn = (2 * Math.PI * f * (from + i)) / rate;
        a[start + i] = w * Math.cos(turn);
        b[start + i] = w * Math.sin(turn);
        norm += w;
      }
      const g = ((len / norm) * Math.sqrt(top / rate)) / Math.sqrt((Q * top) / f) / nfft;
      for (let i = start; i < start + n; i++) { a[i] *= g; b[i] *= g; }
      fft(a, b, false);
      let peak = 0;
      for (let k = 0; k <= half; k++) peak = Math.max(peak, Math.hypot(a[k], b[k]));
      let k0 = 0, k1 = half; // the bins that matter
      while (k0 < half && Math.hypot(a[k0], b[k0]) < 1e-4 * peak) k0++;
      while (k1 > k0 && Math.hypot(a[k1], b[k1]) < 1e-4 * peak) k1--;
      return { k0, a: a.slice(k0, k1 + 1), b: b.slice(k0, k1 + 1) };
    });
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    for (let f = 0; f < frames; f += 2) {
      // two frames through one FFT
      for (let g = 0; g < 2; g++) {
        const from = (f + g) * step - half, to = g ? im : re;
        for (let i = 0; i < nfft; i++) { const j = from + i; to[i] = f + g < frames && j >= 0 && j < y.length ? y[j] : 0; }
      }
      fft(re, im, false);
      for (let b = 0; b < perOctave; b++) {
        const { k0, a, b: c } = spectra[b];
        let r0 = 0, i0 = 0, r1 = 0, i1 = 0;
        for (let i = 0; i < a.length; i++) {
          const k = k0 + i, j = k ? nfft - k : 0;
          const xr = 0.5 * (re[k] + re[j]), xi = 0.5 * (im[k] - im[j]), yr = 0.5 * (im[k] + im[j]), yi = 0.5 * (re[j] - re[k]);
          r0 += a[i] * xr - c[i] * xi; i0 += a[i] * xi + c[i] * xr;
          r1 += a[i] * yr - c[i] * yi; i1 += a[i] * yi + c[i] * yr;
        }
        const at = o * perOctave + b;
        data[f * bins + at] = Math.log(Math.hypot(r0, i0) + 1e-6);
        if (f + 1 < frames) data[(f + 1) * bins + at] = Math.log(Math.hypot(r1, i1) + 1e-6);
      }
    }
    if (o) { y = halveRate(y); rate /= 2; step /= 2; }
  }
  return { data, frames };
}

// The network over a whole song, in windows of ten seconds that overlap by half, their scores averaged. run(batch)
// takes net.batch windows at once and gives their scores. Gives log-likelihoods, frames x 169: the 168 chords (for
// each root from C, the fourteen kinds of KINDS), then no chord.
export async function chordScores(spect, run, net, onProgress = () => {}) {
  const { window: L, batch: N, bins, classes } = net, T = spect.frames, stride = L >> 1;
  const windows = Math.max(1, Math.ceil(Math.max(0, T - L) / stride) + 1);
  const sum = new Float32Array(T * classes), seen = new Float32Array(T);
  for (let w = 0; w < windows; w += N) {
    const input = new Float32Array(N * L * bins);
    for (let i = 0; i < N && w + i < windows; i++) {
      const from = (w + i) * stride;
      input.set(spect.data.subarray(from * bins, Math.min(T, from + L) * bins), i * L * bins);
    }
    const got = await run(input);
    for (let i = 0; i < N && w + i < windows; i++) {
      for (let f = 0; f < L; f++) {
        const t = (w + i) * stride + f;
        if (t >= T) break;
        seen[t]++;
        for (let k = 0; k < classes; k++) sum[t * classes + k] += got[(i * L + f) * classes + k];
      }
    }
    onProgress(Math.min(1, (w + N) / windows));
  }
  // class 168 is "some other chord", which helps nobody here; 169 is no chord
  const out = new Float32Array(T * 169);
  for (let t = 0; t < T; t++) {
    let top = -Infinity, all = 0;
    for (let k = 0; k < classes; k++) if (k !== 168) top = Math.max(top, sum[t * classes + k] / seen[t]);
    for (let k = 0; k < classes; k++) if (k !== 168) all += Math.exp(sum[t * classes + k] / seen[t] - top);
    const whole = top + Math.log(all);
    for (let k = 0; k < 169; k++) out[t * 169 + k] = sum[t * classes + (k === 168 ? 169 : k)] / seen[t] - whole;
  }
  return { data: out, frames: T, fps: net.rate / net.hop };
}

// The lowest note sounding at each moment of a chordSpectrum, as one of the twelve (0 for C): what the bass plays, or
// the lowest string or key. Found by its own strength and that of its overtones.
export function bassNotes(spect, net) {
  const { data, frames } = spect, { bins } = net, out = new Int8Array(frames);
  for (let t = 0; t < frames; t++) {
    const at = k => (k >= 0 && k < bins ? Math.exp(data[t * bins + k]) : 0), note = s => at(2 * s) + 0.5 * (at(2 * s - 1) + at(2 * s + 1));
    let best = 0, top = -1;
    for (let s = 3; s <= 34; s++) { // Eb1 to Bb3
      const v = note(s) + 0.6 * note(s + 12) + 0.35 * note(s + 19) + 0.2 * note(s + 24);
      if (v > top) { top = v; best = s; }
    }
    out[t] = best % 12;
  }
  return out;
}

// --- from here on, on the page ------------------------------------------------------------------------------------

// The kinds of chord the network tells apart, in its order, as they are written here.
export const KINDS = Object.freeze(['m', '', 'dim', 'aug', 'm6', '6', 'm7', 'mMaj7', 'maj7', '7', 'dim7', 'm7b5', 'sus2', 'sus4']);
export const NONE = 168;
const MINOR = [1, 0, 1, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 0];
// How much surer the network has to be of a rarer kind of chord: a plain chart is easier to play, and mostly right.
const RARE = [0, 0, 1, 1, 1, 1, 0.3, 1, 0.3, 0.3, 1, 1, 0.6, 0.6];
// What the choice of chords turns on, in log-likelihood; found by marking it against songs whose chords are known.
export const CHORD_COST = Object.freeze({ onBar: 0.8, midBar: 1.4, offBar: 2.2, offBeat: 3, none: 1, rare: 0.5, third: 0.3, floor: -8 });

// 1 for a chord whose third belongs to the key ({ pc, minor }) while its twin's, major for minor or minor for major,
// does not. Hard to tell apart by ear, the two are leant towards the one that fits.
function fits(chord, key) {
  const kind = chord % 14, root = Math.floor(chord / 14), home = key.minor ? mod12(key.pc + 3) : key.pc;
  if (kind >= 12) return 0;
  const inKey = pc => [0, 2, 4, 5, 7, 9, 11].includes(mod12(pc - home)), minor = MINOR[kind];
  if (key.minor && mod12(root - home) === 4) return minor ? 0 : 1; // a minor key's fifth chord is mostly major
  return inKey(root + (minor ? 3 : 4)) && !inKey(root + (minor ? 4 : 3)) ? 1 : 0;
}

// The run of chords for a song: scores as chordScores gives them, beats in seconds with their places in the bar. A
// chord may change at a beat or half way to the next, soonest where a bar starts. key: the song's, once known. Gives
// [{ from, to, chord }], from and to counted in half beats, chord a number of 0..167; stretches with no chord are
// left out.
export function chordRun(scores, beats, places, meter, end, { key = null, cost = CHORD_COST } = {}) {
  const { data, frames, fps } = scores, marks = [];
  beats.forEach((t, i) => { const next = i + 1 < beats.length ? beats[i + 1] : end; marks.push(t, t + (next - t) / 2); });
  marks.push(end);
  const n = marks.length - 1, S = 169;
  if (n < 1) return [];
  const lean = Float64Array.from({ length: S }, (_, k) => (key && k !== NONE ? cost.third * fits(k, key) : 0));
  const row = b => {
    const out = new Float64Array(S), a0 = marks[b] * fps, a1 = marks[b + 1] * fps;
    let whole = 0;
    for (let t = Math.max(0, Math.round(a0 - 0.5)); t <= Math.min(frames - 1, Math.round(a1 + 0.5)); t++) {
      const share = Math.min(t + 0.5, a1) - Math.max(t - 0.5, a0); // a frame counts by how much of it falls inside
      if (share <= 0) continue;
      for (let k = 0; k < S; k++) out[k] += share * data[t * S + k];
      whole += share;
    }
    for (let k = 0; k < S; k++) out[k] = 0.5 * (Math.max(cost.floor, whole ? out[k] / whole : k === NONE ? 0 : cost.floor) - (k === NONE ? cost.none : cost.rare * RARE[k % 14]) + lean[k]);
    return out;
  };
  const change = b => (b % 2 ? cost.offBeat : places[b / 2] === 0 ? cost.onBar : meter === 4 && places[b / 2] === 2 ? cost.midBar : cost.offBar);
  let score = row(0);
  const back = [];
  for (let b = 1; b < n; b++) {
    let top = 0;
    for (let s = 1; s < S; s++) if (score[s] > score[top]) top = s;
    const c = change(b), here = row(b), from = new Uint8Array(S);
    for (let s = 0; s < S; s++) {
      const stay = score[s] >= score[top] - c;
      from[s] = stay ? s : top;
      here[s] += stay ? score[s] : score[top] - c;
    }
    back.push(from);
    score = here;
  }
  let s = 0;
  for (let i = 1; i < S; i++) if (score[i] > score[s]) s = i;
  const path = new Array(n);
  for (let b = n - 1; b >= 0; b--) { path[b] = s; if (b) s = back[b - 1][s]; }
  const run = [];
  for (let i = 0; i < n;) {
    let j = i + 1;
    while (j < n && path[j] === path[i]) j++;
    if (path[i] !== NONE) run.push({ from: i, to: j, chord: path[i] });
    i = j;
  }
  return run;
}

// The notes of each kind of chord, and how much each step of a scale is felt to belong to a key (Krumhansl and
// Kessler, 1982).
const NOTES = [[0, 3, 7], [0, 4, 7], [0, 3, 6], [0, 4, 8], [0, 3, 7, 9], [0, 4, 7, 9], [0, 3, 7, 10], [0, 3, 7, 11], [0, 4, 7, 11], [0, 4, 7, 10], [0, 3, 6, 9], [0, 3, 6, 10], [0, 2, 7], [0, 5, 7]];
const IN_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const IN_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
// The keys in the order the key network gives them.
const KEY_NET = [...[9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8].map(pc => ({ pc, minor: false })), ...[11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(pc => ({ pc, minor: true }))];

// The key a song is in: { pc, minor }. run: its chords, seconds(item) how long each sounds; heard: what the key
// network makes of the sound (24 numbers), where there is one. Either alone is right less often than the two together.
export function songKey(run, seconds, heard = null) {
  const sum = new Float64Array(12);
  for (const c of run) NOTES[c.chord % 14].forEach((n, i) => { sum[mod12(Math.floor(c.chord / 14) + n)] += seconds(c) * (i ? 1 : 1.5); });
  const mean = a => a.reduce((x, y) => x + y, 0) / 12, m = mean(sum);
  const alike = (profile, pc) => {
    const p = mean(profile);
    let n = 0, a = 0, b = 0;
    for (let i = 0; i < 12; i++) { const x = sum[mod12(i + pc)] - m, y = profile[i] - p; n += x * y; a += x * x; b += y * y; }
    return n / Math.sqrt(a * b || 1);
  };
  let best = -Infinity, key = KEY_NET[3];
  KEY_NET.forEach((k, i) => {
    const s = 6 * alike(k.minor ? IN_MINOR : IN_MAJOR, k.pc) + (heard ? 30 * Math.log(Math.max(1e-6, heard[i])) : 0);
    if (s > best) { best = s; key = k; }
  });
  return key;
}

// The note in the bass under a chord from start to end (seconds): its root, unless another note of it clearly holds the
// bass, as in G/B. notes: from bassNotes, fps of them a second.
export function bassUnder(notes, fps, start, end, chord) {
  const root = Math.floor(chord / 14), all = new Float64Array(12), first = new Float64Array(12), length = end - start;
  let n = 0;
  for (let t = Math.ceil((start + 0.08) * fps); t <= Math.floor((end - 0.05) * fps) && t < notes.length; t++) {
    const w = t / fps < start + length / 2 ? 1.5 : 1; // a chord is named for the bass note it begins on
    all[notes[t]] += w;
    n += w;
    if (t / fps < start + Math.min(length, 0.6)) first[notes[t]]++;
  }
  if (!n) return root;
  const most = a => a.indexOf(Math.max(...a)), e = most(all), step = mod12(e - root), minor = MINOR[chord % 14];
  // how much of the time it has to be there: the third is a common bass note, the others less so
  const need = step === (minor ? 3 : 4) ? 0.5 : step === 7 ? 0.65 : step === 10 || (step === 2 && !minor) ? 0.7 : 2;
  return all[e] / n > need && all[root] / n < 0.1 && most(first) === e ? e : root;
}

// A chord's name in a key: "F#m7", with the bass note after a stroke where it is not the root.
export function chordName(chord, key, bass = -1) {
  const names = keySpelling(key), root = Math.floor(chord / 14);
  return names[root] + KINDS[chord % 14] + (bass >= 0 && bass !== root ? '/' + names[bass] : '');
}
