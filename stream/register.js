/* Where the data come from: data.json ("mode": "server", the default, or "stream"). Streamed: the service worker is registered and the page waits
   until it answers. window.FE_READY: app.js starts after it. Streamed, the settings say only WHERE the bundles are, never what they are:
   "project": the id of a published project of Data to Science; or "list" / "files" + "base" (stream/catalogue.js). ?project=<id> in the page's address
   does the same without a settings file; ?data=<file> names another settings file of this folder. */
/* Names kept by the browser for the whole site (localStorage, sessionStorage, caches) carry the page's folder: a staging page in dev/ (docs/USABILITY.md
   G) and the released page, or two projects of one GitHub account, share one origin and must not read or wipe each other's. At the site's top (the
   server form) the names stay as they were. sw.js and sim_worker.js make their cache names by the same rule. */
window.feName = k => { const f = new URL('./', document.baseURI).pathname; return f === '/' ? k : k + ' ' + f; };
const D2S = 'https://data-to-science-opendata-bucket.s3.us-east-2.amazonaws.com/?list-type=2&prefix=d2s/ps2.d2s.org/projects/';
window.FE_READY = (async () => {
  const P = new URLSearchParams(location.search), q = P.get('data'), ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, asked = P.get('project'), file = (q && /^[\w.-]+\.json$/.test(q) ? q : 'data.json');
  const c = asked ? { mode: 'stream', project: asked } : await fetch(file, { cache: 'no-cache' }).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  if (c.project) { if (!ID.test(c.project)) throw new Error(`${c.project} is not the id of a project`); c.list = D2S + c.project + '/'; }
  window.FE_DATA = c; const sw = navigator.serviceWorker;
  if (c.mode !== 'stream') {                                       // with a server: a worker left from the streamed version must not answer in its place
    const old = sw ? await sw.getRegistrations() : []; if (old.length) { await Promise.all(old.map(r => r.unregister())); if (sw.controller) { location.reload(); return new Promise(() => {}); } }
    return c;
  }
  if (!sw) throw new Error('the streamed version needs a service worker: open the page over https, or on localhost');
  // (the page may stand in a folder of a site, as on GitHub Pages: its own files are named from where it stands)
  const mine = new URL('sw.js', document.baseURI).href + '?cfg=' + encodeURIComponent(JSON.stringify({ list: c.list, files: c.files, base: c.base || location.origin })); const reg = await sw.register(mine, { updateViaCache: 'none' });
  /* a browser that was here before keeps its worker, by itself for a day: the site is asked for a newer one at every start, and the page goes on when that one
     is in place, so that page and worker are of one build (without a network, or where the site is slow: with the worker there is) */
  const late = t => new Promise(ok => setTimeout(ok, t));
  if (reg.active) await Promise.race([late(15000), (async () => {
    await reg.update(); const next = reg.installing || reg.waiting; if (next) await new Promise(ok => { const see = () => ['activated', 'redundant'].includes(next.state) && ok(); next.addEventListener('statechange', see); see(); });
  })().catch(() => {})]);
  await sw.ready;
  const is = () => sw.controller && sw.controller.scriptURL === mine;
  if (!is()) await new Promise((ok, no) => {                        // (a hard reload passes by the worker: one plain reload brings it back)
    const t = setTimeout(() => { if (sessionStorage.getItem(feName('fe_sw'))) no(new Error('the service worker did not start')); else { sessionStorage.setItem(feName('fe_sw'), '1'); location.reload(); } }, 4000);
    sw.addEventListener('controllerchange', () => { if (is()) { clearTimeout(t); ok(); } });
  });
  for (const [rel, href] of [['manifest', 'manifest.webmanifest'], ['icon', 'icons/icon-192.png'], ['apple-touch-icon', 'icons/icon-192.png']]) { const l = document.createElement('link'); l.rel = rel; l.href = href; document.head.appendChild(l); }      // the page can be installed as an app
  sessionStorage.removeItem(feName('fe_sw')); document.documentElement.classList.add('fe-stream');
  const css = document.createElement('style'); css.textContent = '.fe-stream:not(.fe-engine) #planpanel, .fe-stream:not(.fe-engine) #stSim { display: none !important; }'; document.head.appendChild(css);      // (fe-engine: app.js, where the data and the site have what a run needs)
  simulations(new URL(mine).search);
  // what the page was made of at its first visit went past the worker: asked again through it, so that the worker keeps it for a visit without network
  setTimeout(() => { const here = new URL('./', document.baseURI).href; for (const u of new Set([here + 'index.html', ...performance.getEntriesByType('resource').map(e => e.name).filter(n => n.startsWith(here) && /\.(js|css|png|webmanifest|json)(\?|$)/.test(n))])) fetch(u).catch(() => {}); }, 4000);
  return c;
})();
/* What an engine answers (a run, its progress, parameter sets, the climate of an area, the harvest rules) is answered by a background thread of the
   page (sim_worker.js), which is started when it is first asked; every other request goes its usual way. */
function simulations(search) {
  const MINE = /^\/api\/(simulate|simprogress|rx_rules|landscape|pan\/\w+)$/, usual = window.fetch.bind(window), open = new Map(); let w = null, n = 0;
  const stop = why => { for (const no of open.values()) no(new Error(why)); open.clear(); w = null; };
  window.fetch = async (input, o = {}) => {
    const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, document.baseURI); if (u.origin !== location.origin || !MINE.test(u.pathname)) return usual(input, o);
    if (u.pathname === '/api/simprogress' && !w) return new Response('{"total":0,"done":0}');
    if (!w) { w = new Worker(new URL('stream/sim_worker.js', document.baseURI).href + search); w.onmessage = e => { const f = open.get(e.data.id); open.delete(e.data.id); if (f) f(new Response(e.data.body, { status: e.data.status, headers: { 'Content-Type': 'application/json', ...e.data.headers } })); }; w.onerror = e => stop('the simulation thread failed: ' + (e.message || 'not loaded')); }
    return new Promise((ok, no) => { const id = ++n; open.set(id, r => r instanceof Error ? no(r) : ok(r)); w.postMessage({ id, path: u.pathname, query: u.search, body: o.body || '' }); });
  };
}
