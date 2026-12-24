// Hearing the chords in a recording without any help: the way it is done where the networks of ears.js cannot be had,
// and the chord shown while listening. All of it runs on the device, on the sound itself:
//   1. find the beat, from where the sound gets suddenly louder
//   2. measure how strongly each of the twelve notes sounds during each beat (allowing for a recording that
//      is tuned a little sharp or flat)
//   3. compare that with what each major and minor chord would sound like, and pick the run of chords that
//      fits best while changing chord no more often than music does
//   4. work out the bars and the key from the chords, and listen for sevenths
// It gets most of a plainly played song right. It misses quick changes and richer chords, and a busy mix can
// fool it, so its answer is a draft to correct by ear.
import { keyName, keySpelling, mod12 } from './music.js';
import { makeComplexFft } from './parts.js';

const RATE = 11025; // sound is brought down to about this many samples a second: enough for the notes chords use
const LOW = 36; // C2, as a MIDI note number
const HIGH = 96; // up to B6

// --- helpers ------------------------------------------------------------------------------

const pow2Near = x => 2 ** Math.round(Math.log2(x));

function makeFft(n) {
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { const t = re[i]; re[i] = re[j]; re[j] = t; }
    }
    im.fill(0);
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step], s = sin[k * step];
          const a = start + k, b = a + half;
          const tr = re[b] * c + im[b] * s;
          const ti = im[b] * c - re[b] * s;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  };
}

const hann = n => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));

// One channel, at about RATE samples a second.
export function prepare(samples, rate) {
  const factor = Math.max(1, Math.round(rate / RATE));
  if (factor === 1) return { x: samples, rate };
  // keep what is below the new upper limit, then take every factor-th sample
  const taps = 8 * factor + 1;
  const mid = (taps - 1) / 2;
  const h = new Float64Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const t = i - mid;
    const sinc = t === 0 ? 1 : Math.sin((Math.PI * t * 0.9) / factor) / ((Math.PI * t * 0.9) / factor);
    h[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)));
    sum += h[i];
  }
  const out = new Float32Array(Math.floor(samples.length / factor));
  for (let o = 0; o < out.length; o++) {
    const c = o * factor;
    let v = 0;
    for (let i = 0; i < taps; i++) {
      const j = c + i - mid;
      if (j >= 0 && j < samples.length) v += samples[j] * h[i];
    }
    out[o] = v / sum;
  }
  return { x: out, rate: rate / factor };
}

const tick = () => new Promise(r => setTimeout(r, 0));

// --- the beat -----------------------------------------------------------------------------

// How suddenly the sound grows, about 86 times a second.
async function onsets(x, rate, progress) {
  const n = pow2Near(rate * 0.09);
  const hop = Math.round(rate / 86);
  const fft = makeFft(n);
  const win = hann(n);
  const re = new Float64Array(n), im = new Float64Array(n);
  // bands that widen with pitch, as hearing does
  const edges = [];
  for (let f = 60; f < rate / 2; f *= 1.19) edges.push(Math.max(1, Math.round((f * n) / rate)));
  const bands = edges.length - 1;
  const frames = Math.max(0, Math.floor((x.length - n) / hop) + 1);
  const env = new Float32Array(frames);
  let prev = new Float32Array(bands);
  let cur = new Float32Array(bands);
  for (let t = 0; t < frames; t++) {
    const at = t * hop;
    for (let i = 0; i < n; i++) re[i] = x[at + i] * win[i];
    fft(re, im);
    let flux = 0;
    for (let b = 0; b < bands; b++) {
      let e = 0;
      const hi = Math.max(edges[b] + 1, edges[b + 1]);
      for (let k = edges[b]; k < hi && k < n / 2; k++) e += Math.hypot(re[k], im[k]);
      cur[b] = Math.log1p(100 * e / (hi - edges[b]));
      if (t && cur[b] > prev[b]) flux += cur[b] - prev[b];
    }
    env[t] = flux;
    [prev, cur] = [cur, prev];
    if (t % 2000 === 1999) { progress(t / frames); await tick(); }
  }
  // what stands out from the half second around it
  const w = Math.round(0.25 * rate / hop);
  const out = new Float32Array(frames);
  let run = 0;
  for (let t = 0; t < Math.min(w, frames); t++) run += env[t];
  for (let t = 0; t < frames; t++) {
    const lo = Math.max(0, t - w), hi = Math.min(frames - 1, t + w);
    if (t + w < frames && t > 0) run += env[t + w];
    if (t - w - 1 >= 0) run -= env[t - w - 1];
    out[t] = Math.max(0, env[t] - run / (hi - lo + 1));
  }
  let sq = 0;
  for (const v of out) sq += v * v;
  const sd = Math.sqrt(sq / Math.max(1, frames)) || 1;
  for (let t = 0; t < frames; t++) out[t] /= sd;
  return { env: out, per: hop / rate };
}

// Beats a minute, from how the loud moments repeat. People tap songs at about 110, so that is favoured.
function tempoOf(env, per, T) {
  const lagFor = bpm => 60 / bpm / per;
  const lo = Math.floor(lagFor(220)), hi = Math.ceil(lagFor(48));
  const span = Math.min(env.length, Math.round(90 / per)); // a minute and a half is plenty
  const from = Math.max(0, Math.floor((env.length - span) / 2));
  let best = 0, bestLag = lagFor(110);
  const score = lag => {
    if (lag >= span - 8) return 0;
    let s = 0;
    for (let t = from + lag; t < from + span; t++) s += env[t] * env[t - lag];
    return s / Math.max(1, span - lag);
  };
  for (let lag = lo; lag <= hi && lag < span / 2; lag++) {
    const bpm = 60 / (lag * per);
    // a steady beat also repeats at twice and three times its length; that tells it from its half
    const s = (score(lag) + T.second * score(lag * 2) + T.third * score(lag * 3) + T.fourth * score(lag * 4)) * Math.exp(-0.5 * (Math.log2(bpm / T.centre) / T.spread) ** 2);
    if (s > best) { best = s; bestLag = lag; }
  }
  return bestLag;
}

// The beat times: loud moments about one period apart, chosen as a whole (after Ellis, 2007).
function beatsOf(env, per, period) {
  const n = env.length;
  if (n < period * 4) return [];
  // each moment, with its neighbours
  const local = new Float32Array(n);
  const g = Math.max(1, Math.round(period / 32));
  for (let t = 0; t < n; t++) {
    let v = 0, wsum = 0;
    for (let d = -2 * g; d <= 2 * g; d++) {
      const j = t + d;
      if (j < 0 || j >= n) continue;
      const w = Math.exp(-0.5 * (d / g) ** 2);
      v += env[j] * w; wsum += w;
    }
    local[t] = v / wsum;
  }
  const tight = 100;
  const cum = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2), hi = Math.round(period * 2);
  const pen = new Float32Array(hi + 1);
  for (let d = lo; d <= hi; d++) pen[d] = -tight * Math.log(d / period) ** 2;
  let top = 0;
  for (let t = 0; t < n; t++) {
    let best = -Infinity, arg = -1;
    for (let d = lo; d <= hi; d++) {
      const p = t - d;
      if (p < 0) break;
      const s = cum[p] + pen[d];
      if (s > best) { best = s; arg = p; }
    }
    // a first beat needs something to stand on
    if (arg < 0 || best < 0.01 * top) { cum[t] = local[t]; back[t] = -1; } else { cum[t] = local[t] + best; back[t] = arg; }
    if (cum[t] > top) top = cum[t];
  }
  // the last beat: the best place in the final period
  let end = n - 1;
  for (let t = Math.max(0, n - Math.round(period)); t < n; t++) if (cum[t] > cum[end]) end = t;
  const beats = [];
  for (let t = end; t >= 0; t = back[t]) { beats.push(t * per); if (back[t] < 0) break; }
  return beats.reverse();
}

// --- the notes ----------------------------------------------------------------------------

// How far from standard pitch a recording is, in semitones from -0.5 to 0.5, from where its clearest notes fall. (Also
// runs inside a worker, as text: see ears.js.)
export function tuningIn(x, rate) {
  const n = 2 ** Math.round(Math.log2(rate * 0.37)), half = n >> 1, fft = makeComplexFft(n), binHz = rate / n;
  const win = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  const re = new Float64Array(n), im = new Float64Array(n), mags = new Float64Array(half);
  const places = Math.min(240, Math.max(0, Math.floor((4 * (x.length - n)) / n) + 1)), step = places > 1 ? (x.length - n) / (places - 1) : 0;
  const lo = Math.ceil(150 / binHz), hi = Math.min(half - 2, Math.floor(1200 / binHz));
  let sx = 0, sy = 0;
  for (let p = 0; p < places; p++) {
    const at = Math.floor(p * step);
    for (let i = 0; i < n; i++) re[i] = x[at + i] * win[i];
    im.fill(0);
    fft(re, im, false);
    let max = 0;
    for (let k = 1; k < half; k++) { mags[k] = Math.hypot(re[k], im[k]); if (mags[k] > max) max = mags[k]; }
    for (let k = lo; k <= hi; k++) {
      const m = mags[k];
      if (m < 0.15 * max || m <= mags[k - 1] || m < mags[k + 1]) continue;
      const a = Math.log(mags[k - 1] + 1e-12), b = Math.log(m + 1e-12), c = Math.log(mags[k + 1] + 1e-12);
      const off = 2 * Math.PI * 12 * Math.log2(((k + (0.5 * (a - c)) / (a - 2 * b + c)) * binHz) / 440);
      sx += m * Math.cos(off);
      sy += m * Math.sin(off);
    }
  }
  return sx || sy ? Math.atan2(sy, sx) / (2 * Math.PI) : 0;
}

// How strongly each semitone from LOW to HIGH sounds, about ten times a second.
async function semitones(x, rate, progress) {
  const n = pow2Near(rate * 0.37);
  const hop = n / 4;
  const fft = makeFft(n);
  const win = hann(n);
  const re = new Float64Array(n), im = new Float64Array(n);
  const frames = Math.max(0, Math.floor((x.length - n) / hop) + 1);
  const half = n / 2;
  const binHz = rate / n;

  // 1. how far from standard pitch the recording is
  const tuning = tuningIn(x, rate);

  // 2. which parts of the spectrum belong to which semitone
  const notes = HIGH - LOW;
  const first = new Int32Array(notes), weights = [];
  for (let m = 0; m < notes; m++) {
    const fc = 440 * 2 ** ((LOW + m - 69 + tuning) / 12);
    const k0 = Math.max(1, Math.ceil((fc * 2 ** (-0.8 / 12)) / binHz));
    const k1 = Math.min(half - 1, Math.floor((fc * 2 ** (0.8 / 12)) / binHz));
    const w = [];
    for (let k = k0; k <= k1; k++) w.push(Math.max(0, 1 - Math.abs(12 * Math.log2((k * binHz) / fc)) / 0.8));
    if (!w.length) { w.push(1); first[m] = Math.min(half - 1, Math.max(1, Math.round(fc / binHz))); } else first[m] = k0;
    const s = w.reduce((a, b) => a + b, 0) || 1;
    weights.push(Float32Array.from(w, v => v / s));
  }

  const out = new Float32Array(frames * notes);
  const loud = new Float32Array(frames);
  const row = new Float32Array(notes);
  for (let t = 0; t < frames; t++) {
    const at = t * hop;
    let energy = 0;
    for (let i = 0; i < n; i++) { const v = x[at + i]; energy += v * v; re[i] = v * win[i]; }
    loud[t] = Math.sqrt(energy / n);
    fft(re, im);
    for (let m = 0; m < notes; m++) {
      const w = weights[m];
      let s = 0;
      for (let i = 0; i < w.length; i++) { const k = first[m] + i; s += w[i] * Math.hypot(re[k], im[k]); }
      row[m] = Math.sqrt(s); // quiet notes count for more than their loudness says
    }
    // drums and hiss fill every semitone alike: keep what stands above its neighbours
    for (let m = 0; m < notes; m++) {
      let s = 0, c = 0;
      for (let j = Math.max(0, m - 6); j <= Math.min(notes - 1, m + 6); j++) { s += row[j]; c++; }
      out[t * notes + m] = Math.max(0, row[m] - s / c);
    }
    if (t % 300 === 299) { progress(t / frames); await tick(); }
  }
  return { notes: out, loud, frames, per: hop / rate, width: n / rate, tuning };
}

// --- the chords ---------------------------------------------------------------------------

// What a chord puts into the twelve notes: its own notes, and the overtones each one carries.
function template(tones) {
  const t = new Float64Array(12);
  for (const pc of tones) { t[mod12(pc)] += 1; t[mod12(pc + 7)] += 0.3; t[mod12(pc + 4)] += 0.1; }
  const norm = Math.hypot(...t);
  return t.map(v => v / norm);
}
// The numbers the hearing turns on, found by marking it against recordings whose chords are known.
const TUNE = {
  bass: 0.18, // how much the lowest note counts towards a chord's root
  fifth: 0.05,
  change: 0.12, // what a change of chord costs, when the bars are not known
  onBar: 0.07, // ... on the first beat of a bar
  midBar: 0.12, // ... on the third beat of four
  offBar: 0.22, // ... on any other beat
  flip: 0.08, // extra, for major to minor on the same note or back
  inKey: 0.03, // what a chord gains by belonging to the key
  faint: 0.5, // how much less a faint beat says than a full one (0: as much, 1: in proportion)
  second: 0.5, third: 0, fourth: 0.25, // tempo: how much a beat's twice, three and four times length count
  centre: 110, spread: 0.8, // tempo: the pace people tap at, and how far (in doublings) songs stray from it
};
const TEMPLATES = [];
for (let r = 0; r < 12; r++) TEMPLATES.push({ root: r, minor: false, t: template([r, r + 4, r + 7]) });
for (let r = 0; r < 12; r++) TEMPLATES.push({ root: r, minor: true, t: template([r, r + 3, r + 7]) });
const NONE = 24; // no chord sounding

function fold(notes, at, bass) {
  const out = new Float64Array(12);
  const width = HIGH - LOW;
  for (let m = 0; m < width; m++) {
    const midi = LOW + m;
    const w = bass ? (midi < 60 ? Math.exp(-0.5 * ((midi - 45) / 8) ** 2) : 0) : (midi >= 45 ? Math.exp(-0.5 * ((midi - 64) / 13) ** 2) : 0);
    if (w) out[midi % 12] += w * notes[at + m];
  }
  return out;
}

// How well each chord fits one stretch of sound.
function fitChords(treble, bass, T = TUNE) {
  const tn = Math.hypot(...treble) || 1;
  const bmax = Math.max(...bass) || 1;
  const fit = new Float64Array(25);
  for (let s = 0; s < 24; s++) {
    const { root, t } = TEMPLATES[s];
    let dot = 0;
    for (let i = 0; i < 12; i++) dot += treble[i] * t[i];
    fit[s] = dot / tn + T.bass * (bass[root] / bmax) + T.fifth * (bass[(root + 7) % 12] / bmax);
  }
  return fit;
}

// The best run of chords: each stretch wants the chord that fits it, and each change of chord has a cost.
function bestPath(fits, cost, flip = 0) {
  const n = fits.length;
  const S = 25;
  let score = Float64Array.from(fits[0]);
  const back = [];
  for (let t = 1; t < n; t++) {
    let top = 0;
    for (let s = 1; s < S; s++) if (score[s] > score[top]) top = s;
    const c = cost(t);
    const next = new Float64Array(S);
    const from = new Int8Array(S);
    for (let s = 0; s < S; s++) {
      if (score[s] >= score[top] - c) { next[s] = score[s]; from[s] = s; } else { next[s] = score[top] - c; from[s] = top; }
      // the same note's other chord is the likeliest mishearing, so coming from it costs more
      if (flip && s < 24 && from[s] === (s + 12) % 24) {
        let best = score[s], arg = s;
        for (let p = 0; p < S; p++) {
          if (p === s) continue;
          const v = score[p] - c - (p === (s + 12) % 24 ? flip : 0);
          if (v > best) { best = v; arg = p; }
        }
        next[s] = best; from[s] = arg;
      }
      next[s] += fits[t][s];
    }
    back.push(from);
    score = next;
  }
  let s = 0;
  for (let i = 1; i < S; i++) if (score[i] > score[s]) s = i;
  const path = new Int8Array(n);
  for (let t = n - 1; t >= 0; t--) { path[t] = s; if (t) s = back[t - 1][s]; }
  return path;
}

// Where the bars start, and whether they are of four beats or three: chords mostly change on the first beat.
function barsOf(path) {
  const changes = [];
  for (let t = 1; t < path.length; t++) if (path[t] !== path[t - 1]) changes.push(t);
  let best = { meter: 4, phase: 0, share: 0 };
  if (changes.length < 4) return best;
  for (const meter of [4, 3]) {
    for (let phase = 0; phase < meter; phase++) {
      let hits = 0;
      for (const c of changes) if ((c - phase) % meter === 0) hits++;
      // how far above chance, so that threes and fours can be compared
      const share = (hits / changes.length - 1 / meter) / (1 - 1 / meter);
      if (share > best.share + (meter === 3 ? 0.12 : 0)) best = { meter, phase, share };
    }
  }
  return best;
}

function keyOf(seconds) {
  // seconds[s]: how long each of the 24 chords sounds
  let best = -1, key = { pc: 0, minor: false };
  for (let k = 0; k < 12; k++) {
    const maj = [k, k + 5, k + 7].map(mod12), min = [k + 2, k + 4, k + 9].map(mod12);
    let s = 0;
    for (const r of maj) s += seconds[r];
    for (const r of min) s += seconds[12 + r];
    s += 0.5 * seconds[k] + 0.3 * seconds[12 + mod12(k + 9)];
    if (s > best) { best = s; key = { pc: k, minor: seconds[12 + mod12(k + 9)] > 1.25 * seconds[k] }; }
  }
  return key.minor ? { pc: mod12(key.pc + 9), minor: true } : key;
}

// samples: one channel of sound; rate: its samples a second.
// Gives { duration, tempo, meter, key, tuning, beats: [seconds], chords: [{ start, end, beat, chord }] }, the
// chords in order with the beat each starts on, or null when the recording is too short or silent.
export async function hearChords(samples, sampleRate, { onProgress = () => {}, tune = {} } = {}) {
  const T = { ...TUNE, ...tune };
  const { x, rate } = prepare(samples, sampleRate);
  const duration = x.length / rate;
  if (duration < 4) return null;
  const on = await onsets(x, rate, p => onProgress(0.4 * p));
  const period = tempoOf(on.env, on.per, T);
  let beats = beatsOf(on.env, on.per, period);
  if (beats.length < 8) {
    // no beat to follow: half-second steps
    beats = [];
    for (let t = 0; t < duration; t += 0.5) beats.push(t);
  }
  // carry the beat on to both ends
  const gap = (beats[beats.length - 1] - beats[0]) / (beats.length - 1);
  while (beats[0] - gap > 0) beats.unshift(beats[0] - gap);
  while (beats[beats.length - 1] + gap < duration) beats.push(beats[beats.length - 1] + gap);

  const st = await semitones(x, rate, p => onProgress(0.4 + 0.55 * p));
  const width = HIGH - LOW;
  const sorted = Float32Array.from(st.loud).sort();
  const usual = sorted[Math.floor(sorted.length * 0.7)] || 0;
  if (!usual) return null;

  // one picture of the notes for each beat
  const n = beats.length;
  const treble = [], bass = [], fits = [], quiet = [], strength = [];
  for (let b = 0; b < n; b++) {
    const from = beats[b], to = b + 1 < n ? beats[b + 1] : duration;
    const mean = new Float32Array(width);
    let count = 0, loud = 0;
    // the first sixth of a beat still rings with the chord before it
    const f0 = Math.max(0, Math.ceil((from + (to - from) / 6 - st.width / 2) / st.per));
    const f1 = Math.min(st.frames - 1, Math.floor((to - st.width / 2) / st.per));
    for (let f = f0; f <= Math.max(f0, f1) && f < st.frames; f++) {
      for (let m = 0; m < width; m++) mean[m] += st.notes[f * width + m];
      loud += st.loud[f];
      count++;
    }
    const tr = fold(mean, 0, false), ba = fold(mean, 0, true);
    treble.push(tr); bass.push(ba);
    const silent = !count || loud / count < 0.04 * usual;
    quiet.push(silent);
    const fit = fitChords(tr, ba, T);
    if (silent) { fit.fill(0); fit[NONE] = 1; } else fit[NONE] = 0.2;
    fits.push(fit);
    strength.push(count ? Math.hypot(...tr) : 0);
  }
  // a faint beat (a rest, a muted strum) says less about the chord than a full one
  const full = Float64Array.from(strength).sort()[Math.floor(n * 0.7)] || 1;
  for (let b = 0; b < n; b++) {
    if (quiet[b]) continue;
    const w = 1 - T.faint + T.faint * Math.min(1, strength[b] / full);
    for (let s = 0; s < 24; s++) fits[b][s] *= w;
  }

  // once to find the bars, then again knowing that chords change at their start
  const firstPath = bestPath(fits, () => T.change, T.flip);
  const bars = barsOf(firstPath);
  // the key, from how long each chord sounds
  const secondsOf = p => {
    const seconds = new Float64Array(24);
    for (let b = 0; b < n; b++) if (p[b] < 24) seconds[p[b]] += (b + 1 < n ? beats[b + 1] : duration) - beats[b];
    return seconds;
  };
  const firstKey = keyOf(secondsOf(firstPath));
  // chords that belong to the key are likelier than ones that do not
  if (T.inKey) {
    const k = firstKey.minor ? mod12(firstKey.pc + 3) : firstKey.pc;
    const home = new Set([k, mod12(k + 5), mod12(k + 7), 12 + mod12(k + 2), 12 + mod12(k + 4), 12 + mod12(k + 9)]);
    if (firstKey.minor) home.add(mod12(k + 4)); // a minor key's major fifth chord
    for (let b = 0; b < n; b++) if (!quiet[b]) for (const s of home) fits[b][s] += T.inKey;
  }
  const path = bestPath(fits, t => {
    const pos = (((t - bars.phase) % bars.meter) + bars.meter) % bars.meter;
    if (bars.share < 0.25) return T.change;
    if (pos === 0) return T.onBar;
    return bars.meter === 4 && pos === 2 ? T.midBar : T.offBar;
  }, T.flip);
  const key = keyOf(secondsOf(path));
  const names = keySpelling({ pc: key.pc, minor: key.minor });

  const chords = [];
  for (let b = 0; b < n;) {
    let e = b + 1;
    while (e < n && path[e] === path[b]) e++;
    const start = beats[b], end = e < n ? beats[e] : duration;
    if (path[b] < 24) {
      const { root, minor } = TEMPLATES[path[b]];
      // a seventh, when that note sounds about as strongly as the chord's own
      const sum = new Float64Array(12);
      for (let i = b; i < e; i++) for (let pc = 0; pc < 12; pc++) sum[pc] += treble[i][pc];
      const own = (sum[root] + sum[mod12(root + (minor ? 3 : 4))] + sum[mod12(root + 7)]) / 3;
      const flat7 = sum[mod12(root + 10)], maj7 = sum[mod12(root + 11)];
      let suffix = minor ? 'm' : '';
      if (own > 0 && e - b >= 2) {
        if (flat7 > 0.8 * own && flat7 > 1.4 * maj7) suffix += '7';
        else if (!minor && maj7 > 0.8 * own && maj7 > 1.4 * flat7) suffix = 'maj7';
      }
      chords.push({ start, end, beat: b, beats: e - b, chord: names[root] + suffix });
    }
    b = e;
  }
  // a single beat of some chord before the song's first is the opening strum caught early, not a chord
  if (chords.length > 1 && chords[0].beats === 1 && chords[1].beat === chords[0].beat + 1) chords.shift();
  onProgress(1);
  if (!chords.length) return null;
  return {
    duration,
    tempo: Math.round(60 / gap),
    meter: bars.meter,
    downbeat: bars.phase,
    sure: bars.share >= 0.25, // whether the bars could be told
    key: keyName(key.pc, key.minor),
    tuning: Math.round(st.tuning * 100), // cents sharp (+) or flat (-) of standard pitch
    beats,
    chords,
  };
}

// The chord sounding in a second or so of sound, or '' when none is clear. For showing while listening.
export function chordNow(samples, sampleRate) {
  const { x, rate } = prepare(samples, sampleRate);
  const n = pow2Near(rate * 0.37);
  if (x.length < n) return '';
  const fft = makeFft(n);
  const win = hann(n);
  const re = new Float64Array(n), im = new Float64Array(n);
  let energy = 0;
  const at = x.length - n;
  for (let i = 0; i < n; i++) { const v = x[at + i]; energy += v * v; re[i] = v * win[i]; }
  if (Math.sqrt(energy / n) < 0.004) return '';
  fft(re, im);
  const width = HIGH - LOW;
  const row = new Float32Array(width);
  const binHz = rate / n;
  for (let m = 0; m < width; m++) {
    const fc = 440 * 2 ** ((LOW + m - 69) / 12);
    const k0 = Math.max(1, Math.ceil((fc * 2 ** (-0.5 / 12)) / binHz)), k1 = Math.min(n / 2 - 1, Math.floor((fc * 2 ** (0.5 / 12)) / binHz));
    let s = 0;
    for (let k = k0; k <= Math.max(k0, k1); k++) s += Math.hypot(re[k], im[k]);
    row[m] = Math.sqrt(s / (Math.max(k0, k1) - k0 + 1));
  }
  const clean = new Float32Array(width);
  for (let m = 0; m < width; m++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, m - 6); j <= Math.min(width - 1, m + 6); j++) { s += row[j]; c++; }
    clean[m] = Math.max(0, row[m] - s / c);
  }
  const fit = fitChords(fold(clean, 0, false), fold(clean, 0, true));
  let a = 0, b = -1;
  for (let s = 1; s < 24; s++) { if (fit[s] > fit[a]) { b = a; a = s; } else if (b < 0 || fit[s] > fit[b]) b = s; }
  if (fit[a] < 0.75 || fit[a] - fit[b] < 0.03) return '';
  const { root, minor } = TEMPLATES[a];
  return keySpelling({ pc: 0, minor: false })[root] + (minor ? 'm' : '');
}
