// Playing a set: one song at a time in its set key, large, with next/previous by button, arrow keys,
// page-turner pedals (Page Up/Down) or a swipe.
import { esc, clamp, session } from '../util.js';
import { display } from '../render.js';
import { moveAdded } from '../chordpro.js';
import { closePopover } from '../ui.js';
import { keepAwake, toggleFullscreen, fullscreenSupported } from '../platform.js';
import { songBody, chordPopover, capoHint } from './song.js';
import { createAutoscroll, itemSong, MISSING } from './shared.js';

export function mountPlay(el, ctx, setId) {
  const { store } = ctx;
  const posKey = 'chordfolio.play.' + setId;
  let index = ctx.playIndex ?? session.get(posKey, 0);
  ctx.playIndex = null;
  let scrolling = false;
  const auto = createAutoscroll(on => { scrolling = on; syncScroll(); });

  function syncScroll() {
    const b = el.querySelector('[data-act=scroll]');
    if (b) { b.setAttribute('aria-pressed', String(scrolling)); b.textContent = scrolling ? 'Pause' : 'Scroll'; }
  }

  function render(keepScroll = false) {
    const set = store.set(setId);
    closePopover();
    if (!set) {
      el.innerHTML = '<div class="page"><div class="empty"><h2>That set is gone</h2><p><a class="btn" href="#sets">All sets</a></p></div></div>';
      return;
    }
    const n = set.items.length;
    if (!n) {
      el.innerHTML = `<div class="page"><div class="empty"><h2>${esc(set.name)} has no songs yet</h2><p><a class="btn primary" href="#set-${esc(setId)}">Add songs</a></p></div></div>`;
      return;
    }
    index = clamp(index, 0, n - 1);
    session.set(posKey, index);
    const item = set.items[index];
    const song = itemSong(store, item);
    const why = song ? '' : store.songMissing(item.songId) || 'gone';
    const prefs = store.prefs();
    const titleOf = i => {
      const s = set.items[i] && itemSong(store, set.items[i]);
      return s ? s.title : 'Missing song';
    };
    const d = song ? display(song, { setKey: item.key }) : null;
    el.innerHTML = `<div class="play">
      <header class="play-top">
        <a class="btn ghost" href="#set-${esc(setId)}">Done</a>
        <p class="play-pos"><span class="play-set">${esc(set.name)}</span> <span class="muted">${index + 1} of ${n}</span></p>
        <span class="play-tools">
          <span class="tg" role="group" aria-label="Key">
            <button type="button" class="ib" data-act="down" aria-label="Key down"${d && d.written ? '' : ' disabled'}>−</button>
            <output class="tg-v keyv">${esc(d && d.key ? d.key : '—')}</output>
            <button type="button" class="ib" data-act="up" aria-label="Key up"${d && d.written ? '' : ' disabled'}>+</button>
          </span>
          <span class="tg" role="group" aria-label="Text size">
            <button type="button" class="ib" data-act="smaller" aria-label="Smaller text">A−</button>
            <button type="button" class="ib" data-act="bigger" aria-label="Larger text">A+</button>
          </span>
          <button type="button" class="btn" data-act="lyrics" aria-pressed="${!!ctx.view.lyricsOnly}" title="Show the words without the chords">Lyrics<span class="lg"> only</span></button>
          <button type="button" class="btn" data-act="scroll" aria-pressed="${scrolling}">${scrolling ? 'Pause' : 'Scroll'}</button>
          ${fullscreenSupported() ? '<button type="button" class="btn" data-act="full">Full screen</button>' : ''}
        </span>
      </header>
      <article class="play-song">
        ${song ? `
          <header class="song-head">
            <h1 class="song-t">${esc(song.title)}</h1>
            <p class="facts">${d.key ? `<span class="keychip">Key of ${esc(d.key)}</span>` : ''}${item.own ? '<span class="it-own">Set version</span>' : ''}${d.capo ? `<span>Capo ${d.capo}</span>` : ''}${song.artist ? `<span>${esc(song.artist)}</span>` : ''}${song.time ? `<span>${esc(song.time)}</span>` : ''}${song.tempo ? `<span>${esc(song.tempo)} bpm</span>` : ''}</p>
          </header>
          ${d.capo ? capoHint(d) : ''}
          ${songBody(song, d, prefs, ctx.view, { setNote: item.notes || '', partKeys: !!item.own })}`
        : `<div class="empty missing-song"><h2>${MISSING[why][0]}</h2><p>${MISSING[why][2]}</p></div>`}
      </article>
      <nav class="play-nav" aria-label="Songs in this set">
        <button type="button" class="pn prev" data-act="prev"${index === 0 ? ' disabled' : ''}><small>Previous</small><span>${index > 0 ? esc(titleOf(index - 1)) : 'Start of set'}</span></button>
        <button type="button" class="pn next" data-act="next"${index === n - 1 ? ' disabled' : ''}><small>Next</small><span>${index < n - 1 ? esc(titleOf(index + 1)) : 'End of set'}</span></button>
      </nav>
    </div>`;
    if (!keepScroll) window.scrollTo(0, 0);
  }

  function go(by) {
    const set = store.set(setId);
    if (!set) return;
    const next = clamp(index + by, 0, set.items.length - 1);
    if (next === index) return;
    auto.stop();
    index = next;
    render();
  }

  function changeKey(by) {
    const set = store.set(setId);
    const item = set && set.items[index];
    const song = item && itemSong(store, item);
    if (!song) return;
    const d = display(song, { setKey: item.key });
    if (!d.written) return;
    const target = display(song, { transpose: d.transpose + by }).key;
    store.patchSet(setId, { items: set.items.map((it, i) => (i === index ? { ...it, key: target } : it)) });
  }

  // Moves the parts taken from another song, by the buttons at their "From …" note; the rest of the chart stays.
  function movePart(n, by) {
    const set = store.set(setId);
    const item = set && set.items[index];
    if (!item || !item.own) return;
    const d = display(itemSong(store, item), { setKey: item.key });
    const content = moveAdded(item.own.content, n, by, d.written);
    if (!content || content === item.own.content) return;
    store.patchSet(setId, { items: set.items.map((it, i) => (i === index ? { ...it, own: { ...it.own, content } } : it)) });
  }

  const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  const atTop = () => window.scrollY <= 2;
  const onKey = e => {
    if (e.target.closest && e.target.closest('input, textarea, select, dialog')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === 'ArrowRight') { e.preventDefault(); go(1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (k === 'PageDown' || (k === ' ' && !e.shiftKey)) {
      e.preventDefault();
      if (atBottom()) go(1);
      else window.scrollBy({ top: window.innerHeight * 0.8, behavior: 'smooth' });
    } else if (k === 'PageUp' || (k === ' ' && e.shiftKey)) {
      e.preventDefault();
      if (atTop()) go(-1);
      else window.scrollBy({ top: -window.innerHeight * 0.8, behavior: 'smooth' });
    } else if (k === 'Escape' && !document.querySelector('.pop')) {
      if (!document.fullscreenElement) ctx.navigate('set-' + setId);
    }
  };

  let touch = null;
  const onTouchStart = e => {
    if (e.touches.length !== 1) { touch = null; return; }
    touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  };
  const onTouchEnd = e => {
    if (!touch) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    const quick = Date.now() - touch.t < 700;
    touch = null;
    if (quick && Math.abs(dx) > 70 && Math.abs(dy) < Math.abs(dx) * 0.5) go(dx < 0 ? 1 : -1);
  };

  const onClick = e => {
    const part = e.target.closest('[data-part-key]');
    if (part) { movePart(Number(part.dataset.n), Number(part.dataset.partKey)); return; }
    const chord = e.target.closest('.ch[data-chord]');
    if (chord) { chordPopover(chord, chord.dataset.chord, ctx); return; }
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'SELECT') return;
    const prefs = store.prefs();
    const act = b.dataset.act;
    if (act === 'next') go(1);
    else if (act === 'prev') go(-1);
    else if (act === 'up' || act === 'down') changeKey(act === 'up' ? 1 : -1);
    else if (act === 'smaller' || act === 'bigger') store.setPrefs({ fontSize: clamp(prefs.fontSize + (act === 'bigger' ? 2 : -2), 13, 44) });
    else if (act === 'lyrics') { ctx.view.lyricsOnly = !ctx.view.lyricsOnly; render(true); }
    else if (act === 'scroll') { auto.setSpeed(prefs.scrollSpeed); auto.toggle(); }
    else if (act === 'full') toggleFullscreen();
    else if (act === 'use-capo') {
      const set = store.set(setId);
      const song = set && store.song(set.items[index].songId);
      if (song) store.patchSong(song.id, { capo: Number(b.dataset.capo) });
    }
  };
  const onChange = e => {
    if (e.target.matches('.inst select')) store.setPrefs({ instrument: e.target.value });
  };
  const onVisible = () => { if (document.visibilityState === 'visible') keepAwake(true); };

  document.addEventListener('keydown', onKey);
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('touchstart', onTouchStart, { passive: true });
  el.addEventListener('touchend', onTouchEnd, { passive: true });
  document.addEventListener('visibilitychange', onVisible);
  keepAwake(true);
  render();

  return {
    update(what) { if (what === 'sets' || what === 'songs' || what === 'prefs') render(true); syncScroll(); },
    destroy() {
      auto.stop();
      keepAwake(false);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisible);
      el.removeEventListener('click', onClick);
      el.removeEventListener('change', onChange);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
    },
  };
}
