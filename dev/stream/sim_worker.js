/* The simulations of the streamed page: a background thread that reads the trees and the ground (sim.js) and hands the runs to the engine's threads.
   The page's requests come as messages { id, path, body } from register.js; the answer is { id, status, body }. */
importScripts('zipstore.js', 'tiff.js', 'engine.js', 'catalogue.js', 'png.js', 'sim.js');
const cfg = JSON.parse(new URL(self.location.href).searchParams.get('cfg') || '{}'), stores = new Map(), storeOf = u => { if (!stores.has(u)) stores.set(u, new ZipStore(u)); return stores.get(u); };
let cat = null; const bundles = async type => (await (cat || (cat = catalogue(cfg, storeOf).catch(e => { cat = null; throw e; })))).filter(b => b.type === type);
const asset = async f => { const r = await fetch('../engine/' + f, { cache: 'no-cache', signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error(`the engine's file ${f} was not found (${r.status})`); return new Uint8Array(await r.arrayBuffer()); };
class Pool {                                                        // the engine's threads: each run goes to a free one
  constructor(size) { this.size = size; this.free = []; this.made = 0; this.queue = []; this.n = 0; this.wasm = null; }
  async thread() { if (!this.wasm) this.wasm = asset('pan_engine.wasm').catch(e => { this.wasm = null; throw e; }); const wasm = await this.wasm, w = new Worker('engine_worker.js'); w.have = new Set(); w.postMessage({ wasm }); return w; }
  async take() { if (this.free.length) return this.free.pop(); if (this.made < this.size) { this.made++; try { return await this.thread(); } catch (e) { this.made--; throw e; } } return new Promise((ok, no) => this.queue.push({ ok, no })); }
  give(w) { const q = this.queue.shift(); if (q) q.ok(w); else this.free.push(w); }
  /* A thread can end without a word (the browser takes it, for memory): a call that is not answered in its time (half a minute, or a tenth of a second a plot,
     cycle and replicate if that is more: some ten times what it takes, 7 ms on one thread) counts as a thread that died, and the thread is made anew. */
  async run(req, tables, params) {
    const w = await this.take(), id = ++this.n, send = [...tables || []].filter(([k]) => !w.have.has(k)); let dead = false, timer = null;
    const reps = Math.max(1, ...((req.plan && req.plan.actions) || []).map(a => +a.replicates || 1)), ms = Math.max(30000, 100 * ((req.plots || []).length || 1) * (+(req.plan && req.plan.cycles) || 1) * reps);
    try { return await new Promise((ok, no) => {
      timer = setTimeout(() => { dead = true; no(new Error(`the engine did not answer in ${Math.round(ms / 1000)} s`)); }, ms);
      w.onmessage = e => { if (e.data.id !== id) return; if (e.data.error != null) { dead = e.data.dead; no(new Error(dead ? 'the engine stopped: ' + e.data.error : e.data.error)); } else { for (const [k] of send) w.have.add(k); ok(e.data.ok); } };
      w.onmessageerror = () => no(new Error('the engine’s answer could not be read'));
      w.onerror = e => { dead = true; no(new Error('the engine’s thread failed: ' + (e.message || 'not loaded'))); }; w.postMessage({ id, req, tables: send, params: params && { id: params.id, yaml: params.yaml } }); }); }
    finally { clearTimeout(timer); if (dead) { w.terminate(); this.made--; const q = this.queue.shift(); if (q) this.take().then(q.ok, q.no); } else this.give(w); }
  }
}
const keep = [], FOLDER = new URL('../', self.location.href).pathname, PICTURES = FOLDER === '/' ? 'fe-sim' : 'fe-sim ' + FOLDER;      /* (not SIM: sim.js, loaded above, holds a SIM of its own, and two of one name stop this thread before it starts: 0.2.0 to 0.2.5) */      // the page's folder in the name (register.js feName): a page beside it keeps its own pictures
const sim = new Simulator({ bundles, asset, pool: new Pool(Math.min(Math.max((navigator.hardwareConcurrency || 4) - 1, 1), 8)),
  images: async (files, token) => { const c = await caches.open(PICTURES); for (const [u, b] of files) await c.put(new URL(u, self.location.origin).href, new Response(b, { headers: { 'Content-Type': 'image/png' } })); keep.push(files.map(f => f[0])); while (keep.length > 12) for (const u of keep.shift()) await c.delete(new URL(u, self.location.origin).href); } });
caches.delete(PICTURES);                                                 // the pictures of an earlier visit (of this page only)
const json = async f => JSON.parse(new TextDecoder().decode(await asset(f)));
self.onmessage = async e => {
  const { id, path, query, body } = e.data; let status = 200, out, headers = {};
  try {
    if (path === '/api/simulate') out = await sim.simulate(JSON.parse(body)); else if (path === '/api/simprogress') out = sim.status();
    else if (path === '/api/pan/climate_preview') out = await sim.climatePreview(JSON.parse(body)); else if (path === '/api/pan/params') out = await sim.loadParams(body);
    else if (path === '/api/pan/default_params') out = await sim.defaultParams(new URLSearchParams(query).get('plugin') || 'hbad4p'); else if (path === '/api/pan/samples') out = await json('samples/index.json');
    else if (path === '/api/pan/sample') { const f = new URLSearchParams(query).get('file') || ''; if (!/^[\w/-]+\.(ya?ml|json|geojson)$/.test(f)) throw new Error('no sample ' + f); out = { text: new TextDecoder().decode(await asset('samples/' + f)) }; }
    else if (path === '/api/rx_rules') { out = await json('tables/harvest_rx.json'); headers['X-Owner-Map'] = (await bundles('place')).length ? 'yes' : 'no'; }
    else { status = 501; out = { error: 'this needs an engine that does not run in the browser' }; }
  } catch (err) { status = 400; out = { error: String(err && err.message || err) }; console.warn(path, err); }
  self.postMessage({ id, status, headers, body: out && out.text != null ? out.text : JSON.stringify(out) });
};
