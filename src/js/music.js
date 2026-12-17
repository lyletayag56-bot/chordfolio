// Chords, keys, transposition, Nashville numbers and chord tones.

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const PLAIN_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR_TONICS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_TONICS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
// Letter step from the tonic for each semitone above it: 1 b2 2 b3 3 4 #4 5 b6 6 b7 7
const DEGREE_STEP = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
const DEGREE_NAMES = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];
const AWKWARD = new Set(['Fb', 'Cb', 'E#', 'B#']);

export const KEY_CHOICES = [
  ...MAJOR_TONICS,
  ...MINOR_TONICS.map(t => t + 'm'),
];

export const mod12 = n => ((n % 12) + 12) % 12;

const cleanAccidentals = s => s.replace(/♯/g, '#').replace(/♭/g, 'b');

export function noteToPc(name) {
  const m = /^([A-G])([#b]?)$/.exec(cleanAccidentals(String(name).trim()));
  if (!m) return null;
  return mod12(LETTER_PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0));
}

// What may follow a chord's root: qualities, extensions, alterations, sus/add, parentheses.
const SUFFIX_RE = /^(?:maj|min|mi|ma|dim|aug|sus|add|alt|no|omit|m|M|Δ|ø|°|\+|-|#|b|\d|\(|\)|,|\/(?=\d))*$/;

// Parse "F#m7b5/C#" into its parts; null when the text is not a chord.
export function parseChord(text) {
  const s = cleanAccidentals(String(text).trim());
  const m = /^([A-G])([#b]?)(.*)$/.exec(s);
  if (!m) return null;
  let rest = m[3];
  let bass = null;
  const bm = /\/([A-G])([#b]?)$/.exec(rest);
  if (bm) {
    bass = bm[1] + bm[2];
    rest = rest.slice(0, bm.index);
  }
  if (rest.length > 16 || !SUFFIX_RE.test(rest)) return null;
  const root = m[1] + m[2];
  return { root, rootPc: noteToPc(root), suffix: rest, bass, bassPc: bass ? noteToPc(bass) : null };
}

// Split off optional-chord parentheses: "(G7)" -> ["(", "G7", ")"]
function unwrap(chord) {
  const m = /^(\(?)(.*?)(\)?)$/.exec(String(chord).trim());
  if (m[1] && m[3]) return [m[1], m[2], m[3]];
  return ['', String(chord).trim(), ''];
}

export function isChordToken(token) {
  const [, inner] = unwrap(token);
  return !!inner && parseChord(inner) !== null;
}

const IGNORABLE_TOKEN = /^(?:\|+:?|:?\|+|\/+|-+|%|\.{2,}|\(?[x×]\s?\d+\)?|\(?\d+\s?[x×]\)?|\*+|>|<|→|~)$/i;
const NO_CHORD = /^n\.?c\.?$/i;

export function isNoChord(token) {
  return NO_CHORD.test(String(token).trim());
}

// A line made only of chords (and bar lines, repeat marks, or a leading "Intro:" label).
export function isChordLine(line) {
  const tokens = String(line).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  let chords = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isChordToken(t)) chords++;
    else if (IGNORABLE_TOKEN.test(t) || isNoChord(t)) continue;
    else if (i === 0 && /^[A-Za-z][\w -]*:$/.test(t) && tokens.length > 1) continue;
    else return false;
  }
  return chords > 0;
}

export function parseKey(text) {
  if (text == null) return null;
  let s = cleanAccidentals(String(text).trim());
  if (!s) return null;
  s = s[0].toUpperCase() + s.slice(1);
  const m = /^([A-G])([#b]?)\s*(.*)$/.exec(s);
  if (!m) return null;
  const rest = m[3].trim().toLowerCase();
  let minor;
  if (rest === '' || rest === 'maj' || rest === 'major' || rest === 'ma') minor = false;
  else if (rest === 'm' || rest === 'min' || rest === 'minor' || rest === 'mi' || rest === '-') minor = true;
  else return null;
  const tonic = m[1] + m[2];
  return { pc: noteToPc(tonic), minor, tonic, name: tonic + (minor ? 'm' : '') };
}

export function keyName(pc, minor) {
  return minor ? MINOR_TONICS[mod12(pc)] + 'm' : MAJOR_TONICS[mod12(pc)];
}

export function transposeKey(key, semis) {
  const k = parseKey(key);
  if (!k) return key || '';
  if (!mod12(semis)) return k.name;
  return keyName(k.pc + semis, k.minor);
}

// Semitones from one key to another (-5..6, the shorter way round).
export function keyDistance(from, to) {
  const a = parseKey(from), b = parseKey(to);
  if (!a || !b) return 0;
  const d = mod12(b.pc - a.pc);
  return d > 6 ? d - 12 : d;
}

// How each of the 12 pitch classes is spelled in a key: scale degrees take the
// key's letters (b3, b6, b7 as flats of the key, #4 as a sharp), avoiding Fb, Cb, E#, B#.
export function keySpelling(key) {
  const k = typeof key === 'object' && key ? key : parseKey(key);
  if (!k) return PLAIN_NAMES.slice();
  const tonic = k.tonic || (k.minor ? MINOR_TONICS[k.pc] : MAJOR_TONICS[k.pc]);
  const li = LETTERS.indexOf(tonic[0]);
  const relMajor = k.minor ? mod12(k.pc + 3) : k.pc;
  const flats = tonic.includes('b') || [1, 3, 5, 8, 10].includes(relMajor);
  const out = new Array(12);
  for (let step = 0; step < 12; step++) {
    const pc = mod12(k.pc + step);
    const letter = LETTERS[(li + DEGREE_STEP[step]) % 7];
    const diff = mod12(pc - LETTER_PC[letter] + 6) - 6;
    let name = diff === 0 ? letter : diff === 1 ? letter + '#' : diff === -1 ? letter + 'b' : null;
    if (!name || AWKWARD.has(name)) name = (flats ? FLAT_NAMES : SHARP_NAMES)[pc];
    out[pc] = name;
  }
  return out;
}

// Transpose one chord symbol. Text that is not a chord comes back unchanged.
export function transposeChord(chord, semis, spelling) {
  if (!mod12(semis)) return chord;
  const [open, inner, close] = unwrap(chord);
  const p = parseChord(inner);
  if (!p) return chord;
  const names = spelling || PLAIN_NAMES;
  const root = names[mod12(p.rootPc + semis)];
  const bass = p.bass ? '/' + names[mod12(p.bassPc + semis)] : '';
  return open + root + p.suffix + bass + close;
}

// Nashville number for a chord in a key. Minor keys count from their relative major (Am in C is 6m).
export function chordToNashville(chord, key) {
  const k = parseKey(key);
  const [open, inner, close] = unwrap(chord);
  const p = parseChord(inner);
  if (!k || !p) return chord;
  const tonic = k.minor ? mod12(k.pc + 3) : k.pc;
  const num = DEGREE_NAMES[mod12(p.rootPc - tonic)];
  const bass = p.bass ? '/' + DEGREE_NAMES[mod12(p.bassPc - tonic)] : '';
  return open + num + p.suffix + bass + close;
}

// Split a displayed chord into root, suffix and bass for styling.
export function splitChordForDisplay(text) {
  const [open, inner, close] = unwrap(text);
  const p = parseChord(inner);
  if (p) return { open, root: p.root, suffix: p.suffix, bass: p.bass ? '/' + p.bass : '', close };
  const n = /^([b#]?\d)(.*?)(\/[b#]?\d)?$/.exec(inner);
  if (n) return { open, root: n[1], suffix: n[2], bass: n[3] || '', close };
  return { open: '', root: text, suffix: '', bass: '', close: '' };
}

// The intervals a chord suffix spells, plus the shape family used for diagrams.
export function analyzeSuffix(suffix) {
  let rest = String(suffix || '').replace(/[(),\s]/g, '');
  let third = 4, fifth = 7, seventh = null, sixth = false, sus = '';
  const extra = [];
  let base = '';
  let m;
  const take = re => {
    m = re.exec(rest);
    if (m) rest = rest.slice(m[0].length);
    return !!m;
  };
  if (take(/^(dim7|°7|o7)/)) { third = 3; fifth = 6; seventh = 9; base = 'dim7'; }
  else if (take(/^(ø7?|m7b5|m7-5|mi7b5|min7b5)/)) { third = 3; fifth = 6; seventh = 10; base = 'm7b5'; }
  else if (take(/^(dim|°)/)) { third = 3; fifth = 6; base = 'dim'; }
  else if (take(/^(aug|\+)/)) { fifth = 8; base = 'aug'; }
  else if (take(/^(min|mi|m(?!aj)|-)/)) { third = 3; base = 'm'; }
  if (!base && rest === '5') return { intervals: [0, 7], family: '5' };
  if (!base && rest === '2') rest = 'sus2';
  if (!base && rest === '4') rest = 'sus4';
  if (take(/^(maj|ma|M|Δ)(13|11|9|7)?/)) {
    seventh = 11;
    if (m[2] && m[2] !== '7') extra.push(14);
    if (m[2] === '11') extra.push(17);
    if (m[2] === '13') extra.push(21);
  } else if (take(/^(13|11|9|7)/)) {
    if (seventh === null) seventh = 10;
    if (m[1] !== '7') extra.push(14);
    if (m[1] === '11') extra.push(17);
    if (m[1] === '13') extra.push(21);
  } else if (take(/^6(\/?9)?/)) {
    sixth = true;
    if (m[1]) extra.push(14);
  }
  if (/sus2/.test(rest)) { third = null; sus = 'sus2'; extra.push(2); }
  else if (/sus4?/.test(rest)) { third = null; sus = 'sus4'; extra.push(5); }
  const add = /add(9|2|11|4|13|6)/.exec(rest);
  if (add) extra.push({ 9: 14, 2: 14, 11: 17, 4: 5, 13: 21, 6: 9 }[add[1]]);
  if (/(b5|-5)/.test(rest)) fifth = 6;
  if (/(#5|\+5)/.test(rest)) fifth = 8;
  if (/b9/.test(rest)) extra.push(13);
  if (/#9/.test(rest)) extra.push(15);
  if (/#11/.test(rest)) extra.push(18);
  if (/b13/.test(rest)) extra.push(20);

  const tones = new Set([0, fifth]);
  if (third !== null) tones.add(third);
  if (seventh !== null) tones.add(seventh);
  if (sixth) tones.add(9);
  for (const e of extra) tones.add(e);

  let family;
  const minor = base === 'm';
  if (base && !minor) family = base;
  else if (sus) family = seventh === 10 && sus === 'sus4' ? '7sus4' : sus;
  else if (seventh === 11) family = minor ? 'mmaj7' : 'maj7';
  else if (seventh === 10) family = minor ? 'm7' : extra.includes(14) ? '9' : '7';
  else if (sixth) family = minor ? 'm6' : '6';
  else if (extra.includes(14)) family = minor ? 'madd9' : 'add9';
  else family = minor ? 'm' : '';
  return { intervals: [...tones].sort((a, b) => a - b), family };
}

export function chordTones(chord) {
  const [, inner] = unwrap(chord);
  const p = parseChord(inner);
  if (!p) return null;
  const { intervals, family } = analyzeSuffix(p.suffix);
  return { rootPc: p.rootPc, bassPc: p.bassPc, intervals, family, pcs: intervals.map(i => mod12(p.rootPc + i)) };
}

// Best guess at a song's key from its chords: the first chord, which is usually the tonic.
// The key a few chords are most likely in: the chart's own key when every one of them belongs to it, else
// what the first of them suggests.
export function blockKey(chords, chartKey) {
  const k = parseKey(chartKey);
  if (k) {
    const tonic = k.minor ? mod12(k.pc + 3) : k.pc;
    const scale = new Set([0, 2, 4, 5, 7, 9, 11].map(s => mod12(tonic + s)));
    const roots = chords.map(c => parseChord(unwrap(c)[1])).filter(Boolean);
    if (roots.length && roots.every(p => scale.has(p.rootPc))) return k.name;
  }
  return guessKey(chords);
}

export function guessKey(chords) {
  for (const c of chords) {
    const [, inner] = unwrap(c);
    const p = parseChord(inner);
    if (p) return p.root + (/^(min|mi|m(?!aj)|-)/.test(p.suffix) ? 'm' : '');
  }
  return '';
}
