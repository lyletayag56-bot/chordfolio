// A song's chart, moving along with its recording: the line being sung is marked and kept in view, the chord sounding
// now and the one to come stand above it, a press on a line plays from there, and a part can be played over and over.
import { esc } from '../util.js';
import { chartHtml, display, chordMapper } from '../render.js';

// The whole bars around a stretch of a song: from the first beat at or before `from` to the first one at or after `to`.
export function barsAround(heard, from, to) {
  const firsts = heard.beats.filter((_, i) => heard.places[i] === 0);
  let a = 0, b = heard.duration;
  for (const t of firsts) if (t <= from + 0.12) a = t;
  for (const t of firsts) if (t >= to - 0.15 && t > a + 0.5) { b = t; break; }
  return [a, b];
}

// parts: from chartParts; heard: what was heard; semitones: how far the key is moved. on.seek(seconds), on.loop(part
// number or null) are called when a line or a Loop button is pressed. Gives { time(seconds), loop(part number) }.
export function mountFollow(el, { parts, heard, semitones, prefs, on }) {
  const lines = parts.flatMap((p, i) => p.lines.map(l => ({ ...l, part: i })));
  const song = { id: '__follow', content: '', key: heard.key }, d = display(song, { transpose: semitones, capo: 0 }), map = chordMapper(d, 'letters');
  el.innerHTML = `<div class="fw-now" aria-hidden="true"><b class="fw-chord">·</b><span class="fw-next"></span><span class="fw-beats"></span></div>
    <div class="fw-lines" tabindex="0" aria-label="Chart, following the recording">${parts.map((p, i) => `<div class="fw-part" data-part="${i}">
      <p class="fw-head"><b>${esc(p.label)}</b> <button type="button" class="btn small" data-loop="${i}" aria-pressed="false">Loop</button></p>
      <div class="chart" style="--fs:${Math.max(15, Math.min(24, prefs.fontSize))}px">${chartHtml({ id: '__follow' + i, content: p.lines.map(l => l.text).join('\n') }, { mapChord: map, lyricsOnly: false, numbers: false, expandChorus: false })}</div>
    </div>`).join('')}</div>`;
  const $chord = el.querySelector('.fw-chord'), $next = el.querySelector('.fw-next'), $beats = el.querySelector('.fw-beats'), $lines = el.querySelector('.fw-lines');
  // every line of the chart is one row on the page, in the same order
  const rows = [...el.querySelectorAll('.fw-part')].flatMap(p => [...p.querySelectorAll('.ln')]);
  if (rows.length === lines.length) rows.forEach((r, i) => { r.dataset.line = i; r.tabIndex = 0; r.setAttribute('role', 'button'); });
  let line = -2, chord = -2, beat = -2, moved = 0;
  const upTo = (list, t, at) => { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (at(list[m]) <= t) lo = m + 1; else hi = m; } return lo - 1; };

  function time(t) {
    const c = upTo(heard.chords, t + 0.05, x => x.start);
    if (c !== chord) {
      chord = c;
      const now = heard.chords[c], next = heard.chords.slice(c + 1).find(x => !now || x.chord !== now.chord);
      $chord.textContent = now && now.end > t ? map(now.chord) : '·';
      $next.textContent = next ? `then ${map(next.chord)}` : '';
    }
    const b = upTo(heard.beats, t + 0.03, x => x);
    if (b !== beat) {
      beat = b;
      const place = heard.places[b] ?? -1;
      $beats.innerHTML = Array.from({ length: heard.meter }, (_, i) => `<i class="${i === place ? 'on' : ''}"></i>`).join('');
    }
    // the line being sung, or in a rest the one to come once it is near
    let l = upTo(lines, t + 0.15, x => x.start);
    if (l >= 0 && t > lines[l].end + 0.6 && lines[l + 1] && lines[l + 1].start - t < 1.5) l++;
    if (l === line) return;
    if (rows[line]) rows[line].classList.remove('now');
    line = l;
    const row = rows[l];
    if (!row) return;
    row.classList.add('now');
    if (Date.now() - moved < 4000) return; // someone is looking elsewhere in the chart
    const top = row.getBoundingClientRect().top - $lines.getBoundingClientRect().top + $lines.scrollTop;
    $lines.scrollTo({ top: Math.max(0, top - $lines.clientHeight * 0.3), behavior: 'smooth' });
  }
  const press = e => {
    const loop = e.target.closest('[data-loop]');
    if (loop) { const i = Number(loop.dataset.loop); on.loop(loop.getAttribute('aria-pressed') === 'true' ? null : i); return; }
    const row = e.target.closest('[data-line]');
    if (row) { moved = 0; on.seek(Math.max(0, lines[Number(row.dataset.line)].start - 0.1)); }
  };
  el.addEventListener('click', press);
  el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-line]')) { e.preventDefault(); press(e); } });
  const looking = () => { moved = Date.now(); };
  $lines.addEventListener('wheel', looking, { passive: true });
  $lines.addEventListener('touchmove', looking, { passive: true });
  return {
    time,
    loop(part) { el.querySelectorAll('[data-loop]').forEach(b => { const mine = part !== null && Number(b.dataset.loop) === part; b.setAttribute('aria-pressed', String(mine)); b.textContent = mine ? 'Looping' : 'Loop'; }); },
  };
}
