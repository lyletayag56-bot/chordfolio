// Small tools for sound as numbers: bringing it down to fewer samples a second, as it arrives or all at once.

// A filter that keeps what is below a new upper limit: `cut` is that limit as a share of the old one.
function lowpass(cut, taps) {
  const mid = (taps - 1) / 2;
  const h = new Float64Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const t = (i - mid) * Math.PI * cut;
    h[i] = (t === 0 ? 1 : Math.sin(t) / t) * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)));
    sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  return h;
}

// For sound that arrives in pieces: give each piece, get back every factor-th sample of the filtered sound.
export function decimator(factor) {
  if (factor <= 1) return piece => Float32Array.from(piece);
  const taps = 8 * factor + 1;
  const h = lowpass(0.9 / factor, taps);
  let kept = new Float32Array(0);
  return piece => {
    const buf = new Float32Array(kept.length + piece.length);
    buf.set(kept);
    buf.set(piece, kept.length);
    const count = buf.length >= taps ? Math.floor((buf.length - taps) / factor) + 1 : 0;
    const out = new Float32Array(count);
    for (let o = 0; o < count; o++) {
      const at = o * factor;
      let v = 0;
      for (let i = 0; i < taps; i++) v += buf[at + i] * h[i];
      out[o] = v;
    }
    kept = buf.slice(count * factor);
    return out;
  };
}

// The whole of a sound at another number of samples a second, each new one worked out from the old ones around it
// (a windowed sinc). (Also runs inside a worker, as text: see ears.js.)
export function resample(samples, from, to) {
  if (from === to) return samples;
  const step = from / to, cut = 0.92 * Math.min(1, 1 / step), reach = Math.ceil(10 / Math.min(1, 1 / step)), turns = 128;
  // the filter, at 128 places between two samples
  const table = Array.from({ length: turns + 1 }, (_, p) => {
    const h = new Float32Array(2 * reach), off = p / turns;
    let sum = 0;
    for (let i = 0; i < h.length; i++) {
      const t = i - reach + 1 - off, u = t / reach, a = Math.PI * cut * t;
      h[i] = Math.abs(u) >= 1 ? 0 : (a === 0 ? 1 : Math.sin(a) / a) * (0.5 + 0.5 * Math.cos(Math.PI * u));
      sum += h[i];
    }
    for (let i = 0; i < h.length; i++) h[i] /= sum;
    return h;
  });
  const n = samples.length, out = new Float32Array(Math.floor((n * to) / from));
  for (let o = 0; o < out.length; o++) {
    const at = o * step, base = Math.floor(at), h = table[Math.round((at - base) * turns)], first = base - reach + 1;
    let v = 0;
    for (let i = Math.max(0, -first), last = Math.min(h.length, n - first); i < last; i++) v += samples[first + i] * h[i];
    out[o] = v;
  }
  return out;
}

// Where to cut a long sound into pieces of about `length` seconds, each cut at the quietest moment nearby,
// so that no word is cut in two. Gives the start of every piece, in samples.
export function quietCuts(samples, rate, length = 28, search = 6) {
  const cuts = [0];
  const win = Math.floor(rate * 0.2);
  for (;;) {
    const from = cuts[cuts.length - 1];
    if (samples.length - from <= (length + 1) * rate) break;
    const lo = from + Math.floor((length - search) * rate), hi = from + Math.floor(length * rate);
    let best = hi, least = Infinity;
    for (let at = lo; at + win <= hi; at += win >> 1) {
      let e = 0;
      for (let i = at; i < at + win; i += 4) e += samples[i] * samples[i];
      if (e < least) { least = e; best = at + (win >> 1); }
    }
    cuts.push(best);
  }
  return cuts;
}
