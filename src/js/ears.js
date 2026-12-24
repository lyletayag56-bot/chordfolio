// Listening to a recording for its beat, bars, key and chords, with three small neural networks that run on the device
// (see beats.js and chordnet.js; the third, S-KEY by Deezer, MIT licence, tells the key). They run in a worker, so the
// page stays usable. Where they cannot be had (no connection the first time, or a copy of the page that may not fetch),
// the older listening in hear.js does the work.
import { makeComplexFft } from './parts.js';
import { fileBytes, startRuntime, sizeOf, runtimeFiles, RUNTIME, CACHE, threads } from './runtime.js';
import { BEAT_NET, melBands, beatSpectrum, beatScores, followBeats } from './beats.js';
import { CHORD_NET, halveRate, chordSpectrum, chordScores, bassNotes, chordRun, songKey, bassUnder, chordName } from './chordnet.js';
import { resample } from './sound.js';
import { hearChords, tuningIn } from './hear.js';
import { keyName } from './music.js';
import { inArtifact } from './platform.js';

// The networks come with the page (see models/README.md for where they are from).
const near = (name, bytes, sha256) => ({ url: typeof location === 'undefined' ? name : new URL(name, location.href.split(/[?#]/)[0]).href, bytes, sha256 });
export const NETS = Object.freeze({
  beats: near('models/beats.onnx', 5473664, '6d79ec0ea0c2c208d36fc7abaadd6e35bf5ab174054305d3f73bd64a074edee3'),
  chords: near('models/chords.onnx', 5055054, '44c749623a5b0d496dad894f704f828522a581dfe06910a2d4a976b7e7a84915'),
  key: near('models/key.onnx', 338482, '5113c1378c1007c8559fcb767593366ba9794397b060535eb80a113db50530fc'),
});
export const earFiles = () => [...runtimeFiles('wasm'), ...Object.values(NETS)];
export const earsAvailable = !inArtifact && typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof WebAssembly !== 'undefined';

// The worker's own code.
function earsWorker() {
  self.onmessage = async e => {
    const { sound, runtime, nets, cache, threadCount, beatNet, chordNet } = e.data;
    const tell = (stage, done) => self.postMessage({ type: 'progress', stage, done });
    try {
      const had = { runtime: 0, beats: 0, chords: 0, key: 0 };
      const got = (name, n) => { had[name] = n; tell('files', had.runtime + had.beats + had.chords + had.key); };
      const [ort, beatFile, chordFile, keyFile] = await Promise.all([
        startRuntime(runtime, cache, threadCount, n => got('runtime', n)),
        fileBytes(nets.beats, cache, n => got('beats', n)),
        fileBytes(nets.chords, cache, n => got('chords', n)),
        fileBytes(nets.key, cache, n => got('key', n)),
      ]);
      const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      tell('beat', 0);
      let x = resample(sound.samples, sound.rate, beatNet.rate);
      let session = await ort.InferenceSession.create(beatFile, options);
      const scores = await beatScores(beatSpectrum(x, beatNet), async (data, frames) => {
        const out = await session.run({ input_spectrogram: new ort.Tensor('float32', data, [1, frames, beatNet.bands]) });
        return { beat: out.beat.data, downbeat: out.downbeat.data };
      }, beatNet, p => tell('beat', p));
      await session.release();
      const follow = followBeats(scores);
      tell('chords', 0);
      // An instrument tuned between the notes is heard as neither: its pitch is put right before the chords are heard.
      const tuning = tuningIn(sound.samples, sound.rate), bend = Math.abs(tuning) >= 0.15 ? 2 ** (tuning / 12) : 1;
      if (bend !== 1) x = resample(sound.samples, sound.rate, chordNet.rate * bend);
      session = await ort.InferenceSession.create(chordFile, options);
      const spectrum = chordSpectrum(x, chordNet), bass = bassNotes(spectrum, chordNet);
      const chords = await chordScores(spectrum, async data => {
        const out = await session.run({ features: new ort.Tensor('float32', data, [chordNet.batch, chordNet.window, chordNet.bins]) });
        return out[session.outputNames[0]].data;
      }, chordNet, p => tell('chords', p));
      await session.release();
      chords.fps *= bend;
      chords.bass = bass;
      // the key, half a minute at a time
      session = await ort.InferenceSession.create(keyFile, options);
      const key = new Float64Array(24), size = 30 * chordNet.rate;
      let loud = 1e-6, pieces = 0;
      for (const v of x) { const a = Math.abs(v); if (a > loud) loud = a; }
      for (let at = 0; at === 0 || at + size / 2 < x.length; at += size) {
        const piece = x.slice(at, at + size).map(v => v / loud), { probs } = await session.run({ audio: new ort.Tensor('float32', piece, [1, piece.length]) });
        for (let i = 0; i < 24; i++) key[i] += probs.data[i];
        pieces++;
      }
      await session.release();
      self.postMessage({ type: 'heard', follow, chords, tuning: Math.round(100 * tuning), key: Array.from(key, v => v / pieces) }, [chords.data.buffer]);
    } catch (err) {
      self.postMessage({ type: 'failed', message: String((err && err.message) || err) });
    }
  };
}

const SOURCE = [makeComplexFft, fileBytes, startRuntime, resample, tuningIn, melBands, beatSpectrum, beatScores, followBeats, halveRate, chordSpectrum, chordScores, bassNotes, earsWorker]
  .map(String).join('\n\n') + '\nearsWorker();\n';

const stopped = () => Object.assign(new Error('stopped'), { code: 'stopped' });

function listen(sound, { onProgress, signal, files }) {
  if (signal && signal.aborted) return Promise.reject(stopped());
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' })), worker = new Worker(url, { type: 'module' });
  const total = sizeOf([...Object.values(files.runtime), files.beats, files.chords, files.key]);
  return new Promise((resolve, reject) => {
    const end = () => { worker.terminate(); URL.revokeObjectURL(url); if (signal) signal.removeEventListener('abort', abort); };
    const abort = () => { end(); reject(stopped()); };
    if (signal) signal.addEventListener('abort', abort);
    worker.addEventListener('message', e => {
      const m = e.data;
      if (m.type === 'progress') onProgress({ stage: m.stage, done: m.stage === 'files' ? m.done / total : m.done, bytes: m.stage === 'files' ? m.done : 0, total });
      else if (m.type === 'heard') { end(); resolve(m); } else if (m.type === 'failed') { end(); reject(new Error(m.message)); }
    });
    worker.addEventListener('error', e => { end(); reject(new Error(e.message || 'The listening stopped.')); });
    worker.postMessage({ sound, runtime: files.runtime, nets: { beats: files.beats, chords: files.chords, key: files.key }, cache: CACHE, threadCount: threads(), beatNet: BEAT_NET, chordNet: CHORD_NET });
  });
}

// What was heard, put together: the beats carried on to both ends of the song, the run of chords on them, the key.
// Gives what hearChords gives (see hear.js) with `places`, each beat's place in its bar, and `scores`, from which
// the chords can be read again at another pace (see changeFeel).
export function assemble({ beats, places, meter }, scores, duration, { tuning = 0, heardKey = null } = {}) {
  let b = beats.slice(), p = places.slice();
  if (b.length < 8) { // no beat to follow: half-second steps
    b = [];
    for (let t = 0; t < duration; t += 0.5) b.push(t);
    p = b.map((_, i) => i % 4);
    meter = 4;
  }
  const gap = (b[b.length - 1] - b[0]) / (b.length - 1);
  while (b[0] - gap > 0) { b.unshift(b[0] - gap); p.unshift((p[0] + meter - 1) % meter); }
  while (b[b.length - 1] + gap < duration - 0.05) { b.push(b[b.length - 1] + gap); p.push((p[p.length - 1] + 1) % meter); }
  const at = half => (half >> 1 >= b.length ? duration : half % 2 ? (b[half >> 1] + ((half >> 1) + 1 < b.length ? b[(half >> 1) + 1] : duration)) / 2 : b[half >> 1]);
  const seconds = c => at(c.to) - at(c.from), first = chordRun(scores, b, p, meter, duration);
  if (!first.length) return null;
  const key = songKey(first, seconds, heardKey), run = chordRun(scores, b, p, meter, duration, { key });
  // A chart changes chord on beats: a change half way to a beat is a push, and is written on the beat it leads to.
  const chords = [];
  for (const c of run) {
    const beat = Math.ceil(c.from / 2), last = chords[chords.length - 1];
    const one = { start: at(c.from), end: at(c.to), beat, beats: Math.ceil(c.to / 2) - beat, id: c.chord };
    if (one.beats < 1) { // over within the beat it began in
      if (last && last.beat + last.beats === beat) last.end = Math.max(last.end, one.start);
      continue;
    }
    if (last && last.id === one.id && last.beat + last.beats >= one.beat) { last.beats = one.beat + one.beats - last.beat; last.end = one.end; continue; }
    chords.push(one);
  }
  if (!chords.length) return null;
  // the note in the bass, half a bar at a time: a chord held while the bass moves on is written again with its new bass
  const named = [], half = meter === 4 ? 2 : meter;
  for (const c of chords) {
    const pieces = [];
    for (let i = c.beat; i < c.beat + c.beats;) {
      let j = i + 1;
      while (j < c.beat + c.beats && p[j] % half) j++;
      const start = i === c.beat ? c.start : b[i], end = j === c.beat + c.beats ? c.end : b[j], bass = scores.bass ? bassUnder(scores.bass, scores.fps, start, end, c.id) : -1, last = pieces[pieces.length - 1];
      if (last && (last.bass === bass || j - i < 2)) { last.beats += j - i; last.end = end; } else pieces.push({ start, end, beat: i, beats: j - i, bass, id: c.id });
      i = j;
    }
    for (const q of pieces) named.push({ start: q.start, end: q.end, beat: q.beat, beats: q.beats, id: q.id, chord: chordName(q.id, key, q.bass) });
  }
  const steps = b.slice(1).map((t, i) => t - b[i]).sort((x, y) => x - y);
  return {
    duration, meter, tuning, heardKey, beats: b, places: p, chords: named, scores, sure: true,
    tempo: Math.round(60 / steps[steps.length >> 1]),
    downbeat: Math.max(0, p.indexOf(0)),
    key: keyName(key.pc, key.minor),
  };
}

// The chords as they are, on beats counted another way: for a song whose scores have not been kept.
function recount(heard, beats, places) {
  const at = t => { let i = 0; while (i < beats.length && beats[i] < t - 0.03) i++; return i; }, chords = [];
  for (const c of heard.chords) {
    const beat = at(c.start), n = at(c.end) - beat;
    if (n > 0) chords.push({ ...c, beat, beats: n });
  }
  const steps = beats.slice(1).map((t, i) => t - beats[i]).sort((x, y) => x - y);
  return chords.length ? { ...heard, beats, places, chords, tempo: Math.round(60 / steps[steps.length >> 1]), downbeat: Math.max(0, places.indexOf(0)) } : null;
}

// The same song counted twice as fast or half as fast, for when the beat was taken at the wrong pace.
export function changeFeel(heard, way) {
  const { beats, places, meter, duration } = heard, b = [], p = [];
  const again = () => (heard.scores ? assemble({ beats: b, places: p, meter }, heard.scores, duration, heard) : recount(heard, b, p));
  if (way === 'double') {
    beats.forEach((t, i) => {
      const next = i + 1 < beats.length ? beats[i + 1] : Math.min(duration, 2 * t - (beats[i - 1] ?? t));
      b.push(t, (t + next) / 2);
      p.push((2 * places[i]) % meter, (2 * places[i] + 1) % meter);
    });
    return again();
  }
  if (meter !== 4) {
    // three beats to a bar counted at half the pace: one beat to every two, in bars of three
    for (let i = heard.downbeat % 2; i < beats.length; i += 2) { b.push(beats[i]); p.push(((i - heard.downbeat) / 2 + 3 * beats.length) % 3); }
    return again();
  }
  // bars of four become half bars; which of each two starts the new bar is where more chords change
  const firsts = beats.map((_, i) => i).filter(i => places[i] === 0), changes = [0, 0], starts = new Set(heard.chords.map(c => c.beat));
  firsts.forEach((i, k) => { if (starts.has(i)) changes[k % 2]++; });
  const odd = changes[1] > changes[0] ? 1 : 0;
  let bar = -1;
  beats.forEach((t, i) => {
    if (places[i] === 0) bar++;
    if (places[i] % 2) return;
    b.push(t);
    p.push((places[i] / 2 + 2 * ((((bar - odd) % 2) + 2) % 2)) % 4);
  });
  return again();
}

// sound: { samples, rate }, one channel of the whole song. onProgress({ stage: 'files' | 'beat' | 'chords', done 0..1,
// bytes, total }). Gives what assemble gives, or null when there is too little to hear; `plain` says it was the older
// listening that heard it. (With the voice taken out first the chords come out no better, so that is not asked for.)
export async function hearSong(sound, { onProgress = () => {}, signal, files } = {}) {
  const duration = sound.samples.length / sound.rate;
  if (duration < 4) return null;
  let loud = 0;
  for (let i = 0; i < sound.samples.length; i += 5) loud += sound.samples[i] * sound.samples[i];
  if (Math.sqrt((5 * loud) / sound.samples.length) < 1e-4) return null;
  const plain = async why => {
    const h = await hearChords(sound.samples, sound.rate, { onProgress: p => onProgress({ stage: 'chords', done: p, bytes: 0, total: 0 }) });
    return h && { ...h, places: h.beats.map((_, i) => (((i - h.downbeat) % h.meter) + h.meter) % h.meter), plain: true, why };
  };
  if (!earsAvailable) return plain('');
  // A test may stand in its own runtime and networks (see test/smoke.mjs).
  const stand = typeof window === 'undefined' ? null : window.__chordfolioEarsTest;
  try {
    const { follow, chords, tuning, key } = await listen({ samples: sound.samples, rate: sound.rate }, { onProgress, signal, files: files || stand || { runtime: RUNTIME.wasm, ...NETS } });
    return assemble(follow, chords, duration, { tuning, heardKey: key });
  } catch (err) {
    if (err && err.code === 'stopped') throw err;
    return plain(String((err && err.message) || err));
  }
}

