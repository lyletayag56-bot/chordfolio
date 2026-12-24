// A recording as the listening and the part player need it: read from a file, taken apart into its parts, and those
// parts put together again as one instrument would hear them. The parts of a song that was taken apart are kept on
// this device (see partstore.js), so it is never done twice.
import { splitSong, decodeSong, RATE } from './parts.js';
import { graphics } from './words.js';
import { saveSplit } from './partstore.js';
import { keepAwake } from './platform.js';
import { resample } from './sound.js';

export const LIMIT = 10 * 60; // seconds of a recording that are used
export const ACCEPT = 'audio/*,video/mp4,video/webm,.mp3,.m4a,.wav,.ogg,.oga,.flac,.aac,.opus,.mp4,.webm,.mov';
const EAR = 22050; // samples a second, as the listening wants them

// A file as one channel, for listening: { samples, rate, cut }.
export async function decodeMono(file) {
  const data = await file.arrayBuffer(), Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let ctx;
  // asking for few samples a second keeps a long song small in memory; not every browser allows it
  try { ctx = new Offline(1, 1, EAR); } catch { ctx = Offline ? new Offline(1, 1, 44100) : new (window.AudioContext || window.webkitAudioContext)(); }
  const buf = await new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, reject);
    if (p && p.catch) p.catch(reject);
  });
  if (ctx.close) ctx.close().catch(() => {});
  const n = Math.min(buf.length, Math.floor(LIMIT * buf.sampleRate)), samples = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) samples[i] += d[i] / buf.numberOfChannels;
  }
  return { samples, rate: buf.sampleRate, cut: buf.length > n };
}

// A recording as two channels at 44.1 kHz, for taking apart: from its file, or from sound that was listened to
// ({ samples, rate } or { left, right, rate }).
export async function decodeStereo({ file, sound }) {
  let left, right;
  if (file) ({ left, right } = await decodeSong(file));
  else if (sound.left) { left = resample(sound.left, sound.rate, RATE); right = resample(sound.right, sound.rate, RATE); }
  else { left = resample(sound.samples, sound.rate, RATE); right = left; }
  const n = Math.min(left.length, LIMIT * RATE), cut = left.length > n;
  return { left: left.slice(0, n), right: right.slice(0, n), cut };
}

// Parts with next to nothing in them: a twentieth of the loudest part's level, or less.
function faintParts(parts) {
  const level = parts.map(({ data }) => {
    let s = 0;
    for (let i = 0; i < data.length; i += 7) s += data[i] * data[i];
    return Math.sqrt(s / Math.max(1, data.length / 7));
  });
  const top = Math.max(...level, 1);
  return parts.filter((p, i) => level[i] < top / 20).map(p => p.name);
}

// Takes a recording apart and keeps the parts. sound: { left, right } at 44.1 kHz, handed over. Gives { meta, datas }:
// the song's record as it is kept ({ id, name, duration, created, names, faint, bytes, kept }), and an Int16Array for
// each of meta.names. onProgress and errors as splitSong's.
export async function takeApart(name, { left, right }, { onProgress = () => {}, signal, more = {} } = {}) {
  const duration = left.length / RATE;
  // A test may stand in its own runtime and model (see test/smoke.mjs).
  const stand = window.__chordfolioPartsTest || {}, backend = stand.runtime ? 'wasm' : (await graphics()) ? 'webgpu' : 'wasm';
  keepAwake(true);
  let parts;
  try {
    parts = await splitSong(left, right, { signal, backend, onProgress, ...(stand.runtime ? { runtime: stand.runtime } : {}), ...(stand.model ? { model: stand.model } : {}) });
  } finally { keepAwake(false); }
  const meta = {
    id: 'split-' + Date.now().toString(36),
    name,
    duration,
    created: Date.now(),
    names: parts.map(p => p.name),
    faint: faintParts(parts),
    bytes: parts.reduce((s, p) => s + p.data.byteLength, 0),
    ...more,
  };
  const datas = parts.map(p => p.data);
  let kept = false;
  try {
    await saveSplit(meta, datas);
    kept = true;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch { /* there was not room: it lasts as long as it is open */ }
  return { meta: { ...meta, kept }, datas };
}

// Some of the parts, or all, as one channel at half the rate.
function together({ names }, datas, wanted) {
  const length = datas[0].length / 2, n = length >> 1, samples = new Float32Array(n);
  names.forEach((name, p) => {
    if (!wanted(name)) return;
    const d = datas[p];
    for (let i = 0; i < n; i++) samples[i] += (d[2 * i] + d[2 * i + 1] + d[length + 2 * i] + d[length + 2 * i + 1]) / 131068;
  });
  return { samples, rate: RATE / 2 };
}
export const voiceOf = (meta, datas) => together(meta, datas, n => n === 'vocals');
export const allOf = (meta, datas) => together(meta, datas, () => true);

// How the splitting is getting on, in words, and how far, 0 to 1. p: what splitSong tells, with the times it began and
// last told us something ({ firstAt, at }).
export function splitProgress(p) {
  const mb = n => Math.round(n / 1e6);
  if (p.stage === 'model') return { text: `Fetching the splitting model: ${mb(p.loaded)} of ${mb(p.total)} MB (only the first time).`, value: p.total ? 0.1 * (p.loaded / p.total) : 0 };
  if (p.stage === 'prepare') return { text: 'Getting the splitting model ready…', value: 0.1 };
  if (p.stage !== 'parts') return { text: 'Starting…', value: 0 };
  let text = `Splitting: ${p.done} of ${p.of} pieces done.`;
  if (p.done > 0 && p.firstAt && p.done < p.of) {
    const left = (((p.at - p.firstAt) / p.done) * (p.of - p.done)) / 1000;
    text += ` About ${left < 90 ? `${Math.max(1, Math.round(left / 10) * 10)} seconds` : `${Math.round(left / 60)} minutes`} left.`;
  }
  return { text, value: 0.1 + 0.9 * (p.of ? p.done / p.of : 0) };
}
// Keeps the times splitProgress needs, from one telling to the next.
export function timedProgress(prev, p) {
  const now = Date.now();
  return { ...p, firstAt: p.stage === 'parts' && p.done === 0 ? now : prev && prev.firstAt, at: now };
}
