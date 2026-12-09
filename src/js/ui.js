// Dialogs, menus, popovers and toasts built into the page (the artifact frame refuses alert and confirm).
import { esc } from './util.js';
import { copyText } from './platform.js';

let toastTimer = null;
let toastAt = 0;
// A short note at the foot of the page. It goes after a few seconds, when it is pressed, or when the page changes.
export function toast(message, { action, onAction, ms = 2800 } = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button" class="tbtn">${esc(action)}</button>` : ''}`;
  el.classList.add('show');
  toastAt = Date.now();
  el.onclick = e => { if (!e.target.closest('button')) hideToast(); };
  if (action) el.querySelector('button').addEventListener('click', () => { hideToast(); onAction && onAction(); });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? Math.max(ms, 4500) : ms);
}

// olderThan: leave a note that has only just come up (one said on the way to another page).
export function hideToast(olderThan = 0) {
  const el = document.getElementById('toast');
  if (olderThan && Date.now() - toastAt < olderThan) return;
  clearTimeout(toastTimer);
  if (el) el.classList.remove('show');
}

// A modal dialog. Resolves { value, data } for an action, or null when dismissed.
// collect(dialog, value) may return data to hand back, or false to keep the dialog open.
export function dialog({ title, body = '', actions = [{ label: 'OK', value: 'ok', kind: 'primary' }], cancel = 'Cancel', collect, onOpen, wide = false }) {
  return new Promise(resolve => {
    const d = document.getElementById('dlg');
    if (d.open) d.close();
    d.className = wide ? 'wide' : '';
    d.innerHTML = `<form method="dialog" class="dlg">
      <h2 class="dlg-t" id="dlg-title">${esc(title)}</h2>
      <div class="dlg-b">${body}</div>
      <div class="dlg-a">${cancel ? `<button type="button" class="btn ghost" data-cancel>${esc(cancel)}</button>` : ''}${actions.map(a => `<button value="${esc(a.value)}" class="btn ${a.kind || ''}">${esc(a.label)}</button>`).join('')}</div>
    </form>`;
    const form = d.querySelector('form');
    let result = null;
    form.addEventListener('submit', e => {
      const v = e.submitter ? e.submitter.value : (actions[0] && actions[0].value);
      if (!v) return;
      if (collect) {
        const data = collect(d, v);
        if (data === false) { e.preventDefault(); return; }
        result = { value: v, data };
      } else {
        result = { value: v };
      }
    });
    const cancelBtn = d.querySelector('[data-cancel]');
    if (cancelBtn) cancelBtn.addEventListener('click', () => d.close());
    d.addEventListener('close', () => resolve(result), { once: true });
    d.showModal();
    if (onOpen) onOpen(d);
  });
}

export async function confirmDialog(title, text, okLabel = 'OK', danger = false) {
  const r = await dialog({ title, body: `<p>${esc(text)}</p>`, actions: [{ label: okLabel, value: 'ok', kind: danger ? 'danger' : 'primary' }] });
  return !!r;
}

// Copy text, or show it ready to copy by hand where the browser refuses.
export async function copyOrShow(text, what = 'Text') {
  if (await copyText(text)) {
    toast(`${what} copied`);
    return;
  }
  await dialog({
    title: `Copy ${what.toLowerCase()}`,
    body: `<p class="muted">Your browser did not allow copying automatically. The text is selected below: copy it with Ctrl+C (⌘C on a Mac), or press and hold on a phone.</p><textarea class="copy-area" readonly rows="12">${esc(text)}</textarea>`,
    actions: [{ label: 'Done', value: 'ok', kind: 'primary' }],
    cancel: '',
    wide: true,
    onOpen: d => { const t = d.querySelector('textarea'); t.focus(); t.select(); },
  });
}

// --- popovers and menus -------------------------------------------------------------------

let closeCurrent = null;
export function closePopover() {
  if (closeCurrent) closeCurrent();
}

export function popover(anchor, html, { onPick, className = '', align = 'start' } = {}) {
  closePopover();
  const el = document.createElement('div');
  el.className = 'pop ' + className;
  el.innerHTML = html;
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const vw = document.documentElement.clientWidth;
  let left = align === 'end' ? r.right - w : align === 'center' ? r.left + r.width / 2 - w / 2 : r.left;
  left = Math.max(8, Math.min(vw - w - 8, left));
  let top = r.bottom + 6;
  if (top + h > window.innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6;
  el.style.left = left + window.scrollX + 'px';
  el.style.top = top + window.scrollY + 'px';
  anchor.setAttribute('aria-expanded', 'true');

  const items = () => [...el.querySelectorAll('button:not([disabled]), a[href], input, select')];
  const onDown = e => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); anchor.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const list = items();
      if (!list.length) return;
      e.preventDefault();
      const i = list.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
      list[next].focus();
    }
  };
  const onResize = () => close();
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    if (b.tagName === 'A') { close(); return; }
    const v = b.dataset.pick;
    close();
    if (onPick) onPick(v);
  });
  setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  function close() {
    el.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onDown);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    closeCurrent = null;
  }
  closeCurrent = close;
  const first = items()[0];
  if (first && className.includes('menu')) first.focus({ preventScroll: true });
  return el;
}

// items: { label, value, danger, href, hint } or { sep: true } or { heading }
export function menu(anchor, items, onPick, opts = {}) {
  const html = `<div class="menu" role="menu">${items.filter(Boolean).map(i => {
    if (i.sep) return '<hr>';
    if (i.heading) return `<p class="menu-h">${esc(i.heading)}</p>`;
    const hint = i.hint ? `<small>${esc(i.hint)}</small>` : '';
    if (i.href) return `<a role="menuitem" data-pick="${esc(i.value || '')}" href="${esc(i.href)}" target="_blank" rel="noopener">${esc(i.label)}${hint}</a>`;
    return `<button type="button" role="menuitem" data-pick="${esc(i.value)}" class="${i.danger ? 'danger' : ''}"${i.disabled ? ' disabled' : ''}>${esc(i.label)}${hint}</button>`;
  }).join('')}</div>`;
  return popover(anchor, html, { onPick, className: 'menu-pop', align: opts.align || 'end' });
}
