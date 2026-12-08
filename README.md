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
  else, on the website version, type the song into **Import** (or press **Search the web** when the song list has
  no match): the versions on Ultimate Guitar are listed, and **Add** puts one in your library. A link to a chord
  page on another site can be pasted into the same box. For pages the search cannot fetch there is an
  **Add to Chordfolio** button for the bookmarks bar, which sends the song from the page you have open.
  Pasting a chord sheet and opening ChordPro or text files (`.cho`, `.chordpro`, `.crd`, `.pro`, `.txt`) work
  everywhere. A sheet that names a capo ("Capo: 2nd fret") is read as the shapes played with it.
- **Editing.** ChordPro in a text box with a live preview, buttons to add sections and chords, and a draft kept if
  the page is closed.
- **Your data.** On the open web everything is saved in the browser, and the page works offline once loaded. Save a
  backup file from Settings to keep it safe or move it to another device. As a Claude artifact, the library is
  kept in the viewer's private store, so it follows them between devices.

Only the public-domain starter songs ship with Chordfolio. Songs you add from the web are fetched at your request
and kept in your own library, with a line saying where they came from.

## Adding songs from the web

A web page may not read pages on other sites, so the search goes through a relay: a small script that fetches one
page for each search and each song added.

- **Your own relay (dependable).** `relay/worker.js` runs as a free Cloudflare Worker and answers only this
  site. Setting it up takes about five minutes and the steps are in Settings, under "Finding songs on the web".
  Paste the Worker's address there and press **Test**.
- **The shared relay (no setup).** Without an address, a public relay (allorigins.win) is tried. It is often busy
  or down, so searches can fail until you try again.
- **The browser button.** Works with no relay at all, on any site that shows its chart as plain text.

None of this works inside a Claude artifact, which is not allowed to reach other sites: there the Import screen
offers search links and pasting instead. Ultimate Guitar's terms do not allow automated fetching, and it can turn a
relay away at any time; the browser button and pasting keep working when it does.

## Files

- `index.html` is the whole app as served on the web, built from `src/`. `sw.js` keeps an offline copy;
  `manifest.webmanifest` and the icons let a phone add it to the home screen.
- `src/js/` holds the code as ES modules: `music.js` (keys, chords, transposing), `chordpro.js` (reading and
  writing ChordPro and chords-over-words text), `importtext.js`, `webimport.js` (reading search and song pages),
  `relay.js` (fetching them), `search.js`, `library.js` (the starter songs and
  sample sets), `store.js` (saving), `diagrams.js`, `render.js`, and `views/` for each screen. `src/app.css` is
  the stylesheet and `src/page.html` the page around them.
- `relay/worker.js` is the relay described above. It is not part of the page; it is copied into Cloudflare.
- `test/fixtures.mjs` holds made-up search and song pages in the shape the real sites use, for the tests.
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
