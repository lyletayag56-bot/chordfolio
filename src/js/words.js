// The words of a song, heard by a speech model that runs on the device. The model (Whisper, through the
// Transformers.js library) is fetched once from public hosts and kept by the browser; the recording itself
// goes nowhere. Sung words over a band are hard for it, so what it gives is a draft to correct.
import { inArtifact } from './platform.js';
import { resample, quietCuts } from './sound.js';

const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const MODEL = 'onnx-community/whisper-base';
export const MODEL_SIZE = 'about 80 MB';

export const wordsAvailable = !inArtifact && typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof WebAssembly !== 'undefined';

// The model has to be told the language: it does not work it out.
export const LANGUAGES = [
  ['english', 'English'], ['tagalog', 'Tagalog (Filipino)'], ['spanish', 'Spanish'], ['portuguese', 'Portuguese'],
  ['french', 'French'], ['german', 'German'], ['italian', 'Italian'], ['dutch', 'Dutch'], ['swedish', 'Swedish'],
  ['polish', 'Polish'], ['russian', 'Russian'], ['ukrainian', 'Ukrainian'], ['greek', 'Greek'], ['turkish', 'Turkish'],
  ['arabic', 'Arabic'], ['hebrew', 'Hebrew'], ['hindi', 'Hindi'], ['indonesian', 'Indonesian'], ['malay', 'Malay'],
  ['vietnamese', 'Vietnamese'], ['thai', 'Thai'], ['chinese', 'Chinese'], ['japanese', 'Japanese'], ['korean', 'Korean'],
  ['swahili', 'Swahili'],
];

// Runs apart from the page, so the page stays usable while it works.
const SOURCE = `
let hear = null;
self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      const lib = await import(m.lib);
      hear = await lib.pipeline('automatic-speech-recognition', m.model, {
        dtype: 'q8',
        progress_callback: p => { if (p.status === 'progress_total') self.postMessage({ type: 'loading', loaded: p.loaded, total: p.total }); },
      });
      self.postMessage({ type: 'ready' });
    } else if (m.type === 'hear') {
      const out = await hear(m.audio, { return_timestamps: true, task: 'transcribe', language: m.language });
      self.postMessage({ type: 'heard', id: m.id, chunks: out.chunks || [], text: out.text || '' });
    }
  } catch (err) {
    self.postMessage({ type: m.type === 'load' ? 'unloaded' : 'failed', id: m.id, message: String((err && err.message) || err) });
  }
};`;

let worker = null;
let loaded = null; // resolves once the model is in the worker

function drop() {
  if (worker) worker.terminate();
  worker = null;
  loaded = null;
}

function load(onLoading) {
  if (loaded) return loaded;
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' }));
  const w = new Worker(url, { type: 'module' });
  worker = w;
  loaded = new Promise((resolve, reject) => {
    const fail = message => { if (worker === w) drop(); reject(Object.assign(new Error(message || 'The speech model could not be loaded.'), { code: 'model' })); };
    w.addEventListener('message', e => {
      const m = e.data;
      if (m.type === 'loading') onLoading(m.loaded, m.total);
      else if (m.type === 'ready') resolve(w);
      else if (m.type === 'unloaded') fail(m.message);
    });
    w.addEventListener('error', e => fail(e.message));
    w.postMessage({ type: 'load', lib: LIB, model: MODEL });
  });
  loaded.catch(() => {});
  return loaded;
}

// samples: one channel of sound. Gives [{ start, end, text }], the phrases heard with their times in seconds.
// onProgress({ stage: 'model', loaded, total }) while the model is fetched, then ({ stage: 'words', done, of }).
// Fails with code 'model' when the model cannot be loaded, 'stopped' when signal is aborted.
export async function hearWords(samples, rate, { language = 'english', onProgress = () => {}, signal } = {}) {
  const stopped = () => Object.assign(new Error('stopped'), { code: 'stopped' });
  if (signal && signal.aborted) throw stopped();
  let giveUp;
  const abort = new Promise((_, reject) => { giveUp = () => { drop(); reject(stopped()); }; });
  abort.catch(() => {});
  if (signal) signal.addEventListener('abort', giveUp, { once: true });
  try {
    onProgress({ stage: 'model', loaded: 0, total: 0 });
    const w = await Promise.race([load((l, t) => onProgress({ stage: 'model', loaded: l, total: t })), abort]);
    const sound = resample(samples, rate, 16000);
    const cuts = quietCuts(sound, 16000);
    const phrases = [];
    let failures = 0, lastError = '';
    for (let i = 0; i < cuts.length; i++) {
      onProgress({ stage: 'words', done: i, of: cuts.length });
      const from = cuts[i], to = i + 1 < cuts.length ? cuts[i + 1] : sound.length;
      const piece = sound.slice(from, to);
      const length = piece.length / 16000;
      const reply = await Promise.race([new Promise(resolve => {
        const on = e => {
          if (e.data.id !== i || (e.data.type !== 'heard' && e.data.type !== 'failed')) return;
          w.removeEventListener('message', on);
          resolve(e.data);
        };
        w.addEventListener('message', on);
        w.postMessage({ type: 'hear', id: i, audio: piece, language }, [piece.buffer]);
      }), abort]);
      if (reply.type === 'failed') { failures++; lastError = reply.message; continue; }
      for (const c of reply.chunks) {
        const [a, b] = c.timestamp || [];
        if (typeof a !== 'number') continue;
        phrases.push({ start: from / 16000 + a, end: from / 16000 + (typeof b === 'number' ? Math.min(b, length) : length), text: c.text });
      }
    }
    onProgress({ stage: 'words', done: cuts.length, of: cuts.length });
    if (failures === cuts.length) throw Object.assign(new Error(lastError || 'The speech model failed.'), { code: 'model' });
    return phrases;
  } finally {
    if (signal) signal.removeEventListener('abort', giveUp);
  }
}
