import test from 'node:test';
import assert from 'node:assert/strict';
import { singing, hearAll, timed, modelFor, instead, modelSize, MODELS, LANGUAGES } from '../src/js/words.js';

const RATE = 16000;
// A voice that sings in these stretches (seconds) and is all but silent between them.
const voice = (secs, ...stretches) => {
  const x = new Float32Array(secs * RATE);
  for (let i = 0; i < x.length; i++) x[i] = 1e-4 * Math.sin(i * 0.9);
  for (const [a, b] of stretches) for (let i = Math.round(a * RATE); i < Math.round(b * RATE); i++) x[i] += 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE);
  return x;
};
const secs = list => list.map(([a, b]) => [a / RATE, b / RATE]);

test('a voice is cut where it pauses, long silences left out', () => {
  const { runs, pieces } = singing(voice(90, [2, 5], [5.8, 12], [12.9, 20], [30, 36], [36.6, 44], [70, 75]), RATE);
  assert.equal(runs.length, 6);
  secs(runs).forEach(([a, b], i) => { const want = [[2, 5], [5.8, 12], [12.9, 20], [30, 36], [36.6, 44], [70, 75]][i]; assert.ok(Math.abs(a - want[0]) < 0.05 && Math.abs(b - want[1]) < 0.05); });
  assert.deepEqual(secs(pieces).map(([a, b]) => [Math.round(a), Math.round(b)]), [[2, 20], [30, 44], [70, 75]]);
  for (const [a, b] of pieces) assert.ok(b - a <= 29 * RATE);
});

test('singing without a pause is cut at a quiet moment, and silence gives nothing', () => {
  const x = voice(70, [1, 69]);
  for (let i = 24.9 * RATE; i < 25.1 * RATE; i++) x[i] *= 0.1; // a breath
  const { pieces } = singing(x, RATE);
  assert.ok(pieces.length >= 3 && pieces.every(([a, b]) => b - a <= 29 * RATE));
  assert.ok(Math.abs(pieces[0][1] / RATE - 25) < 0.3, `cut at ${pieces[0][1] / RATE}`);
  for (let i = 1; i < pieces.length; i++) assert.ok(pieces[i][0] <= pieces[i - 1][1] + 0.1 * RATE, 'nothing is left out');
  assert.deepEqual(singing(new Float32Array(20 * RATE), RATE), { runs: [], pieces: [] });
  assert.deepEqual(singing(new Float32Array(0), RATE), { runs: [], pieces: [] });
});

test('every piece is heard, its words put at their place in the song', async () => {
  const x = voice(60, [2, 6], [30, 34]), told = [];
  const words = await hearAll(x, async audio => [{ text: 'la', start: 0.4, end: 0.4 + 0.5 }, { text: 'di', start: audio.length / RATE - 1, end: audio.length / RATE - 0.5 }], (done, of) => told.push([done, of]));
  assert.deepEqual(words.map(w => w.text), ['la', 'di', 'la', 'di']);
  assert.ok(Math.abs(words[0].start - 2) < 0.05 && Math.abs(words[2].start - 30) < 0.05, JSON.stringify(words));
  assert.deepEqual(told, [[0, 2], [1, 2], [2, 2]]);
});

test('where there is singing and no words were given, that stretch is heard again', async () => {
  const x = voice(30, [2, 26]), asked = [];
  const words = await hearAll(x, async audio => {
    asked.push(audio.length / RATE);
    // the first time it stops after five seconds
    return asked.length === 1 ? [{ text: 'first', start: 0.4, end: 5 }] : [{ text: 'second', start: 1, end: 15 }];
  });
  assert.equal(asked.length, 2);
  assert.ok(asked[1] < asked[0] - 4);
  assert.deepEqual(words.map(w => w.text), ['first', 'second']);
  assert.ok(words[1].start > 7 && words[1].start < 8.5, `${words[1].start}`);
  // nothing at all heard in a piece: it is not asked for ever
  let times = 0;
  assert.deepEqual(await hearAll(x, async () => { times++; return []; }), []);
  assert.equal(times, 1);
});

test('a word that was not found is put between its neighbours', () => {
  const at = (from, to) => ({ from, to });
  const got = timed(['one', 'two', 'three', 'four'], [at(10, 12), at(-1, -1), at(-1, -1), at(20, 22)], 0.1);
  assert.deepEqual(got.map(w => w.text), ['one', 'two', 'three', 'four']);
  assert.deepEqual(got.map(w => [+w.start.toFixed(2), +w.end.toFixed(2)]), [[1, 1.2], [1.2, 1.6], [1.6, 2], [2, 2.2]]);
  assert.deepEqual(timed(['a', 'b'], [at(-1, -1), at(10, 12)], 0.1).map(w => +w.start.toFixed(2)), [0.7, 1]);
  assert.deepEqual(timed(['a', 'b'], [at(10, 12), at(-1, -1)], 0.1).map(w => +w.start.toFixed(2)), [1, 1.2]);
});

test('the model depends on the language, and each has a pinned copy and a size', async () => {
  assert.deepEqual(await modelFor('en'), { name: 'nano', device: 'wasm' });
  assert.deepEqual(await modelFor('tl'), { name: 'small', device: 'wasm' });
  assert.deepEqual(await modelFor('tl', { lining: true }), { name: 'nano', device: 'wasm' });
  // what is tried when one will not run, down to one that every device can carry
  const chain = from => { const out = []; for (let w = from; w; w = instead(w)) out.push(`${w.name} ${w.device}`); return out; };
  assert.deepEqual(chain({ name: 'nano', device: 'webgpu' }), ['nano webgpu', 'nano wasm']);
  assert.deepEqual(chain({ name: 'turbo', device: 'webgpu' }), ['turbo webgpu', 'small wasm']);
  assert.deepEqual(chain({ name: 'turbo', device: 'wasm' }), ['turbo wasm', 'small wasm']);
  for (const m of Object.values(MODELS)) {
    assert.match(m.revision, /^[0-9a-f]{40}$/);
    for (const device of Object.keys(m.dtype)) assert.ok(m.bytes[device] > 1e8);
  }
  assert.ok(modelSize({ name: 'nano', device: 'webgpu' }) < modelSize({ name: 'nano', device: 'wasm' }));
  assert.equal(new Set(LANGUAGES.map(([c]) => c)).size, LANGUAGES.length);
  assert.equal(LANGUAGES.filter(([, , nano]) => nano).length, 14);
});
