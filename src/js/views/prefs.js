// Settings: how charts look, and the library's backup.
import { esc, plural, safeFilename, ymd } from '../util.js';
import { saveFile, canSaveFiles, inArtifact } from '../platform.js';
import { toast, copyOrShow, confirmDialog } from '../ui.js';
import { INSTRUMENT_LABEL } from './shared.js';
import { BUILTIN_SONGS } from '../library.js';
import { webImportAvailable, cleanRelay, fetchPage } from '../relay.js';
import { searchUrl, pageData } from '../webimport.js';

export function mountPrefs(el, ctx) {
  const { store } = ctx;

  function storageText() {
    const st = store.status();
    if (st.mode === 'db') return st.loading ? 'Loading your library…' : 'Your songs, sets and settings are saved to your account. They are private to you: other people who open this page see their own library, not yours.';
    if (st.mode === 'local') return st.message || 'Your songs, sets and settings are saved in this browser on this device. Save a backup now and then, or to move your library to another device.';
    return 'Loading your library…';
  }

  function render() {
    const p = store.prefs();
    const own = store.songs().filter(s => !s.builtin).length;
    const edited = store.songs().filter(s => s.builtin && s.edited).length;
    const hidden = store.hiddenStarters();
    const radio = (name, value, label, current) => `<label class="opt"><input type="radio" name="${name}" value="${value}"${current === value ? ' checked' : ''}><span>${esc(label)}</span></label>`;
    el.innerHTML = `<div class="page prefs">
      <h1 class="h1">Settings</h1>
      <section class="card">
        <h2 class="h2">Charts</h2>
        <fieldset class="optset"><legend>Chord diagrams</legend>${Object.entries(INSTRUMENT_LABEL).map(([v, l]) => radio('instrument', v, v === 'none' ? 'Don’t show' : l, p.instrument)).join('')}</fieldset>
        <fieldset class="optset"><legend>Chord names</legend>${radio('chordStyle', 'letters', 'Letters (G, C, D7)', p.chordStyle)}${radio('chordStyle', 'nashville', 'Nashville numbers (1, 4, 57)', p.chordStyle)}</fieldset>
        <label class="fld range"><span>Text size <output>${p.fontSize}px</output></span><input type="range" name="fontSize" min="13" max="40" step="1" value="${p.fontSize}"></label>
        <p class="sample" style="font-size:${p.fontSize}px"><span class="sg hc"><b class="ch">G</b><span class="ly">Amazing </span></span><span class="sg hc"><b class="ch">C</b><span class="ly">grace</span></span></p>
        <label class="fld range"><span>Auto-scroll speed <output>${p.scrollSpeed}</output></span><input type="range" name="scrollSpeed" min="1" max="10" step="1" value="${p.scrollSpeed}"></label>
        <label class="check"><input type="checkbox" name="columns"${p.columns ? ' checked' : ''}><span>Two columns when the screen is wide enough</span></label>
        <label class="check"><input type="checkbox" name="expandChorus"${p.expandChorus ? ' checked' : ''}><span>Write out repeated choruses in full</span></label>
      </section>
      <section class="card">
        <h2 class="h2">Your library</h2>
        <p>${esc(storageText())}</p>
        <p class="muted">${plural(store.songs().length, 'song')} (${own} added by you${edited ? `, ${edited} starter ${edited === 1 ? 'song' : 'songs'} edited` : ''}) and ${plural(store.sets().length, 'set')}.</p>
        <p class="row-btns">
          ${canSaveFiles() ? '<button type="button" class="btn" data-act="backup">Save a backup file</button>' : ''}
          <button type="button" class="btn" data-act="copy-backup">Copy backup</button>
          <a class="btn" href="#import">Restore a backup…</a>
          ${hidden ? `<button type="button" class="btn" data-act="restore">Bring back ${plural(hidden, 'hidden starter')}</button>` : ''}
        </p>
      </section>
      ${webImportAvailable ? `<section class="card relay">
        <h2 class="h2">Finding songs on the web</h2>
        <p>Import can search Ultimate Guitar and read chord pages for you. A web page may not read other sites itself, so the request goes through a relay. Without one of your own, Chordfolio uses shared public relays, which work with no setup but can be slow or down at times.</p>
        <label class="fld"><span>Relay address <small>leave empty to use the shared one</small></span><input name="relay" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://your-relay.your-name.workers.dev" value="${esc(p.relay || '')}"></label>
        <p class="row-btns"><button type="button" class="btn" data-act="test-relay">Test it</button><span class="relay-out muted" role="status"></span></p>
        <details class="bm-how">
          <summary>Set up your own relay (free, about five minutes)</summary>
          <ol>
            <li>Make a free account at <b>cloudflare.com</b>. Open <b>Workers &amp; Pages</b>, create a Worker, and deploy it as it is.</li>
            <li>Press <b>Edit code</b>, replace everything there with the relay code, and deploy. <button type="button" class="link" data-act="copy-relay">Copy the relay code</button></li>
            <li>Copy the Worker's address (it ends in <code>.workers.dev</code>) into the box above.</li>
          </ol>
          <p class="muted small">The relay fetches one page for each search and each song you add, and answers only this site. Sites can still refuse it; the browser button on the Import page always works.</p>
        </details>
      </section>` : ''}
      <section class="card about">
        <h2 class="h2">About the starter songs</h2>
        <p>The ${plural(BUILTIN_SONGS.length, 'song')} Chordfolio starts with are hymns, carols and folk songs whose words and music are in the public domain. Nothing else ships with Chordfolio. To add any other song, use <a href="#import">Import</a>${webImportAvailable ? ': search for it and press Add, or paste a chord sheet' : ': look it up on the web, copy its chords, and paste them in'}. Songs you bring in from other sites are for your own playing; their words and music belong to their writers.</p>
        <p class="muted">Keyboard: <kbd>/</kbd> searches songs. In a set, <kbd>←</kbd> <kbd>→</kbd> change song, and <kbd>Page Down</kbd> scrolls, then moves on at the end of a song, so page-turner pedals work.</p>
      </section>
    </div>`;
  }

  const onInput = e => {
    const t = e.target;
    if (t.type === 'range') {
      const out = t.closest('label').querySelector('output');
      if (out) out.textContent = t.name === 'fontSize' ? t.value + 'px' : t.value;
      if (t.name === 'fontSize') el.querySelector('.sample').style.fontSize = t.value + 'px';
    }
  };
  const onChange = e => {
    const t = e.target;
    if (t.type === 'radio') store.setPrefs({ [t.name]: t.value });
    else if (t.type === 'checkbox') store.setPrefs({ [t.name]: t.checked });
    else if (t.type === 'range') store.setPrefs({ [t.name]: Number(t.value) });
    else if (t.name === 'relay') {
      const clean = cleanRelay(t.value);
      if (t.value.trim() && !clean) { toast('That is not a web address. It should start with https://'); return; }
      store.setPrefs({ relay: clean });
      t.value = clean;
    }
  };
  const onClick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const json = () => JSON.stringify(store.exportBackup(), null, 1);
    if (b.dataset.act === 'backup') {
      try {
        await saveFile(safeFilename(`Chordfolio backup ${ymd(new Date())}`) + '.json', json(), 'application/json');
        if (!inArtifact) toast('Backup saved');
      } catch (err) {
        if (err && err.code !== 'declined') toast('The file could not be saved here. Use Copy backup instead.');
      }
    } else if (b.dataset.act === 'copy-backup') {
      copyOrShow(json(), 'Backup');
    } else if (b.dataset.act === 'test-relay') {
      const out = el.querySelector('.relay-out');
      const input = el.querySelector('[name=relay]');
      const relay = cleanRelay(input.value);
      out.textContent = 'Testing…';
      b.disabled = true;
      try {
        const html = await fetchPage(searchUrl('amazing grace'), { relay });
        out.textContent = pageData(html) ? `Working: Ultimate Guitar answered through ${relay ? 'your relay' : 'the shared relay'}.` : 'The relay answered, but not with a page Chordfolio can read.';
      } catch (err) {
        out.textContent = err && err.code === 'offline' ? 'You are offline.' : err && err.code === 'refused' ? 'The relay works, but Ultimate Guitar turned it away.' : relay ? 'No answer from your relay. Check the address, and that the relay code names this site.' : 'No answer from the shared relay just now.';
      }
      if (b.isConnected) b.disabled = false;
    } else if (b.dataset.act === 'copy-relay') {
      try {
        const res = await fetch('relay/worker.js');
        if (!res.ok) throw new Error('missing');
        copyOrShow(await res.text(), 'Relay code');
      } catch { toast('The relay code could not be loaded. It is the file relay/worker.js beside this page.'); }
    } else if (b.dataset.act === 'restore') {
      if (await confirmDialog('Bring back the starter songs and sample sets?', 'Any starter songs or sample sets you deleted are restored. Your own songs are not touched.', 'Bring them back')) store.restoreStarters();
    }
  };
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('click', onClick);
  render();
  return {
    update(what) {
      if (what === 'status' || what === 'songs' || what === 'sets') render();
      else if (what === 'prefs' && !el.contains(document.activeElement)) render();
    },
    destroy() {
      el.removeEventListener('input', onInput);
      el.removeEventListener('change', onChange);
      el.removeEventListener('click', onClick);
    },
  };
}
