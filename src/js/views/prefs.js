// Settings: how charts look, the library's backup, and sharing a library between devices.
import { esc, plural, safeFilename, ymd, session } from '../util.js';
import { saveFile, canSaveFiles, inArtifact } from '../platform.js';
import { themeChoice, setTheme, watchTheme } from '../theme.js';
import { toast, copyOrShow, confirmDialog } from '../ui.js';
import { INSTRUMENT_LABEL } from './shared.js';
import { BUILTIN_SONGS } from '../library.js';
import { webImportAvailable, cleanRelay, fetchPage } from '../relay.js';
import { searchUrl, pageData } from '../webimport.js';
import { sharingAvailable, connectShare, MIN_NAME, MIN_PASSWORD } from '../share.js';

export function mountPrefs(el, ctx) {
  const { store } = ctx;
  // what is typed into the sharing form, kept while the page redraws around it
  const form = { mode: 'join', name: '', password: '', bring: false, busy: false, out: '', bad: false };

  function storageText() {
    const st = store.status();
    if (st.mode === 'db') return st.loading ? 'Loading your library…' : 'Your songs, sets and settings are saved to your account. They are private to you: other people who open this page see their own library, not yours.';
    if (st.mode === 'shared') return `This device is showing the shared library “${st.shared.name}”. Changes made here reach the other devices, and theirs reach this one. This device's own library is kept aside and comes back when you leave the shared one.`;
    if (st.mode === 'local') return st.message || 'Your songs, sets and settings are saved in this browser on this device. Save a backup now and then, or to move your library to another device.';
    return 'Loading your library…';
  }

  function shareLine(sh) {
    if (sh.offline) return 'Offline. Changes are kept on this device and sent when it is back online.';
    if (!sh.caught) return 'Connecting…';
    if (sh.pending) return `Sending ${plural(sh.pending, 'change')}…`;
    return `In step with the other devices (${sh.caught} of ${sh.stores} stores reachable).`;
  }

  function shareCard() {
    if (!sharingAvailable) return '';
    const sh = store.status().shared;
    if (sh) {
      return `<section class="card share">
        <h2 class="h2">Shared library</h2>
        <p class="share-name"><b>${esc(sh.name)}</b></p>
        <p class="share-state" role="status">${esc(shareLine(sh))}</p>
        ${sh.refused ? `<p class="muted small">One store refused a change (“${esc(sh.refused)}”). The other stores still have it.</p>` : ''}
        <p class="muted">To connect another device: open Chordfolio on it, go to Settings, choose <b>Join a shared library</b>, and enter this library's name and its password. Anyone who has both can read and change the library, so give them only to people you trust.</p>
        <p class="row-btns"><button type="button" class="btn" data-act="share-leave">Leave this library</button></p>
      </section>`;
    }
    const create = form.mode === 'create';
    return `<section class="card share">
      <h2 class="h2">Shared library</h2>
      <p>Keep one library on several devices, or share one with your band. Only devices where the library's name and password are entered can open it: songs and sets are encrypted on the device before they are sent, and the password never leaves it.</p>
      <form class="share-form">
        <fieldset class="optset"><legend>What to do</legend>
          <label class="opt"><input type="radio" name="shareMode" value="join"${create ? '' : ' checked'}><span>Join a shared library</span></label>
          <label class="opt"><input type="radio" name="shareMode" value="create"${create ? ' checked' : ''}><span>Start a new one</span></label>
        </fieldset>
        <label class="fld"><span>Library name</span><input name="shareName" autocomplete="off" autocapitalize="words" spellcheck="false" maxlength="60" placeholder="${create ? 'For example: Sunday Band' : 'The name it was given'}" value="${esc(form.name)}"></label>
        <label class="fld"><span>Password <small>${create ? `at least ${MIN_PASSWORD} characters; longer is safer` : 'capitals matter'}</small></span><input name="sharePass" type="password" autocomplete="off" value="${esc(form.password)}"></label>
        <label class="check"><input type="checkbox" name="shareBring"${form.bring ? ' checked' : ''}><span>${create ? 'Start it with the songs and sets on this device' : 'Also add this device’s songs and sets to it'}</span></label>
        <p class="row-btns"><button class="btn primary" data-act="share-go"${form.busy ? ' disabled' : ''}>${form.busy ? 'Working…' : create ? 'Start sharing' : 'Join'}</button><span class="share-out ${form.bad ? 'bad' : 'muted'}" role="status">${esc(form.out)}</span></p>
      </form>
      <p class="muted small">This device's own library is kept as it is, and comes back when you leave the shared one. The shared copy is held, encrypted, by public stores run by other people; every connected device also keeps the whole library and puts back anything a store loses. Choose a password that is hard to guess and keep it somewhere safe: it cannot be shown again or recovered.</p>
    </section>`;
  }

  const SHARE_ERRORS = {
    name: `Give the library a name of at least ${MIN_NAME} characters.`,
    password: `Use a password of at least ${MIN_PASSWORD} characters.`,
    unreachable: 'None of the stores could be reached. Check your connection and try again.',
    notfound: 'No shared library has that name and password. Check both, letter for letter; capitals matter in the password.',
    storage: 'This browser would not save the library (its storage is full or blocked).',
  };

  async function shareGo(joinIfExists = false) {
    if (form.busy) return;
    const create = form.mode === 'create';
    Object.assign(form, { busy: true, bad: false, out: create ? 'Checking that the name is free…' : 'Looking for the library…' });
    render();
    try {
      const r = await connectShare({ name: form.name, password: form.password, create, bring: form.bring, joinIfExists });
      session.set('chordfolio.note', r.found ? `Joined “${r.name}”: ${plural(r.found, 'shared item')} found.` : `“${r.name}” is ready. Join it from your other devices with the same name and password.`);
      form.password = '';
      location.hash = 'songs';
      location.reload();
    } catch (e) {
      const code = e && e.code;
      form.busy = false;
      if (code === 'exists') {
        form.out = '';
        render();
        if (await confirmDialog('That library already exists', `A shared library with this name and password already holds ${plural(e.found, 'item')}. Join it instead?`, 'Join it')) { form.mode = 'join'; return shareGo(true); }
        return;
      }
      Object.assign(form, { bad: true, out: SHARE_ERRORS[code] || 'The shared library could not be opened. Try again.' });
      render();
    }
  }

  async function shareLeave() {
    const sh = store.status().shared;
    if (!sh) return;
    const unsent = sh.pending ? ` ${plural(sh.pending, 'change')} not yet sent from this device would be lost.` : '';
    if (!await confirmDialog(`Leave “${sh.name}”?`, `This device goes back to its own library. The shared library stays as it is for the other devices, and you can join it again with its name and password.${unsent}`, 'Leave', true)) return;
    store.leaveShared();
    session.set('chordfolio.note', `You left “${sh.name}”. This is this device's own library again.`);
    location.hash = 'songs';
    location.reload();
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
        <h2 class="h2">Appearance</h2>
        <fieldset class="optset"><legend>Light or dark</legend>${radio('theme', 'auto', 'Match this device', themeChoice())}${radio('theme', 'light', 'Light', themeChoice())}${radio('theme', 'dark', 'Dark', themeChoice())}</fieldset>
        <p class="muted small">The button at the top right of every screen switches between the two. The choice is kept on this device.</p>
      </section>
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
      ${shareCard()}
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
    if (t.name === 'shareName') form.name = t.value;
    else if (t.name === 'sharePass') form.password = t.value;
    if (t.type === 'range') {
      const out = t.closest('label').querySelector('output');
      if (out) out.textContent = t.name === 'fontSize' ? t.value + 'px' : t.value;
      if (t.name === 'fontSize') el.querySelector('.sample').style.fontSize = t.value + 'px';
    }
  };
  const onChange = e => {
    const t = e.target;
    if (t.name === 'shareMode') { form.mode = t.value; form.bring = t.value === 'create'; form.out = ''; render(); return; }
    if (t.name === 'shareBring') { form.bring = t.checked; return; }
    if (t.name === 'shareName' || t.name === 'sharePass') return;
    if (t.name === 'theme') { setTheme(t.value); return; }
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
    if (b.dataset.act === 'share-go') { e.preventDefault(); shareGo(); return; }
    if (b.dataset.act === 'share-leave') { shareLeave(); return; }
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
  const onSubmit = e => { if (e.target.closest('.share-form')) { e.preventDefault(); shareGo(); } };
  el.addEventListener('submit', onSubmit);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('click', onClick);
  // the header's switch may be pressed while this screen is open
  const unwatch = watchTheme(() => {
    const r = el.querySelector(`input[name=theme][value=${themeChoice()}]`);
    if (r) r.checked = true;
  });
  render();
  return {
    update(what) {
      // while something is being typed, only the sharing line is refreshed: redrawing would take the cursor
      const typing = el.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && /^(text|url|password|search|)$/.test(document.activeElement.type || '');
      if (typing) {
        const sh = store.status().shared;
        const line = el.querySelector('.share-state');
        if (what === 'status' && sh && line) line.textContent = shareLine(sh);
      } else if (what === 'status' || what === 'songs' || what === 'sets') render();
      else if (what === 'prefs' && !el.contains(document.activeElement)) render();
    },
    destroy() {
      unwatch();
      el.removeEventListener('submit', onSubmit);
      el.removeEventListener('input', onInput);
      el.removeEventListener('change', onChange);
      el.removeEventListener('click', onClick);
    },
  };
}
