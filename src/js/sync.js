// Keeps a shared library in step between devices. Each song and set is one sealed item (see vault.js) held by
// several public stores; a store keeps only the newest item under each label. Every device holds the whole
// library itself, sends its changes to every store it can reach, and takes whatever is newer than its own.
// A store that lost something is filled in again by the next device that connects.
import { seal, unseal, labelOf, KIND, KINDS } from './vault.js';

// Public stores that took and returned sealed items when tested. Any of them may be away at times.
export const STORES = ['wss://nos.lol', 'wss://relay.snort.social', 'wss://relay.nostr.net', 'wss://relay.damus.io'];

const PAGE = 500;
const PER_SECOND = 20; // new items dated in one second at most: fewer than any store gives in one answer
const BACKOFF = [2000, 5000, 15000, 30000, 60000];
// The stores take a limited number of items a minute from one network (100 at one, which says nothing and
// drops the rest; 120 at another, which refuses them; one bans a sender that keeps on). So a few go at once,
// the rest one a second, and a store that refuses or stays silent is left alone for a while.
const BURST = 30;
const EVERY = 1000;
const REST = 60000;
const ANSWER = 20000;
const keyOf = (kind, id) => kind + '\n' + id;

// records: { songs: Map(id -> rec), sets: Map(id -> rec), meta: Map(id -> rec) }, rec = { t, d, dirty?, seen?, tooLarge? }.
// The caller owns the maps and saves them when save() is called.
export function createSync({ vault, records, onRemote = () => {}, onProblem = () => {}, onState = () => {}, save = () => {}, stores = STORES, connect = url => new WebSocket(url), now = () => Date.now(), pageSize = PAGE, nameSize = 50, pace = 60, echo = 1500, burst = BURST, every = EVERY, rest = REST, answer = ANSWER }) {
  const links = stores.map(url => ({ url, ws: null, open: false, caught: false, failed: false, have: new Map(), want: new Set(), sent: new Map(), tokens: burst, tokenAt: Date.now(), restUntil: 0, rests: 0, pumpTimer: null, tries: 0, timer: null, pumping: false, page: null, refused: '' }));
  const labels = new Map();
  const sealed = new Map();
  let running = false;
  let flushTimer = null;
  let healTimer = null;
  let lateTimer = null;
  let lastSync = 0;
  const watchers = new Set();
  const needs = new Map(); // items asked for by name: key -> label
  let newNeeds = [];
  let needTimer = null;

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

  // How long this store has to be left alone before the next item may go to it.
  function holdFor(link) {
    const n = Date.now();
    if (link.restUntil > n) return link.restUntil - n;
    link.tokens = Math.min(burst, link.tokens + (every ? (n - link.tokenAt) / every : burst));
    link.tokenAt = n;
    return link.tokens >= 1 ? 0 : Math.ceil((1 - link.tokens) * every);
  }

  function pumpIn(link, ms) {
    clearTimeout(link.pumpTimer);
    link.pumpTimer = setTimeout(() => pump(link), ms);
  }

  // The store has had enough for now: nothing more goes to it for a while, longer each time in a row.
  function leaveAlone(link) {
    const n = Date.now();
    if (link.restUntil > n) return;
    link.rests = Math.min(link.rests + 1, 5);
    link.restUntil = n + rest * 2 ** (link.rests - 1);
    link.tokens = 0;
    link.tokenAt = link.restUntil;
    if (running && link.open) pumpIn(link, link.restUntil - n);
  }

  async function pump(link) {
    if (link.pumping) return;
    link.pumping = true;
    try {
      while (running && link.open && link.caught && link.want.size) {
        const hold = holdFor(link);
        if (hold > 0) { pumpIn(link, hold); break; }
        const key = link.want.values().next().value;
        link.want.delete(key);
        const r = rec(key);
        if (!r || r.dirty) continue; // a dirty record is sent once it has its time
        const [kind, id] = key.split('\n');
        if ((link.have.get(await label(kind, id)) || 0) >= r.t) continue;
        const event = await eventFor(key);
        if (!event || !link.open) continue;
        link.tokens -= 1;
        link.sent.set(event.id, { key, t: r.t, at: Date.now() });
        try { link.ws.send(JSON.stringify(['EVENT', event])); } catch { link.sent.delete(event.id); link.want.add(key); break; }
        if (pace) await new Promise(r2 => setTimeout(r2, pace));
      }
    } finally {
      link.pumping = false;
      changed();
    }
  }

  // An item a store never answered for was most likely dropped: it goes again later.
  function late() {
    const n = Date.now();
    for (const link of links) {
      if (!link.open) continue;
      let any = false;
      for (const [id, s] of link.sent) {
        if (n - s.at < answer) continue;
        link.sent.delete(id);
        link.want.add(s.key);
        any = true;
      }
      if (any) { leaveAlone(link); changed(); }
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
    let fresh = 0;
    for (const kind of KINDS) {
      for (const [id, r] of records[kind]) {
        if (!r.dirty) continue;
        const first = !r.t && !r.seen;
        // a second later than anything seen for this item, so every store takes it as the newest
        r.t = Math.max(now(), (r.t || 0) + 1000, (r.seen || 0) + 1000);
        // Stores hand items back by the second they are dated, a limited number at a time. Hundreds dated in
        // one second could never all be fetched again, so a batch of new ones is spread over the seconds before.
        if (first) r.t -= 1000 * Math.floor(fresh++ / PER_SECOND);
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
      needs.delete(keyOf(r.k, r.id));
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
    if (until) filter.until = until; else link.most = 0;
    link.page = { id: until ? 'more' : 'all', count: 0, oldest: Infinity, until: until || Infinity };
    link.ws.send(JSON.stringify(['REQ', link.page.id, filter]));
  }

  // Items a store may hold that its answers so far did not include, asked for by their labels.
  function askFor(link, labels) {
    const list = labels.filter(Boolean);
    // a few at a time, well within what a store gives in one answer
    for (let i = 0; i < list.length; i += nameSize) {
      try { link.ws.send(JSON.stringify(['REQ', 'need' + (link.asks = (link.asks || 0) + 1), { kinds: [KIND], authors: [vault.pub], '#d': list.slice(i, i + nameSize) }])); } catch { return; }
    }
  }

  // The caller refers to an item this device does not hold (a set lists a song that never arrived).
  async function need(kind, id) {
    const key = keyOf(kind, id);
    if (!running || !records[kind] || records[kind].has(id) || needs.has(key)) return;
    needs.set(key, '');
    const lab = await label(kind, id);
    if (!needs.has(key)) return;
    needs.set(key, lab);
    newNeeds.push(lab);
    clearTimeout(needTimer);
    needTimer = setTimeout(() => {
      const labels = newNeeds;
      newNeeds = [];
      for (const link of links) if (link.open && link.caught) askFor(link, labels);
    }, 150);
  }

  function onMessage(link, data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!Array.isArray(m)) return;
    if (m[0] === 'EVENT' && m[2]) {
      if (link.page && m[1] === link.page.id) { link.page.count++; link.page.oldest = Math.min(link.page.oldest, Number(m[2].created_at) || 0); }
      link.work = (link.work || Promise.resolve()).then(() => take(link, m[2])).catch(() => {});
    } else if (m[0] === 'EOSE') {
      if (typeof m[1] === 'string' && m[1].startsWith('need')) { try { link.ws.send(JSON.stringify(['CLOSE', m[1]])); } catch { /* closing anyway */ } return; }
      const page = link.page;
      if (!page || m[1] !== page.id) return;
      link.page = null;
      // A store gives a limited number of items in one answer, and not always as many as were asked for, so
      // an answer that is not empty never means "that is all". Ask on for what is older until nothing comes.
      const most = link.most || 0;
      link.most = Math.max(most, page.count);
      let next = 0;
      if (page.count && page.oldest < page.until) next = page.oldest; // that second again: more may be dated in it
      else if (page.count && page.count >= most && page.oldest > 1) next = page.oldest - 1; // one second filled a whole answer: step past it
      if (next) { try { ask(link, next); } catch { /* the close that follows starts over */ } return; }
      if (page.id === 'more') { try { link.ws.send(JSON.stringify(['CLOSE', 'more'])); } catch { /* closing anyway */ } }
      (link.work || Promise.resolve()).then(() => {
        link.caught = true;
        link.tries = 0;
        changed();
        askFor(link, [...needs.values()]);
        return heal(link);
      });
    } else if (m[0] === 'OK') {
      const s = link.sent.get(m[1]);
      if (!s) return;
      link.sent.delete(m[1]);
      const [kind, id] = s.key.split('\n');
      if (m[2]) {
        label(kind, id).then(lab => { if ((link.have.get(lab) || 0) < s.t) link.have.set(lab, s.t); changed(); });
        link.rests = 0;
        link.refused = '';
      } else if (/rate|slow|busy|too many|too much|try again|banned/i.test(String(m[3]))) {
        // asked to slow down: the item goes again once the store has been left alone for a while
        link.want.add(s.key);
        leaveAlone(link);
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
    clearTimeout(link.pumpTimer);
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
      lateTimer = setInterval(late, Math.max(50, Math.min(5000, answer / 4)));
      if (typeof window !== 'undefined') {
        window.addEventListener('online', wake);
        document.addEventListener('visibilitychange', onVisible);
      }
    },
    stop() {
      running = false;
      clearTimeout(flushTimer);
      clearTimeout(needTimer);
      clearInterval(healTimer);
      clearInterval(lateTimer);
      for (const link of links) {
        clearTimeout(link.timer);
        clearTimeout(link.pumpTimer);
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
    need,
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
