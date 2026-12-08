// Small helpers shared by the views.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function uid(prefix) {
  return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function debounce(fn, ms) {
  let t = null;
  let args = null;
  const run = () => { t = null; const a = args; args = null; fn(...a); };
  const d = (...a) => { args = a; clearTimeout(t); t = setTimeout(run, ms); };
  d.flush = () => { if (t !== null) { clearTimeout(t); run(); } };
  d.cancel = () => { clearTimeout(t); t = null; args = null; };
  return d;
}

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// Dates are kept as local "YYYY-MM-DD" strings.
export const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const todayYmd = () => ymd(new Date());

export function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

export function fmtDate(s, { weekday = 'short' } = {}) {
  const d = parseYmd(s);
  if (!d) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { weekday, month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export function relDay(s) {
  const d = parseYmd(s);
  if (!d) return '';
  const t = parseYmd(todayYmd());
  const days = Math.round((d - t) / 86400000);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days > 1 && days < 60) return `in ${days} days`;
  if (days < -1 && days > -60) return `${-days} days ago`;
  return '';
}

export function timeAgo(ms) {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return plural(Math.round(s / 60), 'minute') + ' ago';
  if (s < 86400) return plural(Math.round(s / 3600), 'hour') + ' ago';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function safeFilename(name, fallback = 'song') {
  const s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || fallback;
}

// localStorage may be missing or throw (private modes, sandboxed frames).
export const local = {
  get(key, fallback = null) {
    try {
      const v = window.localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  },
  remove(key) {
    try { window.localStorage.removeItem(key); } catch { /* ignore */ }
  },
  ok() {
    try { const k = '__cf_probe'; window.localStorage.setItem(k, '1'); window.localStorage.removeItem(k); return true; } catch { return false; }
  },
};

export const session = {
  get(key, fallback = null) {
    try { const v = window.sessionStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  },
};

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// Song and set ids double as URL fragments, so keep them to letters, digits and hyphens.
export const cleanId = s => String(s || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
