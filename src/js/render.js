// Turning a song into what is shown: the key it is played in, the chord names (letters or numbers),
// and the chart itself as HTML.
import { parseChordPro, chordsOf, fromNote, fromNoteText } from './chordpro.js';
import {
  parseKey, transposeKey, transposeChord, keySpelling, chordToNashville, splitChordForDisplay, guessKey, blockKey, keyDistance, mod12,
  parseChord, isNoChord,
} from './music.js';
import { esc } from './util.js';

const parsedCache = new Map();
export function parsed(song) {
  const key = song.id + '|' + (song.content || '');
  let p = parsedCache.get(key);
  if (!p) {
    p = parseChordPro(song.content || '');
    if (parsedCache.size > 200) parsedCache.clear();
    parsedCache.set(key, p);
  }
  return p;
}

// The key a song is written in: its key field, else what its first chord suggests.
export function writtenKey(song) {
  const k = parseKey(song.key);
  if (k) return k.name;
  return guessKey(chordsOf(parsed(song)));
}

// How a song is shown: semitones from the written chart, capo, and the resulting keys.
//   transpose  semitones up from the written key (as saved with the song, or forced by a set's key)
//   key        the key it sounds in
//   shapeKey   the key of the chord shapes played with the capo on
export function display(song, { transpose, capo, setKey } = {}) {
  const written = writtenKey(song);
  let t = transpose ?? (Number(song.transpose) || 0);
  if (setKey && written) t = keyDistance(written, setKey);
  const c = Math.max(0, Math.min(11, capo ?? (Number(song.capo) || 0)));
  const key = written ? transposeKey(written, t) : '';
  const shapeKey = written ? transposeKey(written, t - c) : '';
  return { written, transpose: mod12(t) === 0 ? 0 : t, capo: c, key, shapeKey, shift: t - c };
}

export function chordMapper(d, style = 'letters') {
  if (style === 'nashville' && d.written) return chord => chordToNashville(chord, d.written);
  if (!d.shift || mod12(d.shift) === 0) return chord => chord;
  const spelling = keySpelling(d.shapeKey || 'C');
  return chord => transposeChord(chord, d.shift, spelling);
}

// Distinct chords in the order they first appear, as displayed.
export function uniqueChords(song, mapChord) {
  const seen = new Set();
  const out = [];
  for (const c of chordsOf(parsed(song))) {
    const shown = mapChord(c);
    const inner = shown.replace(/^\(|\)$/g, '');
    if (isNoChord(inner) || !parseChord(inner) || seen.has(inner)) continue;
    seen.add(inner);
    out.push(inner);
  }
  return out;
}

function chordHtml(name) {
  const p = splitChordForDisplay(name);
  if (!p.root) return '';
  return `${esc(p.open)}${esc(p.root)}${p.suffix ? `<span class="cs">${esc(p.suffix)}</span>` : ''}${p.bass ? `<span class="cb">${esc(p.bass)}</span>` : ''}${esc(p.close)}`;
}

// Split segments at word boundaries so long phrases can wrap, keeping each chord on its syllable.
function splitWords(segments) {
  const out = [];
  for (const seg of segments) {
    const parts = seg.lyric.match(/\S+\s*|\s+/g) || [''];
    parts.forEach((part, i) => out.push({ chord: i === 0 ? seg.chord : null, lyric: part }));
  }
  return out;
}

function lyricLine(line, opts) {
  const { mapChord, lyricsOnly, numbers } = opts;
  if (lyricsOnly) {
    if (!line.hasLyrics) return '';
    return `<div class="ln"><span class="ly">${esc(line.segments.map(s => s.lyric).join(''))}</span></div>`;
  }
  if (!line.hasChords) {
    const text = line.segments.map(s => s.lyric).join('');
    return `<div class="ln${/^[\s|/.]*\|[\s|/.]*$/.test(text) ? ' bars' : ''}"><span class="ly">${esc(text)}</span></div>`; // bars with no change of chord look like the others
  }
  if (!line.hasLyrics) {
    const chords = line.segments.filter(s => s.chord).map(s => {
      if (s.chord.startsWith('*')) return `<span class="an">${esc(s.chord.slice(1))}</span>`;
      const shown = mapChord(s.chord);
      return `<b class="ch${numbers ? ' nn' : ''}" data-chord="${esc(shown)}">${chordHtml(shown)}</b>`;
    });
    return `<div class="ln only">${chords.join('')}</div>`;
  }
  const words = splitWords(line.segments);
  const segHtml = seg => {
    let top = '';
    if (seg.chord && seg.chord.startsWith('*')) top = `<span class="an">${esc(seg.chord.slice(1))}</span>`;
    else if (seg.chord) {
      const shown = mapChord(seg.chord);
      top = `<b class="ch${numbers ? ' nn' : ''}" data-chord="${esc(shown)}">${chordHtml(shown)}</b>`;
    }
    const text = seg.lyric === '' ? '' : esc(seg.lyric);
    return `<span class="sg${seg.chord ? ' hc' : ''}">${top || '<b class="ch e"></b>'}<span class="ly">${text || (seg.chord ? '&#8203;' : '')}</span></span>`;
  };
  // bars of beats (| / / / / |) are set evenly, so that the bars line up down the page
  const bars = /^[\s|/.]*$/.test(line.segments.map(s => s.lyric).join(''));
  // keep the pieces of one word together so a line never wraps inside a word (nor inside a bar)
  let out = '';
  let group = [];
  words.forEach((seg, i) => {
    group.push(seg);
    const next = words[i + 1];
    const endsWord = bars ? !next || (next.lyric.startsWith('|') && !!words[i + 2]) : !next || seg.lyric === '' || /\s$/.test(seg.lyric) || /^\s/.test(next.lyric);
    if (!endsWord) return;
    out += group.length > 1 ? `<span class="wd">${group.map(segHtml).join('')}</span>` : segHtml(group[0]);
    group = [];
  });
  return `<div class="ln wc${bars ? ' bars' : ''}">${out}</div>`;
}

// A note in the chart. The note that heads parts taken from another song ("From …") shows their key as it
// sounds now, and where opts.partKeys is on, buttons that move those parts alone.
function commentHtml(l, opts) {
  const note = opts.notes && opts.mapKey ? opts.notes.get(l) : null;
  if (!note) return `<p class="cmt ${l.style}">${esc(l.text)}</p>`;
  const key = note.key ? opts.mapKey(note.key) : '';
  if (!opts.partKeys) return `<p class="cmt ${l.style}">${esc(fromNoteText(note.title, key))}</p>`;
  if (!note.head) return `<p class="cmt ${l.style}">${esc(fromNoteText(note.title, ''))}</p>`;
  const of = `the parts from ${note.title}`;
  return `<p class="cmt ${l.style} from"><span>${esc(fromNoteText(note.title, ''))}</span> <span class="tg pk" role="group" aria-label="Key of ${esc(of)}">`
    + `<button type="button" class="ib" data-part-key="-1" data-n="${note.n}" aria-label="Key down for ${esc(of)}">−</button>`
    + `<output class="tg-v">${esc(key || 'Key')}</output>`
    + `<button type="button" class="ib" data-part-key="1" data-n="${note.n}" aria-label="Key up for ${esc(of)}">+</button></span></p>`;
}

// The "From …" notes of a parsed chart: for each such line its place among them, and for the first of each
// run of parts from one song (the head), the key of the run.
function fromNotes(p, chartKey) {
  const notes = new Map();
  const runs = [];
  let n = 0;
  let run = null;
  for (const sec of p.sections) {
    let first = null;
    for (const l of sec.lines) {
      if (l.type !== 'comment') continue;
      const f = fromNote(l.text);
      if (!f) continue;
      const info = { n: n++, ...f, head: false };
      notes.set(l, info);
      if (!first) first = info;
    }
    if (!first) { run = null; continue; }
    if (!run || run.head.title !== first.title) { first.head = true; run = { head: first, chords: [] }; runs.push(run); }
    run.chords.push(...chordsOf({ sections: [sec] }));
  }
  // a note that does not say its key: told from the chords of its parts
  for (const r of runs) if (!r.head.key) r.head.key = blockKey(r.chords, chartKey);
  return notes;
}

function linesHtml(lines, opts) {
  let out = '';
  for (const l of lines) {
    if (l.type === 'empty') out += '<div class="gap"></div>';
    else if (l.type === 'lyrics') out += lyricLine(l, opts);
    else if (l.type === 'comment') out += commentHtml(l, opts);
    else if (l.type === 'tab') out += `<pre class="tab">${esc(l.text)}</pre>`;
    else if (l.type === 'break') out += '<div class="brk"></div>';
  }
  return out;
}

const KIND_LABEL = { chorus: 'Chorus', bridge: 'Bridge', tab: 'Tab', grid: 'Grid' };

// The whole chart. opts: { mapChord, lyricsOnly, numbers, expandChorus, mapKey, partKeys, chartKey }
export function chartHtml(song, given) {
  const p = parsed(song);
  const opts = given.mapKey ? { ...given, notes: fromNotes(p, given.chartKey || '') } : given;
  let lastChorus = null;
  let out = '';
  for (const sec of p.sections) {
    const kind = ['chorus', 'bridge', 'tab', 'grid'].includes(sec.type) ? sec.type : sec.type === 'none' ? 'none' : 'verse';
    if (kind === 'chorus') lastChorus = sec;
    const onlyCue = sec.lines.length > 0 && sec.lines.every(l => l.type === 'cue');
    if (onlyCue) {
      for (const cue of sec.lines) {
        if (opts.expandChorus && lastChorus) {
          out += `<section class="sec chorus again"><h3 class="lab">${esc(lastChorus.label || 'Chorus')}</h3>${linesHtml(lastChorus.lines, opts)}</section>`;
        } else {
          out += `<p class="cue">${esc(cue.text)}</p>`;
        }
      }
      continue;
    }
    const label = sec.label || KIND_LABEL[kind] || '';
    let body = '';
    for (const l of sec.lines) {
      if (l.type === 'cue') {
        body += opts.expandChorus && lastChorus && lastChorus !== sec
          ? `</div></section><section class="sec chorus again"><h3 class="lab">${esc(lastChorus.label || 'Chorus')}</h3><div class="body">${linesHtml(lastChorus.lines, opts)}</div></section><section class="sec ${kind}"><div class="body">`
          : `<p class="cue">${esc(l.text)}</p>`;
      } else {
        body += linesHtml([l], opts);
      }
    }
    if (kind === 'tab' || kind === 'grid') {
      out += `<section class="sec tabs">${label ? `<h3 class="lab">${esc(label)}</h3>` : ''}${body}</section>`;
    } else {
      out += `<section class="sec ${kind}">${label ? `<h3 class="lab">${esc(label)}</h3>` : ''}<div class="body">${body}</div></section>`;
    }
  }
  return out.replace(/<section class="sec [a-z]+"><div class="body"><\/div><\/section>/g, '');
}

// Plain-text and ChordPro exports in the key being shown.
export function transposedChordPro(song, mapChord) {
  return String(song.content || '').replace(/\[([^\]]+)\]/g, (m, c) => (c.startsWith('*') ? m : `[${mapChord(c)}]`));
}

export function keyOptions(written) {
  const k = parseKey(written);
  if (!k) return [];
  const out = [];
  for (let t = -5; t <= 6; t++) out.push({ t, key: transposeKey(k.name, t) });
  return out;
}

const EASY = new Set(['C', 'G', 'D', 'A', 'E', 'Am', 'Em', 'Dm']);
// The lowest capo position that turns the key into open-chord shapes.
export function suggestCapo(key) {
  if (!parseKey(key)) return null;
  for (let c = 0; c <= 7; c++) {
    const shape = transposeKey(key, -c);
    if (EASY.has(shape)) return { capo: c, shapeKey: shape };
  }
  return null;
}
