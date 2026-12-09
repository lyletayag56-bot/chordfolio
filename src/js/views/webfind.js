// Finding songs on the web from inside the app: search Ultimate Guitar or give a link to any chord page, and
// add the song with one press. Also the "Add to Chordfolio" browser button, which sends the song from a page
// the viewer has open. Neither can work inside a Claude artifact, which may not reach other sites.
import { esc, session } from '../util.js';
import { fetchPage, webImportAvailable } from '../relay.js';
import { searchUrl, pageData, searchResults, extractSong, cleanUrl, hostOf } from '../webimport.js';
import { chartHtml, display, chordMapper } from '../render.js';
import { toast, dialog, copyOrShow } from '../ui.js';
import { webSearch } from './shared.js';

const KEPT = 'chordfolio.webfind';
const FIELDS = ['title', 'artist', 'key', 'capo', 'tempo', 'time', 'tags', 'copyright', 'notes', 'content'];

// The song already in the library that is this one: the same title by the same artist, however it is spelled out.
const plain = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
export function sameSong(ctx, title, artist) {
  const t = plain(title);
  const a = /^misc\b/i.test(artist || '') ? '' : plain(artist); // a catch-all artist is dropped when the song is added
  if (!t) return null;
  return ctx.store.songs().find(s => plain(s.title) === t && plain(s.artist) === a) || null;
}

// Adds a song found on the web, once: a song the library already holds is not added again. Returns
// { id, had } where had says it was there already.
export function addWebSongOnce(ctx, song) {
  const there = sameSong(ctx, song.title, song.artist);
  return there ? { id: there.id, had: true } : { id: addWebSong(ctx, song), had: false };
}

export function addWebSong(ctx, song) {
  const fields = { id: null };
  for (const f of FIELDS) fields[f] = song[f];
  return ctx.store.saveSong(fields);
}

function failText(e, what) {
  const code = e && e.code;
  if (code === 'offline') return 'You are offline. Connect to the internet to look for songs.';
  if (code === 'refused') return `${what} turned the request away. Try again in a while, or open the page yourself and use the browser button below.`;
  if (e && e.own) return 'Your relay did not deliver the page. Check its address in Settings, or try again.';
  return 'The shared relays did not answer just now. Try again in a moment, or set up your own relay in Settings for a dependable connection.';
}

const looksLikeLink = q => /^https?:\/\//i.test(q) || (/^[^\s]+\.[a-z]{2,}(\/\S*)?$/i.test(q) && !/\s/.test(q));

function previewHtml(song) {
  const d = display({ id: '__web', content: song.content, key: song.key, capo: song.capo });
  const html = chartHtml({ id: '__web', content: song.content }, { mapChord: chordMapper(d, 'letters'), lyricsOnly: false, numbers: false, expandChorus: false });
  const facts = [d.key ? `Key of ${d.key}` : '', d.capo ? `capo ${d.capo} (${d.shapeKey} shapes)` : '', hostOf(song.source)].filter(Boolean).map(esc).join(' · ');
  return `${song.artist ? `<p class="pv-a">${esc(song.artist)}</p>` : ''}<p class="muted small">${facts}</p><div class="chart web-pv" style="--fs:16px">${html}</div>`;
}

// The search box, its results, and what to do when a song is not found.
export function mountWebFind(card, ctx) {
  const kept = session.get(KEPT, {});
  if (!webImportAvailable) {
    card.innerHTML = `<h2 class="h2">Find a song on the web</h2>
      <p class="muted">Look the song up, copy the chords from the page, and paste them below. Searching and adding with one press works on the website version of Chordfolio only: this Claude page is not allowed to reach other sites.</p>
      <form class="find-row" role="search">
        <label class="sr" for="find-q">Song to look for</label>
        <input id="find-q" type="search" placeholder="Song title and artist" autocomplete="off" value="${esc(kept.q || '')}">
        <a class="btn" data-link="google" target="_blank" rel="noopener" href="#">Search Google ↗</a>
        <a class="btn" data-link="ug" target="_blank" rel="noopener" href="#">Ultimate Guitar ↗</a>
      </form>`;
    const $q = card.querySelector('#find-q');
    const links = () => {
      const l = webSearch($q.value.trim() || 'song');
      card.querySelector('[data-link=google]').href = l.google;
      card.querySelector('[data-link=ug]').href = l.ug;
      session.set(KEPT, { q: $q.value.trim() });
    };
    $q.addEventListener('input', links);
    card.querySelector('form').addEventListener('submit', e => { e.preventDefault(); card.querySelector('[data-link=google]').click(); });
    links();
    return { destroy() {} };
  }

  let results = Array.isArray(kept.results) ? kept.results : null;
  let shownFor = kept.shownFor || '';
  const added = new Map(Object.entries(kept.added || {}));
  const songs = new Map();
  let ctl = null;

  card.innerHTML = `<h2 class="h2">Find a song on the web</h2>
    <p class="muted">Search Ultimate Guitar, or paste the link to a chord page from any site. Press <b>Add</b> and the song is in your library.</p>
    <form class="find-row" role="search">
      <label class="sr" for="find-q">Song title and artist, or a link</label>
      <input id="find-q" type="search" placeholder="Song title and artist, or a link to a chord page" autocomplete="off" enterkeyhint="search" value="${esc(kept.q || '')}">
      <button class="btn primary" data-act="find">Search</button>
    </form>
    <p class="find-status" role="status"></p>
    <ol class="wr" role="list"></ol>
    <p class="find-more muted small" hidden></p>`;
  const $q = card.querySelector('#find-q');
  const $status = card.querySelector('.find-status');
  const $list = card.querySelector('.wr');
  const $more = card.querySelector('.find-more');
  const relay = () => ctx.store.prefs().relay || '';
  const remember = () => session.set(KEPT, { q: $q.value.trim(), results, shownFor, added: Object.fromEntries(added) });

  function status(text, kind = '') {
    $status.className = 'find-status ' + kind;
    $status.textContent = text;
  }

  function rowHtml(r, i) {
    const kept = added.get(r.url);
    const there = kept && ctx.store.song(kept) ? null : sameSong(ctx, r.title, r.artist);
    const id = there ? there.id : kept;
    const stars = r.votes ? `★ ${r.rating.toFixed(1)} (${r.votes.toLocaleString()})` : '';
    const facts = [r.kind, r.version > 1 ? `version ${r.version}` : '', stars, r.key ? `key of ${r.key}` : ''].filter(Boolean);
    const meta = facts.join(' · ');
    return `<li class="wr-row">
      <button type="button" class="wr-main" data-preview="${i}" title="Look at this version">
        <span class="wr-t">${esc(r.title)}</span>
        <span class="wr-a">${esc(r.artist)}</span>
        <span class="wr-m">${facts.map(f => `<span>${esc(f)}</span>`).join(' · ')}</span>
      </button>
      ${id && ctx.store.song(id) ? `<a class="btn small" href="#song-${esc(id)}" title="Already in your songs">Open</a>` : `<button type="button" class="btn small primary" data-web-add="${i}" aria-label="Add ${esc(r.title)}, ${esc(meta)}">Add</button>`}
    </li>`;
  }

  function renderResults() {
    $list.innerHTML = (results || []).map(rowHtml).join('');
    const l = webSearch(shownFor || $q.value.trim() || 'song');
    $more.hidden = results === null;
    $more.innerHTML = results === null ? '' : `Not the one? Open <a href="${esc(l.ug)}" target="_blank" rel="noopener">Ultimate Guitar ↗</a> or <a href="${esc(l.google)}" target="_blank" rel="noopener">Google ↗</a>, and add the song from its page with the browser button below.`;
  }

  async function load(url) {
    if (songs.has(url)) return songs.get(url);
    const html = await fetchPage(url, { relay: relay(), signal: ctl && ctl.signal });
    const song = extractSong({ url, html });
    if (!song) throw { code: 'nochart' };
    songs.set(url, song);
    return song;
  }

  function begin() {
    if (ctl) ctl.abort();
    ctl = new AbortController();
    return ctl;
  }

  async function search() {
    const q = $q.value.trim();
    if (!q) { $q.focus(); return; }
    if (looksLikeLink(q)) { openLink(q); return; }
    const mine = begin();
    status('Searching Ultimate Guitar…', 'busy');
    card.querySelector('[data-act=find]').disabled = true;
    try {
      const html = await fetchPage(searchUrl(q), { relay: relay(), signal: mine.signal });
      const data = pageData(html);
      if (!data) throw { code: 'unreadable' };
      results = searchResults(data);
      shownFor = q;
      status(results.length ? `${results.length} ${results.length === 1 ? 'version' : 'versions'} found for “${q}”.` : `Nothing found for “${q}”. Check the spelling, or try the title alone.`);
    } catch (e) {
      if (mine.signal.aborted) return;
      // results for an earlier search would read as the answer to this one
      if (q !== shownFor) { results = null; shownFor = ''; }
      status(e && e.code === 'unreadable' ? 'Ultimate Guitar answered with a page Chordfolio could not read. Try again, or use the browser button below.' : failText(e, 'Ultimate Guitar'), 'bad');
    } finally {
      if (ctl === mine) card.querySelector('[data-act=find]').disabled = false;
    }
    if (mine.signal.aborted) return;
    remember();
    renderResults();
  }

  async function preview(song, onAdd) {
    const r = await dialog({
      title: song.title,
      body: previewHtml(song),
      actions: [{ label: 'Add to my songs', value: 'add', kind: 'primary' }, { label: 'Add and edit', value: 'edit' }],
      cancel: 'Close',
      wide: true,
    });
    if (!r) return;
    const id = onAdd();
    if (r.value === 'edit') ctx.navigate('edit-' + id);
  }

  function add(song, url) {
    const { id, had } = addWebSongOnce(ctx, song);
    added.set(url, id);
    // the song is in: the search has done its work, so the list closes and the box is empty for the next one
    if (!had) {
      results = null;
      shownFor = '';
      $q.value = '';
      status('');
    }
    remember();
    renderResults();
    toast(had ? `“${song.title}” is already in your songs` : `Added “${song.title}”`, { action: 'Open', onAction: () => ctx.navigate('song-' + id) });
    return id;
  }

  async function openLink(text) {
    const url = cleanUrl(text);
    if (!url) { status('That does not look like a link to a page.', 'bad'); return; }
    const mine = begin();
    status(`Reading the page at ${hostOf(url)}…`, 'busy');
    try {
      const song = await load(url);
      if (mine.signal.aborted) return;
      status('');
      preview(song, () => add(song, url));
    } catch (e) {
      if (mine.signal.aborted) return;
      status(e && e.code === 'nochart' ? `No chord chart was found on that page at ${hostOf(url)}. Open it yourself and use the browser button below, or copy the chart and paste it.` : failText(e, hostOf(url)), 'bad');
    }
  }

  async function onRow(i, wantPreview, button) {
    const r = results && results[i];
    if (!r) return;
    const mine = begin();
    const label = button.textContent;
    if (!wantPreview) { button.disabled = true; button.textContent = 'Adding…'; }
    status(`Fetching “${r.title}”…`, 'busy');
    try {
      const got = await load(r.url);
      if (mine.signal.aborted) return;
      // the search result names the song and artist better than a chart's own first lines
      const song = { ...got, title: r.title || got.title, artist: /^misc\b/i.test(r.artist) ? got.artist : r.artist || got.artist };
      status('');
      if (wantPreview) preview(song, () => add(song, r.url));
      else add(song, r.url);
    } catch (e) {
      if (mine.signal.aborted) return;
      status(e && e.code === 'nochart' ? 'That version has no chart Chordfolio can read. Try another version.' : failText(e, 'Ultimate Guitar'), 'bad');
      if (!wantPreview && button.isConnected) { button.disabled = false; button.textContent = label; }
    }
  }

  card.querySelector('form').addEventListener('submit', e => { e.preventDefault(); search(); });
  $list.addEventListener('click', e => {
    const a = e.target.closest('[data-web-add]');
    const p = e.target.closest('[data-preview]');
    if (a) onRow(Number(a.dataset.webAdd), false, a);
    else if (p) onRow(Number(p.dataset.preview), true, p);
  });
  $q.addEventListener('input', remember);
  renderResults();
  if (results && shownFor) status(`${results.length} ${results.length === 1 ? 'version' : 'versions'} found for “${shownFor}”.`);

  const asked = ctx.webQuery;
  if (asked) {
    ctx.webQuery = '';
    $q.value = asked;
    search();
  }
  return {
    update(what) { if (what === 'songs') renderResults(); },
    destroy() { if (ctl) ctl.abort(); },
  };
}

// --- the browser button ---------------------------------------------------------------------

const appUrl = () => location.origin + location.pathname;

// Runs on the chord page: gathers what holds the chart and hands it to Chordfolio in a new tab.
export function bookmarklet(app = appUrl()) {
  const code = `(()=>{const A=${JSON.stringify(app)},s=document.querySelector('.js-store'),p={chordfolio:1,url:location.href,title:document.title,store:s?s.getAttribute('data-content'):'',pres:[...document.querySelectorAll('pre')].map(e=>e.innerText).filter(t=>t.length>80).slice(0,8),selection:String(getSelection())},w=window.open(A+'#receive');if(!w){alert('Allow pop-ups on this site so the song can be sent to Chordfolio.');return}const h=e=>{if(e.source===w&&e.data==='chordfolio-ready'){removeEventListener('message',h);w.postMessage(p,new URL(A).origin)}};addEventListener('message',h)})()`;
  return 'javascript:' + encodeURIComponent(code);
}

export function mountBrowserButton(card) {
  if (!webImportAvailable) { card.hidden = true; return; }
  const href = bookmarklet();
  card.innerHTML = `<h2 class="h2">One-press button for your browser</h2>
    <p>For songs the search above cannot fetch, and for any other chord site. Set it up once; after that, open a song's page anywhere and press the button: the song lands in your library, with no copying.</p>
    <p class="bm-row"><a class="btn primary bm" href="${esc(href)}" title="Drag me to your bookmarks bar">Add to Chordfolio</a> <span class="muted">← drag this to your bookmarks bar</span></p>
    <details class="bm-how">
      <summary>On a phone or tablet</summary>
      <ol>
        <li>Press <b>Copy the button's code</b> below.</li>
        <li>Bookmark this page, then edit the bookmark: name it <b>Add to Chordfolio</b> and replace its address with the code you copied.</li>
        <li>On a song's page, open your bookmarks and choose <b>Add to Chordfolio</b>. In Chrome on Android, type its name in the address bar and pick the bookmark.</li>
      </ol>
      <p><button type="button" class="btn" data-act="copy-bm">Copy the button's code</button></p>
    </details>
    <p class="muted small">If a page sets its chart in an unusual way, select the chart's text first, then press the button. Your browser may ask to allow a pop-up the first time.</p>`;
  card.querySelector('.bm').addEventListener('click', e => {
    e.preventDefault();
    toast('Drag this button to your bookmarks bar, then press it on a song page.');
  });
  card.querySelector('[data-act=copy-bm]').addEventListener('click', () => copyOrShow(href, 'Code'));
}

// A tab opened by the browser button asks the page that opened it for the song.
export function receiveSentSong(ctx, onDone) {
  const from = window.opener;
  if (!webImportAvailable || !from) { onDone(null, 'none'); return () => {}; }
  let done = false;
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const finish = (song, why) => { done = true; clearInterval(ping); clearTimeout(giveUp); window.removeEventListener('message', onMessage); onDone(song, why); };
  const onMessage = e => {
    if (done || e.source !== from || !e.data || e.data.chordfolio !== 1) return;
    const p = e.data;
    let song = null;
    try {
      song = extractSong({
        url: cleanUrl(text(p.url, 2000)),
        title: text(p.title, 300),
        store: text(p.store, 4e6),
        pres: Array.isArray(p.pres) ? p.pres.slice(0, 8).map(t => text(t, 2e5)).filter(Boolean) : [],
        selection: text(p.selection, 2e5),
      });
    } catch { song = null; }
    finish(song, song ? '' : 'nochart');
  };
  window.addEventListener('message', onMessage);
  const say = () => { try { from.postMessage('chordfolio-ready', '*'); } catch { /* the other page has gone */ } };
  const ping = setInterval(say, 250);
  const giveUp = setTimeout(() => finish(null, 'timeout'), 15000);
  say();
  return () => { if (!done) { done = true; clearInterval(ping); clearTimeout(giveUp); window.removeEventListener('message', onMessage); } };
}
