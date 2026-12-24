// Offline copy of Chordfolio. Pages and icons: network first, then the saved copy; fonts: the saved copy first.
// A page opened with ?parts is also kept apart from other sites (cross-origin isolation, which GitHub Pages cannot ask
// for itself), so that what listens to songs and splits them may run on several threads. The networks under models/ are
// kept by the page itself, once they are asked for (runtime.js).
const CACHE = 'chordfolio-d663b6a999';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('chordfolio-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
const isolated = res => {
  if (!res || !res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
};
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/models/')) return;
    const own = req.mode === 'navigate' && url.searchParams.has('parts') ? isolated : res => res;
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return own(res);
    }).catch(() => caches.match(req, { ignoreSearch: true })
      .then(hit => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
      .then(own)));
  } else if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/@huggingface/transformers@')) {
    // the speech library, one fixed version: kept with the models, so that words can be found with no connection
    e.respondWith(caches.open('chordfolio models').then(c => c.match(req.url).then(hit => hit || fetch(req).then(res => {
      if (res.ok) c.put(req.url, res.clone());
      return res;
    }))));
  } else if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy));
      return res;
    })));
  }
});
