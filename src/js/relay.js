// Fetching a page from another site. A web page may not read other sites directly, so the request goes
// through a relay: the viewer's own (set in Settings, see relay/worker.js) and, failing that, a public one
// that is often slow or down. A Claude artifact may not reach other sites at all.
import { inArtifact } from './platform.js';

export const webImportAvailable = !inArtifact;

async function get(url, ms, signal) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  const timer = setTimeout(stop, ms);
  if (signal) signal.addEventListener('abort', stop, { once: true });
  try {
    return await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', stop);
  }
}

export const relayUrl = (base, url) => base + (base.includes('?') ? '&' : '?') + 'url=' + encodeURIComponent(url);
export function cleanRelay(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t);
    return u.protocol === 'https:' || u.hostname === '127.0.0.1' || u.hostname === 'localhost' ? u.href.replace(/[?&]url=$/, '') : '';
  } catch { return ''; }
}

const own = base => async (url, signal) => {
  const res = await get(relayUrl(base, url), 20000, signal);
  if (!res.ok) throw { code: res.status === 403 || res.status === 429 ? 'refused' : 'failed', status: res.status };
  return res.text();
};
const PUBLIC = 'https://api.allorigins.win/get?url=';
const shared = async (url, signal) => {
  const res = await get(PUBLIC + encodeURIComponent(url), 25000, signal);
  if (!res.ok) throw { code: 'failed', status: res.status };
  const j = await res.json(); // a reply cut short does not parse, and counts as a failure
  const status = j && j.status && j.status.http_code;
  if (status && status >= 400) throw { code: status === 403 || status === 429 ? 'refused' : 'failed', status };
  if (!j || typeof j.contents !== 'string' || !j.contents) throw { code: 'failed' };
  return j.contents;
};

// The page's HTML. Throws { code: 'offline' | 'stopped' | 'refused' | 'failed', own } when no relay delivers it.
export async function fetchPage(url, { relay = '', signal } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw { code: 'offline' };
  const base = cleanRelay(relay);
  const tries = base ? [own(base), shared] : [shared, shared];
  let last = { code: 'failed' };
  for (const attempt of tries) {
    if (signal && signal.aborted) throw { code: 'stopped' };
    try {
      const html = await attempt(url, signal);
      if (html && html.trim()) return html;
    } catch (e) {
      if (signal && signal.aborted) throw { code: 'stopped' };
      last = e && e.code ? e : { code: 'failed' };
    }
  }
  throw { ...last, own: !!base };
}
