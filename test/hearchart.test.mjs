import test from 'node:test';
import assert from 'node:assert/strict';
import { barChart, lyricLines, lyricParts, lyricChart, chartParts, placedParts, wordsForChart, songFrom, titleFromFile, simplify, plainChord, clock } from '../src/js/hearchart.js';
import { parseChordPro, chordsOf } from '../src/js/chordpro.js';

const heard = {
  duration: 20, tempo: 120, meter: 4, downbeat: 0, sure: true, key: 'G', tuning: 0,
  beats: Array.from({ length: 40 }, (_, i) => i * 0.5),
  chords: [
    { start: 0, end: 4, beat: 0, beats: 8, chord: 'G' },
    { start: 4, end: 5, beat: 8, beats: 2, chord: 'C' },
    { start: 5, end: 6, beat: 10, beats: 2, chord: 'D' },
    { start: 6, end: 10, beat: 12, beats: 8, chord: 'G' },
    { start: 12, end: 16, beat: 24, beats: 8, chord: 'Em' },
  ],
};
// a song of so many bars of 2 seconds, a chord to a bar
const barsOf = names => ({ duration: names.length * 2, tempo: 120, meter: 4, downbeat: 0, key: 'G', beats: Array.from({ length: names.length * 4 }, (_, i) => i * 0.5), chords: names.map((chord, i) => ({ chord, start: 2 * i, end: 2 * i + 2, beat: 4 * i, beats: 4 })) });
// phrases at their times, each word with its own
const words = (text, start, each = 0.4) => text.split(' ').map((w, i) => ({ text: w, start: start + i * each, end: start + (i + 0.9) * each }));
const says = lines => lines.map(l => l.words.map(w => w.text).join(' '));

test('a chart of bars from the chords heard', () => {
  const text = barChart(heard);
  assert.equal(text, '{comment: 0:00}\n|[G]/ / / / |/ / / / |[C]/ / [D]/ / |[G]/ / / / |\n|/ / / / |. . . . |[Em]/ / / / |/ / / / |');
  assert.deepEqual(chordsOf(parseChordPro(text)), ['G', 'C', 'D', 'G', 'Em']);
  // a song that starts before the first full bar
  const pickup = barChart({ ...heard, downbeat: 2, chords: [{ start: 0, end: 1, beat: 0, beats: 2, chord: 'D' }, { start: 1, end: 3, beat: 2, beats: 4, chord: 'G' }] });
  assert.equal(pickup, '{comment: 0:00}\n|. . [D]/ / |[G]/ / / / |');
  assert.equal(clock(125), '2:05');
});

test('a bar cut short stays short, where the places of the beats are told', () => {
  const beats = Array.from({ length: 10 }, (_, i) => i * 0.5), places = [0, 1, 2, 3, 0, 1, 0, 1, 2, 3];
  const chords = [{ start: 0, end: 2, beat: 0, beats: 4, chord: 'G' }, { start: 2, end: 3, beat: 4, beats: 2, chord: 'C' }, { start: 3, end: 5, beat: 6, beats: 4, chord: 'D' }];
  assert.equal(barChart({ duration: 5, tempo: 120, meter: 4, downbeat: 0, beats, places, chords }), '{comment: 0:00}\n|[G]/ / / / |[C]/ / |[D]/ / / / |');
});

test('chords go on the words they change at', () => {
  const phrases = [
    ...words('Amazing grace how sweet the sound', 2, 0.6), // "sweet" at 3.8, "sound" at 5
    { start: 6.2, end: 9.8, text: 'that saved a wretch like me ♪' },
    { start: 10, end: 11, text: '[Music]' },
    ...words('I once was lost', 14.5),
  ];
  assert.equal(lyricChart(heard, { phrases }), [
    'Intro', '| [G] |', '',
    'Verse', '[G]Amazing grace how [C]sweet the [D]sound', '[G]That saved a wretch like me [Em]', '[Em]I once was lost',
  ].join('\n'));
  assert.equal(lyricLines(phrases).length, 3);
});

test('a chord that comes half way through a word stands at a syllable, one while a word is held after it', () => {
  const sung = [{ text: 'Amazing', start: 1.2, end: 2.8 }, { text: 'grace', start: 2.9, end: 4.4 }, { text: 'today', start: 4.75, end: 5.3 }, { text: 'again', start: 6.05, end: 6.6 }];
  assert.deepEqual(chartParts(barsOf(['G', 'C', 'D', 'G']), { phrases: sung })[0].lines.map(l => l.text), ['[G]Ama[C]zing grace [D] today [G]again']);
});

test('words are set in lines at the rests, at a length that reads well', () => {
  const phrases = [...words('late night staying up', 1), ...words('messaging you', 4), ...words("can I express what I'm feeling for", 6)];
  assert.deepEqual(says(lyricLines(phrases)), ['late night staying up', 'messaging you', "can I express what I'm feeling for"]);
  // one long breath is broken all the same
  const long = lyricLines([{ start: 0, end: 12, text: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four' }]);
  assert.ok(long.length >= 4 && says(long).every(t => t.length <= 60), JSON.stringify(says(long)));
  assert.equal(says(long).join(' ').split(' ').length, 24, 'no word lost');
  // a full stop is a better place than the middle of a sentence
  assert.deepEqual(says(lyricLines(words('I have been there. You know that well enough', 0, 0.5))), ['I have been there.', 'You know that well enough']);
});

test('what a speech model makes up over music is left out', () => {
  const made = [
    { start: 0, end: 5, text: ' [MUSIC PLAYING]' },
    { start: 5, end: 9, text: '(upbeat music)' },
    { start: 9, end: 30, text: ' Thank you.' },
    { start: 30, end: 58, text: '[ OUTRO MUSIC PLAYING [ OUTRO MUSIC PLAYING [ OUTRO MUSIC' },
    { start: 58, end: 80, text: Array(30).fill('la la oh').join(' ') },
    { start: 80, end: 84, text: '♪ Hold me now ♪' },
    { start: 84, end: 110, text: 'so long' },
  ];
  const lines = lyricLines(made);
  assert.deepEqual(says(lines), ['Hold me now so long']);
  assert.equal(lines[0].end, 89, 'two words are not sung for twenty-six seconds');
  assert.equal(songFrom(heard, { phrases: made.slice(0, 5) }).content, barChart(heard), 'no words at all: the chart of bars');
});

// verse, chorus, verse, chorus, each of four lines two bars long
const chorus = ["I've been thinking about you lately", "that's a massive understatement baby", "can't stop thinking about you", 'all day and all night long'];
const verses = [['late night staying up again', 'messaging you till the morning', "can I express what I'm feeling", 'without revealing the truth'], ['finally figured it out now', 'I got my head around it', "although I know that I've got to", 'get myself out of this habit']];
const sungSong = (() => {
  const out = [];
  let t = 4;
  for (const v of verses) for (const block of [v, chorus]) { for (const l of block) { out.push(...words(l, t, 0.45)); t += 4; } }
  return out;
})();
const long = barsOf(Array.from({ length: 36 }, (_, i) => 'G C Em D'.split(' ')[i % 4]));

test('verses and choruses are told apart by the words that come back', () => {
  const parts = lyricParts(lyricLines(sungSong, { beat: 0.5 }), 2);
  assert.deepEqual(parts.map(p => p.label), ['Verse 1', 'Chorus', 'Verse 2', 'Chorus']);
  assert.ok(parts.every(p => p.lines.length === 4), JSON.stringify(parts.map(p => says(p.lines))));
  const charted = chartParts(long, { phrases: sungSong });
  assert.deepEqual(charted.map(p => p.label), ['Intro', 'Verse 1', 'Chorus', 'Verse 2', 'Chorus', 'Outro']);
  assert.equal(charted[0].lines[0].text, '| [G] | [C] |');
  assert.equal(charted[1].lines[0].text, '[Em]Late night staying up a[D]gain');
  // every line has its time, in order: a chart that moves along with the song needs that
  const all = charted.flatMap(p => p.lines);
  all.forEach((l, i) => { assert.ok(l.end > l.start); if (i) assert.ok(l.start >= all[i - 1].start); });
  assert.equal(lyricChart(long, { phrases: sungSong }).split('\n\n').length, 6);
  assert.ok(songFrom(long, { phrases: sungSong }).content.startsWith('Intro\n| [G] | [C] |\n\nVerse 1\n[Em]Late'));
});

test('words someone already has keep their writing and their parts', () => {
  const lines = [
    { words: ['Late', 'night,', 'staying', 'up...'], section: 1, label: 'Verse' },
    { words: ["I've", 'been', 'THINKING', 'about', 'you'], section: 2, label: '' },
    { words: ['All', 'day', 'long'], section: 3, label: '' },
  ];
  const at = (line, start) => ({ line, words: lines[line].words.map((text, i) => ({ text, start: start + i * 0.4, end: start + i * 0.4 + 0.35 })) });
  const placed = [at(0, 4), at(1, 8), at(2, 12), at(1, 16)], parts = placedParts(placed, lines);
  assert.deepEqual(parts.map(p => p.label), ['Verse', 'Chorus', 'Verse 1', 'Chorus']);
  const text = lyricChart(barsOf('G C D Em G C D Em G G'.split(' ')), { parts });
  assert.match(text, /Verse\n\[D\]Late night, staying up\.\.\./);
  assert.match(text, /Chorus\n\[G\]I've been THINKING about you/);
  assert.equal(text.match(/THINKING/g).length, 2, 'sung twice, though written once');
  assert.deepEqual(wordsForChart({ tempo: 120, meter: 4 }, { placed, lines }).parts.map(p => p.label), parts.map(p => p.label));
  assert.deepEqual(wordsForChart({ tempo: 120, meter: 4 }, null), {});
});

test('without words the parts are blocks of bars', () => {
  const parts = chartParts(long);
  assert.deepEqual(parts.map(p => p.label), ['0:00', '0:32', '1:04']);
  assert.deepEqual(parts[2].lines.map(l => [l.text, l.start, l.end]), [['| [G] | [C] | [Em] | [D] |', 64, 72]]);
  assert.deepEqual(chartParts({ ...long, chords: [] }), []);
});

test('chords can be made plain', () => {
  assert.deepEqual(['Gmaj7', 'Bm7', 'D7', 'Asus4', 'F#m7b5', 'G/B', 'Cm(maj7)', 'E'].map(plainChord), ['G', 'Bm', 'D', 'A', 'F#dim', 'G', 'Cm', 'E']);
  const s = simplify({ chords: [{ start: 0, end: 2, beat: 0, beats: 4, chord: 'G' }, { start: 2, end: 3, beat: 4, beats: 2, chord: 'Gmaj7' }, { start: 3, end: 5, beat: 6, beats: 4, chord: 'C/E' }] });
  assert.deepEqual(s.chords.map(c => [c.chord, c.beats, c.end]), [['G', 6, 3], ['C', 4, 5]]);
});

test('a song for the library', () => {
  const s = songFrom(heard, { title: ' My song ', artist: ' Someone ' });
  assert.equal(s.title, 'My song');
  assert.equal(s.artist, 'Someone');
  assert.equal(s.key, 'G');
  assert.equal(s.tempo, 120);
  assert.equal(s.time, '4/4');
  assert.ok(s.content.startsWith('{comment: 0:00}'));
  assert.ok(songFrom(heard, { phrases: [{ start: 2, end: 6, text: 'Amazing grace' }] }).content.includes('Amazing'));
  assert.equal(titleFromFile('03 - My_Song (live).mp3'), 'My Song (live)');
  assert.equal(titleFromFile('recording.m4a'), 'recording');
});
