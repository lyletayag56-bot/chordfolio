// A relay for Chordfolio, to run as a Cloudflare Worker (the free plan is plenty).
//
// A web page may not read pages on other sites, so Chordfolio asks this relay to fetch a chord page for it:
// one page for each search or each song you add. It answers only the sites listed in ALLOW_ORIGINS.
//
// Setting it up:
//   1. Make a free account at cloudflare.com. Open "Workers & Pages", create a Worker, and deploy it as it is.
//   2. Press "Edit code", replace everything with this file, and deploy.
//   3. Copy the Worker's address (it ends in .workers.dev) into Chordfolio: Settings, "Relay address".

const ALLOW_ORIGINS = [
  'https://lyletayag56-bot.github.io', // the site Chordfolio is served from: change it if yours differs
];
const MAX_BYTES = 3_000_000;

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOW_ORIGINS.includes(origin);
    const cors = { 'Access-Control-Allow-Origin': allowed ? origin : ALLOW_ORIGINS[0], Vary: 'Origin' };
    const say = (status, text) => new Response(text, { status, headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
    if (request.method !== 'GET') return say(405, 'Only GET');
    if (!allowed) return say(403, 'This relay answers Chordfolio only.');

    let target;
    try { target = new URL(new URL(request.url).searchParams.get('url')); } catch { return say(400, 'Give the page as ?url=https://...'); }
    if (target.protocol !== 'https:' || !target.hostname.includes('.') || /^[\d.:[\]]+$/.test(target.hostname)) return say(400, 'Only https pages on public sites');

    let res;
    try {
      res = await fetch(target.href, {
        headers: { Accept: 'text/html,text/plain;q=0.9', 'User-Agent': 'Chordfolio relay (a personal songbook fetching one page at its user\'s request)' },
        redirect: 'follow',
      });
    } catch { return say(502, 'The page could not be reached.'); }
    const type = res.headers.get('Content-Type') || '';
    if (!/^text\/(html|plain)|application\/xhtml/i.test(type)) return say(415, 'Not a web page');
    const body = (await res.text()).slice(0, MAX_BYTES);
    return new Response(body, { status: res.status, headers: { ...cors, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
  },
};
