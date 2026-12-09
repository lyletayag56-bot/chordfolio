// How high and how low a song's tune goes, heard in its separated voice, and the key change that brings it into a
// singer's range.
import { makeComplexFft } from './parts.js';

const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']; // written as the chords are
export const noteName = midi => `${NOTE[((Math.round(midi) % 12) + 12) % 12]}${Math.floor(Math.round(midi) / 12) - 1}`;

// Comfortable ranges for the usual voice types, as MIDI notes.
export const VOICES = [
  { id: 'bass', label: 'Bass', low: 41, high: 60 },
  { id: 'baritone', label: 'Baritone', low: 45, high: 64 },
  { id: 'tenor', label: 'Tenor', low: 48, high: 67 },
  { id: 'alto', label: 'Alto', low: 53, high: 72 },
  { id: 'mezzo', label: 'Mezzo-soprano', low: 57, high: 76 },
  { id: 'soprano', label: 'Soprano', low: 60, high: 79 },
];

// The sung pitch, frame by frame, by YIN (de Cheveigné and Kawahara, 2002) on a copy of the voice slowed to
// about 11 kHz, gathered into held notes. data: an Int16Array with the left channel then the right. Gives
// { low, high, middle } in MIDI notes: the lowest and highest held notes (leaving out the odd stray one, which is
// more often a slip of the pitch-finder than of the singer) and the middle of the singing; or null when too little
// is sung to tell. `pause` is awaited now and then so a page stays responsive.
export async function voiceRange(data, rate, { pause = () => new Promise(r => setTimeout(r, 0)) } = {}) {
  const length = data.length / 2, step = Math.max(1, Math.round(rate / 11025)), sr = rate / step;
  const n = Math.floor(length / step);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < step; j++) s += data[i * step + j] + data[length + i * step + j];
    x[i] = s / (2 * step * 32768);
  }
  let total = 0;
  for (let i = 0; i < n; i++) total += x[i] * x[i];
  const loud = Math.sqrt(total / Math.max(1, n));
  if (loud < 1e-4) return null;
  const size = 1024, hop = 256, fftSize = 2048;
  const minLag = Math.floor(sr / 1100), maxLag = Math.ceil(sr / 70);
  const fft = makeComplexFft(fftSize);
  const re = new Float64Array(fftSize), im = new Float64Array(fftSize);
  const d = new Float64Array(maxLag + 2);
  const heard = []; // [frame, MIDI note]
  let count = 0, frame = -1;
  for (let start = 0; start + size + maxLag + 1 <= n; start += hop) {
    frame++;
    if (++count % 400 === 0) await pause();
    // quiet frames have no tune to hear
    let e = 0;
    for (let i = 0; i < size; i++) e += x[start + i] * x[start + i];
    if (Math.sqrt(e / size) < 0.25 * loud) continue;
    // d(τ) = Σ (x[i] - x[i+τ])², from the autocorrelation of the frame against the frame and what follows it
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < size + maxLag; i++) re[i] = x[start + i];
    for (let i = 0; i < size; i++) im[i] = x[start + i];
    fft(re, im, false);
    // re holds A = F(longer), im holds B = F(window); the cross-correlation is F⁻¹(conj(B)·A).
    for (let k = 0; k <= fftSize / 2; k++) {
      const j = k ? fftSize - k : 0;
      const ar = 0.5 * (re[k] + re[j]), ai = 0.5 * (im[k] - im[j]);
      const br = 0.5 * (im[k] + im[j]), bi = 0.5 * (re[j] - re[k]);
      const cr = ar * br + ai * bi, ci = ai * br - ar * bi;
      re[k] = cr; im[k] = ci;
      if (k && k < fftSize / 2) { re[j] = cr; im[j] = -ci; }
    }
    fft(re, im, true);
    let shifted = 0;
    for (let i = 0; i < size; i++) shifted += x[start + i] * x[start + i];
    const first = shifted;
    let run = 0, best = -1;
    d[0] = 0;
    for (let tau = 1; tau <= maxLag + 1; tau++) {
      shifted += x[start + size + tau - 1] * x[start + size + tau - 1] - x[start + tau - 1] * x[start + tau - 1];
      const r = re[tau] / fftSize;
      d[tau] = first + shifted - 2 * r;
      run += d[tau];
      d[tau] = run > 0 ? (d[tau] * tau) / run : 1;
    }
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (d[tau] < 0.15) {
        while (tau + 1 <= maxLag && d[tau + 1] < d[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) continue;
    const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
    const lag = best + (den > 0 ? (0.5 * (a - c)) / den : 0);
    const midi = 69 + 12 * Math.log2(sr / lag / 440);
    if (midi > 20 && midi < 100) heard.push([frame, midi]);
  }
  // Held notes: runs of frames in a row within a semitone of where the run began, at least 6 (about 0.14 s).
  const notes = [];
  for (let i = 0; i < heard.length;) {
    let j = i + 1;
    while (j < heard.length && heard[j][0] === heard[j - 1][0] + 1 && Math.abs(heard[j][1] - heard[i][1]) < 1) j++;
    if (j - i >= 6) {
      const run = heard.slice(i, j).map(h => h[1]).sort((p, q) => p - q);
      notes.push(run[run.length >> 1]);
    }
    i = j;
  }
  if (notes.length < 8) return null;
  notes.sort((p, q) => p - q);
  const stray = Math.floor(0.03 * notes.length);
  const all = heard.map(h => h[1]).sort((p, q) => p - q);
  return { low: Math.round(notes[stray]), high: Math.round(notes[notes.length - 1 - stray]), middle: Math.round(all[all.length >> 1]) };
}

// The key change (in semitones, -6 to +6) that brings a tune of range { low, high } into a singer's range, perhaps
// sung an octave lower or higher than the recording (octave -1, 0 or 1). Least singing outside the range first,
// then the smallest change, then the octave as recorded.
export function fitToVoice(tune, voice) {
  let best = null;
  for (let octave = -1; octave <= 1; octave++) {
    for (let semitones = -6; semitones <= 6; semitones++) {
      const low = tune.low + semitones + 12 * octave, high = tune.high + semitones + 12 * octave;
      const outside = Math.max(0, voice.low - low) + Math.max(0, high - voice.high);
      // with room to spare, sit in the middle of the range
      const offCentre = Math.abs((low + high) / 2 - (voice.low + voice.high) / 2);
      const score = [outside, Math.abs(semitones) + 0.01 * offCentre, Math.abs(octave)];
      if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && (score[1] < best.score[1] || (score[1] === best.score[1] && score[2] < best.score[2])))) {
        best = { semitones, octave, low, high, outside, score };
      }
    }
  }
  const { score, ...fit } = best;
  return fit;
}
