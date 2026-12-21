/* The service worker of the STREAMED Forest Explorer (data.json: "mode": "stream"): it answers the addresses that the server answers otherwise
   (/countystands/..., /tiles/..., /api/...) from files on a static host, read in pieces by byte range; which files there are it finds itself (stream/catalogue.js). The page is the same in both modes; with a
   server ("mode": "server") this worker is not registered. What needs an engine is not answered here: 501, with the reason. */
importScripts('stream/shapefile.js', 'stream/zipstore.js', 'stream/tiff.js', 'stream/engine.js', 'stream/fia.js', 'stream/catalogue.js', 'stream/png.js');
const cfg = JSON.parse(new URL(self.location.href).searchParams.get('cfg') || '{}');       // where the bundles are (stream/register.js)
let cat = null, fia = null; const stores = new Map(), sources = new Map();
const storeOf = url => { if (!stores.has(url)) stores.set(url, new ZipStore(url)); return stores.get(url); };
/* the bundles there are, read anew when a page starts (/api/meta), so that a new version shows without a change here */
const bundles = async type => { const all = await (cat || (cat = catalogue(cfg, storeOf).catch(e => { cat = null; throw e instanceof TypeError ? new Error('the maps cannot be reached: is there a network? (' + e.message + ')') : e; }))); return type ? all.filter(b => b.type === type) : all; };
const json = (o, status = 200) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const missing = what => json({ error: what }, 404);
const needsEngine = () => json({ error: 'this version of Forest Explorer has no such engine: it runs in the browser alone' }, 501);

/* the numbers the maps can be coloured by: those the raster bundles declare, in their order */
async function getAttrs() { const out = new Map(); for (const b of await bundles('raster')) for (const a of b.attributes || []) if (!out.has(a.name)) out.set(a.name, a); return [...out.values()]; }
const source = b => { if (!sources.has(b.url)) sources.set(b.url, new Source(b.store, b.attributes || [])); return sources.get(b.url); };
async function metas() {                                          // a source whose file cannot be read is left out, so that the others still show
  const got = await Promise.all((await bundles('raster')).map(async b => { try { const s = source(b), m = await s.meta(); return { s, m: { ...m, version: b.version } }; } catch (e) { console.error('source ' + b.id, e); return null; } })); return got.filter(Boolean);
}
async function pick(id) { const all = await metas(), f = id ? all.find(x => x.m.id === id) : all[0]; if (!f) throw new Error(`unknown vegetation source "${id || ''}"`); return f.s; }
async function landSource(id) { const all = await metas(), f = id ? all.find(x => x.m.id === id && x.m.land) : all.filter(x => x.m.land).sort((a, b) => a.m.id < b.m.id ? -1 : 1)[0]; return f && f.s; }
async function png(px) {
  if (!px) return new Response(null, { status: 204 }); return new Response(await encodePng(px, Math.sqrt(px.length)), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
}
async function meta() {
  cat = null; const there = await bundles(); if (!there.length) return json({ error: 'no layer of Forest Explorer was found at ' + (cfg.list || 'the given addresses') + ' (is the project published, with its raw data linked?)' }, 404);
  const all = (await metas()).map(x => x.m), names = all.length && all[0].attrs ? all[0].attrs : (await getAttrs()).map(a => a.name), edge = (k, f) => f(...all.map(m => (m.bounds || m.range)[k]));
  const bounds = all.length ? { west: edge('west', Math.min), south: edge('south', Math.min), east: edge('east', Math.max), north: edge('north', Math.max) } : { west: -88.2, south: 24.2, east: -78.3, north: 35.4 };
  return json({ max_stands: 1000, default_attr: names.includes('carbon_l') ? 'carbon_l' : names.includes('balive') ? 'balive' : names[0], stand_maps: there.filter(b => b.type === 'stands').length, bounds, nplots_total: all.length ? all[0].plots || 0 : 0, sources: all.map(m => ({ ...m, runs: there.some(b => b.type === 'trees' && b.for === m.id) })), engines: [], fvs: false, pan: await engines(there) });
}
/* the engines that run in the browser: the site says which it carries (engine/engines.json); they need the ground's data and tree tables among the bundles */
async function engines(there) {
  const has = t => there.some(b => b.type === t), r = await fetch(new URL('engine/engines.json', self.location.href).href, { cache: 'no-cache' }).catch(() => null); if (!r || !r.ok) return null; const list = await r.json().catch(() => []);
  return list.length ? { available: has('place') && has('trees'), state: 'ready', engines: list, message: has('place') && has('trees') ? '' : 'Simulations are off: the data project has no file of ' + [!has('place') && 'the ground (place-….zip)', !has('trees') && 'the trees (trees-….zip)'].filter(Boolean).join(' and none of ') + '. Upload them, then update the project’s catalogue with its raw data.' } : null;
}
/* an area of interest: the summary of a drawn polygon (JSON), or the polygons of an uploaded file (stream/shapefile.js) */
async function aoi(req) {
  let g, src; if ((req.headers.get('Content-Type') || '').includes('application/json')) { const b = await req.json(); g = b.geometry; src = b.source; }
  else {
    src = req.headers.get('X-Source'); g = await uploadPolygons(await req.arrayBuffer(), req.headers.get('X-Filename') || ''); if (req.headers.get('X-Geometry-Only')) return json({ geometry: g });
  }
  return json(await (await pick(src)).summary(g));
}
async function fiaPlots(what, req, url) {
  const [f] = await bundles('fia'); if (!f) return missing('no FIA plots in this data set'); if (!fia || fia.z !== f.store) fia = new FiaPlots(f.store); const q = url.searchParams;
  if (what === 'options') return json(await fia.options(q.get('source'))); if (what === 'locate') return json(await fia.locate(q.get('source'), (q.get('key') || '').trim()));
  const b = req.method === 'POST' ? await req.json() : Object.fromEntries(q); return what === 'points' ? json(await fia.points(b)) : json(await fia.trajectories(b));
}

/* public/proto and the prototype area of the stands, as the server's static files: every bundle of prototypes, their lists of layers joined */
async function prototypes(name) {
  const all = await bundles('prototypes'), inIt = async b => (await b.store.has(name)) || b.store.has(name + '.gz');
  if (name === 'proto/manifest.json') { const ms = await Promise.all(all.map(async b => JSON.parse(await b.store.text(name)))); return ms.length ? json({ ...ms[0], layers: ms.flatMap(m => m.layers) }) : missing('no prototype layers in this data set'); }
  for (const b of all) if (await inIt(b)) return name.endsWith('.png') ? new Response(await b.store.whole(name), { headers: { 'Content-Type': 'image/png' } }) : json(await b.store.text(name));
  return missing(`no ${name} in this data set`);
}
/* the stand maps: /countystands/maps.json lists them; /countystands/<map's id>/<file>, or without the id the first one's */
async function countyStands(map, file, req) {
  const all = await bundles('stands'); if (!map && file === 'maps.json') { const tm = (await bundles('raster')).find(b => b.id.startsWith('treemap')); return json(all.map(({ id, title, version, colors, about, source: from }) => ({ id, title, version, about, source: from || (tm && tm.id) || null, colors: colors || [] }))); }      // (a map that names no source is the one cut on TreeMap)
  const b = map ? all.find(x => x.id === map) : all[0]; if (!b) return missing('no such stands in this data set'); const z = b.store;
  if (file.endsWith('.pmtiles')) {                                 // the tiled stands: the reader (pmtiles.js) asks for one range at a time
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('Range') || ''); if (!m) return json({ error: 'read by byte range only' }, 400);
    const n = await z.size(file), a = +m[1]; if (a >= n) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${n}` } });
    const b = Math.min(m[2] ? +m[2] : n - 1, n - 1), body = await z.read(file, a, b);
    return new Response(body, { status: 206, headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${a}-${b}/${n}`, 'Content-Length': String(body.length), 'Accept-Ranges': 'bytes' } });
  }
  if (!(await z.has(file)) && !(await z.has(file + '.gz'))) return missing(`no ${file} in this data set`);
  return json(await z.text(file));
}

async function answer(req, url) {
  const p = url.pathname; let m;
  if ((m = /^\/countystands\/(?:([a-z0-9-]+)\/)?([\w.]+)$/.exec(p))) return countyStands(m[1], m[2], req);
  if (p.startsWith('/proto/') || p.startsWith('/stands/')) return prototypes(p.slice(1));
  if (p === '/api/meta') return meta(); if (p === '/api/attrs') return json(await getAttrs());
  if ((m = /^\/tiles\/(\w+)\/(\d+)\/(\d+)\/(\d+)/.exec(p))) return png(await (await pick(url.searchParams.get('source'))).tile(m[1], +m[2], +m[3], +m[4]));
  if ((m = /^\/landtiles\/(bare|converted|possible)\/(\d+)\/(\d+)\/(\d+)/.exec(p))) { const s = await landSource(url.searchParams.get('source')); return png(s ? await s.landTile(m[1], +m[2], +m[3], +m[4]) : null); }
  if (p === '/landat') { const s = await landSource(url.searchParams.get('source')), lon = parseFloat(url.searchParams.get('lon')), lat = parseFloat(url.searchParams.get('lat')); if (!s) return missing('no source with forest-land classes'); if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 90)) return json({ error: 'lon and lat are numbers' }, 400); return json(await s.landAt(lon, lat)); }
  if (p === '/api/aoi') try { return await aoi(req); } catch (e) { return json({ error: e.message }, 400); }
  if ((m = /^\/api\/fiaplots\/(options|points|locate|trajectories)$/.exec(p))) try { return await fiaPlots(m[1], req, url); } catch (e) { return json({ error: e.message }, 400); }
  if (p.startsWith('/simimage/')) return (await (await caches.open(named('fe-sim'))).match(self.location.origin + p)) || missing('this picture is no longer kept: run the scenario again');
  if (p.startsWith('/api/')) return needsEngine();
  return null;
}
const MINE = /^\/(countystands|proto|stands|api|tiles|landtiles|simimage)\/|^\/landat$/;
/* the page's own files, the engine among them: as the site has them now, and as they were last seen where the site cannot be reached (an installed page
   then still opens; the maps themselves need the network) */
const FOLDER = new URL('./', self.location.href).pathname, named = k => FOLDER === '/' ? k : k + ' ' + FOLDER;      // cache names carry the folder (register.js feName)
async function own(req) {
  const kept = await caches.open(named('fe-page')), key = new URL(req.url); key.search = '';
  try { const r = await fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }); if (r.status === 200 && r.type === 'basic') await kept.put(key.href, r.clone()).catch(() => {}); return r; }
  catch (e) { const r = await kept.match(key.href) || (req.mode === 'navigate' && await kept.match(new URL('index.html', self.location.href).href, { ignoreSearch: true })); if (r) return r; throw e; }
}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url); if (url.origin !== self.location.origin) return;
  if (!MINE.test(url.pathname)) { if (e.request.method === 'GET' && url.pathname.startsWith(FOLDER)) e.respondWith(own(e.request)); return; }
  e.respondWith(answer(e.request, url).then(r => r || missing('not found')).catch(err => json({ error: String(err && err.message || err) }, 502)));
});
