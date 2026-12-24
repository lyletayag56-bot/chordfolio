import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileBytes, filesKept, sizeOf, RUNTIME, CACHE } from '../src/js/runtime.js';
import { NETS } from '../src/js/ears.js';
import { MODEL } from '../src/js/parts.js';

const hash = b => createHash('sha256').update(b).digest('hex');
const good = Buffer.from('a network, or a part of the runtime\n'.repeat(20000)), url = 'https://example.org/net.onnx';
const file = { url, bytes: good.length, sha256: hash(good) };

// Stand-ins for the web and for the browser's cache.
function stand(served) {
  const kept = new Map(), asked = [];
  globalThis.fetch = async u => { asked.push(u); return served === null ? Promise.reject(new TypeError('no connection')) : new Response(served); };
  globalThis.caches = { open: async () => ({ match: async u => { const b = kept.get(u); return b && new Response(b); }, put: async (u, r) => { kept.set(u, Buffer.from(await r.arrayBuffer())); }, delete: async u => kept.delete(u) }) };
  return { kept, asked };
}

test('a file is fetched once, checked and kept', async () => {
  const web = stand(good), told = [];
  const bytes = await fileBytes(file, CACHE, n => told.push(n));
  assert.equal(hash(bytes), file.sha256);
  assert.equal(told[told.length - 1], good.length);
  assert.ok(told.every((n, i) => !i || n > told[i - 1]));
  assert.equal(await filesKept([file]), true);
  assert.equal(await filesKept([file, { ...file, url: url + '2' }]), false);
  globalThis.fetch = async () => { throw new TypeError('no connection'); }; // offline from here on
  assert.equal(hash(await fileBytes(file, CACHE)), file.sha256);
  assert.equal(web.asked.length, 1);
});

test('a file that is not the one it should be is refused', async () => {
  for (const [bad, why] of [[Buffer.concat([good, good]), /not the size/], [good.subarray(0, 5000), /did not arrive whole/], [Buffer.from(good).fill(7, 100, 101), /did not arrive whole/]]) {
    const web = stand(bad);
    await assert.rejects(fileBytes(file, CACHE), why);
    assert.equal(web.kept.size, 0, 'nor is it kept');
  }
  stand(null);
  await assert.rejects(fileBytes(file, CACHE), /no connection/);
  globalThis.fetch = async () => new Response('', { status: 404 });
  await assert.rejects(fileBytes(file, CACHE), /HTTP 404/);
});

test('a kept copy that has gone bad is fetched again', async () => {
  const web = stand(good);
  web.kept.set(url, Buffer.from('half of it'));
  assert.equal(hash(await fileBytes(file, CACHE)), file.sha256);
  assert.equal(web.asked.length, 1);
  assert.equal(hash(web.kept.get(url)), file.sha256);
});

test('the networks that come with the page are the ones pinned in the code', () => {
  const here = name => readFileSync(new URL(`../models/${name}`, import.meta.url));
  for (const f of [...Object.values(NETS), MODEL.graph]) {
    const b = here(f.url.split('/').pop());
    assert.equal(b.length, f.bytes, f.url);
    assert.equal(hash(b), f.sha256, f.url);
  }
  for (const set of Object.values(RUNTIME)) {
    assert.deepEqual(Object.keys(set), ['main', 'glue', 'wasm']);
    for (const f of Object.values(set)) { assert.match(f.url, /^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@1\.31\.1\/dist\//); assert.match(f.sha256, /^[0-9a-f]{64}$/); }
  }
  assert.ok(sizeOf(Object.values(NETS)) < 12e6);
});
