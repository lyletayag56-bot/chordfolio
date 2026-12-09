// Writing or changing a song: details, the ChordPro text with helpers, and a live preview.
import { esc, local, debounce, timeAgo } from '../util.js';
import { parseChordPro, chordsOf, detectFormat, chordsOverLyricsToChordPro, extractMeta } from '../chordpro.js';
import { KEY_CHOICES, guessKey, parseKey } from '../music.js';
import { chartHtml } from '../render.js';
import { toast, confirmDialog, dialog } from '../ui.js';

const TIMES = ['', '4/4', '3/4', '6/8', '2/4', '2/2', '9/8', '12/8', '5/4', '7/8'];
const FIELDS = ['title', 'artist', 'key', 'capo', 'tempo', 'time', 'tags', 'copyright', 'notes', 'content'];
const draftKey = id => 'chordfolio.draft.' + (id || 'new');

function formFromSong(song) {
  return {
    title: song.title || '', artist: song.artist || '', key: song.key || '', capo: String(song.capo || 0),
    tempo: song.tempo ? String(song.tempo) : '', time: song.time || '', tags: (song.tags || []).join(', '),
    copyright: song.copyright || '', notes: song.notes || '', content: song.content || '',
  };
}

export function mountEditor(el, ctx, id) {
  const { store } = ctx;
  const existing = id ? store.song(id) : null;
  if (id && !existing) {
    el.innerHTML = `<div class="page"><div class="empty"><h2>That song is not in your library</h2><p><a class="btn" href="#songs">Back to songs</a></p></div></div>`;
    return { destroy() {} };
  }
  const start = existing ? formFromSong(existing) : formFromSong(ctx.takeDraft() || {});
  // a new song arriving with words already in it (from Import) counts as unsaved
  let saved = JSON.stringify(existing ? start : formFromSong({}));
  let leaving = false;
  const tagNames = store.tags().map(t => t.name);

  el.innerHTML = `<div class="page editor">
    <div class="ed-head">
      <a class="back" href="${existing ? '#song-' + esc(id) : '#songs'}">‹ ${existing ? 'Back to song' : 'Songs'}</a>
      <h1 class="h1">${existing ? 'Edit song' : 'New song'}</h1>
      <div class="ed-actions">
        <button type="button" class="btn ghost" data-act="cancel">Cancel</button>
        <button type="button" class="btn primary" data-act="save">Save</button>
      </div>
    </div>
    <div class="draft-note" hidden></div>
    <form class="ed-grid" novalidate>
      <div class="ed-form">
        <div class="fields">
          <label class="fld wide"><span>Title <i aria-hidden="true">*</i></span><input name="title" required maxlength="200" autocomplete="off"></label>
          <label class="fld wide"><span>Artist or writer</span><input name="artist" maxlength="200" autocomplete="off"></label>
          <label class="fld"><span>Key</span><select name="key"><option value="">Not set</option>${KEY_CHOICES.map(k => `<option>${k}</option>`).join('')}</select></label>
          <label class="fld"><span>Capo</span><select name="capo">${Array.from({ length: 12 }, (_, i) => `<option value="${i}">${i ? i : 'None'}</option>`).join('')}</select></label>
          <label class="fld"><span>Tempo (bpm)</span><input name="tempo" inputmode="numeric" pattern="[0-9]*" maxlength="3" autocomplete="off"></label>
          <label class="fld"><span>Time</span><select name="time">${TIMES.map(t => `<option value="${t}">${t || 'Not set'}</option>`).join('')}</select></label>
          <label class="fld wide"><span>Tags <small>separated by commas</small></span><input name="tags" list="tag-list" autocomplete="off" placeholder="Hymn, Christmas, Opener…"></label>
          <datalist id="tag-list">${tagNames.map(t => `<option value="${esc(t)}">`).join('')}</datalist>
        </div>
        <div class="cho">
          <div class="cho-bar" role="toolbar" aria-label="Insert">
            <span class="cho-l">Chart</span>
            <button type="button" class="btn small" data-ins="verse">Verse</button>
            <button type="button" class="btn small" data-ins="chorus">Chorus</button>
            <button type="button" class="btn small" data-ins="bridge">Bridge</button>
            <button type="button" class="btn small" data-ins="comment">Note</button>
            <button type="button" class="btn small" data-ins="chord">[ ] Chord</button>
          </div>
          <p class="convert" hidden>This looks like chords written above the words. <button type="button" class="btn small" data-act="convert">Convert to chord chart</button></p>
          <label class="sr" for="ed-content">Words and chords</label>
          <textarea id="ed-content" name="content" spellcheck="false" autocapitalize="off" rows="22" placeholder="A[G]mazing [G7]grace, how [C]sweet the [G]sound&#10;That [G]saved a [Em]wretch like [D]me"></textarea>
          <details class="help">
            <summary>How to write a chart</summary>
            <ul>
              <li>Put each chord in square brackets just before the syllable it falls on: <code>A[G]mazing [G7]grace</code>.</li>
              <li>Name sections with a line such as <code>Verse 1</code>, <code>Chorus</code> or <code>Bridge</code>, or wrap them: <code>{start_of_chorus}</code> … <code>{end_of_chorus}</code>.</li>
              <li><code>{chorus}</code> on its own line repeats the last chorus. <code>{c: Slowly}</code> adds a note.</li>
              <li>Pasted chords written above the words can be converted with one button.</li>
            </ul>
          </details>
        </div>
        <div class="fields">
          <label class="fld wide"><span>Notes <small>shown under the song</small></span><textarea name="notes" rows="3"></textarea></label>
          <label class="fld wide"><span>Copyright or source</span><input name="copyright" maxlength="300" autocomplete="off"></label>
        </div>
      </div>
      <div class="ed-preview" aria-label="Preview">
        <p class="pv-l">Preview</p>
        <div class="pv"></div>
      </div>
    </form>
  </div>`;

  const form = el.querySelector('form');
  const $content = form.elements.content;
  const $preview = el.querySelector('.pv');
  const $convert = el.querySelector('.convert');
  const $draft = el.querySelector('.draft-note');

  const read = () => Object.fromEntries(FIELDS.map(f => [f, form.elements[f].value]));
  const write = data => {
    for (const f of FIELDS) {
      const input = form.elements[f];
      let v = data[f] ?? '';
      if (f === 'key' && v) {
        const k = parseKey(v);
        v = k ? k.name : '';
      }
      if (input.tagName === 'SELECT' && v && ![...input.options].some(o => o.value === v)) input.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(v)}</option>`);
      input.value = v;
    }
  };
  write(start);

  function preview() {
    const content = $content.value;
    const chords = chordsOf(parseChordPro(content));
    const keyInput = form.elements.key;
    keyInput.options[0].textContent = chords.length ? `Auto (${guessKey(chords)})` : 'Not set';
    const html = chartHtml({ id: '__preview', content }, { mapChord: c => c, lyricsOnly: false, numbers: false, expandChorus: false });
    $preview.innerHTML = `<h2 class="pv-t">${esc(form.elements.title.value || 'Untitled song')}</h2>${form.elements.artist.value ? `<p class="pv-a">${esc(form.elements.artist.value)}</p>` : ''}<div class="chart" style="--fs:16px">${html || '<p class="muted">Start typing the words and chords on the left.</p>'}</div>`;
    $convert.hidden = detectFormat(content) !== 'chords-over-lyrics';
  }

  const dirty = () => JSON.stringify(read()) !== saved;
  const saveDraft = debounce(() => {
    if (dirty()) local.set(draftKey(id), { at: Date.now(), data: read() });
    else local.remove(draftKey(id));
  }, 600);
  const refresh = debounce(preview, 150);

  form.addEventListener('input', () => { refresh(); saveDraft(); });
  form.addEventListener('change', () => { refresh(); saveDraft(); });
  form.addEventListener('submit', e => { e.preventDefault(); save(); });

  // An unsaved draft from an earlier visit
  const draft = local.get(draftKey(id));
  if (draft && draft.data && JSON.stringify(draft.data) !== saved) {
    $draft.hidden = false;
    $draft.innerHTML = `<p>You have unsaved changes from ${esc(timeAgo(draft.at))}.</p><button type="button" class="btn small" data-act="restore-draft">Restore them</button><button type="button" class="btn small ghost" data-act="drop-draft">Discard</button>`;
  }

  function insert(kind) {
    const ta = $content;
    const { selectionStart: a, selectionEnd: b, value } = ta;
    let text;
    let caret;
    if (kind === 'chord') {
      text = '[' + (value.slice(a, b) || '') + ']';
      ta.setRangeText(text, a, b, 'end');
      if (a === b) ta.setSelectionRange(a + 1, a + 1);
      ta.focus();
      refresh();
      saveDraft();
      return;
    }
    if (kind === 'comment') {
      const lineStart = value.lastIndexOf('\n', a - 1) + 1;
      ta.setRangeText('{c: }\n', lineStart, lineStart, 'end');
      ta.setSelectionRange(lineStart + 4, lineStart + 4);
      ta.focus();
      refresh();
      saveDraft();
      return;
    }
    const counts = (value.match(new RegExp(`\\{start_of_${kind}`, 'g')) || []).length;
    const label = kind === 'verse' ? `Verse ${counts + 1}` : kind === 'chorus' ? 'Chorus' : 'Bridge';
    const lineStart = value.lastIndexOf('\n', a - 1) + 1;
    const endIdx = value.indexOf('\n', Math.max(b - 1, a));
    const lineEnd = b > a ? (endIdx < 0 ? value.length : endIdx) : lineStart;
    const inner = b > a ? value.slice(lineStart, lineEnd) : '';
    text = `{start_of_${kind}: ${label}}\n${inner}${inner ? '\n' : '\n'}{end_of_${kind}}\n`;
    ta.setRangeText(text, lineStart, b > a ? Math.min(value.length, lineEnd + 1) : lineStart, 'end');
    caret = lineStart + `{start_of_${kind}: ${label}}\n`.length + inner.length;
    ta.setSelectionRange(caret, caret);
    ta.focus();
    refresh();
    saveDraft();
  }

  // Saves the form; returns the song's id, or null when the form is not ready.
  function persist() {
    const data = read();
    const title = data.title.trim();
    if (!title) {
      form.elements.title.focus();
      form.elements.title.setAttribute('aria-invalid', 'true');
      toast('Give the song a title first');
      return null;
    }
    form.elements.title.removeAttribute('aria-invalid');
    let content = data.content.replace(/\s+$/, '');
    // A pasted ChordPro file may carry its own details; let the form win where it has them.
    const { meta, body } = extractMeta(content);
    if (Object.keys(meta).length) content = body;
    const key = data.key || (meta.key && parseKey(meta.key) ? parseKey(meta.key).name : '') || guessKey(chordsOf(parseChordPro(content)));
    const song = {
      id: existing ? id : null,
      title,
      artist: data.artist.trim() || meta.artist || '',
      key,
      capo: Number(data.capo) || 0,
      tempo: Number(data.tempo) || (Number(meta.tempo) || null),
      time: data.time || meta.time || '',
      tags: data.tags.split(',').map(t => t.trim()).filter(Boolean),
      copyright: data.copyright.trim() || meta.copyright || '',
      notes: data.notes.trim(),
      content,
    };
    if (existing && existing.key && key !== existing.key && existing.transpose) song.transpose = 0;
    const newId = store.saveSong(song);
    saved = JSON.stringify(read());
    local.remove(draftKey(id));
    leaving = true;
    toast(existing ? 'Saved' : 'Song added to your library');
    return newId;
  }

  function save() {
    const newId = persist();
    if (newId) ctx.navigate('song-' + newId);
  }

  const onClick = async e => {
    const ins = e.target.closest('[data-ins]');
    if (ins) { insert(ins.dataset.ins); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'save') save();
    else if (act === 'cancel') {
      if (dirty() && !(await confirmDialog('Discard your changes?', 'What you typed since the last save will be lost.', 'Discard', true))) return;
      local.remove(draftKey(id));
      saved = JSON.stringify(read());
      leaving = true;
      ctx.navigate(existing ? 'song-' + id : 'songs');
    } else if (act === 'convert') {
      $content.value = chordsOverLyricsToChordPro($content.value);
      preview();
      saveDraft();
      toast('Converted. Check the chords landed on the right syllables.');
    } else if (act === 'restore-draft') {
      write(draft.data);
      $draft.hidden = true;
      preview();
    } else if (act === 'drop-draft') {
      local.remove(draftKey(id));
      $draft.hidden = true;
    }
  };
  el.addEventListener('click', onClick);

  const onKey = e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  };
  document.addEventListener('keydown', onKey);
  const onUnload = e => { if (!leaving && dirty()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);

  preview();
  setTimeout(() => (existing ? $content : form.elements.title).focus({ preventScroll: true }), 0);

  return {
    async canLeave() {
      if (leaving || !dirty()) return true;
      const r = await dialog({
        title: 'Leave without saving?',
        body: '<p>Your changes are kept as a draft in this browser, and offered again when you come back to this song.</p>',
        actions: [{ label: 'Save and leave', value: 'save', kind: 'primary' }, { label: 'Leave', value: 'leave' }],
        cancel: 'Keep editing',
      });
      if (!r) return false;
      if (r.value === 'save') return !!persist();
      leaving = true;
      return true;
    },
    destroy() {
      saveDraft.flush();
      el.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onUnload);
    },
  };
}
