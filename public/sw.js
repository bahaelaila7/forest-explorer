/* The service worker of the STREAMED Forest Explorer (data.json: "mode": "stream"): it answers the addresses that the server answers otherwise
   (/countystands/..., /tiles/..., /api/...) from files on a static host, read in pieces by byte range. The page is the same in both modes; with a
   server ("mode": "server") this worker is not registered. What needs an engine is not answered here: 501, with the reason. */
importScripts('/stream/zipstore.js', '/stream/tiff.js', '/stream/engine.js', '/stream/fia.js');
const CFG_URL = new URL(self.location.href).searchParams.get('cfg') || '/data.json';
let cfg = null, attrs = null, fia = null; const stores = new Map(), sources = new Map();
const config = () => cfg || (cfg = fetch(CFG_URL, { cache: 'no-cache' }).then(r => r.json()).catch(e => { cfg = null; throw e; }));
async function store(bundle) {                                    // a bundle of data.json: one zip on the host
  const c = await config(), f = (c.bundles || {})[bundle]; if (!f) return null;
  const url = new URL(f, c.base || self.location.origin).href; if (!stores.has(url)) stores.set(url, new ZipStore(url)); return stores.get(url);
}
const json = (o, status = 200) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const missing = what => json({ error: what }, 404);
const needsEngine = () => json({ error: 'this version of Forest Explorer reads its maps from afar and has no simulation engine yet' }, 501);

const getAttrs = () => attrs || (attrs = fetch('/stream/attrs.json').then(r => r.json()).catch(e => { attrs = null; throw e; }));
/* the raster vegetation sources, in data.json's order (the first is the page's default): "sources": [a bundle's name, ...] */
async function source(name) { if (!sources.has(name)) { const z = await store(name); if (!z) throw new Error(`no bundle ${name} in data.json`); sources.set(name, new Source(z, await getAttrs())); } return sources.get(name); }
async function metas() {                                          // a source whose file cannot be read is left out, so that the others still show
  const c = await config(), got = await Promise.all((c.sources || []).map(async n => { try { const s = await source(n); return { s, m: await s.meta() }; } catch (e) { console.error('source ' + n, e); return null; } })); return got.filter(Boolean);
}
async function pick(id) { const all = await metas(), f = id ? all.find(x => x.m.id === id) : all[0]; if (!f) throw new Error(`unknown vegetation source "${id || ''}"`); return f.s; }
async function landSource(id) { const all = await metas(), f = id ? all.find(x => x.m.id === id && x.m.land) : all.filter(x => x.m.land).sort((a, b) => a.m.id < b.m.id ? -1 : 1)[0]; return f && f.s; }
async function png(px) {
  if (!px) return new Response(null, { status: 204 }); const n = Math.sqrt(px.length), c = new OffscreenCanvas(n, n); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), n, n), 0, 0);
  return new Response(await c.convertToBlob({ type: 'image/png' }), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
}
async function meta() {
  const base = await fetch('/stream/meta.json').then(r => r.json()), all = await metas(); if (all[0]) base.nplots_total = all[0].m.plots || 0;
  return json({ ...base, sources: all.map(x => x.m) });
}
/* an area of interest: the summary of a drawn polygon (JSON), or the polygons of an uploaded GeoJSON file in longitude and latitude */
async function aoi(req) {
  let g, src; if ((req.headers.get('Content-Type') || '').includes('application/json')) { const b = await req.json(); g = b.geometry; src = b.source; }
  else {
    src = req.headers.get('X-Source'); const name = req.headers.get('X-Filename') || ''; if (/\.zip$/i.test(name)) throw new Error('a zipped shapefile is not read in this version yet: save it as GeoJSON (longitude and latitude)');
    const j = JSON.parse(await req.text()), all = (j.type === 'FeatureCollection' ? j.features.map(f => f.geometry) : j.type === 'Feature' ? [j.geometry] : [j]).filter(Boolean).flatMap(q => q.type === 'GeometryCollection' ? q.geometries : [q]);
    const polys = all.flatMap(q => q.type === 'Polygon' ? [q.coordinates] : q.type === 'MultiPolygon' ? q.coordinates : []); if (!polys.length) throw new Error('no polygon found in the file');
    if (polys.flat(2).some(p => Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90)) throw new Error('the file is not in longitude and latitude'); g = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
  }
  return json(await (await pick(src)).summary(g));
}
async function fiaPlots(what, req, url) {
  const z = await store('fia'); if (!z) return missing('no FIA plots in this data set'); if (!fia) fia = new FiaPlots(z); const q = url.searchParams;
  if (what === 'options') return json(await fia.options(q.get('source'))); if (what === 'locate') return json(await fia.locate(q.get('source'), (q.get('key') || '').trim()));
  const b = req.method === 'POST' ? await req.json() : Object.fromEntries(q); return what === 'points' ? json(await fia.points(b)) : json(await fia.trajectories(b));
}

async function prototypes(name) {                                 // public/proto and the prototype area of the stands, as the server's static files
  const z = await store('prototypes'); if (!z || !(await z.has(name) || await z.has(name + '.gz'))) return missing(`no ${name} in this data set`);
  return name.endsWith('.png') ? new Response(await z.whole(name), { headers: { 'Content-Type': 'image/png' } }) : json(await z.text(name));
}
async function countyStands(file, req) {
  const z = await store('stands'); if (!z) return missing('no stands in this data set');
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
  if ((m = /^\/countystands\/([\w.]+)$/.exec(p))) return countyStands(m[1], req);
  if (p.startsWith('/proto/') || p.startsWith('/stands/')) return prototypes(p.slice(1));
  if (p === '/api/meta') return meta(); if (p === '/api/attrs') return json(await getAttrs());
  if ((m = /^\/tiles\/(\w+)\/(\d+)\/(\d+)\/(\d+)/.exec(p))) return png(await (await pick(url.searchParams.get('source'))).tile(m[1], +m[2], +m[3], +m[4]));
  if ((m = /^\/landtiles\/(bare|converted)\/(\d+)\/(\d+)\/(\d+)/.exec(p))) { const s = await landSource(url.searchParams.get('source')); return png(s ? await s.landTile(m[1], +m[2], +m[3], +m[4]) : null); }
  if (p === '/landat') { const s = await landSource(url.searchParams.get('source')), lon = parseFloat(url.searchParams.get('lon')), lat = parseFloat(url.searchParams.get('lat')); if (!s) return missing('no source with forest-land classes'); if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 90)) return json({ error: 'lon and lat are numbers' }, 400); return json(await s.landAt(lon, lat)); }
  if (p === '/api/aoi') try { return await aoi(req); } catch (e) { return json({ error: e.message }, 400); }
  if ((m = /^\/api\/fiaplots\/(options|points|locate|trajectories)$/.exec(p))) try { return await fiaPlots(m[1], req, url); } catch (e) { return json({ error: e.message }, 400); }
  if (p.startsWith('/api/') || p.startsWith('/simimage/')) return needsEngine();
  return null;
}
const MINE = /^\/(countystands|proto|stands|api|tiles|landtiles|simimage)\/|^\/landat$/;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url); if (url.origin !== self.location.origin || !MINE.test(url.pathname)) return;
  e.respondWith(answer(e.request, url).then(r => r || missing('not found')).catch(err => json({ error: String(err && err.message || err) }, 502)));
});
