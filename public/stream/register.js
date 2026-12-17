/* Where the data come from: data.json ("mode": "server", the default, or "stream"). Streamed: the service worker is registered and the page waits
   until it answers. window.FE_READY: app.js starts after it. ?data=<file> names another settings file of this folder (for trying one out). */
window.FE_READY = (async () => {
  const q = new URLSearchParams(location.search).get('data'), file = '/' + (q && /^[\w.-]+\.json$/.test(q) ? q : 'data.json');
  const c = await fetch(file, { cache: 'no-cache' }).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  window.FE_DATA = c; const sw = navigator.serviceWorker;
  if (c.mode !== 'stream') {                                       // with a server: a worker left from the streamed version must not answer in its place
    const old = sw ? await sw.getRegistrations() : []; if (old.length) { await Promise.all(old.map(r => r.unregister())); if (sw.controller) { location.reload(); return new Promise(() => {}); } }
    return c;
  }
  if (!sw) throw new Error('the streamed version needs a service worker: open the page over https, or on localhost');
  const mine = '/sw.js?cfg=' + encodeURIComponent(file); await sw.register(mine, { scope: '/' }); await sw.ready;
  const is = () => sw.controller && sw.controller.scriptURL.endsWith(mine);
  if (!is()) await new Promise((ok, no) => {                        // (a hard reload passes by the worker: one plain reload brings it back)
    const t = setTimeout(() => { if (sessionStorage.getItem('fe_sw')) no(new Error('the service worker did not start')); else { sessionStorage.setItem('fe_sw', '1'); location.reload(); } }, 4000);
    sw.addEventListener('controllerchange', () => { if (is()) { clearTimeout(t); ok(); } });
  });
  sessionStorage.removeItem('fe_sw'); document.documentElement.classList.add('fe-stream');
  const css = document.createElement('style'); css.textContent = '.fe-stream #planpanel, .fe-stream #stSim { display: none !important; }'; document.head.appendChild(css);      // no engine here yet: nothing that would ask for one
  return c;
})();
