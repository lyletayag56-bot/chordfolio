// Playing a song's parts together, each at its own volume, in another key, slower or faster, a stretch of it over and
// over, with a click on the beat.
//
// The key change is a phase vocoder that moves every peak of the spectrum, with the bins around it, to its new
// pitch, and turns their phases so each note carries on smoothly from one frame to the next (Laroche and Dolson,
// "New phase-vocoder techniques for pitch-shifting, harmonizing and other exotic effects", 1999). A change of speed is
// the same thing with the frames taken closer together or further apart in the song than they are laid down. The drums
// are left out of it: they have no key, and they stay crisper unshifted; at another speed each hit is played as it was,
// at its new time. It all runs in an audio worklet, reading the parts from memory, so changing the key, the speed, a
// part's volume or the place in the song takes effect at once.
import { makeComplexFft } from './parts.js';

export const SHIFT_FRAME = 4096;
export const SHIFT_HOP = 512;

// Everything from here to the worklet's own code also runs inside the worklet, as text.

// A stereo pitch shifter over a source that can be read anywhere: source(start, n, left, right) fills n samples
// from `start` (silence outside the song). render(source, t, n, outL, outR, ratio, speed) writes output samples
// t..t+n-1, a ratio higher in pitch than the source and going through it `speed` times as fast. Call
// reset(t, song, speed) before rendering from anywhere but where the last render ended: output t is then the song at
// `song`.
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
  let next = 0, fresh = true, place = 0, last = 0; // place: where in the song the next frame is taken
  const TWO_PI = 2 * Math.PI;
  const wrap = a => a - TWO_PI * Math.round(a / TWO_PI);

  function reset(t, song = t, speed = 1) {
    next = Math.floor(t / hop) - overlap + 1;
    place = song + (next * hop + half - t) * speed - half;
    fresh = true;
    outRing[0].fill(0);
    outRing[1].fill(0);
    for (const c of ch) { c.turn.fill(0); c.lastPhase.fill(0); }
  }

  // Moves the peaks of one channel's spectrum (xr, xi) to ratio times their frequency, into (yr, yi). The frame was
  // taken `step` samples after the one before, and is laid down a hop after it.
  function shift(c, ratio, step) {
    const { xr, xi, yr, yi, mag, phase, lastPhase, turn, nextTurn, peaks } = c;
    yr.fill(0);
    yi.fill(0);
    if (ratio === 1 && step === hop) {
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
      const freq = fresh ? centre : centre + wrap(phase[k0] - lastPhase[k0] - centre * step) / step;
      const bins = Math.round(((ratio - 1) * freq * nfft) / TWO_PI);
      const angle = wrap(turn[k0] + ratio * freq * hop - freq * step);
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

  function frame(source, ratio, speed) {
    const start = next * hop, from = Math.round(place), step = fresh ? hop : Math.max(1, from - last);
    source(from, nfft, inL, inR);
    last = from;
    place += hop * speed;
    for (let i = 0; i < nfft; i++) { re[i] = inL[i] * win[i]; im[i] = inR[i] * win[i]; }
    fft(re, im, false);
    const [l, r] = ch;
    for (let k = 0; k <= half; k++) {
      const j = k ? nfft - k : 0;
      l.xr[k] = 0.5 * (re[k] + re[j]); l.xi[k] = 0.5 * (im[k] - im[j]);
      r.xr[k] = 0.5 * (im[k] + im[j]); r.xi[k] = 0.5 * (re[j] - re[k]);
    }
    shift(l, ratio, step);
    shift(r, ratio, step);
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

  function render(source, t, n, outL, outR, ratio, speed = 1) {
    while (next * hop < t + n) frame(source, ratio, speed);
    const [oL, oR] = outRing;
    for (let i = 0; i < n; i++) { outL[i] = oL[(t + i) & mask]; outR[i] = oR[(t + i) & mask]; }
  }

  reset(0);
  return { render, reset };
}

// Where the drums are hit, in samples, the first being the song's start: where the sound suddenly grows. data: an
// Int16Array with the left channel then the right.
export function drumHits(data, rate) {
  const length = data.length / 2, hop = Math.round(rate / 200), n = Math.floor(length / hop), level = new Float32Array(n), hits = [0];
  let top = 1;
  for (let f = 0; f < n; f++) {
    let e = 0, was = f ? data[f * hop - 1] + data[length + f * hop - 1] : 0;
    // the step from one sample to the next: a hit is bright, what still rings from the last one is not
    for (let i = f * hop; i < (f + 1) * hop; i++) { const v = data[i] + data[length + i]; e += (v - was) * (v - was); was = v; }
    level[f] = Math.sqrt(e / hop);
    if (level[f] > top) top = level[f];
  }
  for (let f = 3; f < n; f++) {
    const before = (level[f - 1] + level[f - 2] + level[f - 3]) / 3;
    if (level[f] < 0.03 * top || level[f] < 2 * before || (f + 1 < n && level[f + 1] > 1.3 * level[f] && level[f + 1] > level[f])) continue;
    const at = Math.max(0, (f - 1) * hop);
    if (at - hits[hits.length - 1] >= 0.06 * rate) hits.push(at);
  }
  return Int32Array.from(hits);
}

// The parts mixed at their volumes, the ones with a key through the shifter and the drums hit by hit, going through the
// song at any speed. parts: Int16Arrays, left channel then right, `length` samples each; keyed: whether each has a key;
// hits: from drumHits. place(song, speed) goes to a place in the song; render(n, left, right, was, now, ratio, speed)
// gives the next n samples, the volumes going from `was` to `now`.
export function makeMixer({ parts, keyed, length, hits, rate }) {
  const shifter = makeKeyShifter(4096, 512), any = keyed.some(Boolean);
  let clock = 0, song = 0, level = parts.map(() => 1), hit = 0, gone = -1; // gone: samples played since the last hit
  const source = (start, n, left, right) => {
    left.fill(0);
    right.fill(0);
    for (let p = 0; p < parts.length; p++) {
      const g = level[p] / 32767;
      if (!keyed[p] || g === 0) continue;
      const d = parts[p], from = Math.max(0, -start), to = Math.min(n, length - start);
      for (let i = from; i < to; i++) { left[i] += d[start + i] * g; right[i] += d[length + start + i] * g; }
    }
  };
  const LOOP = Math.round(0.08 * rate), FADE = 96;
  return {
    get song() { return song; },
    place(at, speed) {
      song = at;
      clock = 0;
      hit = 0;
      gone = -1;
      shifter.reset(0, at, speed);
    },
    render(n, left, right, was, now, ratio, speed) {
      level = now;
      if (any) shifter.render(source, clock, n, left, right, ratio, speed); else { left.fill(0); right.fill(0); }
      const plain = [];
      for (let p = 0; p < parts.length; p++) if (!keyed[p] && (was[p] || now[p])) plain.push(p);
      if (plain.length) {
        for (let i = 0; i < n; i++) {
          const at = song + i * speed;
          if (at < 0 || at >= length) continue;
          if (speed === 1) {
            const t = Math.floor(at);
            for (const p of plain) {
              const g = (was[p] + ((now[p] - was[p]) * i) / n) / 32767, d = parts[p];
              left[i] += d[t] * g;
              right[i] += d[length + t] * g;
            }
            continue;
          }
          while (hit + 1 < hits.length && hits[hit + 1] <= at) { hit++; gone = -1; }
          const begin = hits[hit], size = (hit + 1 < hits.length ? hits[hit + 1] : length) - begin;
          gone = gone < 0 ? Math.floor((at - begin) / speed + 1e-6) : gone + 1;
          const loop = Math.min(size, LOOP), tail = gone - (size - loop);
          // one or two places to read from, and how loud: a hit that has to last longer goes on in its own dying sound
          let a = gone, ga = 1, b = 0, gb = 0;
          if (tail >= loop / 2) {
            const half = loop / 2, turn = Math.floor(tail / half), x = tail - turn * half, w = 0.5 - 0.5 * Math.cos((Math.PI * x) / half);
            const fall = Math.exp(-Math.max(0, gone - size) / (0.25 * rate));
            a = size - loop + half + x;
            ga = (1 - w) * fall;
            b = size - loop + x;
            gb = w * fall;
          }
          // one that is cut short ends softly
          const left_ = (begin + size - at) / speed;
          if (left_ < FADE && gone + left_ > 2 * FADE) { ga *= left_ / FADE; gb *= left_ / FADE; }
          const ta = Math.min(length - 1, begin + Math.floor(a)), tb = Math.min(length - 1, begin + Math.floor(b));
          for (const p of plain) {
            const g = (was[p] + ((now[p] - was[p]) * i) / n) / 32767, d = parts[p];
            left[i] += (d[ta] * ga + d[tb] * gb) * g;
            right[i] += (d[length + ta] * ga + d[length + tb] * gb) * g;
          }
        }
      }
      song += n * speed;
      clock += n;
    },
  };
}

// The worklet: plays the mix, loops, clicks on the beat, and reports where it is.
function partsPlayerWorklet() {
  class PartsPlayer extends AudioWorkletProcessor {
    constructor() {
      super();
      this.mixer = null;
      this.length = 0;
      this.playing = false;
      this.gain = [];
      this.target = [];
      this.ratio = 1;
      this.speed = 1;
      this.loop = null;
      this.jump = null; // a place to go to once the sound has faded out
      this.quiet = true; // fading in
      this.ticks = 0;
      this.beats = null; // { at: song times in samples, first: whether each starts a bar }
      this.click = 0; // how loud the click on the beat is
      this.count = null; // counting in: { left, next, every, first }
      this.tick = null; // the click sounding now: { t, first }
      this.port.onmessage = e => this.message(e.data);
    }
    go(song) { this.jump = Math.max(0, Math.min(this.length, Math.round(song))); if (!this.playing) this.land(); }
    land() {
      if (this.jump === null) return;
      this.mixer.place(this.jump, this.speed);
      this.jump = null;
      this.quiet = true;
    }
    tell(playing) { this.port.postMessage({ type: 'time', pos: Math.min(this.length, this.mixer ? this.mixer.song : 0), playing }); }
    message(m) {
      if (m.type === 'load') {
        this.parts = m.parts;
        this.length = m.length;
        this.mixer = makeMixer({ parts: m.parts, keyed: m.keyed, length: m.length, hits: m.hits, rate: sampleRate });
        this.gain = m.gains.slice();
        this.target = m.gains.slice();
        this.playing = false;
        this.mixer.place(0, 1);
      } else if (m.type === 'play') {
        if (this.mixer.song >= this.length - 1) { this.jump = this.loop ? this.loop.from : 0; this.land(); }
        const n = m.count || 0, every = m.every || 0;
        this.count = n && every ? { left: n, total: n, next: 0, every } : null;
        this.playing = true;
        this.quiet = true;
      } else if (m.type === 'pause') {
        this.playing = false;
        this.count = null;
        this.tell(false);
      } else if (m.type === 'seek') {
        this.go(m.pos);
        this.port.postMessage({ type: 'time', pos: Math.max(0, Math.min(this.length, m.pos)), playing: this.playing });
      } else if (m.type === 'gains') {
        this.target = m.gains.slice();
        if (!this.playing) this.gain = m.gains.slice();
      } else if (m.type === 'key') {
        this.ratio = Math.pow(2, m.semitones / 12);
      } else if (m.type === 'speed') {
        this.speed = m.speed;
        this.go(this.jump === null ? this.mixer.song : this.jump);
      } else if (m.type === 'loop') {
        this.loop = m.to > m.from + 2000 ? { from: m.from, to: Math.min(m.to, this.length) } : null;
      } else if (m.type === 'beats') {
        this.beats = m.at ? { at: m.at, first: m.first } : null;
      } else if (m.type === 'click') {
        this.click = m.gain;
      } else if (m.type === 'copy') {
        const d = this.parts[m.part];
        this.port.postMessage({ type: 'copy', id: m.id, data: d ? d.slice() : null });
      }
    }
    // A short bright knock, higher on the first beat of a bar, from sample `from` of this block on.
    knock(left, right, from, loud) {
      const n = left.length, { first } = this.tick, w = (2 * Math.PI * (first ? 1760 : 1175)) / sampleRate;
      let t = this.tick.t;
      for (let i = from; i < n; i++, t++) {
        const v = loud * Math.sin(w * t) * Math.exp(-t / (0.012 * sampleRate));
        left[i] += v;
        if (right !== left) right[i] += v;
      }
      this.tick = t > 0.08 * sampleRate ? null : { t, first };
    }
    process(inputs, outputs) {
      const out = outputs[0], left = out[0], right = out[1] || out[0], n = left.length;
      left.fill(0);
      if (right !== left) right.fill(0);
      if (!this.playing || !this.mixer) return true;
      if (this.count) {
        const c = this.count;
        if (this.tick) this.knock(left, right, 0, 0.5);
        if (c.next < n) {
          if (!c.left) this.count = null;
          else {
            this.tick = { t: 0, first: c.left === c.total };
            this.knock(left, right, Math.max(0, Math.floor(c.next)), 0.5);
            c.left--;
            c.next += c.every;
          }
        }
        if (this.count) { this.count.next -= n; return true; }
      }
      const was = this.gain;
      this.gain = was.map((g, p) => { const d = this.target[p] - g; return Math.abs(d) < 1e-4 ? this.target[p] : g + 0.25 * d; });
      const from = this.mixer.song;
      this.mixer.render(n, left, right === left ? new Float32Array(n) : right, was, this.gain, this.ratio, this.speed);
      const to = this.mixer.song;
      if (this.quiet) { for (let i = 0; i < n; i++) { left[i] *= i / n; if (right !== left) right[i] *= i / n; } this.quiet = false; }
      // round again: out softly now, and in again from the start of the loop
      if (this.loop && this.jump === null && from < this.loop.to && to >= this.loop.to - n * this.speed) this.jump = this.loop.from;
      if (this.jump !== null) {
        for (let i = 0; i < n; i++) { left[i] *= 1 - (i + 1) / n; if (right !== left) right[i] *= 1 - (i + 1) / n; }
        this.land();
      }
      if (this.tick) this.knock(left, right, 0, this.click);
      if (this.click && this.beats) {
        const { at, first } = this.beats;
        let lo = 0, hi = at.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (at[mid] < from) lo = mid + 1; else hi = mid; }
        if (lo < at.length && at[lo] < to) { this.tick = { t: 0, first: !!first[lo] }; this.knock(left, right, Math.floor((at[lo] - from) / this.speed), this.click); }
      }
      if (this.jump === null && this.mixer.song >= this.length) {
        this.playing = false;
        this.port.postMessage({ type: 'ended', pos: this.length });
      } else if (++this.ticks % 12 === 0) this.tell(true);
      return true;
    }
  }
  registerProcessor('chordfolio-parts', PartsPlayer);
}

const WORKLET = [makeComplexFft, makeKeyShifter, makeMixer, partsPlayerWorklet].map(String).join('\n\n') + '\npartsPlayerWorklet();\n';

// A worker that puts a mix together as fast as it can, for saving. Gives an Int16Array, left and right in turn.
function mixWorker() {
  self.onmessage = e => {
    const { parts, keyed, length, hits, rate, gains, semitones, speed, from, to } = e.data;
    const mixer = makeMixer({ parts, keyed, length, hits, rate }), n = Math.floor((to - from) / speed), out = new Int16Array(2 * n), B = 4096;
    const left = new Float32Array(B), right = new Float32Array(B), ratio = Math.pow(2, semitones / 12);
    // loud parts together can go past full: the whole is then brought down, once it is known how far
    const all = new Float32Array(2 * n);
    let top = 1;
    mixer.place(from, speed);
    for (let at = 0; at < n; at += B) {
      const size = Math.min(B, n - at), l = left.subarray(0, size), r = right.subarray(0, size);
      mixer.render(size, l, r, gains, gains, ratio, speed);
      for (let i = 0; i < size; i++) { all[2 * (at + i)] = l[i]; all[2 * (at + i) + 1] = r[i]; const a = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (a > top) top = a; }
      if (at % (64 * B) === 0) self.postMessage({ type: 'progress', done: at / n });
    }
    for (let i = 0; i < all.length; i++) out[i] = Math.round((all[i] / top) * 32767);
    self.postMessage({ type: 'mix', out }, [out.buffer]);
  };
}
const MIXING = [makeComplexFft, makeKeyShifter, makeMixer, mixWorker].map(String).join('\n\n') + '\nmixWorker();\n';

// parts: [{ name, data, keyed }] as for createPlayer, handed over. from, to: in seconds. Gives the mix as sound from left
// and right in turn.
export function saveMix(parts, rate, { gains, semitones = 0, speed = 1, from = 0, to = Infinity, onProgress = () => {} }) {
  const url = URL.createObjectURL(new Blob([MIXING], { type: 'text/javascript' })), worker = new Worker(url), length = parts[0].data.length / 2;
  return new Promise((resolve, reject) => {
    const end = () => { worker.terminate(); URL.revokeObjectURL(url); };
    worker.onmessage = e => { if (e.data.type === 'progress') onProgress(e.data.done); else { end(); resolve(e.data.out); } };
    worker.onerror = e => { end(); reject(new Error(e.message || 'The mix could not be made.')); };
    const plain = parts.find(p => !p.keyed);
    worker.postMessage({
      parts: parts.map(p => p.data), keyed: parts.map(p => !!p.keyed), length, rate, gains, semitones, speed,
      hits: plain && speed !== 1 ? drumHits(plain.data, rate) : new Int32Array(1),
      from: Math.max(0, Math.round(from * rate)), to: Math.min(length, Math.round(to * rate)),
    }, parts.map(p => p.data.buffer));
  });
}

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
  const plain = parts.find(p => !p.keyed);
  node.port.postMessage({
    type: 'load', length,
    parts: parts.map(p => p.data),
    keyed: parts.map(p => !!p.keyed),
    gains: parts.map(() => 1),
    hits: plain ? drumHits(plain.data, rate) : new Int32Array(1),
  }, parts.map(p => p.data.buffer));
  const send = message => node.port.postMessage(message);
  return {
    duration: length / rate,
    // count: how many clicks to count in with, `every` seconds apart
    async play({ count = 0, every = 0 } = {}) { if (ctx.state !== 'running') await ctx.resume(); send({ type: 'play', count, every: every * rate }); },
    pause() { send({ type: 'pause' }); },
    seek(seconds) { send({ type: 'seek', pos: seconds * rate }); },
    setGains(gains) { send({ type: 'gains', gains }); },
    setKey(semitones) { send({ type: 'key', semitones }); },
    setSpeed(speed) { send({ type: 'speed', speed }); },
    setLoop(from, to) { send({ type: 'loop', from: (from || 0) * rate, to: (to || 0) * rate }); }, // to 0: no loop
    // the beats of the song (seconds) and whether each starts a bar, for the click
    setBeats(beats, firsts) { send({ type: 'beats', at: beats ? Float64Array.from(beats, t => t * rate) : null, first: firsts ? Uint8Array.from(firsts, Number) : null }); },
    setClick(gain) { send({ type: 'click', gain }); },
    copyPart(i) { return new Promise(resolve => { const id = ++copyId; copies.set(id, resolve); send({ type: 'copy', id, part: i }); }); },
    on(event, fn) { listeners[event].push(fn); },
    async close() { node.port.onmessage = null; node.disconnect(); await ctx.close().catch(() => {}); },
  };
}
