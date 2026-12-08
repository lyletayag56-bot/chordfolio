// Library search: titles, artists, tags and lyrics, ignoring case, accents and punctuation.
import { lyricsText } from './chordpro.js';

const WORD_CHAR = /[\p{L}\p{N}]/u;
const APOSTROPHE = /['’‘`´]/;

// Normalised text plus, for each of its characters, the index it came from in the original.
export function normWithMap(str) {
  let out = '';
  const map = [];
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    const raw = s[i];
    if (APOSTROPHE.test(raw)) continue;
    let ch = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
    if (!ch || !WORD_CHAR.test(ch[0])) ch = ' ';
    for (const c of ch) {
      if (c === ' ' && (!out.length || out[out.length - 1] === ' ')) continue;
      out += c;
      map.push(i);
    }
  }
  if (out.endsWith(' ')) { out = out.slice(0, -1); map.pop(); }
  return { out, map };
}

export const normalize = s => normWithMap(s).out;

const ARTICLE = /^(the|a|an)\s+/i;
export const sortTitle = t => String(t || '').replace(/^['"“‘(]+/, '').replace(ARTICLE, '').toLocaleLowerCase();

const cache = new Map();

function indexSong(song) {
  const stamp = `${song.updatedAt || 0}|${song.title}|${song.artist}|${(song.tags || []).join(',')}|${(song.content || '').length}`;
  const hit = cache.get(song.id);
  if (hit && hit.stamp === stamp) return hit;
  const lines = lyricsText(song.content).split('\n').map(l => l.trim()).filter(Boolean);
  const ix = {
    stamp,
    title: normalize(song.title),
    artist: normalize(song.artist),
    tags: normalize((song.tags || []).join(' ')),
    lines,
    norm: lines.map(normalize),
  };
  ix.lyrics = ix.norm.join(' | ');
  cache.set(song.id, ix);
  return ix;
}

const startsWord = (hay, q) => hay.startsWith(q) || hay.includes(' ' + q);

// Ranges in the original text where any of the terms occur: [[start, end], ...]
export function matchRanges(text, terms) {
  const { out, map } = normWithMap(text);
  const ranges = [];
  for (const t of terms) {
    if (!t) continue;
    let from = 0;
    let at;
    while ((at = out.indexOf(t, from)) >= 0) {
      const start = map[at];
      const end = map[at + t.length - 1] + 1;
      ranges.push([start, end]);
      from = at + t.length;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push(r.slice());
  }
  return merged;
}

// Rank songs for a query. Each result: { song, score, snippet } where snippet is a lyric line that matched.
export function searchSongs(songs, query) {
  const q = normalize(query);
  if (!q) return songs.map(song => ({ song, score: 0, snippet: null }));
  const terms = [...new Set(q.split(' '))];
  const results = [];
  for (const song of songs) {
    const ix = indexSong(song);
    let score = 0;
    if (ix.title === q) score += 120;
    else if (ix.title.startsWith(q)) score += 90;
    else if (startsWord(ix.title, q)) score += 70;
    else if (ix.title.includes(q)) score += 50;
    if (ix.artist && ix.artist.includes(q)) score += startsWord(ix.artist, q) ? 40 : 25;
    if (ix.tags && startsWord(ix.tags, q)) score += 35;
    const phraseLine = ix.norm.findIndex(l => l.includes(q));
    if (phraseLine >= 0) score += q.length >= 8 ? 30 : 20;
    if (!score) {
      const everywhere = `${ix.title} ${ix.artist} ${ix.tags} ${ix.lyrics}`;
      if (!terms.every(t => everywhere.includes(t))) continue;
      score = 8 + terms.filter(t => ix.title.includes(t)).length * 6 + terms.filter(t => ix.artist.includes(t)).length * 3;
    }
    let snippet = null;
    const titleHit = terms.every(t => ix.title.includes(t));
    if (!titleHit) {
      let best = phraseLine;
      if (best < 0) {
        let bestCount = 0;
        ix.norm.forEach((l, i) => {
          const n = terms.filter(t => l.includes(t)).length;
          if (n > bestCount) { bestCount = n; best = i; }
        });
      }
      if (best >= 0) snippet = { text: ix.lines[best], ranges: matchRanges(ix.lines[best], phraseLine >= 0 ? [q] : terms) };
    }
    results.push({ song, score, snippet });
  }
  results.sort((a, b) => b.score - a.score || sortTitle(a.song.title).localeCompare(sortTitle(b.song.title)));
  return results;
}
