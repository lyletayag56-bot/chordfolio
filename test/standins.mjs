// Stand-ins for the neural networks and what runs them, so that hearing a recording, finding its words and splitting it
// can be walked through without the web. They are fetched, checked and called exactly as the real ones are, and give
// answers of the same shape; the answers themselves are worked out the easy way, for the made-up songs of smoke.mjs.
import { createHash } from 'node:crypto';

const COMMON = `export const env = { wasm: {} };
export class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
const wrong = why => { throw new Error('not what the page should send: ' + why); };
`;

// The splitter "splits" by channel: the voice is the left channel and everything else the right, so a sung line on one
// side and a band on the other come apart as they should. slow: thousandths of a second a window takes. trouble: what is
// wrong with the graphics chip, where it is to be used: 'hangs' or 'miscounts'.
const SPLITTER = (slow, trouble) => `${COMMON}export const InferenceSession = {
  async create(graph, options) {
    const extra = options.externalData && options.externalData[0];
    const chip = options.executionProviders[0];
    if (!(graph instanceof Uint8Array) || !['wasm', 'webgpu'].includes(chip)) wrong('the graph');
    let calls = 0;
    if (!extra || !(extra.data instanceof Uint8Array) || extra.path !== 'weights.bin') wrong('the weights');
    return {
      async release() {},
      async run(feeds) {
        if (${slow}) await new Promise(r => setTimeout(r, ${slow}));
        if (chip === 'webgpu' && '${trouble}' === 'hangs' && calls++) await new Promise(() => {}); // from its second window on
        const re = feeds.spec_real.data, im = feeds.spec_imag.data, size = re.length / 2;
        const outRe = new Float32Array(12 * size), outIm = new Float32Array(12 * size);
        for (const c of [0, 1]) { // parts: drums, bass, other, vocals, guitar, piano, two channels each
          outRe.set(re.subarray(0, size), (3 * 2 + c) * size); outIm.set(im.subarray(0, size), (3 * 2 + c) * size);
          outRe.set(re.subarray(size), (2 * 2 + c) * size); outIm.set(im.subarray(size), (2 * 2 + c) * size);
        }
        if (chip === 'webgpu' && '${trouble}' === 'miscounts') outRe.fill(0);
        return { out_spec_real: { data: outRe }, out_spec_imag: { data: outIm }, out_wave: { data: new Float32Array(6 * feeds.audio.data.length) } };
      },
    };
  },
};
`;

// The listening: the beat is known beforehand (bpm, the first beat's time, how many there are), the chords are read off
// the notes that sound, the key is always G. frames: how many the song has, fifty a second.
const EARS = ({ bpm, lead, count, frames }) => `${COMMON}const starts = [];
for (let s = -6; s < ${frames} - 6; s += 1488) starts.push(s);
if (${frames} > 1488) starts[starts.length - 1] = ${frames} - 1494;
let window = starts.length; // the page asks for the last window first
export const InferenceSession = {
  async create(file, options) {
    const which = new TextDecoder().decode(file).split(' ')[0];
    if (options.executionProviders[0] !== 'wasm') wrong('not the processor');
    return {
      outputNames: ['out'],
      async release() {},
      async run(feeds) {
        if (which === 'beats') {
          const n = feeds.input_spectrogram.dims[1], from = starts[--window], beat = new Float32Array(n).fill(-8), downbeat = new Float32Array(n).fill(-8);
          for (let i = 0; i < ${count}; i++) { const f = Math.round((${lead} + (i * 60) / ${bpm}) * 50) - from; for (const [d, v] of [[-1, 0], [0, 4], [1, 0]]) if (f + d >= 0 && f + d < n) { beat[f + d] = v; if (i % 4 === 0) downbeat[f + d] = v - 1; } }
          return { beat: { data: beat }, downbeat: { data: downbeat } };
        }
        if (which === 'key') { if (feeds.audio.dims[1] !== feeds.audio.data.length) wrong('the sound'); return { probs: { data: Float32Array.from({ length: 24 }, (_, i) => (i === 10 ? 0.9 : 0.004)) } }; }
        const [N, L, bins] = feeds.features.dims, x = feeds.features.data, out = new Float32Array(N * L * 170).fill(-9);
        if (N * L * bins !== x.length || bins !== 144) wrong('the notes');
        const all = Array.from({ length: N * L }, (_, f) => { const pcs = new Float64Array(12); for (let s = 0; s < 60; s++) pcs[s % 12] += x[f * bins] ? Math.exp(x[f * bins + 2 * s]) : 0; return pcs; });
        const loud = Math.max(...all.map(p => Math.hypot(...p)));
        for (let f = 0; f < N * L; f++) {
          const pcs = all[f], size = Math.hypot(...pcs);
          if (size < 0.25 * loud) { out[f * 170 + 169] = 0; continue; }
          for (let root = 0; root < 12; root++) for (const [kind, third] of [[0, 3], [1, 4]]) out[f * 170 + root * 14 + kind] = 12 * ((pcs[root] + pcs[(root + third) % 12] + pcs[(root + 7) % 12]) / size / Math.sqrt(3)) - 12;
        }
        return { out: { data: out } };
      },
    };
  },
};
`;

// The words of the made-up song, one to each note of its tune: a verse, a chorus, another verse, the chorus again.
export const WORDS = 'Rain came down on the town, I was far from my own door. Take me home by the river, Let the lights lead me on. Now the sun is on the hill, And the road is dry now. Take me home by the river, Let the lights lead me on.'.split(' ');

// The speech library: a word to every note it hears, in the order of WORDS.
const SPEECH = `const WORDS = ${JSON.stringify(WORDS)};
let next = 0;
export const env = { backends: { onnx: { wasm: {} } } };
export class Tensor { constructor(type, data, dims) { this.ort_tensor = { type, data, dims }; } }
// the notes in a piece of singing: [[from, to]] in seconds, and the word sung on each
function notes(audio) {
  const hop = 160, on = [], out = [];
  let top = 0;
  for (let i = 0; i + hop <= audio.length; i += hop) { let e = 0; for (let k = i; k < i + hop; k++) e += audio[k] * audio[k]; on.push(Math.sqrt(e / hop)); top = Math.max(top, on[on.length - 1]); }
  for (let i = 0; i < on.length; i++) if (on[i] > 0.3 * top && !(on[i - 1] > 0.3 * top)) { let j = i; while (on[j] > 0.3 * top) j++; if (j - i > 10) out.push({ from: i / 100, to: j / 100, word: WORDS[next++ % WORDS.length] }); }
  return out;
}
const letters = w => [...w.toLowerCase()].filter(c => c >= 'a' && c <= 'z').map(c => c.charCodeAt(0) - 96);
export async function pipeline(task, repo, options) {
  if (task !== 'automatic-speech-recognition' || !/^[0-9a-f]{40}$/.test(options.revision) || options.device !== 'wasm') throw new Error('not what the page should send');
  for (let i = 1; i <= 4; i++) { options.progress_callback({ status: 'progress_total', loaded: i * 50e6, total: 200e6 }); await new Promise(r => setTimeout(r, 40)); }
  const hear = async (audio, o) => {
    if (!/^[a-z]{2}$/.test(o.language)) throw new Error('no language');
    return { chunks: notes(audio).map(n => ({ text: n.word, timestamp: [n.from, n.to] })) };
  };
  hear.processor = async audio => ({ input_features: { ort_tensor: audio } });
  hear.processor.alignment_tokenizer = { convert_tokens_to_ids: () => 0, encode: letters };
  hear.model = { sessions: { model: { run: async ({ input_features: audio }) => {
    const frames = Math.ceil(audio.length / 1280), data = new Float32Array(frames * 28).fill(-14);
    for (let t = 0; t < frames; t++) { data[t * 28] = 0; data[t * 28 + 27] = 900; } // the last entry stands for the real model's junk one
    for (const n of notes(audio)) letters(n.word).forEach((c, i, all) => { const t = Math.floor(n.from * 12.5 + (i * (n.to - n.from) * 12.5) / all.length); data[t * 28] = -4; data[t * 28 + c] = -0.1; });
    return { word_timestamp_logits: { data, dims: [1, frames, 28] }, last_hidden_state: { data: new Float32Array(1), dims: [1] } };
  } } } };
  return hear;
}
`;

const files = new Map();
const file = (base, name, text) => {
  const body = Buffer.from(text);
  files.set(`/stand-in/${name}`, body);
  return { url: `${base}stand-in/${name}`, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') };
};
// What the walk-through's server answers with for a path under /stand-in/, or undefined.
export const served = path => files.get(path);

// The script that puts them in place on a page: all of them, or some ({ ears: false }). song: what EARS is to know.
// trouble: split on a graphics chip that goes wrong (see SPLITTER).
export function standIns(base, { slow = 0, song = null, splitter = true, ears = !!song, speech = true, trouble = '' } = {}) {
  const small = name => file(base, name, `${name} is not used by the stand-ins`), out = [];
  if (splitter) {
    out.push(`window.__chordfolioPartsTest = ${JSON.stringify({
      runtime: { main: file(base, `splitter-${slow}${trouble}.mjs`, SPLITTER(slow, trouble)), glue: small('glue.mjs'), wasm: small('ort.wasm') },
      backend: trouble ? 'webgpu' : 'wasm',
      patience: [1500, 1500],
      model: { graph: file(base, 'graph.onnx', 'a graph\n'.repeat(500)), weights: file(base, 'weights.bin', 'a stand-in for the splitting model\n'.repeat(6000)) },
    })};`);
  }
  if (ears) {
    out.push(`window.__chordfolioEarsTest = ${JSON.stringify({
      runtime: { main: file(base, `ears-${song.frames}.mjs`, EARS(song)), glue: small('glue.mjs'), wasm: small('ort.wasm') },
      beats: file(base, 'beats.onnx', 'beats '.repeat(100)), chords: file(base, 'chords.onnx', 'chords '.repeat(100)), key: file(base, 'key.onnx', 'key '.repeat(100)),
    })};`);
  }
  if (speech) { file(base, 'speech.mjs', SPEECH); out.push(`window.__chordfolioWordsTest = ${JSON.stringify(`${base}stand-in/speech.mjs`)};`); }
  return out.join('\n');
}
