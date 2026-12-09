// The library: search and filters on the left, the chosen song beside it on wide screens.
import { esc, plural, session, local, debounce } from '../util.js';
import { searchSongs, sortTitle, matchRanges, normalize } from '../search.js';
import { display } from '../render.js';
import { webSearch } from './shared.js';
import { webImportAvailable } from '../relay.js';
import { mountSong } from './song.js';

const LAST_KEY = 'chordfolio.lastSong';

function highlight(text, ranges) {
  if (!ranges || !ranges.length) return esc(text);
  let out = '';
  let at = 0;
  for (const [a, b] of ranges) {
    out += esc(text.slice(at, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>';
    at = b;
  }
  return out + esc(text.slice(at));
}

function snippetHtml(snippet) {
  if (!snippet) return '';
  let { text, ranges } = snippet;
  if (text.length > 90 && ranges.length) {
    const start = Math.max(0, ranges[0][0] - 30);
    text = (start ? '…' : '') + text.slice(start);
    ranges = ranges.map(([a, b]) => [a - start + (start ? 1 : 0), b - start + (start ? 1 : 0)]).filter(([a]) => a >= 0);
  }
  return `<span class="row-s">${highlight(text, ranges)}</span>`;
}

export function mountLibrary(el, ctx) {
  const { store } = ctx;
  const saved = session.get('chordfolio.lib', {});
  const state = { q: saved.q || '', tag: saved.tag || '', sort: saved.sort || 'title' };
  let songId = null;
  let songView = null;

  el.innerHTML = `<div class="lib">
    <aside class="list-pane" aria-label="Song library">
      <div class="lib-head">
        <h1 class="h1">Songs</h1>
        <a class="btn primary" href="#new">New song</a>
      </div>
      <div class="search">
        <input type="search" id="lib-q" placeholder="Title, artist, words…" autocomplete="off" spellcheck="false" aria-label="Search songs" value="${esc(state.q)}">
      </div>
      <div class="filters">
        <div class="chips" role="group" aria-label="Filter by tag"></div>
        <label class="sort"><span class="sr">Sort</span><select id="lib-sort" aria-label="Sort songs">
          <option value="title">A–Z by title</option><option value="artist">By artist</option><option value="recent">Recently edited</option>
        </select></label>
      </div>
      <p class="count" aria-live="polite"></p>
      <ul class="rows" role="list"></ul>
      <div class="webfind"></div>
    </aside>
    <section class="detail-pane" aria-label="Song"></section>
  </div>`;
  const $q = el.querySelector('#lib-q');
  const $sort = el.querySelector('#lib-sort');
  const $chips = el.querySelector('.chips');
  const $rows = el.querySelector('.rows');
  const $count = el.querySelector('.count');
  const $web = el.querySelector('.webfind');
  const $detail = el.querySelector('.detail-pane');
  const $lib = el.querySelector('.lib');
  $sort.value = state.sort;

  const remember = () => session.set('chordfolio.lib', state);

  function visibleSongs() {
    let list = store.songs();
    if (state.tag === '__mine') list = list.filter(s => !s.builtin);
    else if (state.tag) list = list.filter(s => (s.tags || []).includes(state.tag));
    return list;
  }

  function renderChips() {
    const tags = store.tags();
    const mine = store.songs().some(s => !s.builtin);
    if (state.tag && state.tag !== '__mine' && !tags.some(t => t.name === state.tag)) state.tag = '';
    const chip = (value, label) => `<button type="button" class="chip" data-tag="${esc(value)}" aria-pressed="${state.tag === value}">${esc(label)}</button>`;
    $chips.innerHTML = chip('', 'All') + (mine ? chip('__mine', 'Added by me') : '') + tags.map(t => chip(t.name, t.name)).join('');
  }

  function renderRows() {
    const q = state.q.trim();
    const pool = visibleSongs();
    let results = searchSongs(pool, q);
    if (!q) {
      const by = state.sort;
      results.sort((a, b) => {
        if (by === 'recent') return (b.song.updatedAt || 0) - (a.song.updatedAt || 0) || sortTitle(a.song.title).localeCompare(sortTitle(b.song.title));
        if (by === 'artist') return sortTitle(a.song.artist || '~').localeCompare(sortTitle(b.song.artist || '~')) || sortTitle(a.song.title).localeCompare(sortTitle(b.song.title));
        return sortTitle(a.song.title).localeCompare(sortTitle(b.song.title));
      });
    }
    const terms = normalize(q).split(' ').filter(Boolean);
    $rows.innerHTML = results.map(({ song, snippet }) => {
      const d = display(song);
      const title = terms.length ? highlight(song.title, matchRanges(song.title, terms)) : esc(song.title);
      const artist = song.artist ? (terms.length ? highlight(song.artist, matchRanges(song.artist, terms)) : esc(song.artist)) : '';
      return `<li><a class="row${song.id === songId ? ' sel' : ''}" href="#song-${esc(song.id)}"${song.id === songId ? ' aria-current="page"' : ''}>
        <span class="row-t">${title}</span>
        <span class="row-k" title="Key">${esc(d.key)}</span>
        ${artist ? `<span class="row-a">${artist}</span>` : ''}
        ${snippetHtml(snippet)}
      </a></li>`;
    }).join('');
    const total = store.songs().length;
    if (!total) {
      $count.innerHTML = '';
      $rows.innerHTML = `<li class="none"><p><b>Your library is empty.</b></p><p>Write a song, paste one in, or bring the starter songs back.</p>
        <p class="row-btns"><a class="btn" href="#new">New song</a><a class="btn" href="#import">Import</a>${store.hiddenStarters() ? '<button type="button" class="btn" data-act="restore">Restore starter songs</button>' : ''}</p></li>`;
    } else if (!results.length) {
      $count.textContent = q ? `Nothing in your library matches “${q}”.` : 'No songs with this tag.';
    } else {
      $count.textContent = q || state.tag ? `${plural(results.length, 'song')} of ${total}` : plural(total, 'song');
    }
    if (q) {
      const links = webSearch(q);
      $web.innerHTML = webImportAvailable
        ? `<div class="webfind-box"><p><b>Looking for something else?</b> Find “${esc(q)}” on the web and add it with one press.</p>
        <p class="row-btns"><button type="button" class="btn primary" data-act="web">Search the web</button></p></div>`
        : `<div class="webfind-box"><p><b>Looking for something else?</b> Find “${esc(q)}” chords on the web, copy them, and paste them into <a href="#import">Import</a>.</p>
        <p class="row-btns"><a class="btn" href="${esc(links.google)}" target="_blank" rel="noopener">Search Google ↗</a><a class="btn" href="${esc(links.ug)}" target="_blank" rel="noopener">Ultimate Guitar ↗</a></p></div>`;
    } else {
      $web.innerHTML = '';
    }
  }

  function renderList() {
    renderChips();
    renderRows();
  }

  let wanted = null; // the song the address asks for, which may not have been loaded yet
  function showSong(id) {
    wanted = id;
    songId = id;
    const target = id || (ctx.wide() ? local.get(LAST_KEY) : null);
    const showId = target && store.song(target) ? target : ctx.wide() ? (visibleSongs()[0] || store.songs()[0] || {}).id : null;
    $lib.classList.toggle('has-song', !!id);
    if (id) local.set(LAST_KEY, id);
    if (!showId) {
      if (songView) { songView.destroy(); songView = null; }
      $detail.innerHTML = ctx.wide() ? '<div class="empty"><h2>No song chosen</h2><p>Pick a song from the list, or add one.</p></div>' : '';
      renderRows();
      return;
    }
    if (songView) songView.show(showId);
    else songView = mountSong($detail, ctx, showId);
    songId = showId;
    renderRows();
    if (id) {
      if (!ctx.wide()) window.scrollTo(0, 0);
      else {
        const top = $detail.getBoundingClientRect().top + window.scrollY - 70;
        if (window.scrollY > top) window.scrollTo(0, Math.max(0, top));
        const sel = $rows.querySelector('.sel');
        if (sel) sel.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  const search = debounce(() => { remember(); renderRows(); }, 120);
  $q.addEventListener('input', () => { state.q = $q.value; search(); });
  $q.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      search.flush();
      const first = $rows.querySelector('a.row');
      if (first) first.click();
    } else if (e.key === 'Escape' && $q.value) {
      $q.value = '';
      state.q = '';
      search.flush();
    }
  });
  $sort.addEventListener('change', () => { state.sort = $sort.value; remember(); renderRows(); });
  $chips.addEventListener('click', e => {
    const b = e.target.closest('[data-tag]');
    if (!b) return;
    state.tag = b.dataset.tag === state.tag ? '' : b.dataset.tag;
    remember();
    renderList();
  });
  $web.addEventListener('click', e => {
    if (!e.target.closest('[data-act=web]')) return;
    ctx.webQuery = $q.value.trim();
    ctx.navigate('import');
  });
  $rows.addEventListener('click', e => {
    if (e.target.closest('[data-act=restore]')) store.restoreStarters();
  });

  renderList();

  return {
    route(params) { showSong(params.name === 'song' ? params.id : null); },
    update(what) {
      if (what === 'songs' || what === 'status') renderList();
      // the song the address names was not loaded yet when the page was drawn
      if (what === 'songs' && wanted && songId !== wanted && store.song(wanted)) showSong(wanted);
      if (songView) songView.update(what);
      if (what === 'songs' && songId && !store.song(songId) && !$lib.classList.contains('has-song')) showSong(null);
    },
    resize() { showSong($lib.classList.contains('has-song') ? songId : null); },
    focusSearch() { $q.focus(); $q.select(); },
    destroy() { if (songView) songView.destroy(); },
  };
}
