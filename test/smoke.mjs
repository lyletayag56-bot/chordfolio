// Opens the built page in Chromium and walks through it: library search, a song (transpose, capo, chord
// diagrams), the editor, import from pasted text, sets, play mode and settings, on a desktop and a phone, songs heard
// from recordings and the part player with stand-ins for the neural networks, then once more as a Claude artifact with
// an in-memory store standing in for the viewer's database.
//   node test/smoke.mjs [folder for screenshots]
// Needs Playwright (require('playwright')) and a build (node build.mjs). It takes about four minutes. SMOKE_PART=1/4
// walks only every fourth part of the way, from the first; four of them (1/4 to 4/4) can go at the same time.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { pageFor, prePage } from './fixtures.mjs';
import { FakeRelay } from './fakerelay.mjs';
import { band, wavBytes } from './synth.mjs';
import { standIns, served, WORDS } from './standins.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv[2] || null;
if (shots) mkdirSync(shots, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  const asked = new URL(req.url, 'http://x');
  const path = decodeURIComponent(asked.pathname);
  if (path === '/relay') { // stands in for the viewer's own relay, answering with the stand-in pages
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(pageFor(asked.searchParams.get('url') || ''));
    return;
  }
  if (path.startsWith('/stand-in/')) {
    const body = served(path);
    res.writeHead(body ? 200 : 404, { 'content-type': path.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream', 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' });
    res.end(body);
    return;
  }
  const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
// another site, with a song on it, for the browser button
const site = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(prePage); });
await new Promise(r => site.listen(0, '127.0.0.1', r));
const siteBase = `http://localhost:${site.address().port}/`;

// a made-up band playing in G, as a sound file and as what the stand-in microphone hears
const soundDir = mkdtempSync(join(tmpdir(), 'chordfolio-'));
const played = band('G G C G G G D D Em C G D G C G G'.split(' '), { bpm: 100, rate: 48000 });
const recording = join(soundDir, 'My_Tune.wav');
writeFileSync(recording, wavBytes(played.samples, played.rate));

// for the part player: a sung line, D4 up to D5 and twice over, on the left; the band in G, without its tune, on the right
const sung = (() => {
  const rate = 44100, line = [62, 64, 66, 67, 69, 71, 72, 74, 72, 71, 69, 67, 66, 64, 62, 67, 71, 74, 71, 67, 62, 64, 67, 69, 71];
  const per = Math.round(0.5 * rate), rest = Math.round(0.08 * rate), out = new Float32Array(Math.round(33 * rate));
  let t = Math.round(0.6 * rate), phase = 0;
  for (const m of [...line, ...line]) {
    const f = 440 * Math.pow(2, (m - 69) / 12);
    for (let i = 0; i < per; i++, t++) {
      phase += (f * (1 + 0.01 * Math.sin((2 * Math.PI * 5.5 * i) / rate))) / rate;
      const p = phase % 1;
      out[t] = (Math.sin(2 * Math.PI * p) + 0.5 * Math.sin(4 * Math.PI * p) + 0.25 * Math.sin(6 * Math.PI * p)) * Math.min(1, i / 400, (per - i) / 400);
    }
    t += rest;
  }
  return out;
})();
const backingBand = band('G G C G G G D D Em C G D G C G G'.split(' '), { bpm: 100, rate: 44100, tune: 0 }).samples;
const practice = join(soundDir, 'Practice_Tune.wav');
writeFileSync(practice, (() => {
  const n = Math.max(sung.length, backingBand.length), b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  const peak = x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  const gl = 0.6 / peak(sung), gr = 0.6 / peak(backingBand);
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(Math.round((sung[i] || 0) * gl * 32767), 44 + 4 * i);
    b.writeInt16LE(Math.round((backingBand[i] || 0) * gr * 32767), 46 + 4 * i);
  }
  return b;
})());

// both songs: 64 beats at 100 a minute, the first at 0.6 seconds
const heardBy = seconds => ({ bpm: 100, lead: 0.6, count: 64, frames: Math.floor((seconds * 22050) / 441) + 1 });
const playedSong = heardBy(played.samples.length / played.rate), practiceSong = heardBy(Math.max(sung.length, backingBand.length) / 44100);

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${recording}`] });
const problems = [];
let step = '';
async function open(options = {}, init) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, ...options });
  // fonts come from the web: SMOKE_OFFLINE=1 walks through without them
  if (process.env.SMOKE_OFFLINE) await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await context.route(/allorigins\./, r => r.abort()); // the walk never reaches for the real web
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' && !/net::ERR_FAILED|ERR_BLOCKED/.test(m.text())) problems.push(`[${step}] console: ${m.text()}`); });
  page.on('pageerror', e => problems.push(`[${step}] page error: ${e.message}`));
  return { context, page };
}
const shot = async (page, name, full = false) => {
  if (!shots) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(shots, name + '.png'), fullPage: full });
};
// Lyrics in a chart line must sit at the foot of their segment, so a line's words share one baseline.
const misaligned = page => page.evaluate(() => [...document.querySelectorAll('.ln.wc .sg')].filter(sg => {
  const ly = sg.querySelector('.ly');
  return ly && Math.abs(ly.getBoundingClientRect().bottom - sg.getBoundingClientRect().bottom) > 1.5;
}).length);
// Which parts of the walk are for this run.
const [whichPart, partCount] = (process.env.SMOKE_PART || '1/1').split('/').map(Number);
let partsSeen = 0;
const began = Date.now();
const mine = () => { const yes = partsSeen++ % partCount === whichPart - 1; if (yes && process.env.SMOKE_TIMES) console.log(`part ${partsSeen} at ${((Date.now() - began) / 1000).toFixed(0)}s`); return yes; };
const go = async (page, hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(120); };

// ---- desktop -------------------------------------------------------------------------------
if (mine()) {
  step = 'desktop library';
  const { context, page } = await open();
  await page.goto(base + '#songs');
  await page.waitForSelector('.rows li');
  const count = await page.locator('.rows li').count();
  assert.ok(count >= 25, `library lists the starter songs (${count})`);
  assert.match(await page.locator('#status').textContent(), /Saved in this browser/);
  await shot(page, 'desktop-library');

  step = 'search';
  await page.fill('#lib-q', 'grace');
  await page.waitForTimeout(250);
  assert.match(await page.locator('.rows li').first().textContent(), /Amazing Grace/);
  await page.fill('#lib-q', 'sweet chariot');
  await page.waitForTimeout(250);
  assert.match(await page.locator('.rows li').first().textContent(), /Swing Low/);
  await page.fill('#lib-q', 'tis grace hath brought');
  await page.waitForTimeout(250);
  assert.match(await page.locator('.rows li').first().textContent(), /Amazing Grace/, 'lyrics search');
  await shot(page, 'desktop-search');

  step = 'song';
  await page.locator('.rows li a').first().click();
  await page.waitForSelector('.song .chart .sec');
  assert.match(page.url(), /#song-pd-amazing-grace$/);
  assert.match(await page.locator('.keychip').textContent(), /Key of G/);
  await shot(page, 'desktop-song');
  assert.equal(await misaligned(page), 0, 'song chart lines line up');
  await page.click('.song [data-act=up]');
  assert.match(await page.locator('.keychip').textContent(), /Key of Ab/);
  await page.click('.song [data-act=up]');
  assert.match(await page.locator('.keychip').textContent(), /Key of A\b/);
  const firstChord = await page.locator('.chart b.ch[data-chord]').first().getAttribute('data-chord');
  assert.equal(firstChord, 'A', 'chart follows the key');
  await page.click('.song [data-act=capo-up]');
  await page.click('.song [data-act=capo-up]');
  assert.equal(await page.locator('.chart b.ch[data-chord]').first().getAttribute('data-chord'), 'G', 'capo 2 shows G shapes');
  await shot(page, 'desktop-song-capo');
  step = 'chord popover';
  await page.locator('.chart b.ch[data-chord]').nth(1).click();
  await page.waitForSelector('.chord-pop svg');
  await shot(page, 'desktop-chord-pop');
  await page.click('.chord-pop [data-inst=piano]');
  await page.waitForSelector('.chord-pop .pk-w');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.chord-pop').count(), 0);
  step = 'numbers';
  await page.click('.song [data-act=numbers]');
  assert.equal(await page.locator('.chart b.ch[data-chord]').first().getAttribute('data-chord'), '1');
  await page.click('.song [data-act=numbers]');
  await page.click('.song [data-act=lyrics]');
  assert.equal(await page.locator('.chart b.ch').count(), 0, 'lyrics only hides chords');
  await page.click('.song [data-act=lyrics]');
  step = 'reload keeps key';
  await page.reload();
  await page.waitForSelector('.song .chart .sec');
  assert.match(await page.locator('.keychip').textContent(), /Key of A\b/, 'transpose saved with the song');

  step = 'song menu';
  await page.click('.song [data-act=more]');
  await page.click('.menu [data-pick=copy-cho]');
  await page.waitForTimeout(300);
  if (await page.locator('#dlg[open]').count()) {
    assert.match(await page.inputValue("#dlg textarea"), /\{capo: 2\}[\s\S]*A\[A\]mazing \[A7\]grace/, "ChordPro at concert pitch, with its capo");
    await page.click('#dlg .btn.primary');
  } else {
    assert.match(await page.locator('#toast').textContent(), /copied/);
  }
  step = 'delete and undo';
  await page.click('.song [data-act=more]');
  await page.click('.menu [data-pick=delete]');
  await page.click('#dlg .btn.danger');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.rows a[href="#song-pd-amazing-grace"]').count(), 0, 'deleted');
  await page.click('#toast .tbtn');
  await page.waitForSelector('.song .chart .sec');
  assert.match(page.url(), /#song-pd-amazing-grace$/, 'undo brings it back');
  assert.match(await page.locator('.keychip').textContent(), /Key of A\b/, 'with its key');

  step = 'editor';
  await go(page, 'new');
  await page.waitForSelector('#ed-content');
  await page.fill('input[name=title]', 'Test Song');
  await page.fill('input[name=artist]', 'The Testers');
  await page.fill('#ed-content', 'G        C       G\nHello there my old friend\n     D          G\nHow have you been today\n');
  await page.waitForTimeout(400);
  const conv = page.locator('[data-act=convert]');
  if (await conv.isVisible()) await conv.click();
  await page.waitForTimeout(200);
  assert.match(await page.inputValue('#ed-content'), /\[G\]Hello/);
  await shot(page, 'desktop-editor');
  assert.equal(await misaligned(page), 0, 'every lyric sits on its line, under its chord');
  await page.click('[data-act=save]');
  await page.waitForSelector('.song .chart .sec');
  assert.match(await page.locator('.song-t').textContent(), /Test Song/);
  assert.match(page.url(), /#song-test-song-[a-z0-9]{4}$/);

  step = 'chords on bars of strokes';
  await go(page, 'new');
  await page.waitForSelector('#ed-content');
  await page.fill('input[name=title]', 'Bars Song');
  await page.fill('#ed-content', '{comment: Intro}\n[Am7]| [Gadd4/B]/ [Fmaj9]/ / | / / / |\n[Gadd4]/ [Am7]/ | [F]/ / | [Gsus4]/ / |\n');
  await page.waitForTimeout(400);
  await page.click('[data-act=save]');
  await page.waitForSelector('.song .chart .ln.bars');
  assert.equal(await page.evaluate(() => {
    const chs = [...document.querySelectorAll('.ln.bars .ch:not(.e)')].map(c => c.getBoundingClientRect());
    return chs.filter((c, i) => i && Math.abs(c.top - chs[i - 1].top) < 2 && c.left < chs[i - 1].right - 1).length;
  }), 0, 'long chords over quick strokes do not run into each other');
  await shot(page, 'desktop-bars');

  step = 'import';
  await go(page, 'import');
  await page.waitForSelector('#paste-text');
  await page.fill('#paste-text', 'Down by the River\nJane Doe\n\n[Verse 1]\nEm         C\nWalking down by the river\nG             D\nWatching the water go\n\n[Chorus]\nC        G\nDown by the river\n');
  await page.waitForTimeout(500);
  await shot(page, 'desktop-import');
  await page.locator('button[data-act=save]').click();
  await page.waitForSelector('.song .chart .sec');
  assert.match(await page.locator('.song-t').textContent(), /Down by the River/);
  assert.ok(await page.locator('.sec.chorus').count() >= 1, 'chorus section found');

  step = 'file import';
  await go(page, 'import');
  await page.setInputFiles('#files', [
    { name: 'one.cho', mimeType: 'text/plain', buffer: Buffer.from('{title: File Song One}\n{artist: A. Writer}\n{key: A}\n[A]One line of [E]zebra words\n') },
    { name: 'two.txt', mimeType: 'text/plain', buffer: Buffer.from('File Song Two\n\nC       G\nSecond zebra words\n') },
  ]);
  await page.waitForTimeout(400);
  await go(page, 'songs');
  await page.fill('#lib-q', 'zebra');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.rows li').count(), 2, 'both files imported');
  await page.fill('#lib-q', '');

  step = 'sets';
  await go(page, 'sets');
  await page.waitForSelector('.set-card, .sets');
  await shot(page, 'desktop-sets');
  // newest first to begin with; the order can be turned round, and is kept
  const setDates = () => page.$$eval('.set-card', els => els.map(e => e.getAttribute('href')));
  const newestFirst = await setDates();
  assert.ok(newestFirst.length >= 2, 'more than one sample set');
  assert.equal(await page.inputValue('#sets-sort'), 'new');
  await page.selectOption('#sets-sort', 'old');
  await page.waitForFunction(first => document.querySelector('.set-card').getAttribute('href') !== first, newestFirst[0]);
  assert.deepEqual(await setDates(), newestFirst.slice().reverse(), 'oldest first is the same list the other way up');
  await page.reload();
  await page.waitForSelector('.set-card');
  assert.equal(await page.inputValue('#sets-sort'), 'old', 'the order chosen is kept');
  await page.selectOption('#sets-sort', 'new');
  await page.waitForFunction(first => document.querySelector('.set-card').getAttribute('href') === first, newestFirst[0]);
  await page.locator('a[href="#set-sample-sunday"]').first().click();
  await page.waitForSelector('ol.items li.it');
  const before = await page.locator('ol.items li.it').count();
  await page.click('[data-act=add]');
  await page.waitForSelector('#add-q');
  await page.fill('#add-q', 'river');
  await page.waitForTimeout(250);
  await page.locator('[data-add]').first().click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('ol.items li.it').count(), before + 1, 'song added to set');
  const firstTitle = await page.locator('ol.items li.it .it-t').first().textContent();
  await page.locator('ol.items li.it').first().locator('[data-move="1"]').click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('ol.items li.it .it-t').nth(1).textContent(), firstTitle, 'moved down');
  await page.locator('ol.items li.it').nth(1).locator('[data-move="-1"]').click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('ol.items li.it .it-t').first().textContent(), firstTitle, 'moved back up');
  const keySel = page.locator('ol.items li.it select').first();
  const opts = await keySel.locator('option').allTextContents();
  await keySel.selectOption({ index: 3 });
  await page.waitForTimeout(150);
  await shot(page, 'desktop-set');
  step = 'play';
  await page.locator('a.it-main').first().click();
  await page.waitForSelector('.play-song .chart');
  const k1 = await page.locator('.play-top').textContent();
  await shot(page, 'desktop-play');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  const k2 = await page.locator('.play-song').textContent();
  assert.notEqual(k1, k2);
  step = 'play: lyrics only';
  assert.ok(await page.locator('.play-song .chart .ch').count() > 0, 'chords show to begin with');
  await page.click('.play-top [data-act=lyrics]');
  await page.waitForSelector('.play-song .chart.lyr');
  assert.equal(await page.locator('.play-song .chart .ch').count(), 0, 'words without chords');
  assert.equal(await page.getAttribute('.play-top [data-act=lyrics]', 'aria-pressed'), 'true');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.play-song .chart.lyr').count(), 1, 'and it stays so on the next song');
  await shot(page, 'desktop-play-lyrics');
  await page.click('.play-top [data-act=lyrics]');
  await page.waitForSelector('.play-song .chart:not(.lyr) .ch');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.match(page.url(), /#set-sample-sunday$/);
  void opts;

  step = 'a song goes into a set once';
  const inSet = await page.locator('ol.items li.it').count();
  await page.click('[data-act=add]');
  await page.waitForSelector('#add-q');
  await page.fill('#add-q', 'river');
  await page.waitForTimeout(250);
  assert.match(await page.locator('.add-row').first().textContent(), /In this set/);
  await page.locator('.add-row').first().click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('ol.items li.it').count(), inSet, 'not added a second time');
  assert.match(await page.locator('#toast').textContent(), /already in this set/);
  await page.click('[data-act=add-done]');

  step = 'a note at the foot of the page goes by itself, or when pressed';
  await page.locator('ol.items li.it').last().locator('[data-remove]').click();
  await page.waitForSelector('#toast.show');
  assert.match(await page.locator('#toast').textContent(), /Removed[\s\S]*Undo/);
  await page.waitForTimeout(3000);
  assert.equal(await page.locator('#toast.show').count(), 1, 'long enough to press Undo');
  await page.waitForSelector('#toast:not(.show)', { state: 'attached', timeout: 2500 });
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('toast')).visibility), 'hidden', 'a note that has gone cannot be seen or pressed (play mode shows notes higher up)');
  await page.click('[data-act=add]');
  await page.fill('#add-q', 'river');
  await page.waitForTimeout(250);
  await page.locator('.add-row').first().click();
  await page.waitForSelector('#toast.show');
  await page.click('#toast span');
  await page.waitForSelector('#toast:not(.show)', { state: 'attached', timeout: 1000 });
  assert.equal(await page.locator('ol.items li.it').count(), inSet, 'the song is back in the set');
  await page.click('[data-act=add-done]');

  step = 'a song changed for one set only, with parts of another song in it';
  const libTitle = await page.locator('ol.items li.it').nth(1).locator('.it-t').textContent();
  await page.locator('ol.items li.it').nth(1).locator('.it-own-b').click();
  await page.waitForSelector('.arrange #own-content');
  const asShown = (await page.inputValue('#own-content')).trimEnd();
  assert.ok(asShown.length > 100, 'the page starts from the song as the set shows it');
  await page.click('[data-act=save]');
  await page.waitForSelector('ol.items li.it');
  assert.equal(await page.locator('.it-own').count(), 0, 'with nothing changed, the set goes on showing the song from the library');
  await page.locator('ol.items li.it').nth(1).locator('.it-own-b').click();
  await page.waitForSelector('.arrange #own-content');
  await page.click('[data-act=parts]');
  await page.waitForSelector('dialog[open] .ap-songs .add-row');
  assert.equal(await page.locator('.dlg-a button[value=ok]').isDisabled(), true, 'nothing to add until parts are ticked');
  await page.fill('#ap-q', 'amazing grace');
  await page.waitForTimeout(250);
  await page.locator('.ap-songs .add-row').first().click();
  await page.waitForSelector('.ap-list input');
  assert.equal(await page.locator('.ap-list input').count(), 5, 'each part of the other song can be ticked');
  await page.locator('.ap-list input').nth(0).check();
  await page.locator('.ap-list input').nth(2).check();
  await page.selectOption('[name=apkey]', 'D');
  await shot(page, 'desktop-own-parts');
  await page.click('.dlg-a button[value=ok]');
  await page.waitForFunction(() => /From “Amazing Grace”/.test(document.querySelector('#own-content').value));
  let own = await page.inputValue('#own-content');
  assert.ok(own.startsWith(asShown), 'the parts go at the end');
  assert.match(own, /A\[D\]mazing \[D7\]grace/, 'in the key chosen for them');
  assert.match(own, /Verse 3\}\n\{c: From “Amazing Grace” · Key of D\}\nThrough \[D\]many/, 'each part says where it is from, and its key');
  assert.doesNotMatch(own, /Twas grace/, 'only the parts that were ticked');
  assert.equal(await page.textContent('.own-scope'), 'of the lines selected');
  await page.click('[data-act=chords-up]');
  own = await page.inputValue('#own-content');
  assert.match(own, /A\[Eb\]mazing \[Eb7\]grace/, 'the added lines are moved by themselves');
  assert.ok(own.startsWith(asShown), 'and the rest of the chart stays where it was');
  await page.click('[data-act=chords-down]');
  assert.match(await page.inputValue('#own-content'), /A\[D\]mazing \[D7\]grace/);
  await page.fill('[name=title]', 'Assurance and Grace');
  await page.waitForTimeout(300);
  assert.match(await page.locator('.pv').textContent(), /Assurance and Grace[\s\S]*From “Amazing Grace”/);
  await shot(page, 'desktop-own', true);
  await page.click('.nav a[data-tab=songs]');
  await page.waitForSelector('dialog[open]');
  assert.match(await page.locator('dialog[open]').textContent(), /Leave without saving/);
  await page.click('dialog[open] [data-cancel]');
  await page.waitForTimeout(150);
  assert.match(page.url(), /#arrange-sample-sunday\./, 'still on the page, with the changes');
  await page.click('[data-act=save]');
  await page.waitForSelector('ol.items li.it .it-own');
  assert.equal(await page.locator('ol.items li.it').nth(1).locator('.it-t').textContent(), 'Assurance and Grace');
  await shot(page, 'desktop-set-own');
  await page.locator('ol.items li.it').nth(1).locator('a.it-main').click();
  await page.waitForSelector('.play-song .chart');
  assert.match(await page.locator('.play-song').textContent(), /Assurance and Grace[\s\S]*Set version[\s\S]*From “Amazing Grace”[\s\S]*lead me /);
  const ownKey = await page.locator('.play-top .keyv').textContent();
  const shownChords = () => page.$$eval('.play-song .sec', els => els.map(e => [...e.querySelectorAll('.ch[data-chord]')].map(c => c.dataset.chord).join(' ')));
  // the parts from the other song have a key of their own, changed where they begin
  assert.equal(await page.locator('.play-song .pk').count(), 1, 'one key control for the two parts from the other song');
  assert.equal(await page.locator('.play-song .pk .tg-v').textContent(), 'D');
  const chordsBefore = await shownChords();
  const added = chordsBefore.length - 2;
  await page.locator('.play-song .pk [data-part-key="1"]').click();
  await page.waitForFunction(() => document.querySelector('.play-song .pk .tg-v').textContent === 'Eb');
  let chordsNow = await shownChords();
  assert.deepEqual(chordsNow.slice(0, added), chordsBefore.slice(0, added), 'the song they were put into stays as it was');
  assert.match(chordsNow[added], /^Eb Eb7 Ab Eb/, 'the first added part moves');
  assert.match(chordsNow[added + 1], /^Eb Eb7 Ab Eb/, 'and the second with it');
  assert.equal(await page.locator('.play-top .keyv').textContent(), ownKey, 'the key of the whole song is not changed');
  await page.click('.play-top [data-act=up]');
  await page.waitForFunction(k => document.querySelector('.play-top .keyv').textContent !== k, ownKey);
  assert.equal(await page.locator('.play-song .it-own').count(), 1, 'the set key still moves the whole of it');
  assert.equal(await page.locator('.play-song .pk .tg-v').textContent(), 'E', 'the added parts with it');
  await page.click('.play-top [data-act=down]');
  await page.waitForFunction(k => document.querySelector('.play-top .keyv').textContent === k, ownKey);
  await page.locator('.play-song .pk [data-part-key="-1"]').click();
  await page.waitForFunction(() => document.querySelector('.play-song .pk .tg-v').textContent === 'D');
  assert.deepEqual(await shownChords(), chordsBefore);
  await page.click('.play-top [data-act=lyrics]');
  await page.waitForSelector('.play-song .chart.lyr');
  assert.equal(await page.locator('.play-song .pk').count(), 0, 'no key control when only the words show');
  await page.click('.play-top [data-act=lyrics]');
  await page.waitForSelector('.play-song .pk');
  await shot(page, 'desktop-own-play', true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('ol.items li.it');
  await go(page, 'songs');
  await page.fill('#lib-q', libTitle);
  await page.waitForTimeout(250);
  await page.locator('.rows li a').first().click();
  await page.waitForFunction(t => { const h = document.querySelector('.song .song-t'); return h && h.textContent.includes(t); }, libTitle, { timeout: 4000 }).catch(() => {});
  assert.match(await page.locator('.song .song-t').textContent(), new RegExp(libTitle), 'the song in the library keeps its name');
  assert.doesNotMatch(await page.locator('.song').textContent(), /Amazing grace|From “/, 'and its own words only');
  await page.fill('#lib-q', '');
  await go(page, 'set-sample-sunday');
  await page.waitForSelector('ol.items li.it .it-own');
  await page.locator('ol.items li.it').nth(1).locator('.it-own-b').click();
  await page.waitForSelector('.arrange #own-content');
  assert.match(await page.inputValue('#own-content'), /From “Amazing Grace”/, 'the version opens as it was saved');
  await page.click('[data-act=drop]');
  await page.waitForSelector('dialog[open]');
  await page.click('dialog[open] button[value=ok]');
  await page.waitForSelector('ol.items li.it');
  assert.equal(await page.locator('.it-own').count(), 0, 'the set can go back to the song from the library');
  assert.equal(await page.locator('ol.items li.it').nth(1).locator('.it-t').textContent(), libTitle);
  await page.click('#toast .tbtn');
  await page.waitForSelector('ol.items li.it .it-own');
  assert.equal(await page.locator('ol.items li.it').nth(1).locator('.it-t').textContent(), 'Assurance and Grace', 'and Undo brings the version back');
  await page.locator('ol.items li.it').nth(1).locator('.it-own-b').click();
  await page.waitForSelector('.arrange [data-act=drop]');
  await page.click('[data-act=drop]');
  await page.waitForSelector('dialog[open]');
  await page.click('dialog[open] button[value=ok]');
  await page.waitForSelector('ol.items li.it');
  assert.equal(await page.locator('.it-own').count(), 0);

  step = 'prefs';
  await go(page, 'prefs');
  await page.waitForSelector('input[name=instrument]');
  await page.check('input[name=instrument][value=ukulele]');
  await shot(page, 'desktop-prefs', true);
  await go(page, 'song-pd-silent-night');
  await page.waitForSelector('.song .chart .sec');
  await shot(page, 'desktop-song-uke');
  await context.close();
}

// ---- finding songs on the web ------------------------------------------------------------------
if (mine()) {
  step = 'relay setting';
  const { context, page } = await open();
  await page.goto(base + '#prefs');
  await page.waitForSelector('input[name=relay]');
  await page.fill('input[name=relay]', base + 'relay');
  await page.locator('input[name=relay]').press('Tab');
  await page.click('[data-act=test-relay]');
  await page.waitForFunction(() => /Working/.test(document.querySelector('.relay-out').textContent), null, { timeout: 5000 });

  step = 'web search from the song list';
  await go(page, 'songs');
  await page.fill('#lib-q', 'red river qqq');
  await page.waitForTimeout(250);
  await page.click('.webfind [data-act=web]');
  await page.waitForSelector('.wr-row');
  assert.equal(await page.inputValue('#find-q'), 'red river qqq');
  assert.equal(await page.locator('.wr-row').count(), 4, 'chart versions only');
  assert.match(await page.locator('.wr-row').first().textContent(), /Red River Valley[\s\S]*version 2[\s\S]*4\.8 \(310\)[\s\S]*key of E/);
  await shot(page, 'web-results');

  step = 'one-press add';
  // with a set looked at just before: adding a song from the web must leave that set alone
  await go(page, 'set-sample-sunday');
  await page.waitForSelector('ol.items li.it');
  const setBefore = await page.locator('ol.items li.it .it-t').allTextContents();
  await go(page, 'import');
  await page.waitForSelector('.wr-row');
  await page.locator('.wr-row').first().locator('[data-web-add]').click();
  await page.waitForFunction(() => /Added “Red River Valley”/.test(document.getElementById('toast').textContent));
  // the song is in: the list of versions closes and the box is empty for the next search
  const findPanel = () => page.evaluate(() => ({ rows: document.querySelectorAll('.wr-row').length, q: document.getElementById('find-q').value, status: document.querySelector('.find-status').textContent, more: !document.querySelector('.find-more').hidden }));
  assert.deepEqual(await findPanel(), { rows: 0, q: '', status: '', more: false }, 'the search closes once a song is added');
  await go(page, 'set-sample-sunday');
  await page.waitForSelector('ol.items li.it');
  assert.deepEqual(await page.locator('ol.items li.it .it-t').allTextContents(), setBefore, 'adding a song from the web puts nothing in a set');
  await go(page, 'import');
  await page.waitForSelector('#find-q');
  assert.deepEqual(await findPanel(), { rows: 0, q: '', status: '', more: false }, 'and it is still closed on coming back to the page');
  const addedId = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('chordfolio.library.v1')).songs).find(id => id.startsWith('red-river-valley')));
  await go(page, 'song-' + addedId);
  await page.waitForSelector('.song .chart .sec');
  assert.match(await page.locator('.keychip').textContent(), /Key of E/);
  assert.equal(await page.locator('.chart b.ch[data-chord]').first().getAttribute('data-chord'), 'D', 'shown as the capo shapes the page had');
  assert.match(await page.locator('.hint').first().textContent(), /Capo 2/);
  assert.match(await page.locator('.credit').textContent(), /Imported from tabs\.ultimate-guitar\.com/);

  step = 'a song comes in from the web once';
  await go(page, 'import');
  await page.waitForSelector('#find-q');
  await page.fill('#find-q', 'red river qqq');
  await page.click('[data-act=find]');
  await page.waitForSelector('.wr-row');
  assert.equal(await page.locator('.wr-row').count(), 4);
  const rowsOf = async () => page.locator('.wr-row').evaluateAll(rows => rows.map(r => [r.querySelector('.wr-a').textContent, r.querySelector('[data-web-add]') ? 'add' : 'open']));
  assert.deepEqual((await rowsOf()).filter(r => r[0] === 'Misc Traditional').map(r => r[1]), ['open', 'open', 'open'], 'the other versions of that song are not offered again');
  const countSongs = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('chordfolio.library.v1')).songs).length);
  const had = await countSongs();
  const again = (await rowsOf()).findIndex(r => r[0] === 'Misc Traditional');
  await page.locator('.wr-row').nth(again).locator('.wr-main').click();
  await page.waitForSelector('#dlg[open] .chart .sec');
  await page.click('#dlg button[value=add]');
  await page.waitForFunction(() => /already in your songs/.test(document.getElementById('toast').textContent));
  await page.waitForTimeout(300);
  assert.equal(await countSongs(), had, 'no second copy');
  assert.equal(await page.locator('.wr-row').count(), 4, 'nothing was added, so the versions stay to choose from');

  step = 'preview then add';
  const otherRow = (await rowsOf()).findIndex(r => r[1] === 'add');
  assert.ok(otherRow >= 0, 'the same title by another artist can still be added');
  await page.locator('.wr-row').nth(otherRow).locator('.wr-main').click();
  await page.waitForSelector('#dlg[open] .chart .sec');
  await shot(page, 'web-preview');
  await page.click('#dlg button[value=add]');
  await page.waitForFunction(() => /Added “Red River Valley”/.test(document.getElementById('toast').textContent));
  await page.waitForTimeout(300);
  assert.equal(await countSongs(), had + 1);
  assert.deepEqual(await findPanel(), { rows: 0, q: '', status: '', more: false }, 'closed again after the add from the preview');

  step = 'a link to any chord page';
  await page.fill('#find-q', 'https://chords.example/oh-susanna');
  await page.click('[data-act=find]');
  await page.waitForSelector('#dlg[open] .chart');
  assert.match(await page.locator('#dlg-title').textContent(), /Oh! Susanna/);
  await page.click('#dlg button[value=add]');
  await page.waitForFunction(() => /already in your songs/.test(document.getElementById('toast').textContent));
  await page.fill('#find-q', 'chords.example/nochart');
  await page.click('[data-act=find]');
  await page.waitForFunction(() => /No chord chart was found/.test(document.querySelector('.find-status').textContent));
  await go(page, 'songs');
  await page.fill('#lib-q', 'susanna');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.rows li').count(), 1, 'a song the library already holds is not added again');

  step = 'relay down';
  await go(page, 'prefs');
  await page.fill('input[name=relay]', '');
  await page.locator('input[name=relay]').press('Tab');
  await go(page, 'import');
  await page.fill('#find-q', 'anything');
  await page.click('[data-act=find]');
  await page.waitForFunction(() => /shared relays did not answer/.test(document.querySelector('.find-status').textContent), null, { timeout: 8000 });
  assert.equal(await page.locator('[data-act=find]').isDisabled(), false);
  problems.splice(0, problems.length, ...problems.filter(p => !/relay down/.test(p)));

  step = 'browser button';
  const href = await page.locator('.bm').getAttribute('href');
  assert.match(href, /^javascript:/);
  // the library's own copy goes first: a song it already holds is not added again
  await go(page, 'song-pd-oh-susanna');
  await page.waitForSelector('.song .chart .sec');
  await page.click('.song [data-act=more]');
  await page.click('.menu [data-pick=delete]');
  await page.click('#dlg .btn.danger');
  await page.waitForTimeout(200);
  await go(page, 'prefs');
  const other = await context.newPage();
  await other.goto(siteBase + 'oh-susanna');
  const press = () => Promise.all([context.waitForEvent('page'), other.evaluate(decodeURIComponent(href.slice('javascript:'.length)))]);
  const [popup] = await press();
  await popup.waitForSelector('.song .chart .sec', { timeout: 8000 });
  assert.match(await popup.locator('.song-t').textContent(), /Oh! Susanna/);
  assert.match(await popup.locator('.song-a').textContent(), /Stephen Foster/);
  assert.match(await popup.locator('#toast').textContent(), /Added “Oh! Susanna”/);
  await shot(popup, 'web-button-added');
  const firstCopy = popup.url();
  await popup.waitForTimeout(400);
  await popup.close();
  const [popup2] = await press();
  await popup2.waitForSelector('.song .chart .sec', { timeout: 8000 });
  await popup2.waitForFunction(() => /already in your songs/.test(document.getElementById('toast').textContent));
  assert.equal(popup2.url(), firstCopy, 'pressed again, it opens the copy that is there');
  await popup2.close();
  await go(page, 'import');
  await shot(page, 'web-import', true);
  await context.close();
}
if (mine()) {
  step = 'web import on a phone';
  const { context, page } = await open({ ...devices['iPhone 13'] });
  await context.addInitScript(relay => { localStorage.setItem('chordfolio.prefs.v1', JSON.stringify({ relay })); }, base + 'relay');
  await page.goto(base + '#import');
  await page.fill('#find-q', 'red river valley');
  await page.click('[data-act=find]');
  await page.waitForSelector('.wr-row');
  await shot(page, 'phone-web-results');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing wider than the phone');
  await context.close();
}

// ---- chords from a recording -------------------------------------------------------------------
if (mine()) {
  step = 'chords from a sound file';
  const { context, page } = await open({ permissions: ['microphone'] }, standIns(base, { song: playedSong, splitter: false, speech: false }));
  await context.route(/jsdelivr|huggingface/, r => r.abort()); // the speech model is not fetched here
  await page.goto(base + '#import');
  await page.waitForSelector('.hear .hear-row');
  assert.deepEqual(await page.$$eval('.hear .hear-row .btn', bs => bs.map(b => b.textContent.trim())), ['Choose a recording…', 'Listen with the microphone', 'Listen to a browser tab']);
  // a link cannot be turned into sound: it says so, and how to listen instead
  await page.fill('#hear-url', 'youtube.com/watch?v=abc123');
  await page.click('.hear-link button');
  assert.match(await page.textContent('.hear-how'), /cannot take the sound out of a link/);
  assert.equal(await page.getAttribute('.hear-how a', 'href'), 'https://youtube.com/watch?v=abc123');
  await page.fill('#hear-url', 'not a link');
  await page.click('.hear-link button');
  assert.match(await page.textContent('.hear-note'), /does not look like a link/);
  // a file that is not sound
  await page.setInputFiles('#hear-file', { name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('this is not sound') });
  await page.waitForSelector('.hear-note .bad');
  assert.match(await page.textContent('.hear-note'), /could not be read as sound/);
  // the band
  await page.setInputFiles('#hear-file', recording);
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  assert.match(await page.textContent('.hear-facts'), /Key of G · 100 beats a minute · 4\/4/);
  assert.equal((await page.textContent('.hear-used')).replace(/\s+/g, ' ').trim(), 'Chords heard: G C D Em');
  assert.equal(await page.inputValue('[name=hear-title]'), 'My Tune');
  assert.equal(await page.locator('.hear-pv .ln.bars').count() >= 4, true);
  assert.doesNotMatch(await page.textContent('.hear-result'), /the simpler way/);
  assert.ok(await page.isVisible('[data-act=words]'));
  // the beat counted twice as fast, and back
  await page.click('.hear-fix [data-act=double]');
  assert.match(await page.textContent('.hear-facts'), /200 beats a minute/);
  await page.click('.hear-fix [data-act=half]');
  assert.match(await page.textContent('.hear-facts'), /100 beats a minute/);
  assert.equal((await page.textContent('.hear-used')).replace(/\s+/g, ' ').trim(), 'Chords heard: G C D Em');
  await page.check('.hear-fix [data-act=plain]');
  await page.fill('[name=hear-artist]', 'The Walk');
  await page.locator('.hear').scrollIntoViewIfNeeded();
  await shot(page, 'desktop-heard');
  // the speech model cannot be reached here: it says so and keeps the chords (the page may open again on the way)
  await page.click('[data-act=words]');
  await page.waitForSelector('#dlg[open]');
  await page.waitForFunction(() => /fetches about \d+ MB/.test(document.querySelector('#dlg .sizes').textContent));
  const before = await page.textContent('#dlg .sizes');
  await page.uncheck('#dlg [name=separate]');
  await page.waitForFunction(was => document.querySelector('#dlg .sizes').textContent !== was, before); // less to fetch without the splitter
  await page.selectOption('#dlg [name=language]', 'tl');
  await shot(page, 'desktop-words-dialog');
  await page.click('#dlg button[value=go]');
  await page.waitForFunction(() => /speech model could not/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
  await page.waitForSelector('[data-act=add]');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('chordfolio.hear.language'))), 'tl');
  assert.equal(await page.isChecked('.hear-fix [data-act=plain]'), true);
  assert.equal(await page.inputValue('[name=hear-artist]'), 'The Walk');
  await page.fill('[name=hear-title]', 'Tune in G');
  await page.click('[data-act=add]');
  await page.waitForFunction(() => location.hash.startsWith('#song-'));
  await page.waitForSelector('.song .chart .ln.bars');
  assert.match(await page.textContent('.song'), /Tune in G/);
  assert.equal((await page.textContent('.song .chart .ch:not(.e)')).trim(), 'G');
  await shot(page, 'desktop-heard-song');
  await context.close();
}
if (mine()) {
  // here the networks cannot be fetched, so it is the older, simpler listening that is walked through
  step = 'chords by listening';
  const { context, page } = await open({ permissions: ['microphone'] });
  await context.route(/jsdelivr|huggingface/, r => r.abort());
  await page.goto(base + '#import');
  await page.click('[data-act=mic]');
  await page.waitForSelector('.hear-live');
  // the chord of the moment shows while it listens
  await page.waitForFunction(() => /^[A-G]/.test(document.querySelector('.hear-chord').textContent), null, { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('.hear-time').textContent >= '0:20', null, { timeout: 40000 });
  await shot(page, 'desktop-listening');
  await page.click('[data-act=stop]');
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  assert.match(await page.textContent('.hear-facts'), /Key of G · 100 beats a minute/);
  assert.match(await page.textContent('.hear-result'), /heard the simpler way/);
  assert.match(await page.inputValue('[name=hear-title]'), /^Heard /);
  // cancelling leaves nothing behind, and too short a listen says so
  await page.click('[data-act=again]');
  await page.click('[data-act=mic]');
  await page.waitForSelector('.hear-live');
  await page.click('[data-act=cancel]');
  await page.waitForSelector('.hear .hear-row');
  await page.click('[data-act=mic]');
  await page.waitForSelector('.hear-live');
  await page.waitForTimeout(1500);
  await page.click('[data-act=stop]');
  await page.waitForSelector('.hear-note .bad');
  assert.match(await page.textContent('.hear-note'), /too short/);
  await context.close();
}
if (mine()) {
  step = 'chords from a recording on a phone';
  const { context, page } = await open({ ...devices['iPhone 13'], permissions: ['microphone'] }, standIns(base, { song: playedSong }));
  await context.route(/jsdelivr|huggingface/, r => r.abort());
  await page.goto(base + '#import');
  await page.waitForSelector('.hear .hear-row');
  assert.deepEqual(await page.$$eval('.hear .hear-row .btn', bs => bs.map(b => b.textContent.trim())), ['Choose a recording…', 'Listen with the microphone']);
  await page.fill('#hear-url', 'https://youtu.be/abc123');
  await page.click('.hear-link button');
  assert.match(await page.textContent('.hear-how'), /another device or through a speaker/);
  await page.setInputFiles('#hear-file', recording);
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  await page.locator('.hear').scrollIntoViewIfNeeded();
  await shot(page, 'phone-heard');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing wider than the phone');
  await context.close();
}

// ---- the words of a recording, and practising with it ----------------------------------------------
if (mine()) {
  step = 'words from a recording';
  const { context, page } = await open({}, standIns(base, { slow: 400, song: practiceSong }));
  await context.route(/jsdelivr|huggingface/, r => r.abort());
  const downloads = [];
  page.on('download', d => downloads.push(d));
  const chart = where => page.$$eval(`${where} .sec`, ss => ss.map(x => [x.querySelector('.lab')?.textContent || '', ...[...x.querySelectorAll('.ln')].map(l => [...l.querySelectorAll('.ly')].map(y => y.textContent).join('').replace(/\u200b/g, '').replace(/\s+/g, ' ').trim())]));
  await page.goto(base + '#import');
  await page.waitForSelector('.hear .hear-row');
  await page.setInputFiles('#hear-file', practice);
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  assert.match(await page.textContent('.hear-facts'), /Key of G · 100 beats a minute · 4\/4/);
  await page.click('[data-act=words]');
  await page.waitForSelector('#dlg[open]');
  assert.equal(await page.isVisible('#dlg [name=words]'), false);
  await page.click('#dlg button[value=go]');
  // it carries on while other pages are looked at, and the small bar says so
  await page.waitForSelector('.hear-status');
  await go(page, 'songs');
  await page.waitForFunction(() => /Listening to Practice Tune\s*\d+%/.test(document.querySelector('.parts-bar:not([hidden])')?.textContent || ''), null, { timeout: 5000 });
  await page.click('.parts-bar .pb-main');
  await page.waitForSelector('.hear-status');
  assert.equal(await page.isHidden('.parts-bar'), true);
  await page.waitForFunction(() => /Words added/.test(document.getElementById('toast').textContent), null, { timeout: 90000 });
  const sungAs = WORDS.join(' ').replace(/[.,]/g, '');
  let got = await chart('.hear-pv');
  assert.deepEqual(got.map(p => p[0]).filter(l => /Verse|Chorus/.test(l)), ['Verse 1', 'Chorus', 'Verse 2', 'Chorus'], JSON.stringify(got));
  assert.equal(got.filter(p => /Verse|Chorus/.test(p[0])).flatMap(p => p.slice(1)).join(' ').replace(/[.,]/g, ''), sungAs);
  await page.locator('.hear').scrollIntoViewIfNeeded();
  await shot(page, 'desktop-heard-words');

  step = 'words from a recording: the right ones, given';
  await page.click('[data-act=words]');
  await page.waitForSelector('#dlg[open]');
  assert.match(await page.textContent('#dlg h2'), /Change the words/);
  assert.equal(await page.locator('#dlg [name=separate]').count(), 0, 'the voice is out of the music already');
  await page.check('#dlg [name=way][value=mine]');
  await page.click('#dlg button[value=go]');
  assert.ok(await page.isVisible('#dlg[open]'), 'nothing was given yet');
  // a chord sheet with the chorus written once; a verse and the chorus are told by their names
  await page.fill('#dlg [name=words]', 'Verse 1:\nG           C\nRAIN came down on the town\nI was far from my own door\n\nChorus:\nTake me home by the river\nLet the lights lead me on\n\nVerse 2:\nNow the sun is on the hill\nAnd the road is dry now');
  await page.click('#dlg button[value=go]');
  await page.waitForFunction(() => /Your words are in place/.test(document.getElementById('toast').textContent), null, { timeout: 60000 });
  got = (await chart('.hear-pv')).filter(p => /Verse|Chorus/.test(p[0]));
  assert.deepEqual(got.map(p => p[0]), ['Verse 1', 'Chorus', 'Verse 2', 'Chorus']);
  assert.deepEqual(got[0].slice(1), ['RAIN came down on the town', 'I was far from my own door']);
  assert.deepEqual(got[3].slice(1), got[1].slice(1));

  step = 'practise with it: the chart moves along';
  await page.click('[data-act=practise]');
  await page.waitForSelector('.pp-player:not([hidden])', { timeout: 30000 });
  assert.equal(await page.textContent('.pp-title'), 'Practice Tune');
  assert.match(await page.textContent('.pp-open'), /Kept on this device/);
  await page.waitForSelector('.fw-lines .ln');
  assert.deepEqual((await page.$$eval('.fw-head b', bs => bs.map(b => b.textContent))).filter(l => /Verse|Chorus/.test(l)), ['Verse 1', 'Chorus', 'Verse 2', 'Chorus']);
  await page.waitForFunction(() => /The tune runs from/.test(document.querySelector('.pp-fit').textContent), null, { timeout: 60000 });
  await page.click('.pp-play');
  await page.waitForFunction(() => /RAIN/.test(document.querySelector('.fw-lines .ln.now')?.textContent || ''), null, { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('.fw-chord').textContent === 'G', null, { timeout: 5000 });
  assert.match(await page.textContent('.fw-next'), /then [A-F]/);
  assert.equal(await page.locator('.fw-beats i').count(), 4);
  await page.locator('.pp-follow').scrollIntoViewIfNeeded();
  await shot(page, 'desktop-follow');
  // a press on a line plays from there
  const third = page.locator('.fw-lines .ln', { hasText: 'Now the' });
  await third.click();
  await page.waitForFunction(() => /Now the/.test(document.querySelector('.fw-lines .ln.now')?.textContent || ''), null, { timeout: 5000 });

  step = 'practise with it: over and over, slower, in another key';
  await page.locator('.fw-part', { hasText: 'Chorus' }).first().locator('[data-loop]').click();
  assert.match(await page.textContent('.pp-ways'), /Looping 0:0\d–0:1\d/);
  assert.equal(await page.locator('[data-loop][aria-pressed=true]').count(), 1);
  const span = await page.evaluate(() => /Looping 0:(\d+)–0:(\d+)/.exec(document.querySelector('.pp-ways').textContent).slice(1).map(Number));
  assert.ok(span[1] - span[0] >= 6 && span[1] - span[0] <= 10, `${span}`);
  await page.locator('.pp-seek').fill(String(span[1] - 0.8)); // near its end: it comes round again
  await page.waitForFunction(([from, to]) => { const t = Number(/0:(\d+) \//.exec(document.querySelector('.pp-time').textContent)[1]); return t >= from && t < to - 3; }, span, { timeout: 6000 });
  await page.click('.pp-ways [data-act=slower]');
  await page.click('.pp-ways [data-act=slower]');
  assert.match(await page.textContent('.pp-ways'), /90%/);
  await page.click('.pp-key [data-act=up]');
  assert.equal((await page.textContent('.fw-lines .ch:not(.e)')).trim(), 'Ab', 'the chart moves with the key');
  await page.check('.pp-ways [data-act=click]');
  await shot(page, 'desktop-practise', true);
  await go(page, 'songs');
  await page.waitForSelector('.parts-bar:not([hidden])');
  assert.match(await page.textContent('.parts-bar .pb-name'), /Practice Tune\s*\+1 · 90%/);
  await go(page, 'parts');

  step = 'practise with it: counted in, by the space bar';
  await page.click('.pp-play');
  await page.waitForFunction(() => /Play/.test(document.querySelector('.pp-play').textContent));
  await page.check('.pp-ways [data-act=count]');
  await page.evaluate(() => document.activeElement.blur());
  const stood = await page.textContent('.pp-time');
  await page.keyboard.press(' ');
  await page.waitForTimeout(1200);
  assert.equal(await page.textContent('.pp-time'), stood, 'four clicks first');
  await page.waitForFunction(was => document.querySelector('.pp-time').textContent !== was, stood, { timeout: 8000 });
  await page.keyboard.press(' ');
  await page.waitForFunction(() => /Play/.test(document.querySelector('.pp-play').textContent));

  step = 'practise with it: the mix as a file';
  await page.click('[data-mix=novoice]');
  await page.click('[data-act=save-mix]');
  for (let i = 0; i < 300 && !downloads.length; i++) await page.waitForTimeout(100);
  assert.equal(downloads.length, 1, 'the mix was saved');
  assert.match(downloads[0].suggestedFilename(), /^Practice Tune \(no voice, key \+1, 90 percent speed, 0\.0\d to 0\.1\d\)\.wav$/);
  const mix = readFileSync(await downloads[0].path()), seconds = (mix.length - 44) / 4 / 44100;
  assert.ok(Math.abs(seconds - (span[1] - span[0]) / 0.9) < 1.5, `${seconds} seconds of ${span}`);
  let loud = 0;
  for (let i = 44; i < mix.length; i += 200) loud = Math.max(loud, Math.abs(mix.readInt16LE(i)));
  assert.ok(loud > 3000, `as loud as ${loud}`);
  await page.click('.pp-ways [data-act=unloop]');
  assert.equal(await page.locator('[data-loop][aria-pressed=true]').count(), 0);

  step = 'practise with it: into the songs';
  await page.click('.pp-follow [data-act=double]');
  assert.match(await page.textContent('.pp-follow .tg'), /200/);
  await page.click('.pp-follow [data-act=half]');
  await page.click('.pp-follow [data-act=to-songs]');
  await page.waitForSelector('.pp-follow a[href^="#song-"]');
  await page.click('.pp-follow a[href^="#song-"]');
  await page.waitForSelector('.song .chart');
  assert.match(await page.textContent('.song'), /Practice Tune/);
  assert.match(await page.textContent('.song .chart'), /RAIN/);
  // and back to its recording from the song's own menu
  await page.click('.song [data-act=more]');
  await page.locator('.pop, .menu, [role=menu]').getByText('Practise with its recording').click();
  await page.waitForSelector('.pp-player:not([hidden])');
  assert.equal(await page.textContent('.pp-title'), 'Practice Tune');
  await page.click('.pp-open [data-act=close]');
  await go(page, 'songs');
  await page.reload();
  await page.locator('.rows li a', { hasText: 'Practice Tune' }).first().click();
  await page.click('.song [data-act=more]');
  await page.locator('.pop, .menu, [role=menu]').getByText('Practise with its recording').click();
  await page.waitForSelector('.pp-player:not([hidden])', { timeout: 20000 });
  assert.match(await page.textContent('.pp-follow'), /RAIN/);
  await context.close();
}

// ---- under a name that gets the offline copy, unlike 127.0.0.1 ------------------------------------
if (mine()) {
  step = 'practise with a recording: the page opens again, kept apart, and carries on';
  const site = base.replace('127.0.0.1', 'app.localhost');
  const { context, page } = await open({}, standIns(site, { song: practiceSong }));
  await context.route(/jsdelivr|huggingface/, r => r.abort());
  await page.goto(site + '#import');
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20000 });
  assert.equal(await page.evaluate(() => crossOriginIsolated), false);
  await page.setInputFiles('#hear-file', practice);
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  await page.fill('[name=hear-title]', 'Taken along');
  await page.click('[data-act=practise]');
  await page.waitForURL(/\?parts#parts$/, { timeout: 20000 });
  await page.waitForSelector('.pp-player:not([hidden])', { timeout: 60000 });
  assert.equal(await page.textContent('.pp-title'), 'Taken along');
  assert.ok(await page.locator('.fw-lines .ln').count() > 2, 'with the chords that were heard before');

  step = 'words from a recording: the page opens again, kept apart, and carries on';
  await page.goto(site + '#import');
  await page.waitForSelector('.hear .hear-row');
  assert.equal(await page.evaluate(() => crossOriginIsolated), false);
  await page.setInputFiles('#hear-file', practice);
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  await page.fill('[name=hear-title]', 'Handed over');
  await page.click('.hear-fix [data-act=double]');
  await page.click('[data-act=words]');
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlg button[value=go]');
  await page.waitForURL(/\?parts#import$/, { timeout: 20000 });
  await page.waitForFunction(() => /Words added/.test(document.getElementById('toast').textContent), null, { timeout: 90000 });
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  assert.equal(await page.inputValue('[name=hear-title]'), 'Handed over');
  assert.match(await page.textContent('.hear-facts'), /200 beats a minute/, 'as it was left');
  assert.match((await page.$$eval('.hear-pv .ly', ls => ls.map(l => l.textContent).join(''))).replace(/\s+/g, ' '), /Rain came down/);

  step = 'with no connection: a recording is heard, its words found, and split';
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.hear .hear-row');
  await page.setInputFiles('#hear-file', practice);
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  assert.doesNotMatch(await page.textContent('.hear-result'), /the simpler way/);
  await page.click('[data-act=words]');
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlg button[value=go]');
  await page.waitForFunction(() => /Words added/.test(document.getElementById('toast').textContent), null, { timeout: 90000 });
  await page.click('[data-act=practise]');
  await page.waitForSelector('.pp-player:not([hidden])', { timeout: 30000 });
  assert.equal(await page.locator('.pp-item').count(), 3);
  await context.close();
}

// ---- the part player --------------------------------------------------------------------------
if (mine()) {
  step = 'part player: from Import';
  const { context, page } = await open({}, standIns(base, { slow: 400, song: practiceSong, speech: false }));
  await context.route(/jsdelivr|huggingface/, r => r.abort()); // the real runtime and model are never fetched here
  const downloads = [];
  page.on('download', d => downloads.push(d));
  await page.goto(base + '#import');
  await page.waitForSelector('.parts-card');
  assert.ok(await page.isVisible('.parts-card'));
  assert.equal(await page.getAttribute('.parts-card a', 'href'), '?parts#parts');
  await page.click('.parts-card a');
  await page.waitForSelector('.parts-page .pp-open [data-act=file]', { state: 'attached' });
  assert.equal(new URL(page.url()).search, '?parts');
  assert.equal(await page.isVisible('.pp-player'), false);
  assert.equal(await page.isVisible('.pp-saved'), false, 'nothing kept yet');
  await shot(page, 'desktop-parts-empty');

  step = 'part player: not sound';
  await page.setInputFiles('.pp-open [data-act=file]', { name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('this is not sound') });
  await page.waitForSelector('.pp-error');
  assert.match(await page.textContent('.pp-error'), /could not be read as sound/);

  step = 'part player: stop';
  await page.setInputFiles('.pp-open [data-act=file]', practice);
  await page.waitForFunction(() => /Splitting: \d+ of \d+ pieces/.test(document.querySelector('.pp-step')?.textContent || ''), null, { timeout: 20000 });
  assert.match(await page.textContent('.pp-open h2'), /Splitting Practice Tune/);
  await shot(page, 'desktop-parts-splitting');
  await page.click('.pp-open [data-act=stop]');
  await page.waitForSelector('.pp-open [data-act=file]', { state: 'attached' });
  assert.equal(await page.locator('.pp-error').count(), 0);

  step = 'part player: a model that does not arrive whole';
  await page.evaluate(() => { window.__chordfolioPartsTest.model.weights.sha256 = '0'.repeat(64); });
  await page.setInputFiles('.pp-open [data-act=file]', practice);
  await page.waitForSelector('.pp-error', { timeout: 20000 });
  assert.match(await page.textContent('.pp-error'), /model could not be fetched or started \(A file it needs did not arrive whole\.\)/);

  step = 'part player: split';
  await page.evaluate(standIns(base, { speech: false })); // all as it should be, and quicker
  await page.setInputFiles('.pp-open [data-act=file]', practice);
  await page.waitForSelector('.pp-player:not([hidden])', { timeout: 60000 });
  assert.equal(await page.textContent('.pp-title'), 'Practice Tune');
  assert.deepEqual(await page.$$eval('.pp-part', ls => ls.map(l => l.dataset.part)), ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']);
  assert.deepEqual(await page.$$eval('.pp-part', ls => ls.map(l => l.querySelector('.pp-name').firstChild.textContent.trim())), ['Voice', 'Drums', 'Bass', 'Guitar', 'Piano', 'Everything else']);
  assert.deepEqual(await page.$$eval('.pp-part', ls => ls.filter(l => l.querySelector('.pp-name small')).map(l => l.dataset.part)), ['drums', 'bass', 'guitar', 'piano'], 'the stand-in leaves these empty');
  assert.match(await page.textContent('.pp-open'), /Kept on this device/);
  // the tune's range in the voice, and the key in the rest
  await page.waitForFunction(() => /The tune runs from/.test(document.querySelector('.pp-fit')?.textContent || ''), null, { timeout: 60000 });
  assert.match(await page.textContent('.pp-fit'), /The tune runs from D4 to D5\./);
  await page.waitForFunction(() => /key of G/.test(document.querySelector('.pp-player')?.textContent || ''), null, { timeout: 60000 });
  assert.match(await page.textContent('.pp-fit'), /Choose your voice/);

  step = 'part player: fit to a voice';
  await page.selectOption('.pp-fit [data-act=voice]', 'alto');
  assert.equal(await page.inputValue('.pp-fit [data-act=low]'), '53');
  assert.equal(await page.inputValue('.pp-fit [data-act=high]'), '72');
  assert.match(await page.textContent('.pp-advice'), /Down 2 semitones \(key of F\): it then runs from C4 to C5, inside your range\./);
  await page.click('.pp-advice [data-act=fit]');
  assert.equal(await page.textContent('.pp-key .tg-v'), '−2');
  assert.match(await page.textContent('.pp-keyname'), /Down 2 semitones: G → F/);
  assert.match(await page.textContent('.pp-advice'), /\(playing now\)/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('chordfolio.voice'))), { low: 53, high: 72 });
  // a range of one's own
  await page.selectOption('.pp-fit [data-act=high]', '67');
  assert.equal(await page.inputValue('.pp-fit [data-act=voice]'), 'own');
  assert.match(await page.textContent('.pp-advice'), /Down 7 semitones|an octave lower/);
  await page.selectOption('.pp-fit [data-act=voice]', 'alto');
  // by hand
  await page.click('.pp-key [data-act=up]');
  await page.click('.pp-key [data-act=up]');
  assert.equal(await page.textContent('.pp-key .tg-v'), '0');
  assert.equal(await page.textContent('.pp-keyname'), 'Original key');
  await page.click('.pp-key [data-act=up]');
  assert.match(await page.textContent('.pp-keyname'), /Up 1 semitone: G → Ab/);
  await page.click('.pp-key [data-act=original]');
  assert.equal(await page.textContent('.pp-key .tg-v'), '0');
  await page.click('.pp-advice [data-act=fit]');

  step = 'part player: play';
  await page.click('.pp-play');
  await page.waitForFunction(() => /^0:0[2-9]/.test(document.querySelector('.pp-time').textContent), null, { timeout: 15000 });
  assert.match(await page.textContent('.pp-play'), /Pause/);
  await shot(page, 'desktop-parts-playing', true);
  // quick mixes
  await page.click('[data-mix=voice]');
  assert.equal(await page.getAttribute('.pp-part[data-part=vocals] [data-act=solo]', 'aria-pressed'), 'true');
  assert.deepEqual(await page.$$eval('.pp-part.off', ls => ls.map(l => l.dataset.part)), ['drums', 'bass', 'guitar', 'piano', 'other']);
  assert.equal(await page.getAttribute('[data-mix=voice]', 'aria-pressed'), 'true');
  await page.click('[data-mix=novoice]');
  assert.deepEqual(await page.$$eval('.pp-part.off', ls => ls.map(l => l.dataset.part)), ['vocals']);
  await page.click('[data-mix=all]');
  assert.equal(await page.locator('.pp-part.off').count(), 0);
  await page.click('.pp-part[data-part=drums] [data-act=mute]');
  assert.deepEqual(await page.$$eval('.pp-part.off', ls => ls.map(l => l.dataset.part)), ['drums']);
  assert.equal(await page.locator('[data-mix][aria-pressed=true]').count(), 0);
  await page.click('.pp-part[data-part=drums] [data-act=mute]');
  await page.locator('.pp-part[data-part=other] input[type=range]').fill('0.5');
  // a part as a file
  await page.click('.pp-part[data-part=vocals] [data-act=save]');
  for (let i = 0; i < 50 && !downloads.length; i++) await page.waitForTimeout(100);
  assert.equal(downloads.length, 1, 'the voice was saved');
  assert.equal(downloads[0].suggestedFilename(), 'Practice Tune - Voice.wav');
  const wav = readFileSync(await downloads[0].path());
  assert.equal(wav.toString('latin1', 0, 4), 'RIFF');
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt32LE(24), 44100);
  assert.ok(wav.length > 44100 * 4 * 30, `${wav.length} bytes`);
  // still playing after all that
  assert.match(await page.textContent('.pp-play'), /Pause/);

  step = 'part player: the bar on other pages';
  await go(page, 'songs');
  await page.waitForSelector('.parts-bar:not([hidden])');
  assert.match(await page.textContent('.parts-bar .pb-name'), /Practice Tune\s*−2/);
  const t1 = await page.textContent('.parts-bar .pb-time');
  await page.waitForTimeout(1300);
  assert.notEqual(await page.textContent('.parts-bar .pb-time'), t1, 'the time moves on');
  await shot(page, 'desktop-parts-bar');
  await page.click('.parts-bar .pb-play');
  await page.waitForFunction(() => document.querySelector('.parts-bar .pb-play').getAttribute('aria-label') === 'Play');
  await go(page, 'parts');
  assert.equal(await page.isHidden('.parts-bar'), true);
  assert.match(await page.textContent('.pp-play'), /Play/);
  assert.equal(await page.textContent('.pp-key .tg-v'), '−2', 'the page shows what was left');

  step = 'part player: kept on the device';
  assert.equal(await page.locator('.pp-item').count(), 1);
  assert.match(await page.textContent('.pp-item'), /Practice Tune\s*0:4\d · G · \d+ MB/);
  assert.equal(await page.isDisabled('.pp-item [data-open]'), true, 'the open one');
  await page.click('.pp-open [data-act=close]');
  await page.waitForSelector('.pp-player', { state: 'hidden' });
  assert.equal(await page.isHidden('.pp-fit'), true);
  await go(page, 'songs');
  assert.equal(await page.isHidden('.parts-bar'), true);
  // a reload, and the song opens again with what was heard in it kept
  await page.reload();
  await go(page, 'parts');
  await page.waitForSelector('.pp-item');
  await page.click('.pp-item [data-open]');
  await page.waitForSelector('.pp-player:not([hidden])', { timeout: 20000 });
  assert.match(await page.textContent('.pp-fit'), /The tune runs from D4 to D5\./);
  assert.match(await page.textContent('.pp-player'), /key of G/);
  assert.match(await page.textContent('.pp-advice'), /Down 2 semitones/, 'the voice is remembered');
  // and deleted
  await page.click('.pp-item [data-delete]');
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlg button[value=ok]');
  await page.waitForSelector('.pp-saved', { state: 'hidden' });
  assert.equal(await page.isHidden('.pp-player'), true);
  assert.equal(await page.evaluate(() => new Promise(r => { const q = indexedDB.open('chordfolio-parts'); q.onsuccess = () => { const db = q.result; const c = db.transaction('sound').objectStore('sound').count(); c.onsuccess = () => { r(c.result); db.close(); }; }; })), 0, 'its sound has gone too');
  await context.close();
}
if (mine()) {
  const { context, page } = await open({}, standIns(base, { song: practiceSong, speech: false, trouble: 'hangs' }));
  await context.route(/jsdelivr|huggingface/, r => r.abort());
  for (const [what, trouble] of [['stops answering half way', 'hangs'], ['gives wrong answers', 'miscounts']]) {
    step = `part player: a graphics chip that ${what}`;
    await page.goto(base + '#songs');
    await page.evaluate(standIns(base, { song: practiceSong, speech: false, trouble }));
    await go(page, 'parts');
    await page.setInputFiles('.pp-open [data-act=file]', practice);
    await page.waitForSelector('.pp-player:not([hidden])', { timeout: 60000 });
    assert.deepEqual(await page.$$eval('.pp-part', ls => ls.filter(l => l.querySelector('.pp-name small')).map(l => l.dataset.part)), ['drums', 'bass', 'guitar', 'piano'], 'the processor did the work');
    await page.waitForFunction(() => /The tune runs from D4 to D5/.test(document.querySelector('.pp-fit')?.textContent || ''), null, { timeout: 60000 });
    await page.click('.pp-open [data-act=close]');
  }
  await context.close();
}
if (mine()) {
  step = 'part player on a phone';
  const { context, page } = await open({ ...devices['iPhone 13'] }, standIns(base, { song: practiceSong, speech: false }));
  await context.route(/jsdelivr|huggingface/, r => r.abort());
  await page.goto(base + '?parts#parts');
  await page.setInputFiles('.pp-open [data-act=file]', practice);
  await page.waitForSelector('.pp-player:not([hidden])', { timeout: 60000 });
  await page.waitForFunction(() => /The tune runs from/.test(document.querySelector('.pp-fit')?.textContent || ''), null, { timeout: 60000 });
  await page.selectOption('.pp-fit [data-act=voice]', 'tenor');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing sticks out sideways');
  await shot(page, 'phone-parts', true);
  // down at the chart, with Play out of sight, the small bar has it
  assert.equal(await page.isHidden('.parts-bar'), true);
  await page.waitForSelector('.fw-lines .ln', { timeout: 60000 });
  await page.locator('.pp-follow').scrollIntoViewIfNeeded();
  await page.waitForSelector('.parts-bar:not([hidden])');
  await page.click('.parts-bar .pb-play');
  await page.waitForFunction(() => /^0:0[7-9]/.test(document.querySelector('.pb-time').textContent), null, { timeout: 15000 });
  await shot(page, 'phone-follow');
  await page.click('.parts-bar .pb-back');
  await page.waitForFunction(() => /^0:0[2-4]/.test(document.querySelector('.pb-time').textContent), null, { timeout: 3000 });
  await page.click('.parts-bar .pb-main');
  await page.waitForSelector('.parts-bar', { state: 'hidden', timeout: 5000 });
  assert.match(await page.textContent('.pp-play'), /Pause/);
  await go(page, 'sets');
  await page.waitForSelector('.parts-bar:not([hidden])');
  const bar = await page.locator('.parts-bar').boundingBox();
  assert.ok(bar.x >= 0 && bar.x + bar.width <= 390 && bar.y + bar.height <= 844, JSON.stringify(bar));
  await shot(page, 'phone-parts-bar');
  await context.close();
}

// ---- light and dark ------------------------------------------------------------------------------
if (mine()) {
  step = 'light and dark switch';
  const bg = page => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const LIGHT = 'rgb(255, 255, 255)', DARK = 'rgb(19, 17, 16)';
  // a device set to light: the page starts light, and the switch offers dark
  const { context, page } = await open({ colorScheme: 'light' });
  await page.goto(base + '#songs');
  await page.waitForSelector('.rows li');
  assert.equal(await bg(page), LIGHT);
  assert.equal(await page.getAttribute('#theme', 'aria-label'), 'Switch to dark mode');
  await page.click('#theme');
  assert.equal(await bg(page), DARK);
  assert.equal(await page.getAttribute('#theme', 'aria-label'), 'Switch to light mode');
  await shot(page, 'desktop-dark-by-switch');
  // it is still dark after the page is opened again, from its very first paint
  await page.reload();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await page.waitForSelector('.rows li');
  assert.equal(await bg(page), DARK);
  // Settings shows the choice, follows the switch, and can hand it back to the device
  await go(page, 'prefs');
  await page.waitForSelector('input[name=theme]');
  assert.equal(await page.$eval('input[name=theme]:checked', e => e.value), 'dark');
  await page.click('#theme');
  assert.equal(await page.$eval('input[name=theme]:checked', e => e.value), 'light');
  assert.equal(await bg(page), LIGHT);
  await page.check('input[name=theme][value=dark]');
  assert.equal(await bg(page), DARK);
  await page.check('input[name=theme][value=auto]');
  assert.equal(await bg(page), LIGHT);
  assert.equal(await page.evaluate(() => localStorage.getItem('chordfolio.theme')), null);
  await page.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await bg(page), DARK);
  await page.waitForFunction(() => document.getElementById('theme').getAttribute('aria-label') === 'Switch to light mode', null, { timeout: 3000 });
  // on a device set to dark, the switch gives light
  await page.click('#theme');
  assert.equal(await bg(page), LIGHT);
  await shot(page, 'desktop-light-by-switch');
  // paper stays light
  await page.check('input[name=theme][value=dark]');
  await page.emulateMedia({ media: 'print' });
  assert.equal(await bg(page), LIGHT);
  await context.close();
}
if (mine()) {
  step = 'light and dark switch on a phone';
  for (const width of [390, 375, 360, 320]) {
    const { context, page } = await open({ ...devices['iPhone 13'], viewport: { width, height: 700 } });
    await page.goto(base + '#songs');
    await page.waitForSelector('.rows li, .lib');
    const box = await page.locator('#theme').boundingBox();
    const top = await page.locator('.top').boundingBox();
    assert.ok(box.x + box.width <= width && top.height < 70, `the switch fits the header at ${width}px (header ${top.height}px tall)`);
    await page.click('#theme');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    if (width === 390) await shot(page, 'phone-dark-by-switch');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing wider than the phone');
    await context.close();
  }
}

// ---- dark, 720 px ----------------------------------------------------------------------------
if (mine()) {
  step = 'dark 720';
  const { context, page } = await open({ viewport: { width: 720, height: 900 }, colorScheme: 'dark' });
  await page.goto(base + '#song-pd-it-is-well');
  await page.waitForSelector('.song .chart .sec');
  await shot(page, 'tablet-dark-song');
  await go(page, 'songs');
  await page.waitForSelector('.rows li');
  await shot(page, 'tablet-dark-library');
  await context.close();
}

// ---- a tablet held upright: the chart in two columns -----------------------------------------
if (mine()) {
  step = 'tablet upright';
  const columns = page => page.evaluate(() => new Set([...document.querySelectorAll('.chart .sec')].map(x => Math.round(x.getBoundingClientRect().left))).size);
  for (const [width, height, want] of [[744, 1133, 2], [820, 1180, 2], [600, 960, 1]]) {
    const { context, page } = await open({ viewport: { width, height }, hasTouch: true });
    await page.goto(base + '#song-pd-amazing-grace');
    await page.waitForSelector('.chart .sec');
    assert.equal(await columns(page), want, `the song page at ${width} wide`);
    await page.goto(base + '#play-sample-sunday');
    await page.waitForSelector('.play-song .chart .sec');
    assert.equal(await columns(page), want, `playing a set at ${width} wide`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing sticks out sideways');
    if (width === 820) await shot(page, 'tablet-upright-play');
    await context.close();
  }
}

// ---- phone ---------------------------------------------------------------------------------
if (mine()) {
  step = 'phone';
  const { context, page } = await open({ ...devices['iPhone 13'] });
  await page.goto(base);
  await page.waitForSelector('.rows li');
  await shot(page, 'phone-library');
  await page.locator('.rows li a').nth(2).click();
  await page.waitForSelector('.song .chart .sec');
  await shot(page, 'phone-song');
  await shot(page, 'phone-song-full', true);
  step = 'autoscroll';
  await page.click('.song [data-act=scroll]');
  await page.waitForTimeout(900);
  assert.ok(await page.evaluate(() => window.scrollY) > 5, 'auto-scroll moves the page');
  await page.click('.song [data-act=scroll]');
  const stopped = await page.evaluate(() => window.scrollY);
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.scrollY), stopped, 'and stops');
  await page.evaluate(() => window.scrollTo(0, 0));
  await go(page, 'set-sample-campfire');
  await page.waitForSelector('ol.items li.it');
  await shot(page, 'phone-set');
  await page.locator('a.it-main').first().click();
  await page.waitForSelector('.play-song .chart');
  await shot(page, 'phone-play');
  assert.equal(await misaligned(page), 0, 'phone chart lines line up');
  await go(page, 'import');
  await page.waitForSelector('#paste-text');
  await shot(page, 'phone-import');
  await go(page, 'new');
  await page.waitForSelector('#ed-content');
  await shot(page, 'phone-editor');
  await context.close();
}

// ---- a page opened again where it was -------------------------------------------------------
if (mine()) {
  step = 'refresh on a set of your own';
  const own = () => {
    if (location.protocol === 'about:') return; // the blank page between two visits has no storage
    if (!localStorage.getItem('chordfolio.library.v1')) localStorage.setItem('chordfolio.library.v1', JSON.stringify({ version: 1, songs: { 'my-own-song-ab12': { id: 'my-own-song-ab12', title: 'My Own Song', artist: 'Me', key: 'G', time: '', tempo: null, capo: 0, transpose: 0, tags: [], copyright: '', notes: '', content: '[G]La la [D]la', createdAt: 1, updatedAt: 1 } }, sets: { 'set-mine-ab12': { id: 'set-mine-ab12', name: 'Mine', date: '', notes: '', items: [{ id: 'i1', songId: 'my-own-song-ab12' }, { id: 'i2', songId: '0' }, { id: 'i3', songId: 'pd-doxology' }, { id: 'i4', songId: '3' }], createdAt: 1, updatedAt: 1 } } }));
  };
  const { context, page } = await open({}, own);
  const reopen = async hash => { await page.goto('about:blank'); await page.goto(base + '#' + hash); };
  await reopen('set-set-mine-ab12');
  await page.waitForSelector('ol.items li.it');
  assert.equal(await page.inputValue('#set-name'), 'Mine');
  // rows an earlier fault left in the set (a web result's place in its list, kept as if it were a song) are gone
  assert.deepEqual(await page.locator('ol.items li.it .it-t').allTextContents(), ['My Own Song', 'Doxology']);
  assert.equal(await page.locator('ol.items li.it.missing').count(), 0);
  await page.reload();
  await page.waitForSelector('ol.items li.it');
  assert.doesNotMatch(await page.textContent('#view'), /gone/i);
  assert.match(await page.title(), /^Mine · /);
  step = 'refresh while playing a set of your own';
  await reopen('play-set-mine-ab12');
  await page.waitForSelector('.play-song .chart');
  await page.reload();
  await page.waitForSelector('.play-song .chart');
  step = 'refresh on a song of your own';
  await reopen('song-my-own-song-ab12');
  await page.waitForFunction(() => /My Own Song/.test((document.querySelector('.song .song-t') || {}).textContent || ''));
  await reopen('edit-my-own-song-ab12');
  await page.waitForSelector('#ed-content');
  assert.match(await page.inputValue('#ed-content'), /La la/);
  step = 'a set that really is gone';
  await reopen('set-set-nope-zz99');
  await page.waitForFunction(() => /That set is gone/.test(document.getElementById('view').textContent));

  step = 'a page that was left listens no more';
  const hostMark = () => page.evaluate(() => { const h = document.querySelector('#view > .view-host'); if (!h.dataset.mark) h.dataset.mark = String(Math.random()); return h.dataset.mark; });
  await reopen('edit-my-own-song-ab12');
  await page.waitForSelector('#ed-content');
  const editorHost = await hostMark();
  await go(page, 'import');
  await page.waitForSelector('#paste-text');
  assert.notEqual(await hostMark(), editorHost, 'each page is drawn in an element of its own');
  const stamp = () => page.evaluate(() => JSON.parse(localStorage.getItem('chordfolio.library.v1')).songs['my-own-song-ab12'].updatedAt);
  assert.equal(await stamp(), 1);
  await page.fill('#paste-text', 'Fresh Song\nJane Doe\n\nG        D\nNew words here\n');
  await page.waitForTimeout(500);
  await page.locator('button[data-act=save]').click();
  await page.waitForSelector('.song .chart');
  await page.waitForTimeout(400);
  assert.match(await page.textContent('.song .song-t'), /Fresh Song/);
  assert.equal(await stamp(), 1, 'the editor that was left did not save its song a second time');
  await context.close();

  // on a phone: a set was played and left; a swipe on another page turns no song
  const phone = await open({ ...devices['iPhone 13'] }, own);
  await phone.page.goto(base + '#play-set-mine-ab12');
  await phone.page.waitForSelector('.play-song .chart');
  await go(phone.page, 'sets');
  await phone.page.waitForSelector('.set-card, .sets');
  await phone.page.evaluate(() => {
    const el = document.querySelector('#view .page') || document.getElementById('view');
    const at = x => new Touch({ identifier: 1, target: el, clientX: x, clientY: 300 });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [at(320)], changedTouches: [at(320)] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [at(60)] }));
  });
  await phone.page.waitForTimeout(300);
  assert.equal(await phone.page.locator('.play').count(), 0, 'the set that was played does not come back over the page');
  assert.ok(await phone.page.locator('.set-card, .sets').count() > 0);
  await phone.context.close();
}

// ---- a shared library on two devices -------------------------------------------------------
if (mine()) {
  step = 'shared library: start one';
  const stores = new Map(); // one stand-in store for each address the page reaches for
  const sockets = new Set();
  const wire = context => context.routeWebSocket(/^wss:\/\//, ws => {
    const host = new URL(ws.url()).host;
    if (!stores.has(host)) stores.set(host, new FakeRelay());
    const relay = stores.get(host);
    if (relay.down) { ws.close(); return; }
    const client = relay.join(text => ws.send(text));
    sockets.add(ws);
    ws.onMessage(m => relay.handle(client, String(m)));
    ws.onClose(() => { relay.clients.delete(client); sockets.delete(ws); });
  });
  const storesDown = down => {
    for (const r of stores.values()) { r.down = down; if (down) r.dropAll(); }
    if (down) for (const ws of [...sockets]) { sockets.delete(ws); ws.close(); }
  };
  const ownSong = () => {
    if (!localStorage.getItem('chordfolio.library.v1')) localStorage.setItem('chordfolio.library.v1', JSON.stringify({ version: 1, songs: { 'my-own-song-ab12': { id: 'my-own-song-ab12', title: 'My Own Song', artist: 'Me', key: 'G', time: '', tempo: null, capo: 0, transpose: 0, tags: [], copyright: '', notes: '', content: '[G]La la [D]la', createdAt: 1, updatedAt: 1 } }, sets: {} }));
  };
  const a = await open({}, ownSong);
  await wire(a.context);
  await a.page.goto(base + '#prefs');
  await a.page.waitForSelector('.share input[name=shareName]');
  await shot(a.page, 'share-form');
  await a.page.check('.share input[name=shareMode][value=create]');
  assert.equal(await a.page.isChecked('.share input[name=shareBring]'), true, 'a new library starts with this device\'s songs');
  await a.page.fill('.share input[name=shareName]', 'Test Band');
  await a.page.fill('.share input[name=sharePass]', 'short');
  await a.page.click('[data-act=share-go]');
  await a.page.waitForFunction(() => /at least 8/.test(document.querySelector('.share-out').textContent));
  await a.page.fill('.share input[name=sharePass]', 'open sesame 42');
  await a.page.click('[data-act=share-go]');
  await a.page.waitForFunction(() => /Shared: Test Band/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  await a.page.waitForFunction(() => /is ready/.test(document.getElementById('toast').textContent));
  await a.page.waitForSelector('.rows a[href="#song-my-own-song-ab12"]');
  await a.page.waitForFunction(() => !/syncing|offline/.test(document.getElementById('status').textContent), null, { timeout: 8000 });
  const sent = JSON.stringify([...stores.values()].flatMap(r => [...r.items.values()]));
  assert.ok(stores.size >= 3, `several stores are used (${stores.size})`);
  assert.ok([...stores.values()].every(r => r.items.size === 2), 'each store holds the song and the library\'s note about itself');
  assert.ok(!/My Own Song|La la|my-own-song|Test Band|open sesame/i.test(sent), 'nothing readable reaches a store');

  step = 'shared library: wrong password';
  const b = await open({ ...devices['iPhone 13'] });
  await wire(b.context);
  await b.page.goto(base + '#prefs');
  await b.page.waitForSelector('.share input[name=shareName]');
  await b.page.fill('.share input[name=shareName]', 'test band');
  await b.page.fill('.share input[name=sharePass]', 'open sesame 43');
  await b.page.click('[data-act=share-go]');
  await b.page.waitForFunction(() => /No shared library has that name and password/.test(document.querySelector('.share-out').textContent), null, { timeout: 15000 });
  assert.match(await b.page.locator('#status').textContent() + await b.page.locator('#status').getAttribute('title'), /Saved in this browser/, 'still on its own library');

  step = 'shared library: join';
  await b.page.fill('.share input[name=sharePass]', 'open sesame 42');
  await b.page.click('[data-act=share-go]');
  await b.page.waitForFunction(() => /Shared: Test Band/.test(document.getElementById('status').title), null, { timeout: 15000 });
  await b.page.waitForSelector('.rows a[href="#song-my-own-song-ab12"]');
  await shot(b.page, 'share-phone-joined');

  step = 'shared library: a song added on one device shows on the other';
  await go(b.page, 'import');
  await b.page.waitForSelector('#paste-text');
  await b.page.fill('#paste-text', 'Shared From The Phone\nJane Doe\n\nEm         C\nWalking down by the river\nG             D\nWatching the water go\n');
  await b.page.waitForTimeout(500);
  await b.page.locator('button[data-act=save]').click();
  await b.page.waitForSelector('.song .chart');
  await go(a.page, 'songs');
  await a.page.waitForFunction(() => [...document.querySelectorAll('.rows li')].some(li => /Shared From The Phone/.test(li.textContent)), null, { timeout: 8000 });

  step = 'shared library: a removal reaches the other device';
  await a.page.click('.rows a[href="#song-pd-amazing-grace"]');
  await a.page.waitForSelector('.song .chart .sec');
  await a.page.click('.song [data-act=more]');
  await a.page.click('.menu [data-pick=delete]');
  await a.page.click('#dlg .btn.danger');
  await go(b.page, 'songs');
  await b.page.waitForFunction(() => !document.querySelector('.rows a[href="#song-pd-amazing-grace"]'), null, { timeout: 8000 });

  step = 'shared library: changes made offline arrive later';
  storesDown(true);
  await b.page.reload();
  await b.page.waitForSelector('.rows a[href="#song-my-own-song-ab12"]');
  assert.equal(await b.page.locator('.rows a[href="#song-pd-amazing-grace"]').count(), 0, 'the shared library is on the device, also offline');
  await b.page.waitForFunction(() => /offline/.test(document.getElementById('status').title), null, { timeout: 8000 });
  await b.page.click('.rows a[href="#song-my-own-song-ab12"]');
  await b.page.waitForSelector('.song .chart');
  await b.page.click('.song [data-act=more]');
  await b.page.click('.menu [data-pick=delete]');
  await b.page.click('#dlg .btn.danger');
  await b.page.waitForTimeout(400);
  storesDown(false);
  await b.page.reload();
  await a.page.waitForFunction(() => !document.querySelector('.rows a[href="#song-my-own-song-ab12"]'), null, { timeout: 12000 });

  const paste = async (page, text) => {
    await go(page, 'import');
    await page.waitForSelector('#paste-text');
    await page.fill('#paste-text', text);
    await page.waitForTimeout(500);
    await page.locator('button[data-act=save]').click();
    await page.waitForSelector('.song .chart');
  };
  const listed = (page, title) => page.waitForFunction(t => [...document.querySelectorAll('.rows li')].some(li => li.textContent.includes(t)), title, { timeout: 8000 });
  const until = async (test, what) => {
    for (let i = 0; i < 80; i++) { if (test()) return; await new Promise(r => setTimeout(r, 100)); }
    assert.fail(what);
  };

  step = 'shared library: two tabs of one browser';
  await b.page.waitForFunction(() => !/syncing|offline/.test(document.getElementById('status').title), null, { timeout: 12000 });
  const a2 = await a.context.newPage();
  await a2.goto(base + '#songs');
  await a2.waitForSelector('.rows li');
  storesDown(true); // so that nothing gets from one tab to the other by way of the stores
  await paste(a.page, 'Tab One Song\nJane Doe\n\nG        D\nFirst tab sings\n');
  await listed(a2, 'Tab One Song');
  await paste(a2, 'Tab Two Song\nJane Doe\n\nC        G\nSecond tab sings\n');
  await go(a.page, 'songs');
  await listed(a.page, 'Tab Two Song');
  await a.page.waitForTimeout(700);
  const kept = await a.page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('chordfolio.shared.v1')).records.songs).map(r => r.d && r.d.title));
  assert.ok(kept.includes('Tab One Song') && kept.includes('Tab Two Song'), `neither tab wiped out the other's song (${kept.join(', ')})`);
  storesDown(false);
  await a2.close();
  await a.page.reload();
  await b.page.reload();
  await b.page.waitForSelector('.rows li');
  await listed(b.page, 'Tab One Song');
  await listed(b.page, 'Tab Two Song');
  problems.splice(0, problems.length, ...problems.filter(p => !/shared library: two tabs/.test(p)));

  step = 'shared library: a set lists a song the stores never got';
  await a.page.waitForFunction(() => !/syncing|offline/.test(document.getElementById('status').textContent), null, { timeout: 12000 });
  await b.page.goto('about:blank'); // this device is away
  const keysNow = () => [...stores.values()].map(r => new Set(r.items.keys()));
  const before = keysNow();
  await paste(a.page, 'Late Song\nJane Doe\n\nG        D\nComes along later\n');
  await until(() => keysNow().every((k, i) => k.size === before[i].size + 1), 'the song reaches every store');
  const songKeys = keysNow().map((k, i) => [...k].filter(x => !before[i].has(x)));
  await a.page.click('.song [data-act=add]');
  await a.page.click('.menu [data-pick=sample-sunday]');
  await until(() => keysNow().every((k, i) => k.size === before[i].size + 2), 'the set reaches every store');
  [...stores.values()].forEach((r, i) => { for (const k of songKeys[i]) r.items.delete(k); r.asked.length = 0; });
  await b.page.goto(base + '#set-sample-sunday');
  await b.page.waitForSelector('.it.missing.coming', { timeout: 8000 });
  assert.match(await b.page.textContent('.it.missing'), /Fetching this song/);
  await shot(b.page, 'share-song-coming');
  await b.page.waitForSelector('.it.missing.lost', { timeout: 14000 });
  assert.match(await b.page.textContent('.it.missing'), /missing from the shared library/i);
  assert.ok([...stores.values()].some(r => r.asked.some(f => f['#d'])), 'the song was asked for by name');
  await shot(b.page, 'share-song-lost');
  await a.page.reload(); // the device that has the song opens Chordfolio, and gives it to the stores again
  await b.page.waitForFunction(() => [...document.querySelectorAll('.it .it-t')].some(e => /Late Song/.test(e.textContent)), null, { timeout: 12000 });
  assert.equal(await b.page.locator('.it.missing').count(), 0, 'the set is whole again');
  await go(b.page, 'songs');
  await b.page.waitForSelector('.rows li');

  step = 'shared library: settings while connected, and leaving';
  await go(a.page, 'prefs');
  await a.page.waitForSelector('.share-state');
  await a.page.waitForFunction(() => /In step with the other devices/.test(document.querySelector('.share-state').textContent), null, { timeout: 8000 });
  await shot(a.page, 'share-connected');
  await a.page.click('[data-act=share-leave]');
  await a.page.click('#dlg .btn.danger');
  await a.page.waitForFunction(() => /Saved in this browser/.test(document.getElementById('status').textContent), null, { timeout: 8000 });
  await a.page.waitForSelector('.rows a[href="#song-my-own-song-ab12"]');
  assert.equal(await a.page.locator('.rows a[href="#song-pd-amazing-grace"]').count(), 1, 'the device\'s own library is as it was');
  assert.ok(![...await a.page.locator('.rows li').allTextContents()].some(t => /Shared From The Phone/.test(t)), 'and holds none of the shared songs');
  problems.splice(0, problems.length, ...problems.filter(p => !/shared library: changes made offline/.test(p)));
  await a.context.close();
  await b.context.close();
}

// ---- as an artifact ------------------------------------------------------------------------
if (mine()) {
  step = 'artifact';
  const fakeClaude = () => {
    const docs = new Map();
    const subs = new Set();
    const snapOf = path => ({ id: path.split('/').pop(), exists: docs.has(path), data: () => (docs.has(path) ? Object.freeze(JSON.parse(JSON.stringify(docs.get(path)))) : undefined), metadata: { fromCache: false } });
    const notify = () => { for (const s of subs) s(); };
    const db = Object.freeze({
      collection: path => Object.freeze({
        doc: id => db.doc(path + '/' + id),
        onSnapshot(next) {
          const fire = () => next({ docs: [...docs.keys()].filter(k => k.startsWith(path + '/') && k.split('/').length === path.split('/').length + 1).map(snapOf), metadata: { fromCache: false } });
          subs.add(fire);
          setTimeout(fire, 50);
          return () => subs.delete(fire);
        },
      }),
      doc: path => Object.freeze({
        async set(v) { window.__writes = (window.__writes || 0) + 1; docs.set(path, JSON.parse(JSON.stringify(v))); setTimeout(notify, 10); },
        async delete() { docs.delete(path); setTimeout(notify, 10); },
        async get() { return snapOf(path); },
        onSnapshot(next) { const fire = () => next(snapOf(path)); subs.add(fire); setTimeout(fire, 50); return () => subs.delete(fire); },
      }),
    });
    window.__docs = docs;
    const user = Object.freeze({ id: async () => 'u123', me: async () => ({ id: 'u123' }) });
    const downloads = Object.freeze({ save: async ({ filename }) => { window.__saved = filename; return { status: 'saved' }; } });
    window.claude = Object.freeze({ use: async name => ({ db, user, downloads })[name] || null });
  };
  const { context, page } = await open({}, fakeClaude);
  await page.goto(base + 'dist/artifact.html#songs');
  await page.waitForSelector('.rows li');
  await page.waitForFunction(() => /account/.test(document.getElementById('status').textContent));
  assert.equal(await page.evaluate(() => window.__writes || 0), 0, 'nothing written on load');
  await go(page, 'import');
  await page.waitForSelector('#paste-text');
  assert.equal(await page.locator('.find [data-act=find]').count(), 0, 'no web search inside the artifact');
  assert.equal(await page.locator('.find a[data-link]').count(), 2, 'links out instead');
  assert.equal(await page.locator('.bmk').isHidden(), true);
  await go(page, 'song-pd-doxology');
  await page.waitForSelector('.song .chart .sec');
  await page.click('.song [data-act=up]');
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => [...window.__docs.entries()]);
  assert.deepEqual(saved.map(([k]) => k), ['data/users/u123/lists/songs/pd-doxology']);
  assert.equal(saved[0][1].transpose, 1);
  assert.equal(Object.keys(saved[0][1]).sort().join(), 'id,transpose,updatedAt', 'a starter song saves only what changed');
  await page.click('.song [data-act=more]');
  await page.waitForSelector('.menu');
  const labels = await page.locator('.menu [role=menuitem]').allTextContents();
  assert.ok(!labels.some(l => /print/i.test(l)), 'no print in the artifact');
  assert.ok(labels.some(l => /chordpro\.txt|ChordPro file/i.test(l)), labels.join(' | '));
  await shot(page, 'artifact-menu');
  await page.keyboard.press('Escape');
  step = 'artifact prefs';
  await go(page, 'prefs');
  await page.waitForSelector('input[name=instrument]');
  assert.equal(await page.locator('.share').count(), 0, 'no shared library in the artifact, which keeps each viewer\'s library in their account');
  await page.check('input[name=instrument][value=piano]');
  await page.waitForFunction(() => window.__docs.get('data/users/u123/prefs')?.instrument === 'piano', null, { timeout: 3000 });
  await page.click('[data-act=backup]');
  await page.waitForFunction(() => /\.json$/.test(window.__saved || ''), null, { timeout: 3000 });
  // a recording can be read for its chords here too; listening and the words need the website
  await go(page, 'import');
  await page.waitForSelector('.hear .hear-row');
  assert.deepEqual(await page.$$eval('.hear .hear-row .btn', bs => bs.map(b => b.textContent.trim())), ['Choose a recording…']);
  assert.equal(await page.locator('#hear-url').count(), 0);
  await page.setInputFiles('#hear-file', recording);
  await page.waitForSelector('.hear-result', { timeout: 60000 });
  assert.equal(await page.locator('[data-act=words]').count(), 0);
  assert.equal(await page.isHidden('.parts-card'), true, 'the part player needs the website');
  await page.click('[data-act=add]');
  await page.waitForFunction(() => [...window.__docs.values()].some(d => d && d.title === 'My Tune'), null, { timeout: 5000 });
  await go(page, 'parts');
  await page.waitForSelector('.empty');
  assert.match(await page.textContent('.empty'), /not available here.*runs inside another page/s);
  await context.close();
}

await browser.close();
server.close();
site.close();
rmSync(soundDir, { recursive: true, force: true });
if (problems.length) {
  console.log(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(partCount > 1 ? `smoke: all steps passed, part ${whichPart} of ${partCount}` : 'smoke: all steps passed');
}
