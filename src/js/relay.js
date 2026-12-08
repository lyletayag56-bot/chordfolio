// Fetching a page from another site. A web page may not read other sites directly, so the request goes
// through a relay: the viewer's own (set in Settings, see relay/worker.js) and, failing that, public ones
// that can be slow or down. A Claude artifact may not reach other sites at all.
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
// Public relays, best first. Each hands back the page as it is.
const SHARED = ['https://allorigins.hexlet.app/raw?url=', 'https://api.allorigins.win/raw?url='];
const shared = (base, ms) => async (url, signal) => {
  const res = await get(base + encodeURIComponent(url), ms, signal);
  if (!res.ok) throw { code: res.status === 403 || res.status === 429 ? 'refused' : 'failed', status: res.status };
  const html = await res.text();
  if (/<html[\s>]/i.test(html) && !/<\/html\s*>/i.test(html)) throw { code: 'failed' }; // the page was cut short
  return html;
};

// The page's HTML. Throws { code: 'offline' | 'stopped' | 'refused' | 'failed', own } when no relay delivers it.
export async function fetchPage(url, { relay = '', signal } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw { code: 'offline' };
  const base = cleanRelay(relay);
  const tries = base
    ? [own(base), shared(SHARED[0], 12000), shared(SHARED[1], 20000)]
    : [shared(SHARED[0], 12000), shared(SHARED[1], 20000), shared(SHARED[0], 12000)];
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
