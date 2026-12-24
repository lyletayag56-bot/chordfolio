// Bringing songs in: find one on the web, hear one from a recording, paste a chord sheet, or open
// ChordPro/text files and backups.
import { esc, plural, debounce } from '../util.js';
import { analyzeText } from '../importtext.js';
import { parseKey } from '../music.js';
import { chartHtml, display, chordMapper } from '../render.js';
import { toast, confirmDialog } from '../ui.js';
import { mountWebFind, mountBrowserButton } from './webfind.js';
import { mountHearing } from './hearing.js';
import { partsUsable } from './parts.js';

const FORMAT_NOTE = {
  chordpro: 'Reads as ChordPro: chords in square brackets.',
  'chords-over-lyrics': 'Chords written above the words: they will be placed on their syllables.',
  plain: 'No chords found: it will be saved as words only, and you can add chords later.',
};

const ACCEPT = '.cho,.chordpro,.chopro,.crd,.pro,.txt,.json,text/plain,application/json';

export function mountImport(el, ctx) {
  const { store } = ctx;
  let touched = {};
  let current = null;

  el.innerHTML = `<div class="page importer">
    <h1 class="h1">Import songs</h1>
    <section class="card find"></section>
    <section class="card bmk"></section>
    <section class="card hear"></section>
    <section class="card parts-card" hidden>
      <h2 class="h2">Practise with a recording <span class="pp-tag">Experimental</span></h2>
      <p>Split a recording into its parts (voice, drums, bass, guitar, piano and the rest), hear any of them alone or leave them out, slow it down, go over one part again and again with its chords moving along, and play it in a key that suits your voice. It runs on this device.</p>
      <p class="row-btns"><a class="btn" href="?parts#parts">Open the part player</a></p>
    </section>

    <section class="card paste">
      <h2 class="h2">Paste a chord sheet</h2>
      <p class="muted">Copied from a page, an email or a document.</p>
      <div class="paste-grid">
        <div class="paste-in">
          <label class="sr" for="paste-text">Chord sheet</label>
          <textarea id="paste-text" rows="16" spellcheck="false" autocapitalize="off" placeholder="Paste here: chords above the words, ChordPro, or just the words.&#10;&#10;G          C        G&#10;Amazing grace, how sweet the sound"></textarea>
          <p class="fmt muted" aria-live="polite"></p>
          <div class="fields">
            <label class="fld wide"><span>Title</span><input name="title" autocomplete="off"></label>
            <label class="fld wide"><span>Artist or writer</span><input name="artist" autocomplete="off"></label>
            <label class="fld"><span>Key</span><input name="key" autocomplete="off" maxlength="4"></label>
            <label class="fld"><span>Capo</span><input name="capo" inputmode="numeric" maxlength="2" autocomplete="off"></label>
          </div>
          <p class="row-btns">
            <button type="button" class="btn primary" data-act="save" disabled>Add to library</button>
            <button type="button" class="btn" data-act="edit" disabled>Open in editor</button>
            <button type="button" class="btn primary" data-act="restore-paste" hidden>Restore backup</button>
            <button type="button" class="btn ghost" data-act="clear">Clear</button>
          </p>
        </div>
        <div class="paste-out" aria-label="Preview"><p class="pv-l">Preview</p><div class="pv"><p class="muted">The chart appears here as you paste.</p></div></div>
      </div>
    </section>

    <section class="card files">
      <h2 class="h2">Open files</h2>
      <div class="drop" tabindex="-1">
        <p><b>Drop ChordPro or text files here</b>, or choose them: <code>.cho</code>, <code>.chordpro</code>, <code>.crd</code>, <code>.pro</code>, <code>.txt</code>. Several at once is fine.</p>
        <p class="muted">A Chordfolio backup (<code>.json</code>, from Settings) brings back songs and sets.</p>
        <label class="btn"><input type="file" multiple accept="${ACCEPT}" class="sr" id="files">Choose files…</label>
      </div>
      <div class="file-results" aria-live="polite"></div>
    </section>
  </div>`;

  const $text = el.querySelector('#paste-text');
  const $fmt = el.querySelector('.fmt');
  const $pv = el.querySelector('.pv');
  const $results = el.querySelector('.file-results');
  const fields = name => el.querySelector(`.paste [name=${name}]`);

  const webFind = mountWebFind(el.querySelector('.find'), ctx);
  mountBrowserButton(el.querySelector('.bmk'));
  const hearing = mountHearing(el.querySelector('.hear'), ctx);
  el.querySelector('.parts-card').hidden = !partsUsable;
  const isSound = f => /^(audio|video)\//.test(f.type) || /\.(mp3|m4a|wav|ogg|oga|flac|aac|opus|mp4|webm|mov)$/i.test(f.name);

  function pastedBackup(text) {
    if (!/^\s*\{/.test(text)) return null;
    try {
      const data = JSON.parse(text);
      return data && data.app === 'chordfolio' && Array.isArray(data.songs) ? data : null;
    } catch { return null; }
  }

  function analyze() {
    const text = $text.value;
    const ready = !!text.trim();
    const backup = ready && pastedBackup(text);
    el.querySelector('[data-act=save]').disabled = !ready || !!backup;
    el.querySelector('[data-act=edit]').disabled = !ready || !!backup;
    el.querySelector('[data-act=restore-paste]').hidden = !backup;
    if (backup) {
      current = null;
      $fmt.textContent = `This is a Chordfolio backup with ${plural(backup.songs.filter(s => s && !s.deleted).length, 'song')}.`;
      $pv.innerHTML = '<p class="muted">Restore it to bring its songs and sets into your library.</p>';
      return;
    }
    if (!ready) {
      current = null;
      $fmt.textContent = '';
      $pv.innerHTML = '<p class="muted">The chart appears here as you paste.</p>';
      return;
    }
    // A capo typed in by the viewer says what the pasted chords are played with, like one named in the sheet.
    current = analyzeText(text, '', { capo: touched.capo ? Number(fields('capo').value) || 0 : undefined });
    for (const f of ['title', 'artist', 'key', 'capo']) {
      if (touched[f]) continue;
      const v = current[f];
      fields(f).value = f === 'capo' ? (v ? String(v) : '') : v || '';
    }
    $fmt.textContent = FORMAT_NOTE[current.format] + (current.chords ? ` ${plural(current.chords, 'chord')} found.` : '');
    const key = parseKey(fields('key').value);
    const song = { id: '__import', content: current.content, key: key ? key.name : current.key, capo: current.capo };
    const d = display(song);
    const html = chartHtml(song, { mapChord: chordMapper(d, 'letters'), lyricsOnly: false, numbers: false, expandChorus: false });
    const capoNote = d.capo && d.key ? `<p class="hint">Capo ${d.capo}: ${esc(d.shapeKey)} shapes, sounding in ${esc(d.key)}.</p>` : '';
    $pv.innerHTML = `<h2 class="pv-t">${esc(fields('title').value || 'Untitled song')}</h2>${fields('artist').value ? `<p class="pv-a">${esc(fields('artist').value)}</p>` : ''}${capoNote}<div class="chart" style="--fs:16px">${html}</div>`;
  }
  const refresh = debounce(analyze, 200);
  $text.addEventListener('input', () => { refresh(); });
  el.querySelector('.paste .fields').addEventListener('input', e => {
    if (e.target.name) touched[e.target.name] = true;
    refresh();
  });

  function songFromForm() {
    analyze();
    if (!current) return null;
    const key = parseKey(fields('key').value);
    return {
      title: fields('title').value.trim() || 'Untitled song',
      artist: fields('artist').value.trim(),
      key: key ? key.name : current.key,
      capo: current.capo,
      tempo: current.tempo,
      time: current.time,
      tags: current.tags,
      copyright: current.copyright,
      notes: '',
      content: current.content,
    };
  }

  function clear() {
    $text.value = '';
    touched = {};
    for (const f of ['title', 'artist', 'key', 'capo']) fields(f).value = '';
    analyze();
  }

  const onClick = e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'save') {
      const song = songFromForm();
      if (!song) return;
      const id = store.saveSong({ ...song, id: null });
      clear();
      toast(`Added “${song.title}”`);
      ctx.navigate('song-' + id);
    } else if (b.dataset.act === 'edit') {
      const song = songFromForm();
      if (!song) return;
      ctx.setDraft(song);
      clear();
      ctx.navigate('new');
    } else if (b.dataset.act === 'restore-paste') {
      const data = pastedBackup($text.value);
      if (data) restoreBackup(data);
    } else if (b.dataset.act === 'clear') clear();
  };
  el.addEventListener('click', onClick);

  async function restoreBackup(data) {
    const nSongs = (data.songs || []).filter(s => s && !s.deleted).length;
    const nSets = (data.sets || []).filter(s => s && !s.deleted).length;
    const ok = await confirmDialog('Restore this backup?', `It holds ${plural(nSongs, 'song')} and ${plural(nSets, 'set')}. Songs and sets that are also in the backup are replaced by the backup's copy. Everything else in your library stays.`, 'Restore');
    if (!ok) return false;
    try {
      const r = store.importBackup(data);
      toast(`Restored ${plural(r.songs, 'song')} and ${plural(r.sets, 'set')}`);
      clear();
      return true;
    } catch {
      toast('That backup could not be read.');
      return false;
    }
  }

  async function openFiles(files) {
    // a recording goes to be listened to
    const sound = [...files].find(isSound);
    if (sound) { if (!hearing.take(sound)) toast('Finish with the recording in hand first'); return; }
    const list = [...files].filter(f => f.size < 3e6);
    if (!list.length) return;
    const songs = [];
    const problems = [];
    for (const file of list) {
      let text;
      try { text = await file.text(); } catch { problems.push(file.name); continue; }
      if (/\.json$/i.test(file.name) || /^\s*\{\s*"app"/.test(text)) {
        let data = null;
        try { data = JSON.parse(text); } catch { data = null; }
        if (!data || data.app !== 'chordfolio' || !Array.isArray(data.songs)) { problems.push(file.name); continue; }
        await restoreBackup(data);
        continue;
      }
      const a = analyzeText(text, file.name);
      if (!a.content.trim()) { problems.push(file.name); continue; }
      songs.push(a);
    }
    if (songs.length === 1 && !problems.length && list.length === 1) {
      // one song: show it in the paste box to check before adding
      $text.value = list[0] ? await list[0].text() : '';
      touched = {};
      analyze();
      if (!fields('title').value && songs[0].title) fields('title').value = songs[0].title;
      el.querySelector('.paste').scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('Check the song, then add it to your library');
      return;
    }
    const ids = store.importSongs(songs.map(s => ({ ...s, notes: '' })));
    const added = ids.map(id => store.song(id)).filter(Boolean);
    $results.innerHTML = (added.length ? `<p><b>Added ${plural(added.length, 'song')}:</b></p><ul class="added">${added.map(s => `<li><a href="#song-${esc(s.id)}">${esc(s.title)}</a>${s.artist ? ` · ${esc(s.artist)}` : ''}</li>`).join('')}</ul>` : '') +
      (problems.length ? `<p class="warn">Could not read: ${problems.map(esc).join(', ')}</p>` : '');
  }

  el.querySelector('#files').addEventListener('change', e => { openFiles(e.target.files); e.target.value = ''; });
  const drop = el.querySelector('.drop');
  const page = el.querySelector('.importer');
  page.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); drop.classList.add('over'); } });
  page.addEventListener('dragleave', e => { if (!page.contains(e.relatedTarget)) drop.classList.remove('over'); });
  page.addEventListener('drop', e => {
    if (!e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    drop.classList.remove('over');
    openFiles(e.dataTransfer.files);
  });

  return {
    update(what) { if (webFind.update) webFind.update(what); },
    destroy() { webFind.destroy(); hearing.destroy(); el.removeEventListener('click', onClick); },
  };
}
