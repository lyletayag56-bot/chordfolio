// Keeps a shared library in step between devices. Each song and set is one sealed item (see vault.js) held by
// several public stores; a store keeps only the newest item under each label. Every device holds the whole
// library itself, sends its changes to every store it can reach, and takes whatever is newer than its own.
// A store that lost something is filled in again by the next device that connects.
import { seal, unseal, labelOf, KIND, KINDS } from './vault.js';

// Public stores that took and returned sealed items when tested. Any of them may be away at times.
export const STORES = ['wss://nos.lol', 'wss://relay.snort.social', 'wss://relay.nostr.net', 'wss://relay.damus.io'];

const PAGE = 500;
const BACKOFF = [2000, 5000, 15000, 30000, 60000];
const keyOf = (kind, id) => kind + '\n' + id;

// records: { songs: Map(id -> rec), sets: Map(id -> rec), meta: Map(id -> rec) }, rec = { t, d, dirty?, seen?, tooLarge? }.
// The caller owns the maps and saves them when save() is called.
export function createSync({ vault, records, onRemote = () => {}, onProblem = () => {}, onState = () => {}, save = () => {}, stores = STORES, connect = url => new WebSocket(url), now = () => Date.now(), pageSize = PAGE, pace = 60, echo = 1500 }) {
  const links = stores.map(url => ({ url, ws: null, open: false, caught: false, failed: false, have: new Map(), want: new Set(), sent: new Map(), again: new Map(), tries: 0, timer: null, pumping: false, page: null, refused: '' }));
  const labels = new Map();
  const sealed = new Map();
  let running = false;
  let flushTimer = null;
  let healTimer = null;
  let lastSync = 0;
  const watchers = new Set();

  async function label(kind, id) {
    const key = keyOf(kind, id);
    if (!labels.has(key)) labels.set(key, await labelOf(vault, kind, id));
    return labels.get(key);
  }
  const rec = key => { const [kind, id] = key.split('\n'); return records[kind] && records[kind].get(id); };

  function state() {
    let pending = 0;
    for (const kind of KINDS) for (const r of records[kind].values()) if (r.dirty) pending++;
    const caught = links.filter(l => l.open && l.caught);
    const waiting = caught.length ? Math.min(...caught.map(l => l.want.size + l.sent.size)) : 0;
    return {
      stores: links.length,
      open: links.filter(l => l.open).length,
      caught: caught.length,
      offline: links.every(l => l.failed && !l.open), // every store has been tried and none answered
      pending: pending + waiting,
      synced: caught.length > 0 && pending === 0 && waiting === 0,
      lastSync,
      refused: links.map(l => l.refused).find(Boolean) || '',
    };
  }
  function changed() {
    const st = state();
    if (st.synced) lastSync = now();
    onState(state());
    for (const watch of [...watchers]) watch();
  }

  // --- sending ---------------------------------------------------------------------------

  async function eventFor(key) {
    const r = rec(key);
    if (!r || r.tooLarge) return null;
    const hit = sealed.get(key);
    if (hit && hit.t === r.t) return hit.event;
    const [kind, id] = key.split('\n');
    try {
      const event = await seal(vault, { k: kind, id, t: r.t, d: r.d });
      sealed.set(key, { t: r.t, event });
      return event;
    } catch (e) {
      if (e && e.code === 'too_large') { r.tooLarge = true; onProblem(kind, id, 'too_large'); }
      return null;
    }
  }

  async function pump(link) {
    if (link.pumping) return;
    link.pumping = true;
    try {
      while (running && link.open && link.caught && link.want.size) {
        const key = link.want.values().next().value;
        link.want.delete(key);
        const r = rec(key);
        if (!r || r.dirty) continue; // a dirty record is sent once it has its time
        const [kind, id] = key.split('\n');
        if ((link.have.get(await label(kind, id)) || 0) >= r.t) continue;
        const event = await eventFor(key);
        if (!event || !link.open) continue;
        link.sent.set(event.id, { key, t: r.t });
        try { link.ws.send(JSON.stringify(['EVENT', event])); } catch { link.sent.delete(event.id); link.want.add(key); break; }
        if (pace) await new Promise(r2 => setTimeout(r2, pace));
      }
    } finally {
      link.pumping = false;
      changed();
    }
  }

  function offer(key, only) {
    for (const link of links) {
      if (only && link !== only) continue;
      link.want.add(key);
      pump(link);
    }
  }

  // Everything this device holds that a store lacks, or holds an older copy of.
  async function heal(link) {
    for (const kind of KINDS) {
      for (const [id, r] of records[kind]) {
        if (r.dirty || r.tooLarge) continue;
        if ((link.have.get(await label(kind, id)) || 0) < r.t) link.want.add(keyOf(kind, id));
      }
    }
    pump(link);
  }

  function flush() {
    flushTimer = null;
    let any = false;
    for (const kind of KINDS) {
      for (const [id, r] of records[kind]) {
        if (!r.dirty) continue;
        // a second later than anything seen for this item, so every store takes it as the newest
        r.t = Math.max(now(), (r.t || 0) + 1000, (r.seen || 0) + 1000);
        delete r.dirty;
        delete r.seen;
        delete r.tooLarge;
        any = true;
        offer(keyOf(kind, id));
      }
    }
    if (any) save();
    changed();
  }

  // The caller has changed a record and marked it dirty.
  function touch() {
    if (!running) return;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 400);
    changed();
  }

  // --- receiving -------------------------------------------------------------------------

  async function take(link, event) {
    const r = await unseal(vault, event);
    if (!r) return;
    const lab = event.tags.find(t => t[0] === 'd')[1];
    if ((link.have.get(lab) || 0) < r.t) link.have.set(lab, r.t);
    const mine = records[r.k].get(r.id);
    if (mine && mine.dirty) { mine.seen = Math.max(mine.seen || 0, r.t); return; }
    if (!mine || r.t > mine.t) {
      records[r.k].set(r.id, { t: r.t, d: r.d });
      sealed.set(keyOf(r.k, r.id), { t: r.t, event });
      save();
      onRemote(r.k, r.id, r.d);
      // pass it on to any store that has not got it; a moment later, as it is probably on its way there already
      const key = keyOf(r.k, r.id);
      setTimeout(() => { if (running) offer(key); }, echo);
    } else if (r.t < mine.t && link.caught) {
      offer(keyOf(r.k, r.id), link);
    }
  }

  function ask(link, until) {
    const filter = { kinds: [KIND], authors: [vault.pub], limit: pageSize };
    if (until) filter.until = until;
    link.page = { id: until ? 'more' : 'all', count: 0, oldest: Infinity, until: until || 0 };
    link.ws.send(JSON.stringify(['REQ', link.page.id, filter]));
  }

  function onMessage(link, data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!Array.isArray(m)) return;
    if (m[0] === 'EVENT' && m[2]) {
      if (link.page && m[1] === link.page.id) { link.page.count++; link.page.oldest = Math.min(link.page.oldest, Number(m[2].created_at) || 0); }
      link.work = (link.work || Promise.resolve()).then(() => take(link, m[2])).catch(() => {});
    } else if (m[0] === 'EOSE') {
      const page = link.page;
      if (!page || m[1] !== page.id) return;
      link.page = null;
      // a full page may mean there is more; ask for what is older, unless that would ask the same thing again
      if (page.count >= pageSize && page.oldest !== page.until) { ask(link, page.oldest); return; }
      if (page.id === 'more') { try { link.ws.send(JSON.stringify(['CLOSE', 'more'])); } catch { /* closing anyway */ } }
      (link.work || Promise.resolve()).then(() => { link.caught = true; link.tries = 0; changed(); return heal(link); });
    } else if (m[0] === 'OK') {
      const s = link.sent.get(m[1]);
      if (!s) return;
      link.sent.delete(m[1]);
      const [kind, id] = s.key.split('\n');
      if (m[2]) {
        label(kind, id).then(lab => { if ((link.have.get(lab) || 0) < s.t) link.have.set(lab, s.t); changed(); });
        link.again.delete(s.key);
        link.refused = '';
      } else if (/rate|slow|busy|try again/i.test(String(m[3])) && (link.again.get(s.key) || 0) < 5) {
        const n = (link.again.get(s.key) || 0) + 1;
        link.again.set(s.key, n);
        setTimeout(() => { if (running && link.open) { link.want.add(s.key); pump(link); } }, 4000 * n);
      } else {
        link.refused = String(m[3] || 'refused').slice(0, 160);
      }
      changed();
    } else if (m[0] === 'CLOSED' && link.page && m[1] === link.page.id) {
      link.failed = true;
      changed();
    }
  }

  // --- connections -----------------------------------------------------------------------

  function open(link) {
    if (!running || link.ws) return;
    clearTimeout(link.timer);
    let ws;
    try { ws = connect(link.url); } catch { link.failed = true; retry(link); changed(); return; }
    link.ws = ws;
    const giveUp = setTimeout(() => { if (!link.open) { try { ws.close(); } catch { /* gone */ } dropped(link, ws); } }, 12000);
    ws.onopen = () => { clearTimeout(giveUp); if (link.ws !== ws) return; link.open = true; link.failed = false; ask(link); changed(); };
    ws.onmessage = e => { if (link.ws === ws) onMessage(link, e.data); };
    ws.onclose = () => { clearTimeout(giveUp); dropped(link, ws); };
    ws.onerror = () => { /* a close follows */ };
  }

  function dropped(link, ws) {
    if (link.ws !== ws) return;
    link.ws = null;
    link.open = false;
    link.caught = false;
    link.failed = true;
    link.page = null;
    for (const s of link.sent.values()) link.want.add(s.key);
    link.sent.clear();
    retry(link);
    changed();
  }

  function retry(link) {
    if (!running) return;
    clearTimeout(link.timer);
    link.timer = setTimeout(() => open(link), BACKOFF[Math.min(link.tries++, BACKOFF.length - 1)]);
  }

  function wake() {
    if (!running) return;
    for (const link of links) if (!link.ws) { link.tries = 0; open(link); }
  }
  const onVisible = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') wake(); };

  return {
    start() {
      if (running) return;
      running = true;
      for (const link of links) open(link);
      flush();
      healTimer = setInterval(() => { for (const link of links) if (link.open && link.caught) heal(link); }, 120000);
      if (typeof window !== 'undefined') {
        window.addEventListener('online', wake);
        document.addEventListener('visibilitychange', onVisible);
      }
    },
    stop() {
      running = false;
      clearTimeout(flushTimer);
      clearInterval(healTimer);
      for (const link of links) {
        clearTimeout(link.timer);
        const ws = link.ws;
        link.ws = null;
        link.open = false;
        link.caught = false;
        if (ws) { try { ws.close(); } catch { /* gone */ } }
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', wake);
        document.removeEventListener('visibilitychange', onVisible);
      }
    },
    touch,
    state,
    // Resolves once every store has either sent all it holds or could not be reached; or a little after the
    // first store has, so one slow store does not hold everything up; or after ms.
    settle(ms = 15000, grace = 4000) {
      return new Promise(done => {
        let graceTimer = null;
        const timer = setTimeout(finish, ms);
        function finish() {
          clearTimeout(timer);
          clearTimeout(graceTimer);
          watchers.delete(watch);
          done(state());
        }
        function watch() {
          if (links.every(l => l.caught || l.failed)) finish();
          else if (!graceTimer && links.some(l => l.caught)) graceTimer = setTimeout(finish, grace);
        }
        watchers.add(watch);
        watch();
      });
    },
  };
}
