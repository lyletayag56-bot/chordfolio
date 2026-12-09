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

// The whole of a sound at another number of samples a second.
export function resample(samples, from, to) {
  if (from === to) return samples;
  let x = samples;
  if (to < from) {
    const taps = 2 * Math.ceil((4 * from) / to) + 1;
    const h = lowpass((0.9 * to) / from, taps);
    const mid = (taps - 1) / 2;
    x = new Float32Array(samples.length);
    for (let n = 0; n < x.length; n++) {
      let v = 0;
      const lo = Math.max(0, mid - n), hi = Math.min(taps, samples.length - n + mid);
      for (let i = lo; i < hi; i++) v += samples[n + i - mid] * h[i];
      x[n] = v;
    }
  }
  const out = new Float32Array(Math.floor((samples.length * to) / from));
  const step = from / to;
  for (let o = 0; o < out.length; o++) {
    const at = o * step, i = Math.floor(at), f = at - i;
    out[o] = x[i] * (1 - f) + (i + 1 < x.length ? x[i + 1] : x[i]) * f;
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
