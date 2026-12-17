/* Where the data come from: data.json ("mode": "server", the default, or "stream"). Streamed: the service worker is registered and the page waits
   until it answers. window.FE_READY: app.js starts after it. Streamed, the settings say only WHERE the bundles are, never what they are:
   "project": the id of a published project of Data to Science; or "list" / "files" + "base" (stream/catalogue.js). ?project=<id> in the page's address
   does the same without a settings file; ?data=<file> names another settings file of this folder. */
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
  const mine = new URL('sw.js', document.baseURI).href + '?cfg=' + encodeURIComponent(JSON.stringify({ list: c.list, files: c.files, base: c.base || location.origin })); await sw.register(mine); await sw.ready;
  const is = () => sw.controller && sw.controller.scriptURL === mine;
  if (!is()) await new Promise((ok, no) => {                        // (a hard reload passes by the worker: one plain reload brings it back)
    const t = setTimeout(() => { if (sessionStorage.getItem('fe_sw')) no(new Error('the service worker did not start')); else { sessionStorage.setItem('fe_sw', '1'); location.reload(); } }, 4000);
    sw.addEventListener('controllerchange', () => { if (is()) { clearTimeout(t); ok(); } });
  });
  sessionStorage.removeItem('fe_sw'); document.documentElement.classList.add('fe-stream');
  const css = document.createElement('style'); css.textContent = '.fe-stream #planpanel, .fe-stream #stSim { display: none !important; }'; document.head.appendChild(css);      // no engine here yet: nothing that would ask for one
  return c;
})();
