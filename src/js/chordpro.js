// ChordPro: parse, build, convert from "chords over lyrics" text, and export as plain text.
import { parseChord, isChordLine, isChordToken, isNoChord, guessKey, blockKey, keySpelling, transposeKey, transposeChord } from './music.js';

const ALIASES = {
  t: 'title', st: 'subtitle', c: 'comment', ci: 'comment_italic', cb: 'comment_box',
  soc: 'start_of_chorus', eoc: 'end_of_chorus', sov: 'start_of_verse', eov: 'end_of_verse',
  sob: 'start_of_bridge', eob: 'end_of_bridge', sot: 'start_of_tab', eot: 'end_of_tab',
  sog: 'start_of_grid', eog: 'end_of_grid', np: 'new_page', npp: 'new_physical_page',
  colb: 'column_break', tag: 'tags',
};

// Directives whose value describes the song rather than its body.
export const META_DIRECTIVES = ['title', 'subtitle', 'artist', 'composer', 'lyricist', 'album', 'year',
  'key', 'tempo', 'time', 'capo', 'duration', 'copyright', 'ccli', 'tags'];

const SECTION_WORDS = 'verse|chorus|pre[- ]?chorus|post[- ]?chorus|bridge|intro|outro|tag|ending|interlude|' +
  'instrumental|refrain|coda|vamp|hook|turnaround|solo|breakdown|middle 8|prelude|postlude|reprise';
const SECTION_RE = new RegExp(
  '^\\s*[\\[(]?\\s*((?:' + SECTION_WORDS + ')(?:\\s*\\d+[a-z]?)?(?:\\s*\\(?\\s*(?:x\\s?\\d+|\\d+\\s?x|repeat)\\s*\\)?)?)\\s*[\\])]?\\s*:?\\s*$', 'i');

export function normalizeText(text) {
  return String(text || '')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\[\/?(?:ch|tab)\]/gi, '')
    .replace(/\t/g, '    ')
    .replace(/[   ]/g, ' ');
}

export function parseDirective(line) {
  const m = /^\s*\{\s*([A-Za-z_][\w-]*)\s*(?:[:\s]\s*([\s\S]*?))?\s*\}\s*$/.exec(line);
  if (!m) return null;
  const raw = m[1].toLowerCase().replace(/-/g, '_');
  return { name: ALIASES[raw] || raw, value: (m[2] || '').trim() };
}

function tidyLabel(text) {
  const t = text.replace(/[[\]():]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase().replace(/\bx\s?(\d)/g, '×$1');
}

// "Verse 1:", "[Chorus]", "PRE-CHORUS" ... -> "Verse 1", "Chorus", "Pre-chorus"
export function matchSectionHeader(line) {
  const m = SECTION_RE.exec(line);
  if (!m) return null;
  if (/^\s*\[/.test(line) && parseChord(m[1].trim())) return null;
  return tidyLabel(m[1]);
}

export function sectionKind(label) {
  const l = String(label || '').toLowerCase();
  if (/^(chorus|refrain)\b/.test(l)) return 'chorus';
  if (/^bridge\b/.test(l)) return 'bridge';
  return 'verse';
}

// One lyric line with inline [chords] -> segments [{ chord, lyric }]
export function parseLyricLine(line) {
  const segments = [];
  const re = /\[([^[\]]*)\]/g;
  let last = 0;
  let pending = null;
  let m;
  while ((m = re.exec(line))) {
    const text = line.slice(last, m.index);
    if (text || pending !== null) segments.push({ chord: pending, lyric: text });
    const c = m[1].trim();
    pending = c || null;
    last = re.lastIndex;
  }
  const tail = line.slice(last);
  if (tail || pending !== null) segments.push({ chord: pending, lyric: tail });
  const hasChords = segments.some(s => s.chord);
  const hasLyrics = segments.some(s => s.lyric.trim());
  return { type: 'lyrics', segments, hasChords, hasLyrics };
}

// Parse a ChordPro document into { meta, sections:[{ type, label, lines }] }.
export function parseChordPro(text) {
  const meta = {};
  const sections = [];
  let cur = null;
  let explicit = false;
  const open = (type, label, isExplicit) => {
    cur = { type, label, lines: [] };
    sections.push(cur);
    explicit = isExplicit;
  };
  const ensure = () => { if (!cur) open('none', null, false); };

  for (const raw of normalizeText(text).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (cur && explicit && (cur.type === 'tab' || cur.type === 'grid')) {
      const d = parseDirective(line);
      if (d && d.name.startsWith('end_of_')) { cur = null; explicit = false; continue; }
      cur.lines.push({ type: 'tab', text: line });
      continue;
    }
    if (/^#/.test(line)) continue;
    const d = parseDirective(line);
    if (d) {
      const { name, value } = d;
      if (META_DIRECTIVES.includes(name)) {
        meta[name] = value;
      } else if (name === 'meta') {
        const mm = /^(\S+)\s+([\s\S]*)$/.exec(value);
        if (mm) meta[mm[1].toLowerCase()] = mm[2].trim();
      } else if (name === 'comment' || name === 'comment_italic' || name === 'comment_box' || name === 'highlight') {
        ensure();
        cur.lines.push({ type: 'comment', text: value, style: name === 'comment_box' ? 'box' : name === 'comment_italic' ? 'italic' : 'plain' });
      } else if (name === 'chorus') {
        ensure();
        cur.lines.push({ type: 'cue', text: value || 'Chorus' });
      } else if (name === 'new_page' || name === 'new_physical_page' || name === 'column_break') {
        ensure();
        cur.lines.push({ type: 'break' });
      } else if (name.startsWith('start_of_')) {
        const type = name.slice(9);
        open(type, value || null, true);
      } else if (name.startsWith('end_of_')) {
        cur = null;
        explicit = false;
      }
      continue;
    }
    const header = !explicit && matchSectionHeader(line);
    if (header) {
      open(sectionKind(header), header, false);
      continue;
    }
    ensure();
    if (!line.trim()) cur.lines.push({ type: 'empty' });
    else cur.lines.push(parseLyricLine(line));
  }
  for (const s of sections) {
    while (s.lines.length && s.lines[0].type === 'empty') s.lines.shift();
    while (s.lines.length && s.lines[s.lines.length - 1].type === 'empty') s.lines.pop();
  }
  return { meta, sections: sections.filter(s => s.lines.length || s.label) };
}

// Every chord symbol in a parsed song, in order of appearance.
export function chordsOf(parsed) {
  const out = [];
  for (const s of parsed.sections) {
    for (const l of s.lines) {
      if (l.type !== 'lyrics') continue;
      for (const seg of l.segments) if (seg.chord && !seg.chord.startsWith('*')) out.push(seg.chord);
    }
  }
  return out;
}

// The parts of a chart as it is written, so that some of them can be picked out and put into another chart.
// Each part: { label, kind, from, to, lines, words, repeats }. from and to are line numbers in the text (to is
// the line after the part). A named section is one part; words with no section name are split at blank lines.
// lines are the part's own lines, without the line that names it. repeats is set on a part that is only a
// "{chorus}" cue: the chorus part it stands for.
export function splitParts(text) {
  const src = normalizeText(text).split('\n').map(l => l.replace(/\s+$/, ''));
  const parts = [];
  let cur = null;
  let lastChorus = null;
  const open = (how, kind, label, at) => { cur = { how, kind, label: label || '', from: at, to: at, lines: [] }; };
  const close = () => {
    if (!cur) return;
    const p = cur;
    cur = null;
    while (p.lines.length && !p.lines[0].trim()) p.lines.shift();
    while (p.lines.length && !p.lines[p.lines.length - 1].trim()) p.lines.pop();
    if (!p.lines.length && !p.label) return;
    const cues = p.lines.filter(l => { const d = parseDirective(l); return d && d.name === 'chorus'; });
    if (cues.length && cues.length === p.lines.filter(l => l.trim()).length) {
      if (!lastChorus) return;
      p.repeats = lastChorus;
    }
    const first = p.lines.find(l => !parseDirective(l) && l.replace(/\[[^\]]*\]/g, '').trim());
    p.words = first ? first.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim() : '';
    if (p.kind === 'chorus' && !p.repeats) lastChorus = p;
    delete p.how;
    parts.push(p);
  };
  const add = (line, i) => { cur.lines.push(line); if (line.trim()) cur.to = i + 1; };

  src.forEach((line, i) => {
    const d = parseDirective(line);
    if (cur && cur.how === 'wrapped' && (cur.kind === 'tab' || cur.kind === 'grid')) {
      if (d && d.name.startsWith('end_of_')) { cur.to = i + 1; close(); } else add(line, i);
      return;
    }
    if (/^#/.test(line)) return;
    if (d) {
      const isMeta = META_DIRECTIVES.includes(d.name) || d.name === 'meta';
      if (isMeta) return;
      if (d.name.startsWith('start_of_')) { close(); open('wrapped', d.name.slice(9), d.value, i); cur.to = i + 1; return; }
      if (d.name.startsWith('end_of_')) { if (cur) { cur.to = i + 1; close(); } return; }
      if (!cur) open('loose', 'none', '', i);
      add(line, i);
      return;
    }
    const header = !(cur && cur.how === 'wrapped') && matchSectionHeader(line);
    if (header) { close(); open('named', sectionKind(header), header, i); cur.to = i + 1; return; }
    if (!line.trim()) {
      if (cur && cur.how === 'loose') close();
      else if (cur) cur.lines.push('');
      return;
    }
    if (!cur) open('loose', 'none', '', i);
    add(line, i);
  });
  close();
  return parts;
}

const PART_NAME = { chorus: 'Chorus', bridge: 'Bridge', tab: 'Tab', grid: 'Grid' };

// What to call a part in a list: its name, or its first words.
export function partName(part) {
  if (part.repeats) return (part.repeats.label || 'Chorus') + ' (again)';
  if (part.label) return part.label;
  if (PART_NAME[part.kind]) return PART_NAME[part.kind];
  if (part.words) return '“' + (part.words.length > 44 ? part.words.slice(0, 42).replace(/\s+\S*$/, '') + '…' : part.words) + '”';
  const note = part.lines.map(parseDirective).find(d => d && d.value);
  return note ? 'Note: ' + note.value : 'Chords only';
}

// A part written out so that it stands on its own wherever it is put: wrapped as a section, and with a
// "{chorus}" cue replaced by the chorus it meant. note becomes the part's first line.
export function partText(part, { note = '' } = {}) {
  const p = part.repeats || part;
  const kind = p.kind === 'none' ? 'verse' : p.kind;
  const tabs = kind === 'tab' || kind === 'grid';
  const lines = p.lines.map(l => {
    const d = !tabs && parseDirective(l);
    return d && d.name === 'chorus' ? '{c: Chorus}' : l;
  });
  return [`{start_of_${kind}${p.label ? ': ' + p.label : ''}}`, ...(note && !tabs ? [`{c: ${note}}`] : []), ...lines, `{end_of_${kind}}`].join('\n');
}

// The note that heads a part taken from another song: "From “Title”", then the key the part is in.
const FROM_RE = /^From “(.+)”(?:\s*·\s*Key of ([A-G][#b]?m?))?\s*$/;
export function fromNote(text) {
  const m = FROM_RE.exec(String(text || ''));
  return m ? { title: m[1], key: m[2] || '' } : null;
}
export const fromNoteText = (title, key) => `From “${title}”${key ? ` · Key of ${key}` : ''}`;
const NOTE_LINE = /^(\s*\{\s*(?:c|comment)\s*:\s*From “.+”\s*·\s*Key of )([A-G][#b]?m?)(\s*\}\s*)$/gm;

// Chart text with every chord moved up or down by a number of semitones. toKey is the key the result is in,
// for naming sharps and flats; without it the key is taken from the first chord. [*notes] are left as they are.
// A "From …" note that names a key is moved with its chords.
export function shiftChords(text, semis, toKey) {
  if (!semis || semis % 12 === 0) return text;
  const found = [];
  String(text).replace(/\[([^[\]]+)\]/g, (m, c) => { if (!c.startsWith('*')) found.push(c.trim()); return m; });
  const spelling = keySpelling(toKey || transposeKey(guessKey(found), semis) || 'C');
  return String(text)
    .replace(/\[([^[\]]+)\]/g, (m, c) => (c.startsWith('*') ? m : '[' + transposeChord(c.trim(), semis, spelling) + ']'))
    .replace(NOTE_LINE, (m, a, k, z) => a + transposeKey(k, semis) + z);
}

// The "From …" notes of a chart in the order they are written, each with its line number. Those inside a tab
// are plain text there, and do not count.
function noteLines(lines) {
  const out = [];
  let tab = false;
  lines.forEach((line, i) => {
    const d = parseDirective(line);
    if (tab) { if (d && d.name.startsWith('end_of_')) tab = false; return; }
    if (!d) return;
    if (d.name === 'start_of_tab' || d.name === 'start_of_grid') { tab = true; return; }
    if (!['comment', 'comment_italic', 'comment_box', 'highlight'].includes(d.name)) return;
    const f = fromNote(d.value);
    if (f) out.push({ line: i, ...f });
  });
  return out;
}

// Moves the chords of the parts taken from one other song, and nothing else: the part that holds the chart's
// nth "From …" note, with the parts next to it that came from the same song. chartKey is the key of the chart
// they sit in, used to tell their key when the note does not say. Gives the new text, or null.
export function moveAdded(text, n, semis, chartKey = '') {
  const lines = normalizeText(text).split('\n');
  const notes = noteLines(lines);
  const hit = notes[n];
  if (!hit || !semis) return null;
  const parts = splitParts(text);
  const mine = p => p.kind !== 'tab' && p.kind !== 'grid' && notes.some(x => x.line >= p.from && x.line < p.to && x.title === hit.title);
  const at = parts.findIndex(p => hit.line >= p.from && hit.line < p.to);
  if (at < 0) return null;
  let a = at, b = at;
  while (a > 0 && mine(parts[a - 1])) a--;
  while (b < parts.length - 1 && mine(parts[b + 1])) b++;
  const run = parts.slice(a, b + 1);
  const key = hit.key || blockKey(chordsOf(parseChordPro(run.map(p => lines.slice(p.from, p.to).join('\n')).join('\n'))), chartKey);
  const toKey = key ? transposeKey(key, semis) : '';
  for (const p of run) {
    const moved = shiftChords(lines.slice(p.from, p.to).join('\n'), semis, toKey).split('\n');
    lines.splice(p.from, p.to - p.from, ...moved);
  }
  // a note that did not say its key says it from now on
  if (toKey) for (const x of notes) if (!x.key && x.line >= run[0].from && x.line < run[run.length - 1].to) lines[x.line] = `{c: ${fromNoteText(x.title, toKey)}}`;
  return lines.join('\n');
}

// Pull metadata directives out of a ChordPro text: { meta, body }
export function extractMeta(text) {
  const meta = {};
  const body = [];
  for (const line of normalizeText(text).split('\n')) {
    const d = parseDirective(line);
    if (d && META_DIRECTIVES.includes(d.name)) { meta[d.name] = d.value; continue; }
    if (d && d.name === 'meta') {
      const mm = /^(\S+)\s+([\s\S]*)$/.exec(d.value);
      if (mm && META_DIRECTIVES.includes(mm[1].toLowerCase())) { meta[mm[1].toLowerCase()] = mm[2].trim(); continue; }
    }
    body.push(line);
  }
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body[body.length - 1].trim()) body.pop();
  return { meta, body: body.join('\n') };
}

// A whole .cho file for a song record.
export function buildChordPro(song) {
  const head = [];
  const put = (k, v) => { if (v !== undefined && v !== null && String(v).trim() !== '') head.push(`{${k}: ${String(v).trim()}}`); };
  put('title', song.title);
  put('artist', song.artist);
  put('key', song.key);
  put('tempo', song.tempo);
  put('time', song.time);
  if (song.capo) put('capo', song.capo);
  if (song.tags && song.tags.length) put('tags', song.tags.join(', '));
  put('copyright', song.copyright);
  return head.join('\n') + (head.length ? '\n\n' : '') + String(song.content || '').trim() + '\n';
}

// --- Plain-text chord sheets ("chords over lyrics") ------------------------------------

export function isTabLine(line) {
  return /^\s*[A-Ga-g]?#?\s*[|:][-\dhpbrsx/\\~|().^*=<> ]+$/.test(line) && (line.match(/-/g) || []).length >= 4;
}

// "Intro: G  D  Em  C" -> { label: "Intro", chordText: "G  D  Em  C" }
function labelledChordLine(line) {
  const m = /^(\s*)([A-Za-z][A-Za-z0-9 -]{1,20}):(\s+)(.*)$/.exec(line);
  if (!m || !isChordLine(m[4])) return null;
  const label = matchSectionHeader(m[2]);
  if (!label) return null;
  return { label, chordText: m[4] };
}

function chordTokens(line) {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line))) {
    const tok = m[0];
    if (isChordToken(tok) || isNoChord(tok)) out.push({ pos: m.index, name: tok });
  }
  return out;
}

function mergeChordsIntoLyric(chordLine, lyric) {
  const chords = chordTokens(chordLine);
  if (!chords.length) return lyric;
  let s = lyric;
  const need = chords[chords.length - 1].pos;
  if (s.length < need) s = s + ' '.repeat(need - s.length);
  for (let k = chords.length - 1; k >= 0; k--) {
    const { pos, name } = chords[k];
    s = s.slice(0, pos) + '[' + name + ']' + s.slice(pos);
  }
  return s.replace(/\s+$/, '');
}

function chordOnlyLine(line) {
  return line.replace(/\S+/g, tok => (isChordToken(tok) || isNoChord(tok) ? '[' + tok + ']' : tok)).trim();
}

const isBlank = l => l == null || !l.trim();

// Convert a pasted chord sheet with chords above lyrics into ChordPro.
export function chordsOverLyricsToChordPro(text) {
  const lines = normalizeText(text).split('\n').map(l => l.replace(/\s+$/, ''));
  const out = [];
  let env = null;
  let inTab = false;
  const close = () => {
    if (!env) return;
    let blanks = 0;
    while (out.length && !out[out.length - 1].trim()) { out.pop(); blanks++; }
    out.push(`{end_of_${env}}`);
    if (blanks) out.push('');
    env = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = i + 1 < lines.length ? lines[i + 1] : null;
    if (isTabLine(line)) {
      if (!inTab) { out.push('{start_of_tab}'); inTab = true; }
      out.push(line);
      continue;
    }
    if (inTab) { out.push('{end_of_tab}'); inTab = false; }
    if (parseDirective(line)) { out.push(line.trim()); continue; }
    const lab = labelledChordLine(line);
    const header = lab ? lab.label : matchSectionHeader(line);
    if (header) {
      close();
      if (out.length && out[out.length - 1].trim()) out.push('');
      env = sectionKind(header);
      out.push(`{start_of_${env}: ${header}}`);
      if (lab) out.push(chordOnlyLine(lab.chordText));
      continue;
    }
    if (isChordLine(line)) {
      const lyricNext = !isBlank(next) && !isChordLine(next) && !matchSectionHeader(next) && !labelledChordLine(next) &&
        !isTabLine(next) && !parseDirective(next);
      if (lyricNext) {
        out.push(mergeChordsIntoLyric(line, next));
        i++;
      } else {
        out.push(chordOnlyLine(line));
      }
      continue;
    }
    out.push(line);
  }
  if (inTab) out.push('{end_of_tab}');
  close();
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

// What kind of text was pasted: 'chordpro', 'chords-over-lyrics' or 'plain'.
export function detectFormat(text) {
  const lines = normalizeText(text).split('\n');
  let directives = 0, inline = 0, chordLines = 0;
  for (const line of lines) {
    if (parseDirective(line)) { directives++; continue; }
    const brackets = line.match(/\[([^[\]]+)\]/g) || [];
    if (brackets.some(b => parseChord(b.slice(1, -1)))) inline++;
    else if (isChordLine(line)) chordLines++;
  }
  if (directives > 0 || inline >= 2) return 'chordpro';
  if (chordLines > 0) return 'chords-over-lyrics';
  return inline ? 'chordpro' : 'plain';
}

// Title/artist/key hints at the top of a pasted sheet ("Amazing Grace", "by John Newton", "Key: G", "Capo 2").
// Lines are only taken out of the body when they are clearly a header, never a first line of lyrics.
const META_LINE = [
  [/^key\s*[:\-]?\s*([A-G][#b♯♭]?m?)\s*$/i, (info, m) => { info.key = m[1]; }],
  [/^capo\s*[:\-]?\s*(?:on\s+)?(\d{1,2})(?:\s*(?:st|nd|rd|th))?(?:\s*fret)?(?:\s*\([^)]*\))?\s*$/i, (info, m) => { info.capo = Number(m[1]); }],
  [/^(?:tempo|bpm)\s*[:\-]?\s*(\d{2,3})\s*(?:bpm)?\s*$/i, (info, m) => { info.tempo = Number(m[1]); }],
  [/^time(?:\s*signature)?\s*[:\-]?\s*(\d{1,2}\/\d{1,2})\s*$/i, (info, m) => { info.time = m[1]; }],
  [/^(?:by|artist|words(?: and music)? by|music by|written by)\s*[:\-]?\s+(.{1,60})$/i, (info, m) => { if (!info.artist) info.artist = m[1].trim(); }],
];

// A header line of facts: "Key: G", or several on one line ("Key: A   Capo: 2 (G shapes)").
function metaLine(line, info) {
  const parts = line.split(/\s{2,}|\t|\s+[·|•]\s+/).map(p => p.trim()).filter(Boolean);
  const found = parts.map(part => {
    for (const [re, set] of META_LINE) {
      const m = re.exec(part);
      if (m) return () => set(info, m);
    }
    return null;
  });
  if (!found.length || found.includes(null)) return false;
  for (const apply of found) apply();
  return true;
}

const plainLine = l => !!l && !isChordLine(l) && !matchSectionHeader(l) && !parseDirective(l) && !/\[[^\]]+\]/.test(l) && !isTabLine(l);

export function sniffHeader(text) {
  const info = {};
  const lines = normalizeText(text).split('\n');
  let i = 0;
  const skipBlank = () => { while (i < lines.length && !lines[i].trim()) i++; };
  skipBlank();
  const first = (lines[i] || '').trim();
  const after = k => (lines[k] || '').trim();
  if (plainLine(first) && first.length <= 70) {
    const n1 = after(i + 1);
    const n2 = after(i + 2);
    const headerish = l => !l || metaLine(l, {}) || matchSectionHeader(l) || isChordLine(l) || parseDirective(l);
    if (headerish(n1) || (plainLine(n1) && n1.length <= 40 && (!n2 || headerish(n2)))) {
      const dash = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(first);
      if (dash) { info.title = dash[1].trim(); info.artist = dash[2].trim(); }
      else info.title = first.replace(/\s+(chords|lyrics|tabs?|chord sheet)$/i, '').trim();
      i++;
      if (n1 && !headerish(n1) && !info.artist) { info.artist = n1.replace(/^by\s+/i, ''); i++; }
    }
  }
  for (;;) {
    const save = i;
    skipBlank();
    const l = (lines[i] || '').trim();
    if (l && metaLine(l, info)) { i++; continue; }
    i = save;
    break;
  }
  while (i < lines.length && !lines[i].trim()) i++;
  return { info, body: lines.slice(i).join('\n') };
}

// --- Plain-text export --------------------------------------------------------------------

function lyricRows(segments, mapChord) {
  let chordRow = '';
  let lyricRow = '';
  for (const seg of segments) {
    if (seg.chord) {
      const name = mapChord(seg.chord);
      const pos = Math.max(lyricRow.length, chordRow.length ? chordRow.length + 1 : 0);
      if (lyricRow.length < pos) {
        const midWord = /\S$/.test(lyricRow) && /^\S/.test(seg.lyric);
        lyricRow += (midWord ? '-' : ' ').repeat(pos - lyricRow.length);
      }
      chordRow += ' '.repeat(Math.max(0, pos - chordRow.length)) + name;
    }
    lyricRow += seg.lyric;
  }
  return [chordRow.replace(/\s+$/, ''), lyricRow.replace(/\s+$/, '')];
}

// Render a parsed song as monospace chords-over-lyrics text.
export function toPlainText(parsed, { mapChord = c => c, mapKey, title, artist, key, capo, shapes, showChords = true } = {}) {
  const out = [];
  if (title) out.push(title);
  if (artist) out.push(artist);
  const facts = [key ? 'Key: ' + key : '', capo ? `Capo: ${capo}${shapes ? ` (${shapes} shapes)` : ''}` : ''].filter(Boolean).join('   ');
  if (facts) out.push(facts);
  if (out.length) out.push('');
  for (const sec of parsed.sections) {
    if (sec.label || (sec.type !== 'none' && sec.type !== 'verse')) out.push('[' + (sec.label || tidyLabel(sec.type)) + ']');
    for (const l of sec.lines) {
      if (l.type === 'empty') out.push('');
      else if (l.type === 'comment') {
        const f = mapKey && fromNote(l.text);
        out.push('(' + (f && f.key ? fromNoteText(f.title, mapKey(f.key)) : l.text) + ')');
      }
      else if (l.type === 'cue') out.push('(' + l.text + ')');
      else if (l.type === 'tab') out.push(l.text);
      else if (l.type === 'lyrics') {
        if (!showChords) { if (l.hasLyrics) out.push(l.segments.map(s => s.lyric).join('').replace(/\s+$/, '')); continue; }
        const [c, ly] = lyricRows(l.segments, mapChord);
        if (c) out.push(c);
        if (l.hasLyrics) out.push(ly);
      }
    }
    out.push('');
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join('\n') + '\n';
}

// Lyrics only, for search indexing.
export function lyricsText(content) {
  return normalizeText(content)
    .split('\n')
    .filter(l => !/^\s*[{#]/.test(l) && !isChordLine(l) && !matchSectionHeader(l))
    .map(l => l.replace(/\[[^\]]*\]/g, ''))
    .join('\n');
}
