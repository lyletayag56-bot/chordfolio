import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hearChords, chordNow } from '../src/js/hear.js';
import { decimator, resample, quietCuts } from '../src/js/sound.js';
import { barChart, lyricLines, lyricChart, songFrom, titleFromFile, clock } from '../src/js/hearchart.js';
import { parseChordPro, chordsOf } from '../src/js/chordpro.js';
import { band, marks, chordNotes } from './synth.mjs';

const G = 'G G C G G G D D Em C G D G C G G'.split(' ');

test('a song in G is heard right: chords, tempo, bars and key', async () => {
  const b = band(G, { bpm: 100 });
  const h = await hearChords(b.samples, b.rate);
  assert.ok(marks(h, b.truth, b.beat).share > 0.95);
  assert.equal(h.tempo, 100);
  assert.equal(h.meter, 4);
  assert.equal(h.key, 'G');
  assert.equal(h.chords[0].chord, 'G');
  assert.ok(h.chords[0].beats >= 7, 'no stray chord before the first');
});

test('a waltz, a minor key and a recording tuned flat', async () => {
  const waltz = band('C C F C C C G G C C F C G G C C'.split(' '), { bpm: 132, meter: 3 });
  const w = await hearChords(waltz.samples, waltz.rate);
  assert.equal(w.meter, 3);
  assert.ok(marks(w, waltz.truth, waltz.beat).share > 0.95);

  const minor = band('Am Am F F C C G G Am Am Dm Dm E E Am Am'.split(' '), { bpm: 126 });
  const m = await hearChords(minor.samples, minor.rate);
  assert.equal(m.key, 'Am');
  assert.ok(marks(m, minor.truth, minor.beat).share > 0.95);

  const flat = band(['D', 'D', 'G', 'A', 'D A', 'Bm G', 'D A', 'G A', 'D', 'D', 'G', 'A'], { bpm: 84, cents: -30 });
  const f = await hearChords(flat.samples, flat.rate);
  assert.ok(Math.abs(f.tuning + 30) <= 8, `tuning heard as ${f.tuning}`);
  assert.ok(marks(f, flat.truth, flat.beat).share > 0.95);
});

test('the same song is heard at the rates a microphone gives', async () => {
  const b = band(G, { bpm: 100 });
  for (const rate of [16000, 14700]) {
    const x = resample(b.samples, b.rate, rate);
    const h = await hearChords(x, rate);
    assert.ok(marks(h, b.truth, b.beat).share > 0.95, `at ${rate}`);
  }
});

test('silence and very short sounds give nothing', async () => {
  assert.equal(await hearChords(new Float32Array(22050 * 20), 22050), null);
  assert.equal(await hearChords(new Float32Array(22050 * 2).fill(0.1), 22050), null);
  assert.equal(chordNow(new Float32Array(16000), 16000), '');
});

test('the chord sounding now', () => {
  const rate = 16000;
  const x = new Float32Array(rate);
  for (const midi of [45, 52, 57, 60, 64]) { // A minor
    const f = 440 * 2 ** ((midi - 69) / 12);
    for (let h = 1; h <= 4; h++) for (let i = 0; i < x.length; i++) x[i] += (0.1 / h) * Math.sin((2 * Math.PI * f * h * i) / rate);
  }
  assert.equal(chordNow(x, rate), 'Am');
  assert.deepEqual(chordNotes('Am').pcs.sort((a, b) => a - b), [0, 4, 9]);
});

test('sound arriving in pieces comes down the same as all at once', () => {
  const rate = 48000;
  const x = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate) + 0.5 * Math.sin((2 * Math.PI * 15000 * i) / rate));
  const whole = decimator(3)(x);
  const d = decimator(3);
  const parts = [];
  for (let at = 0; at < x.length; at += 128) parts.push(d(x.subarray(at, at + 128)));
  const joined = Float32Array.from(parts.flatMap(p => [...p]));
  assert.equal(joined.length, whole.length);
  for (let i = 0; i < whole.length; i += 97) assert.ok(Math.abs(joined[i] - whole[i]) < 1e-6);
  // the high note is gone, the low one kept
  let peak = 0;
  for (let i = 100; i < whole.length - 100; i++) peak = Math.max(peak, Math.abs(whole[i]));
  assert.ok(peak > 0.9 && peak < 1.1, `peak ${peak}`);
  assert.equal(resample(x, rate, 16000).length, 16000);
  assert.equal(resample(x, rate, rate), x);
});

test('long sound is cut where it is quiet', () => {
  const rate = 16000;
  const x = Float32Array.from({ length: rate * 70 }, (_, i) => Math.sin(i / 7));
  for (let i = rate * 25; i < rate * 25.5; i++) x[i] = 0; // a gap at 25 seconds
  const cuts = quietCuts(x, rate);
  assert.equal(cuts[0], 0);
  assert.ok(Math.abs(cuts[1] / rate - 25.25) < 0.3, `cut at ${cuts[1] / rate}`);
  assert.ok(cuts.length >= 3 && x.length - cuts[cuts.length - 1] <= 29 * rate);
});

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

test('a chart of bars from the chords heard', () => {
  const text = barChart(heard);
  assert.equal(text, '{comment: 0:00}\n|[G]/ / / / |/ / / / |[C]/ / [D]/ / |[G]/ / / / |\n|/ / / / |. . . . |[Em]/ / / / |/ / / / |');
  assert.deepEqual(chordsOf(parseChordPro(text)), ['G', 'C', 'D', 'G', 'Em']);
  // a song that starts before the first full bar
  const pickup = barChart({ ...heard, downbeat: 2, chords: [{ start: 0, end: 1, beat: 0, beats: 2, chord: 'D' }, { start: 1, end: 3, beat: 2, beats: 4, chord: 'G' }] });
  assert.equal(pickup, '{comment: 0:00}\n|. . [D]/ / |[G]/ / / / |');
  assert.equal(clock(125), '2:05');
});

test('chords go on the words they change at', () => {
  const phrases = [
    { start: 2, end: 6, text: ' Amazing grace how sweet the sound' },
    { start: 6.2, end: 9.8, text: 'that saved a wretch like me ♪' },
    { start: 10, end: 11, text: '[Music]' },
    { start: 14.5, end: 15.9, text: 'I once was lost' },
  ];
  const text = lyricChart(heard, phrases);
  const lines = text.split('\n');
  assert.equal(lines[0], '[G]Amazing grace how [C]sweet [D]the sound');
  assert.equal(lines[1], '[G]that saved a wretch like me');
  assert.equal(lines[2], '');
  assert.equal(lines[3], '[Em]');
  assert.equal(lines[5], '[Em]I once was lost');
  assert.equal(lyricLines(phrases).length, 3);
  assert.equal(lyricLines([{ start: 0, end: 12, text: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four' }]).length, 3);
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
  assert.deepEqual(lines.map(l => l.words.map(w => w.text).join(' ')), ['Hold me now', 'so long']);
  assert.equal(lines[1].end, 89, 'two words are not sung for twenty-six seconds');
  assert.equal(lyricChart(heard, made.slice(0, 5)), barChart(heard), 'no words at all: the chart of bars');
});

test('a song for the library', () => {
  const s = songFrom(heard, { title: ' My song ' });
  assert.equal(s.title, 'My song');
  assert.equal(s.key, 'G');
  assert.equal(s.tempo, 120);
  assert.equal(s.time, '4/4');
  assert.ok(s.content.startsWith('{comment: 0:00}'));
  assert.ok(songFrom(heard, { phrases: [{ start: 2, end: 6, text: 'Amazing grace' }] }).content.includes('Amazing'));
  assert.equal(titleFromFile('03 - My_Song (live).mp3'), 'My Song (live)');
  assert.equal(titleFromFile('recording.m4a'), 'recording');
});
