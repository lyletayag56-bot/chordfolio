// A song from a recording: choose a sound file, or let the app listen to a song as it plays (through the microphone,
// or straight from a browser tab on a computer). It hears the beat, the key and the chords, then, if asked, takes the
// singer's voice out of the music and hears the words in it, or lines up words that are given. All of it on the
// device. What it is doing lives here, outside the page, so it carries on while other pages are open.
// A pasted YouTube link cannot be turned into sound, so it leads to listening instead.
import { esc } from '../util.js';
import { chordNow } from '../hear.js';
import { hearSong, changeFeel } from '../ears.js';
import { decimator } from '../sound.js';
import { songFrom, wordsForChart, simplify, titleFromFile, clock } from '../hearchart.js';
import { forgetWords, wordsAvailable, graphics } from '../words.js';
import { decodeMono, decodeStereo, takeApart, voiceOf, splitProgress, timedProgress, LIMIT, ACCEPT } from '../recording.js';
import { partsAvailable } from '../parts.js';
import { updateSplit, keepPending, takePending } from '../partstore.js';
import { chartHtml, display, chordMapper } from '../render.js';
import { toast } from '../ui.js';
import { inArtifact } from '../platform.js';
import { askForWords, findWords, foundNote, failedNote } from './wordsfind.js';
import { practise, partsUsable, setJob, paceHtml } from './parts.js';

const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
const AudioCtx = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
const canDecode = !!AudioCtx;
const canMic = !inArtifact && !!AudioCtx && !!media && !!media.getUserMedia;
// phones offer no way to hear another tab
const canTab = !inArtifact && !!AudioCtx && !!media && !!media.getDisplayMedia && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
const canWords = wordsAvailable && partsAvailable;

// Sits in the sound's path and passes on what goes by, a little at a time: both channels, one after the other.
const TAP = `registerProcessor('chordfolio-tap', class extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch[0]) {
      const n = ch[0].length, out = new Float32Array(2 * n);
      out.set(ch[0]);
      out.set(ch[1] || ch[0], n);
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
});`;

// What the listening is doing, kept across pages.
const H = {
  step: 'idle', // idle, busy, live, result, words
  take: null, // the song in hand: { file } or { sound }, with { samples, rate, cut } for listening
  heard: null,
  words: null, // { phrases } as heard, or { placed, lines } for words that were given
  split: null, // once it has been taken apart: { meta, voice }
  title: '',
  artist: '',
  plain: false, // majors and minors only
  note: '', // html under the buttons while idle
  progress: { text: '', value: 0 },
  live: null,
  stop: null,
  watchers: new Set(),
};
const changed = what => H.watchers.forEach(f => f(what));
const problem = text => `<p class="find-status bad">${text}</p>`;

function progress(text, value) {
  H.progress = { text, value };
  setJob(H.step === 'busy' || H.step === 'words' ? { text: H.title ? `Listening to ${H.title}` : 'Listening', where: `${Math.round(100 * value)}%`, href: '#import' } : null);
  changed('progress');
}
function go(step) {
  H.step = step;
  if (step !== 'busy' && step !== 'words') setJob(null);
  changed();
}
function idle(note = '') {
  Object.assign(H, { note, take: null, heard: null, words: null, split: null, title: '', artist: '', plain: false, stop: null });
  forgetWords();
  go('idle');
}

// The song as it stands: what was heard, with the words if there are any, for the library.
export function currentSong() {
  const heard = H.plain ? simplify(H.heard) : H.heard;
  return songFrom(heard, { title: H.title, artist: H.artist, ...wordsForChart(heard, H.words) });
}

const SAY = { files: 'Getting ready to listen…', beat: 'Finding the beat and the bars…', chords: 'Hearing the chords…' };
const share = p => (p.stage === 'files' ? 0.15 * p.done : p.stage === 'beat' ? 0.15 + 0.6 * p.done : 0.75 + 0.25 * p.done);

async function work(take, name) {
  Object.assign(H, { take, title: name, artist: '', heard: null, words: null, split: null, plain: false });
  const stopper = new AbortController();
  H.stop = () => stopper.abort();
  go('busy');
  progress(SAY.files, 0);
  let result = null;
  try {
    result = await hearSong(take, { signal: stopper.signal, onProgress: p => progress(p.stage === 'files' && p.bytes > 2e6 ? `Fetching what it listens with: ${Math.round(p.bytes / 1e6)} of ${Math.round(p.total / 1e6)} MB (only the first time).` : SAY[p.stage], share(p)) });
  } catch (err) { if (err && err.code === 'stopped') { idle(); return; } }
  if (!result) { idle(problem('No chords could be heard in that. It needs a few seconds at least of music with chords in it, loud enough to hear.')); return; }
  H.heard = result;
  H.stop = null;
  go('result');
}

async function openFile(file, name) {
  if (!file) return;
  if (file.size > 400e6) { idle(problem('That file is too large to open here. Try a shorter or smaller recording.')); return; }
  H.title = name || titleFromFile(file.name);
  go('busy');
  progress('Reading the recording…', 0);
  let sound;
  try { sound = await decodeMono(file); } catch {
    idle(problem(`“${esc(file.name || 'That file')}” could not be read as sound. MP3, M4A, WAV, OGG and FLAC recordings work in most browsers.`));
    return;
  }
  await work({ file, ...sound }, H.title);
}

// --- listening ----------------------------------------------------------------------------------------------------

async function listen(source) {
  let stream;
  try {
    const clean = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    stream = source === 'tab' ? await media.getDisplayMedia({ video: true, audio: clean }) : await media.getUserMedia({ audio: clean });
  } catch (e) {
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    if (source === 'tab') { idle(denied ? '' : problem('This browser could not share a tab. Use the microphone instead.')); return; }
    idle(problem(denied ? 'The microphone is not allowed for this site. Allow it in the browser’s site settings, then try again.' : 'No microphone was found on this device.'));
    return;
  }
  const end = () => stream.getTracks().forEach(t => t.stop());
  if (!stream.getAudioTracks().length) {
    end();
    idle(problem('No sound came with that. Choose a <b>browser tab</b> (not a window or the whole screen) and keep <b>Also share tab audio</b> switched on.'));
    return;
  }
  const ac = new AudioCtx(), factor = Math.max(1, Math.floor(ac.sampleRate / 22050)), down = decimator(factor), rate = ac.sampleRate / factor;
  // `mono` is what it listens to; `both`, the two channels as they came, is for taking a song from a tab apart
  const session = { source, stream, ac, rate, mono: [], count: 0, both: source === 'tab' ? [] : null, full: ac.sampleRate, peak: 0, loudest: 0, since: Date.now(), timer: 0, node: null };
  H.live = session;
  const tap = (piece, n) => {
    if (H.live !== session) return;
    const mix = new Float32Array(n);
    for (let i = 0; i < n; i++) mix[i] = (piece[i] + piece[n + i]) / 2;
    for (let i = 0; i < n; i += 8) { const v = Math.abs(mix[i]); if (v > session.peak) session.peak = v; }
    const d = down(mix);
    if (d.length) { session.mono.push(d); session.count += d.length; }
    if (session.both) session.both.push(Int16Array.from(piece, v => Math.max(-1, Math.min(1, v)) * 32767));
    if (session.count >= LIMIT * rate) finish(true);
  };
  try {
    await ac.resume();
    const from = ac.createMediaStreamSource(new MediaStream(stream.getAudioTracks())), mute = ac.createGain();
    mute.gain.value = 0;
    mute.connect(ac.destination);
    try {
      const url = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
      await ac.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      session.node = new AudioWorkletNode(ac, 'chordfolio-tap');
      session.node.port.onmessage = e => tap(e.data, e.data.length / 2);
    } catch {
      // older browsers: the earlier way of tapping sound
      session.node = ac.createScriptProcessor(4096, 2, 1);
      session.node.onaudioprocess = e => {
        const b = e.inputBuffer, l = b.getChannelData(0), both = new Float32Array(2 * l.length);
        both.set(l);
        both.set(b.numberOfChannels > 1 ? b.getChannelData(1) : l, l.length);
        tap(both, l.length);
      };
    }
    from.connect(session.node);
    session.node.connect(mute);
  } catch {
    end();
    ac.close().catch(() => {});
    H.live = null;
    idle(problem('Listening could not start in this browser.'));
    return;
  }
  if (H.live !== session) { end(); ac.close().catch(() => {}); return; }
  stream.getTracks().forEach(t => t.addEventListener('ended', () => { if (H.live === session) finish(true); }));
  go('live');
  session.timer = setInterval(() => { if (H.live === session) changed('live'); }, 400);
}

function hush() {
  const s = H.live;
  H.live = null;
  if (!s) return null;
  clearInterval(s.timer);
  s.stream.getTracks().forEach(t => t.stop());
  try { s.node.disconnect(); } catch { /* already gone */ }
  s.ac.close().catch(() => {});
  return s;
}

function finish(wanted) {
  const s = hush();
  if (!s) return;
  if (!wanted) { idle(); return; }
  if (s.count < 8 * s.rate) { idle(problem('That was too short to tell. Let it listen for at least ten seconds; a whole verse and chorus is better.')); return; }
  const samples = new Float32Array(s.count);
  let at = 0;
  for (const p of s.mono) { samples.set(p, at); at += p.length; }
  let sound = { samples, rate: s.rate };
  if (s.both) {
    const n = s.both.reduce((k, p) => k + p.length / 2, 0), left = new Float32Array(n), right = new Float32Array(n);
    let k = 0;
    for (const p of s.both) { const h = p.length / 2; for (let i = 0; i < h; i++) { left[k + i] = p[i] / 32767; right[k + i] = p[h + i] / 32767; } k += h; }
    sound = { left, right, rate: s.full };
  }
  const when = new Date();
  work({ sound, samples, rate: s.rate }, `Heard ${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`);
}

// --- the words ----------------------------------------------------------------------------------------------------

// Without a graphics chip, the models run several times faster on a page the browser keeps apart from other sites (see
// the service worker); this one may not be. The recording is then put aside, the page opened again the other way, and
// the work taken up there. Gives true when that is happening.
async function moveIfSlow(job) {
  if (self.crossOriginIsolated || new URLSearchParams(location.search).has('parts') || !navigator.serviceWorker || !navigator.serviceWorker.controller || (await graphics())) return false;
  const { file, sound, samples, rate } = H.take;
  try { await keepPending({ kind: 'words', take: file ? { file } : { sound, samples, rate }, title: H.title, artist: H.artist, plain: H.plain, heard: H.heard, words: H.words, job }); } catch { return false; }
  location.replace(`${location.pathname}?parts#import`);
  return true;
}
async function resume() {
  const kept = await takePending('words').catch(() => null);
  if (!kept || H.step !== 'idle') return;
  H.title = kept.title;
  go('busy');
  progress('Reading the recording…', 0);
  let take = kept.take;
  if (take.file) { try { take = { file: take.file, ...(await decodeMono(take.file)) }; } catch { idle(); return; } }
  Object.assign(H, { take, artist: kept.artist, plain: kept.plain, heard: kept.heard, words: kept.words, split: null });
  go('result');
  addWords(kept.job);
}

// job: { language } to listen for the words, or { text } to line up the words in it; { separate } to take the voice
// out of the music first.
async function addWords(job) {
  if (H.step !== 'result') return;
  const stopper = new AbortController(), signal = stopper.signal;
  H.stop = () => stopper.abort();
  go('words');
  progress('Getting ready…', 0);
  if (!H.split && (await moveIfSlow(job))) return;
  const separate = job.separate && !H.split, part = separate ? 0.6 : 0;
  let stage = 'split';
  try {
    if (separate) {
      let p = null;
      const { left, right } = await decodeStereo(H.take);
      const { meta, datas } = await takeApart(H.title || 'Recording', { left, right }, {
        signal,
        onProgress: q => { p = timedProgress(p, q); const say = splitProgress(p); progress(`Taking the voice out of the music. ${say.text}`, part * say.value); },
      });
      H.split = { meta, voice: voiceOf(meta, datas) };
      if (!meta.kept) H.split.datas = datas; // there was no room to keep them: held for practising with
    }
    stage = 'words';
    const found = await findWords(job, H.split ? H.split.voice : H.take, { signal, onProgress: (text, value) => progress(text, part + (1 - part) * value) });
    H.stop = null;
    if (found) H.words = found;
    go('result');
    keepWithSplit();
    toast(foundNote(job, found));
  } catch (e) {
    H.stop = null;
    go('result');
    if (e && e.code === 'stopped') return;
    toast(stage === 'words' ? failedNote() : navigator.onLine === false ? 'You are offline: the splitting model could not be fetched' : 'The voice could not be taken out on this device. Try again with that switched off', { ms: 6000 });
  }
}

// What was heard goes with the parts it was heard in, so that the part player can show it as the song plays.
function keepWithSplit() {
  if (!H.split) return;
  const { scores, ...heard } = H.heard, more = { name: H.title || H.split.meta.name, heard, words: H.words, key: H.heard.key };
  Object.assign(H.split.meta, more);
  if (H.split.meta.kept) updateSplit(H.split.meta.id, more).catch(() => {});
}

async function askWords(ctx) {
  const job = await askForWords(ctx, { separated: !!H.split, change: !!H.words });
  if (job && H.step === 'result') addWords(job);
}

// --- the page -----------------------------------------------------------------------------------------------------

export function mountHearing(card, ctx) {
  const head = `<h2 class="h2">Chords from a recording</h2>
    <p class="muted">For a song you cannot find on the web, or to practise with your own recording. Chordfolio listens to it and writes down the beat, the key, the chords and, if you like, the words. The listening is done on this device: the recording is not sent anywhere.</p>`;
  const waiting = (stop, label) => `<p class="find-status busy hear-status">${esc(H.progress.text)}</p><progress class="hear-bar" max="1" value="${H.progress.value}"></progress>${stop ? `<p class="row-btns"><button type="button" class="btn" data-act="halt">${label}</button></p>` : ''}`;

  function draw(what) {
    if (what === 'progress') {
      const $s = card.querySelector('.hear-status'), $b = card.querySelector('.hear-bar');
      if ($s) $s.textContent = H.progress.text;
      if ($b) $b.value = H.progress.value;
      return;
    }
    if (what === 'live') { drawLive(); return; }
    if (H.step === 'idle') {
      card.innerHTML = `${head}
        <div class="row-btns hear-row">
          ${canDecode ? `<label class="btn primary"><input type="file" class="sr" id="hear-file" accept="${ACCEPT}">Choose a recording…</label>` : ''}
          ${canMic ? '<button type="button" class="btn" data-act="mic">Listen with the microphone</button>' : ''}
          ${canTab ? '<button type="button" class="btn" data-act="tab">Listen to a browser tab</button>' : ''}
        </div>
        ${inArtifact ? '<p class="hint">Listening to a song as it plays, and hearing its words, work on the website version of Chordfolio only.</p>' : `<form class="find-row hear-link">
          <label class="sr" for="hear-url">A YouTube link</label>
          <input id="hear-url" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Or paste a YouTube link">
          <button class="btn">Use link</button>
        </form>`}
        <div class="hear-note" aria-live="polite">${H.note}</div>`;
    } else if (H.step === 'busy') {
      card.innerHTML = `${head}${waiting(!!H.stop, 'Stop')}`;
    } else if (H.step === 'live') {
      card.innerHTML = `${head}
        <div class="hear-live">
          <p class="hear-now"><b class="hear-chord">·</b></p>
          <p class="hear-meter"><span class="hear-time">0:00</span><span class="hear-level"><i></i></span></p>
          <p class="hear-status" aria-live="polite">${H.live.source === 'tab' ? 'Listening to the tab. Play the song from its start, and press Stop when it ends.' : 'Listening. Play the song from its start, close to this device, and press Stop when it ends.'}</p>
          <p class="row-btns"><button type="button" class="btn primary" data-act="stop">Stop and work out the chords</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></p>
        </div>`;
    } else drawResult();
  }

  function drawLive() {
    const s = H.live, $t = card.querySelector('.hear-time'), $l = card.querySelector('.hear-level i'), $c = card.querySelector('.hear-chord'), $s = card.querySelector('.hear-status');
    if (!s || !$t) return;
    const secs = s.count / s.rate;
    $t.textContent = clock(secs);
    $l.style.width = `${Math.min(100, Math.round(Math.sqrt(s.peak) * 100))}%`;
    if (Date.now() - s.since > 6000 && secs > 5 && s.loudest < 0.003) $s.textContent = 'Nothing can be heard yet. Is the song playing, and is the sound shared or the microphone allowed?';
    s.loudest = Math.max(s.loudest, s.peak);
    s.peak = 0;
    // the chord in the last second or so
    const want = Math.floor(s.rate * 0.8), tail = new Float32Array(want);
    let at = want;
    for (let i = s.mono.length - 1; i >= 0 && at > 0; i--) {
      const p = s.mono[i], n = Math.min(at, p.length);
      tail.set(p.subarray(p.length - n), at - n);
      at -= n;
    }
    if (at === 0) $c.textContent = chordNow(tail, s.rate) || '·';
  }

  function drawResult() {
    const heard = H.heard, song = currentSong(), busy = H.step === 'words';
    const d = display({ id: '__heard', content: song.content, key: song.key, capo: 0 });
    const html = chartHtml({ id: '__heard', content: song.content }, { mapChord: chordMapper(d, 'letters'), lyricsOnly: false, numbers: false, expandChorus: false });
    const tuned = Math.abs(heard.tuning) >= 15 ? `tuned ${Math.abs(heard.tuning)} cents ${heard.tuning < 0 ? 'flat' : 'sharp'}` : '';
    const facts = [`<b>Key of ${esc(heard.key)}</b>`, `${heard.tempo} beats a minute`, `${heard.meter}/4`, `${clock(heard.duration)} long`, tuned].filter(Boolean).join(' · ');
    const names = [...new Set((H.plain ? simplify(heard) : heard).chords.map(c => c.chord))];
    const hint = H.words ? (H.words.phrases ? 'The words are what a speech model heard: read them against the song and correct them in the editor, or add the right ones yourself.' : 'Your words, with each chord where it changes in the singing.')
      : `Worked out by ear, so check it against the song. Quick changes and richer chords are the likeliest to be off. A stroke is a beat.${heard.plain ? ' It was heard the simpler way, without the networks that hear it better; they come with the first listen on a connection.' : ''}`;
    card.innerHTML = `${head}
      <div class="hear-result">
        <p class="hear-facts">${facts}</p>
        <p class="hear-used"><span class="muted">Chords heard:</span> ${names.map(n => `<b>${esc(n)}</b>`).join(' ')}</p>
        <div class="hear-fix">
          ${paceHtml(heard, busy)}
          <label class="check"><input type="checkbox" data-act="plain"${H.plain ? ' checked' : ''}${busy ? ' disabled' : ''}> Plain chords only</label>
        </div>
        <div class="fields">
          <label class="fld wide"><span>Title</span><input name="hear-title" autocomplete="off" value="${esc(H.title)}" placeholder="Name this song"></label>
          <label class="fld wide"><span>Artist or writer</span><input name="hear-artist" autocomplete="off" value="${esc(H.artist)}"></label>
        </div>
        ${busy ? waiting(true, 'Stop') : `<p class="row-btns">
          <button type="button" class="btn primary" data-act="add">Add to my songs</button>
          <button type="button" class="btn" data-act="edit">Add and edit</button>
          ${canWords ? `<button type="button" class="btn" data-act="words">${H.words ? 'Change the words…' : 'Add the words…'}</button>` : ''}
          ${partsUsable ? '<button type="button" class="btn" data-act="practise">Practise with it</button>' : ''}
          <button type="button" class="btn ghost" data-act="again">Start again</button>
        </p>`}
        <p class="hint">${hint}${H.take && H.take.cut ? ` Only the first ${LIMIT / 60} minutes were used.` : ''}</p>
        <div class="paste-out hear-pv"><div class="chart" style="--fs:16px">${html}</div></div>
      </div>`;
  }

  function useLink(text) {
    const q = text.trim();
    if (!q) return;
    if (!/^(https?:\/\/)?[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(q)) { H.note = problem('That does not look like a link. Paste the address of the video, starting with https://'); draw(); return; }
    const href = esc(/^https?:\/\//i.test(q) ? q : 'https://' + q);
    const how = canTab
      ? `<ol class="hear-steps"><li><a href="${href}" target="_blank" rel="noopener">Open the video ↗</a> in another tab, and pause it at the start.</li><li>Come back here and press <b>Listen to a browser tab</b>. Pick the video’s tab and keep <b>Also share tab audio</b> switched on.</li><li>Play the video. Press <b>Stop</b> here when the song ends.</li></ol>`
      : `<ol class="hear-steps"><li>Play <a href="${href}" target="_blank" rel="noopener">the video ↗</a> on another device or through a speaker.</li><li>Press <b>Listen with the microphone</b> here, with this device close to the sound.</li><li>Press <b>Stop</b> when the song ends.</li></ol>`;
    H.note = `<div class="hear-how"><p><b>Chordfolio cannot take the sound out of a link.</b> YouTube does not allow its videos to be downloaded, and a web page is not able to. What it can do is listen while the video plays:</p>${how}</div>`;
    draw();
  }

  function keep(edit) {
    const song = currentSong();
    if (edit) {
      ctx.setDraft(song);
      ctx.navigate('new');
      return;
    }
    const id = ctx.store.saveSong({ ...song, id: null });
    if (H.split) { keepWithSplit(); Object.assign(H.split.meta, { songId: id }); if (H.split.meta.kept) updateSplit(H.split.meta.id, { songId: id }).catch(() => {}); }
    idle();
    toast(`Added “${song.title}”`);
    ctx.navigate('song-' + id);
  }

  function feel(way) {
    const next = changeFeel(H.heard, way);
    if (next) { H.heard = next; keepWithSplit(); changed(); }
  }

  const onClick = e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'mic' || act === 'tab') listen(act);
    else if (act === 'stop') finish(true);
    else if (act === 'cancel') finish(false);
    else if (act === 'add') keep(false);
    else if (act === 'edit') keep(true);
    else if (act === 'again') idle();
    else if (act === 'half' || act === 'double') feel(act);
    else if (act === 'words') askWords(ctx);
    else if (act === 'halt' && H.stop) H.stop();
    else if (act === 'practise') { keepWithSplit(); practise({ take: H.take, split: H.split, title: H.title, heard: H.heard, words: H.words }, ctx); }
  };
  const onChange = e => {
    if (e.target.id === 'hear-file') { const f = e.target.files[0]; e.target.value = ''; openFile(f); }
    if (e.target.dataset.act === 'plain') { H.plain = e.target.checked; changed(); }
  };
  const onInput = e => {
    if (e.target.name === 'hear-title') H.title = e.target.value;
    if (e.target.name === 'hear-artist') H.artist = e.target.value;
  };
  const onSubmit = e => {
    e.preventDefault();
    if (e.target.classList.contains('hear-link')) useLink(card.querySelector('#hear-url').value);
  };
  card.addEventListener('click', onClick);
  card.addEventListener('change', onChange);
  card.addEventListener('input', onInput);
  card.addEventListener('submit', onSubmit);
  H.watchers.add(draw);
  draw();
  if (H.step === 'idle') resume();
  return {
    // a recording dropped on the page; says whether it was taken
    take(file) {
      if (!canDecode || (H.step !== 'idle' && H.step !== 'result')) return false;
      openFile(file);
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    },
    destroy() {
      H.watchers.delete(draw);
      if (H.live) finish(false); // nobody is there to press Stop
    },
  };
}

