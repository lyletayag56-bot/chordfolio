// One song: its chart with transpose, capo, chord diagrams, auto-scroll and the export menu.
import { esc, clamp } from '../util.js';
import { display, chordMapper, chartHtml, uniqueChords, keyOptions, suggestCapo } from '../render.js';
import { chordCard } from '../diagrams.js';
import { transposeKey } from '../music.js';
import { menu, popover, closePopover, toast, confirmDialog, copyOrShow } from '../ui.js';
import { saveFile, canSaveFiles, chordproExt, canPrint } from '../platform.js';
import {
  webSearch, diagramStrip, instrumentPicker, songText, songChordPro, addToSetMenu, songMenuFilename, createAutoscroll,
} from './shared.js';
import { recordingOf, openRecording } from './parts.js';

const norm = t => ((((t % 12) + 12) % 12) + 5) % 12 - 5;

export function keyControl(d, id) {
  const opts = keyOptions(d.written);
  if (!opts.length) return '';
  const cur = norm(d.transpose);
  return `<div class="tg" role="group" aria-label="Key">
    <span class="tg-l">Key</span>
    <button type="button" class="ib" data-act="down" aria-label="Transpose down a semitone">−</button>
    <select id="${id}" data-act="key" aria-label="Key">${opts.map(o => `<option value="${o.t}"${o.t === cur ? ' selected' : ''}>${esc(o.key)}</option>`).join('')}</select>
    <button type="button" class="ib" data-act="up" aria-label="Transpose up a semitone">+</button>
  </div>`;
}

const scrollLabel = on => (on ? 'Pause<span class="lg"> scroll</span>' : '<span class="lg">Auto-scroll</span><span class="sm">Scroll</span>');

export function capoControl(d) {
  return `<div class="tg" role="group" aria-label="Capo">
    <span class="tg-l">Capo</span>
    <button type="button" class="ib" data-act="capo-down" aria-label="Capo down"${d.capo <= 0 ? ' disabled' : ''}>−</button>
    <output class="tg-v" aria-live="polite">${d.capo || 'None'}</output>
    <button type="button" class="ib" data-act="capo-up" aria-label="Capo up"${d.capo >= 11 ? ' disabled' : ''}>+</button>
  </div>`;
}

export function capoHint(d) {
  if (d.capo && d.shapeKey) return `<p class="hint">Capo ${d.capo}: play the <b>${esc(d.shapeKey)}</b> shapes shown, sounding in ${esc(d.key)}.</p>`;
  const s = d.key && suggestCapo(d.key);
  if (s && s.capo > 0) return `<p class="hint">Tip: with a capo on ${s.capo} you can play this in ${esc(s.shapeKey)} shapes. <button type="button" class="link" data-act="use-capo" data-capo="${s.capo}">Use capo ${s.capo}</button></p>`;
  return '';
}

// Diagrams, chart, notes and credit for a song shown with display d.
export function songBody(song, d, prefs, view, { setNote = '', partKeys = false } = {}) {
  const numbers = prefs.chordStyle === 'nashville' && !!d.written;
  const map = chordMapper(d, numbers ? 'nashville' : 'letters');
  const letterMap = chordMapper(d, 'letters');
  const chart = chartHtml(song, {
    mapChord: map, lyricsOnly: view.lyricsOnly, numbers, expandChorus: prefs.expandChorus,
    mapKey: k => transposeKey(k, d.transpose), partKeys: partKeys && !view.lyricsOnly, chartKey: d.written,
  });
  const strip = view.lyricsOnly ? '' : diagramStrip(uniqueChords(song, letterMap), prefs.instrument);
  const notes = [setNote, song.notes].filter(Boolean).map(n => `<p>${esc(n)}</p>`).join('');
  return `${strip}
    <div class="chart${prefs.columns ? ' cols' : ''}${view.lyricsOnly ? ' lyr' : ''}" style="--fs:${prefs.fontSize}px">${chart || '<p class="muted">This song has no words or chords yet.</p>'}</div>
    ${notes ? `<aside class="notes"><h3>Notes</h3>${notes}</aside>` : ''}
    ${song.copyright ? `<p class="credit">${esc(song.copyright)}</p>` : ''}`;
}

// Show a diagram for a chord the viewer tapped in the chart.
export function chordPopover(anchor, chord, ctx) {
  const show = inst => {
    const card = chordCard(chord, inst) || `<p class="muted">No diagram for ${esc(chord)}.</p>`;
    return `<div class="cpop">${card}<div class="cpop-tabs" role="group" aria-label="Instrument">${['guitar', 'ukulele', 'piano'].map(i => `<button type="button" data-inst="${i}" aria-pressed="${i === inst}">${i[0].toUpperCase() + i.slice(1)}</button>`).join('')}</div></div>`;
  };
  const pref = ctx.store.prefs().instrument;
  let inst = pref === 'none' ? 'guitar' : pref;
  const el = popover(anchor, show(inst), { className: 'chord-pop', align: 'center' });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-inst]');
    if (!b) return;
    inst = b.dataset.inst;
    el.innerHTML = show(inst);
  });
}

export function mountSong(el, ctx, songId) {
  const { store } = ctx;
  let id = songId;
  let scrolling = false;
  const auto = createAutoscroll(on => { scrolling = on; syncScrollButton(); });

  function syncScrollButton() {
    const b = el.querySelector('[data-act=scroll]');
    if (b) {
      b.setAttribute('aria-pressed', String(scrolling));
      b.innerHTML = scrollLabel(scrolling);
    }
    const sp = el.querySelector('.speed');
    if (sp) sp.hidden = !scrolling;
  }

  function render() {
    const song = store.song(id);
    closePopover();
    if (!song) {
      el.innerHTML = `<div class="empty"><h2>That song is not in your library</h2><p>It may have been deleted.</p><p><a class="btn" href="#songs">Back to songs</a></p></div>`;
      return;
    }
    const prefs = store.prefs();
    const d = display(song);
    const facts = [
      song.time ? `<span>${esc(song.time)}</span>` : '',
      song.tempo ? `<span>${esc(song.tempo)} bpm</span>` : '',
      ...(song.tags || []).map(t => `<span class="tag">${esc(t)}</span>`),
    ].filter(Boolean).join('');
    el.innerHTML = `<article class="song">
      <div class="song-bar">
        <a class="back" href="#songs">‹ Songs</a>
        <span class="song-acts">
          <button type="button" class="btn" data-act="add" aria-haspopup="menu">Add to set</button>
          <a class="btn" href="#edit-${esc(id)}">Edit</a>
          <button type="button" class="btn" data-act="more" aria-haspopup="menu" aria-label="More actions">More</button>
        </span>
      </div>
      <header class="song-head">
        <h1 class="song-t">${esc(song.title)}</h1>
        ${song.artist ? `<p class="song-a">${esc(song.artist)}</p>` : ''}
        <p class="facts"><span class="keychip">${d.key ? `Key of ${esc(d.key)}` : 'No key set'}</span>${facts}</p>
      </header>
      <div class="tools" role="toolbar" aria-label="Song tools">
        ${keyControl(d, 'key-' + id)}
        ${capoControl(d)}
        <div class="tg" role="group" aria-label="Text size">
          <button type="button" class="ib" data-act="smaller" aria-label="Smaller text">A−</button>
          <button type="button" class="ib" data-act="bigger" aria-label="Larger text">A+</button>
        </div>
        <button type="button" class="btn" data-act="numbers" aria-pressed="${prefs.chordStyle === 'nashville'}" title="Show chords as Nashville numbers">1–4–5</button>
        <button type="button" class="btn" data-act="lyrics" aria-pressed="${ctx.view.lyricsOnly}">Lyrics<span class="lg"> only</span></button>
        <button type="button" class="btn" data-act="scroll" aria-pressed="${scrolling}">${scrollLabel(scrolling)}</button>
        <span class="tg speed" role="group" aria-label="Scroll speed"${scrolling ? '' : ' hidden'}>
          <button type="button" class="ib" data-act="slower" aria-label="Slower">−</button><output class="tg-v">${prefs.scrollSpeed}</output><button type="button" class="ib" data-act="faster" aria-label="Faster">+</button>
        </span>
      </div>
      ${capoHint(d)}
      <div class="dg-head">${instrumentPicker(prefs.instrument, 'inst-' + id)}${d.transpose ? `<button type="button" class="link" data-act="reset-key">Back to ${esc(d.written)}</button>` : ''}</div>
      ${songBody(song, d, prefs, ctx.view)}
    </article>`;
  }

  async function more(anchor) {
    const song = store.song(id);
    if (!song) return;
    const d = display(song);
    const links = webSearch([song.title, song.artist].filter(Boolean).join(' '));
    const fileOK = canSaveFiles();
    const recording = await recordingOf(id);
    menu(anchor, [
      recording && { label: 'Practise with its recording', value: 'practise' },
      { label: 'Copy chart as text', value: 'copy-text', hint: d.transpose || d.capo ? `in ${d.capo ? d.shapeKey + ' shapes' : d.key}` : '' },
      { label: 'Copy ChordPro', value: 'copy-cho' },
      fileOK && { label: 'Save as ChordPro file', value: 'save-cho' },
      fileOK && { label: 'Save as text file', value: 'save-txt' },
      canPrint && { label: 'Print', value: 'print' },
      { sep: true },
      { label: 'Duplicate', value: 'dup' },
      song.builtin && song.edited && { label: 'Undo my edits', value: 'reset', hint: 'back to the starter version' },
      { label: 'Delete', value: 'delete', danger: true },
      { sep: true },
      { label: 'Search Google for chords', href: links.google },
      { label: 'Search Ultimate Guitar', href: links.ug },
    ], async v => {
      // the view may move on to another song while a dialog is open: keep to this one
      const sid = id;
      const s = store.song(sid);
      if (!s) return;
      if (v === 'practise') openRecording(recording, ctx);
      else if (v === 'copy-text') copyOrShow(songText(s), 'Chart');
      else if (v === 'copy-cho') copyOrShow(songChordPro(s), 'ChordPro');
      else if (v === 'save-cho' || v === 'save-txt') {
        const cho = v === 'save-cho';
        try {
          await saveFile(songMenuFilename(s, cho ? chordproExt : '.txt'), cho ? songChordPro(s) : songText(s));
        } catch (e) {
          if (e && e.code !== 'declined') toast('The file could not be saved here. Use Copy instead.');
        }
      } else if (v === 'print') window.print();
      else if (v === 'dup') {
        const nid = store.duplicateSong(sid);
        if (nid) { toast('Copy made'); ctx.navigate('edit-' + nid); }
      } else if (v === 'reset') {
        const undo = store.resetSong(sid);
        toast('Back to the starter version', { action: 'Undo', onAction: undo });
      } else if (v === 'delete') {
        if (!(await confirmDialog(`Delete “${s.title}”?`, 'It is removed from your library. Sets that use it will show it as missing.', 'Delete', true))) return;
        const undo = store.deleteSong(sid);
        ctx.navigate('songs');
        toast(`Deleted “${s.title}”`, { action: 'Undo', onAction: () => { undo(); ctx.navigate('song-' + sid); } });
      }
    });
  }

  const onClick = e => {
    const chord = e.target.closest('.ch[data-chord]');
    if (chord) { chordPopover(chord, chord.dataset.chord, ctx); return; }
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'SELECT') return;
    const song = store.song(id);
    if (!song) return;
    const prefs = store.prefs();
    const d = display(song);
    const act = b.dataset.act;
    if (act === 'down' || act === 'up') store.patchSong(id, { transpose: norm(d.transpose + (act === 'up' ? 1 : -1)) });
    else if (act === 'reset-key') store.patchSong(id, { transpose: 0 });
    else if (act === 'capo-down' || act === 'capo-up') store.patchSong(id, { capo: clamp(d.capo + (act === 'capo-up' ? 1 : -1), 0, 11) });
    else if (act === 'use-capo') store.patchSong(id, { capo: Number(b.dataset.capo) });
    else if (act === 'smaller' || act === 'bigger') store.setPrefs({ fontSize: clamp(prefs.fontSize + (act === 'bigger' ? 2 : -2), 13, 40) });
    else if (act === 'numbers') store.setPrefs({ chordStyle: prefs.chordStyle === 'nashville' ? 'letters' : 'nashville' });
    else if (act === 'lyrics') { ctx.view.lyricsOnly = !ctx.view.lyricsOnly; render(); }
    else if (act === 'scroll') { auto.setSpeed(prefs.scrollSpeed); auto.toggle(); }
    else if (act === 'slower' || act === 'faster') {
      const s = clamp(prefs.scrollSpeed + (act === 'faster' ? 1 : -1), 1, 10);
      store.setPrefs({ scrollSpeed: s });
      auto.setSpeed(s);
    } else if (act === 'add') addToSetMenu(b, ctx, song, d.key);
    else if (act === 'more') more(b);
  };
  const onChange = e => {
    const t = e.target;
    if (t.matches('select[data-act=key]')) store.patchSong(id, { transpose: Number(t.value) });
    else if (t.matches('.inst select')) store.setPrefs({ instrument: t.value });
  };
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  render();

  return {
    update(what) {
      if (what === 'songs' || what === 'prefs') {
        const focusId = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.act || document.activeElement.id : null;
        render();
        syncScrollButton();
        if (focusId) {
          const f = el.querySelector(`[data-act="${focusId}"]`) || el.querySelector('#' + CSS.escape(focusId));
          if (f) f.focus({ preventScroll: true });
        }
      }
    },
    show(newId) {
      if (newId === id) return;
      auto.stop();
      id = newId;
      render();
    },
    destroy() {
      auto.stop();
      closePopover();
      el.removeEventListener('click', onClick);
      el.removeEventListener('change', onChange);
    },
  };
}
