// The part player: a recording split into its parts (voice, drums, bass, guitar, piano and the rest), each to hear
// alone, quieter or not at all, the whole in another key at the same speed, with a key suggested for the
// singer's own range. What it is doing lives here, outside the page, so it carries on (and keeps playing) while
// other pages are open; a small bar at the foot of those pages shows it.
import { esc, local, safeFilename, plural, timeAgo } from '../util.js';
import { toast, confirmDialog } from '../ui.js';
import { keepAwake, saveFile, inArtifact } from '../platform.js';
import { splitSong, decodeSong, partsAvailable, MODEL_SIZE, RATE } from '../parts.js';
import { createPlayer, playerAvailable } from '../keyshift.js';
import { voiceRange, fitToVoice, noteName, VOICES } from '../voice.js';
import { hearChords } from '../hear.js';
import { transposeKey } from '../music.js';
import { clock, titleFromFile } from '../hearchart.js';
import { listSplits, saveSplit, loadSplit, deleteSplit, updateSplit } from '../partstore.js';

const LIMIT = 10 * 60; // seconds of a recording that are split
const ACCEPT = 'audio/*,video/mp4,video/webm,.mp3,.m4a,.wav,.ogg,.oga,.flac,.aac,.opus,.mp4,.webm,.mov';
const LABEL = { vocals: 'Voice', drums: 'Drums', bass: 'Bass', guitar: 'Guitar', piano: 'Piano', other: 'Everything else' };
const ORDER = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];
const KEPT_VOICE = 'chordfolio.voice';
const MB = 1e6; // megabytes as the sizes in the text are given

export const partsUsable = partsAvailable && playerAvailable && !inArtifact;

// What the part player is doing, kept across pages.
const S = {
  phase: 'pick', // pick | reading | splitting | finishing | ready | failed
  name: '',
  progress: null,
  ctl: null,
  song: null, // the open song's record, as kept: { id, name, duration, created, names, faint, bytes, range, key, kept }
  player: null,
  time: 0,
  playing: false,
  volume: {},
  muted: new Set(),
  solo: new Set(),
  semitones: 0,
  error: '',
  saved: null,
  listening: false,
  watchers: new Set(),
};
const changed = (what = 'all') => S.watchers.forEach(f => f(what));
const order = names => ORDER.filter(n => names.includes(n)).concat(names.filter(n => !ORDER.includes(n)));

function gains() {
  if (!S.song) return [];
  const anySolo = S.solo.size > 0;
  return S.song.names.map(n => ((anySolo ? S.solo.has(n) : !S.muted.has(n)) ? (S.volume[n] ?? 1) : 0));
}
const applyGains = () => { if (S.player) S.player.setGains(gains()); };

// Threads need a page the browser keeps apart from other sites (see the service worker); a core is left free.
const threads = () => (self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1);

function messageFor(err) {
  const m = String((err && err.message) || err || '');
  if (err && err.code === 'model') return `The splitting model could not be fetched or started (${m}). Check the connection and try again.`;
  if (/memory|allocat|Aborted|bad_alloc|out of bounds/i.test(m)) return 'This device ran out of memory while splitting. Close other tabs and apps and try again, or try a shorter recording.';
  return `The splitting stopped: ${m}`;
}

async function refreshSaved() {
  try { S.saved = await listSplits(); } catch { S.saved = []; }
  changed('saved');
}

async function closeSong() {
  const p = S.player;
  S.player = null;
  S.song = null;
  S.playing = false;
  S.time = 0;
  if (p) await p.close();
}

async function start(file) {
  if (['reading', 'splitting', 'finishing'].includes(S.phase)) return;
  await closeSong();
  S.name = titleFromFile(file.name) || 'Recording';
  S.phase = 'reading';
  S.error = '';
  changed();
  let sound;
  try { sound = await decodeSong(file); } catch {
    S.phase = 'failed';
    S.error = 'That file could not be read as sound. Try an MP3, M4A, WAV or OGG file.';
    changed();
    return;
  }
  let { left, right } = sound;
  const cut = left.length > LIMIT * RATE;
  if (cut) { left = left.slice(0, LIMIT * RATE); right = right.slice(0, LIMIT * RATE); }
  if (cut) toast(`Only the first ${LIMIT / 60} minutes are split.`);
  const duration = left.length / RATE;
  S.phase = 'splitting';
  S.progress = { stage: 'start', began: Date.now() };
  S.ctl = new AbortController();
  changed();
  keepAwake(true);
  let parts;
  try {
    // A test may stand in its own runtime and model (see test/smoke.mjs).
    const stand = window.__chordfolioPartsTest || {};
    parts = await splitSong(left, right, {
      signal: S.ctl.signal,
      threads: threads(),
      ...(stand.runtime ? { runtime: stand.runtime } : {}),
      ...(stand.model ? { model: stand.model } : {}),
      onProgress: p => {
        const now = Date.now();
        const prev = S.progress || {};
        S.progress = { ...p, began: prev.began, firstAt: p.stage === 'parts' && p.done === 0 ? now : prev.firstAt, at: now };
        changed('progress');
      },
    });
  } catch (err) {
    keepAwake(false);
    S.ctl = null;
    if (err && err.code === 'stopped') { S.phase = 'pick'; changed(); return; }
    S.phase = 'failed';
    S.error = messageFor(err);
    changed();
    return;
  }
  keepAwake(false);
  S.ctl = null;
  S.phase = 'finishing';
  changed();
  const meta = {
    id: 'split-' + Date.now().toString(36),
    name: S.name,
    duration,
    created: Date.now(),
    names: parts.map(p => p.name),
    faint: faintParts(parts),
    bytes: parts.reduce((s, p) => s + p.data.byteLength, 0),
  };
  let kept = false;
  try {
    await saveSplit(meta, parts.map(p => p.data));
    kept = true;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch {
    toast('There was not room to keep this song on the device; it stays open until you close it.', { ms: 6000 });
  }
  await open({ ...meta, kept }, parts.map(p => p.data));
  refreshSaved();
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

// The parts with a key and no voice, as one quieter channel, for hearing the key.
function backing(names, datas) {
  const step = 4, length = datas[0].length / 2, n = Math.floor(length / step);
  const out = new Float32Array(n);
  names.forEach((name, p) => {
    if (name === 'vocals' || name === 'drums') return;
    const d = datas[p];
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < step; j++) s += d[i * step + j] + d[length + i * step + j];
      out[i] += s / (2 * step * 32768);
    }
  });
  return { samples: out, rate: RATE / step };
}

// Opens a split song in the player; datas (one Int16Array a part) are handed over to it.
async function open(meta, datas) {
  // The tune's range and the key are heard once, after a song is first opened, and kept with it.
  const voice = meta.range === undefined && meta.names.includes('vocals') ? datas[meta.names.indexOf('vocals')].slice() : null;
  const keyFrom = meta.key === undefined ? backing(meta.names, datas) : null;
  let player;
  try {
    player = await createPlayer(meta.names.map((name, i) => ({ name, data: datas[i], keyed: name !== 'drums' })), RATE);
  } catch {
    S.phase = 'failed';
    S.error = 'This browser could not play the parts. Try another browser, or this one once it is up to date.';
    changed();
    return;
  }
  S.player = player;
  S.song = meta;
  S.phase = 'ready';
  S.time = 0;
  S.playing = false;
  S.volume = {};
  S.muted = new Set();
  S.solo = new Set();
  S.semitones = 0;
  player.on('time', (t, playing) => { S.time = t; S.playing = playing; changed('time'); });
  player.on('ended', () => { S.playing = false; changed('time'); });
  applyGains();
  changed();
  listen(meta, voice, keyFrom);
}

// Hears the tune's range in the voice and the key in the rest, after the song has opened.
async function listen(meta, voice, keyFrom) {
  if (!voice && !keyFrom) return;
  S.listening = true;
  changed('fit');
  const patch = {};
  if (voice) { try { patch.range = await voiceRange(voice, RATE); } catch { patch.range = null; } }
  if (keyFrom) { try { const heard = await hearChords(keyFrom.samples, keyFrom.rate); patch.key = (heard && heard.key) || ''; } catch { patch.key = ''; } }
  S.listening = false;
  Object.assign(meta, patch);
  if (S.song === meta) changed();
  if (meta.kept) updateSplit(meta.id, patch).then(refreshSaved).catch(() => {});
}

async function openSaved(id) {
  if (['reading', 'splitting', 'finishing'].includes(S.phase)) { toast('Wait for the splitting to finish, or stop it, first.'); return; }
  await closeSong();
  S.phase = 'finishing';
  S.name = '';
  changed();
  let got = null;
  try { got = await loadSplit(id); } catch { got = null; }
  if (!got) {
    S.phase = 'failed';
    S.error = 'That song could not be read back from this device.';
    changed();
    return;
  }
  await open({ ...got.meta, kept: true }, got.parts);
}

function wavBlob(data, rate) {
  const n = data.length / 2, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); text(8, 'WAVE');
  text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, n * 4, true);
  const out = new Int16Array(buf, 44, n * 2);
  for (let i = 0; i < n; i++) { out[2 * i] = data[i]; out[2 * i + 1] = data[n + i]; }
  return new Blob([buf], { type: 'audio/wav' });
}

const voiceKept = () => {
  const v = local.get(KEPT_VOICE, null);
  return v && Number.isFinite(v.low) && Number.isFinite(v.high) && v.low < v.high ? v : null;
};
const keyLabel = s => (s > 0 ? 'Up' : 'Down');
const signed = s => (s > 0 ? `+${s}` : s < 0 ? `−${-s}` : '0');

// --- the page ---------------------------------------------------------------------------------------------------

export function mountParts(el, ctx) {
  if (!partsUsable) {
    el.innerHTML = `<div class="page"><div class="empty"><h2>The part player is not available here</h2>
      <p>It needs a browser that can run the splitting model and play sound from a page${inArtifact ? ', and this copy of Chordfolio runs inside another page. Open Chordfolio on its own site to use it' : ''}.</p>
      <p><a class="btn" href="#import">Back to Import</a></p></div></div>`;
    return {};
  }
  // On the plain page the splitter runs on one thread; the same page at ?parts is kept apart from other sites by
  // the service worker, which lets it use several. Go there while nothing is open.
  const params = new URLSearchParams(location.search);
  if (!self.crossOriginIsolated && !params.has('parts') && navigator.serviceWorker && navigator.serviceWorker.controller && S.phase === 'pick' && !S.song) {
    location.replace(`${location.pathname}?parts#parts`);
    el.innerHTML = '<div class="page"><p class="muted">Opening the part player…</p></div>';
    return {};
  }

  el.innerHTML = `<div class="page parts-page">
    <div class="page-head"><h1 class="h1">Part player</h1><span class="pp-tag">Experimental</span></div>
    <p class="pp-lede">Open a recording of a song. Chordfolio splits it into its parts (voice, drums, bass, guitar, piano and everything else) so you can hear any of them alone or leave them out, and plays it in another key at the same speed, to suit your voice. It all happens on this device: the recording goes nowhere.</p>
    <section class="card pp-open" aria-live="polite"></section>
    <section class="card pp-player" hidden></section>
    <section class="card pp-fit" hidden></section>
    <section class="card pp-saved" hidden></section>
  </div>`;
  const $open = el.querySelector('.pp-open');
  const $player = el.querySelector('.pp-player');
  const $fit = el.querySelector('.pp-fit');
  const $saved = el.querySelector('.pp-saved');
  let dragging = false;

  const chooser = (label, primary = true) => `<label class="btn${primary ? ' primary' : ''}"><input type="file" accept="${ACCEPT}" class="sr" data-act="file">${label}</label>`;

  function drawOpen() {
    const p = S.progress || {};
    if (S.phase === 'pick' || S.phase === 'failed') {
      $open.innerHTML = `<h2 class="h2">Open a recording</h2>
        ${S.phase === 'failed' ? `<p class="pp-error" role="alert">${esc(S.error)}</p>` : ''}
        <p class="row-btns">${chooser(S.phase === 'failed' ? 'Choose another recording…' : 'Choose a recording…')}</p>
        <p class="muted small">MP3, M4A, WAV, OGG and most other sound files, up to ${LIMIT / 60} minutes. The first time, the splitting model (${MODEL_SIZE}) is fetched from Hugging Face; after that the browser keeps it. Splitting takes a while: from about the length of the song to a few times that, depending on the device. Keep this page open while it works; you can look at other pages of Chordfolio meanwhile.</p>`;
    } else if (S.phase === 'reading') {
      $open.innerHTML = `<h2 class="h2">${esc(S.name)}</h2><p class="muted">Reading the recording…</p>`;
    } else if (S.phase === 'splitting') {
      $open.innerHTML = `<h2 class="h2">Splitting ${esc(S.name)}</h2>
        <progress class="pp-progress" max="1" value="0"></progress>
        <p class="pp-step muted"></p>
        <p class="row-btns"><button type="button" class="btn" data-act="stop">Stop</button></p>`;
      drawProgress();
    } else if (S.phase === 'finishing') {
      $open.innerHTML = `<h2 class="h2">${esc(S.name || 'Opening')}</h2><p class="muted">${S.name ? 'Keeping the parts on this device…' : 'Reading the parts back…'}</p>`;
    } else if (S.phase === 'ready' && S.song) {
      $open.innerHTML = `<p class="row-btns pp-ready-row"><span class="muted">${S.song.kept ? 'Kept on this device.' : 'Not kept on this device.'}</span>${chooser('Open another recording…', false)}<button type="button" class="btn ghost" data-act="close">Close</button></p>`;
    }
  }

  function drawProgress() {
    if (S.phase !== 'splitting') return;
    const p = S.progress || {};
    const $bar = $open.querySelector('.pp-progress'), $step = $open.querySelector('.pp-step');
    if (!$bar) return;
    let text = 'Starting…', value = 0;
    if (p.stage === 'model') {
      value = p.total ? 0.1 * (p.loaded / p.total) : 0;
      text = `Fetching the splitting model: ${Math.round(p.loaded / MB)} of ${Math.round(p.total / MB)} MB (only the first time).`;
    } else if (p.stage === 'prepare') {
      value = 0.1;
      text = 'Getting the model ready…';
    } else if (p.stage === 'parts') {
      value = 0.1 + 0.9 * (p.of ? p.done / p.of : 0);
      text = `Splitting: ${p.done} of ${p.of} pieces done.`;
      if (p.done > 0 && p.firstAt) {
        const left = ((p.at - p.firstAt) / p.done) * (p.of - p.done) / 1000;
        if (p.done < p.of) text += ` About ${left < 90 ? `${Math.max(1, Math.round(left / 10) * 10)} seconds` : `${Math.round(left / 60)} minutes`} left.`;
      }
    }
    $bar.value = value;
    $step.textContent = text;
  }

  function drawPlayer() {
    const song = S.song;
    $player.hidden = !(S.phase === 'ready' && song);
    if ($player.hidden) { $player.innerHTML = ''; return; }
    const anySolo = S.solo.size > 0;
    const voice = song.names.includes('vocals');
    const mix = !anySolo && !S.muted.size ? 'all' : !anySolo && S.muted.size === 1 && S.muted.has('vocals') ? 'novoice' : anySolo && S.solo.size === 1 && S.solo.has('vocals') ? 'voice' : '';
    const key = song.key ? (S.semitones ? `${song.key} → ${transposeKey(song.key, S.semitones)}` : song.key) : '';
    $player.innerHTML = `<h2 class="h2 pp-title">${esc(song.name)}</h2>
      <p class="muted small">${clock(song.duration)}${song.key ? ` · key of ${esc(song.key)}` : ''}</p>
      <div class="pp-transport">
        <button type="button" class="btn primary pp-play" data-act="play"></button>
        <input type="range" class="pp-seek" min="0" max="${song.duration.toFixed(2)}" step="0.1" value="0" aria-label="Place in the song">
        <span class="pp-time"></span>
      </div>
      ${voice ? `<div class="chips pp-mixes" role="group" aria-label="Quick mixes">
        <button type="button" class="chip" data-mix="all" aria-pressed="${mix === 'all'}">Everything</button>
        <button type="button" class="chip" data-mix="novoice" aria-pressed="${mix === 'novoice'}">Without the voice</button>
        <button type="button" class="chip" data-mix="voice" aria-pressed="${mix === 'voice'}">Voice alone</button>
      </div>` : ''}
      <ul class="pp-parts">${order(song.names).map(n => {
        const on = anySolo ? S.solo.has(n) : !S.muted.has(n);
        const vol = S.volume[n] ?? 1;
        return `<li class="pp-part${on ? '' : ' off'}" data-part="${esc(n)}">
          <span class="pp-name">${esc(LABEL[n] || n)}${song.faint.includes(n) ? ' <small class="muted">nearly silent</small>' : ''}</span>
          <span class="pp-btns">
            <button type="button" class="btn small" data-act="solo" aria-pressed="${S.solo.has(n)}" title="Hear only the parts set to Solo">Solo</button>
            <button type="button" class="btn small" data-act="mute" aria-pressed="${S.muted.has(n)}" title="Leave this part out">Mute</button>
          </span>
          <input type="range" min="0" max="1.5" step="0.05" value="${vol}" data-act="volume" aria-label="${esc(LABEL[n] || n)} volume">
          <button type="button" class="ib pp-save" data-act="save" title="Save this part as a WAV file" aria-label="Save ${esc(LABEL[n] || n)} as a file">⤓</button>
        </li>`;
      }).join('')}</ul>
      <div class="pp-key">
        <span class="tg"><span class="tg-l">Key</span><button type="button" class="ib" data-act="down" aria-label="Down a semitone"${S.semitones <= -12 ? ' disabled' : ''}>−</button><span class="tg-v">${signed(S.semitones)}</span><button type="button" class="ib" data-act="up" aria-label="Up a semitone"${S.semitones >= 12 ? ' disabled' : ''}>+</button></span>
        <span class="pp-keyname">${S.semitones ? `${keyLabel(S.semitones)} ${plural(Math.abs(S.semitones), 'semitone')}` : 'Original key'}${key && S.semitones ? `: ${esc(key)}` : ''}</span>
        ${S.semitones ? '<button type="button" class="btn ghost small" data-act="original">Back to the original</button>' : ''}
      </div>
      <p class="muted small">The drums keep their sound when the key changes; everything else moves together.</p>`;
    drawTime();
  }

  function drawTime() {
    if ($player.hidden || !S.song) return;
    const $play = $player.querySelector('.pp-play'), $seek = $player.querySelector('.pp-seek'), $time = $player.querySelector('.pp-time');
    if (!$play) return;
    $play.textContent = S.playing ? '❚❚ Pause' : '▶ Play';
    $play.setAttribute('aria-label', S.playing ? 'Pause' : 'Play');
    if (!dragging) $seek.value = String(Math.min(S.time, S.song.duration));
    $time.textContent = `${clock(S.time)} / ${clock(S.song.duration)}`;
  }

  function drawFit() {
    const song = S.song;
    $fit.hidden = !(S.phase === 'ready' && song && song.names.includes('vocals'));
    if ($fit.hidden) { $fit.innerHTML = ''; return; }
    const mine = voiceKept();
    const preset = mine ? (VOICES.find(v => v.low === mine.low && v.high === mine.high) || { id: 'own' }).id : '';
    const notes = (sel, top) => {
      let out = '';
      for (let m = 36; m <= 84; m++) out += `<option value="${m}"${m === sel ? ' selected' : ''}>${noteName(m)}</option>`;
      return `<select data-act="${top ? 'high' : 'low'}" aria-label="${top ? 'Highest' : 'Lowest'} note you sing comfortably">${sel ? '' : '<option value="" selected>Choose…</option>'}${out}</select>`;
    };
    let tune = '', advice = '';
    if (S.listening) tune = '<p class="muted">Listening to the voice for the tune’s range…</p>';
    else if (!song.range) tune = '<p class="muted">The voice part has too little clear singing to tell how high and low the tune goes.</p>';
    else {
      tune = `<p>The tune runs from <b>${noteName(song.range.low)}</b> to <b>${noteName(song.range.high)}</b>.</p>`;
      if (mine) {
        const fit = fitToVoice(song.range, mine);
        const keyThen = song.key ? ` (key of ${esc(transposeKey(song.key, fit.semitones))})` : '';
        const octave = fit.octave < 0 ? ', sung an octave lower than the recording' : fit.octave > 0 ? ', sung an octave higher than the recording' : '';
        const where = `it then runs from ${noteName(fit.low)} to ${noteName(fit.high)}${fit.outside ? `, which still goes ${plural(fit.outside, 'semitone')} past your range` : ', inside your range'}`;
        advice = `<p class="pp-advice">${fit.semitones === 0 ? `<b>Keep the original key</b>${keyThen}${octave}: ${where}.` : `<b>${keyLabel(fit.semitones)} ${plural(Math.abs(fit.semitones), 'semitone')}</b>${keyThen}${octave}: ${where}.`}
          ${fit.semitones !== S.semitones ? ` <button type="button" class="btn small" data-act="fit" data-semis="${fit.semitones}">Use it</button>` : ' <span class="muted">(playing now)</span>'}</p>`;
      } else advice = '<p class="muted">Choose your voice, or the lowest and highest notes you sing comfortably, for a suggested key.</p>';
    }
    $fit.innerHTML = `<h2 class="h2">Fit it to your voice</h2>
      <div class="pp-voice">
        <label class="fld"><span>Your voice</span><select data-act="voice">
          ${preset ? '' : '<option value="" selected>Choose…</option>'}
          ${VOICES.map(v => `<option value="${v.id}"${v.id === preset ? ' selected' : ''}>${esc(v.label)} (${noteName(v.low)}–${noteName(v.high)})</option>`).join('')}
          <option value="own"${preset === 'own' ? ' selected' : ''}>My own range</option>
        </select></label>
        <label class="fld"><span>Lowest note</span>${notes(mine ? mine.low : 0, false)}</label>
        <label class="fld"><span>Highest note</span>${notes(mine ? mine.high : 0, true)}</label>
      </div>
      ${tune}${advice}`;
  }

  function drawSaved() {
    const list = S.saved || [];
    $saved.hidden = !list.length;
    if (!list.length) { $saved.innerHTML = ''; return; }
    const total = list.reduce((s, x) => s + (x.bytes || 0), 0);
    $saved.innerHTML = `<h2 class="h2">Kept on this device</h2>
      <ul class="pp-list">${list.map(x => `<li class="pp-item${S.song && S.song.id === x.id ? ' on' : ''}">
        <span class="pp-item-main"><b>${esc(x.name)}</b><span class="muted small">${clock(x.duration)}${x.key ? ` · ${esc(x.key)}` : ''} · ${Math.round(x.bytes / MB)} MB · ${esc(timeAgo(x.created))}</span></span>
        <button type="button" class="btn small" data-open="${esc(x.id)}"${S.song && S.song.id === x.id ? ' disabled' : ''}>Open</button>
        <button type="button" class="ib" data-delete="${esc(x.id)}" aria-label="Delete ${esc(x.name)}" title="Delete">✕</button>
      </li>`).join('')}</ul>
      <p class="muted small">${plural(list.length, 'song')}, ${Math.round(total / MB)} MB in all. A split song takes about 64 MB a minute; delete the ones you are done with.</p>`;
  }

  const draw = what => {
    if (what === 'time') { drawTime(); return; }
    if (what === 'progress') { if ($open.querySelector('.pp-progress')) drawProgress(); else drawOpen(); return; }
    if (what === 'saved') { drawSaved(); return; }
    if (what === 'fit') { drawFit(); return; }
    drawOpen();
    drawPlayer();
    drawFit();
    drawSaved();
  };
  S.watchers.add(draw);
  draw();
  if (S.saved === null) refreshSaved();

  const partOf = t => { const li = t.closest('[data-part]'); return li ? li.dataset.part : null; };

  async function onClick(e) {
    const t = e.target.closest('button, [data-mix]');
    if (!t || !el.contains(t)) return;
    const act = t.dataset.act;
    if (act === 'stop') { if (S.ctl) S.ctl.abort(); return; }
    if (act === 'close') { await closeSong(); S.phase = 'pick'; changed(); return; }
    if (act === 'play' && S.player) { if (S.playing) S.player.pause(); else { S.playing = true; drawTime(); await S.player.play(); } return; }
    if (t.dataset.mix) {
      S.solo.clear();
      S.muted.clear();
      if (t.dataset.mix === 'novoice') S.muted.add('vocals');
      if (t.dataset.mix === 'voice') S.solo.add('vocals');
      applyGains();
      drawPlayer();
      return;
    }
    const part = partOf(t);
    if ((act === 'solo' || act === 'mute') && part) {
      const set = act === 'solo' ? S.solo : S.muted;
      if (set.has(part)) set.delete(part); else set.add(part);
      applyGains();
      drawPlayer();
      return;
    }
    if (act === 'save' && part && S.player) {
      const i = S.song.names.indexOf(part);
      const data = await S.player.copyPart(i);
      if (!data) return;
      try { await saveFile(`${safeFilename(S.song.name)} - ${LABEL[part] || part}.wav`, wavBlob(data, RATE), 'audio/wav'); } catch { toast('The file could not be saved.'); }
      return;
    }
    if (act === 'up' || act === 'down' || act === 'original' || act === 'fit') {
      S.semitones = act === 'original' ? 0 : act === 'fit' ? Number(t.dataset.semis) : Math.max(-12, Math.min(12, S.semitones + (act === 'up' ? 1 : -1)));
      if (S.player) S.player.setKey(S.semitones);
      drawPlayer();
      drawFit();
      return;
    }
    if (t.dataset.open) { openSaved(t.dataset.open); return; }
    if (t.dataset.delete) {
      const x = (S.saved || []).find(s => s.id === t.dataset.delete);
      if (!x || !(await confirmDialog('Delete this split song?', `“${x.name}” and its parts will be removed from this device. The recording itself is not touched.`, 'Delete', true))) return;
      if (S.song && S.song.id === x.id) { await closeSong(); S.phase = 'pick'; changed(); }
      try { await deleteSplit(x.id); } catch { toast('It could not be deleted.'); }
      refreshSaved();
    }
  }

  function onInput(e) {
    const t = e.target;
    if (t.classList.contains('pp-seek') && S.player) {
      S.time = Number(t.value);
      S.player.seek(S.time);
      drawTime();
      return;
    }
    if (t.dataset.act === 'volume') {
      const part = partOf(t);
      if (part) { S.volume[part] = Number(t.value); applyGains(); }
    }
  }

  function onChange(e) {
    const t = e.target;
    if (t.dataset.act === 'file' && t.files && t.files[0]) { start(t.files[0]); t.value = ''; return; }
    if (t.dataset.act === 'voice') {
      const v = VOICES.find(x => x.id === t.value);
      if (v) local.set(KEPT_VOICE, { low: v.low, high: v.high });
      drawFit();
      return;
    }
    if (t.dataset.act === 'low' || t.dataset.act === 'high') {
      const mine = voiceKept() || { low: 48, high: 67 };
      const value = Number(t.value);
      const next = t.dataset.act === 'low' ? { low: value, high: Math.max(mine.high, value + 5) } : { low: Math.min(mine.low, value - 5), high: value };
      local.set(KEPT_VOICE, next);
      drawFit();
    }
  }

  const dragOn = e => { if (e.target.classList && e.target.classList.contains('pp-seek')) dragging = true; };
  const dragOff = () => { dragging = false; };
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('pointerdown', dragOn);
  window.addEventListener('pointerup', dragOff);
  return {
    destroy() {
      S.watchers.delete(draw);
      el.removeEventListener('click', onClick);
      el.removeEventListener('input', onInput);
      el.removeEventListener('change', onChange);
      el.removeEventListener('pointerdown', dragOn);
      window.removeEventListener('pointerup', dragOff);
    },
  };
}

// --- the bar on other pages ----------------------------------------------------------------------------------

let bar = null;
let barRoute = '';

let barState = '';

function drawBar(what = 'all') {
  if (!bar) return;
  const busy = ['reading', 'splitting', 'finishing'].includes(S.phase);
  const show = barRoute !== 'parts' && (busy || (S.phase === 'ready' && S.song));
  bar.hidden = !show;
  document.body.classList.toggle('with-parts-bar', !!show); // room at the foot of the page for the bar
  if (!show) { barState = ''; return; }
  const state = busy ? 'busy' : `${S.playing}/${S.semitones}/${S.song.id}`;
  if (what === 'time' && state === barState) {
    const $t = bar.querySelector('.pb-time');
    if ($t && !busy) $t.textContent = `${clock(S.time)} / ${clock(S.song.duration)}`;
    return;
  }
  barState = state;
  if (busy) {
    const p = S.progress || {};
    const where = S.phase === 'splitting' && p.stage === 'parts' ? `${p.done} of ${p.of}` : '…';
    bar.innerHTML = `<a class="pb-main" href="#parts"><span class="pb-name">Splitting ${esc(S.name)}</span><span class="pb-time">${where}</span></a>`;
  } else {
    bar.innerHTML = `<button type="button" class="pb-play" data-act="play" aria-label="${S.playing ? 'Pause' : 'Play'}">${S.playing ? '❚❚' : '▶'}</button>
      <a class="pb-main" href="#parts"><span class="pb-name">${esc(S.song.name)}${S.semitones ? ` <small>${signed(S.semitones)}</small>` : ''}</span><span class="pb-time">${clock(S.time)} / ${clock(S.song.duration)}</span></a>`;
  }
}

export function mountPartsBar() {
  if (bar || !partsUsable) return;
  bar = document.createElement('div');
  bar.className = 'parts-bar';
  bar.hidden = true;
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Part player');
  document.body.append(bar);
  bar.addEventListener('click', async e => {
    const t = e.target.closest('[data-act=play]');
    if (!t || !S.player) return;
    if (S.playing) S.player.pause(); else { S.playing = true; drawBar(); await S.player.play(); }
  });
  S.watchers.add(what => { if (what !== 'saved' && what !== 'fit') drawBar(what); });
}

export function partsRoute(name) {
  barRoute = name;
  drawBar();
}
