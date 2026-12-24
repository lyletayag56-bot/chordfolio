// The part player: a recording split into its parts (voice, drums, bass, guitar, piano and the rest), each to hear
// alone, quieter or not at all, the whole in another key or slower, a part of it over and over, with its chords and
// words moving along, and a key suggested for the singer's own range. What it is doing lives here, outside the page, so
// it carries on (and keeps playing) while other pages are open; a small bar at the foot of those pages shows it.
import { esc, local, safeFilename, plural, timeAgo } from '../util.js';
import { toast, confirmDialog } from '../ui.js';
import { saveFile, inArtifact } from '../platform.js';
import { partsAvailable, splitFiles, RATE } from '../parts.js';
import { createPlayer, playerAvailable, saveMix } from '../keyshift.js';
import { voiceRange, fitToVoice, noteName, VOICES } from '../voice.js';
import { hearSong, changeFeel } from '../ears.js';
import { graphics, forgetWords, wordsAvailable } from '../words.js';
import { transposeKey } from '../music.js';
import { clock, titleFromFile, chartParts, wordsForChart, songFrom } from '../hearchart.js';
import { takeApart, decodeStereo, voiceOf, allOf, splitProgress, timedProgress, LIMIT, ACCEPT } from '../recording.js';
import { sizeOf } from '../runtime.js';
import { listSplits, loadSplit, loadPart, deleteSplit, updateSplit, keepPending, takePending } from '../partstore.js';
import { mountFollow, barsAround } from './follow.js';
import { askForWords, findWords, foundNote, failedNote } from './wordsfind.js';

const LABEL = { vocals: 'Voice', drums: 'Drums', bass: 'Bass', guitar: 'Guitar', piano: 'Piano', other: 'Everything else' };
const ORDER = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];
const SPEEDS = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.25];
const KEPT_VOICE = 'chordfolio.voice', KEPT_CLICK = 'chordfolio.click';
const MB = 1e6; // megabytes as the sizes in the text are given

export const partsUsable = partsAvailable && playerAvailable && !inArtifact;

// What the part player is doing, kept across pages.
const S = {
  phase: 'pick', // pick | reading | splitting | finishing | ready | failed
  name: '',
  progress: null,
  ctl: null,
  song: null, // the open song's record, as kept: { id, name, duration, created, names, faint, bytes, range, key, heard, words, songId, kept }
  player: null,
  time: 0,
  playing: false,
  volume: {},
  muted: new Set(),
  solo: new Set(),
  semitones: 0,
  speed: 1,
  loop: null, // { from, to } in seconds, with the `part` of the chart it is, if it is one
  mark: null, // where a loop set by hand is to begin
  click: { on: false, count: false, ...(local.get(KEPT_CLICK, null) || {}) },
  finding: null, // while the words are being found: { text, value, stop }
  saving: null, // while a mix is being saved: how far, 0 to 1
  job: null, // what the listening card is busy with, for the bar: { text, where, href }
  error: '',
  saved: null,
  away: false, // the player's own Play button is out of sight on its page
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
  if (S.finding) S.finding.stop();
  Object.assign(S, { player: null, song: null, playing: false, time: 0, loop: null, mark: null, finding: null });
  if (p) await p.close();
}

const busyPhase = () => ['reading', 'splitting', 'finishing'].includes(S.phase);

// Splits a recording and opens it. from: { file } or { sound }; more: what is known of it already (chords, words).
async function start(from, name, more = {}) {
  if (busyPhase()) return;
  await closeSong();
  S.name = name || 'Recording';
  S.phase = 'reading';
  S.error = '';
  changed();
  let sound;
  try { sound = await decodeStereo(from); } catch {
    S.phase = 'failed';
    S.error = 'That file could not be read as sound. Try an MP3, M4A, WAV or OGG file.';
    changed();
    return;
  }
  if (sound.cut) toast(`Only the first ${LIMIT / 60} minutes are split.`);
  S.phase = 'splitting';
  S.progress = { stage: 'start' };
  S.ctl = new AbortController();
  changed();
  let got;
  try {
    got = await takeApart(S.name, sound, { signal: S.ctl.signal, more, onProgress: p => { S.progress = timedProgress(S.progress, p); if (p.stage === 'parts' && p.done === p.of) { S.phase = 'finishing'; changed(); } else changed('progress'); } });
  } catch (err) {
    S.ctl = null;
    if (err && err.code === 'stopped') { S.phase = 'pick'; changed(); return; }
    S.phase = 'failed';
    S.error = messageFor(err);
    changed();
    return;
  }
  S.ctl = null;
  if (!got.meta.kept) toast('There was not room to keep this song on the device; it stays open until you close it.', { ms: 6000 });
  await open(got.meta, got.datas);
  refreshSaved();
}

// Opens a split song in the player; datas (one Int16Array a part) are handed over to it.
async function open(meta, datas) {
  // The tune's range, the beat, the chords and the key are heard once, after a song is first opened, and kept with it.
  const voice = meta.range === undefined && meta.names.includes('vocals') ? datas[meta.names.indexOf('vocals')].slice() : null;
  const all = meta.heard === undefined ? allOf(meta, datas) : null;
  let player;
  try {
    player = await createPlayer(meta.names.map((name, i) => ({ name, data: datas[i], keyed: name !== 'drums' })), RATE);
  } catch {
    S.phase = 'failed';
    S.error = 'This browser could not play the parts. Try another browser, or this one once it is up to date.';
    changed();
    return;
  }
  Object.assign(S, { player, song: meta, phase: 'ready', time: 0, playing: false, volume: {}, muted: new Set(), solo: new Set(), semitones: 0, speed: 1, loop: null, mark: null, finding: null, saving: null });
  player.on('time', (t, playing) => { S.time = t; S.playing = playing; changed('time'); });
  player.on('ended', () => { S.playing = false; changed('time'); });
  applyGains();
  applyBeats();
  changed();
  listen(meta, voice, all);
}

// The song's beats, for the click.
function applyBeats() {
  const h = S.song && S.song.heard;
  if (!S.player || !h) return;
  S.player.setBeats(h.beats, h.places.map(p => p === 0));
  S.player.setClick(S.click.on ? 0.35 : 0);
}

const remember = (meta, patch) => { Object.assign(meta, patch); if (meta.kept) updateSplit(meta.id, patch).then(refreshSaved).catch(() => {}); };

// Hears the tune's range in the voice, and the beat, the key and the chords, after the song has opened.
async function listen(meta, voice, all) {
  if (!voice && !all) return;
  S.listening = true;
  changed('fit');
  const patch = {};
  if (voice) { try { patch.range = await voiceRange(voice, RATE); } catch { patch.range = null; } }
  if (all) {
    Object.assign(patch, { heard: null, key: '' });
    try { const h = await hearSong(all); if (h) { const { scores, ...heard } = h; Object.assign(patch, { heard, key: h.key }); } } catch { /* then without chords */ }
  }
  S.listening = false;
  remember(meta, patch);
  if (S.song === meta) { applyBeats(); changed(); }
}

async function openSaved(id, more = null) {
  if (busyPhase()) { toast('Wait for the splitting to finish, or stop it, first.'); return; }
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
  await open({ ...got.meta, ...(more || {}), kept: true }, got.parts);
}

// From the listening card: a recording it has listened to, to practise with. { take, split, title, heard, words }.
export async function practise({ take, split, title, heard, words }, ctx) {
  const { scores, ...plain } = heard, more = { name: title || 'Recording', heard: plain, words, key: heard.key };
  if (split && split.meta.kept) { ctx.navigate('parts'); await openSaved(split.meta.id, more); return; }
  if (split && split.datas) { const datas = split.datas; split.datas = null; ctx.navigate('parts'); await closeSong(); await open({ ...split.meta, ...more }, datas); return; }
  // splitting is slow on a page that is not kept apart from other sites: open it again the other way first
  if (!self.crossOriginIsolated && navigator.serviceWorker && navigator.serviceWorker.controller && !new URLSearchParams(location.search).has('parts') && !(await graphics())) {
    try {
      await keepPending({ kind: 'practise', take: take.file ? { file: take.file } : { sound: take.sound }, title, more });
      location.replace(`${location.pathname}?parts#parts`);
      return;
    } catch { /* then as it is */ }
  }
  ctx.navigate('parts');
  await start(take, title, more);
}

// The split recording a song of the library came from, where one is kept on this device: its id, or ''.
export async function recordingOf(songId) {
  if (!partsUsable) return '';
  const kept = (await listSplits().catch(() => [])).find(s => s.songId === songId);
  return kept ? kept.id : '';
}
export function openRecording(id, ctx) {
  ctx.navigate('parts');
  if (!S.song || S.song.id !== id) openSaved(id);
}

// How the beat is counted, with buttons for when that is half or twice the pace it is felt at.
export const paceHtml = (heard, busy = false) => `<span class="tg" role="group" aria-label="How the beat is counted"><span class="tg-l">Beat</span><button type="button" class="ib" data-act="half" title="Count it half as fast" aria-label="Count it half as fast"${busy || heard.tempo < 60 ? ' disabled' : ''}>½×</button><span class="tg-v">${heard.tempo}</span><button type="button" class="ib" data-act="double" title="Count it twice as fast" aria-label="Count it twice as fast"${busy || heard.tempo > 160 ? ' disabled' : ''}>2×</button></span>`;

// Plays on, counted in with one bar of clicks when that is asked for.
async function playNow() {
  const h = S.song.heard, count = h && S.click.count;
  S.playing = true;
  changed('time');
  await S.player.play(count ? { count: h.meter, every: 60 / h.tempo / S.speed } : {});
}

// Five seconds back, but not out of a loop.
function goBack() {
  S.time = Math.max(S.loop && S.time >= S.loop.from ? S.loop.from : 0, S.time - 5);
  S.player.seek(S.time);
  changed('time');
}

// The words of the open song, found in its voice.
async function addWords(ctx) {
  const meta = S.song;
  if (!meta || S.finding) return;
  const job = await askForWords(ctx, { separated: true, change: !!meta.words });
  if (!job || S.song !== meta || !meta.heard) return;
  const stopper = new AbortController();
  S.finding = { text: 'Getting ready…', value: 0, stop: () => stopper.abort() };
  changed('follow');
  try {
    const i = meta.names.indexOf('vocals'), data = meta.kept ? await loadPart(meta.id, 'vocals') : await S.player.copyPart(i);
    const found = await findWords(job, voiceOf({ names: ['vocals'] }, [data]), { signal: stopper.signal, onProgress: (text, value) => { if (S.finding) { S.finding.text = text; S.finding.value = value; changed('finding'); } } });
    if (found) remember(meta, { words: found });
    toast(foundNote(job, found));
  } catch (err) { if (!err || err.code !== 'stopped') toast(failedNote(), { ms: 6000 }); }
  forgetWords();
  S.finding = null;
  changed('follow');
}

// The mix as it plays now (volumes, key, speed; the loop alone, if one is set), as a file.
async function saveNow() {
  const meta = S.song;
  if (!meta || S.saving !== null) return;
  S.saving = 0;
  changed();
  try {
    const wanted = gains(), names = meta.names.filter((_, i) => wanted[i] > 0), datas = [];
    if (!names.length) throw new Error('silent');
    for (const n of names) datas.push(meta.kept ? await loadPart(meta.id, n) : await S.player.copyPart(meta.names.indexOf(n)));
    const { semitones, speed, loop } = S;
    const out = await saveMix(names.map((n, i) => ({ data: datas[i], keyed: n !== 'drums' })), RATE, { gains: names.map(n => wanted[meta.names.indexOf(n)]), semitones, speed, ...(loop || {}), onProgress: v => { S.saving = v; changed('saving'); } });
    const notes = [names.length === meta.names.length ? '' : names.length === 1 ? LABEL[names[0]].toLowerCase() : !names.includes('vocals') && names.length === meta.names.length - 1 ? 'no voice' : 'mix', semitones ? `key ${signed(semitones).replace('−', '-')}` : '', speed !== 1 ? `${Math.round(speed * 100)} percent speed` : '', loop ? `${clock(loop.from)} to ${clock(loop.to)}`.replace(/:/g, '.') : ''].filter(Boolean);
    await saveFile(`${safeFilename(meta.name)}${notes.length ? ` (${notes.join(', ')})` : ''}.wav`, wavFile(out, RATE), 'audio/wav');
  } catch (err) { toast(err && err.message === 'silent' ? 'Every part is muted: there is nothing to save.' : 'The mix could not be saved.'); }
  S.saving = null;
  changed();
}

// Sound from left and right in turn, as a WAV file.
function wavFile(out, rate) {
  const buf = new ArrayBuffer(44), v = new DataView(buf), bytes = out.byteLength;
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); text(8, 'WAVE');
  text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, bytes, true);
  return new Blob([buf, out], { type: 'audio/wav' });
}
function wavBlob(data, rate) {
  const n = data.length / 2, out = new Int16Array(data.length);
  for (let i = 0; i < n; i++) { out[2 * i] = data[i]; out[2 * i + 1] = data[n + i]; }
  return wavFile(out, rate);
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
    <p class="pp-lede">Open a recording of a song. Chordfolio splits it into its parts (voice, drums, bass, guitar, piano and everything else) so you can hear any of them alone or leave them out, change its key to suit your voice, slow it down, and go over one part again and again with its chords moving along. It all happens on this device: the recording goes nowhere.</p>
    <section class="card pp-open" aria-live="polite"></section>
    <section class="card pp-player" hidden></section>
    <section class="card pp-follow" hidden></section>
    <section class="card pp-fit" hidden></section>
    <section class="card pp-saved" hidden></section>
  </div>`;
  const $open = el.querySelector('.pp-open');
  const $player = el.querySelector('.pp-player');
  const $follow = el.querySelector('.pp-follow');
  const $fit = el.querySelector('.pp-fit');
  const $saved = el.querySelector('.pp-saved');
  // when Play has been scrolled out of sight, down at the chart, the small bar shows here as well
  const seen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(all => { const away = !all[all.length - 1].isIntersecting; if (away !== S.away) { S.away = away; drawBar(); } });
  let dragging = false;
  let follow = null; // the moving chart, while there is one: { time, loop, parts }
  let splitSize = '';
  graphics().then(gpu => { splitSize = `about ${Math.round(sizeOf(splitFiles(gpu ? 'webgpu' : 'wasm')) / MB)} MB`; if (S.phase === 'pick' || S.phase === 'failed') drawOpen(); });

  const chooser = (label, primary = true) => `<label class="btn${primary ? ' primary' : ''}"><input type="file" accept="${ACCEPT}" class="sr" data-act="file">${label}</label>`;

  function drawOpen() {
    if (S.phase === 'pick' || S.phase === 'failed') {
      $open.innerHTML = `<h2 class="h2">Open a recording</h2>
        ${S.phase === 'failed' ? `<p class="pp-error" role="alert">${esc(S.error)}</p>` : ''}
        <p class="row-btns">${chooser(S.phase === 'failed' ? 'Choose another recording…' : 'Choose a recording…')}</p>
        <p class="muted small">MP3, M4A, WAV, OGG and most other sound files, up to ${LIMIT / 60} minutes. The first time, the splitting model${splitSize ? ` (${splitSize})` : ''} is fetched; after that the browser keeps it. Splitting takes anything from a minute to a few times the length of the song, depending on the device. Keep this page open while it works; you can look at other pages of Chordfolio meanwhile.</p>`;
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
    const $bar = $open.querySelector('.pp-progress'), $step = $open.querySelector('.pp-step');
    if (S.phase !== 'splitting' || !$bar) return;
    const { text, value } = splitProgress(S.progress || {});
    $bar.value = value;
    $step.textContent = text;
  }

  function drawPlayer() {
    const song = S.song;
    $player.hidden = !(S.phase === 'ready' && song);
    if (seen) seen.disconnect();
    if ($player.hidden) { $player.innerHTML = ''; if (S.away) { S.away = false; drawBar(); } return; }
    const anySolo = S.solo.size > 0;
    const voice = song.names.includes('vocals');
    const mix = !anySolo && !S.muted.size ? 'all' : !anySolo && S.muted.size === 1 && S.muted.has('vocals') ? 'novoice' : anySolo && S.solo.size === 1 && S.solo.has('vocals') ? 'voice' : '';
    const key = song.key ? (S.semitones ? `${song.key} → ${transposeKey(song.key, S.semitones)}` : song.key) : '';
    $player.innerHTML = `<h2 class="h2 pp-title">${esc(song.name)}</h2>
      <p class="muted small">${clock(song.duration)}${song.key ? ` · key of ${esc(song.key)}` : ''}</p>
      <div class="pp-transport">
        <button type="button" class="btn primary pp-play" data-act="play"></button>
        <button type="button" class="btn" data-act="back" title="Back five seconds" aria-label="Back five seconds">−5 s</button>
        <span class="pp-line"><input type="range" class="pp-seek" min="0" max="${song.duration.toFixed(2)}" step="0.1" value="0" aria-label="Place in the song"><i class="pp-loopmark" hidden></i></span>
        <span class="pp-time"></span>
      </div>
      <div class="pp-ways">
        <span class="tg"><span class="tg-l">Speed</span><button type="button" class="ib" data-act="slower" aria-label="Slower"${S.speed <= SPEEDS[0] ? ' disabled' : ''}>−</button><span class="tg-v">${Math.round(S.speed * 100)}%</span><button type="button" class="ib" data-act="faster" aria-label="Faster"${S.speed >= SPEEDS[SPEEDS.length - 1] ? ' disabled' : ''}>+</button></span>
        ${S.loop ? `<button type="button" class="btn small on" data-act="unloop" aria-pressed="true">Looping ${clock(S.loop.from)}–${clock(S.loop.to)} ✕</button>`
    : S.mark !== null ? `<button type="button" class="btn small primary" data-act="loop-to">Loop from ${clock(S.mark)} to here</button><button type="button" class="btn small ghost" data-act="unloop">Cancel</button>`
      : '<button type="button" class="btn small" data-act="loop-from">Loop from here…</button>'}
        ${song.heard ? `<label class="check"><input type="checkbox" data-act="click"${S.click.on ? ' checked' : ''}> Click on the beat</label><label class="check"><input type="checkbox" data-act="count"${S.click.count ? ' checked' : ''}> Count in</label>` : ''}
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
      <p class="row-btns pp-savemix"><button type="button" class="btn" data-act="save-mix"${S.saving !== null ? ' disabled' : ''}>${S.saving !== null ? `Saving… ${Math.round(100 * S.saving)}%` : `Save this mix${S.loop ? ' (the loop)' : ''}`}</button><span class="muted small">A WAV file of what you hear now: the volumes, the key and the speed.</span></p>`;
    if (seen) seen.observe($player.querySelector('.pp-transport'));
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
    const $mark = $player.querySelector('.pp-loopmark'), from = S.loop ? S.loop.from : S.mark, to = S.loop ? S.loop.to : S.time;
    $mark.hidden = from === null || from === undefined;
    if (!$mark.hidden) { $mark.style.left = `${(100 * from) / S.song.duration}%`; $mark.style.width = `${Math.max(0.6, (100 * (to - from)) / S.song.duration)}%`; }
  }

  // The chords, and the words when there are any, moving along with the song.
  function drawFollow() {
    const song = S.song;
    follow = null;
    $follow.hidden = !(S.phase === 'ready' && song);
    if ($follow.hidden) { $follow.innerHTML = ''; return; }
    if (!song.heard) {
      $follow.innerHTML = `<h2 class="h2">Follow along</h2><p class="muted">${S.listening ? 'Hearing the beat and the chords…' : 'No chords could be heard in this recording.'}</p>`;
      return;
    }
    const parts = chartParts(song.heard, wordsForChart(song.heard, song.words)), voice = song.names.includes('vocals') && !song.faint.includes('vocals');
    $follow.innerHTML = `<h2 class="h2">Follow along</h2>
      <div class="fw"></div>
      ${S.finding ? `<p class="find-status busy pp-finding">${esc(S.finding.text)}</p><progress class="hear-bar" max="1" value="${S.finding.value}"></progress><p class="row-btns"><button type="button" class="btn small" data-act="stop-words">Stop</button></p>` : `<p class="row-btns">
        ${wordsAvailable && voice ? `<button type="button" class="btn small" data-act="words">${song.words ? 'Change the words…' : 'Add the words…'}</button>` : ''}
        ${paceHtml(song.heard)}
        ${song.songId && ctx.store.song(song.songId) ? `<a class="btn small" href="#song-${esc(song.songId)}">Open its chart</a>` : '<button type="button" class="btn small" data-act="to-songs">Add to my songs</button>'}
      </p>`}
      <p class="muted small">Press a line to play from there. The chart moves with the key.</p>`;
    follow = mountFollow($follow.querySelector('.fw'), {
      parts, heard: song.heard, semitones: S.semitones, prefs: ctx.store.prefs(),
      on: { seek: t => { S.time = t; S.player.seek(t); drawTime(); follow.time(t); }, loop: i => setLoop(i === null ? null : { ...loopOf(parts, i), part: i }, true) },
    });
    follow.loop(S.loop && S.loop.part !== undefined ? S.loop.part : null);
    follow.time(S.time);
  }
  // A part of the chart as a loop: its whole bars, from a bar line at or before its first word.
  const loopOf = (parts, i) => { const p = parts[i], next = parts[i + 1], [from, to] = barsAround(S.song.heard, p.start, next ? Math.min(next.start, Math.max(p.end, next.start - 0.3)) : p.end); return { from, to }; };
  function setLoop(loop, jump = false) {
    S.loop = loop;
    S.mark = null;
    S.player.setLoop(loop ? loop.from : 0, loop ? loop.to : 0);
    if (loop && (jump || S.time < loop.from || S.time > loop.to)) { S.time = loop.from; S.player.seek(loop.from); }
    drawPlayer();
    if (follow) follow.loop(loop && loop.part !== undefined ? loop.part : null);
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
    if (what === 'time') { drawTime(); if (follow) follow.time(S.time); return; }
    if (what === 'progress') { if ($open.querySelector('.pp-progress')) drawProgress(); else drawOpen(); return; }
    if (what === 'job') return;
    if (what === 'follow') { drawFollow(); return; }
    if (what === 'finding') {
      const $s = $follow.querySelector('.pp-finding'), $b = $follow.querySelector('.hear-bar');
      if ($s && S.finding) { $s.textContent = S.finding.text; $b.value = S.finding.value; }
      return;
    }
    if (what === 'saving') { const $b = $player.querySelector('[data-act=save-mix]'); if ($b && S.saving !== null) $b.textContent = `Saving… ${Math.round(100 * S.saving)}%`; return; }
    if (what === 'saved') { drawSaved(); return; }
    if (what === 'fit') { drawFit(); return; }
    drawOpen();
    drawPlayer();
    drawFollow();
    drawFit();
    drawSaved();
  };
  S.watchers.add(draw);
  draw();
  if (S.saved === null) refreshSaved();
  if (S.phase === 'pick') takePending('practise').then(kept => { if (kept && S.phase === 'pick') start(kept.take, kept.title, kept.more); }).catch(() => {});

  const partOf = t => { const li = t.closest('[data-part]'); return li ? li.dataset.part : null; };

  async function onClick(e) {
    const t = e.target.closest('button, [data-mix]');
    if (!t || !el.contains(t)) return;
    const act = t.dataset.act;
    if (act === 'stop') { if (S.ctl) S.ctl.abort(); return; }
    if (act === 'close') { await closeSong(); S.phase = 'pick'; changed(); return; }
    if (act === 'stop-words') { if (S.finding) S.finding.stop(); return; }
    if (act === 'words') { addWords(ctx); return; }
    if (act === 'half' || act === 'double') {
      const heard = changeFeel(S.song.heard, act);
      if (!heard) return;
      remember(S.song, { heard });
      applyBeats();
      if (S.loop) setLoop(null);
      drawFollow();
      return;
    }
    if (act === 'to-songs') {
      const { heard, words, name } = S.song, id = ctx.store.saveSong({ ...songFrom(heard, { title: name, ...wordsForChart(heard, words) }), id: null });
      remember(S.song, { songId: id });
      drawFollow();
      toast(`Added “${name}” to your songs`, { action: 'Open', onAction: () => ctx.navigate('song-' + id) });
      return;
    }
    if (act === 'play' && S.player) { if (S.playing) S.player.pause(); else await playNow(); return; }
    if (act === 'back' && S.player) { goBack(); return; }
    if ((act === 'slower' || act === 'faster') && S.player) {
      const i = SPEEDS.indexOf(S.speed) + (act === 'faster' ? 1 : -1);
      if (SPEEDS[i]) { S.speed = SPEEDS[i]; S.player.setSpeed(S.speed); drawPlayer(); }
      return;
    }
    if (act === 'loop-from') { S.mark = S.time; drawPlayer(); return; }
    if (act === 'loop-to') { if (S.time - S.mark > 0.5) setLoop({ from: S.mark, to: S.time }); else toast('Let it play on a little, then press again where the loop should end.'); return; }
    if (act === 'unloop') { setLoop(null); return; }
    if (act === 'save-mix') { saveNow(); return; }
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
      drawFollow();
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
    if (t.dataset.act === 'file' && t.files && t.files[0]) { const f = t.files[0]; start({ file: f }, titleFromFile(f.name)); t.value = ''; return; }
    if (t.dataset.act === 'click' || t.dataset.act === 'count') {
      S.click[t.dataset.act === 'click' ? 'on' : 'count'] = t.checked;
      local.set(KEPT_CLICK, S.click);
      applyBeats();
      return;
    }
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

  // a keyboard, or a pedal that sends these keys: hands stay on the instrument
  const onKey = e => {
    if (S.phase !== 'ready' || !S.player || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, textarea, button, a, [role=button], dialog') || document.querySelector('dialog[open]')) return;
    if (e.key === ' ') { e.preventDefault(); if (S.playing) S.player.pause(); else playNow(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); goBack(); }
  };
  const dragOn = e => { if (e.target.classList && e.target.classList.contains('pp-seek')) dragging = true; };
  const dragOff = () => { dragging = false; };
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('pointerdown', dragOn);
  window.addEventListener('pointerup', dragOff);
  document.addEventListener('keydown', onKey);
  return {
    destroy() {
      S.watchers.delete(draw);
      if (seen) seen.disconnect();
      S.away = false;
      el.removeEventListener('click', onClick);
      el.removeEventListener('input', onInput);
      el.removeEventListener('change', onChange);
      el.removeEventListener('pointerdown', dragOn);
      window.removeEventListener('pointerup', dragOff);
      document.removeEventListener('keydown', onKey);
    },
  };
}

// --- the bar on other pages ----------------------------------------------------------------------------------

let bar = null;
let barRoute = '';

let barState = '';

// What another page is busy with, shown in the same bar: { text, where, href }, or null.
export function setJob(job) { S.job = job; drawBar('job'); }

function drawBar(what = 'all') {
  if (!bar) return;
  const busy = busyPhase(), job = !busy && S.job && barRoute !== 'import' ? S.job : null;
  const here = barRoute === 'parts', show = job || (busy ? !here : S.phase === 'ready' && S.song && (!here || S.away));
  bar.hidden = !show;
  document.body.classList.toggle('with-parts-bar', !!show); // room at the foot of the page for the bar
  if (!show) { barState = ''; return; }
  const state = job ? 'job' : busy ? 'busy' : `${S.playing}/${S.semitones}/${S.speed}/${S.song.id}`;
  if (state === barState && (what === 'time' || what === 'job')) {
    const $t = bar.querySelector('.pb-time');
    if ($t && !busy) $t.textContent = job ? job.where : `${clock(S.time)} / ${clock(S.song.duration)}`;
    return;
  }
  barState = state;
  if (job || busy) {
    const p = S.progress || {}, where = job ? job.where : S.phase === 'splitting' && p.stage === 'parts' ? `${p.done} of ${p.of}` : '…';
    bar.innerHTML = `<a class="pb-main" href="${job ? job.href : '#parts'}"><span class="pb-name">${job ? esc(job.text) : `Splitting ${esc(S.name)}`}</span><span class="pb-time">${where}</span></a>`;
  } else {
    const ways = [S.semitones ? signed(S.semitones) : '', S.speed !== 1 ? `${Math.round(S.speed * 100)}%` : ''].filter(Boolean).join(' · ');
    bar.innerHTML = `<button type="button" class="pb-play" data-act="play" aria-label="${S.playing ? 'Pause' : 'Play'}">${S.playing ? '❚❚' : '▶'}</button>
      <button type="button" class="pb-back" data-act="back" aria-label="Back five seconds">−5 s</button>
      <a class="pb-main" href="#parts"><span class="pb-name">${esc(S.song.name)}${ways ? ` <small>${ways}</small>` : ''}</span><span class="pb-time">${clock(S.time)} / ${clock(S.song.duration)}</span></a>`;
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
    if (barRoute === 'parts' && e.target.closest('.pb-main')) { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const t = e.target.closest('[data-act]');
    if (!t || !S.player) return;
    if (t.dataset.act === 'back') { goBack(); return; }
    if (S.playing) S.player.pause(); else await playNow();
  });
  S.watchers.add(what => { if (!['saved', 'fit', 'follow', 'finding', 'saving'].includes(what)) drawBar(what); });
}

export function partsRoute(name) {
  barRoute = name;
  drawBar();
}
