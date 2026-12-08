// What a pasted or opened text holds, ready to become a song:
//   { format, content, title, artist, key, capo, tempo, time, tags, copyright, chords }
// The library keeps chords at concert pitch, with the capo as a way of showing them. A ChordPro file is read
// the same way. A chord sheet from the web that names a capo writes the shapes played with it, so its
// chords are raised to concert pitch here, and they show as written once the capo is applied again.
import {
  detectFormat, chordsOverLyricsToChordPro, extractMeta, sniffHeader, parseChordPro, chordsOf, normalizeText,
} from './chordpro.js';
import { guessKey, parseKey, parseChord, transposeKey, transposeChord, keySpelling, mod12 } from './music.js';

// How many of the chords have their root in the key's scale.
function fit(chords, key) {
  const k = parseKey(key);
  if (!k) return 0;
  const major = k.minor ? mod12(k.pc + 3) : k.pc;
  const scale = new Set([0, 2, 4, 5, 7, 9, 11].map(i => mod12(major + i)));
  let n = 0;
  for (const c of chords) {
    const p = parseChord(c.replace(/^\(|\)$/g, ''));
    if (p && scale.has(p.rootPc)) n++;
  }
  return n;
}

// opts.capo: the capo the sheet's chords are played with, when the viewer or the page says so rather than the sheet.
// opts.key: the key, when known from outside the text. opts.header false: the text has no title lines to look for.
export function analyzeText(text, fileName = '', opts = {}) {
  const clean = normalizeText(text).replace(/^\s+|\s+$/g, '');
  let format = detectFormat(clean);
  let info = {};
  let content = clean;
  let meta = {};
  if (format === 'chordpro') {
    ({ meta, body: content } = extractMeta(clean));
  } else {
    if (opts.header !== false) {
      const sniffed = sniffHeader(clean);
      info = sniffed.info;
      content = sniffed.body;
      format = detectFormat(content);
    }
    if (format === 'chords-over-lyrics') content = chordsOverLyricsToChordPro(content);
  }
  let chords = chordsOf(parseChordPro(content));
  const stated = parseKey(opts.key || meta.key || info.key || '');
  let key = (stated && stated.name) || guessKey(chords);
  const capo = Math.max(0, Math.min(11, Number(opts.capo ?? (meta.capo || info.capo)) || 0));

  if (format !== 'chordpro' && capo && chords.length) {
    // A key the sheet names may be the key of its shapes or the key heard: the chords tell which.
    if (stated) key = fit(chords, transposeKey(stated.name, -capo)) > fit(chords, stated.name) ? stated.name : transposeKey(stated.name, capo);
    else key = transposeKey(guessKey(chords), capo);
    const spelling = keySpelling(key);
    content = content.replace(/\[([^\]]+)\]/g, (m, c) => (c.startsWith('*') ? m : `[${transposeChord(c, capo, spelling)}]`));
    chords = chordsOf(parseChordPro(content));
  }

  const fromFile = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  return {
    format,
    content,
    title: meta.title || info.title || fromFile || '',
    artist: meta.artist || meta.subtitle || meta.composer || info.artist || '',
    key,
    capo,
    tempo: Number(meta.tempo || info.tempo) || null,
    time: meta.time || info.time || '',
    tags: meta.tags ? meta.tags.split(',').map(t => t.trim()).filter(Boolean) : [],
    copyright: meta.copyright || '',
    chords: chords.length,
  };
}
