# Chordfolio

A songbook for musicians that runs in the browser: chord charts you can search, transpose and play from, and
set lists for services, rehearsals and gigs.

**Open it: https://lyletayag56-bot.github.io/chordfolio/**

## What it does

- **Songs.** Search by title, artist or any line of the words. Each chart shows chords over the words, in two
  columns on a tablet or wider screen, with diagrams for guitar, ukulele or piano (tap a chord in the chart for a larger one).
- **Key and capo.** Move a song up or down by semitones, or pick a key. Set a capo and the chart shows the shapes
  to play. When a capo would let you play in easy open shapes, a tip offers it. Chords can also be shown as
  Nashville numbers (1–4–5).
- **Sets.** A set is the songs for one date, in order, each in the key you will play it. The list of sets runs
  from the newest date to the oldest, or the other way round if you choose **Oldest first**. Drag or use the arrows to
  reorder. **Play set** shows one song at a time, full screen: arrow keys or swipes change song, and Page Down
  scrolls, then moves on at the end of a song, so Bluetooth page-turner pedals work. **Lyrics** hides the chords.
  A song goes into a set once.
- **A song changed for one set only.** The pencil on a set's row opens that song for that set alone: take parts
  out, repeat or reorder them, change chords, rename it. The song in your library stays as it is, and so does
  the same song in other sets. **Add parts of another song** puts the verses or choruses you tick into the chart,
  in the key you choose, to make one chart of two songs (a medley). **Chords − +** moves every chord, or only
  the chords in the lines you select. The row is marked "Set version", and you can go back to the library song.
  While playing the set, a small **− key +** beside "From …" changes the key of the added song's parts alone.
- **Adding songs.** The library starts with 25 hymns, carols and folk songs in the public domain. For anything
  else, on the website version, type the song into **Import** (or press **Search the web** when the song list has
  no match): the versions on Ultimate Guitar are listed, and **Add** puts one in your library. A link to a chord
  page on another site can be pasted into the same box. For pages the search cannot fetch there is an
  **Add to Chordfolio** button for the bookmarks bar, which sends the song from the page you have open.
  A song the library already holds (the same title by the same artist) is not added a second time; it is
  opened instead.
  Pasting a chord sheet and opening ChordPro or text files (`.cho`, `.chordpro`, `.crd`, `.pro`, `.txt`) work
  everywhere. A sheet that names a capo ("Capo: 2nd fret") is read as the shapes played with it.
- **Chords from a recording.** For a song that is on no chord site: choose a sound file, or let Chordfolio listen
  while the song plays, and it writes down the beat, the key and the chords. It can then listen for the words
  and put the chords on them. See "Chords from a recording" below for how well this works.
- **Part player (experimental).** Open a recording and Chordfolio splits it, on the device, into the voice,
  drums, bass, guitar, piano and everything else. Hear any part alone, leave parts out or turn them down, save a
  part as a WAV file, and play the song in another key at the same speed. Say what voice you have, or the lowest
  and highest notes you sing, and it suggests the key. See "The part player" below.
- **Shared library.** On the website version, several devices can keep one library: your own phone and
  computer, or a whole band. Start one in Settings with a name and a password, then join it from the other
  devices with the same two. A song added, changed or removed on one device shows on the others within a second
  or so, and each device keeps the whole library, so it works offline and catches up later.
- **Light and dark.** The page follows the device until you press the sun or moon at the top right, which
  switches between light and dark. The choice is kept on that device; Settings can hand it back to the device.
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
- A store answers with a limited number of items at a time (100 at one of them), so a device asks on for older
  ones until nothing more comes. When a set lists a song the device still lacks, it asks the stores for that one
  song by its label, and the set says the song is being fetched, or is missing from the library, rather than
  that it was removed.
- The stores take a limited number of items a minute from one network (100 at one, which drops the rest without
  a word; 120 at another). A few items go at once and the rest one a second, an item a store did not answer
  for is sent again, and a store that says slow down is left alone for a minute or more. Bringing in a few
  hundred songs therefore takes some minutes with the page open, and carries on the next time it is opened.
- Several tabs of one browser share one saved copy. Each takes in what another wrote before it writes, so a tab
  that has not heard of a new song cannot wipe it out.

What this does not give: anyone who has the name and password can read and change everything, there is no way to
take access back from one device short of starting a new library with a new password, and a forgotten password
cannot be recovered. The newest change to a song wins when two devices change it at once. A device's own library
is kept apart and comes back when it leaves the shared one.

## Chords from a recording

On the Import screen, **Choose a recording** takes an MP3, M4A, WAV, OGG or FLAC file (or a video file with
sound). **Listen with the microphone** hears a song playing in the room, and on a computer **Listen to a browser
tab** hears a tab directly, which is the cleanest way to take a song from a video site: open the video in another
tab, pick that tab, and keep "Also share tab audio" switched on. Up to ten minutes are used.

A pasted YouTube link is answered with these steps and not with a download. A web page cannot fetch the sound
behind such a link, and YouTube's terms do not allow downloading; Chordfolio does not try to.

The listening is done on the device (`src/js/hear.js`); the recording is not sent anywhere. It finds the beat,
measures how strongly each of the twelve notes sounds during each beat, and picks the run of major and minor
chords that fits best, then works out the bars and the key and listens for sevenths. The result is a chart of
bars, a stroke to a beat, with each chord where it changes:

    |[G]/ / / / |/ / / / |[C]/ / [D]/ / |[G]/ / / / |

**How right it is.** Marked against recordings whose chords are known: on ten clips of plainly strummed guitar
(rock and singer-songwriter playing from the GuitarSet collection) it named the right chord 88% of the time and
found the tempo on eight of ten. On ten clips of jazz comping, with richer and rootless chords, it was right
under half the time. On the made-up band the tests use it is right throughout. It has not been marked against
full band recordings with singing, which are harder than a single guitar. Expect to correct quick changes, and
chords richer than major, minor and sevenths; slash chords, sus and diminished chords are not heard at all.

**The words.** **Hear the words too** runs a speech model (Whisper, base size, through Transformers.js) on the
device. The model is fetched once from jsdelivr.net and huggingface.co, about 80 MB, and kept by the browser;
after that a song takes a few minutes. You say what language the song is in. Sung words over a band come out
rough, with wrong and missing words, and the model can only say when a phrase starts and ends, so chords are
placed on words by estimate. Lines it makes up over music with no singing ("Thank you.", "[MUSIC PLAYING]")
are left out where they can be told. Treat the result as a first draft for the editor.

Reading a sound file for its chords works inside a Claude artifact too. Listening and the words do not.

## The part player

On the Import screen, **Open the part player**, then **Choose a recording** (an MP3, M4A, WAV, OGG or FLAC file,
or a video file with sound; up to ten minutes are split).

**How it splits.** The splitting is done by HTDemucs, the six-part version of Demucs (MIT licence), a model trained
to take songs apart, run by ONNX Runtime Web on the device (`src/js/parts.js`). The model, about 56 MB, is fetched
the first time from huggingface.co (a converted copy, pinned to one revision and checked against its SHA-256),
and the runtime from jsdelivr.net; the browser keeps both. The recording itself goes nowhere.

**What to expect.** The voice, drums and bass come apart well. There is one guitar part with every guitar in it:
the model does not tell lead guitar from rhythm guitar. The piano part is the weakest, and "everything else"
holds what is left (strings, organ, synths). A part can keep faint traces of the others, and a part with next to
nothing in it is marked "nearly silent".

**How long it takes.** On a computer with four cores, a minute of song takes a little over a minute to split;
phones and older computers take a few times as long. While it works the page needs about 1.2 GB of memory, which
some phones do not have: the page says so if it runs out. Splitting uses several cores only on a page the browser
keeps apart from other sites (cross-origin isolated). GitHub Pages cannot ask for that, so the offline copy
(`sw.js`) asks for it on the address that ends in `?parts`, which is where the part player opens. On the first
visit, before the offline copy is in place, it splits on one core.

**Keeping them.** A split song is kept in the browser, about 64 MB a minute, so the same song is never split
twice; **Kept on this device** lists them, to open again or delete.

**Another key.** The key changer (`src/js/keyshift.js`) moves every part except the drums up or down by
semitones while the song plays, at the same speed; the drums have no key and keep their own sound. A change of
up to about three semitones sounds natural; bigger changes sound more processed but are fine for practice.

**Fit it to your voice.** Chordfolio listens to the voice part for how high and low the tune goes
(`src/js/voice.js`), and to the other parts for the key (the same listening as "Chords from a recording"). Choose
your voice, or the lowest and highest notes you sing comfortably, and it suggests the smallest key change that
brings the tune into your range, singing an octave lower or higher where that fits better. Your range is
remembered on the device.

The part player needs the website: it does not run inside a Claude artifact.

## Files

- `index.html` is the whole app as served on the web, built from `src/`. `sw.js` keeps an offline copy;
  `manifest.webmanifest` and the icons let a phone add it to the home screen.
- `src/js/` holds the code as ES modules: `music.js` (keys, chords, transposing), `chordpro.js` (reading and
  writing ChordPro and chords-over-words text), `importtext.js`, `webimport.js` (reading search and song pages),
  `relay.js` (fetching them), `share.js`, `sync.js`, `vault.js` and `schnorr.js` (the shared library: joining,
  keeping in step, encrypting, signing), `hear.js`, `sound.js`, `hearchart.js` and `words.js` (chords and words from a
  recording), `parts.js`, `keyshift.js`, `voice.js` and `partstore.js` (the part player: splitting, the key
  changer and player, the tune's range, keeping split songs), `theme.js` (light and dark), `search.js`, `library.js` (the starter songs and
  sample sets), `store.js` (saving), `diagrams.js`, `render.js`, and `views/` for each screen. `src/app.css` is
  the stylesheet and `src/page.html` the page around them.
- `relay/worker.js` is the relay described above. It is not part of the page; it is copied into Cloudflare.
- `test/fixtures.mjs` holds made-up search and song pages in the shape the real sites use, for the tests.
  `test/fakerelay.mjs` is a stand-in for a public store, so the tests never touch a real one.
  `test/synth.mjs` plays a made-up band, so the hearing can be tested on sound whose chords are known. The walk
  through the part player uses a stand-in for the splitting model, so the real one is never fetched by the tests.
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
