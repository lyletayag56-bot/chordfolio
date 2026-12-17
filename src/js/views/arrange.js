// A song as one set plays it: words and chords of its own, kept with the set. The song in the library is not
// changed. Parts of other songs can be put into it (a medley), and its chords moved, all of them or only the
// lines that are selected.
import { esc, debounce } from '../util.js';
import { parseChordPro, chordsOf, splitParts, partName, partText, shiftChords, fromNoteText } from '../chordpro.js';
import { KEY_CHOICES, guessKey, parseKey, transposeKey, keyDistance } from '../music.js';
import { chartHtml, display, keyOptions } from '../render.js';
import { searchSongs, sortTitle } from '../search.js';
import { toast, confirmDialog, dialog } from '../ui.js';
import { OWN_MAX } from '../store.js';
import { itemSong, ownStart } from './shared.js';
import { insertInto } from './editor.js';

const FIELDS = ['title', 'key', 'content'];
const hasChords = text => /\[[^[\]*][^[\]]*\]/.test(text);

// Asks which parts of which song to take. Resolves { title, parts, key, written, where } or null.
//   chartKey   the key of the chart they go into
//   places     the parts of that chart, to choose where the new ones go
function pickParts(store, { chartKey, places }) {
  let song = null;
  let parts = [];
  let query = '';
  return dialog({
    title: 'Add parts of another song',
    wide: true,
    body: `<div class="ap-find">
        <label class="sr" for="ap-q">Find the song to take parts from</label>
        <input id="ap-q" type="search" placeholder="Find the song to take parts from" autocomplete="off">
        <ul class="add-rows ap-songs" role="list"></ul>
      </div>
      <div class="ap-parts" hidden></div>`,
    actions: [{ label: 'Add to chart', value: 'ok', kind: 'primary' }],
    onOpen: d => {
      const $q = d.querySelector('#ap-q');
      const $songs = d.querySelector('.ap-songs');
      const $find = d.querySelector('.ap-find');
      const $parts = d.querySelector('.ap-parts');
      const $ok = d.querySelector('.dlg-a button[value=ok]');
      const sync = () => { $ok.disabled = !song || !d.querySelector('.ap-list input:checked'); };
      function listSongs() {
        let found = searchSongs(store.songs(), query);
        if (!query.trim()) found.sort((a, b) => sortTitle(a.song.title).localeCompare(sortTitle(b.song.title)));
        found = found.slice(0, 60);
        $songs.innerHTML = found.length ? found.map(({ song: s }) => `<li><button type="button" class="add-row" data-ap-song="${esc(s.id)}">
          <span class="ar-t">${esc(s.title)}</span><span class="ar-a">${esc(s.artist || '')}</span><span class="ar-k">${esc(display(s).key)}</span>
          <span class="ar-plus">Choose</span>
        </button></li>`).join('') : `<li class="none muted">No songs match “${esc(query)}”.</li>`;
      }
      function showParts() {
        const dsp = display(song);
        const keys = keyOptions(dsp.written).map(o => o.key);
        const chart = parseKey(chartKey) ? parseKey(chartKey).name : '';
        $parts.innerHTML = `<p class="ap-song"><b>${esc(song.title)}</b> <button type="button" class="link" data-ap-back>Choose another song</button></p>
          ${parts.length ? `<ul class="ap-list" role="list">${parts.map((p, i) => `<li><label class="check"><input type="checkbox" value="${i}">
            <span class="ap-n">${esc(partName(p))}</span>${(p.repeats || p).words && (p.label || p.repeats || p.kind !== 'none') ? `<span class="ap-w muted">${esc((p.repeats || p).words)}</span>` : ''}</label></li>`).join('')}</ul>
          <div class="fields ap-opts">
            ${keys.length ? `<label class="fld wide"><span>Key for these parts</span><select name="apkey">${keys.map(k => `<option value="${esc(k)}"${k === dsp.key ? ' selected' : ''}>${esc(k)}${k === dsp.key ? ' · as in your songs' : ''}${k === chart && k !== dsp.key ? ' · key of this chart' : ''}</option>`).join('')}</select></label>` : ''}
            <label class="fld wide"><span>Put them</span><select name="apwhere"><option value="end">At the end</option>${places.map((p, i) => `<option value="${i}">Before ${esc(partName(p))}</option>`).join('')}</select></label>
          </div>` : '<p class="muted">This song has no words or chords yet.</p>'}`;
      }
      function choose(id) {
        song = id ? store.song(id) : null;
        parts = song ? splitParts(song.content) : [];
        $find.hidden = !!song;
        $parts.hidden = !song;
        if (song) showParts(); else { $parts.innerHTML = ''; $q.focus(); }
        sync();
      }
      $q.addEventListener('input', debounce(() => { query = $q.value; listSongs(); }, 120));
      $q.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
      d.querySelector('.dlg-b').addEventListener('click', e => {
        const s = e.target.closest('[data-ap-song]');
        if (s) { choose(s.dataset.apSong); return; }
        if (e.target.closest('[data-ap-back]')) choose(null);
      });
      d.querySelector('.dlg-b').addEventListener('change', sync);
      listSongs();
      sync();
      $q.focus();
    },
    collect: d => {
      const picked = [...d.querySelectorAll('.ap-list input:checked')].map(i => parts[Number(i.value)]).filter(Boolean);
      if (!song || !picked.length) return false;
      const key = d.querySelector('[name=apkey]');
      return { title: song.title, parts: picked, key: key ? key.value : '', written: display(song).written, where: d.querySelector('[name=apwhere]').value };
    },
  }).then(r => (r ? r.data : null));
}

export function mountArrange(el, ctx, setId, itemId) {
  const { store } = ctx;
  const set = store.set(setId);
  const item = set && set.items.find(i => i.id === itemId);
  const song = item && itemSong(store, item);
  if (!song) {
    el.innerHTML = `<div class="page"><div class="empty"><h2>That song is not in this set</h2><p>It may have been removed.</p><p><a class="btn" href="${set ? '#set-' + esc(setId) : '#sets'}">${set ? 'Back to the set' : 'All sets'}</a></p></div></div>`;
    return { destroy() {} };
  }
  const had = !!item.own;
  const library = store.song(item.songId);
  const start = ownStart(store, item);
  let saved = JSON.stringify(start);
  let leaving = false;

  el.innerHTML = `<div class="page editor arrange">
    <div class="ed-head">
      <a class="back" href="#set-${esc(setId)}">‹ ${esc(set.name)}</a>
      <h1 class="h1">Change for this set</h1>
      <div class="ed-actions">
        <button type="button" class="btn ghost" data-act="cancel">Cancel</button>
        <button type="button" class="btn primary" data-act="save">Save</button>
      </div>
    </div>
    <p class="own-note">What you change here is for <b>${esc(set.name)}</b> only. ${library ? `<b>${esc(library.title)}</b> in your songs stays as it is.` : 'This song is no longer in your songs; this set keeps its own copy.'}${had && library ? ' <button type="button" class="link" data-act="drop">Use the song from your songs again</button>' : ''}</p>
    <form class="ed-grid" novalidate>
      <div class="ed-form">
        <div class="fields">
          <label class="fld wide"><span>Title <small>shown in this set</small></span><input name="title" maxlength="200" autocomplete="off"></label>
          <label class="fld"><span>Key</span><select name="key"><option value="">Not set</option>${KEY_CHOICES.map(k => `<option>${k}</option>`).join('')}</select></label>
        </div>
        <div class="cho">
          <div class="cho-bar own-tools">
            <button type="button" class="btn small" data-act="parts">Add parts of another song</button>
            <span class="tg" role="group" aria-label="Move chords">
              <button type="button" class="ib" data-act="chords-down" aria-label="Move chords down">−</button>
              <span class="tg-v">Chords</span>
              <button type="button" class="ib" data-act="chords-up" aria-label="Move chords up">+</button>
            </span>
            <span class="own-scope muted small" aria-live="polite"></span>
          </div>
          <div class="cho-bar" role="toolbar" aria-label="Insert">
            <span class="cho-l">Chart</span>
            <button type="button" class="btn small" data-ins="verse">Verse</button>
            <button type="button" class="btn small" data-ins="chorus">Chorus</button>
            <button type="button" class="btn small" data-ins="bridge">Bridge</button>
            <button type="button" class="btn small" data-ins="comment">Note</button>
            <button type="button" class="btn small" data-ins="chord">[ ] Chord</button>
          </div>
          <label class="sr" for="own-content">Words and chords for this set</label>
          <textarea id="own-content" name="content" spellcheck="false" autocapitalize="off" rows="22"></textarea>
          <details class="help">
            <summary>How this works</summary>
            <ul>
              <li>Take out, repeat or reorder parts, and change any chord: only this set is changed.</li>
              <li><b>Add parts of another song</b> puts the verses or choruses you tick into this chart, in the key you choose, to make one chart of two songs.</li>
              <li><b>Chords − +</b> moves every chord down or up. Select some lines first to move only their chords.</li>
              <li>The key chosen for this song on the set’s page still moves the whole chart.</li>
              <li>While playing the set, the <b>− +</b> beside “From …” changes the key of the added song’s parts alone.</li>
            </ul>
          </details>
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
  const $key = form.elements.key;
  const $preview = el.querySelector('.pv');
  const $scope = el.querySelector('.own-scope');

  const read = () => Object.fromEntries(FIELDS.map(f => [f, form.elements[f].value]));
  function setKey(v) {
    const k = parseKey(v);
    const name = k ? k.name : '';
    if (name && ![...$key.options].some(o => o.value === name)) $key.insertAdjacentHTML('beforeend', `<option value="${esc(name)}">${esc(name)}</option>`);
    $key.value = name;
  }
  form.elements.title.value = start.title;
  $content.value = start.content;
  setKey(start.key);
  // what the form reads back is what counts as unchanged
  saved = JSON.stringify(read());

  const chartKey = () => $key.value || guessKey(chordsOf(parseChordPro($content.value)));

  function preview() {
    const content = $content.value;
    const chords = chordsOf(parseChordPro(content));
    $key.options[0].textContent = chords.length ? `Auto (${guessKey(chords)})` : 'Not set';
    const html = chartHtml({ id: '__own', content }, { mapChord: c => c, lyricsOnly: false, numbers: false, expandChorus: false });
    $preview.innerHTML = `<h2 class="pv-t">${esc(form.elements.title.value || song.title)}</h2><div class="chart" style="--fs:16px">${html || '<p class="muted">This chart is empty.</p>'}</div>`;
  }
  function scope() {
    const some = $content.selectionEnd > $content.selectionStart;
    $scope.textContent = some ? 'of the lines selected' : 'of the whole chart';
  }

  const dirty = () => JSON.stringify(read()) !== saved;
  const refresh = debounce(preview, 150);
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  form.addEventListener('submit', e => { e.preventDefault(); save(); });
  for (const ev of ['select', 'keyup', 'pointerup', 'touchend', 'focus', 'input']) $content.addEventListener(ev, scope);
  const onSelection = () => { if (document.activeElement === $content) scope(); };
  document.addEventListener('selectionchange', onSelection);

  function moveChords(by) {
    const { selectionStart: a, selectionEnd: b, value } = $content;
    if (b > a) {
      const piece = value.slice(a, b);
      if (!hasChords(piece)) { toast('There are no chords in the lines you selected'); return; }
      $content.setRangeText(shiftChords(piece, by), a, b, 'select');
      $content.focus();
    } else {
      if (!hasChords(value)) { toast('This chart has no chords yet'); return; }
      const to = $key.value ? transposeKey($key.value, by) : '';
      $content.value = shiftChords(value, by, to);
      if (to) setKey(to);
      toast(`All chords moved ${by > 0 ? 'up' : 'down'}${chartKey() ? ' · now in ' + chartKey() : ''}`);
    }
    scope();
    preview();
  }

  async function addParts() {
    const places = splitParts($content.value);
    const got = await pickParts(store, { chartKey: chartKey(), places });
    if (!got) return;
    const semis = got.key ? keyDistance(got.written, got.key) : 0;
    // each part says where it is from and in what key: play mode puts a key control for them at that note
    const note = fromNoteText(got.title, parseKey(got.written) ? got.written : '');
    const block = got.parts.map(p => shiftChords(partText(p, { note }), semis, got.key)).join('\n\n');
    let lines = $content.value.split('\n');
    let spots = places;
    // "{chorus}" means the chorus before it. With another song's chorus going in, the ones already here are
    // written out in full first, so that each goes on meaning its own.
    if (got.parts.some(p => (p.repeats || p).kind === 'chorus') && places.some(p => p.repeats)) {
      for (const p of places.slice().reverse()) if (p.repeats) lines.splice(p.from, p.to - p.from, ...partText(p).split('\n'));
      spots = splitParts(lines.join('\n'));
      if (spots.length !== places.length) spots = [];
    }
    const at = got.where === 'end' || !spots[Number(got.where)] ? lines.length : spots[Number(got.where)].from;
    const before = lines.slice(0, at).join('\n').replace(/\s+$/, '');
    const after = lines.slice(at).join('\n').replace(/^\s*\n/, '');
    const head = before ? before + '\n\n' : '';
    $content.value = head + block + '\n' + (after.trim() ? '\n' + after : '');
    // the new lines are left selected, so that Chords − + moves them alone
    $content.focus({ preventScroll: true });
    $content.setSelectionRange(head.length, head.length + block.length);
    const total = $content.value.split('\n').length;
    $content.scrollTop = Math.max(0, (head.split('\n').length - 3) / total * $content.scrollHeight);
    scope();
    preview();
    toast(`Added ${got.parts.length === 1 ? partName(got.parts[0]) : got.parts.length + ' parts'} from “${got.title}”`);
  }

  // Saves the form into the set; false when it could not be.
  function persist() {
    const data = read();
    const content = data.content.replace(/\s+$/, '');
    if (content.length > OWN_MAX) {
      toast(`This chart is too long to keep with the set (${content.length.toLocaleString()} letters; ${OWN_MAX.toLocaleString()} at most). Take some parts out.`, { ms: 6000 });
      return false;
    }
    const cur = store.set(setId);
    if (!cur || !cur.items.some(i => i.id === itemId)) { toast('This song is no longer in the set'); return false; }
    // the chart is written in the key the set showed it in, so the set's own key for it starts afresh
    const items = cur.items.map(i => {
      if (i.id !== itemId) return i;
      const { key, ...rest } = i;
      return { ...rest, own: { title: data.title.trim() || song.title, key: data.key, content } };
    });
    store.patchSet(setId, { items });
    saved = JSON.stringify(read());
    leaving = true;
    return true;
  }

  function save() {
    // nothing changed and nothing kept yet: the set goes on showing the song from the library
    if (!had && !dirty()) { leaving = true; ctx.navigate('set-' + setId); return; }
    if (!persist()) return;
    ctx.navigate('set-' + setId);
    toast('Saved for this set only');
  }

  async function drop() {
    if (!(await confirmDialog('Use the song from your songs again?', `The changes made for ${set.name} are removed, and the set shows “${library.title}” as it is in your songs.`, 'Remove changes', true))) return;
    const cur = store.set(setId);
    const now = cur && cur.items.find(i => i.id === itemId);
    if (!now) return;
    const before = cur.items;
    // keep playing it in the key the set had it in
    const shown = display(itemSong(store, now), { setKey: now.key }).key;
    const lib = display(library);
    const keep = shown && shown !== lib.key && keyOptions(lib.written).some(o => o.key === shown) ? shown : '';
    store.patchSet(setId, { items: before.map(i => {
      if (i.id !== itemId) return i;
      const { own, key, ...rest } = i;
      return keep ? { ...rest, key: keep } : rest;
    }) });
    leaving = true;
    ctx.navigate('set-' + setId);
    toast('The set shows the song from your songs again', { action: 'Undo', onAction: () => store.patchSet(setId, { items: before }) });
  }

  const onClick = async e => {
    const ins = e.target.closest('[data-ins]');
    if (ins) { insertInto($content, ins.dataset.ins); scope(); preview(); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'save') save();
    else if (act === 'cancel') {
      if (dirty() && !(await confirmDialog('Discard your changes?', 'What you changed since the last save will be lost.', 'Discard', true))) return;
      leaving = true;
      ctx.navigate('set-' + setId);
    } else if (act === 'chords-up' || act === 'chords-down') moveChords(act === 'chords-up' ? 1 : -1);
    else if (act === 'parts') addParts();
    else if (act === 'drop') drop();
  };
  el.addEventListener('click', onClick);
  const onKey = e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  };
  document.addEventListener('keydown', onKey);
  const onUnload = e => { if (!leaving && dirty()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);

  preview();
  scope();

  return {
    async canLeave() {
      if (leaving || !dirty()) return true;
      const r = await dialog({
        title: 'Leave without saving?',
        body: '<p>The changes you made to this song for the set have not been saved.</p>',
        actions: [{ label: 'Save and leave', value: 'save', kind: 'primary' }, { label: 'Leave', value: 'leave' }],
        cancel: 'Keep editing',
      });
      if (!r) return false;
      if (r.value === 'save') return persist();
      leaving = true;
      return true;
    },
    destroy() {
      el.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('selectionchange', onSelection);
      window.removeEventListener('beforeunload', onUnload);
    },
  };
}
