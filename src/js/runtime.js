// The files the listening and the splitting run on: ONNX Runtime Web, which runs neural networks in a browser, and
// the networks themselves. Each is pinned by its size and SHA-256, checked before use, and kept by the browser once
// fetched, so that they are fetched once and then work with no connection.
const DIST = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';

// On the processor, which every browser can do; and on the graphics chip (WebGPU), several times faster where there is one.
export const RUNTIME = Object.freeze({
  wasm: Object.freeze({
    main: { url: DIST + 'ort.wasm.min.mjs', bytes: 53725, sha256: 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234' },
    glue: { url: DIST + 'ort-wasm-simd-threaded.mjs', bytes: 24738, sha256: '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3' },
    wasm: { url: DIST + 'ort-wasm-simd-threaded.wasm', bytes: 14848852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' },
  }),
  webgpu: Object.freeze({
    main: { url: DIST + 'ort.webgpu.min.mjs', bytes: 70742, sha256: '329cd956772397a1aedd668e911195d39afefb182f6fc14aafa4f08ac8d8f379' },
    glue: { url: DIST + 'ort-wasm-simd-threaded.asyncify.mjs', bytes: 53457, sha256: '59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302' },
    wasm: { url: DIST + 'ort-wasm-simd-threaded.asyncify.wasm', bytes: 28747738, sha256: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec' },
  }),
});
export const CACHE = 'chordfolio models';

// Threads need a page the browser keeps apart from other sites (see the service worker); a core is left free.
export const threads = () => (typeof self !== 'undefined' && self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1);

// These two also run inside workers, as text: they may use only each other.

// The bytes of a pinned file: from the browser's cache when they are there and whole, else fetched (telling
// onLoading how much has come) and kept. Either way they are checked against the size and hash they should have.
export async function fileBytes(file, cacheName, onLoading = () => {}) {
  const whole = async bytes => {
    if (bytes.length !== file.bytes) return false;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') === file.sha256;
  };
  let cache = null;
  try { cache = await caches.open(cacheName); } catch { cache = null; }
  if (cache) {
    const hit = await cache.match(file.url).catch(() => null);
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      if (await whole(bytes)) { onLoading(bytes.length); return bytes; }
      await cache.delete(file.url).catch(() => {});
    }
  }
  const res = await fetch(file.url);
  if (!res.ok) throw new Error(`A file it needs could not be fetched (HTTP ${res.status}).`);
  const bytes = new Uint8Array(file.bytes), reader = res.body.getReader();
  let got = 0, told = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > bytes.length) throw new Error('A file it needs is not the size it should be.');
    bytes.set(value, got);
    got += value.length;
    if (got - told >= 1 << 18 || got === bytes.length) { told = got; onLoading(got); } // every 256 KB
  }
  if (got !== bytes.length || !(await whole(bytes))) throw new Error('A file it needs did not arrive whole.');
  if (cache) await cache.put(file.url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return bytes;
}

// In a worker: the runtime itself, started from the kept files. onLoading(bytes so far).
export async function startRuntime(files, cacheName, threadCount, onLoading = () => {}) {
  const had = { main: 0, glue: 0, wasm: 0 };
  const part = name => fileBytes(files[name], cacheName, n => { had[name] = n; onLoading(had.main + had.glue + had.wasm); });
  const [main, glue, wasm] = await Promise.all([part('main'), part('glue'), part('wasm')]);
  const script = bytes => URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  const ort = await import(script(main));
  ort.env.wasm.wasmPaths = { mjs: script(glue) };
  ort.env.wasm.wasmBinary = wasm.buffer;
  ort.env.wasm.numThreads = threadCount;
  ort.env.logLevel = 'error';
  return ort;
}

export const sizeOf = files => files.reduce((s, f) => s + f.bytes, 0);
export const runtimeFiles = backend => Object.values(RUNTIME[backend]);

// Whether all of these files are kept already, so that the page can say what is still to fetch.
export async function filesKept(files) {
  try {
    const cache = await caches.open(CACHE);
    const hits = await Promise.all(files.map(f => cache.match(f.url)));
    return hits.every(Boolean);
  } catch { return false; }
}
