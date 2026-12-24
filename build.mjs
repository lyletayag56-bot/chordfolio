// Builds the app into single pages: the ES modules in src/js become one script (each module a function
// scope, run in dependency order), joined with the stylesheet into src/page.html.
//   index.html           the page as served on the open web (with its manifest, icons and offline cache)
//   sw.js                the offline cache for index.html, renamed on every change of the page
//   dist/artifact.html   the same app as one self-contained document, for publishing as a Claude artifact
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src');
const read = f => readFileSync(f, 'utf8');

const order = [];
const seen = new Set();
const modules = new Map();

function load(file) {
  if (seen.has(file)) return;
  seen.add(file);
  const code = read(file);
  const imports = [];
  const body = code.replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?[ \t]*$/gm, (m, names, spec) => {
    const target = resolve(dirname(file), spec);
    imports.push(target);
    const binds = names.split(',').map(n => n.trim()).filter(Boolean).map(n => {
      const [a, b] = n.split(/\s+as\s+/);
      return b ? `${a}: ${b}` : a;
    });
    return `const { ${binds.join(', ')} } = __m[${JSON.stringify(rel(target))}];`;
  });
  if (/^\s*import\s/m.test(body)) throw new Error(`${rel(file)}: unsupported import form`);
  const exports = [];
  const out = body.replace(/^export\s+(async\s+function\*?|function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm, (m, kind, name) => {
    exports.push(name);
    return `${kind} ${name}`;
  });
  if (/^\s*export\s/m.test(out)) throw new Error(`${rel(file)}: unsupported export form`);
  for (const dep of imports) load(dep);
  modules.set(file, { code: out, exports });
  order.push(file);
}
const rel = f => relative(src, f).replace(/\\/g, '/');

load(join(src, 'js', 'main.js'));

let js = "(() => {\n'use strict';\nconst __m = Object.create(null);\n";
for (const file of order) {
  const { code, exports } = modules.get(file);
  js += `\n// ---- ${rel(file)}\n__m[${JSON.stringify(rel(file))}] = (() => {\n${code.trim()}\nreturn { ${exports.join(', ')} };\n})();\n`;
}
js += '})();\n';
if (/<\/script|<!--/i.test(js)) throw new Error('the script holds a sequence that would end it early');

const css = read(join(src, 'app.css'));
const page = read(join(src, 'page.html'));
if (!page.includes('/*CSS*/') || !page.includes('/*JS*/') || !page.includes('<!--HEAD-->')) throw new Error('page.html placeholders missing');
const assemble = head => page.replace('<!--HEAD-->', head).replace('/*CSS*/', () => css.trim()).replace('/*JS*/', () => js.trim());

const DESC = 'Chord charts and set lists in the browser: search your songs, transpose, capo, chord diagrams, and play a set hands-free.';
const webHead = [
  `<meta name="description" content="${DESC}">`,
  '<meta name="theme-color" content="#9f1d1a">',
  '<link rel="manifest" href="manifest.webmanifest">',
  '<link rel="icon" type="image/svg+xml" href="icon.svg">',
  '<link rel="apple-touch-icon" href="icon-192.png">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="Chordfolio">',
  '<meta property="og:title" content="Chordfolio">',
  `<meta property="og:description" content="${DESC}">`,
].join('\n');

const web = assemble(webHead);
writeFileSync(join(root, 'index.html'), web);

const version = createHash('sha256').update(web).digest('hex').slice(0, 10);
const sw = `// Offline copy of Chordfolio. Pages and icons: network first, then the saved copy; fonts: the saved copy first.
// A page opened with ?parts is also kept apart from other sites (cross-origin isolation, which GitHub Pages cannot ask
// for itself), so that what listens to songs and splits them may run on several threads. The networks under models/ are
// kept by the page itself, once they are asked for (runtime.js).
const CACHE = 'chordfolio-${version}';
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
`;
writeFileSync(join(root, 'sw.js'), sw);

writeFileSync(join(root, 'manifest.webmanifest'), JSON.stringify({
  name: 'Chordfolio',
  short_name: 'Chordfolio',
  description: DESC,
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: '#ffffff',
  theme_color: '#9f1d1a',
  icons: [
    { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 1) + '\n');

// The artifact copy carries its icon inline and no links to files beside it.
const icon = read(join(root, 'icon.svg')).trim();
const artifactHead = `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">`;
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'artifact.html'), assemble(artifactHead));

console.log(`built index.html (${(web.length / 1024).toFixed(0)} KB, ${order.length} modules), sw.js ${version}, dist/artifact.html`);
