import test from 'node:test';
import assert from 'node:assert/strict';
import { assemble, changeFeel } from '../src/js/ears.js';
import { KINDS } from '../src/js/chordnet.js';

const id = name => { const m = /^([A-G]#?)(.*)$/.exec(name); return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].indexOf(m[1]) * 14 + KINDS.indexOf(m[2]); };
const FPS = 22050 / 2048;
// What the networks would say of a song with one chord to a bar of four beats.
function song(bars, { beat = 0.5, lead = 0.3, bass = null, tail = 1 } = {}) {
  const secs = lead + bars.length * 4 * beat + tail, frames = Math.ceil(secs * FPS), data = new Float32Array(frames * 169).fill(-6), low = new Int8Array(frames);
  for (let t = 0; t < frames; t++) {
    const b = Math.floor((t / FPS - lead) / (4 * beat)), name = bars[b];
    data[t * 169 + (name ? id(name) : 168)] = -1;
    low[t] = name ? (bass && bass(t / FPS - lead)) ?? Math.floor(id(name) / 14) : 0;
  }
  const beats = [], places = [];
  for (let i = 2; i < bars.length * 4 - 2; i++) { beats.push(lead + i * beat); places.push(i % 4); } // the ends are not heard
  return { follow: { beats, places, meter: 4 }, scores: { data, frames, fps: FPS, bass: low }, secs };
}
const chart = heard => heard.chords.map(c => `${c.chord}:${c.beat}+${c.beats}`).join(' ');

test('beats, chords and key are put together, from end to end of the song', () => {
  const s = song('G C G D Em C D G'.split(' ')), heard = assemble(s.follow, s.scores, s.secs);
  assert.equal(heard.key, 'G');
  assert.equal(heard.tempo, 120);
  assert.equal(heard.meter, 4);
  assert.ok(heard.beats[0] < 0.35 && heard.beats[heard.beats.length - 1] > s.secs - 0.6, 'the beat is carried on to both ends');
  assert.equal(heard.places[heard.downbeat], 0);
  assert.deepEqual(heard.chords.map(c => c.chord), ['G', 'C', 'G', 'D', 'Em', 'C', 'D', 'G']);
  assert.ok(heard.chords.every((c, i) => !i || heard.places[c.beat] === 0), 'every chord on a first beat');
  assert.ok(heard.chords.every(c => Math.abs(c.start - heard.beats[c.beat]) < 1e-9));
});

test('a bass that holds another note of the chord is written', () => {
  const s = song('G C G D Em C D G'.split(' '), { bass: t => (t >= 4 && t < 6 ? 11 : null) }); // G/B in the third bar
  assert.deepEqual(assemble(s.follow, s.scores, s.secs).chords.map(c => c.chord), ['G', 'C', 'G/B', 'D', 'Em', 'C', 'D', 'G']);
  const half = song('G C G D Em C D G'.split(' '), { bass: t => (t >= 5 && t < 6 ? 11 : null) }); // only its second half
  const got = assemble(half.follow, half.scores, half.secs);
  assert.deepEqual(got.chords.map(c => c.chord), ['G', 'C', 'G', 'G/B', 'D', 'Em', 'C', 'D', 'G']);
  assert.deepEqual(got.chords.slice(2, 4).map(c => c.beats), [2, 2]);
});

test('the pace can be doubled and halved, and comes back the same', () => {
  const s = song('G C G D Em C D G'.split(' ')), heard = assemble(s.follow, s.scores, s.secs), fast = changeFeel(heard, 'double'), slow = changeFeel(heard, 'half');
  assert.equal(fast.tempo, 240);
  assert.equal(slow.tempo, 60);
  assert.deepEqual(fast.chords.map(c => c.chord), heard.chords.map(c => c.chord));
  assert.deepEqual(slow.chords.map(c => c.chord), heard.chords.map(c => c.chord));
  assert.ok(slow.chords.slice(1, -1).every(c => c.beats === 2));
  const back = changeFeel(slow, 'double');
  assert.equal(back.tempo, 120);
  assert.deepEqual(back.chords.map(c => c.chord), heard.chords.map(c => c.chord));
  // the same when the scores have not been kept
  const { scores, ...bare } = heard;
  for (const [way, want] of [['double', fast], ['half', slow]]) {
    const got = changeFeel(bare, way);
    const when = h => h.chords.map(c => `${c.chord} at ${c.start.toFixed(2)} for ${c.beats}, beat ${h.places[c.beat]} of the bar`);
    assert.deepEqual(when(got), when(want), way);
    assert.equal(got.tempo, want.tempo);
  }
  // the new bars start where chords change: both halves of one bar in one bar
  const pairs = changeFeel(assemble(...(p => [p.follow, p.scores, p.secs])(song('G G C C G G D D Em Em C C'.split(' ')))), 'half');
  assert.ok(pairs.chords.every((c, i) => !i || pairs.places[c.beat] === 0), chart(pairs));
});

test('a song with no beat to follow still gets its chords, and one with no chords gives nothing', () => {
  const s = song('G C G D'.split(' ')), heard = assemble({ beats: [], places: [], meter: 4 }, s.scores, s.secs);
  assert.deepEqual(heard.chords.map(c => c.chord), ['G', 'C', 'G', 'D']);
  const none = song(Array(4).fill(null));
  assert.equal(assemble(none.follow, none.scores, none.secs), null);
});
