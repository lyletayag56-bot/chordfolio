// Reading a song out of a chord page from the web: Ultimate Guitar's pages (search results and songs), and
// any page that sets its chart in a <pre> block. Works on text only, so it runs the same on a fetched page
// and on what the "Add to Chordfolio" browser button sends from a page the viewer has open.
import { analyzeText } from './importtext.js';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(html) {
  return decodeEntities(String(html)
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section)>/gi, '\n')
    .replace(/<[^>]*>/g, ''));
}

const SEARCH = 'https://www.ultimate-guitar.com/search.php?search_type=title&value=';
export const searchUrl = q => SEARCH + encodeURIComponent(q.trim());
export const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
export function cleanUrl(text) {
  let t = String(text || '').trim();
  if (!t) return '';
  if (!/^https?:\/\//i.test(t)) t = 'https://' + t;
  try {
    const u = new URL(t);
    return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : '';
  } catch { return ''; }
}

// The data Ultimate Guitar ships inside its pages.
export function pageData(html) {
  const m = /class="js-store"[^>]*\sdata-content="([^"]*)"/.exec(html) || /data-content="([^"]*)"[^>]*class="js-store"/.exec(html);
  if (!m) return null;
  return storeData(decodeEntities(m[1]));
}
export function storeData(json) {
  try {
    const d = JSON.parse(json);
    return (d && d.store && d.store.page && d.store.page.data) || null;
  } catch { return null; }
}

const KINDS = { Chords: 0, 'Ukulele Chords': 1, Tabs: 2 };
// The versions of songs a search found that can be read as charts, best-rated first within each song.
export function searchResults(data) {
  const list = data && Array.isArray(data.results) ? data.results : [];
  const groups = new Map();
  for (const r of list) {
    if (!r || r.marketing_type || !(r.type in KINDS) || !/^https:\/\/tabs\.ultimate-guitar\.com\//.test(r.tab_url || '')) continue;
    const item = {
      url: r.tab_url,
      title: String(r.song_name || 'Untitled'),
      artist: String(r.artist_name || ''),
      kind: r.type,
      version: Number(r.version) || 1,
      votes: Number(r.votes) || 0,
      rating: Number(r.rating) || 0,
      key: String(r.tonality_name || ''),
    };
    const k = item.artist + '\n' + item.title;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(item);
  }
  const out = [];
  for (const g of groups.values()) {
    g.sort((a, b) => KINDS[a.kind] - KINDS[b.kind] || b.votes - a.votes);
    out.push(...g);
  }
  return out;
}

const artistName = a => (/^misc\b/i.test(a || '') ? '' : String(a || ''));
const credit = url => (hostOf(url) ? `Imported from ${hostOf(url)}` : '');

function ugSong(data, url) {
  const view = data.tab_view || {};
  const raw = view.wiki_tab && view.wiki_tab.content;
  if (!raw) return null;
  const tab = data.tab || {};
  const meta = view.meta || {};
  const text = String(raw).replace(/\r\n?/g, '\n').replace(/\[\/?tab\]/g, '').replace(/\[ch\]([\s\S]*?)\[\/ch\]/g, '$1');
  const a = analyzeText(text, '', { header: false, capo: Number(meta.capo) || 0, key: meta.tonality || tab.tonality_name || '' });
  return finish(a, { title: tab.song_name, artist: artistName(tab.artist_name), url: tab.tab_url || url });
}

function finish(a, { title, artist, url }) {
  if (!a || !a.content.trim()) return null;
  return {
    title: String(title || a.title || 'Untitled song').trim(),
    artist: String(artist ?? a.artist ?? '').trim(),
    key: a.key, capo: a.capo, tempo: a.tempo, time: a.time, tags: a.tags,
    copyright: credit(url), notes: '', content: a.content, chords: a.chords, source: url || '',
  };
}

// "Song Chords by Artist | Site", "Artist - Song (Chords)" and the like, without the site's own words.
function pageTitle(html) {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html) || /<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i.exec(html);
  const t = decodeEntities((og && og[1]) || (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim();
  return splitTitle(t);
}
export function splitTitle(t) {
  let s = String(t || '').split(/\s[|@•]\s/)[0].replace(/\s*\((chords?|tabs?|ukulele|ver\.? ?\d+)[^)]*\)/gi, '').replace(/\s+(guitar |ukulele )?(chords?|tabs?|lyrics)( and lyrics| & lyrics)?\s*$/i, '').trim();
  let artist = '';
  const by = /^(.+?)\s+(?:chords?|tabs?)?\s*by\s+(.+)$/i.exec(s);
  if (by) { s = by[1].replace(/\s+(chords?|tabs?)$/i, '').trim(); artist = by[2].trim(); }
  return { title: s, artist };
}

const chordish = text => (text.match(/(^|\s)[A-G][#b]?(m|maj|min|dim|aug|sus|add)?\d*(\/[A-G][#b]?)?(?=\s|$)/gm) || []).length;

// A song from the parts of a page: { url, html } as fetched, or { url, title, store, pres, selection } as sent
// by the browser button. Null when no chart is found.
export function extractSong(page) {
  const url = page.url || '';
  const data = page.html ? pageData(page.html) : page.store ? storeData(page.store) : null;
  if (data && data.tab_view) {
    const s = ugSong(data, url);
    if (s) return s;
  }
  const named = page.html ? pageTitle(page.html) : splitTitle(page.title);
  if (page.selection && page.selection.trim().length > 40) {
    const a = analyzeText(page.selection);
    return finish(a, { title: a.title || named.title, artist: a.artist || named.artist, url });
  }
  const pres = page.pres || [...String(page.html || '').matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi)].map(m => htmlToText(m[1]));
  const best = pres.map(t => ({ t, n: chordish(t) })).sort((a, b) => b.n - a.n || b.t.length - a.t.length)[0];
  if (!best || best.n < 3) return null;
  const a = analyzeText(best.t);
  if (!a.chords) return null;
  // a first line taken for a title is only believed when the page's own title agrees or says nothing
  const title = named.title || a.title;
  return finish(a, { title, artist: named.artist || a.artist, url });
}
