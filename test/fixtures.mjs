// Stand-ins for chord pages on the web, made from a public-domain song, in the shapes the importer reads:
// Ultimate Guitar's pages (data in a js-store element) and a plain page with its chart in a <pre>.
const attr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const storePage = data => `<!doctype html><html><head><title>x</title></head><body><div class="js-store" data-content="${attr(JSON.stringify({ store: { page: { data } } }))}"></div></body></html>`;

export const TAB_URL = 'https://tabs.ultimate-guitar.com/tab/misc-traditional/red-river-valley-chords-1001';
export const UKE_URL = 'https://tabs.ultimate-guitar.com/tab/misc-traditional/red-river-valley-ukulele-chords-1003';

export const searchPage = storePage({
  results: [
    { song_name: 'Red River Valley', artist_name: 'Misc Traditional', marketing_type: 'official', tab_url: 'https://www.ultimate-guitar.com/pro/?tab_id=1' },
    { song_name: 'Red River Valley', artist_name: 'Misc Traditional', type: 'Pro', version: 1, votes: 9, rating: 4.1, tab_url: 'https://tabs.ultimate-guitar.com/tab/misc-traditional/red-river-valley-guitar-pro-1000' },
    { song_name: 'Red River Valley', artist_name: 'Misc Traditional', type: 'Ukulele Chords', version: 1, votes: 12, rating: 4.6, tab_url: UKE_URL, tonality_name: 'C' },
    { song_name: 'Red River Valley', artist_name: 'Misc Traditional', type: 'Chords', version: 1, votes: 40, rating: 4.5, tab_url: 'https://tabs.ultimate-guitar.com/tab/misc-traditional/red-river-valley-chords-1002', tonality_name: '' },
    { song_name: 'Red River Valley', artist_name: 'Misc Traditional', type: 'Chords', version: 2, votes: 310, rating: 4.82, tab_url: TAB_URL, tonality_name: 'E' },
    { song_name: 'Red River Valley', artist_name: 'The Valley Band', type: 'Chords', version: 1, votes: 3, rating: 5, tab_url: 'https://tabs.ultimate-guitar.com/tab/the-valley-band/red-river-valley-chords-1004', tonality_name: 'G' },
  ],
});

// Played in D shapes with a capo on 2, as such pages write it: the song sounds in E.
export const tabPage = storePage({
  tab: { song_name: 'Red River Valley', artist_name: 'Misc Traditional', type: 'Chords', tonality_name: 'E', tab_url: TAB_URL },
  tab_view: {
    meta: { tonality: 'E', capo: 2 },
    wiki_tab: {
      content: '[Verse 1]\r\n[tab]     [ch]D[/ch]                  [ch]A7[/ch]       [ch]D[/ch]\r\nFrom this valley they say you are going,[/tab]\r\n[tab]        [ch]D[/ch]                           [ch]A7[/ch]\r\nWe will miss your bright eyes and sweet smile[/tab]\r\n\r\n[Chorus]\r\n[tab]     [ch]D[/ch]                   [ch]G[/ch]\r\nCome and sit by my side if you love me[/tab]\r\n',
    },
  },
});

export const prePage = `<!doctype html><html><head><title>Oh! Susanna Chords by Stephen Foster | Some Chord Site</title></head>
<body><nav>Home &middot; Songs</nav><pre>short</pre>
<pre>[Verse 1]
  <b>G</b>                              <b>D7</b>
I came from Alabama with my banjo on my knee
  <b>G</b>                         <b>D7</b>        <b>G</b>
I&#39;m going to Louisiana, my true love for to see
</pre><p>Comments</p></body></html>`;

export const noChartPage = '<!doctype html><html><head><title>About us</title></head><body><p>Nothing to play here.</p><pre>const x = 1;</pre></body></html>';

// What a relay answers for a page address.
export function pageFor(url) {
  if (/ultimate-guitar\.com\/search\.php/.test(url)) return searchPage;
  if (/tabs\.ultimate-guitar\.com/.test(url)) return tabPage;
  if (/nochart/.test(url)) return noChartPage;
  return prePage;
}
