# Chordfolio

A songbook for musicians that runs in the browser: chord charts you can search, transpose and play from, and
set lists for services, rehearsals and gigs.

**Open it: https://lyletayag56-bot.github.io/shardfall-arena/songbook/** (once this folder is on `main`)

## What it does

- **Songs.** Search by title, artist or any line of the words. Each chart shows chords over the words, in two
  columns on a wide screen, with diagrams for guitar, ukulele or piano (tap a chord in the chart for a larger one).
- **Key and capo.** Move a song up or down by semitones, or pick a key. Set a capo and the chart shows the shapes
  to play. When a capo would let you play in easy open shapes, a tip offers it. Chords can also be shown as
  Nashville numbers (1–4–5).
- **Sets.** A set is the songs for one date, in order, each in the key you will play it. Drag or use the arrows to
  reorder. **Play set** shows one song at a time, full screen: arrow keys or swipes change song, and Page Down
  scrolls, then moves on at the end of a song, so Bluetooth page-turner pedals work.
- **Adding songs.** The library starts with 25 hymns, carols and folk songs in the public domain. For anything
  else, search the web for its chords, copy the page, and paste it into **Import**. Chords written above the words
  are placed on their syllables. A sheet that names a capo ("Capo: 2nd fret") is read as the shapes played with it.
  ChordPro files (`.cho`, `.chordpro`, `.crd`, `.pro`) and text files open directly, several at once.
- **Editing.** ChordPro in a text box with a live preview, buttons to add sections and chords, and a draft kept if
  the page is closed.
- **Your data.** On the open web everything is saved in the browser, and the page works offline once loaded. Save a
  backup file from Settings to keep it safe or move it to another device. As a Claude artifact, the library is
  kept in the viewer's private store, so it follows them between devices.

Chordfolio does not copy lyrics from other sites. Only the public-domain starter songs ship with it.

## Files

- `index.html` is the whole app as served on the web, built from `src/`. `sw.js` keeps an offline copy;
  `manifest.webmanifest` and the icons let a phone add it to the home screen.
- `src/js/` holds the code as ES modules: `music.js` (keys, chords, transposing), `chordpro.js` (reading and
  writing ChordPro and chords-over-words text), `importtext.js`, `search.js`, `library.js` (the starter songs and
  sample sets), `store.js` (saving), `diagrams.js`, `render.js`, and `views/` for each screen. `src/app.css` is
  the stylesheet and `src/page.html` the page around them.
- `build.mjs` joins them into `index.html`, `sw.js`, `manifest.webmanifest` and `dist/artifact.html` (the same app
  as one self-contained page, for publishing as a Claude artifact).

## Working on it

Needs Node 18 or later; nothing to install.

```bash
cd songbook
```

```bash
node build.mjs
```

```bash
node --test test/*.test.mjs
```

`node test/smoke.mjs [folder]` opens the built page in Chromium (it needs Playwright), walks through every screen on
a desktop and a phone and as an artifact, and saves screenshots to the folder if one is given. Commit the rebuilt
`index.html`, `sw.js` and `manifest.webmanifest` with any change to `src/`.
