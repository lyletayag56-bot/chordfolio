// Chord diagrams: guitar and ukulele fingerings (common open shapes, then movable barre shapes or a
// search of the neck) drawn as small SVG fretboards, and a piano keyboard with the chord's notes.
import { parseChord, chordTones, mod12 } from './music.js';
import { esc } from './util.js';

const X = -99; // a muted string (offsets in the movable shapes go down to -1)
const INSTRUMENTS = {
  guitar: { strings: 6, tuning: [40, 45, 50, 55, 59, 64] },
  ukulele: { strings: 4, tuning: [67, 60, 64, 69] },
};

const shape = s => s.split('').map(c => (c === 'x' ? X : parseInt(c, 36)));

// Open-position guitar chords by root pitch class and shape family (frets low E to high E).
const GUITAR_OPEN = {
  '0:': 'x32010', '0:7': 'x32310', '0:maj7': 'x32000', '0:add9': 'x32030', '0:sus2': 'x30013', '0:sus4': 'x33011', '0:6': 'x32210',
  '2:': 'xx0232', '2:m': 'xx0231', '2:7': 'xx0212', '2:m7': 'xx0211', '2:maj7': 'xx0222', '2:sus2': 'xx0230', '2:sus4': 'xx0233',
  '2:6': 'xx0202', '2:m6': 'xx0201', '2:7sus4': 'xx0213', '2:5': 'xx023x',
  '4:': '022100', '4:m': '022000', '4:7': '020100', '4:m7': '022030', '4:maj7': '021100', '4:sus4': '022200', '4:7sus4': '020200',
  '4:6': '022120', '4:m6': '022020', '4:9': '020102', '4:5': '022xxx', '4:add9': '024100', '4:madd9': '024000',
  '5:maj7': 'xx3210', '5:6': 'xx3231',
  '7:': '320003', '7:7': '320001', '7:maj7': '320002', '7:6': '320000', '7:sus4': '330013', '7:sus2': '300033', '7:add9': '320203',
  '7:7sus4': '330011', '7:5': '355xxx',
  '9:': 'x02220', '9:m': 'x02210', '9:7': 'x02020', '9:m7': 'x02010', '9:maj7': 'x02120', '9:sus2': 'x02200', '9:sus4': 'x02230',
  '9:7sus4': 'x02030', '9:6': 'x02222', '9:m6': 'x02212', '9:9': 'x02423', '9:madd9': 'x02410', '9:5': 'x022xx', '9:dim': 'x0121x',
  '11:': 'x24442', '11:m': 'x24432', '11:7': 'x21202', '11:m7': 'x20202', '11:m7b5': 'x2323x',
};

// Common slash chords with their usual open fingerings.
const GUITAR_SLASH = {
  'G/B': 'x20003', 'C/G': '332010', 'C/E': '032010', 'C/B': 'x22010', 'D/F#': '2x0232', 'D/A': 'x00232', 'D/C': 'x30232',
  'Am/G': '3x2210', 'F/C': 'x33211', 'F/A': 'x03211', 'E/G#': '4x2100', 'G/F#': '2x0003', 'G/D': 'xx0433', 'Em/D': 'xx0000',
  'A/C#': 'x4222x', 'A/E': '002220', 'Am/C': 'x32210', 'Am/E': '002210', 'Em/B': 'x22000', 'C/D': 'xx0010', 'G/A': 'x00003',
  'D/E': '000232', 'Dm/F': 'xx3231', 'Bm/A': 'x04432', 'F/G': '3x3211',
};

// Movable shapes as fret offsets from the root on the 6th string (E shape) or the 5th string (A shape).
const E_SHAPE = {
  '': [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], 7: [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0], maj7: [0, X, 1, 1, 0, X],
  sus4: [0, 2, 2, 2, 0, 0], '7sus4': [0, 2, 0, 2, 0, 0], m6: [0, 2, 2, 0, 2, 0], 6: [0, X, -1, 1, 0, X], 9: [0, X, 0, 1, 0, 2],
  dim7: [0, X, -1, 0, -1, X], m7b5: [0, X, 0, 0, -1, X], dim: [0, 1, 2, 0, X, X], aug: [0, X, 2, 1, 1, X], 5: [0, 2, 2, X, X, X],
  add9: [0, 2, 4, 1, 0, 0], sus2: [0, 2, 4, 4, X, X], mmaj7: [0, 2, 1, 0, 0, 0], madd9: [0, 2, 4, 0, 0, 0],
};
const A_SHAPE = {
  '': [X, 0, 2, 2, 2, 0], m: [X, 0, 2, 2, 1, 0], 7: [X, 0, 2, 0, 2, 0], m7: [X, 0, 2, 0, 1, 0], maj7: [X, 0, 2, 1, 2, 0],
  sus2: [X, 0, 2, 2, 0, 0], sus4: [X, 0, 2, 2, 3, 0], '7sus4': [X, 0, 2, 0, 3, 0], 6: [X, 0, 2, 2, 2, 2], m6: [X, 0, 2, 2, 1, 2],
  9: [X, 0, -1, 0, 0, 0], add9: [X, 0, 2, 4, 2, 0], dim7: [X, 0, 1, -1, 1, X], m7b5: [X, 0, 1, 0, 1, X], dim: [X, 0, 1, 2, 1, X],
  aug: [X, 0, 3, 2, 2, 1], 5: [X, 0, 2, 2, X, X], mmaj7: [X, 0, 2, 1, 1, 0], madd9: [X, 0, 2, 4, 1, 0],
};

// Ukulele (G C E A) shapes for the chords that come up most.
const UKE = {
  '0:': '0003', '1:': '1114', '2:': '2220', '3:': '0331', '4:': '1402', '5:': '2010', '6:': '3121', '7:': '0232', '8:': '1343',
  '9:': '2100', '10:': '3211', '11:': '4322',
  '0:m': '0333', '1:m': '1104', '2:m': '2210', '3:m': '3321', '4:m': '0432', '5:m': '1013', '6:m': '2120', '7:m': '0231',
  '8:m': '1342', '9:m': '2000', '10:m': '3111', '11:m': '4222',
  '0:7': '0001', '1:7': '1112', '2:7': '2223', '3:7': '3334', '4:7': '1202', '5:7': '2313', '6:7': '3424', '7:7': '0212',
  '8:7': '1323', '9:7': '0100', '10:7': '1211', '11:7': '2322',
  '0:m7': '3333', '1:m7': '1102', '2:m7': '2213', '3:m7': '3324', '4:m7': '0202', '5:m7': '1313', '6:m7': '2424', '7:m7': '0211',
  '8:m7': '1322', '9:m7': '0000', '10:m7': '1111', '11:m7': '2222',
  '0:maj7': '0002', '1:maj7': '1113', '2:maj7': '2224', '3:maj7': '3335', '4:maj7': '1302', '5:maj7': '5500', '7:maj7': '0222',
  '8:maj7': '1333', '9:maj7': '1100', '10:maj7': '3210', '11:maj7': '3322',
  '0:sus4': '0013', '2:sus4': '0230', '4:sus4': '4400', '5:sus4': '3011', '7:sus4': '0233', '9:sus4': '2200',
  '0:sus2': '0233', '2:sus2': '2200', '7:sus2': '0230', '9:sus2': '2402',
  '0:6': '0000', '2:6': '2222', '5:6': '2213', '7:6': '0202', '9:6': '2424', '0:add9': '0203', '7:add9': '0252',
};

function fretsFromShape(offsets, rootFret) {
  return offsets.map(o => (o === X ? X : rootFret + o));
}

function guitarShape(rootPc, family) {
  const open = GUITAR_OPEN[`${rootPc}:${family}`];
  if (open) return shape(open);
  const options = [];
  for (const [table, stringPc] of [[E_SHAPE, 4], [A_SHAPE, 9]]) {
    const offsets = table[family] ?? table[''];
    let root = mod12(rootPc - stringPc);
    if (offsets.some(o => o !== X && root + o < 0)) root += 12;
    const frets = fretsFromShape(offsets, root);
    const top = Math.max(...frets);
    options.push({ frets, top });
  }
  options.sort((a, b) => a.top - b.top);
  return options[0].frets;
}

// Put a slash chord's bass note on the lowest string that can reach it, muting anything below.
function addBass(frets, bassPc, tuning) {
  const fretted = frets.filter(f => f > 0);
  const lo = fretted.length ? Math.min(...fretted) : 0;
  const hi = fretted.length ? Math.max(...fretted) : 0;
  let best = null;
  for (let s = 0; s < 3; s++) {
    const higher = frets.slice(s + 1).filter(f => f !== X).length;
    if (higher < 3) continue;
    for (let f = 0; f <= 12; f++) {
      if (mod12(tuning[s] + f) !== bassPc) continue;
      const span = f === 0 ? hi - lo : Math.max(hi, f) - Math.min(lo || f, f);
      if (span > 3) continue;
      const cost = s * 2 + (f === 0 ? 0 : 1) + Math.abs(f - lo) * 0.5;
      if (!best || cost < best.cost) best = { s, f, cost };
    }
  }
  if (!best) return null;
  const out = frets.slice();
  for (let s = 0; s < best.s; s++) out[s] = X;
  out[best.s] = best.f;
  return out;
}

// Search the neck for a playable fingering that holds the chord's essential notes (used for ukulele).
// Muted strings are tried only when no fingering sounds every string.
function searchShape(tones, tuning, maxFret = 12) {
  return searchNeck(tones, tuning, maxFret, false) || searchNeck(tones, tuning, maxFret, true);
}

function searchNeck(tones, tuning, maxFret, allowMute) {
  const pcs = new Set(tones.pcs);
  const essential = essentialTones(tones, tuning.length);
  const cands = tuning.map(open => {
    const c = allowMute ? [X] : [];
    for (let f = 0; f <= maxFret; f++) if (pcs.has(mod12(open + f))) c.push(f);
    return c;
  });
  let best = null;
  const cur = [];
  const walk = i => {
    if (i === tuning.length) {
      const sounding = cur.map((f, s) => (f === X ? null : mod12(tuning[s] + f))).filter(v => v !== null);
      if (sounding.length < 2 || !essential.every(pc => sounding.includes(pc))) return;
      const fretted = cur.filter(f => f > 0);
      const lo = fretted.length ? Math.min(...fretted) : 0;
      const hi = fretted.length ? Math.max(...fretted) : 0;
      if (hi - lo > 3) return;
      const atLo = fretted.filter(f => f === lo).length;
      const fingers = fretted.length - (atLo > 1 ? atLo - 1 : 0);
      if (fingers > 4) return;
      const missing = tones.pcs.filter(pc => !sounding.includes(pc)).length;
      const muted = cur.filter(f => f === X).length;
      const score = hi * 1.2 + (hi - lo) * 1.5 + fingers + missing * 1.5 + muted * 3 - cur.filter(f => f === 0).length * 0.4;
      if (!best || score < best.score) best = { frets: cur.slice(), score };
      return;
    }
    for (const f of cands[i]) { cur.push(f); walk(i + 1); cur.pop(); }
  };
  walk(0);
  return best && best.frets;
}

function essentialTones(tones, strings) {
  const { intervals } = tones;
  const root = tones.rootPc;
  const alteredFifth = intervals.includes(6) || intervals.includes(8) || tones.family === '5';
  let keep = intervals.filter(i => i !== 7 || alteredFifth || intervals.length <= 3);
  if (keep.length > strings) keep = [0, ...keep.filter(i => i !== 0 && i !== 14).slice(-(strings - 1))];
  return keep.map(i => mod12(root + i));
}

const cacheMap = new Map();

// Fingering for a chord on an instrument: { frets, base, barre, approx, bassNote }
export function fingering(chord, instrument = 'guitar') {
  const key = instrument + '|' + chord;
  if (cacheMap.has(key)) return cacheMap.get(key);
  const result = computeFingering(chord, instrument);
  cacheMap.set(key, result);
  return result;
}

function computeFingering(chord, instrument) {
  const inner = String(chord).replace(/^\(|\)$/g, '');
  const p = parseChord(inner);
  const tones = chordTones(inner);
  if (!p || !tones) return null;
  const inst = INSTRUMENTS[instrument];
  let frets = null;
  let bassNote = null;
  if (instrument === 'guitar') {
    const slashName = p.bass ? `${p.root}${p.suffix}/${p.bass}` : null;
    if (slashName && GUITAR_SLASH[normalizeName(slashName)]) {
      frets = shape(GUITAR_SLASH[normalizeName(slashName)]);
    } else {
      frets = guitarShape(p.rootPc, tones.family);
      if (p.bass && p.bassPc !== p.rootPc) {
        const withBass = addBass(frets, p.bassPc, inst.tuning);
        if (withBass) frets = withBass;
        else bassNote = p.bass;
      }
    }
  } else {
    const known = UKE[`${p.rootPc}:${tones.family}`];
    frets = known ? shape(known) : searchShape(tones, inst.tuning);
    if (p.bass && p.bassPc !== p.rootPc) bassNote = p.bass;
  }
  if (!frets) return null;
  const sounding = frets.map((f, s) => (f === X ? null : mod12(inst.tuning[s] + f))).filter(v => v !== null);
  const allowed = new Set(tones.pcs);
  if (p.bassPc !== null) allowed.add(p.bassPc);
  const needed = essentialTones(tones, inst.strings);
  const approx = needed.some(pc => !sounding.includes(pc)) || sounding.some(pc => !allowed.has(pc));
  const fretted = frets.filter(f => f > 0);
  const top = fretted.length ? Math.max(...fretted) : 0;
  const low = fretted.length ? Math.min(...fretted) : 0;
  const base = top <= 4 ? 1 : low;
  return { frets, base, barre: findBarre(frets, instrument === 'guitar'), approx, bassNote };
}

const normalizeName = s => s.replace(/♯/g, '#').replace(/♭/g, 'b');

// A barre is drawn where one finger holds the lowest fret across several strings: from the lowest
// sounding string on guitar, over no open or muted string.
function findBarre(frets, fromBass) {
  const fretted = frets.filter(f => f > 0);
  if (fretted.length < 3) return null;
  const lo = Math.min(...fretted);
  const idx = frets.map((f, i) => (f === lo ? i : -1)).filter(i => i >= 0);
  if (idx.length < 2) return null;
  const from = idx[0];
  const to = idx[idx.length - 1];
  if (idx.length < 3 && to - from < 4) return null;
  if (fromBass && from !== frets.findIndex(f => f !== X)) return null;
  for (let s = from; s <= to; s++) if (frets[s] === X || frets[s] === 0 || frets[s] < lo) return null;
  return { fret: lo, from, to };
}

// --- drawing ---------------------------------------------------------------------------------

export function fretboardSvg(f, strings, label) {
  const W = strings === 6 ? 86 : 64;
  const H = 104;
  const left = strings === 6 ? 14 : 13;
  const right = W - 8;
  const top = 22;
  const rows = 5;
  const rowH = 15.5;
  const gap = (right - left) / (strings - 1);
  const xs = Array.from({ length: strings }, (_, i) => left + i * gap);
  let out = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">`;
  const nut = f.base === 1;
  out += `<rect x="${left}" y="${top}" width="${right - left}" height="${rows * rowH}" class="fb-bg"/>`;
  for (let r = 0; r <= rows; r++) {
    const y = top + r * rowH;
    out += `<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" class="${r === 0 && nut ? 'fb-nut' : 'fb-fret'}"/>`;
  }
  for (const x of xs) out += `<line x1="${x}" x2="${x}" y1="${top}" y2="${top + rows * rowH}" class="fb-string"/>`;
  if (!nut) out += `<text x="${left - 4}" y="${top + rowH * 0.5 + 4}" class="fb-base" text-anchor="end">${f.base}</text>`;
  if (f.barre) {
    const y = top + (f.barre.fret - f.base + 0.5) * rowH;
    out += `<rect x="${xs[f.barre.from] - 5}" y="${y - 5}" width="${xs[f.barre.to] - xs[f.barre.from] + 10}" height="10" rx="5" class="fb-dot"/>`;
  }
  f.frets.forEach((fr, s) => {
    const x = xs[s];
    if (fr === X) out += `<text x="${x}" y="${top - 6}" class="fb-mark" text-anchor="middle">×</text>`;
    else if (fr === 0) out += `<circle cx="${x}" cy="${top - 9}" r="3.4" class="fb-open"/>`;
    else if (!(f.barre && fr === f.barre.fret && s >= f.barre.from && s <= f.barre.to)) {
      const y = top + (fr - f.base + 0.5) * rowH;
      out += `<circle cx="${x}" cy="${y}" r="5.2" class="fb-dot"/>`;
    }
  });
  return out + '</svg>';
}

const WHITE = [0, 2, 4, 5, 7, 9, 11];
export function pianoSvg(chord) {
  const inner = String(chord).replace(/^\(|\)$/g, '');
  const tones = chordTones(inner);
  if (!tones) return '';
  const notes = new Set();
  let start = tones.rootPc;
  if (tones.bassPc !== null && tones.bassPc !== tones.rootPc) {
    notes.add(tones.bassPc);
    start = tones.rootPc + (tones.rootPc <= tones.bassPc ? 12 : 0);
  }
  for (const i of tones.intervals) {
    let n = start + (i % 12);
    while (n >= 24) n -= 12;
    notes.add(n);
  }
  const W = 124;
  const H = 62;
  const kw = W / 14;
  let white = '';
  let black = '';
  for (let o = 0; o < 2; o++) {
    WHITE.forEach((pc, i) => {
      const n = o * 12 + pc;
      const x = (o * 7 + i) * kw;
      white += `<rect x="${x + 0.5}" y="0.5" width="${kw - 1}" height="${H - 1}" rx="2" class="pk-w${notes.has(n) ? ' on' : ''}${n === tones.bassPc && notes.has(n) ? ' bass' : ''}"/>`;
      if ([0, 2, 5, 7, 9].includes(pc)) {
        const bn = n + 1;
        black += `<rect x="${x + kw * 0.68}" y="0.5" width="${kw * 0.64}" height="${H * 0.6}" rx="1.5" class="pk-b${notes.has(bn) ? ' on' : ''}"/>`;
      }
    });
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(chord)} on piano">${white}${black}</svg>`;
}

// One diagram card: the chord's name and its picture for the chosen instrument.
export function chordCard(chord, instrument) {
  const name = `<span class="dg-name">${esc(chord)}</span>`;
  if (instrument === 'piano') {
    const svg = pianoSvg(chord);
    return svg ? `<figure class="dg">${name}${svg}</figure>` : '';
  }
  const inst = INSTRUMENTS[instrument];
  if (!inst) return '';
  const f = fingering(chord, instrument);
  if (!f) return '';
  const note = f.bassNote ? `<span class="dg-note">bass ${esc(f.bassNote)}</span>` : f.approx ? '<span class="dg-note">nearest shape</span>' : '';
  return `<figure class="dg">${name}${fretboardSvg(f, inst.strings, `${chord} on ${instrument}`)}${note}</figure>`;
}

export const fretString = f => f.frets.map(v => (v === X ? 'x' : v.toString(36))).join('');
