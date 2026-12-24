// The parts of a song (voice, drums, bass, guitar, piano and the rest), separated on the device by Demucs, a
// model from Meta's research lab, through ONNX Runtime Web. The model is fetched once from Hugging Face and kept
// by the browser; the song itself goes nowhere.
//
// The model sees 7.8 seconds at a time. A song is cut into windows that overlap by a quarter, each window is
// turned into a spectrogram the way Demucs takes it, the model gives every part as a spectrogram and as sound,
// and the windows are faded into each other again. This follows Demucs's own apply_model and HTDemucs._spec.
import { inArtifact } from './platform.js';
import { fileBytes, startRuntime, runtimeFiles, sizeOf, RUNTIME, CACHE, threads } from './runtime.js';

// htdemucs_6s exported to ONNX by the Unblend project, at a fixed revision, checked by its hash before use. Its largest
// steps ask for more memory at once than phones give, so it is run by a graph of our own (tools/parts_graph.py), which
// does the same sums a block at a time and reads the weights out of the published file.
const near = name => (typeof location === 'undefined' ? name : new URL(name, location.href.split(/[?#]/)[0]).href);
export const MODEL = Object.freeze({
  graph: { url: near('models/parts.onnx'), bytes: 708205, sha256: '28645fb4f7d790ad840b5235d985d0fcaa1c67acb283bc55b0ea83bc0493c362' },
  weights: {
    url: 'https://huggingface.co/Ryan5453/unblend/resolve/30b749fd691312b1e4b3f8fe79df0b51cde836cd/htdemucs_6s_fp16.onnx',
    bytes: 55845005,
    sha256: '8cde625ece6fddb022a1a021cc1f2bef65a16711c20710e0e96e317f38fe994c',
  },
});
export const splitFiles = backend => [...runtimeFiles(backend), MODEL.graph, MODEL.weights];
export const RATE = 44100;
// The window the model was traced for, how its sound is cut up, and the parts it gives, in its order.
export const GEOMETRY = Object.freeze({
  segment: 343980, nfft: 4096, hop: 1024, overlap: 0.25,
  parts: Object.freeze(['drums', 'bass', 'other', 'vocals', 'guitar', 'piano']),
});

const Offline = typeof window !== 'undefined' ? window.OfflineAudioContext || window.webkitOfflineAudioContext : null;
export const partsAvailable = !inArtifact && typeof Worker !== 'undefined' && typeof Blob !== 'undefined' &&
  typeof WebAssembly !== 'undefined' && !!Offline;

// Everything below up to the worker's own code also runs inside the worker, as text: these functions may use
// only each other and what a worker has.

// An in-place complex FFT of size n (a power of two) on Float64Arrays; the inverse when inv is set, without the 1/n.
export function makeComplexFft(n) {
  let bits = 0;
  while ((1 << bits) < n) bits++;
  if (n < 2 || (1 << bits) !== n) throw new Error('The FFT size has to be a power of two.');
  const rev = new Uint32Array(n);
  for (let i = 1; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  const cos = new Float64Array(n >> 1), sin = new Float64Array(n >> 1);
  for (let i = 0; i < n >> 1; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  return (re, im, inv) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        const r = re[i]; re[i] = re[j]; re[j] = r;
        const m = im[i]; im[i] = im[j]; im[j] = m;
      }
    }
    const s = inv ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = s * sin[k * step];
        for (let a = k; a < n; a += size) {
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  };
}

// The spectrogram the way Demucs takes it (torch.stft, normalised and centred, after Demucs's own padding, so that
// a window of `segment` samples gives ceil(segment / hop) frames), and its inverse. Spectrograms are laid out
// [channel][bin][frame] without the top bin; sound is [channel][sample]; always two channels. The two channels go
// through one complex FFT together.
export function demucsDsp(segment, nfft, hop) {
  const fft = makeComplexFft(nfft);
  const bins = nfft >> 1, frames = Math.ceil(segment / hop);
  const pad = (hop >> 1) * 3, span = frames * hop + 2 * pad, centre = nfft >> 1, plane = bins * frames;
  const scale = 1 / Math.sqrt(nfft);
  const win = new Float64Array(nfft);
  for (let i = 0; i < nfft; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / nfft));
  const reflect = (i, len) => {
    const period = 2 * (len - 1);
    i %= period;
    if (i < 0) i += period;
    return i >= len ? period - i : i;
  };
  // The squared windows summed over every frame, the empty frames at both ends included, as torch.istft does.
  const envelope = new Float64Array(span);
  for (let f = 0; f < frames + 4; f++) {
    for (let i = 0; i < nfft; i++) {
      const o = f * hop - centre + i;
      if (o >= 0 && o < span) envelope[o] += win[i] * win[i];
    }
  }
  const re = new Float64Array(nfft), im = new Float64Array(nfft);
  const acc = new Float64Array(2 * span);

  function stft(sound, outRe, outIm) {
    for (let f = 0; f < frames; f++) {
      const first = (f + 2) * hop - centre;
      for (let i = 0; i < nfft; i++) {
        let q = first + i;
        if (q < 0 || q >= span) q = reflect(q, span);
        let r = q - pad;
        if (r < 0 || r >= segment) r = reflect(r, segment);
        re[i] = sound[r] * win[i];
        im[i] = sound[segment + r] * win[i];
      }
      fft(re, im, false);
      for (let k = 0; k < bins; k++) {
        const j = k ? nfft - k : 0, o = k * frames + f;
        outRe[o] = 0.5 * scale * (re[k] + re[j]);
        outIm[o] = 0.5 * scale * (im[k] - im[j]);
        outRe[plane + o] = 0.5 * scale * (im[k] + im[j]);
        outIm[plane + o] = 0.5 * scale * (re[j] - re[k]);
      }
    }
  }

  // at: where the two channels to turn back into sound start in specRe and specIm. out: segment samples a channel.
  function istft(specRe, specIm, at, out) {
    acc.fill(0);
    for (let f = 0; f < frames; f++) {
      for (let k = 0; k < bins; k++) {
        const a = at + k * frames + f, b = a + plane;
        const xr = specRe[a], yr = specRe[b], xi = k ? specIm[a] : 0, yi = k ? specIm[b] : 0;
        re[k] = xr - yi; im[k] = xi + yr;
        if (k) { re[nfft - k] = xr + yi; im[nfft - k] = yr - xi; }
      }
      re[bins] = 0; im[bins] = 0;
      fft(re, im, true);
      const first = (f + 2) * hop - centre;
      for (let i = 0; i < nfft; i++) {
        const o = first + i;
        if (o >= 0 && o < span) { acc[o] += re[i] * win[i]; acc[span + o] += im[i] * win[i]; }
      }
    }
    for (let i = 0; i < segment; i++) {
      const o = pad + i, g = scale / envelope[o];
      out[i] = acc[o] * g;
      out[segment + i] = acc[span + o] * g;
    }
  }

  return { stft, istft, bins, frames };
}

// How much each sample of a window counts where windows overlap: a triangle peaking in the middle.
export function splitWeight(segment) {
  const half = segment >> 1, peak = Math.max(half, segment - half);
  const w = new Float32Array(segment);
  for (let i = 0; i < segment; i++) w[i] = (i < half ? i + 1 : segment - i) / peak;
  return w;
}

// The windows a track of `length` samples is cut into. Each covers [offset, offset + size) of the track; a short
// last one is centred in a full window that starts at `start` (the track before it, silence after its end), and
// its own samples begin `trim` samples into that window.
export function chunkPlan(length, segment, overlap) {
  const stride = Math.floor((1 - overlap) * segment);
  const plan = [];
  for (let offset = 0; offset < length; offset += stride) {
    const size = Math.min(segment, length - offset), trim = (segment - size) >> 1;
    plan.push({ offset, size, trim, start: offset - trim });
  }
  return plan;
}

// Splits a track (two Float32Arrays at 44.1 kHz) with the model behind run(), which takes { real, imag, sound } for
// one window and gives { real, imag, wave }: every part's spectrogram and sound, one part after another. The track
// is first scaled the way the model was trained. Gives an Int16Array for each part, the left channel then the right.
// check(likeness), when given, is told how well the parts of the first loud window add up to the song again (the
// share of it, 0 to 1, that is there): a graphics chip that miscounts shows itself so. When it answers with another
// way to run the model, that window is done again with it, and all the others.
export async function separateTrack(run, left, right, geometry, onProgress = () => {}, check = null) {
  const { segment, nfft, hop, overlap } = geometry, count = geometry.parts.length, length = left.length;
  const dsp = demucsDsp(segment, nfft, hop);
  const plan = chunkPlan(length, segment, overlap);
  const weight = splitWeight(segment);
  let sum = 0, squares = 0;
  for (let i = 0; i < length; i++) {
    const v = 0.5 * (left[i] + right[i]);
    sum += v;
    squares += v * v;
  }
  const mean = length ? sum / length : 0;
  const scale = 1e-5 + (length > 1 ? Math.sqrt(Math.max(0, (squares - sum * mean) / (length - 1))) : 0);
  const sound = new Float32Array(2 * segment);
  const specRe = new Float32Array(2 * dsp.bins * dsp.frames), specIm = new Float32Array(specRe.length);
  const one = new Float64Array(2 * segment);
  // The weighted sum of the windows seen so far, for each part, from the current window's offset on.
  const acc = [], out = [];
  for (let p = 0; p < count; p++) {
    acc.push(new Float64Array(2 * segment));
    out.push(new Int16Array(2 * length));
  }
  const total = new Float64Array(segment);
  const partSpec = specRe.length;
  for (let c = 0; c < plan.length; c++) {
    const { offset, size, trim, start } = plan[c];
    for (let i = 0; i < segment; i++) {
      const t = start + i, inside = t >= 0 && t < length;
      sound[i] = inside ? (left[t] - mean) / scale : 0;
      sound[segment + i] = inside ? (right[t] - mean) / scale : 0;
    }
    dsp.stft(sound, specRe, specIm);
    let got = await run({ real: specRe, imag: specIm, sound });
    if (check) {
      let all = 0, off = 0;
      const sum = new Float32Array(2 * segment);
      for (let p = 0; p < count; p++) {
        dsp.istft(got.real, got.imag, p * partSpec, one);
        for (let i = 0; i < 2 * segment; i++) sum[i] += one[i] + got.wave[p * 2 * segment + i];
      }
      for (let i = 0; i < 2 * segment; i++) { all += sound[i] * sound[i]; off += (sound[i] - sum[i]) ** 2; }
      if (all > 0.02 * 2 * segment) { // loud enough to tell
        const other = await check(Math.max(0, 1 - off / all) || 0);
        check = null;
        if (other) { run = other; got = await run({ real: specRe, imag: specIm, sound }); }
      }
    }
    for (let p = 0; p < count; p++) {
      dsp.istft(got.real, got.imag, p * partSpec, one);
      const a = acc[p], w0 = p * 2 * segment;
      for (let i = 0; i < size; i++) {
        const j = trim + i, w = weight[i];
        a[i] += w * (one[j] + got.wave[w0 + j]);
        a[segment + i] += w * (one[segment + j] + got.wave[w0 + segment + j]);
      }
    }
    for (let i = 0; i < size; i++) total[i] += weight[i];
    // Everything before the next window is final now.
    const done = c + 1 < plan.length ? plan[c + 1].offset - offset : size;
    for (let p = 0; p < count; p++) {
      const a = acc[p], o = out[p];
      for (let i = 0; i < done; i++) {
        const g = scale / total[i];
        const l = a[i] * g, r = a[segment + i] * g;
        o[offset + i] = l >= 1 ? 32767 : l <= -1 ? -32767 : Math.round(l * 32767);
        o[length + offset + i] = r >= 1 ? 32767 : r <= -1 ? -32767 : Math.round(r * 32767);
      }
      a.copyWithin(0, done, segment);
      a.fill(0, segment - done, segment);
      a.copyWithin(segment, segment + done, 2 * segment);
      a.fill(0, 2 * segment - done);
    }
    total.copyWithin(0, done);
    total.fill(0, segment - done);
    onProgress(c + 1, plan.length);
  }
  return out;
}

// The worker's own code: loads the runtime and the model, then splits the track it is sent.
function partsWorker() {
  self.onmessage = async e => {
    const m = e.data, tell = message => self.postMessage(message);
    let stage = 'load';
    try {
      const had = [0, 0, 0], got = (i, n) => { had[i] = n; tell({ type: 'loading', loaded: had[0] + had[1] + had[2] }); };
      let [ort, graph, weights] = await Promise.all([
        startRuntime(m.runtime, m.cache, m.threads, n => got(0, n)),
        fileBytes(m.model.graph, m.cache, n => got(1, n)),
        fileBytes(m.model.weights, m.cache, n => got(2, n)),
      ]);
      tell({ type: 'preparing' });
      const g = m.geometry, bins = g.nfft >> 1, frames = Math.ceil(g.segment / g.hop);
      const start = async backend => {
        const session = await ort.InferenceSession.create(graph, {
          executionProviders: [backend], graphOptimizationLevel: 'all',
          externalData: [{ path: m.model.weights.url.split('/').pop(), data: weights }],
        });
        const run = async ({ real, imag, sound }) => {
          const out = await session.run({
            spec_real: new ort.Tensor('float32', real, [1, 2, bins, frames]),
            spec_imag: new ort.Tensor('float32', imag, [1, 2, bins, frames]),
            audio: new ort.Tensor('float32', sound, [1, 2, g.segment]),
          });
          return { real: out.out_spec_real.data, imag: out.out_spec_imag.data, wave: out.out_wave.data };
        };
        return { run, end: () => session.release() };
      };
      let now = null, plain = m.backend === 'wasm';
      if (!plain) { try { now = await start(m.backend); } catch { plain = true; } }
      if (plain) now = await start('wasm');
      // the graphics chip gave up, got it wrong or is too slow to be of use: carry on with the processor
      const other = async stuck => {
        plain = true;
        tell({ type: 'slower' });
        // a runtime that is still waiting for the chip can do nothing else: that one is left, and another started
        if (stuck) ort = await startRuntime(m.runtime, m.cache, m.threads); else await now.end().catch(() => {});
        now = await start('wasm');
        return now.run;
      };
      let windows = 0;
      const run = async window => {
        if (plain) return now.run(window);
        let timer = 0, stuck = false;
        const patience = new Promise((_, no) => { timer = setTimeout(() => { stuck = true; no(new Error('too slow')); }, m.patience[Math.min(windows++, 1)]); });
        try { return await Promise.race([now.run(window), patience]); } catch { return (await other(stuck))(window); } finally { clearTimeout(timer); }
      };
      stage = 'split';
      tell({ type: 'ready', backend: plain ? 'wasm' : m.backend });
      const parts = await separateTrack(run, m.left, m.right, g, (done, of) => tell({ type: 'progress', done, of }),
        plain ? null : async likeness => (plain || likeness > 0.8 ? null : other()));
      self.postMessage({ type: 'parts', parts, backend: plain ? 'wasm' : m.backend }, parts.map(p => p.buffer));
    } catch (err) {
      tell({ type: 'failed', stage, message: String((err && err.message) || err) });
    }
  };
}

const SOURCE = [makeComplexFft, demucsDsp, splitWeight, chunkPlan, separateTrack, fileBytes, startRuntime, partsWorker]
  .map(String).join('\n\n') + '\npartsWorker();\n';

const stopped = () => Object.assign(new Error('stopped'), { code: 'stopped' });

// left, right: the song at 44.1 kHz; they are handed over to the worker (and so left empty here). backend: 'webgpu' to
// use the graphics chip, 'wasm' the processor. onProgress({ stage: 'model', loaded, total }) while the files are
// fetched, ({ stage: 'prepare' }) while the model is readied, then ({ stage: 'parts', done, of }) window by window.
// patience: how long, in thousandths of a second, a graphics chip may take over the first window (when it also gets
// everything ready) and over each one after, before the processor takes its place.
// Gives [{ name, data }], data an Int16Array with the left channel then the right. Fails with code 'model' when the
// model cannot be loaded, 'split' when the splitting fails, 'stopped' when signal is aborted. The worker, and all the
// memory it took, goes once it is done.
export function splitSong(left, right, { onProgress = () => {}, signal, backend = 'wasm', runtime = RUNTIME[backend], model = MODEL, patience = [90000, 40000] } = {}) {
  if (signal && signal.aborted) return Promise.reject(stopped());
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' }));
  const worker = new Worker(url, { type: 'module' }), total = sizeOf([...Object.values(runtime), model.graph, model.weights]);
  return new Promise((resolve, reject) => {
    const end = () => {
      worker.terminate();
      URL.revokeObjectURL(url);
      if (signal) signal.removeEventListener('abort', abort);
    };
    const fail = (message, code) => { end(); reject(Object.assign(new Error(message), { code })); };
    const abort = () => { end(); reject(stopped()); };
    if (signal) signal.addEventListener('abort', abort);
    const of = chunkPlan(left.length, GEOMETRY.segment, GEOMETRY.overlap).length;
    let last = 0;
    worker.addEventListener('message', e => {
      const m = e.data;
      if (m.type === 'loading') onProgress({ stage: 'model', loaded: m.loaded, total });
      else if (m.type === 'preparing') onProgress({ stage: 'prepare' });
      else if (m.type === 'ready') onProgress({ stage: 'parts', done: 0, of, backend: m.backend });
      else if (m.type === 'slower') onProgress({ stage: 'parts', done: last, of, backend: 'wasm' });
      else if (m.type === 'progress') { last = m.done; onProgress({ stage: 'parts', done: m.done, of: m.of }); }
      else if (m.type === 'parts') {
        end();
        resolve(GEOMETRY.parts.map((name, i) => ({ name, data: m.parts[i] })));
      } else if (m.type === 'failed') fail(m.message, m.stage === 'load' ? 'model' : 'split');
    });
    worker.addEventListener('error', e => fail(e.message || 'The splitter stopped.', 'model'));
    worker.postMessage({ runtime, model, cache: CACHE, threads: threads(), backend, patience, left, right, geometry: { ...GEOMETRY, parts: [...GEOMETRY.parts] } }, [left.buffer, right.buffer]);
  });
}

// A file of sound (anything the browser can play) as two channels at 44.1 kHz.
export async function decodeSong(file) {
  const bytes = await file.arrayBuffer();
  // Decoding resamples to the rate of the context it is decoded in. Older Safari only takes callbacks.
  const ctx = new Offline(1, 1, RATE);
  const buf = await new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(bytes, resolve, reject);
    if (p && p.catch) p.catch(reject);
  });
  const left = new Float32Array(buf.getChannelData(0));
  const right = buf.numberOfChannels > 1 ? new Float32Array(buf.getChannelData(1)) : new Float32Array(left);
  return { left, right, rate: buf.sampleRate, duration: buf.duration };
}
