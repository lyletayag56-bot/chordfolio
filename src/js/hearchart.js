// Turning what was heard in a recording into a chart: bars of beats with the chords where they change, or, when the
// words were heard too, verses and choruses with each chord at the syllable it changes on.
const BARS_A_LINE = 4;
const LINES_A_BLOCK = 4;

export const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Each beat's place in its bar, 0 for the first. Where it was not told beat by beat, bars are all of one length.
const placesOf = heard => heard.places || heard.beats.map((_, i) => (((i - heard.downbeat) % heard.meter) + heard.meter) % heard.meter);

// "Gmaj7" as "G", "Bm7" as "Bm": majors and minors only, for those who would rather play those.
export const plainChord = name => {
  const m = /^([A-G][#b]?)(.*)$/.exec(name);
  if (!m) return name;
  const kind = m[2].replace(/\/.*$/, '');
  return m[1] + (/^(m(?!aj)|min)/.test(kind) && !/^m7b5/.test(kind) ? 'm' : /^(dim|m7b5)/.test(kind) ? 'dim' : '');
};
// What was heard with its chords made plain, and those that are now the same joined up.
export function simplify(heard) {
  const chords = [];
  for (const c of heard.chords) {
    const chord = plainChord(c.chord), last = chords[chords.length - 1];
    if (last && last.chord === chord && last.beat + last.beats === c.beat) { last.beats += c.beats; last.end = c.end; } else chords.push({ ...c, chord });
  }
  return { ...heard, chords };
}

// The bars between two beats: [[beat, beat, ...], ...], the first and last perhaps not whole.
function barsBetween(places, from, to) {
  const bars = [];
  for (let b = Math.max(0, from); b < Math.min(places.length, to); b++) {
    if (!bars.length || places[b] === 0) bars.push([]);
    bars[bars.length - 1].push(b);
  }
  return bars;
}

// |[G]/ / / / |/ / / / |[C]/ / [D]/ / |[G]/ / / / |   A stroke for a beat, a dot for a beat of silence.
export function barChart(heard) {
  const { chords, beats, meter } = heard;
  if (!chords.length) return '';
  const places = placesOf(heard), startsAt = new Map(chords.map(c => [c.beat, c])), sounding = new Set();
  for (const c of chords) for (let b = c.beat; b < c.beat + c.beats; b++) sounding.add(b);
  const first = chords[0].beat, last = chords[chords.length - 1];
  // from the start of the first chord's bar, even where the recording begins inside it
  let start = first;
  while (start > 0 && places[start] !== 0) start--;
  const early = places[start] ?? 0;
  const out = [];
  let line = [], lines = 0, lineAt = start;
  const flush = () => {
    if (!line.length) return;
    if (lines % LINES_A_BLOCK === 0) {
      if (out.length) out.push('');
      out.push(`{comment: ${clock(beats[Math.max(0, Math.min(beats.length - 1, lineAt))] || 0)}}`);
    }
    out.push(`|${line.join(' |')} |`);
    line = [];
    lines++;
  };
  barsBetween(places, start, last.beat + last.beats).forEach((bar, i) => {
    if (!line.length) lineAt = bar[0];
    const cells = bar.map(b => { const c = startsAt.get(b); return (c ? `[${c.chord}]` : '') + (sounding.has(b) ? '/' : '.'); });
    if (!i) for (let k = 0; k < early; k++) cells.unshift('.');
    while (cells.length < meter && bar[bar.length - 1] === last.beat + last.beats - 1) cells.push('.'); // the song's last bar, made whole
    line.push(cells.join(' '));
    if (line.length === BARS_A_LINE) flush();
  });
  flush();
  return out.join('\n');
}

// --- the words ----------------------------------------------------------------------------------------------------

// What a speech model writes when there is no singing to hear: nothing but marks, or one of the stock lines
// it falls back on over music.
const NOT_WORDS = /^[\s♪♫*.,!?\-–—…"'“”]*$/;
const STOCK = /^(thank you|thanks|thank you (very|so) much|thanks for watching|thank you for watching|you|bye|bye[- ]bye|subtitles by .*|.*amara\.org.*|(the )?(intro|outro|music|instrumental|interlude|applause|laughter|silence))[.!]*$/i;
// "[MUSIC PLAYING]", "(upbeat music)": a description, not words. The closing mark is sometimes missing.
const tidy = text => String(text || '').replace(/[♪♫]/g, ' ').replace(/\[[^[\]]*\]?/g, ' ').replace(/\([^()]*\)?/g, ' ').replace(/\s+/g, ' ').trim();
// the same few words over and over, far past what a song does: the model going round in circles
const circling = words => words.length >= 12 && new Set(words.map(w => w.toLowerCase())).size <= words.length / 4;
const SLOWEST = 2.5; // seconds a sung word may last; a phrase said to last longer was not being sung all that time

// heard: [{ text, start, end }] in seconds, as a speech model gives them, words or whole phrases. Gives every word
// with its time, in order; `ends` marks the last word of a phrase.
export function sungWords(heard) {
  const out = [];
  const items = heard
    .map(p => ({ start: Number(p.start), end: Number(p.end), text: String(p.text || '') }))
    .filter(p => Number.isFinite(p.start))
    .sort((a, b) => a.start - b.start);
  for (const p of items) {
    const whole = tidy(p.text), words = whole.split(' ');
    if (NOT_WORDS.test(whole)) continue;
    if (words.length === 1 && !/^\s|\s$/.test(p.text)) { // a word by itself
      const end = Number.isFinite(p.end) && p.end > p.start ? Math.min(p.end, p.start + 2 * SLOWEST) : p.start + 0.3;
      out.push({ text: whole, start: p.start, end });
      continue;
    }
    if (STOCK.test(whole) || circling(words)) continue;
    const end = Number.isFinite(p.end) && p.end > p.start ? Math.min(p.end, p.start + SLOWEST * words.length) : p.start + 0.4 * words.length;
    // a word's share of the phrase is its length: all a phrase's timing says is where it starts and ends
    const total = words.reduce((n, w) => n + w.length + 1, 0);
    let run = 0;
    const timed = words.map(w => {
      const at = p.start + ((end - p.start) * run) / total;
      run += w.length + 1;
      return { text: w, start: at, end: p.start + ((end - p.start) * run) / total };
    });
    timed[timed.length - 1].ends = true;
    // the same phrase heard twice over, where two stretches of the recording met
    const tail = out.slice(-timed.length);
    if (tail.length && p.start < tail[tail.length - 1].end - 0.5 && tail.map(w => w.text).join(' ') === whole) continue;
    out.push(...timed);
  }
  return out;
}

// Words into lines as they are written: a new line where the singer rests, where the sense ends, and before a line
// gets too long for the page. beat: seconds a beat.
export function lyricLines(heard, { beat = 0.5 } = {}) {
  const words = sungWords(heard), lines = [];
  const rest = i => Math.max(0, words[i + 1].start - words[i].end), apart = Math.max(1.2, 2 * beat);
  const put = (a, b) => lines.push({ start: words[a].start, end: words[b].end, words: words.slice(a, b + 1).map(({ text, start, end }) => ({ text, start, end })) });
  for (let a = 0; a < words.length;) {
    let z = a;
    while (z + 1 < words.length && rest(z) < apart) z++;
    // the best places to break this stretch, all of them weighed together
    const n = z - a + 1, best = new Float64Array(n + 1), from = new Int32Array(n + 1);
    for (let j = 1; j <= n; j++) {
      best[j] = Infinity;
      const i1 = a + j - 1, w = words[i1];
      let good = 0;
      if (j < n) {
        good = 1.6 * Math.min(1, rest(i1) / (0.8 * beat));
        if (/[.!?;:…]["”’)]*$/.test(w.text)) good += 1; else if (/,["”’)]*$/.test(w.text)) good += 0.7;
        if (w.ends) good += 1.6; else if (/^\p{Lu}/u.test(words[i1 + 1].text) && !/^I\b/.test(words[i1 + 1].text)) good += 0.5;
      }
      let chars = -1;
      for (let i = j - 1; i >= 0 && j - i <= 16; i--) {
        chars += words[a + i].text.length + 1;
        const size = chars > 36 ? ((chars - 36) / 12) ** 2 : chars < 18 ? 0.8 * ((18 - chars) / 10) ** 2 : 0;
        const c = best[i] + size + (j < n ? 1.2 - good : 0);
        if (c < best[j]) { best[j] = c; from[j] = i; }
      }
    }
    const cuts = [];
    for (let j = n; j > 0; j = from[j]) cuts.push(j);
    let p = 0;
    for (const j of cuts.reverse()) { put(a + p, a + j - 1); p = j; }
    a = z + 1;
  }
  return lines;
}

// A line as it is printed: it begins with a capital, and does not end with a comma or a full stop.
function printed(words) {
  const out = words.map(w => w.text);
  out[0] = out[0].replace(/^(["“‘(]*)(\p{Ll})/u, (m, q, c) => q + c.toUpperCase());
  out[out.length - 1] = out[out.length - 1].replace(/([^.])[.,;:]+$/, '$1');
  return out;
}

const plain = text => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// How alike two lines are, 0 to 1: the words they share in the same order.
function alike(a, b) {
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  let row = new Uint8Array(m + 1);
  for (let i = 0; i < n; i++) {
    const next = new Uint8Array(m + 1);
    for (let j = 0; j < m; j++) next[j + 1] = a[i] === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]);
    row = next;
  }
  return (2 * row[m]) / (n + m);
}

// The run of lines that comes back the most: { size, at: [line, line, ...] }, or null. taken: lines already spoken for.
function refrain(keys, taken) {
  const N = keys.length, same = [];
  for (let i = 0; i < N; i++) { same.push(new Float32Array(N)); for (let j = 0; j < N; j++) same[i][j] = j < i ? same[j][i] : alike(keys[i], keys[j]); }
  let best = null;
  for (let size = 2; size <= Math.min(10, N >> 1); size++) {
    for (let i = 0; i + size <= N; i++) {
      let words = 0, free = true;
      for (let k = 0; k < size; k++) { words += keys[i + k].length; if (taken[i + k]) free = false; }
      if (!free || words < 8) continue;
      const at = [i];
      for (let j = i + size; j + size <= N; j++) {
        let sum = 0, low = 1;
        for (let k = 0; k < size; k++) { const s = taken[j + k] ? 0 : same[i + k][j + k]; sum += s; low = Math.min(low, s); }
        if (sum / size >= 0.65 && low >= 0.35) { at.push(j); j += size - 1; }
      }
      const score = (at.length - 1) * words;
      if (at.length > 1 && (!best || score > best.score)) best = { score, size, at };
    }
  }
  return best;
}

// Lines into verses and choruses: [{ label, lines }]. A part begins after a long rest, and where words that come back
// begin and end. bar: seconds a bar.
export function lyricParts(lines, bar = 2) {
  const N = lines.length;
  if (!N) return [];
  const keys = lines.map(l => l.words.map(w => plain(w.text)).filter(Boolean)), label = new Array(N).fill(''), begins = new Uint8Array(N);
  begins[0] = 1;
  const rests = lines.slice(1).map((l, i) => l.start - lines[i].end), usual = rests.slice().sort((a, b) => a - b)[rests.length >> 1] || 0;
  const long = Math.max(1.75 * bar, 2.2 * usual + 0.5 * bar);
  rests.forEach((r, i) => { if (r >= long) begins[i + 1] = 1; });
  const mark = (found, name) => found.at.forEach(i => {
    begins[i] = 1;
    if (i + found.size < N) begins[i + found.size] = 1;
    for (let k = 0; k < found.size; k++) { label[i + k] = name; if (k) begins[i + k] = 0; }
  });
  const chorus = refrain(keys, label);
  if (chorus) {
    mark(chorus, 'Chorus');
    const other = refrain(keys, label);
    if (other && other.at.filter(i => label[i + other.size] === 'Chorus').length >= 2) mark(other, 'Pre-chorus');
  }
  const parts = [];
  for (let i = 0; i < N; i++) {
    if (begins[i] || label[i] !== label[i - 1]) parts.push({ label: label[i], lines: [] });
    parts[parts.length - 1].lines.push(lines[i]);
  }
  // a line standing alone between two long rests belongs with what is before it, unless it is all there is
  for (let i = parts.length - 1; i > 0; i--) if (!parts[i].label && !parts[i - 1].label && parts[i].lines.length === 1) parts[i - 1].lines.push(...parts.splice(i, 1)[0].lines);
  let verse = 0;
  for (const p of parts) if (!p.label) p.label = `Verse ${++verse}`;
  if (verse === 1) for (const p of parts) if (p.label === 'Verse 1') p.label = 'Verse';
  return parts;
}

// Where the syllables of a word begin, by its letters: a guess, but a chord half way through a word is nearer the
// right place at one of these than at the word's start.
function syllables(word) {
  const at = [0], re = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœ]+/gi, vowels = [];
  let m;
  while ((m = re.exec(word))) vowels.push([m.index, m.index + m[0].length]);
  // a silent e at the end is no syllable of its own
  if (vowels.length > 1 && /[^aeiouyl]e['’s]?[.,!?;:]*$/i.test(word) && vowels[vowels.length - 1][1] - vowels[vowels.length - 1][0] === 1) vowels.pop();
  for (let i = 1; i < vowels.length; i++) {
    const gap = vowels[i][0] - vowels[i - 1][1]; // the consonants between: one goes with what follows, two are shared
    at.push(vowels[i][0] - Math.min(gap, gap === 1 ? 1 : gap === 2 && /[bcdfgkpt][lr]|[cpstw]h/i.test(word.slice(vowels[i][0] - 2, vowels[i][0])) ? 2 : 1));
  }
  return at;
}

// One line of words with the chords that change while it is sung, each at its syllable; a chord that changes in a
// rest stands between the words.
function chordedLine(line, chords, early) {
  const text = line.own ? line.words.map(w => w.text) : printed(line.words), put = line.words.map(() => []), after = line.words.map(() => []);
  for (const c of chords) {
    const t = c.start + early;
    let i = line.words.findIndex((w, k) => t < (k + 1 < line.words.length ? line.words[k + 1].start : Infinity));
    if (i < 0) i = line.words.length - 1;
    const w = line.words[i], through = (c.start - w.start) / Math.max(0.05, w.end - w.start), marks = syllables(text[i]);
    if (t <= w.start || through < 0.3 || (marks.length === 1 && through < 0.6 && c.start - w.start < 0.35)) { put[i].push([0, c.chord]); continue; }
    // in the breath before the next word it belongs to that word
    if (i + 1 < line.words.length && through >= 0.75 && line.words[i + 1].start - c.start < 0.45) { put[i + 1].push([0, c.chord]); continue; }
    if (through < 0.95 && marks.length > 1) { put[i].push([marks[Math.max(1, Math.min(marks.length - 1, Math.round(through * marks.length)))], c.chord]); continue; }
    after[i].push(c.chord);
  }
  return text.map((word, i) => {
    let out = word;
    // from the end, so that places stay true; of two chords on one syllable the later is written after the word
    const used = new Set(), late = [];
    for (const [at, chord] of put[i]) if (used.has(at)) late.push(chord); else used.add(at);
    const once = put[i].filter(([at], k) => put[i].findIndex(([a]) => a === at) === k);
    for (const [at, chord] of once.sort((a, b) => b[0] - a[0])) out = `${out.slice(0, at)}[${chord}]${out.slice(at)}`;
    return [out, ...[...late, ...after[i]].map(c => `[${c}]`)].join(' ');
  }).join(' ');
}

// | [G] | [C] [D] | / |   A chord or more to a bar, a stroke for a bar with no change. Gives the rows, each with the time
// it lasts: [{ text, start, end }].
function barRows(heard, places, from, to) {
  const { chords, beats, duration } = heard, rows = [], when = b => (b < beats.length ? beats[b] : duration ?? beats[beats.length - 1]);
  let row = [], start = 0, any = false;
  const bars = barsBetween(places, from, to);
  bars.forEach((bar, i) => {
    const inside = chords.filter(c => c.beat >= bar[0] && c.beat <= bar[bar.length - 1]).map(c => c.chord);
    const sounding = chords.find(c => c.beat <= bar[0] && c.beat + c.beats > bar[0]);
    if (!i && sounding && sounding.beat < bar[0]) inside.unshift(sounding.chord);
    any = any || inside.length > 0;
    if (!row.length) start = when(bar[0]);
    row.push(inside.length ? inside.map(c => `[${c}]`).join(' ') : sounding ? '/' : '.');
    if (row.length === BARS_A_LINE || i === bars.length - 1) { rows.push({ text: `| ${row.join(' | ')} |`, start, end: when(bar[bar.length - 1] + 1) }); row = []; }
  });
  return any ? rows : [];
}

// Lines of someone's own words, placed where they are sung (see placeWords in words.js), as parts to be charted: the
// words stay as they were written, and a part keeps the name it was given. lines: what they were placed from.
export function placedParts(placed, lines, bar = 2) {
  const sung = placed.map(({ line, words }) => ({ line, start: words[0].start, end: words[words.length - 1].end, words, own: true })), parts = [], times = new Map();
  let last = null;
  for (const l of sung) {
    const { section, label } = lines[l.line];
    if (!last || lines[last.line].section !== section || l.line <= last.line) { parts.push({ label, section, lines: [] }); times.set(section, (times.get(section) || 0) + 1); }
    parts[parts.length - 1].lines.push(l);
    last = l;
  }
  if (new Set(parts.map(p => p.section)).size < 2 && parts.every(p => !p.label)) return lyricParts(sung, bar); // written without a gap
  // parts with no name: the one sung most often is the chorus, the others are verses
  const most = Math.max(...times.values());
  let verse = 0;
  const names = new Map();
  for (const p of parts) {
    if (!p.label && !names.has(p.section)) names.set(p.section, most > 1 && times.get(p.section) === most && ![...names.values()].includes('Chorus') ? 'Chorus' : `Verse ${++verse}`);
    p.label = p.label || names.get(p.section);
  }
  return parts;
}

// What chartParts and songFrom want to be told of the words, from what findWords (views/wordsfind.js) gave.
export const wordsForChart = (heard, words) => (!words ? {} : words.phrases ? { phrases: words.phrases } : { parts: placedParts(words.placed, words.lines, (60 / heard.tempo) * heard.meter) });

// The whole chart as parts, each line of it with the time it lasts: [{ label, start, end, lines: [{ text, start, end }]
// }], text being ChordPro. words: { phrases } as they were heard, or { parts } from placedParts; with neither, bars.
export function chartParts(heard, { phrases = null, parts: own = null } = {}) {
  const { chords, beats } = heard, places = placesOf(heard);
  const beat = beats.length > 1 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0.5, bar = beat * heard.meter;
  const parts = own || lyricParts(phrases ? lyricLines(phrases, { beat }) : [], bar), out = [];
  const add = (label, lines) => { if (lines.length) out.push({ label, start: lines[0].start, end: lines[lines.length - 1].end, lines }); };
  if (!parts.length) {
    const z = chords[chords.length - 1];
    if (!z) return out;
    let from = chords[0].beat;
    while (from > 0 && places[from] !== 0) from--;
    const rows = barRows(heard, places, from, z.beat + z.beats);
    for (let i = 0; i < rows.length; i += LINES_A_BLOCK) add(clock(rows[i].start), rows.slice(i, i + LINES_A_BLOCK));
    return out;
  }
  const early = Math.min(0.2, beat / 3); // a chord often lands a moment before its word
  const beatAt = t => { let i = 0; while (i < beats.length && beats[i] < t - 0.12) i++; return i; };
  const barAt = t => { let i = beatAt(t); while (i > 0 && places[i] !== 0) i--; return i; };
  let next = 0; // the first chord not yet written
  // the whole bars from one beat to another, when there are enough of them to be worth writing
  const between = (label, from, until, least) => {
    let a = from;
    while (a < places.length && places[a] !== 0) a++;
    if (until - a < least * heard.meter) return false;
    add(label, barRows(heard, places, a, until));
    while (next < chords.length && chords[next].beat < until) next++;
    return true;
  };
  let start = chords.length ? chords[0].beat : 0;
  while (start > 0 && places[start] !== 0) start--;
  if (!between('Intro', start, barAt(parts[0].lines[0].start), 1)) while (next < chords.length && chords[next].end <= parts[0].lines[0].start) next++;
  parts.forEach((part, p) => {
    const rows = [];
    part.lines.forEach((line, i) => {
      const after = part.lines[i + 1], following = after || (parts[p + 1] && parts[p + 1].lines[0]), tail = line.words[line.words.length - 1];
      const until = following ? Math.min(following.start - early, line.end + (after ? Infinity : bar)) : line.end + 0.5 * beat, here = [];
      while (next < chords.length && chords[next].start < until) { if (chords[next].end > line.start) here.push(chords[next]); next++; }
      // a line begins with the chord that is sounding, as chord sheets do
      if (!here.length || here[0].start > line.words[0].end - 0.05) {
        const now = chords.find(c => c.start <= line.start + early && c.end > line.start + early);
        if (now && now !== here[0]) here.unshift({ ...now, start: line.start });
      }
      // a chord that comes just before the next line, and is written at its start, is not written here as well
      const end = here[here.length - 1];
      if (here.length > 1 && after && end.start > tail.start + 0.15 && end.end > after.start + early && after.start - end.start < 0.75 * bar) here.pop();
      rows.push({ text: chordedLine(line, here, early), start: line.start, end: line.end });
    });
    add(part.label, rows);
    const last = part.lines[part.lines.length - 1], following = parts[p + 1];
    if (following) between('Instrumental', beatAt(last.end), barAt(following.lines[0].start), 2);
    else if (chords.length) { const z = chords[chords.length - 1]; between('Outro', beatAt(last.end), z.beat + z.beats, 2); }
  });
  return out;
}

// The words, with the chords on them, in verses and choruses; bars played between them get rows of their own.
export const lyricChart = (heard, words) => chartParts(heard, words).map(p => [p.label, ...p.lines.map(l => l.text)].join('\n')).join('\n\n');

// A song for the library from what was heard.
export function songFrom(heard, { title = '', artist = '', phrases = null, parts = null } = {}) {
  const sung = (parts && parts.length) || (phrases && sungWords(phrases).length);
  return {
    title: title.trim() || 'Heard song',
    artist: artist.trim(),
    key: heard.key,
    capo: 0,
    tempo: heard.tempo,
    time: `${heard.meter}/4`,
    tags: [],
    copyright: '',
    notes: 'Worked out by ear from a recording. Check it against the song.',
    content: sung ? lyricChart(heard, { phrases, parts }) : barChart(heard),
  };
}

// A title from a file's name: "03 - My_Song (live).mp3" gives "My Song (live)".
export function titleFromFile(name) {
  return String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').replace(/^\s*\d{1,3}\s*[-.)]\s*/, '').replace(/\s+/g, ' ').trim();
}
