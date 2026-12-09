// Turning what was heard in a recording into a chart: bars of beats with the chords where they change, or,
// when the words were heard too, the words with each chord on the word it changes at.
const BARS_A_LINE = 4;
const LINES_A_BLOCK = 4;

export const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// |[G]/ / / / |/ / / / |[C]/ / [D]/ / |[G]/ / / / |   A stroke for a beat, a dot for a beat of silence.
export function barChart(heard) {
  const { chords, beats, meter } = heard;
  if (!chords.length) return '';
  const startsAt = new Map(chords.map(c => [c.beat, c]));
  const sounding = new Set();
  for (const c of chords) for (let b = c.beat; b < c.beat + c.beats; b++) sounding.add(b);
  const phase = ((heard.downbeat % meter) + meter) % meter;
  const first = chords[0].beat;
  const start = first - ((((first - phase) % meter) + meter) % meter);
  const last = chords[chords.length - 1];
  const end = last.beat + last.beats;
  const out = [];
  let line = [];
  let lines = 0;
  const flush = () => {
    if (!line.length) return;
    if (lines % LINES_A_BLOCK === 0) {
      const at = start + lines * BARS_A_LINE * meter;
      if (out.length) out.push('');
      out.push(`{comment: ${clock(beats[Math.max(0, Math.min(beats.length - 1, at))] || 0)}}`);
    }
    out.push(`|${line.join(' |')} |`);
    line = [];
    lines++;
  };
  for (let b = start; b < end; b += meter) {
    const bar = [];
    for (let k = 0; k < meter; k++) {
      const c = startsAt.get(b + k);
      bar.push((c ? `[${c.chord}]` : '') + (sounding.has(b + k) ? '/' : '.'));
    }
    line.push(bar.join(' '));
    if (line.length === BARS_A_LINE) flush();
  }
  flush();
  return out.join('\n');
}

// What a speech model writes when there is no singing to hear: nothing but marks, or one of the stock lines
// it falls back on over music.
const NOT_WORDS = /^[\s♪♫*.,!?\-–—…]*$/;
const STOCK = /^(thank you|thanks|thank you (very|so) much|thanks for watching|thank you for watching|you|bye|bye[- ]bye|subtitles by .*|.*amara\.org.*)[.!]*$/i;
// "[MUSIC PLAYING]", "(upbeat music)": a description, not words. The closing mark is sometimes missing.
const tidy = text => String(text || '').replace(/[♪♫]/g, ' ').replace(/\[[^[\]]*\]?/g, ' ').replace(/\([^()]*\)?/g, ' ').replace(/\s+/g, ' ').trim();
// the same few words over and over, far past what a song does: the model going round in circles
const circling = words => words.length >= 12 && new Set(words.map(w => w.toLowerCase())).size <= words.length / 4;
const SLOWEST = 2.5; // seconds a sung word may last; a phrase said to last longer was not being sung all that time

// phrases: [{ start, end, text }] in seconds, as a speech model hears them. Gives them cleaned, in order,
// with a time for every word, and long ones divided.
export function lyricLines(phrases, { longest = 11 } = {}) {
  const lines = [];
  const sorted = phrases
    .map(p => ({ start: Number(p.start), end: Number(p.end), text: tidy(p.text) }))
    .filter(p => Number.isFinite(p.start) && !NOT_WORDS.test(p.text) && !STOCK.test(p.text) && !circling(p.text.split(' ')))
    .sort((a, b) => a.start - b.start);
  for (const p of sorted) {
    const words = p.text.split(' ');
    const end = Number.isFinite(p.end) && p.end > p.start ? Math.min(p.end, p.start + SLOWEST * words.length) : p.start + 0.4 * words.length;
    // a word's share of the phrase is its length: all a phrase's timing says is where it starts and ends
    const total = words.reduce((n, w) => n + w.length + 1, 0);
    let run = 0;
    const timed = words.map(w => {
      const at = p.start + ((end - p.start) * run) / total;
      run += w.length + 1;
      return { text: w, start: at, end: p.start + ((end - p.start) * run) / total };
    });
    const parts = Math.ceil(timed.length / longest);
    const size = Math.ceil(timed.length / parts);
    for (let i = 0; i < timed.length; i += size) {
      const ws = timed.slice(i, i + size);
      lines.push({ start: ws[0].start, end: ws[ws.length - 1].end, words: ws });
    }
  }
  // the same line heard twice over, where two stretches of the recording met
  return lines.filter((l, i) => i === 0 || l.start >= lines[i - 1].end - 0.5 || l.words.map(w => w.text).join(' ') !== lines[i - 1].words.map(w => w.text).join(' '));
}

// The words, with the chords on them; chords played between the lines get lines of their own.
export function lyricChart(heard, phrases) {
  const lines = lyricLines(phrases);
  if (!lines.length) return barChart(heard);
  const { chords, beats, meter } = heard;
  const beat = beats.length > 1 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0.5;
  const bar = beat * meter;
  const early = Math.min(0.25, beat / 2); // a chord often lands a moment before its word
  const out = [];
  let next = 0; // the first chord not yet written
  let shown = ''; // the chord last written
  let before = null;
  const between = (until, gap) => {
    const names = [];
    while (next < chords.length && chords[next].start < until - early) {
      if (chords[next].chord !== names[names.length - 1]) names.push(chords[next].chord);
      next++;
    }
    const long = gap >= 2 * bar;
    if (long && out.length) out.push('');
    if (names.length && (long || names.length > 1)) {
      if (!out.length && long) out.push('{comment: Intro}');
      out.push(names.map(n => `[${n}]`).join(' '));
      shown = names[names.length - 1];
      if (long) out.push('');
    }
  };
  for (const line of lines) {
    between(line.start, before === null ? line.start - (chords[0] ? chords[0].start : 0) : line.start - before);
    const marks = line.words.map(() => '');
    while (next < chords.length && chords[next].start < line.end - early) {
      const at = chords[next].start + early;
      let w = line.words.findIndex(x => at < x.end);
      if (w < 0) w = line.words.length - 1;
      while (w < marks.length && marks[w]) w++;
      if (w >= marks.length) break; // more chords than words: the rest go after the line
      marks[w] = chords[next].chord;
      next++;
    }
    if (!marks[0]) {
      // a line begins with the chord that is sounding, as chord sheets do
      const now = [...chords].reverse().find(c => c.start <= line.start + early && c.end > line.start);
      if (now) marks[0] = now.chord;
    }
    out.push(line.words.map((w, i) => (marks[i] ? `[${marks[i]}]` : '') + w.text).join(' '));
    shown = marks.filter(Boolean).pop() || shown;
    before = line.end;
  }
  const rest = [];
  for (; next < chords.length; next++) if (chords[next].chord !== (rest.length ? rest[rest.length - 1] : shown)) rest.push(chords[next].chord);
  if (rest.length) out.push('', rest.map(n => `[${n}]`).join(' '));
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// A song for the library from what was heard.
export function songFrom(heard, { title = '', phrases = null } = {}) {
  return {
    title: title.trim() || 'Heard song',
    artist: '',
    key: heard.key,
    capo: 0,
    tempo: heard.tempo,
    time: `${heard.meter}/4`,
    tags: [],
    copyright: '',
    notes: 'Chords worked out by ear from a recording. Check them against the song.',
    content: phrases && phrases.length ? lyricChart(heard, phrases) : barChart(heard),
  };
}

// A title from a file's name: "03 - My_Song (live).mp3" gives "My Song (live)".
export function titleFromFile(name) {
  return String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').replace(/^\s*\d{1,3}\s*[-.)]\s*/, '').replace(/\s+/g, ' ').trim();
}
