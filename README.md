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
  while the song plays, and it writes down the beat, the key and the chords. It can then listen for the words, or
  take words you already have and find where they are sung, and set them out in verses and choruses with each chord
  at its syllable. See "Chords from a recording" below for how well this works.
- **Part player (experimental).** Open a recording and Chordfolio splits it, on the device, into the voice,
  drums, bass, guitar, piano and everything else. Hear any part alone, leave parts out or turn them down, play the
  song in another key, slower or faster, and one part of it over and over, with a click and a count-in on its own
  beat and its chords and words moving along. Save a part, or the mix as you hear it, as a WAV file. Say what voice
  you have, or the lowest and highest notes you sing, and it suggests the key. See "The part player" below.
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

The listening is done on the device; the recording is not sent anywhere. Three small neural networks do it
(`src/js/ears.js`): one hears the beat and where the bars start (Beat This!), one the chords (ChordNet, from
ChordMini), one the key (S-KEY by Deezer). They come with the page (`models/`, 11 MB) and run on ONNX Runtime Web,
which is fetched once from jsdelivr.net (15 MB); the browser keeps both, so it works with no connection from then on.
The chords are read off the beats so that they change where bars and beats begin, and a chord whose third or fifth
holds the bass is written with it, as in G/B. The result is a chart of bars, a stroke to a beat, with each chord where
it changes:

    |[G]/ / / / |/ / / / |[C]/ / [D]/ / |[G]/ / / / |

Where the beat is counted at half or twice the pace you feel it, **½×** and **2×** set it right, and the chords are
read again on the new beats. **Plain chords only** writes majors and minors and leaves the rest of each name out.
With no connection the first time, an older and simpler listening (`src/js/hear.js`) does the work and says so.

**How right it is.** Marked against recordings whose chords and beats were written down by hand, none of them in this
repository. "Before" is the simpler listening.

| | Now | Before |
| --- | --- | --- |
| Right chord, major or minor, 23 pop songs with full band and singing | 83% of the time | 65% |
| Right chord with its seventh, the same songs | 68% | 47% |
| Right chord, strummed guitar alone (rock, singer-songwriter) | 90% and 95% | 81% and 91% |
| Beats found, 117 half-minute clips of all kinds of music | 90% | 74% |
| First beat of the bar found, the same clips | 83% | 47% |
| Right key, 106 clips | 69% | about 50%, told from the chords |

The networks may have been taught on some of those 23 pop songs, so take 83% as the better end; the 117 clips were
held out. It is not better at everything: on funk guitar alone it is right 25% of the time, where the simpler listening
managed 46%, and bossa nova with its rootless chords comes out at 57%. When it writes a chord over another bass note it
is right about seven times in ten. Expect to correct quick changes and richer chords.

**The words.** **Add the words** asks how. The voice is first taken out of the music with the splitter of the part
player, which is slower but leaves far fewer words wrong, and the song then opens in the part player at once.

- **Listen for them.** A speech model (`src/js/words.js`) hears the singing, piece by piece between the pauses. For
  English, Spanish, Portuguese, French, German, Italian, Dutch, Polish, Greek, Arabic, Vietnamese, Chinese, Japanese and
  Korean it is Cohere Transcribe 2 Nano; for other languages, Tagalog among them, it is Whisper: the large turbo model
  where there is a graphics chip, or a computer with 8 GB of memory or more, else the small one. On 20 English songs
  with a full band, whose words were checked by hand, 24 words in 100 were wrong, missing or made up. The Whisper base
  model used before got more words wrong than there were words (147 in 100, most of them made up over music). Three
  Spanish songs gave 28 in 100. On 24 spoken Tagalog sentences the large Whisper got 14 words in 100 wrong and the small
  one 29; singing is harder, and no Tagalog songs with checked words were at hand to mark it on. Read the words against
  the song before you use them.
- **I have the words.** Paste them, or a chord sheet, or take them from one of your songs. They are found in the
  singing (`src/js/lineup.js`), so nothing is misheard and the chords land on the right syllables. Nine words in ten
  are placed within 0.3 seconds of where they are sung. A chorus that comes back needs writing only once. This works
  for languages the model does not know, too: 14 written Tagalog lines were all found where they were spoken.

Lines are broken where the singer rests, and words that come back are taken for the chorus.

The speech model is fetched once from huggingface.co and kept by the browser: about 375 MB where the page can use a
graphics chip (WebGPU), 550 MB where it cannot, 250 to 760 MB for Whisper; the page says how much before it starts.
On a computer without a graphics chip a four-minute song takes roughly five to ten minutes, splitting included. With
one it should be a good deal quicker, but that has not been timed. Chordfolio checks that the graphics chip gives right
answers, and soon enough, before it trusts it, and uses the processor otherwise.

Reading a sound file for its chords works inside a Claude artifact too, with the simpler listening. Listening with the
microphone and the words do not.

## The part player

On the Import screen, **Open the part player**, then **Choose a recording** (an MP3, M4A, WAV, OGG or FLAC file,
or a video file with sound; up to ten minutes are split). Or press **Practise with it** under a recording whose
chords have just been heard.

**How it splits.** The splitting is done by HTDemucs, the six-part version of Demucs, a model from Meta trained to
take songs apart, run by ONNX Runtime Web on the device (`src/js/parts.js`). The model, about 56 MB, is fetched
the first time from huggingface.co (a converted copy, pinned to one revision and checked against its SHA-256),
and the runtime from jsdelivr.net; the browser keeps both, so splitting works offline after that. The recording
itself goes nowhere.

**What to expect.** The voice, drums and bass come apart well. There is one guitar part with every guitar in it:
the model does not tell lead guitar from rhythm guitar. The piano part is the weakest, and "everything else"
holds what is left (strings, organ, synths). A part can keep faint traces of the others, and a part with next to
nothing in it is marked "nearly silent".

**How long it takes.** On a computer with four cores and no graphics chip, a minute of song takes about a minute to
split; phones and older computers take a few times as long. Where the browser can use the graphics chip (WebGPU) it
does, after checking that the parts add up to the song again; a chip that gets it wrong, or takes too long over it,
is left and the processor carries on. The model runs in steps small enough for about 0.8 GB of
memory; the page says so if a device runs out. Without a graphics chip it uses several cores, but only on a page the
browser keeps apart from other sites (cross-origin isolated). GitHub Pages cannot ask for that, so the offline copy
(`sw.js`) asks for it on addresses with `?parts`, which is where the part player opens. On the first visit, before the
offline copy is in place, it splits on one core.

**Keeping them.** A split song is kept in the browser, about 64 MB a minute, so the same song is never split
twice; **Kept on this device** lists them, to open again or delete.

**Practising.** The player (`src/js/keyshift.js`) mixes the parts live:

- **Speed**, from half to one and a quarter, with the pitch unchanged. Drum hits are played as they are, at their new
  times.
- **Loop.** Press **Loop** by a verse or chorus in the chart to go over its bars again and again, or **Loop from here…**
  while it plays, and again where it should end.
- **Click on the beat** and **Count in** follow the beat of the recording itself, at whatever speed it plays.
- **Follow along** shows the chords, with the words once they are added, moving with the song, in the key it plays in:
  the chord sounding now, the next one, and where in the bar it is. Press a line to play from there. **½×** and **2×**
  set the beat right when it is counted at the wrong pace.
- **Space** plays and pauses and the **left arrow** goes back five seconds, so a pedal that sends those keys works too.
- A song that was added to your library from its recording has **Practise with its recording** in its **More** menu.
- **Save this mix** makes a WAV file of what you hear: the volumes, the key, the speed, and the loop if one is set. A
  song without its voice, two semitones down, is a backing track.

**Another key.** The key changer moves every part except the drums up or down by semitones while the song plays; the
drums have no key and keep their own sound. A change of up to about three semitones sounds natural; bigger changes
sound more processed but are fine for practice.

**Fit it to your voice.** Chordfolio listens to the voice part for how high and low the tune goes
(`src/js/voice.js`). Choose your voice, or the lowest and highest notes you sing comfortably, and it suggests the
smallest key change that brings the tune into your range, singing an octave lower or higher where that fits better.
Your range is remembered on the device.

The part player needs the website: it does not run inside a Claude artifact.

## Files

- `index.html` is the whole app as served on the web, built from `src/`. `sw.js` keeps an offline copy;
  `manifest.webmanifest` and the icons let a phone add it to the home screen.
- `src/js/` holds the code as ES modules: `music.js` (keys, chords, transposing), `chordpro.js` (reading and
  writing ChordPro and chords-over-words text), `importtext.js`, `webimport.js` (reading search and song pages),
  `relay.js` (fetching them), `share.js`, `sync.js`, `vault.js` and `schnorr.js` (the shared library: joining,
  keeping in step, encrypting, signing); for songs from recordings, `recording.js` and `sound.js` (reading and
  preparing the sound), `runtime.js` (fetching, checking and keeping the networks), `ears.js`, `beats.js` and
  `chordnet.js` (beat, chords, key), `hear.js` (the simpler listening), `words.js` and `lineup.js` (the words, heard or
  given), `hearchart.js` (the chart); for the part player, `parts.js` (splitting), `keyshift.js` (key, speed, loops,
  click, mixing), `voice.js` (the tune's range) and `partstore.js` (keeping split songs); `theme.js` (light and dark),
  `search.js`, `library.js` (the starter songs and sample sets), `store.js` (saving), `diagrams.js`, `render.js`, and
  `views/` for each screen. `src/app.css` is the stylesheet and `src/page.html` the page around them.
- `models/` holds the neural networks that come with the page; `models/README.md` says where each is from, under what
  licence, and how it was made ready with the scripts in `tools/`.
- `relay/worker.js` is the relay described above. It is not part of the page; it is copied into Cloudflare.
- `test/fixtures.mjs` holds made-up search and song pages in the shape the real sites use, for the tests.
  `test/fakerelay.mjs` is a stand-in for a public store, so the tests never touch a real one.
  `test/synth.mjs` plays a made-up band, so the hearing can be tested on sound whose chords are known.
  `test/standins.mjs` stands in for the neural networks in the walk-through, so the real ones are never fetched there.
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
a desktop and a phone and as an artifact, and saves screenshots to the folder if one is given. It takes about four
minutes; with `SMOKE_PART=1/4` to `4/4` set, four of them can share the work at the same time. Commit the rebuilt
`index.html`, `sw.js` and `manifest.webmanifest` with any change to `src/`.
