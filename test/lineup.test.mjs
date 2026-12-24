import test from 'node:test';
import assert from 'node:assert/strict';
import { lineUp, wordLines } from '../src/js/lineup.js';

// Words as labels: each letter has a column. What is sung, letter by letter, as scores for every moment.
const col = c => c.charCodeAt(0) - 96;
const line = (text, section = 0) => ({ words: text.split(' ').map(w => [...w].map(col)), section });
function sing(items, { each = 3, slip = 0 } = {}) { // items: strings that are sung, numbers for moments of rest
  const rows = [], at = [];
  const row = c => { const r = new Float32Array(27).fill(-12); r[c] = -0.1; if (c) r[0] = -4; rows.push(r); };
  for (const it of items) {
    if (typeof it === 'number') { for (let i = 0; i < it; i++) row(0); continue; }
    it.split(' ').forEach(w => { at.push([w, rows.length]); [...w].forEach((c, i) => { row(slip && i % slip === slip - 1 ? 0 : col(c)); for (let k = 1; k < each; k++) row(0); }); });
    row(0);
  }
  const data = new Float32Array(rows.length * 27);
  rows.forEach((r, t) => data.set(r, t * 27));
  return { scores: { data, frames: rows.length, cols: 27 }, at };
}

test('words are found where they are sung, in the order they are sung', () => {
  const lines = [line('amazing grace how sweet'), line('that saved a wretch')], { scores, at } = sing([20, 'amazing grace how sweet', 15, 'that saved a wretch', 10]);
  const got = lineUp(lines, scores);
  assert.deepEqual(got.map(l => l.line), [0, 1]);
  const found = got.flatMap(l => l.words);
  found.forEach((w, i) => { assert.ok(Math.abs(w.from - at[i][1]) <= 1, `${at[i][0]} at ${w.from}, sung at ${at[i][1]}`); assert.ok(w.to > w.from); });
});

test('a chorus written once is found every time it is sung, and a verse that is left out is passed over', () => {
  const lines = [line('late night staying up', 0), line('messaging you again', 0), line('been thinking about you', 1), line('nothing else will do', 1), line('daylight comes too soon', 2)];
  const sung = ['late night staying up', 8, 'messaging you again', 10, 'been thinking about you', 6, 'nothing else will do', 20, 'daylight comes too soon', 9, 'been thinking about you', 5, 'nothing else will do', 12, 'been thinking about you', 5, 'nothing else will do', 9];
  assert.deepEqual(lineUp(lines, sing(sung).scores).map(l => l.line), [0, 1, 2, 3, 4, 2, 3, 2, 3]);
  assert.deepEqual(lineUp(lines, sing([5, 'late night staying up', 6, 'messaging you again', 9, 'daylight comes too soon', 9]).scores).map(l => l.line), [0, 1, 4]);
});

test('singing that is not written down is let by', () => {
  const lines = [line('amazing grace how sweet'), line('that saved a wretch')], { scores } = sing(['amazing grace how sweet', 6, 'oooh yeah oh', 6, 'that saved a wretch', 6]);
  assert.deepEqual(lineUp(lines, scores).map(l => l.line), [0, 1]);
});

test('a word with a piece not heard is still found, and nothing to go by gives nothing', () => {
  const lines = [line('amazing grace how sweet'), line('that saved a wretch')], { scores, at } = sing([4, 'amazing grace how sweet', 6, 'that saved a wretch', 6], { slip: 4 });
  const got = lineUp(lines, scores);
  assert.deepEqual(got.map(l => l.line), [0, 1]);
  assert.ok(Math.abs(got[1].words[0].from - at[4][1]) <= 3);
  assert.deepEqual(lineUp([], scores), []);
  assert.deepEqual(lineUp(lines, { data: new Float32Array(0), frames: 0, cols: 27 }), []);
});

test('the words of a song as someone has them', () => {
  const header = l => (/^(verse|chorus)/i.test(l) ? l.replace(/:$/, '') : null);
  const text = 'Verse 1:\n[G]Amazing [C]grace, how [G]sweet\n| G | C |\nthe sound (x2)\n\n{comment: softly}\nChorus\nMy chains are gone - I’ve been set free\n\n\nlast words';
  assert.deepEqual(wordLines(text, { header }), [
    { words: ['Amazing', 'grace,', 'how', 'sweet'], section: 1, label: 'Verse 1' },
    { words: ['the', 'sound'], section: 1, label: 'Verse 1' },
    { words: ['My', 'chains', 'are', 'gone', 'I’ve', 'been', 'set', 'free'], section: 3, label: 'Chorus' },
    { words: ['last', 'words'], section: 4, label: '' },
  ]);
  assert.deepEqual(wordLines('', { header }), []);
});
