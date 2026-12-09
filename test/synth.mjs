// A made-up band for the tests: strummed guitar, bass, drums and a tune over the top, playing a chord
// sequence at a steady tempo. Returns the sound and what was played, so that hearing can be marked.
const NOTE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

export function chordNotes(name) {
  const m = /^([A-G][#b]?)(m7|maj7|m|7)?$/.exec(name);
  const root = NOTE[m[1]];
  const steps = { undefined: [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11] }[m[2]];
  return { root, pcs: steps.map(s => (root + s) % 12) };
}

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// bars: chord names, one or two to a bar ('G' or 'G D'). Options: bpm, meter, rate, cents (tuning offset),
// drums, tune, lead (seconds of silence first), seed.
export function band(bars, { bpm = 100, meter = 4, rate = 22050, cents = 0, drums = 1, tune = 1, lead = 0.6, seed = 7 } = {}) {
  const rand = rng(seed);
  const beat = 60 / bpm;
  const total = lead + bars.length * meter * beat + 1.5;
  const out = new Float32Array(Math.ceil(total * rate));
  const hz = midi => 440 * 2 ** ((midi - 69 + cents / 100) / 12);
  const pluck = (at, midi, amp, decay, partials = 6) => {
    const f = hz(midi);
    const start = Math.floor(at * rate), len = Math.floor(decay * 4 * rate);
    for (let h = 1; h <= partials; h++) {
      if (f * h > rate * 0.45) break;
      const w = (2 * Math.PI * f * h) / rate, a = amp / h ** 1.2, ph = rand() * 6.28;
      for (let i = 0; i < len && start + i < out.length; i++) out[start + i] += a * Math.exp(-i / (decay * rate) * (1 + 0.3 * h)) * Math.sin(w * i + ph) * Math.min(1, i / 40);
    }
  };
  const noise = (at, amp, decay, bright) => {
    const start = Math.floor(at * rate), len = Math.floor(decay * 5 * rate);
    let last = 0;
    for (let i = 0; i < len && start + i < out.length; i++) {
      const v = rand() * 2 - 1;
      const s = bright ? v - last : (v + last) / 2;
      last = v;
      out[start + i] += amp * s * Math.exp(-i / (decay * rate));
    }
  };
  const kick = at => {
    const start = Math.floor(at * rate), len = Math.floor(0.25 * rate);
    for (let i = 0; i < len && start + i < out.length; i++) { const t = i / rate; out[start + i] += 0.5 * drums * Math.exp(-t / 0.06) * Math.sin(2 * Math.PI * (50 + 70 * Math.exp(-t / 0.02)) * t); }
  };
  const truth = []; // { time, chord } for each beat
  const scale = [0, 2, 4, 5, 7, 9, 11];
  let voice = 67;
  bars.forEach((bar, b) => {
    const names = bar.split(' ');
    for (let k = 0; k < meter; k++) {
      const at = lead + (b * meter + k) * beat;
      const name = names[Math.min(names.length - 1, Math.floor((k * names.length) / meter))];
      const { root, pcs } = chordNotes(name);
      truth.push({ time: at, chord: name });
      // a strum: the chord's notes across two octaves, a few thousandths of a second apart
      let i = 0;
      for (let midi = 40; midi <= 67; midi++) if (pcs.includes(midi % 12) && rand() < 0.8) pluck(at + 0.008 * i++ + rand() * 0.004, midi, 0.12 * (k === 0 ? 1.2 : 0.85), 0.5);
      if (rand() < 0.6) { let j = 0; for (let midi = 52; midi <= 67; midi++) if (pcs.includes(midi % 12)) pluck(at + beat / 2 + 0.006 * j++, midi, 0.06, 0.3); }
      if (k % 2 === 0 || meter === 3) pluck(at, 28 + ((root - 4 + 12) % 12), 0.3, 0.6, 3);
      if (drums) {
        if (meter === 4 ? k % 2 === 0 : k === 0) kick(at); else noise(at, 0.22 * drums, 0.05, false);
        noise(at, 0.06 * drums, 0.02, true);
        noise(at + beat / 2, 0.04 * drums, 0.02, true);
      }
      if (tune) {
        // a tune that wanders over the scale, landing on chord notes about half the time
        for (let half = 0; half < 2; half++) {
          if (rand() < 0.25) continue;
          const step = Math.floor(rand() * 5) - 2;
          voice = Math.max(60, Math.min(79, voice + step));
          const tonic = chordNotes(bars[0].split(' ')[0]).root;
          while (!scale.includes((voice - tonic + 120) % 12)) voice++;
          if (rand() < 0.5) while (!pcs.includes(voice % 12)) voice++;
          const f = hz(voice), start = Math.floor((at + half * beat / 2) * rate), len = Math.floor(beat * 0.45 * rate);
          for (let n = 0; n < len && start + n < out.length; n++) {
            const t = n / rate, env = Math.min(1, n / 300) * Math.min(1, (len - n) / 600);
            const ph = 2 * Math.PI * f * t + 0.5 * Math.sin(2 * Math.PI * 5.5 * t);
            out[start + n] += 0.1 * tune * env * (Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph));
          }
        }
      }
    }
  });
  return { samples: out, rate, truth, beat, lead };
}

// The share of beats on which the heard chord is the played one. Sevenths count as their plain chord unless strict.
export function marks(heard, truth, beat, { strict = false } = {}) {
  const plain = c => (strict ? c : c.replace(/maj7$/, '').replace(/7$/, ''));
  let right = 0;
  const wrong = [];
  for (const t of truth) {
    const mid = t.time + beat / 2;
    const h = heard.chords.find(c => c.start <= mid && mid < c.end);
    if (h && plain(h.chord) === plain(t.chord)) right++; else wrong.push(`${t.time.toFixed(1)}s ${t.chord}->${h ? h.chord : '-'}`);
  }
  return { share: right / truth.length, wrong };
}

// The sound as the bytes of a WAV file (one channel, 16 bits).
export function wavBytes(samples, rate) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0.9 ? 0.9 / peak : 1;
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(samples[i] * gain * 32767), 44 + i * 2);
  return b;
}
