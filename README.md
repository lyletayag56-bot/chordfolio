# Chordfolio

A songbook for musicians that runs in the browser: chord charts you can search, transpose and play from, and
set lists for services, rehearsals and gigs.

**Open it: https://lyletayag56-bot.github.io/chordfolio/**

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
- **Shared library.** On the website version, several devices can keep one library: your own phone and
  computer, or a whole band. Start one in Settings with a name and a password, then join it from the other
  devices with the same two. A song added, changed or removed on one device shows on the others within a second
  or so, and each device keeps the whole library, so it works offline and catches up later.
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
- **Shared relays (no setup).** Without an address, two public relays are tried in turn (allorigins.hexlet.app,
  then allorigins.win). They are run by other people and can be slow or down at times.
- **The browser button.** Works with no relay at all, on any site that shows its chart as plain text.

None of this works inside a Claude artifact, which is not allowed to reach other sites: there the Import screen
offers search links and pasting instead. Ultimate Guitar's terms do not allow automated fetching, and it can turn a
relay away at any time; the browser button and pasting keep working when it does.

## How a shared library is kept private

A page on GitHub Pages has no server of its own, so the shared copy is held by public stores run by other people
(Nostr relays: `nos.lol`, `relay.snort.social`, `relay.nostr.net`, `relay.damus.io`). They are treated as
untrusted:

- The name and password are stretched (PBKDF2, 600,000 rounds) into keys on the device. The password is never
  sent or kept; a connected device keeps the keys in its browser storage until it leaves the library.
- Every song and set is encrypted on the device (AES-256-GCM) before it is sent. A store sees one scrambled item
  for each, a label that gives nothing away, and when it changed. It does not see titles, words or the name.
- Every item is signed (BIP-340 Schnorr) with a key that comes from the password, and the stores keep one newest
  item for each key and label, so a device without the password cannot change or remove anything.
- Each device holds the whole library and sends a store whatever it lacks, so a store that loses data, or goes
  away, is made good by the next device that connects.

What this does not give: anyone who has the name and password can read and change everything, there is no way to
take access back from one device short of starting a new library with a new password, and a forgotten password
cannot be recovered. The newest change to a song wins when two devices change it at once. A device's own library
is kept apart and comes back when it leaves the shared one.

## Files

- `index.html` is the whole app as served on the web, built from `src/`. `sw.js` keeps an offline copy;
  `manifest.webmanifest` and the icons let a phone add it to the home screen.
- `src/js/` holds the code as ES modules: `music.js` (keys, chords, transposing), `chordpro.js` (reading and
  writing ChordPro and chords-over-words text), `importtext.js`, `webimport.js` (reading search and song pages),
  `relay.js` (fetching them), `share.js`, `sync.js`, `vault.js` and `schnorr.js` (the shared library: joining,
  keeping in step, encrypting, signing), `search.js`, `library.js` (the starter songs and
  sample sets), `store.js` (saving), `diagrams.js`, `render.js`, and `views/` for each screen. `src/app.css` is
  the stylesheet and `src/page.html` the page around them.
- `relay/worker.js` is the relay described above. It is not part of the page; it is copied into Cloudflare.
- `test/fixtures.mjs` holds made-up search and song pages in the shape the real sites use, for the tests.
  `test/fakerelay.mjs` is a stand-in for a public store, so the tests never touch a real one.
- `build.mjs` joins them into `index.html`, `sw.js`, `manifest.webmanifest` and `dist/artifact.html` (the same app
  as one self-contained page, for publishing as a Claude artifact).

## Working on it

Needs Node 18 or later; nothing to install.

```bash
node build.mjs
```

```bash
node --test test/*.test.mjs
```

`node test/smoke.mjs [folder]` opens the built page in Chromium (it needs Playwright), walks through every screen on
a desktop and a phone and as an artifact, and saves screenshots to the folder if one is given. Commit the rebuilt
`index.html`, `sw.js` and `manifest.webmanifest` with any change to `src/`.
