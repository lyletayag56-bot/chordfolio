// Two devices keeping one shared library in step through stand-in stores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveKeys, openVault, seal, unseal } from '../src/js/vault.js';
import { createSync } from '../src/js/sync.js';
import { FakeRelay } from './fakerelay.mjs';

const ROUNDS = 1000; // the real number is slow on purpose
const keysFor = (name, pw) => deriveKeys(name, pw, ROUNDS);
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await wait(15); }
  assert.fail('timed out waiting');
}

async function device(keys, relays, extra = {}) {
  const vault = await openVault(keys);
  const records = { songs: new Map(), sets: new Map(), meta: new Map() };
  const heard = [];
  const urls = relays.map((r, i) => 'wss://store-' + i);
  const sync = createSync({ vault, records, stores: urls, connect: url => relays[urls.indexOf(url)].socket(), onRemote: (k, id, d) => heard.push([k, id, d]), pace: 0, echo: 40, every: 0, ...extra });
  const write = (kind, id, d) => {
    const r = records[kind].get(id) || { t: 0 };
    r.d = d; r.dirty = true;
    records[kind].set(id, r);
    sync.touch();
  };
  return { sync, records, heard, write };
}

test('keys: the same name and password give the same keys; a different password does not', async () => {
  const a = await keysFor('Sunday Band', 'correct horse battery');
  const b = await keysFor('  sunday   band ', 'correct horse battery');
  const c = await keysFor('Sunday Band', 'correct horse batterx');
  assert.equal(a.pub, b.pub);
  assert.equal(a.seal, b.seal);
  assert.notEqual(a.pub, c.pub);
  assert.notEqual(a.seal, c.seal);
  assert.match(a.pub, /^[0-9a-f]{64}$/);
});

test('sealing: only the library\'s keys open an item, and nothing readable is sent', async () => {
  const v = await openVault(await keysFor('Band', 'password one'));
  const other = await openVault(await keysFor('Band', 'password two'));
  const rec = { k: 'songs', id: 'amazing-grace-x1', t: 1700000000123, d: { id: 'amazing-grace-x1', title: 'Amazing Grace', content: '[G]Amazing grace' } };
  const e = await seal(v, rec);
  const sent = JSON.stringify(e);
  assert.ok(!/amazing|grace/i.test(sent), 'title, words and id stay out of what is sent');
  assert.equal(e.created_at, 1700000000);
  assert.deepEqual(await unseal(v, e), rec);
  assert.equal(await unseal(other, e), null);
  assert.equal(await unseal(v, { ...e, content: e.content.slice(0, -8) + 'AAAAAAA=' }), null);
  // an item moved under another label is not accepted
  const e2 = await seal(v, { ...rec, id: 'other' });
  assert.equal(await unseal(v, { ...e, tags: e2.tags }), null);
});

test('a change on one device reaches the other, and a removal too', async () => {
  const relays = [new FakeRelay(), new FakeRelay()];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  const b = await device(keys, relays);
  a.sync.start(); b.sync.start();
  await a.sync.settle(2000, 100); await b.sync.settle(2000, 100);

  a.write('songs', 's1', { id: 's1', title: 'One' });
  await until(() => b.records.songs.has('s1'));
  assert.equal(b.records.songs.get('s1').d.title, 'One');
  assert.deepEqual(b.heard.at(-1), ['songs', 's1', { id: 's1', title: 'One' }]);
  await until(() => a.sync.state().synced);

  b.write('songs', 's1', { id: 's1', title: 'One, edited' });
  await until(() => a.records.songs.get('s1').d.title === 'One, edited');

  a.write('songs', 's1', null);
  await until(() => b.records.songs.get('s1').d === null);
  assert.deepEqual(b.heard.at(-1), ['songs', 's1', null]);
  // both stores hold one item for the song: its removal
  assert.equal(relays[0].items.size, 1);
  assert.equal(relays[1].items.size, 1);
  a.sync.stop(); b.sync.stop();
});

test('a device that was away catches up, and the newest change wins', async () => {
  const relays = [new FakeRelay()];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  a.sync.start();
  a.write('songs', 's1', { id: 's1', title: 'From A' });
  a.write('sets', 'set1', { id: 'set1', name: 'Sunday', items: [] });
  await until(() => a.sync.state().synced && relays[0].items.size === 2);

  // B changed the same song while offline, earlier than A did
  const b = await device(keys, relays);
  b.records.songs.set('s1', { t: a.records.songs.get('s1').t - 5000, d: { id: 's1', title: 'From B, older' } });
  b.records.songs.set('s2', { t: 0, d: { id: 's2', title: 'Only on B' }, dirty: true });
  b.sync.start();
  await until(() => b.sync.state().synced);
  assert.equal(b.records.songs.get('s1').d.title, 'From A');
  assert.equal(b.records.sets.get('set1').d.name, 'Sunday');
  await until(() => a.records.songs.has('s2'));
  assert.equal(a.records.songs.get('s2').d.title, 'Only on B');
  a.sync.stop(); b.sync.stop();
});

test('a change made while a newer one was on its way still wins, once', async () => {
  const relays = [new FakeRelay()];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  a.sync.start();
  a.write('songs', 's1', { id: 's1', title: 'v1' });
  await until(() => a.sync.state().synced);
  // B holds a far newer stamp for the song than A's clock would give
  const b = await device(keys, relays, { now: () => Date.now() + 60000 });
  b.sync.start();
  await until(() => b.records.songs.has('s1'));
  b.write('songs', 's1', { id: 's1', title: 'v2 from the future' });
  await until(() => a.records.songs.get('s1').d.title === 'v2 from the future');
  a.write('songs', 's1', { id: 's1', title: 'v3 from A' });
  await until(() => b.records.songs.get('s1').d.title === 'v3 from A');
  assert.ok(a.records.songs.get('s1').t > Date.now() + 50000, 'A stamped its change after the one it had seen');
  a.sync.stop(); b.sync.stop();
});

test('a store that lost everything is filled in again', async () => {
  const relays = [new FakeRelay(), new FakeRelay()];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  a.sync.start();
  for (let i = 0; i < 6; i++) a.write('songs', 's' + i, { id: 's' + i, title: 'Song ' + i });
  await until(() => relays[0].items.size === 6 && relays[1].items.size === 6);
  a.sync.stop();
  relays[1].items.clear();
  const b = await device(keys, relays);
  b.sync.start();
  await until(() => relays[1].items.size === 6);
  assert.equal(b.records.songs.size, 6);
  b.sync.stop();
});

test('one store being down does not stop the others', async () => {
  const relays = [new FakeRelay(), new FakeRelay()];
  relays[0].down = true;
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  const b = await device(keys, relays);
  a.sync.start(); b.sync.start();
  a.write('songs', 's1', { id: 's1', title: 'One' });
  await until(() => b.records.songs.has('s1'));
  const st = await a.sync.settle(2000, 50);
  assert.equal(st.caught, 1);
  assert.equal(st.stores, 2);
  a.sync.stop(); b.sync.stop();
});

test('a library larger than one page of answers arrives whole', async () => {
  const relays = [new FakeRelay({ maxLimit: 4 })];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays, { pageSize: 4 });
  // spread over several seconds, as paging goes by time
  let t = Date.now() - 60000;
  for (let i = 0; i < 11; i++) a.records.songs.set('s' + i, { t: (t += 1000), d: { id: 's' + i, title: 'Song ' + i } });
  a.sync.start();
  await until(() => relays[0].items.size === 11);
  const b = await device(keys, relays, { pageSize: 4 });
  b.sync.start();
  await until(() => b.records.songs.size === 11);
  a.sync.stop(); b.sync.stop();
});

test('a store that gives fewer answers than asked for still gives up the whole library', async () => {
  // one real store answers with 100 items at most, whatever is asked
  const relays = [new FakeRelay({ maxLimit: 20 })];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  let t = Date.now() - 600000;
  for (let i = 0; i < 75; i++) a.records.songs.set('s' + i, { t: (t += 1000), d: { id: 's' + i, title: 'Song ' + i } });
  a.sync.start();
  await until(() => relays[0].items.size === 75);
  const b = await device(keys, relays);
  b.sync.start();
  await until(() => b.records.songs.size === 75);
  // and having seen all the store holds, a device does not send it all back again
  const before = relays[0].accepted;
  await wait(150);
  assert.equal(relays[0].accepted, before);
  a.sync.stop(); b.sync.stop();
});

test('many songs brought in at once can all be fetched again', async () => {
  const relays = [new FakeRelay({ maxLimit: 20 })];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  a.sync.start();
  for (let i = 0; i < 90; i++) a.write('songs', 's' + i, { id: 's' + i, title: 'Song ' + i });
  await until(() => relays[0].items.size === 90);
  // no second holds more than a store will give in one answer
  const perSecond = new Map();
  for (const e of relays[0].items.values()) perSecond.set(e.created_at, (perSecond.get(e.created_at) || 0) + 1);
  assert.ok(Math.max(...perSecond.values()) <= 20, `at most ${Math.max(...perSecond.values())} a second`);
  assert.ok(Math.max(...perSecond.keys()) <= Math.floor(Date.now() / 1000), 'none dated in the future');
  const b = await device(keys, relays);
  b.sync.start();
  await until(() => b.records.songs.size === 90);
  a.sync.stop(); b.sync.stop();
});

test('a song a set needs is asked for by name', async () => {
  // twelve songs dated in one second, in a store that answers with five at most: going back through time
  // can never reach the other seven
  const relays = [new FakeRelay({ maxLimit: 5 })];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  const t = Date.now() - 600000;
  for (let i = 0; i < 12; i++) a.records.songs.set('s' + i, { t, d: { id: 's' + i, title: 'Song ' + i } });
  a.sync.start();
  await until(() => relays[0].items.size === 12);
  a.sync.stop();
  const b = await device(keys, relays, { nameSize: 5 });
  b.sync.start();
  await until(() => b.sync.state().caught === 1);
  await wait(60);
  const lacking = [...a.records.songs.keys()].filter(id => !b.records.songs.has(id));
  assert.equal(lacking.length, 7);
  for (const id of lacking) b.sync.need('songs', id);
  b.sync.need('songs', 'never-existed');
  await until(() => b.records.songs.size === 12);
  assert.deepEqual(b.heard.find(h => h[1] === lacking[0])[2], { id: lacking[0], title: 'Song ' + lacking[0].slice(1) });
  // asked once, not over and over
  const asks = () => relays[0].asked.filter(f => f['#d']).length;
  const n = asks();
  b.sync.need('songs', 'never-existed');
  b.sync.need('songs', lacking[0]);
  await wait(400);
  assert.equal(asks(), n);
  // a device that connects with the need already known asks as soon as it has caught up
  const c = await device(keys, relays);
  c.sync.start();
  c.sync.need('songs', lacking[0]);
  c.sync.need('songs', lacking[1]);
  await until(() => c.records.songs.has(lacking[0]) && c.records.songs.has(lacking[1]));
  b.sync.stop(); c.sync.stop();
});

test('with the wrong password there is nothing to find', async () => {
  const relays = [new FakeRelay()];
  const a = await device(await keysFor('Band', 'a good password'), relays);
  a.sync.start();
  a.write('songs', 's1', { id: 's1', title: 'One' });
  await until(() => relays[0].items.size === 1);
  const b = await device(await keysFor('Band', 'a wrong password'), relays);
  b.sync.start();
  const st = await b.sync.settle(2000, 50);
  assert.equal(st.caught, 1);
  assert.equal(b.records.songs.size, 0);
  a.sync.stop(); b.sync.stop();
});

test('a refusal from a store is reported', async () => {
  const relays = [new FakeRelay()];
  relays[0].refuse = 'blocked: not allowed';
  const a = await device(await keysFor('Band', 'a good password'), relays);
  a.sync.start();
  a.write('songs', 's1', { id: 's1', title: 'One' });
  await until(() => a.sync.state().refused);
  assert.match(a.sync.state().refused, /not allowed/);
  a.sync.stop();
});

test('a library\'s note about itself travels like its songs', async () => {
  const relays = [new FakeRelay()];
  const keys = await keysFor('Band', 'a good password');
  const a = await device(keys, relays);
  a.sync.start();
  a.write('meta', 'library', { id: 'library', name: 'Band' });
  await until(() => relays[0].items.size === 1);
  const b = await device(keys, relays);
  b.sync.start();
  await until(() => b.records.meta.has('library'));
  assert.equal(b.records.meta.get('library').d.name, 'Band');
  assert.equal(b.heard.length, 1);
  a.sync.stop(); b.sync.stop();
});

test('items go to a store a few at once, then at a steady rate', async () => {
  const relays = [new FakeRelay()];
  const a = await device(await keysFor('Band', 'a good password'), relays, { burst: 4, every: 60 });
  a.sync.start();
  await a.sync.settle(2000, 50);
  for (let i = 0; i < 12; i++) a.write('songs', 's' + i, { id: 's' + i, title: 'Song ' + i });
  await until(() => relays[0].items.size >= 4);
  await wait(60);
  assert.ok(relays[0].items.size <= 7, `not all at once (${relays[0].items.size} after a moment)`);
  await until(() => relays[0].items.size === 12);
  await until(() => a.sync.state().synced);
  a.sync.stop();
});

test('a store that silently drops what is over its limit gets everything in the end', async () => {
  const relays = [new FakeRelay()];
  relays[0].quota = 5;
  const minute = setInterval(() => { relays[0].taken = 0; }, 150);
  const a = await device(await keysFor('Band', 'a good password'), relays, { answer: 120, rest: 100 });
  a.sync.start();
  await a.sync.settle(2000, 50);
  for (let i = 0; i < 12; i++) a.write('songs', 's' + i, { id: 's' + i, title: 'Song ' + i });
  await until(() => relays[0].items.size === 5);
  assert.equal(a.sync.state().synced, false, 'not in step while items are unanswered');
  await until(() => relays[0].items.size === 12, 8000);
  await until(() => a.sync.state().synced);
  clearInterval(minute);
  a.sync.stop();
});

test('a store that says slow down is left alone for a while, then gets the rest', async () => {
  const relays = [new FakeRelay()];
  relays[0].quota = 5;
  relays[0].over = 'rate-limited: too many events from your IP (120/60s)';
  const a = await device(await keysFor('Band', 'a good password'), relays, { rest: 150 });
  a.sync.start();
  await a.sync.settle(2000, 50);
  for (let i = 0; i < 12; i++) a.write('songs', 's' + i, { id: 's' + i, title: 'Song ' + i });
  await until(() => relays[0].turnedAway > 0);
  await wait(100);
  const turnedAway = relays[0].turnedAway;
  assert.ok(turnedAway <= 7, `each item was refused once at most (${turnedAway})`);
  assert.equal(a.sync.state().refused, '', 'being asked to slow down is not a refusal');
  relays[0].taken = 0;
  relays[0].quota = Infinity;
  await until(() => relays[0].items.size === 12);
  assert.equal(relays[0].turnedAway, turnedAway, 'nothing more was sent while the store was left alone');
  await until(() => a.sync.state().synced);
  a.sync.stop();
});
