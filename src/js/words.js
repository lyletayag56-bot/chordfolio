// The words of a song, heard by a speech model that runs on the device, through the Transformers.js library. The
// model is fetched once from public hosts and kept by the browser; the recording itself goes nowhere. It is given the
// singer's voice taken out of the recording (see parts.js), cut at the pauses: heard through a band, even a good
// model gets about twice as many words wrong.
//
// Cohere Transcribe 2 Nano (Apache 2.0) hears the fourteen languages it knows, and says when each word is sung. For
// the others there is Whisper (MIT), kept from the loops it falls into over music: the large one (turbo) where the
// device can carry it, which gets half as many words wrong in Tagalog, say, as the small one.
import { inArtifact } from './platform.js';
import { resample } from './sound.js';
import { threads } from './runtime.js';
import { lineUp } from './lineup.js';

const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0-next.2';
export const MODELS = Object.freeze({
  nano: { repo: 'onnx-community/cohere-transcribe-2.0-nano-ONNX', revision: '772ddbc4c50b683b944afd58dc48e1bbc9040797', dtype: { webgpu: 'q4f16', wasm: 'q4' }, bytes: { webgpu: 375e6, wasm: 547e6 } },
  turbo: { repo: 'onnx-community/whisper-large-v3-turbo', revision: '360ebcde2559d60bb474678be3c1de9ef347d01a', dtype: { webgpu: 'q4f16', wasm: 'q4' }, bytes: { webgpu: 566e6, wasm: 762e6 } },
  small: { repo: 'onnx-community/whisper-small', revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732', dtype: { wasm: 'q8' }, bytes: { wasm: 253e6 } },
});

export const wordsAvailable = !inArtifact && typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof WebAssembly !== 'undefined';

// The model has to be told the language. The first letters are its code; `nano` says the better model knows it.
export const LANGUAGES = Object.freeze([
  ['en', 'English', true], ['tl', 'Tagalog (Filipino)'], ['es', 'Spanish', true], ['pt', 'Portuguese', true],
  ['fr', 'French', true], ['de', 'German', true], ['it', 'Italian', true], ['nl', 'Dutch', true], ['sv', 'Swedish'],
  ['pl', 'Polish', true], ['ru', 'Russian'], ['uk', 'Ukrainian'], ['el', 'Greek', true], ['tr', 'Turkish'],
  ['ar', 'Arabic', true], ['he', 'Hebrew'], ['hi', 'Hindi'], ['id', 'Indonesian'], ['ms', 'Malay'],
  ['vi', 'Vietnamese', true], ['th', 'Thai'], ['zh', 'Chinese', true], ['ja', 'Japanese', true], ['ko', 'Korean', true],
  ['sw', 'Swahili'],
]);
const knows = code => LANGUAGES.some(([c, , nano]) => c === code && nano);

// Whether the page can use the graphics chip, and whether that chip counts in half precision, as the small copies of
// the models need.
let chip = null;
export function graphics() {
  if (!chip) {
    chip = (async () => {
      try {
        const adapter = typeof navigator !== 'undefined' && navigator.gpu ? await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }) : null;
        return !!adapter && adapter.features.has('shader-f16') && !adapter.isFallbackAdapter && !(adapter.info && adapter.info.isFallbackAdapter);
      } catch { return false; }
    })();
  }
  return chip;
}

// Whether the processor can carry the large Whisper: a computer, not a phone, with memory to spare (browsers that do
// not say how much there is are taken to have too little).
const roomy = () => typeof navigator !== 'undefined' && navigator.deviceMemory >= 8 && navigator.hardwareConcurrency >= 4 && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

// The model for a language on this device: { name, device }. lining: only to line up words that are given.
export async function modelFor(language, { lining = false } = {}) {
  const device = (await graphics()) ? 'webgpu' : 'wasm';
  if (lining || knows(language)) return { name: 'nano', device };
  return { name: device === 'webgpu' || roomy() ? 'turbo' : 'small', device };
}
// What to try when a model will not run: the same on the processor, then the small one; null when there is no more.
export function instead({ name, device }) {
  if (device === 'webgpu') return { name: name === 'turbo' && !roomy() ? 'small' : name, device: 'wasm' };
  return name === 'turbo' ? { name: 'small', device } : null;
}
export const modelSize = ({ name, device }) => MODELS[name].bytes[device];
// Whether the browser has this model already (the library keeps its files in a cache of its own).
export async function wordsKept({ name, device }) {
  try {
    const { repo, revision, dtype } = MODELS[name], tail = { q8: '_quantized' }[dtype[device]] || `_${dtype[device]}`;
    const cache = await caches.open('transformers-cache');
    return !!(await cache.match(`https://huggingface.co/${repo}/resolve/${revision}/onnx/decoder_model_merged${tail}.onnx`));
  } catch { return false; }
}

// Runs apart from the page, so the page stays usable while it works.
function wordsWorker() {
  let lib = null, hear = null, nano = false;
  // A graphics chip that miscounts gives nonsense without a word of warning. Before its answers are trusted, the
  // model is run on a made-up sound: what it should make of it is known, here at eight places far apart.
  const KNOWN = {
    nano: { rows: 200, cols: 128, step: 263, within: 0.02, wave: (f, m) => Math.sin(0.07 * f + 0.11 * m) + 0.6 * Math.cos(0.23 * f - 0.05 * m) - 0.3, answers: [0.0229, -0.0148, 0.0195, -0.0152, 0.1187, -0.0163, -0.9099, -0.0871] },
    turbo: { rows: 128, cols: 3000, step: 7919, within: 0.05, wave: (m, f) => 0.5 * Math.sin(0.07 * f + 0.11 * m) + 0.3 * Math.cos(0.023 * f - 0.05 * m) - 0.2, answers: [-0.1245, 0.6604, 0.2897, 0.2979, 0.0742, 0.0602, 0.3821, -0.3333] },
  };
  const half = v => {
    const s = v >> 15 ? -1 : 1, e = (v >> 10) & 31, m = v & 1023;
    return e === 31 ? NaN : e ? s * 2 ** (e - 15) * (1 + m / 1024) : s * 2 ** -14 * (m / 1024);
  };
  const values = async t => { const d = t.getData ? await t.getData() : t.data; return d instanceof Uint16Array ? i => half(d[i]) : i => Number(d[i]); };
  async function sound({ rows, cols, step, within, wave, answers }) {
    const x = new Float32Array(rows * cols);
    for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) x[a * cols + b] = wave(a, b);
    const out = (await hear.model.sessions.model.run({ input_features: new lib.Tensor('float32', x, [1, rows, cols]).ort_tensor })).last_hidden_state;
    const at = await values(out), n = out.dims.reduce((a, b) => a * b, 1);
    return answers.every((v, i) => Math.abs(at((i * step) % n) - v) < within);
  }

  async function load(m) {
    lib = await import(m.lib);
    lib.env.backends.onnx.wasm.numThreads = m.threads;
    nano = m.name === 'nano';
    hear = await lib.pipeline('automatic-speech-recognition', m.repo, {
      revision: m.revision, dtype: m.dtype, device: m.device,
      progress_callback: p => { if (p.status === 'progress_total') self.postMessage({ type: 'loading', loaded: p.loaded, total: p.total }); },
    });
    if (m.device !== 'webgpu') return;
    // a chip that takes minutes over a few seconds of sound is no help either
    const patience = new Promise(done => setTimeout(done, 90000, false));
    if (!(await Promise.race([sound(KNOWN[m.name]), patience]))) throw new Error('This graphics chip does not give the right answers, or not soon enough.');
  }

  // One piece of singing: [{ text, start, end }] in seconds from its start; phrases rather than words from Whisper.
  async function words(m) {
    const secs = m.audio.length / 16000;
    const out = await hear(m.audio, nano ? { language: m.language, return_timestamps: 'word' } : { language: m.language, task: 'transcribe', return_timestamps: true, no_repeat_ngram_size: 7 });
    return (out.chunks || []).filter(c => c.timestamp && typeof c.timestamp[0] === 'number').map(c => ({ text: c.text, start: c.timestamp[0], end: typeof c.timestamp[1] === 'number' ? Math.min(c.timestamp[1], secs) : secs }));
  }

  // How likely each piece of the given words is at every moment of one piece of singing (twelve and a half moments
  // a second): moments x columns, the first column being no piece at all.
  let columns = null;
  function pieces(words) {
    const tok = hear.processor.alignment_tokenizer, blank = tok.convert_tokens_to_ids('▁'), col = new Map([[blank, 0]]);
    const labels = words.map(w => tok.encode(w, { add_special_tokens: false }).filter(i => i !== blank).map(i => { if (!col.has(i)) col.set(i, col.size); return col.get(i); }));
    columns = [...col.keys()];
    return labels;
  }
  async function marks(m) {
    const { input_features } = await hear.processor(m.audio, { language: 'en' });
    const { word_timestamp_logits: L, ...rest } = await hear.model.sessions.model.run({ input_features: input_features.ort_tensor });
    const at = await values(L), [, frames, V] = L.dims, C = columns.length, out = new Float32Array(frames * C);
    for (let t = 0; t < frames; t++) {
      // measured from the likeliest piece; one entry of this copy of the model is always far above the rest, and is no piece
      let top = -Infinity, second = -Infinity;
      for (let v = 0; v < V; v++) { const q = at(t * V + v); if (q > top) { second = top; top = q; } else if (q > second) second = q; }
      const from = top - second > 50 ? second : top;
      for (let c = 0; c < C; c++) out[t * C + c] = Math.max(-30, Math.min(0, at(t * V + columns[c]) - from));
    }
    for (const t of [L, ...Object.values(rest)]) if (t.dispose) t.dispose();
    return { frames, cols: C, data: out };
  }

  self.onmessage = async e => {
    const m = e.data;
    try {
      if (m.type === 'load') { await load(m); self.postMessage({ type: 'ready' }); }
      else if (m.type === 'hear') self.postMessage({ type: 'done', id: m.id, value: await words(m) });
      else if (m.type === 'pieces') self.postMessage({ type: 'done', id: m.id, value: pieces(m.words) });
      else if (m.type === 'marks') self.postMessage({ type: 'done', id: m.id, value: await marks(m) });
    } catch (err) {
      self.postMessage({ type: m.type === 'load' ? 'unloaded' : 'failed', id: m.id, message: String((err && err.message) || err) });
    }
  };
}
const SOURCE = `(${wordsWorker})();`;

const stopped = () => Object.assign(new Error('stopped'), { code: 'stopped' });
let held = null; // the worker with a model in it: { key, worker, ready }
let nextId = 0;

function drop() {
  if (held) held.worker.terminate();
  held = null;
}
// The memory a model takes is given back when nothing is being heard.
export const forgetWords = drop;

function start(which, onLoading) {
  const key = `${which.name}/${which.device}`;
  if (held && held.key === key) return held;
  drop();
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' })), worker = new Worker(url, { type: 'module' });
  const spec = MODELS[which.name], mine = { key, worker, ready: null };
  mine.ready = new Promise((resolve, reject) => {
    const fail = message => { if (held === mine) drop(); reject(Object.assign(new Error(message || 'The speech model could not be loaded.'), { code: 'model' })); };
    worker.addEventListener('message', e => {
      const m = e.data;
      if (m.type === 'loading') onLoading(m.loaded, m.total);
      else if (m.type === 'ready') resolve(); else if (m.type === 'unloaded') fail(m.message);
    });
    worker.addEventListener('error', e => fail(e.message));
    // A test may stand in its own library (see test/smoke.mjs).
    const lib = (typeof window !== 'undefined' && window.__chordfolioWordsTest) || LIB;
    worker.postMessage({ type: 'load', lib, repo: spec.repo, revision: spec.revision, dtype: spec.dtype[which.device], device: which.device, name: which.name, threads: threads() });
  });
  mine.ready.catch(() => {});
  held = mine;
  return mine;
}

const ask = (worker, message, transfer = []) => new Promise((resolve, reject) => {
  const id = ++nextId;
  const on = e => {
    if (e.data.id !== id) return;
    worker.removeEventListener('message', on);
    if (e.data.type === 'done') resolve(e.data.value); else reject(new Error(e.data.message));
  };
  worker.addEventListener('message', on);
  worker.postMessage({ ...message, id }, transfer);
});

// Gets a model ready, or the next best that will run (see instead); then runs work(worker, which), which being the model
// it came to. Aborting the signal ends it at once.
async function withModel(which, { onProgress, signal }, work) {
  if (signal && signal.aborted) throw stopped();
  let giveUp;
  const abort = new Promise((_, reject) => { giveUp = () => { drop(); reject(stopped()); }; });
  abort.catch(() => {});
  if (signal) signal.addEventListener('abort', giveUp, { once: true });
  const race = p => Promise.race([p, abort]);
  try {
    onProgress({ stage: 'model', loaded: 0, total: 0 });
    const loading = (loaded, total) => onProgress({ stage: 'model', loaded, total });
    for (let now = which; ;) {
      const mine = start(now, loading);
      try { await race(mine.ready); } catch (err) {
        const next = err.code === 'stopped' ? null : instead(now);
        if (!next) throw err;
        if (now.device === 'webgpu') chip = Promise.resolve(false); // not to be asked again
        now = next;
        continue;
      }
      return await race(work(mine.worker, now));
    }
  } finally {
    if (signal) signal.removeEventListener('abort', giveUp);
  }
}

// Where there is singing in a voice: { runs, pieces }, each [[from, to]] in samples. Runs are the stretches between
// pauses; pieces are runs gathered into stretches a speech model can take, at most `most` seconds long, cut in the
// pauses, with the long silences left out and a little of the silence kept on either side.
export function singing(x, rate, { most = 28, least = 8, pause = 0.35, rest = 2.5, long = 6, edge = 0.4 } = {}) {
  const hop = Math.round(rate * 0.02), n = Math.floor(x.length / hop), level = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let e = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) e += x[i] * x[i];
    level[f] = 10 * Math.log10(e / hop + 1e-10);
  }
  const sorted = Float32Array.from(level).sort(), loud = sorted[Math.floor(n * 0.95)] ?? -100, quiet = sorted[Math.floor(n * 0.1)] ?? -100;
  if (loud < -65) return { runs: [], pieces: [] };
  const gate = Math.max(-60, Math.min(loud - 30, Math.max(quiet + 10, loud - 38))), seconds = f => (f * hop) / rate;
  const sung = [];
  for (let f = 0; f < n;) {
    if (level[f] <= gate) { f++; continue; }
    let g = f;
    while (g < n && level[g] > gate) g++;
    const last = sung[sung.length - 1];
    if (last && seconds(f - last[1]) < pause) last[1] = g; else sung.push([f, g]);
    f = g;
  }
  const runs = sung.filter(([a, b]) => seconds(b - a) > 0.12); // a blip of a tenth of a second is no singing
  const pieces = [];
  let cur = null;
  for (const [a, b] of runs) {
    if (cur) {
      const gap = seconds(a - cur[1]);
      if (seconds(b - cur[0]) > most || (gap > rest && seconds(cur[1] - cur[0]) > least) || gap > long) { pieces.push(cur); cur = null; }
    }
    if (!cur) cur = [a, b]; else cur[1] = b;
    // one unbroken run longer than a piece may be is cut at its quietest moment
    while (seconds(cur[1] - cur[0]) > most) {
      const hi = cur[0] + Math.floor((most * rate) / hop) - 1, lo = Math.floor((cur[0] + Math.floor((least * rate) / hop) + hi) / 2);
      let cut = hi, low = Infinity;
      for (let f = lo; f <= hi; f++) {
        let s = 0;
        for (let k = -4; k <= 4; k++) s += level[f + k] ?? -100;
        if (s < low) { low = s; cut = f; }
      }
      pieces.push([cur[0], cut]);
      cur = [cut, cur[1]];
    }
  }
  if (cur) pieces.push(cur);
  const pad = Math.round(edge * rate), middle = i => Math.round((pieces[i][1] + pieces[i + 1][0]) / 2) * hop;
  return {
    runs: runs.map(([a, b]) => [a * hop, b * hop]),
    pieces: pieces.map(([a, b], i) => [Math.max(i ? middle(i - 1) : 0, a * hop - pad), Math.min(i + 1 < pieces.length ? middle(i) : x.length, b * hop + pad)]),
  };
}

// The words of a whole voice (one channel at 16 000 samples a second), piece by piece. hear(audio) gives the words of
// one piece, [{ text, start, end }] in seconds from its start. Now and then a model stops half way through a piece
// or passes over a line: where there is singing for a while and no words, that part is heard again by itself.
export async function hearAll(x, hear, onPiece = () => {}) {
  const rate = 16000, { runs, pieces } = singing(x, rate), out = [], missed = 4.5;
  const words = async (from, to) => (await hear(x.slice(from, to))).map(w => ({ ...w, start: from / rate + w.start, end: from / rate + w.end }));
  const sungIn = (a, b) => runs.reduce((s, [p, q]) => s + Math.max(0, Math.min(q / rate, b) - Math.max(p / rate, a)), 0);
  for (let i = 0; i < pieces.length; i++) {
    onPiece(i, pieces.length);
    const [from, to] = pieces[i], got = await words(from, to), ends = [from / rate, ...got.map(w => w.end)], starts = [...got.map(w => w.start), to / rate];
    const all = got.slice();
    for (let k = 0; k < ends.length; k++) {
      if (starts[k] - ends[k] < missed || sungIn(ends[k], starts[k]) < missed || !got.length) continue;
      const a = Math.max(from, Math.round((ends[k] + 0.05) * rate)), b = Math.min(to, Math.round((starts[k] - 0.05) * rate));
      all.push(...(await words(a, b)));
    }
    out.push(...all.sort((p, q) => p.start - q.start));
  }
  onPiece(pieces.length, pieces.length);
  return out;
}

const FRAME = 1280; // the samples, at 16 000 a second, to each moment the model says how likely the word pieces are

// voice: { samples, rate }, one channel: the singer alone, or the whole recording where it has not been taken apart.
// Gives [{ text, start, end }] in order, times in seconds: words, or phrases of several words where the model tells no
// more. onProgress({ stage: 'model', loaded, total }) while the model is fetched, then ({ stage: 'words', done, of }).
// Fails with code 'model' when the model cannot be had, 'stopped' when signal is aborted.
export async function hearWords(voice, { language = 'en', onProgress = () => {}, signal } = {}) {
  const which = await modelFor(language), x = resample(voice.samples, voice.rate, 16000);
  if (!singing(x, 16000).pieces.length) return [];
  return withModel(which, { onProgress, signal }, async worker => {
    let failures = 0, tries = 0, why = '';
    const out = await hearAll(x, async audio => {
      tries++;
      try { return await ask(worker, { type: 'hear', audio, language }, [audio.buffer]); } catch (err) { failures++; why = err.message; return []; }
    }, (done, of) => onProgress({ stage: 'words', done, of }));
    if (tries && failures === tries) throw Object.assign(new Error(why || 'The speech model failed.'), { code: 'model' });
    return out;
  });
}

// The singer's own words, given as lines ({ words: ["Amazing", ...], section }), placed where they are sung, in the
// order they are sung: [{ line, words: [{ text, start, end }] }]. As hearWords otherwise.
export async function placeWords(voice, lines, { onProgress = () => {}, signal } = {}) {
  const which = await modelFor('en', { lining: true }), x = resample(voice.samples, voice.rate, 16000), cuts = singing(x, 16000).pieces;
  if (!cuts.length || !lines.length) return [];
  return withModel(which, { onProgress, signal }, async worker => {
    const flat = lines.flatMap(l => l.words), found = await ask(worker, { type: 'pieces', words: flat });
    let k = 0;
    const labels = lines.map(l => l.words.map(() => found[k++]));
    let all = null, cols = 0;
    const frames = Math.ceil(x.length / FRAME);
    for (let i = 0; i < cuts.length; i++) {
      onProgress({ stage: 'words', done: i, of: cuts.length });
      const audio = x.slice(cuts[i][0], cuts[i][1]), got = await ask(worker, { type: 'marks', audio }, [audio.buffer]);
      if (!all) { // where nobody sings, no word is likely
        cols = got.cols;
        all = new Float32Array(frames * cols).fill(-30);
        for (let t = 0; t < frames; t++) all[t * cols] = 0;
      }
      const from = Math.round(cuts[i][0] / FRAME);
      for (let t = 0; t < got.frames && from + t < frames; t++) all.set(got.data.subarray(t * cols, (t + 1) * cols), (from + t) * cols);
    }
    onProgress({ stage: 'words', done: cuts.length, of: cuts.length });
    const usable = lines.map((l, i) => ({ section: l.section, words: labels[i], at: i })).filter(l => l.words.some(w => w.length));
    return lineUp(usable, { data: all, frames, cols }).map(({ line, words }) => ({ line: usable[line].at, words: timed(lines[usable[line].at].words, words, FRAME / 16000) }));
  });
}

// Words with the times they were found at; one that was not found is put between its neighbours.
export function timed(texts, places, secs) {
  const out = texts.map((text, i) => ({ text, start: places[i].from < 0 ? NaN : places[i].from * secs, end: places[i].to < 0 ? NaN : places[i].to * secs }));
  for (let i = 0; i < out.length; i++) {
    if (!Number.isNaN(out[i].start)) continue;
    let j = i;
    while (j < out.length && Number.isNaN(out[j].start)) j++;
    const a = i ? out[i - 1].end : j < out.length ? out[j].start - 0.3 * (j - i) : 0, b = j < out.length ? out[j].start : a + 0.3 * (j - i);
    for (let k = i; k < j; k++) { out[k].start = a + ((b - a) * (k - i)) / (j - i); out[k].end = a + ((b - a) * (k - i + 1)) / (j - i); }
    i = j;
  }
  return out;
}
