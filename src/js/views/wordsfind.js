// Finding the words of a recording: asks how (listen for them, or line up words that are given), then does it. Used by
// the listening card and by the part player.
import { esc, local } from '../util.js';
import { hearWords, placeWords, wordsKept, modelFor, modelSize, graphics, LANGUAGES } from '../words.js';
import { lyricLines } from '../hearchart.js';
import { wordLines } from '../lineup.js';
import { splitFiles } from '../parts.js';
import { filesKept, sizeOf } from '../runtime.js';
import { matchSectionHeader, parseDirective } from '../chordpro.js';
import { analyzeText } from '../importtext.js';
import { dialog } from '../ui.js';

const KEPT_LANGUAGE = 'chordfolio.hear.language';

// "Chorus:", "[Verse 1]", "{start_of_chorus: Chorus 1}" name the part that follows them.
function headerOf(line) {
  const d = parseDirective(line);
  if (d) return d.name.startsWith('start_of_') ? d.value || d.name[9].toUpperCase() + d.name.slice(10) : null;
  return matchSectionHeader(line);
}
// The lines to sing in a text: a chord sheet's chords, title and tablature are none of them.
export const linesOf = text => wordLines(analyzeText(text).content.replace(/\{start_of_(tab|grid)[^}]*\}[\s\S]*?(\{end_of_\1\}|$)/g, ''), { header: headerOf });

// Gives { language } to listen for the words, or { text } to line up the words in it, with { separate } saying whether
// to take the voice out of the music first; null when it is called off. separated: the voice is out already.
export async function askForWords(ctx, { separated = false, change = false } = {}) {
  const kept = local.get(KEPT_LANGUAGE, 'en'), before = LANGUAGES.find(([c, l]) => c === kept || l.split(' ')[0].toLowerCase() === kept), language = before ? before[0] : 'en';
  const songs = ctx.store.songs().filter(s => s.content).sort((a, b) => a.title.localeCompare(b.title));
  const r = await dialog({
    title: change ? 'Change the words' : 'Add the words',
    wide: true,
    body: `<label class="opt"><input type="radio" name="way" value="hear" checked> <span><b>Listen for them</b></span></label>
      <div class="way" data-way="hear"><label class="fld"><span>Language of the song</span><select name="language">${LANGUAGES.map(([v, l]) => `<option value="${v}"${v === language ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <p class="muted small how-sure"></p></div>
      <label class="opt"><input type="radio" name="way" value="mine"> <span><b>I have the words</b></span></label>
      <div class="way" data-way="mine" hidden>
        <p class="muted small">Paste them, or a chord sheet, or take them from one of your songs. They are found in the singing, and the chords are put on them. A chorus that comes back needs writing only once.</p>
        <label class="fld"><span>From one of your songs</span><select name="from"><option value="">Choose…</option>${songs.map(s => `<option value="${esc(s.id)}">${esc(s.title)}${s.artist ? ` (${esc(s.artist)})` : ''}</option>`).join('')}</select></label>
        <label class="fld"><span>The words</span><textarea name="words" rows="8" spellcheck="false" placeholder="Verse 1&#10;Amazing grace, how sweet the sound&#10;…"></textarea></label></div>
      ${separated ? '' : '<label class="check"><input type="checkbox" name="separate" checked> <span>Take the voice out of the music first <small class="muted">slower, but far fewer words are wrong</small></span></label>'}
      <p class="hint sizes"></p>`,
    actions: [{ label: 'Start', value: 'go', kind: 'primary' }],
    onOpen: d => {
      const $ = s => d.querySelector(s);
      let turn = 0;
      const sizes = async () => {
        const mine = $('[name=way]:checked').value === 'mine', separate = !separated && $('[name=separate]').checked, now = ++turn;
        const known = LANGUAGES.some(([c, , nano]) => c === $('[name=language]').value && nano);
        $('.how-sure').textContent = known ? 'About three words in four come out right over a full band, more over a quiet one. Expect to correct some.' : 'The best model does not know this language, so an older one listens, and gets more words wrong. If you can get the words from elsewhere, choose “I have the words” instead.';
        const which = await modelFor($('[name=language]').value, { lining: mine }), files = splitFiles((await graphics()) ? 'webgpu' : 'wasm');
        let bytes = 0;
        if (separate && !(await filesKept(files))) bytes += sizeOf(files);
        if (!(await wordsKept(which))) bytes += modelSize(which);
        if (now !== turn) return;
        $('.sizes').textContent = bytes ? `It fetches about ${Math.round(bytes / 1e6)} MB the first time, and keeps it; on mobile data that may cost you. The recording itself goes nowhere.` : 'Everything it needs is already on this device. The recording goes nowhere.';
      };
      d.querySelector('.dlg-b').addEventListener('change', e => {
        if (e.target.name === 'from' && e.target.value) { const s = ctx.store.song(e.target.value); if (s) $('[name=words]').value = s.content; }
        for (const w of d.querySelectorAll('.way')) w.hidden = w.dataset.way !== $('[name=way]:checked').value;
        sizes();
      });
      sizes();
    },
    collect: d => {
      const mine = d.querySelector('[name=way]:checked').value === 'mine', text = d.querySelector('[name=words]').value, separate = d.querySelector('[name=separate]');
      if (mine && !linesOf(text).length) { d.querySelector('[name=words]').focus(); return false; }
      return { separate: !!separate && separate.checked, ...(mine ? { text } : { language: d.querySelector('[name=language]').value }) };
    },
  });
  if (!r) return null;
  if (r.data.language) local.set(KEPT_LANGUAGE, r.data.language);
  return r.data;
}

// Does what askForWords gave. onProgress(text, how far from 0 to 1). Gives { phrases } as they were heard, or
// { placed, lines } for words that were given (see placedParts in hearchart.js); null when nothing was found.
export async function findWords(job, voice, { signal, onProgress = () => {} } = {}) {
  const mb = n => Math.round(n / 1e6), kept = await wordsKept(await modelFor(job.language, { lining: !!job.text }));
  const options = {
    signal, language: job.language,
    onProgress: q => {
      if (q.stage === 'model') onProgress(q.total && !kept ? `Fetching the speech model: ${mb(q.loaded)} of ${mb(q.total)} MB (only the first time).` : 'Getting the speech model ready…', q.total ? (0.3 * q.loaded) / q.total : 0);
      else onProgress(`${job.text ? 'Finding where your words are sung' : 'Hearing the words'}: part ${Math.min(q.of, q.done + 1)} of ${q.of}`, 0.3 + (0.7 * q.done) / q.of);
    },
  };
  if (job.text) {
    const lines = linesOf(job.text), placed = lines.length ? await placeWords(voice, lines, options) : [];
    return placed.length ? { placed, lines } : null;
  }
  const phrases = await hearWords(voice, options);
  return lyricLines(phrases).length ? { phrases } : null;
}

export const foundNote = (job, found) => (found ? (job.text ? 'Your words are in place. Check them against the song' : 'Words added. Check them against the song') : job.text ? 'Those words could not be found in the singing' : 'No words could be heard in that recording');
export const failedNote = () => (navigator.onLine === false ? 'You are offline: the speech model could not be fetched' : 'The speech model could not be run in this browser');
