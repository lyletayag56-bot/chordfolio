// Chords from a recording: choose a sound file, or let the app listen to a song as it plays (through the
// microphone, or straight from a browser tab on a computer). The sound is worked on here on the device.
// A pasted YouTube link cannot be turned into sound, so it leads to listening instead.
import { esc, local } from '../util.js';
import { hearChords, chordNow } from '../hear.js';
import { decimator } from '../sound.js';
import { songFrom, lyricLines, titleFromFile, clock } from '../hearchart.js';
import { hearWords, wordsAvailable, LANGUAGES, MODEL_SIZE } from '../words.js';
import { chartHtml, display, chordMapper } from '../render.js';
import { toast, dialog } from '../ui.js';
import { inArtifact } from '../platform.js';

const LIMIT = 10 * 60; // seconds of sound taken from one song
const KEPT_LANGUAGE = 'chordfolio.hear.language';
const ACCEPT = 'audio/*,video/mp4,video/webm,.mp3,.m4a,.wav,.ogg,.oga,.flac,.aac,.opus,.mp4,.webm,.mov';

const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
const AudioCtx = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
const canDecode = !!AudioCtx;
const canMic = !inArtifact && !!AudioCtx && !!media && !!media.getUserMedia;
// phones offer no way to hear another tab
const canTab = !inArtifact && !!AudioCtx && !!media && !!media.getDisplayMedia && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

// Sits in the sound's path and passes on what goes by, a little at a time.
const TAP = `registerProcessor('chordfolio-tap', class extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch[0]) {
      const n = ch[0].length, out = new Float32Array(n);
      for (const c of ch) for (let i = 0; i < n; i++) out[i] += c[i] / ch.length;
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
});`;

async function decode(file) {
  const data = await file.arrayBuffer();
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let ctx;
  // asking for few samples a second keeps a long song small in memory; not every browser allows it
  try { ctx = new Offline(1, 1, 16000); } catch { ctx = Offline ? new Offline(1, 1, 44100) : new AudioCtx(); }
  const buf = await new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, reject);
    if (p && p.catch) p.catch(reject);
  });
  if (ctx.close) ctx.close().catch(() => {});
  const n = Math.min(buf.length, Math.floor(LIMIT * buf.sampleRate));
  const out = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return { samples: out, rate: buf.sampleRate, cut: buf.length > n };
}

const looksLikeLink = q => /^(https?:\/\/)?[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(q.trim());
const asLink = q => (/^https?:\/\//i.test(q.trim()) ? q.trim() : 'https://' + q.trim());

export function mountHearing(card, ctx) {
  let step = 'idle'; // idle, busy, live, result, words
  let take = null; // { samples, rate } of the song in hand
  let heard = null;
  let phrases = null;
  let title = '';
  let live = null;
  let wordsStop = null;
  let note = ''; // html under the buttons while idle
  let gone = false;

  const head = `<h2 class="h2">Chords from a recording</h2>
    <p class="muted">For a song you cannot find on the web. Chordfolio listens to it and writes down the beat, the key and the chords. The listening is done on this device: the recording is not sent anywhere.</p>`;

  function draw() {
    if (gone) return;
    if (step === 'idle') {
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
        <div class="hear-note" aria-live="polite">${note}</div>`;
    } else if (step === 'busy') {
      card.innerHTML = `${head}<p class="find-status busy hear-status">Reading the recording…</p><progress class="hear-bar" max="1" value="0"></progress>`;
    } else if (step === 'live') {
      card.innerHTML = `${head}
        <div class="hear-live">
          <p class="hear-now"><b class="hear-chord">·</b></p>
          <p class="hear-meter"><span class="hear-time">0:00</span><span class="hear-level"><i></i></span></p>
          <p class="hear-status" aria-live="polite">${live.source === 'tab' ? 'Listening to the tab. Play the song from its start, and press Stop when it ends.' : 'Listening. Play the song from its start, close to this device, and press Stop when it ends.'}</p>
          <p class="row-btns"><button type="button" class="btn primary" data-act="stop">Stop and work out the chords</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></p>
        </div>`;
    } else if (step === 'result' || step === 'words') {
      const song = songFrom(heard, { title, phrases });
      const d = display({ id: '__heard', content: song.content, key: song.key, capo: 0 });
      const html = chartHtml({ id: '__heard', content: song.content }, { mapChord: chordMapper(d, 'letters'), lyricsOnly: false, numbers: false, expandChorus: false });
      const tuned = Math.abs(heard.tuning) >= 15 ? `tuned ${Math.abs(heard.tuning)} cents ${heard.tuning < 0 ? 'flat' : 'sharp'}` : '';
      const facts = [`<b>Key of ${esc(heard.key)}</b>`, `${heard.tempo} beats a minute`, `${heard.meter}/4`, `${clock(heard.duration)} long`, tuned].filter(Boolean).join(' · ');
      const names = [...new Set(heard.chords.map(c => c.chord))];
      card.innerHTML = `${head}
        <div class="hear-result">
          <p class="hear-facts">${facts}</p>
          <p class="hear-used"><span class="muted">Chords heard:</span> ${names.map(n => `<b>${esc(n)}</b>`).join(' ')}</p>
          <label class="fld wide"><span>Title</span><input name="hear-title" autocomplete="off" value="${esc(title)}" placeholder="Name this song"></label>
          ${step === 'words' ? `<p class="find-status busy hear-status">Getting ready to hear the words…</p><progress class="hear-bar" max="1" value="0"></progress>
          <p class="row-btns"><button type="button" class="btn" data-act="words-stop">Stop hearing the words</button></p>` : `<p class="row-btns">
            <button type="button" class="btn primary" data-act="add">Add to my songs</button>
            <button type="button" class="btn" data-act="edit">Add and edit</button>
            ${wordsAvailable && !phrases ? '<button type="button" class="btn" data-act="words">Hear the words too…</button>' : ''}
            <button type="button" class="btn ghost" data-act="again">Start again</button>
          </p>`}
          <p class="hint">${phrases ? 'The words are a rough hearing and the chords sit where they seemed to change: correct both in the editor.' : 'Worked out by ear, so check it against the song. Quick changes and richer chords are the likeliest to be off. A stroke is a beat.'}${take && take.cut ? ` Only the first ${LIMIT / 60} minutes were used.` : ''}</p>
          <div class="paste-out hear-pv"><div class="chart" style="--fs:16px">${html}</div></div>
        </div>`;
    }
  }

  const status = text => { const el = card.querySelector('.hear-status'); if (el) el.textContent = text; };
  const bar = v => { const el = card.querySelector('.hear-bar'); if (el) el.value = v; };
  function idle(html = '') { step = 'idle'; note = html; take = null; heard = null; phrases = null; draw(); }
  const problem = text => `<p class="find-status bad">${text}</p>`;

  async function work(sound, name) {
    take = sound;
    title = name;
    phrases = null;
    step = 'busy';
    draw();
    status('Finding the beat and the chords…');
    let result = null;
    try { result = await hearChords(sound.samples, sound.rate, { onProgress: bar }); } catch { result = null; }
    if (gone) return;
    if (!result) return idle(problem('No chords could be heard in that. It needs a few seconds at least of music with chords in it, loud enough to hear.'));
    heard = result;
    step = 'result';
    draw();
  }

  async function openFile(file) {
    if (!file) return;
    if (file.size > 400e6) return idle(problem('That file is too large to open here. Try a shorter or smaller recording.'));
    step = 'busy';
    draw();
    let sound;
    try { sound = await decode(file); } catch {
      if (gone) return;
      return idle(problem(`“${esc(file.name)}” could not be read as sound. MP3, M4A, WAV, OGG and FLAC recordings work in most browsers.`));
    }
    if (gone) return;
    await work(sound, titleFromFile(file.name));
  }

  async function listen(source) {
    let stream;
    try {
      const plain = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      stream = source === 'tab' ? await media.getDisplayMedia({ video: true, audio: plain }) : await media.getUserMedia({ audio: plain });
    } catch (e) {
      if (gone) return;
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      if (source === 'tab') return idle(denied ? '' : problem('This browser could not share a tab. Use the microphone instead.'));
      return idle(problem(denied ? 'The microphone is not allowed for this site. Allow it in the browser’s site settings, then try again.' : 'No microphone was found on this device.'));
    }
    const end = () => stream.getTracks().forEach(t => t.stop());
    if (gone) return end();
    if (!stream.getAudioTracks().length) {
      end();
      return idle(problem('No sound came with that. Choose a <b>browser tab</b> (not a window or the whole screen) and keep <b>Also share tab audio</b> switched on.'));
    }
    const ac = new AudioCtx();
    const factor = Math.max(1, Math.round(ac.sampleRate / 16000));
    const down = decimator(factor);
    const rate = ac.sampleRate / factor;
    const session = { source, stream, ac, rate, pieces: [], count: 0, peak: 0, since: Date.now(), timer: 0, node: null };
    live = session;
    const tap = piece => {
      if (live !== session) return;
      for (let i = 0; i < piece.length; i += 8) { const v = Math.abs(piece[i]); if (v > session.peak) session.peak = v; }
      const d = down(piece);
      if (d.length) { session.pieces.push(d); session.count += d.length; }
      if (session.count >= LIMIT * rate) finish(true);
    };
    try {
      await ac.resume();
      const from = ac.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      const mute = ac.createGain();
      mute.gain.value = 0;
      mute.connect(ac.destination);
      try {
        const url = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
        await ac.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        session.node = new AudioWorkletNode(ac, 'chordfolio-tap');
        session.node.port.onmessage = e => tap(e.data);
      } catch {
        // older browsers: the earlier way of tapping sound
        session.node = ac.createScriptProcessor(4096, 1, 1);
        session.node.onaudioprocess = e => tap(Float32Array.from(e.inputBuffer.getChannelData(0)));
      }
      from.connect(session.node);
      session.node.connect(mute);
    } catch {
      end();
      ac.close().catch(() => {});
      live = null;
      return idle(problem('Listening could not start in this browser.'));
    }
    if (gone || live !== session) { end(); ac.close().catch(() => {}); return; }
    stream.getTracks().forEach(t => t.addEventListener('ended', () => { if (live === session) finish(true); }));
    step = 'live';
    draw();
    session.timer = setInterval(() => {
      if (live !== session) return;
      const secs = session.count / rate;
      const $t = card.querySelector('.hear-time'), $l = card.querySelector('.hear-level i'), $c = card.querySelector('.hear-chord');
      if ($t) $t.textContent = clock(secs);
      if ($l) $l.style.width = `${Math.min(100, Math.round(Math.sqrt(session.peak) * 100))}%`;
      if (Date.now() - session.since > 6000 && secs > 5 && session.loudest < 0.003) status('Nothing can be heard yet. Is the song playing, and is the sound shared or the microphone allowed?');
      session.loudest = Math.max(session.loudest || 0, session.peak);
      session.peak = 0;
      // the chord in the last second or so
      const want = Math.floor(rate * 0.8);
      const tail = new Float32Array(want);
      let at = want;
      for (let i = session.pieces.length - 1; i >= 0 && at > 0; i--) {
        const p = session.pieces[i], n = Math.min(at, p.length);
        tail.set(p.subarray(p.length - n), at - n);
        at -= n;
      }
      if ($c && at === 0) $c.textContent = chordNow(tail, rate) || '·';
    }, 400);
  }

  function hush() {
    const s = live;
    live = null;
    if (!s) return null;
    clearInterval(s.timer);
    s.stream.getTracks().forEach(t => t.stop());
    try { s.node.disconnect(); } catch { /* already gone */ }
    s.ac.close().catch(() => {});
    return s;
  }

  function finish(wanted) {
    const s = hush();
    if (!s || gone) return;
    if (!wanted) return idle();
    const samples = new Float32Array(s.count);
    let at = 0;
    for (const p of s.pieces) { samples.set(p, at); at += p.length; }
    if (s.count < 8 * s.rate) return idle(problem('That was too short to tell. Let it listen for at least ten seconds; a whole verse and chorus is better.'));
    const when = new Date();
    work({ samples, rate: s.rate }, `Heard ${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`);
  }

  function useLink(text) {
    const q = text.trim();
    if (!q) return;
    if (!looksLikeLink(q)) { note = problem('That does not look like a link. Paste the address of the video, starting with https://'); draw(); return; }
    const href = esc(asLink(q));
    const how = canTab
      ? `<ol class="hear-steps"><li><a href="${href}" target="_blank" rel="noopener">Open the video ↗</a> in another tab, and pause it at the start.</li><li>Come back here and press <b>Listen to a browser tab</b>. Pick the video’s tab and keep <b>Also share tab audio</b> switched on.</li><li>Play the video. Press <b>Stop</b> here when the song ends.</li></ol>`
      : `<ol class="hear-steps"><li>Play <a href="${href}" target="_blank" rel="noopener">the video ↗</a> on another device or through a speaker.</li><li>Press <b>Listen with the microphone</b> here, with this device close to the sound.</li><li>Press <b>Stop</b> when the song ends.</li></ol>`;
    note = `<div class="hear-how"><p><b>Chordfolio cannot take the sound out of a link.</b> YouTube does not allow its videos to be downloaded, and a web page is not able to. What it can do is listen while the video plays:</p>${how}</div>`;
    draw();
  }

  async function words() {
    const kept = local.get(KEPT_LANGUAGE, 'english');
    const r = await dialog({
      title: 'Hear the words too',
      body: `<p>A speech model listens for the singing and writes down what it hears, then the chords are put on the words. It runs on this device.</p>
        <ul class="hear-terms"><li>The model is downloaded once (${MODEL_SIZE}). On mobile data that may cost you.</li><li>A whole song takes a few minutes, longer on a phone.</li><li>Sung words over music come out rough, and some will be wrong or missing. Expect to correct them.</li></ul>
        <label class="fld"><span>Language of the song</span><select name="language">${LANGUAGES.map(([v, l]) => `<option value="${v}"${v === kept ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`,
      actions: [{ label: 'Download and listen', value: 'go', kind: 'primary' }],
      collect: d => d.querySelector('[name=language]').value,
    });
    if (!r || gone || step !== 'result') return;
    local.set(KEPT_LANGUAGE, r.data);
    step = 'words';
    draw();
    const stopper = new AbortController();
    wordsStop = () => stopper.abort();
    try {
      const found = await hearWords(take.samples, take.rate, {
        language: r.data,
        signal: stopper.signal,
        onProgress: p => {
          if (p.stage === 'model') {
            status(p.total ? `Downloading the speech model: ${Math.round(p.loaded / 1e6)} of ${Math.round(p.total / 1e6)} MB` : 'Getting the speech model…');
            bar(p.total ? (0.3 * p.loaded) / p.total : 0);
          } else {
            status(`Hearing the words: part ${Math.min(p.of, p.done + 1)} of ${p.of}`);
            bar(0.3 + (0.7 * p.done) / p.of);
          }
        },
      });
      if (gone) return;
      wordsStop = null;
      step = 'result';
      if (lyricLines(found).length) {
        phrases = found;
        draw();
        toast('Words added. Check them against the song');
      } else {
        draw();
        toast('No words could be heard in that recording');
      }
    } catch (e) {
      if (gone) return;
      wordsStop = null;
      step = 'result';
      draw();
      if (!e || e.code !== 'stopped') toast(navigator.onLine === false ? 'You are offline: the speech model could not be downloaded' : 'The speech model could not be run in this browser');
    }
  }

  function keep(edit) {
    const song = songFrom(heard, { title, phrases });
    if (edit) {
      ctx.setDraft(song);
      idle();
      ctx.navigate('new');
      return;
    }
    const id = ctx.store.saveSong({ ...song, id: null });
    idle();
    toast(`Added “${song.title}”`);
    ctx.navigate('song-' + id);
  }

  card.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'mic' || act === 'tab') listen(act);
    else if (act === 'stop') finish(true);
    else if (act === 'cancel') finish(false);
    else if (act === 'add') keep(false);
    else if (act === 'edit') keep(true);
    else if (act === 'again') idle();
    else if (act === 'words') words();
    else if (act === 'words-stop' && wordsStop) wordsStop();
  });
  card.addEventListener('change', e => {
    if (e.target.id === 'hear-file') { const f = e.target.files[0]; e.target.value = ''; openFile(f); }
  });
  card.addEventListener('input', e => { if (e.target.name === 'hear-title') title = e.target.value; });
  card.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.classList.contains('hear-link')) useLink(card.querySelector('#hear-url').value);
  });

  draw();
  return {
    // a recording dropped on the page; says whether it was taken
    take(file) {
      if (!canDecode || (step !== 'idle' && step !== 'result')) return false;
      openFile(file);
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    },
    destroy() {
      gone = true;
      hush();
      if (wordsStop) wordsStop();
    },
  };
}
