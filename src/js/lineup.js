// Lining up a song's words, as they are written, with the singing. The speech model gives, twelve or so times a
// second, how likely each piece of a word is to be sounding (a CTC output); the way through the words that explains
// those best says when each word is sung. The written words need not follow the song exactly: a chorus written once
// may be sung three times, a line may be left out or sung twice, and there may be singing that is not written down.

// What it costs to go from the end of one line to the start of another, and a moment of singing that is not written
// down, in log-likelihood; found by marking the result against songs whose words are timed by hand.
export const JUMP = Object.freeze({ skip: 40, repeat: 40, section: 50, any: 80, stray: 24 });

// lines: [{ words: [[label, ...], ...], section: the number of the section it is in }], the labels being columns of
// `scores`; scores: { data: frames x cols of log-likelihoods, frames, cols }, column 0 the blank. Gives the lines in
// the order they are sung: [{ line, words: [{ from, to }] }], in frames.
export function lineUp(lines, scores, costs = JUMP) {
  const { data, frames: T, cols } = scores, N = lines.length;
  if (!N || !T) return [];
  // every line is a row of states: a blank that may be skipped, a label, a blank, a label ... and a last blank
  const label = [], offset = [], last = [], owner = []; // label: the column of each state, -1 for a rest after a line
  lines.forEach((l, i) => {
    offset.push(label.length);
    const seq = l.words.flat();
    seq.forEach((c, k) => { if (k) { label.push(0); owner.push(i); } label.push(c); owner.push(i); });
    last.push(label.length - 1);
  });
  const S = label.length, rest = S; // rest + i + 1: the rest after line i; rest: before the first line
  const all = S + N + 1;
  // from the rest after line i to the start of line j
  const starts = lines.map((l, i) => i === 0 || lines[i - 1].section !== l.section);
  const jump = (i, j) => {
    if (j === i + 1) return 0;
    let c = costs.any;
    if (j === i) c = costs.repeat;
    else if (j > i + 1) c = Math.min(c, costs.skip * (j - i - 1));
    if (starts[j]) c = Math.min(c, costs.section);
    return c;
  };
  const cost = new Float32Array((N + 1) * N);
  for (let i = -1; i < N; i++) for (let j = 0; j < N; j++) cost[(i + 1) * N + j] = jump(i, j);
  let cur = new Float64Array(all).fill(-Infinity), next = new Float64Array(all);
  const back = new Int32Array(T * all); // the state each state was reached from
  const first = new Uint8Array(S);
  offset.forEach(o => { first[o] = 1; });
  for (let t = 0; t < T; t++) {
    const row = t * cols, blank = data[row], idle = Math.max(blank, -costs.stray);
    // inside the lines
    for (let s = 0; s < S; s++) {
      let v = cur[s], from = s;
      if (first[s]) {
        // onto a line's first label, out of any rest
        const j = owner[s];
        for (let i = 0; i <= N; i++) { const w = cur[rest + i] - cost[i * N + j]; if (w > v) { v = w; from = rest + i; } }
        if (t === 0 && -cost[j] > v) { v = -cost[j]; from = -1; }
      } else {
        if (cur[s - 1] > v) { v = cur[s - 1]; from = s - 1; }
        // straight from one label to the next, unless they are the same
        if (label[s] && label[s] !== label[s - 2] && cur[s - 2] > v) { v = cur[s - 2]; from = s - 2; }
      }
      next[s] = v + (label[s] ? data[row + label[s]] : blank);
      back[t * all + s] = from;
    }
    // the rests
    for (let i = 0; i <= N; i++) {
      const s = rest + i;
      let v = cur[s], from = s;
      if (i && cur[last[i - 1]] > v) { v = cur[last[i - 1]]; from = last[i - 1]; }
      if (!i && t === 0) { v = 0; from = -1; }
      next[s] = v + idle;
      back[t * all + s] = from;
    }
    [cur, next] = [next, cur];
  }
  // it may end anywhere past the last label of a line; leaving lines unsung at the end costs as skipping them does
  let end = rest, top = -Infinity;
  for (let i = 0; i <= N; i++) {
    const left = Math.min(costs.any, costs.skip * (N - i) * 0.5);
    for (const s of i ? [rest + i, last[i - 1]] : [rest]) if (cur[s] - left > top) { top = cur[s] - left; end = s; }
  }
  // back along the best way: the frames each label holds
  const path = new Int32Array(T);
  for (let t = T - 1, s = end; t >= 0; t--) { path[t] = s; s = back[t * all + s]; }
  const out = [];
  let here = null;
  for (let t = 0; t < T; t++) {
    const s = path[t];
    if (s >= S) { here = null; continue; }
    if (!here || owner[s] !== here.line || s < here.state || (first[s] && here.state !== s)) { here = { line: owner[s], state: s, frames: [] }; out.push(here); }
    here.state = s;
    if (label[s]) here.frames.push([(s - offset[owner[s]]) >> 1, t]);
  }
  return out.map(({ line, frames }) => {
    let k = 0;
    const words = lines[line].words.map(labels => {
      const inside = frames.filter(([i]) => i >= k && i < k + labels.length).map(([, t]) => t);
      k += labels.length;
      return { from: inside.length ? inside[0] : -1, to: inside.length ? inside[inside.length - 1] + 1 : -1 };
    });
    return { line, words };
  });
}

// The words of a song as someone has them: pasted lyrics, a chord sheet, or a song from the library. Gives lines of
// { words: ["Amazing", "grace,"], section, label }: chords, section names and notes to the player are no words.
export function wordLines(text, { header = () => null } = {}) {
  const out = [];
  let section = 0, label = '', open = true;
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { if (!open) { section++; label = ''; open = true; } continue; }
    const name = header(line);
    if (name) { section++; label = name; open = true; continue; }
    if (/^\{.*\}$/.test(line) || /^[#|]/.test(line)) continue;
    const words = line.replace(/\[[^\]]*\]/g, '').replace(/\((?:x\s*\d+|\d+\s*x|repeat[^)]*)\)/gi, ' ').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w));
    if (!words.length) continue;
    out.push({ words, section, label });
    open = false;
  }
  return out;
}
