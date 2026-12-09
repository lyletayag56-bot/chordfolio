// Playing a song's parts together, each at its own volume, in another key at the same speed.
//
// The key change is a phase vocoder that moves every peak of the spectrum, with the bins around it, to its new
// pitch, and turns their phases so each note carries on smoothly from one frame to the next (Laroche and Dolson,
// "New phase-vocoder techniques for pitch-shifting, harmonizing and other exotic effects", 1999). The drums are
// left out of it: they have no key, and they stay crisper unshifted. It all runs in an audio worklet, reading
// the parts from memory, so changing the key, a part's volume or the place in the song takes effect at once.
import { makeComplexFft } from './parts.js';

export const SHIFT_FRAME = 4096;
export const SHIFT_HOP = 512;

// Everything from here to the worklet's own code also runs inside the worklet, as text.

// A stereo pitch shifter over a source that can be read anywhere: source(start, n, left, right) fills n samples
// from `start` (silence outside the song). render(source, t, n, outL, outR, ratio) writes output samples t..t+n-1,
// lined up with the input, so that output t is input t a ratio higher in pitch. Call reset(t) before rendering
// from anywhere but where the last render ended.
export function makeKeyShifter(nfft, hop) {
  const fft = makeComplexFft(nfft);
  const half = nfft >> 1, ring = 2 * nfft, mask = ring - 1, overlap = nfft / hop;
  const win = new Float64Array(nfft);
  for (let i = 0; i < nfft; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / nfft));
  // Hann on the way in and on the way out: the squares add up to 3/8 of the frames that overlap.
  const gain = 1 / (nfft * overlap * 0.375);
  const re = new Float64Array(nfft), im = new Float64Array(nfft);
  const inL = new Float32Array(nfft), inR = new Float32Array(nfft);
  const outRing = [new Float64Array(ring), new Float64Array(ring)];
  const ch = [0, 1].map(() => ({
    xr: new Float64Array(half + 1), xi: new Float64Array(half + 1),
    yr: new Float64Array(half + 1), yi: new Float64Array(half + 1),
    mag: new Float64Array(half + 1), phase: new Float64Array(half + 1),
    lastPhase: new Float64Array(half + 1), turn: new Float64Array(half + 1), nextTurn: new Float64Array(half + 1),
    peaks: new Int32Array(half + 1),
  }));
  let next = 0, fresh = true;
  const TWO_PI = 2 * Math.PI;
  const wrap = a => a - TWO_PI * Math.round(a / TWO_PI);

  function reset(t) {
    next = Math.floor(t / hop) - overlap + 1;
    fresh = true;
    outRing[0].fill(0);
    outRing[1].fill(0);
    for (const c of ch) { c.turn.fill(0); c.lastPhase.fill(0); }
  }

  // Moves the peaks of one channel's spectrum (xr, xi) to ratio times their frequency, into (yr, yi).
  function shift(c, ratio) {
    const { xr, xi, yr, yi, mag, phase, lastPhase, turn, nextTurn, peaks } = c;
    yr.fill(0);
    yi.fill(0);
    if (ratio === 1) {
      yr.set(xr);
      yi.set(xi);
      turn.fill(0);
      for (let k = 0; k <= half; k++) lastPhase[k] = Math.atan2(xi[k], xr[k]);
      return;
    }
    for (let k = 0; k <= half; k++) {
      mag[k] = Math.sqrt(xr[k] * xr[k] + xi[k] * xi[k]);
      phase[k] = Math.atan2(xi[k], xr[k]);
    }
    let count = 0;
    for (let k = 2; k <= half - 2; k++) {
      const m = mag[k];
      if (m > 1e-9 && m > mag[k - 1] && m >= mag[k + 1] && m > mag[k - 2] && m >= mag[k + 2]) peaks[count++] = k;
    }
    nextTurn.fill(0);
    let from = 0;
    for (let p = 0; p < count; p++) {
      const k0 = peaks[p];
      // The region a peak takes with it runs to the quietest bin before the next peak.
      let to = half + 1;
      if (p + 1 < count) {
        to = k0 + 1;
        for (let k = k0 + 1; k < peaks[p + 1]; k++) if (mag[k] < mag[to]) to = k;
      }
      const centre = (TWO_PI * k0) / nfft;
      const freq = fresh ? centre : centre + wrap(phase[k0] - lastPhase[k0] - centre * hop) / hop;
      const move = (ratio - 1) * freq;
      const bins = Math.round((move * nfft) / TWO_PI);
      const angle = wrap(turn[k0] + move * hop);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      for (let k = from; k < to; k++) {
        nextTurn[k] = angle;
        const j = k + bins;
        if (j < 0 || j > half) continue;
        yr[j] += xr[k] * cos - xi[k] * sin;
        yi[j] += xr[k] * sin + xi[k] * cos;
      }
      from = to;
    }
    turn.set(nextTurn);
    lastPhase.set(phase);
  }

  function frame(source, ratio) {
    const start = next * hop;
    source(start, nfft, inL, inR);
    for (let i = 0; i < nfft; i++) { re[i] = inL[i] * win[i]; im[i] = inR[i] * win[i]; }
    fft(re, im, false);
    const [l, r] = ch;
    for (let k = 0; k <= half; k++) {
      const j = k ? nfft - k : 0;
      l.xr[k] = 0.5 * (re[k] + re[j]); l.xi[k] = 0.5 * (im[k] - im[j]);
      r.xr[k] = 0.5 * (im[k] + im[j]); r.xi[k] = 0.5 * (re[j] - re[k]);
    }
    shift(l, ratio);
    shift(r, ratio);
    fresh = false;
    // The top and bottom bins of a real sound are real.
    l.yi[0] = r.yi[0] = l.yi[half] = r.yi[half] = 0;
    for (let k = 0; k <= half; k++) {
      re[k] = l.yr[k] - r.yi[k]; im[k] = l.yi[k] + r.yr[k];
      if (k && k < half) { re[nfft - k] = l.yr[k] + r.yi[k]; im[nfft - k] = r.yr[k] - l.yi[k]; }
    }
    fft(re, im, true);
    const [oL, oR] = outRing;
    for (let i = nfft - hop; i < nfft; i++) { oL[(start + i) & mask] = 0; oR[(start + i) & mask] = 0; }
    for (let i = 0; i < nfft; i++) {
      const w = win[i] * gain, o = (start + i) & mask;
      oL[o] += re[i] * w;
      oR[o] += im[i] * w;
    }
    next++;
  }

  function render(source, t, n, outL, outR, ratio) {
    while (next * hop < t + n) frame(source, ratio);
    const [oL, oR] = outRing;
    for (let i = 0; i < n; i++) { outL[i] = oL[(t + i) & mask]; outR[i] = oR[(t + i) & mask]; }
  }

  reset(0);
  return { render, reset };
}

// The worklet: holds the parts (Int16Arrays, left channel then right), mixes them at their volumes, sends the
// ones with a key through the shifter, and reports where it is.
function partsPlayerWorklet() {
  class PartsPlayer extends AudioWorkletProcessor {
    constructor() {
      super();
      this.parts = [];
      this.keyed = [];
      this.length = 0;
      this.pos = 0;
      this.playing = false;
      this.gain = [];
      this.target = [];
      this.ratio = 1;
      this.ticks = 0;
      this.shifter = makeKeyShifter(4096, 512);
      this.source = (start, n, left, right) => {
        left.fill(0);
        right.fill(0);
        const len = this.length;
        for (let p = 0; p < this.parts.length; p++) {
          const g = this.gain[p] / 32767;
          if (!this.keyed[p] || g === 0) continue;
          const d = this.parts[p];
          const from = Math.max(0, -start), to = Math.min(n, len - start);
          for (let i = from; i < to; i++) { left[i] += d[start + i] * g; right[i] += d[len + start + i] * g; }
        }
      };
      this.port.onmessage = e => this.message(e.data);
    }
    message(m) {
      if (m.type === 'load') {
        this.parts = m.parts;
        this.keyed = m.keyed;
        this.length = m.length;
        this.gain = m.gains.slice();
        this.target = m.gains.slice();
        this.pos = 0;
        this.playing = false;
        this.shifter.reset(0);
      } else if (m.type === 'play') {
        if (this.pos >= this.length) { this.pos = 0; this.shifter.reset(0); }
        this.playing = true;
      } else if (m.type === 'pause') {
        this.playing = false;
        this.port.postMessage({ type: 'time', pos: this.pos, playing: false });
      } else if (m.type === 'seek') {
        this.pos = Math.max(0, Math.min(this.length, Math.round(m.pos)));
        this.shifter.reset(this.pos);
        this.port.postMessage({ type: 'time', pos: this.pos, playing: this.playing });
      } else if (m.type === 'gains') {
        this.target = m.gains.slice();
        if (!this.playing) this.gain = m.gains.slice();
      } else if (m.type === 'key') {
        this.ratio = Math.pow(2, m.semitones / 12);
      } else if (m.type === 'copy') {
        const d = this.parts[m.part];
        this.port.postMessage({ type: 'copy', id: m.id, data: d ? d.slice() : null });
      }
    }
    process(inputs, outputs) {
      const out = outputs[0], left = out[0], right = out[1] || out[0], n = left.length;
      if (!this.playing) { left.fill(0); if (right !== left) right.fill(0); return true; }
      const was = this.gain.slice();
      for (let p = 0; p < this.gain.length; p++) {
        const d = this.target[p] - this.gain[p];
        this.gain[p] = Math.abs(d) < 1e-4 ? this.target[p] : this.gain[p] + 0.25 * d;
      }
      this.shifter.render(this.source, this.pos, n, left, right, this.ratio);
      const len = this.length;
      for (let p = 0; p < this.parts.length; p++) {
        if (this.keyed[p] || (was[p] === 0 && this.gain[p] === 0)) continue;
        const d = this.parts[p], g0 = was[p] / 32767, step = (this.gain[p] - was[p]) / 32767 / n;
        for (let i = 0; i < n; i++) {
          const t = this.pos + i;
          if (t >= len) break;
          const g = g0 + step * i;
          left[i] += d[t] * g;
          if (right !== left) right[i] += d[len + t] * g;
        }
      }
      this.pos += n;
      if (this.pos >= len) {
        this.pos = len;
        this.playing = false;
        this.port.postMessage({ type: 'ended', pos: len });
      } else if (++this.ticks % 24 === 0) this.port.postMessage({ type: 'time', pos: this.pos, playing: true });
      return true;
    }
  }
  registerProcessor('chordfolio-parts', PartsPlayer);
}

const WORKLET = [makeComplexFft, makeKeyShifter, partsPlayerWorklet].map(String).join('\n\n') + '\npartsPlayerWorklet();\n';

export const playerAvailable = typeof AudioWorkletNode !== 'undefined' && typeof Blob !== 'undefined';

// parts: [{ name, data, keyed }] at `rate`, data an Int16Array with the left channel then the right; they are handed
// over to the player. Gives the player's controls; on(event, fn) for 'time' (seconds, playing) and 'ended'.
export async function createPlayer(parts, rate) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC({ sampleRate: rate, latencyHint: 'playback' });
  // On iPhones, sound from a page goes quiet with the ring switch unless it says it is playback.
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* not offered */ }
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
  const node = new AudioWorkletNode(ctx, 'chordfolio-parts', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
  node.connect(ctx.destination);
  const length = parts.length ? parts[0].data.length / 2 : 0;
  const listeners = { time: [], ended: [] };
  const copies = new Map();
  let copyId = 0;
  node.port.onmessage = e => {
    const m = e.data;
    if (m.type === 'time') listeners.time.forEach(f => f(m.pos / rate, m.playing));
    else if (m.type === 'ended') { listeners.time.forEach(f => f(m.pos / rate, false)); listeners.ended.forEach(f => f()); }
    else if (m.type === 'copy') { const done = copies.get(m.id); copies.delete(m.id); if (done) done(m.data); }
  };
  node.port.postMessage({
    type: 'load', length,
    parts: parts.map(p => p.data),
    keyed: parts.map(p => !!p.keyed),
    gains: parts.map(() => 1),
  }, parts.map(p => p.data.buffer));
  return {
    duration: length / rate,
    async play() { if (ctx.state !== 'running') await ctx.resume(); node.port.postMessage({ type: 'play' }); },
    pause() { node.port.postMessage({ type: 'pause' }); },
    seek(seconds) { node.port.postMessage({ type: 'seek', pos: seconds * rate }); },
    setGains(gains) { node.port.postMessage({ type: 'gains', gains }); },
    setKey(semitones) { node.port.postMessage({ type: 'key', semitones }); },
    copyPart(i) { return new Promise(resolve => { const id = ++copyId; copies.set(id, resolve); node.port.postMessage({ type: 'copy', id, part: i }); }); },
    on(event, fn) { listeners[event].push(fn); },
    async close() { node.port.onmessage = null; node.disconnect(); await ctx.close().catch(() => {}); },
  };
}
