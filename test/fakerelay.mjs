// A stand-in for a public store, for the tests: it keeps the newest item for each key and label, answers
// requests for a key's items, and passes new items on to everyone listening. It does not check signatures.
export class FakeRelay {
  constructor({ maxLimit = 500 } = {}) {
    this.items = new Map();
    this.clients = new Set();
    this.maxLimit = maxLimit;
    this.down = false;
    this.refuse = '';
    this.accepted = 0;
    this.asked = []; // every request made, for the tests to look at
    this.quota = Infinity; // items taken before the store has had enough; a test sets `taken` back to 0 for a new minute
    this.over = ''; // what it says to an item over the quota; '' for nothing at all
    this.taken = 0;
    this.turnedAway = 0;
  }

  // What a store does with one message from a client. reply(text) sends a message back to that client.
  handle(client, text) {
    const m = JSON.parse(text);
    if (m[0] === 'REQ') {
      const [, sub, f] = m;
      client.subs.set(sub, f);
      this.asked.push(f);
      let list = [...this.items.values()].filter(e => this.match(f, e)).sort((a, b) => b.created_at - a.created_at);
      if (f.until) list = list.filter(e => e.created_at <= f.until);
      for (const e of list.slice(0, Math.min(f.limit || this.maxLimit, this.maxLimit))) client.reply(JSON.stringify(['EVENT', sub, e]));
      client.reply(JSON.stringify(['EOSE', sub]));
    } else if (m[0] === 'CLOSE') {
      client.subs.delete(m[1]);
    } else if (m[0] === 'EVENT') {
      const e = m[1];
      if (this.refuse) { client.reply(JSON.stringify(['OK', e.id, false, this.refuse])); return; }
      if (this.taken >= this.quota) { this.turnedAway++; if (this.over) client.reply(JSON.stringify(['OK', e.id, false, this.over])); return; }
      this.taken++;
      const key = e.pubkey + ':' + (e.tags.find(t => t[0] === 'd') || [])[1];
      const old = this.items.get(key);
      if (!old || e.created_at > old.created_at) {
        this.items.set(key, e);
        this.accepted++;
        for (const c of this.clients) for (const [sub, f] of c.subs) if (sub === 'all' && this.match(f, e)) c.reply(JSON.stringify(['EVENT', sub, e]));
      }
      client.reply(JSON.stringify(['OK', e.id, true, '']));
    }
  }

  match(f, e) {
    const label = (e.tags.find(t => t[0] === 'd') || [])[1];
    return (!f.kinds || f.kinds.includes(e.kind)) && (!f.authors || f.authors.includes(e.pubkey)) && (!f['#d'] || f['#d'].includes(label));
  }

  join(reply) {
    const client = { subs: new Map(), reply };
    this.clients.add(client);
    return client;
  }

  // For the engine's `connect` option: something that behaves like a WebSocket.
  socket() {
    const ws = { onopen: null, onmessage: null, onclose: null, onerror: null };
    let client = null;
    let closed = false;
    ws.send = text => { if (!closed && client) queueMicrotask(() => { if (!closed) this.handle(client, text); }); };
    ws.close = () => { if (closed) return; closed = true; if (client) this.clients.delete(client); setTimeout(() => ws.onclose && ws.onclose(), 0); };
    setTimeout(() => {
      if (closed) return;
      if (this.down) { closed = true; if (ws.onclose) ws.onclose(); return; }
      client = this.join(text => setTimeout(() => { if (!closed && ws.onmessage) ws.onmessage({ data: text }); }, 0));
      if (ws.onopen) ws.onopen();
    }, 0);
    return ws;
  }

  dropAll() {
    for (const c of [...this.clients]) this.clients.delete(c);
  }
}
