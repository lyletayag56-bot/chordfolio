// Set lists: the list of sets, and one set with its songs in order, each in the key it will be played in.
import { esc, plural, fmtDate, relDay, parseYmd, debounce, uid, safeFilename } from '../util.js';
import { display, keyOptions } from '../render.js';
import { searchSongs, sortTitle } from '../search.js';
import { menu, toast, confirmDialog, copyOrShow } from '../ui.js';
import { saveFile, canSaveFiles } from '../platform.js';
import { orderSets, newSetDialog, setText, itemSong, MISSING } from './shared.js';

const PENCIL = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 17l1-4L14.5 2.5a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L7 16l-4 1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12.5 4.5l3 3" stroke="currentColor" stroke-width="1.6"/></svg>';

function dateBlock(date) {
  const d = parseYmd(date);
  if (!d) return '<span class="sc-date none" aria-hidden="true"><b>–</b></span>';
  return `<span class="sc-date" aria-hidden="true"><small>${esc(d.toLocaleDateString(undefined, { month: 'short' }))}</small><b>${d.getDate()}</b><small>${esc(d.toLocaleDateString(undefined, { weekday: 'short' }))}</small></span>`;
}

export function mountSets(el, ctx) {
  const { store } = ctx;

  function card(set) {
    const titles = set.items.map(i => itemSong(store, i)).filter(Boolean).map(s => s.title);
    const rel = relDay(set.date);
    return `<li><a class="set-card" href="#set-${esc(set.id)}">
      ${dateBlock(set.date)}
      <span class="sc-main">
        <span class="sc-t">${esc(set.name)}</span>
        <span class="sc-m">${[set.date ? fmtDate(set.date, { weekday: 'long' }) : '', rel, plural(set.items.length, 'song')].filter(Boolean).map(esc).join(' · ')}</span>
        ${titles.length ? `<span class="sc-s">${esc(titles.slice(0, 4).join(' · '))}${titles.length > 4 ? ' …' : ''}</span>` : ''}
      </span>
    </a></li>`;
  }

  function render() {
    const all = store.sets();
    const order = store.prefs().setOrder === 'old' ? 'old' : 'new';
    const groups = orderSets(all, order).map(g => `<section class="set-group"><h2 class="h2">${g.title}</h2><ul class="set-cards" role="list">${g.list.map(card).join('')}</ul></section>`).join('');
    const samples = all.filter(s => s.sample).map(s => `“${s.name}”`);
    const sampleNote = !samples.length ? '' : samples.length === 1
      ? `${samples[0]} is a sample to show how sets work. Change it or delete it as you like.`
      : `${samples.slice(0, -1).join(', ')} and ${samples[samples.length - 1]} are samples to show how sets work. Change them or delete them as you like.`;
    el.innerHTML = `<div class="page sets">
      <div class="page-head">
        <h1 class="h1">Sets</h1>
        <span class="page-tools">
          ${all.length > 1 ? `<label class="sort"><span class="sr">Order of sets</span><select id="sets-sort" aria-label="Order of sets">
            <option value="new"${order === 'new' ? ' selected' : ''}>Newest first</option><option value="old"${order === 'old' ? ' selected' : ''}>Oldest first</option>
          </select></label>` : ''}
          <button type="button" class="btn primary" data-act="new">New set</button>
        </span>
      </div>
      ${all.length ? `${groups}
        ${sampleNote ? `<p class="muted small">${esc(sampleNote)}</p>` : ''}`
      : `<div class="empty"><h2>No sets yet</h2><p>A set is the songs for one service, rehearsal or gig, in order, each in the key you will play it.</p><p><button type="button" class="btn primary" data-act="new">Make a set</button>${store.hiddenStarters() ? ' <button type="button" class="btn" data-act="restore">Bring back the sample sets</button>' : ''}</p></div>`}
    </div>`;
  }

  const onClick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'new') {
      const id = await newSetDialog(ctx);
      if (id) ctx.navigate('set-' + id);
    } else if (b.dataset.act === 'restore') store.restoreStarters();
  };
  const onChange = e => { if (e.target.id === 'sets-sort') store.setPrefs({ setOrder: e.target.value }); };
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  render();
  return {
    update(what) {
      if (what !== 'sets' && what !== 'songs' && what !== 'prefs') return;
      const sorting = document.activeElement && document.activeElement.id === 'sets-sort';
      render();
      if (sorting) { const s = el.querySelector('#sets-sort'); if (s) s.focus({ preventScroll: true }); }
    },
    destroy() { el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); },
  };
}

export function mountSet(el, ctx, setId) {
  const { store } = ctx;
  let adding = false;
  let addQuery = '';
  if (!store.set(setId)) {
    el.innerHTML = `<div class="page"><div class="empty"><h2>That set is gone</h2><p>It may have been deleted.</p><p><a class="btn" href="#sets">All sets</a></p></div></div>`;
    return { update() {}, destroy() {} };
  }

  el.innerHTML = `<div class="page set">
    <a class="back" href="#sets">‹ Sets</a>
    <div class="set-head">
      <label class="sr" for="set-name">Set name</label>
      <input id="set-name" class="set-name" maxlength="120" autocomplete="off">
      <div class="set-meta">
        <label class="date-in"><span class="sr">Date</span><input id="set-date" type="date"></label>
        <span class="set-rel muted"></span>
      </div>
      <div class="set-actions">
        <a class="btn primary play-btn" href="#play-${esc(setId)}" data-index="0">Play set</a>
        <button type="button" class="btn" data-act="add" aria-expanded="false">Add songs</button>
        <button type="button" class="btn" data-act="more" aria-haspopup="menu">More</button>
      </div>
    </div>
    <div class="adder" hidden>
      <div class="adder-head">
        <label class="sr" for="add-q">Find songs to add</label>
        <input id="add-q" type="search" placeholder="Find a song to add" autocomplete="off">
        <button type="button" class="btn" data-act="add-done">Done</button>
      </div>
      <ul class="add-rows" role="list"></ul>
    </div>
    <ol class="items"></ol>
    <label class="fld wide set-notes"><span>Notes for this set</span><textarea id="set-notes" rows="3" placeholder="Who plays what, transitions, reminders…"></textarea></label>
  </div>`;

  const $name = el.querySelector('#set-name');
  const $date = el.querySelector('#set-date');
  const $rel = el.querySelector('.set-rel');
  const $notes = el.querySelector('#set-notes');
  const $items = el.querySelector('.items');
  const $adder = el.querySelector('.adder');
  const $addQ = el.querySelector('#add-q');
  const $addRows = el.querySelector('.add-rows');

  const current = () => store.set(setId);

  function renderHead() {
    const set = current();
    if (!set) return;
    if (document.activeElement !== $name) $name.value = set.name;
    if (document.activeElement !== $date) $date.value = set.date || '';
    if (document.activeElement !== $notes) $notes.value = set.notes || '';
    const rel = relDay(set.date);
    $rel.textContent = [set.date ? fmtDate(set.date, { weekday: 'long' }) : 'No date', rel, plural(set.items.length, 'song')].filter(Boolean).join(' · ');
    el.querySelector('.play-btn').classList.toggle('disabled', !set.items.length);
  }

  function keySelect(item, song) {
    const d = display(song);
    const opts = keyOptions(d.written);
    if (!opts.length) return '<span class="it-nokey muted">No key</span>';
    const names = opts.map(o => o.key);
    const extra = item.key && !names.includes(item.key) ? [item.key] : [];
    return `<label class="it-key"><span class="sr">Key for ${esc(song.title)}</span><select data-key="${esc(item.id)}">
      <option value="">${esc(d.key)} · as saved</option>
      ${[...names, ...extra].map(k => `<option value="${esc(k)}"${item.key === k ? ' selected' : ''}>${esc(k)}${k === d.written ? ' · as written' : ''}</option>`).join('')}
    </select></label>`;
  }

  function renderItems() {
    const set = current();
    if (!set) return;
    if (!set.items.length) {
      $items.innerHTML = `<li class="none"><p>No songs in this set yet.</p><p><button type="button" class="btn primary" data-act="add">Add songs</button></p></li>`;
      return;
    }
    $items.innerHTML = set.items.map((item, i) => {
      const song = itemSong(store, item);
      const btns = `<span class="it-btns">
        ${song ? `<a class="ib it-own-b" href="#arrange-${esc(setId)}.${esc(item.id)}" aria-label="Change for this set only" title="Change this song for this set only">${PENCIL}</a>` : ''}
        <button type="button" class="ib" data-move="-1" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" class="ib" data-move="1" aria-label="Move down"${i === set.items.length - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" class="ib" data-remove aria-label="Remove from set">×</button>
      </span>`;
      if (!song) {
        const why = store.songMissing(item.songId) || 'gone';
        return `<li class="it missing ${why}" data-id="${esc(item.id)}"><span class="grip" aria-hidden="true"></span><span class="it-n">${i + 1}</span><span class="it-main"><span class="it-t">${MISSING[why][0]}</span><span class="it-a">${MISSING[why][1]}</span></span>${btns}</li>`;
      }
      const d = display(song, { setKey: item.key });
      return `<li class="it" data-id="${esc(item.id)}">
        <span class="grip" title="Drag to reorder" aria-hidden="true"></span>
        <span class="it-n">${i + 1}</span>
        <a class="it-main" href="#play-${esc(setId)}" data-index="${i}">
          <span class="it-t">${esc(song.title)}</span>
          <span class="it-a">${item.own ? '<span class="it-own">Set version</span>' : ''}${esc([song.artist, d.capo ? `capo ${d.capo}` : ''].filter(Boolean).join(' · '))}</span>
        </a>
        ${keySelect(item, song)}
        ${btns}
      </li>`;
    }).join('');
  }

  function renderAdder() {
    if (!adding) return;
    const set = current();
    const inSet = new Set(set ? set.items.map(i => i.songId) : []);
    let results = searchSongs(store.songs(), addQuery);
    if (!addQuery.trim()) results.sort((a, b) => sortTitle(a.song.title).localeCompare(sortTitle(b.song.title)));
    results = results.slice(0, 60);
    $addRows.innerHTML = results.length ? results.map(({ song }) => {
      const d = display(song);
      const has = inSet.has(song.id);
      return `<li><button type="button" class="add-row${has ? ' has' : ''}" data-add="${esc(song.id)}">
        <span class="ar-t">${esc(song.title)}</span><span class="ar-a">${esc(song.artist || '')}</span><span class="ar-k">${esc(d.key)}</span>
        <span class="ar-plus">${has ? 'In this set' : 'Add'}</span>
      </button></li>`;
    }).join('') : `<li class="none muted">No songs match “${esc(addQuery)}”.</li>`;
  }

  function render() {
    renderHead();
    renderItems();
    renderAdder();
  }

  function setItems(items) {
    store.patchSet(setId, { items });
  }

  function move(itemId, by) {
    const set = current();
    const items = set.items.slice();
    const i = items.findIndex(x => x.id === itemId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    setItems(items);
    requestAnimationFrame(() => {
      const btn = $items.querySelector(`[data-id="${CSS.escape(itemId)}"] [data-move="${by}"]`);
      if (btn && !btn.disabled) btn.focus({ preventScroll: true });
      else { const other = $items.querySelector(`[data-id="${CSS.escape(itemId)}"] [data-move="${-by}"]`); if (other) other.focus({ preventScroll: true }); }
    });
  }

  function openAdder(on) {
    adding = on;
    $adder.hidden = !on;
    el.querySelector('[data-act=add]').setAttribute('aria-expanded', String(on));
    if (on) {
      renderAdder();
      $addQ.focus();
    }
  }

  async function more(anchor) {
    const set = current();
    if (!set) return;
    const files = canSaveFiles();
    menu(anchor, [
      { label: 'Copy set list', value: 'copy-list' },
      { label: 'Copy set list with charts', value: 'copy-charts' },
      files && { label: 'Save set list as text file', value: 'save-list' },
      files && { label: 'Save charts as text file', value: 'save-charts', hint: 'every song, in its set key' },
      { sep: true },
      { label: 'Duplicate set', value: 'dup' },
      { label: 'Delete set', value: 'delete', danger: true },
    ], async v => {
      const s = current();
      if (!s) return;
      if (v === 'copy-list') copyOrShow(setText(s, store), 'Set list');
      else if (v === 'copy-charts') copyOrShow(setText(s, store, { charts: true }), 'Charts');
      else if (v === 'save-list' || v === 'save-charts') {
        try {
          await saveFile(safeFilename(s.name, 'set') + (v === 'save-charts' ? ' (charts)' : '') + '.txt', setText(s, store, { charts: v === 'save-charts' }));
        } catch (e) {
          if (e && e.code !== 'declined') toast('The file could not be saved here. Use Copy instead.');
        }
      } else if (v === 'dup') {
        const nid = store.duplicateSet(setId);
        if (nid) { toast('Set copied'); ctx.navigate('set-' + nid); }
      } else if (v === 'delete') {
        if (!(await confirmDialog(`Delete “${s.name}”?`, 'The set is removed. The songs in it stay in your library.', 'Delete set', true))) return;
        const undo = store.deleteSet(setId);
        ctx.navigate('sets');
        toast(`Deleted “${s.name}”`, { action: 'Undo', onAction: () => { undo(); ctx.navigate('set-' + setId); } });
      }
    });
  }

  // Dragging a row by its grip
  let drag = null;
  const onPointerDown = e => {
    const grip = e.target.closest('.grip');
    if (!grip || e.button > 0) return;
    const li = grip.closest('li');
    const rows = [...$items.children];
    if (rows.length < 2) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const rects = rows.map(r => r.getBoundingClientRect());
    drag = { li, rows, rects, from: rows.indexOf(li), to: rows.indexOf(li), startY: e.clientY, h: rects[rows.indexOf(li)].height };
    li.classList.add('dragging');
  };
  const onPointerMove = e => {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    drag.li.style.transform = `translateY(${dy}px)`;
    const mid = drag.rects[drag.from].top + drag.h / 2 + dy;
    let to = drag.from;
    drag.rects.forEach((r, i) => {
      if (i < drag.from && mid < r.top + r.height / 2) to = Math.min(to, i);
      if (i > drag.from && mid > r.top + r.height / 2) to = Math.max(to, i);
    });
    drag.to = to;
    drag.rows.forEach((row, i) => {
      if (row === drag.li) return;
      let shift = 0;
      if (drag.from < to && i > drag.from && i <= to) shift = -drag.h;
      if (drag.from > to && i < drag.from && i >= to) shift = drag.h;
      row.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const onPointerUp = () => {
    if (!drag) return;
    const { from, to, rows, li } = drag;
    drag = null;
    li.classList.remove('dragging');
    rows.forEach(r => { r.style.transform = ''; });
    if (from !== to) {
      const items = current().items.slice();
      const [moved] = items.splice(from, 1);
      items.splice(to, 0, moved);
      setItems(items);
    }
  };

  const saveNotes = debounce(() => {
    const set = current();
    if (set && $notes.value !== (set.notes || '')) store.patchSet(setId, { notes: $notes.value });
  }, 800);

  const onClick = e => {
    const play = e.target.closest('[data-index]');
    if (play) {
      if (play.classList.contains('disabled')) { e.preventDefault(); openAdder(true); return; }
      ctx.playIndex = Number(play.dataset.index) || 0;
      return;
    }
    const mv = e.target.closest('[data-move]');
    if (mv) { move(mv.closest('li').dataset.id, Number(mv.dataset.move)); return; }
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const itemId = rm.closest('li').dataset.id;
      const set = current();
      const before = set.items.slice();
      const gone = before.find(i => i.id === itemId);
      setItems(before.filter(i => i.id !== itemId));
      const song = gone && itemSong(store, gone);
      toast(`Removed ${song ? '“' + song.title + '”' : 'song'} from the set`, { action: 'Undo', onAction: () => setItems(before) });
      return;
    }
    const add = e.target.closest('[data-add]');
    if (add) {
      const set = current();
      const song = store.song(add.dataset.add);
      // a song goes into a set once
      if (set.items.some(i => i.songId === add.dataset.add)) { toast(`“${song ? song.title : 'That song'}” is already in this set`); return; }
      setItems([...set.items, { id: uid('i'), songId: add.dataset.add }]);
      toast(`Added “${song ? song.title : 'song'}”`);
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'add') openAdder(!adding || b.closest('.none') !== null);
    else if (b.dataset.act === 'add-done') openAdder(false);
    else if (b.dataset.act === 'more') more(b);
  };
  const onChange = e => {
    const t = e.target;
    if (t === $name) {
      const name = $name.value.trim();
      if (name && name !== current().name) store.patchSet(setId, { name });
      else $name.value = current().name;
    } else if (t === $date) {
      store.patchSet(setId, { date: $date.value });
    } else if (t.matches('select[data-key]')) {
      const items = current().items.map(i => (i.id === t.dataset.key ? { ...i, key: t.value || undefined } : i)).map(i => {
        const out = { ...i };
        if (!out.key) delete out.key;
        return out;
      });
      setItems(items);
    }
  };
  const onKey = e => {
    if (e.target === $name && e.key === 'Enter') { e.preventDefault(); $name.blur(); }
    if (e.target === $addQ && e.key === 'Escape') openAdder(false);
  };

  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('keydown', onKey);
  $notes.addEventListener('input', saveNotes);
  $notes.addEventListener('blur', () => saveNotes.flush());
  $addQ.addEventListener('input', debounce(() => { addQuery = $addQ.value; renderAdder(); }, 120));
  $items.addEventListener('pointerdown', onPointerDown);
  $items.addEventListener('pointermove', onPointerMove);
  $items.addEventListener('pointerup', onPointerUp);
  $items.addEventListener('pointercancel', onPointerUp);
  render();

  return {
    update(what) {
      if (what !== 'sets' && what !== 'songs' && what !== 'status') return;
      if (!current()) { el.innerHTML = '<div class="page"><div class="empty"><h2>That set is gone</h2><p><a class="btn" href="#sets">All sets</a></p></div></div>'; return; }
      if (drag) return;
      const focused = document.activeElement;
      const focusKey = focused && focused.matches && focused.matches('select[data-key]') ? focused.dataset.key : null;
      render();
      if (focusKey) {
        const sel = $items.querySelector(`select[data-key="${CSS.escape(focusKey)}"]`);
        if (sel) sel.focus({ preventScroll: true });
      }
    },
    destroy() {
      saveNotes.flush();
      el.removeEventListener('click', onClick);
      el.removeEventListener('change', onChange);
      el.removeEventListener('keydown', onKey);
    },
  };
}
