// The app shell: routes on the URL fragment (#songs, #song-<id>, #sets, #set-<id>, #play-<id>, #new,
// #edit-<id>, #arrange-<set>.<item>, #import, #parts, #prefs), keeps the header and status line, and hands store changes to the view.
import { createStore } from './store.js';
import { registerServiceWorker, prepareDownloads, inArtifact } from './platform.js';
import { esc, session } from './util.js';
import { closePopover, hideToast } from './ui.js';
import { mountLibrary } from './views/songs.js';
import { mountEditor } from './views/editor.js';
import { mountImport } from './views/importer.js';
import { mountSets, mountSet } from './views/sets.js';
import { mountPlay } from './views/play.js';
import { mountArrange } from './views/arrange.js';
import { mountPrefs } from './views/prefs.js';
import { receiveSentSong, addWebSongOnce } from './views/webfind.js';
import { mountParts, mountPartsBar, partsRoute } from './views/parts.js';
import { toast } from './ui.js';
import { startTheme, toggleTheme, themeShown, watchTheme } from './theme.js';

const store = createStore();
const $view = document.getElementById('view');
const $status = document.getElementById('status');
const $banner = document.getElementById('banner');
const wideQuery = window.matchMedia('(min-width: 1000px)');

let draft = null;
const ctx = {
  store,
  view: { lyricsOnly: false },
  playIndex: null,
  wide: () => wideQuery.matches,
  navigate(hash) {
    if (location.hash.slice(1) === hash) route(parse(hash), true);
    else location.hash = hash;
  },
  webQuery: '',
  setDraft(song) { draft = song; },
  takeDraft() { const d = draft; draft = null; return d; },
};

function parse(hash) {
  let h = hash;
  try { h = decodeURIComponent(hash); } catch { /* keep as is */ }
  const m = /^(song|edit|set|play)-([a-z0-9][a-z0-9-]*)$/.exec(h);
  if (m) return { name: m[1], id: m[2] };
  // a song as one set plays it: the set, then the row of the set
  const a = /^arrange-([a-z0-9][a-z0-9-]*)\.([a-z0-9][a-z0-9-]*)$/.exec(h);
  if (a) return { name: 'arrange', id: a[1], item: a[2] };
  if (['new', 'import', 'sets', 'prefs', 'songs', 'receive', 'parts'].includes(h)) return { name: h };
  return { name: 'songs' };
}

const TAB = { receive: 'import', songs: 'songs', song: 'songs', edit: 'songs', new: 'songs', import: 'import', parts: 'import', sets: 'sets', set: 'sets', play: 'sets', arrange: 'sets', prefs: 'prefs' };
const TITLE = { songs: 'Songs', import: 'Import', parts: 'Part player', sets: 'Sets', prefs: 'Settings', new: 'New song' };

let current = { name: null, id: null, view: null, hash: '' };

// What a page is about: the set or song its address names. True for a page that names none.
const targetOf = r => (r.name === 'set' || r.name === 'play' || r.name === 'arrange' ? !!store.set(r.id) : r.name === 'edit' ? !!store.song(r.id) : true);

function mountFor(r, el) {
  // The page is drawn before the saved library has been read (a refresh, a link). Until it has, a set or song
  // that is not there yet is being loaded, not gone.
  if (!targetOf(r) && store.status().loading) {
    el.innerHTML = '<div class="page"><div class="empty"><p class="muted">Loading…</p></div></div>';
    return { waiting: true };
  }
  switch (r.name) {
    case 'songs':
    case 'song': return mountLibrary(el, ctx);
    case 'edit': return mountEditor(el, ctx, r.id);
    case 'new': return mountEditor(el, ctx, null);
    case 'import': return mountImport(el, ctx);
    case 'sets': return mountSets(el, ctx);
    case 'set': return mountSet(el, ctx, r.id);
    case 'play': return mountPlay(el, ctx, r.id);
    case 'arrange': return mountArrange(el, ctx, r.id, r.item);
    case 'prefs': return mountPrefs(el, ctx);
    case 'receive': return mountReceive(el);
    case 'parts': return mountParts(el, ctx);
    default: return mountLibrary(el, ctx);
  }
}

// The tab the "Add to Chordfolio" browser button opens: takes the song from the page it was pressed on.
function mountReceive(el) {
  el.innerHTML = '<div class="page"><div class="empty"><h2>Fetching the song…</h2><p>Taking it from the page you were on.</p></div></div>';
  const stop = receiveSentSong(ctx, (song, why) => {
    if (song) {
      const { id, had } = addWebSongOnce(ctx, song);
      ctx.navigate('song-' + id);
      if (had) toast(`“${song.title}” is already in your songs`);
      else toast(`Added “${song.title}”`, { action: 'Undo', onAction: () => { store.deleteSong(id); ctx.navigate('import'); } });
    } else {
      ctx.navigate('import');
      if (why === 'nochart') toast('No chord chart was found on that page. Select the chart’s text there, then press the button again.', { ms: 7000 });
      else if (why === 'timeout') toast('The song did not arrive. Go back to its page and press the button again.', { ms: 7000 });
    }
  });
  return { destroy: stop };
}

function route(r, force = false) {
  closePopover();
  const libraryRoute = n => n === 'songs' || n === 'song';
  const sameLibrary = libraryRoute(r.name) && libraryRoute(current.name) && current.view && !force;
  if (!sameLibrary) {
    if (current.view && current.view.destroy) current.view.destroy();
    // Each page is drawn in an element of its own, which goes when the page does. A page listens for presses
    // on its element; were that element kept for the next page, whatever a page forgot to stop listening to
    // would act on the next one (a set once took a press on a web result's Add as a song to add to itself).
    $view.innerHTML = '';
    const host = document.createElement('div');
    host.className = 'view-host';
    $view.append(host);
    current.view = mountFor(r, host);
    if (!libraryRoute(r.name)) window.scrollTo(0, 0);
  }
  current.name = r.name;
  current.id = r.id || null;
  current.missing = !targetOf(r);
  hideToast(900);
  partsRoute(r.name);
  current.hash = location.hash;
  if (current.view && current.view.route) current.view.route(r);
  document.body.dataset.route = r.name;
  for (const a of document.querySelectorAll('.nav a')) {
    const on = a.dataset.tab === TAB[r.name];
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const song = (r.name === 'song' || r.name === 'edit') && store.song(r.id);
  const set = (r.name === 'set' || r.name === 'play' || r.name === 'arrange') && store.set(r.id);
  document.title = (song ? song.title + ' · ' : set ? set.name + ' · ' : TITLE[r.name] && r.name !== 'songs' ? TITLE[r.name] + ' · ' : '') + 'Chordfolio';
}

let ignoreNext = false;
window.addEventListener('hashchange', async () => {
  if (ignoreNext) { ignoreNext = false; return; }
  const next = parse(location.hash.slice(1));
  if (current.view && current.view.canLeave) {
    const target = location.hash;
    const ok = await current.view.canLeave();
    if (!ok) {
      if (location.hash !== current.hash) { ignoreNext = true; location.hash = current.hash; }
      return;
    }
    if (location.hash !== target) return;
  }
  route(next);
});

function renderStatus() {
  const st = store.status();
  let text = '';
  let cls = '';
  if (st.loading) { text = 'Loading…'; cls = 'busy'; }
  else if (st.mode === 'db') { text = 'Saved to your account'; cls = 'ok'; }
  else if (st.mode === 'shared') {
    const sh = st.shared || {};
    text = `Shared: ${sh.name || ''}` + (sh.synced ? '' : sh.offline ? ' · offline' : ' · syncing…');
    cls = sh.synced ? 'ok' : sh.offline ? 'warn' : 'busy';
  }
  else if (st.mode === 'local') { text = inArtifact ? 'Saved in this browser only' : 'Saved in this browser'; cls = inArtifact ? 'warn' : 'ok'; }
  $status.className = 'status ' + cls;
  $status.textContent = text;
  $status.title = text;
  const note = st.error || (st.mode === 'local' && inArtifact ? st.message : '') || (st.loading && st.message !== 'Loading your library…' ? st.message : '');
  if (note) {
    $banner.hidden = false;
    $banner.innerHTML = `<p>${esc(note)}</p>${st.error ? '<button type="button" class="btn small ghost" data-act="dismiss">Dismiss</button>' : ''}`;
  } else {
    $banner.hidden = true;
    $banner.innerHTML = '';
  }
}
$banner.addEventListener('click', e => { if (e.target.closest('[data-act=dismiss]')) store.clearError(); });

store.subscribe(what => {
  if (what === 'status') renderStatus();
  // the set or song this page is about has arrived (or, once loading is over, turns out not to exist)
  if (current.missing && (what === 'songs' || what === 'sets' || what === 'status')) {
    const r = parse(location.hash.slice(1));
    if (targetOf(r) || (current.view && current.view.waiting && !store.status().loading)) route(r, true);
  }
  if (current.view && current.view.update) current.view.update(what);
  if (what === 'songs' || what === 'sets') {
    const r = parse(location.hash.slice(1));
    const song = (r.name === 'song' || r.name === 'edit') && store.song(r.id);
    const set = (r.name === 'set' || r.name === 'play' || r.name === 'arrange') && store.set(r.id);
    if (song || set) document.title = (song ? song.title : set.name) + ' · Chordfolio';
  }
});

wideQuery.addEventListener('change', () => { if (current.view && current.view.resize) current.view.resize(); });

document.addEventListener('keydown', e => {
  if (e.key === '/' && !e.target.closest('input, textarea, select, [contenteditable]') && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    if (current.view && current.view.focusSearch) current.view.focusSearch();
    else { location.hash = 'songs'; setTimeout(() => current.view && current.view.focusSearch && current.view.focusSearch(), 0); }
  }
});

document.getElementById('skip').addEventListener('click', () => $view.focus());

// the light and dark switch in the header
const $theme = document.getElementById('theme');
function renderTheme() {
  const to = themeShown() === 'dark' ? 'light' : 'dark';
  $theme.dataset.to = to;
  $theme.title = `Switch to ${to} mode`;
  $theme.setAttribute('aria-label', $theme.title);
}
startTheme();
renderTheme();
watchTheme(renderTheme);
$theme.addEventListener('click', toggleTheme);

mountPartsBar();
route(parse(location.hash.slice(1)));
renderStatus();
// said once, after the page reloads into or out of a shared library
const note = session.get('chordfolio.note', '');
if (note) { session.set('chordfolio.note', ''); setTimeout(() => toast(note, { ms: 5000 }), 300); }
setTimeout(() => {
  store.start();
  prepareDownloads().then(() => { if (current.view && current.view.update) current.view.update('status'); });
}, 0);
registerServiceWorker();
