import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitParts, partName, partText, shiftChords, moveAdded, fromNote, fromNoteText,
  parseChordPro, parseLyricLine, chordsOverLyricsToChordPro, detectFormat, extractMeta, buildChordPro,
  toPlainText, sniffHeader, matchSectionHeader, chordsOf, lyricsText,
} from '../src/js/chordpro.js';

test('parseLyricLine splits chords and syllables', () => {
  const l = parseLyricLine('A[G]mazing [G7]grace');
  assert.deepEqual(l.segments, [
    { chord: null, lyric: 'A' },
    { chord: 'G', lyric: 'mazing ' },
    { chord: 'G7', lyric: 'grace' },
  ]);
  assert.ok(l.hasChords && l.hasLyrics);
  const only = parseLyricLine('[G]  [C]  [D]');
  assert.ok(only.hasChords && !only.hasLyrics);
  assert.deepEqual(parseLyricLine('[D]').segments, [{ chord: 'D', lyric: '' }]);
});

test('parseChordPro reads metadata, sections, comments and cues', () => {
  const song = parseChordPro(`{title: Test Song}
{artist: Someone}
{key: G}
# a comment that is not shown
{start_of_verse: Verse 1}
[G]Hello [C]world
{end_of_verse}

{soc}
[D]Sing it
{eoc}
{c: Repeat twice}
{chorus}
[Bridge]
[Em]Over the [C]hill
{sot}
e|---0---|
{eot}`);
  assert.equal(song.meta.title, 'Test Song');
  assert.equal(song.meta.key, 'G');
  const kinds = song.sections.map(s => [s.type, s.label]);
  assert.deepEqual(kinds, [['verse', 'Verse 1'], ['chorus', null], ['none', null], ['bridge', 'Bridge'], ['tab', null]]);
  assert.equal(song.sections[2].lines[0].type, 'comment');
  assert.equal(song.sections[2].lines[1].type, 'cue');
  assert.equal(song.sections[4].lines[0].text, 'e|---0---|');
  assert.deepEqual(chordsOf(song), ['G', 'C', 'D', 'Em', 'C']);
});

test('section headers are recognised in many spellings', () => {
  assert.equal(matchSectionHeader('Verse 1:'), 'Verse 1');
  assert.equal(matchSectionHeader('[CHORUS]'), 'Chorus');
  assert.equal(matchSectionHeader('Pre-Chorus'), 'Pre-chorus');
  assert.equal(matchSectionHeader('Chorus x2'), 'Chorus ×2');
  assert.equal(matchSectionHeader('(Bridge)'), 'Bridge');
  assert.equal(matchSectionHeader('Verse of a song about rain'), null);
  assert.equal(matchSectionHeader('[G]'), null);
});

test('chords over lyrics convert to ChordPro', () => {
  const sheet = [
    'Verse 1:',
    ' G      G7         C         G',
    'Amazing grace, how sweet the sound',
    '     G       Em          D',
    'That saved a wretch like me',
    '',
    'Chorus',
    'C    G',
    '',
    'Intro: G  D  Em  C',
  ].join('\n');
  assert.equal(detectFormat(sheet), 'chords-over-lyrics');
  const cp = chordsOverLyricsToChordPro(sheet);
  assert.equal(cp, [
    '{start_of_verse: Verse 1}',
    'A[G]mazing [G7]grace, how [C]sweet the [G]sound',
    'That [G]saved a [Em]wretch like [D]me',
    '{end_of_verse}',
    '',
    '{start_of_chorus: Chorus}',
    '[C]    [G]',
    '{end_of_chorus}',
    '',
    '{start_of_verse: Intro}',
    '[G]  [D]  [Em]  [C]',
    '{end_of_verse}',
  ].join('\n'));
});

test('chords beyond the end of a lyric line are kept', () => {
  const cp = chordsOverLyricsToChordPro('G              D\nShort line');
  assert.equal(cp, '[G]Short line     [D]');
});

test('detectFormat', () => {
  assert.equal(detectFormat('{title: X}\n[G]la la'), 'chordpro');
  assert.equal(detectFormat('[G]la la [C]la\n[D]la'), 'chordpro');
  assert.equal(detectFormat('Just some words\nand more words'), 'plain');
});

test('extractMeta and buildChordPro round-trip', () => {
  const { meta, body } = extractMeta('{title: Song}\n{key: D}\n{capo: 2}\n\n[D]Words');
  assert.deepEqual(meta, { title: 'Song', key: 'D', capo: '2' });
  assert.equal(body, '[D]Words');
  const cho = buildChordPro({ title: 'Song', artist: 'Me', key: 'D', capo: 2, tags: ['Folk'], content: '[D]Words' });
  assert.equal(cho, '{title: Song}\n{artist: Me}\n{key: D}\n{capo: 2}\n{tags: Folk}\n\n[D]Words\n');
});

test('toPlainText lines chords up over syllables', () => {
  const parsed = parseChordPro('{start_of_chorus}\nA[G]mazing [G7]grace\n[C]   [D]\n{end_of_chorus}');
  const txt = toPlainText(parsed, { mapChord: c => c });
  assert.equal(txt, '[Chorus]\n G      G7\nAmazing grace\nC  D\n');
  const nash = toPlainText(parsed, { mapChord: c => c.toLowerCase(), showChords: false });
  assert.equal(nash, '[Chorus]\nAmazing grace\n');
});

test('sniffHeader takes a title block but never a first lyric line', () => {
  const a = sniffHeader('Amazing Grace\nJohn Newton\n\nKey: G\nCapo 2\n\n[Verse 1]\nG\nAmazing grace');
  assert.deepEqual(a.info, { title: 'Amazing Grace', artist: 'John Newton', key: 'G', capo: 2 });
  assert.ok(a.body.startsWith('[Verse 1]'));
  const b = sniffHeader('Red River Valley - Traditional\n\nD\nFrom this valley');
  assert.deepEqual(b.info, { title: 'Red River Valley', artist: 'Traditional' });
  const c = sniffHeader('From this valley they say you are going\nWe will miss your bright eyes and sweet smile\nFor they say');
  assert.deepEqual(c.info, {});
  assert.ok(c.body.startsWith('From this valley'));
});

test('lyricsText drops chords, directives and headers', () => {
  assert.equal(lyricsText('{title: X}\nVerse 1:\nA[G]mazing grace\nG  C\nhow sweet'), 'Amazing grace\nhow sweet');
});

test('a chart is split into its parts, as written', () => {
  const text = ['{title: Two Songs}', '{key: G}', 'Intro', '[G] [C] [G]', '', 'Verse 1', 'A[G]mazing [G7]grace', 'That saved', '',
    '{start_of_chorus}', '[C]Sing it [G]out', '{end_of_chorus}', '', 'loose line [Em]one', 'loose two', '', 'another [D]one', '',
    '{chorus}', '', '{c: End slowly}'].join('\n');
  const parts = splitParts(text);
  assert.deepEqual(parts.map(partName), ['Intro', 'Verse 1', 'Chorus', '“loose line one”', '“another one”', 'Chorus (again)', 'Note: End slowly']);
  assert.deepEqual(parts.map(p => [p.from, p.to]), [[2, 4], [5, 8], [9, 12], [13, 15], [16, 17], [18, 19], [20, 21]], 'each knows its lines');
  assert.equal(parts[5].repeats, parts[2], 'a {chorus} cue knows the chorus it means');
  assert.equal(partText(parts[1], { note: 'From “Two Songs”' }),
    '{start_of_verse: Verse 1}\n{c: From “Two Songs”}\nA[G]mazing [G7]grace\nThat saved\n{end_of_verse}');
  assert.equal(partText(parts[5]), '{start_of_chorus}\n[C]Sing it [G]out\n{end_of_chorus}', 'a cue is written out as its chorus');
  assert.equal(partText(parts[3]), '{start_of_verse}\nloose line [Em]one\nloose two\n{end_of_verse}', 'unnamed lines stand as a section of their own');
  // what is taken out can be put into another chart and read back as the same parts
  const again = splitParts(parts.map(p => partText(p)).join('\n\n'));
  assert.deepEqual(again.map(p => p.lines), parts.map(p => (p.repeats || p).lines));
  assert.deepEqual(splitParts(''), []);
  assert.deepEqual(splitParts('{chorus}'), [], 'a cue with no chorus before it is nothing');
});

test('chords in a piece of chart move without the words', () => {
  assert.equal(shiftChords('A[G]mazing [C/E]grace [*N.C.] [F#m7] (x2)', 2), 'A[A]mazing [D/F#]grace [*N.C.] [G#m7] (x2)');
  assert.equal(shiftChords('[G]one [B7]two', 1, 'Ab'), '[Ab]one [C7]two', 'named for the key they land in');
  assert.equal(shiftChords('[G] [Em]', -2), '[F] [Dm]');
  assert.equal(shiftChords('[G] [Em]', 12), '[G] [Em]');
  assert.equal(shiftChords('no chords [here?]', 3), 'no chords [here?]');
});

test('the parts taken from another song change key by themselves', () => {
  const chart = ['{start_of_verse: Verse 1}', '[G]One [C]two', '{end_of_verse}', '',
    '{start_of_bridge: Bridge}', '{c: From “All Hail”}', 'Let [D]every [Em]knee [C]bow [G] [G/B]', '{end_of_bridge}', '',
    '{start_of_verse: Verse 2}', '{c: From “All Hail”}', '[Gsus]more', '{end_of_verse}', '',
    '{start_of_chorus}', '{c: From “Other Song” · Key of E}', '[E]la [B]la', '{end_of_chorus}', '',
    '{start_of_verse: Verse 3}', '[G]mine', '{end_of_verse}'].join('\n');
  const up = moveAdded(chart, 0, 1, 'G').split('\n');
  assert.equal(up[1], '[G]One [C]two', 'the chart they were put into stays');
  assert.equal(up[5], '{c: From “All Hail” · Key of Ab}', 'a note that did not say its key takes the chart’s, and says so from then on');
  assert.equal(up[6], 'Let [Eb]every [Fm]knee [Db]bow [Ab] [Ab/C]');
  assert.deepEqual(up.slice(10, 12), ['{c: From “All Hail” · Key of Ab}', '[Absus]more'], 'the next part from the same song goes with it');
  assert.deepEqual(up.slice(15, 17), ['{c: From “Other Song” · Key of E}', '[E]la [B]la'], 'parts from a third song do not');
  assert.equal(up[20], '[G]mine');
  assert.equal(moveAdded(chart, 1, 1, 'G'), up.join('\n'), 'whichever of its notes is used');
  const other = moveAdded(chart, 2, -2, 'G').split('\n');
  assert.deepEqual(other.slice(15, 17), ['{c: From “Other Song” · Key of D}', '[D]la [A]la']);
  assert.equal(other[6], 'Let [D]every [Em]knee [C]bow [G] [G/B]');
  assert.equal(moveAdded(chart, 3, 1, 'G'), null, 'no such note');
  assert.deepEqual(fromNote('From “A “quoted” one” · Key of F#m'), { title: 'A “quoted” one', key: 'F#m' });
  assert.equal(fromNote('Slowly'), null);
  assert.equal(shiftChords('{c: From “X” · Key of G}\n[G]la', 2), '{c: From “X” · Key of A}\n[A]la', 'a note that names a key moves with its chords');
  const plain = toPlainText(parseChordPro('{c: From “X” · Key of G}\n[G]la'), { mapChord: c => c, mapKey: () => 'Bb' });
  assert.match(plain, /\(From “X” · Key of Bb\)/, 'and in a text export it names the key shown');
  assert.equal(fromNoteText('X', ''), 'From “X”');
});
