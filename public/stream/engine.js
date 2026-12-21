/* What the server computes from a raster vegetation source, computed here by the same rules: the coloured map tiles (Raster.warp_tile, Color.colorize),
   the class of the ground at a point, and the summary of an area (Raster.aoi_tally, Aggregate.aggregate_aoi, _aoi_units of src/Server.jl).
   Nothing of the browser's page is used: the service worker runs it, and so does the test (node test/stream_engine.js). */
/* ---- CONUS Albers (EPSG:5070; GRS 80, NAD 83 taken as WGS 84, as GDAL does here) ---- */
const Albers = (() => {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), e = Math.sqrt(e2), R = Math.PI / 180;
  const q = s => (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e)), m2 = s => (1 - s * s) / (1 - e2 * s * s);
  const s1 = Math.sin(29.5 * R), s2 = Math.sin(45.5 * R), n = (m2(s1) - m2(s2)) / (q(s2) - q(s1)), C = m2(s1) + n * q(s1), rho = s => a * Math.sqrt(C - n * q(s)) / n, rho0 = rho(Math.sin(23 * R));
  return { n, rho, rho0, lon0: -96, R, to: (lon, lat) => { const t = n * (lon + 96) * R, r = rho(Math.sin(lat * R)); return [r * Math.sin(t), rho0 - r * Math.cos(t)]; } };
})();
const HALF = 20037508.342789244, ACRES = 900 / 4046.8564224, NONE = 4294967295;
/* the rows' and columns' parts of the projection of an XYZ tile: x = rho[row] sin[col], y = rho0 - rho[row] cos[col] (exact at every pixel's centre) */
function tileGrid(z, x, y, size = 256) {
  const res = 2 * HALF / 2 ** z / size, rho = new Float64Array(size), sin = new Float64Array(size), cos = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const my = HALF - (y * size + i + 0.5) * res, mx = -HALF + (x * size + i + 0.5) * res, t = Albers.n * (mx / HALF * 180 + 96) * Albers.R;
    rho[i] = Albers.rho(Math.tanh(my / 6378137)); sin[i] = Math.sin(t); cos[i] = Math.cos(t);                                           // (the sine of the latitude is tanh(y / R))
  }
  return { size, rho, sin, cos };
}
/* one XYZ tile of a raster's values, the nearest pixel's; null where the tile lies off the raster */
async function warpTile(tif, z, x, y) {
  await tif.open(); const g = tileGrid(z, x, y), n = g.size, L0 = tif.levels[0], cols = new Float64Array(n * n), rows = new Float64Array(n * n); let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (let i = 0, o = 0; i < n; i++) for (let j = 0; j < n; j++, o++) {
    const c = cols[o] = (g.rho[i] * g.sin[j] - tif.x0) / tif.res, r = rows[o] = (tif.y0 - Albers.rho0 + g.rho[i] * g.cos[j]) / tif.res;
    if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r;
  }
  if (c1 < 0 || r1 < 0 || c0 >= L0.width || r0 >= L0.height) return null;
  const step = Math.hypot(cols[n * (n >> 1) + n - 1] - cols[n * (n >> 1)], rows[n * (n >> 1) + n - 1] - rows[n * (n >> 1)]) / (n - 1);      // source pixels a tile pixel: the overview is the coarsest one not coarser than that
  let k = 0; tif.levels.forEach((l, i) => { if (l.factor <= step + 0.1) k = i; });
  const l = tif.levels[k], fx = l.width / L0.width, fy = l.height / L0.height, want = new Map(), out = new Uint32Array(n * n).fill(NONE), place = new Int32Array(n * n).fill(-1), key = new Int32Array(n * n);
  for (let o = 0; o < n * n; o++) {
    const c = Math.floor(cols[o] * fx), r = Math.floor(rows[o] * fy); if (c < 0 || r < 0 || c >= l.width || r >= l.height) continue;
    const tx = Math.floor(c / l.tw), ty = Math.floor(r / l.th), id = ty * l.across + tx; place[o] = (r - ty * l.th) * l.tw + c - tx * l.tw; key[o] = id; if (!want.has(id)) want.set(id, tif.tile(k, tx, ty));
  }
  for (const [id, p] of want) want.set(id, await p);
  for (let o = 0; o < n * n; o++) if (place[o] >= 0) { const v = want.get(key[o])[place[o]]; out[o] = v === tif.nodata ? NONE : v; }
  return out;
}
async function valueAt(tif, lon, lat) {                             // the pixel a point lies in, at full resolution; null off the raster
  await tif.open(); const [X, Y] = Albers.to(lon, lat), c = Math.floor((X - tif.x0) / tif.res), r = Math.floor((tif.y0 - Y) / tif.res), l = tif.levels[0];
  if (c < 0 || r < 0 || c >= l.width || r >= l.height) return null; const tx = Math.floor(c / l.tw), ty = Math.floor(r / l.th), v = (await tif.tile(0, tx, ty))[(r - ty * l.th) * l.tw + c - tx * l.tw];
  return v === tif.nodata ? null : v;
}
/* ---- colours (Color.jl) ---- */
const CMAPS = {
  viridis: [[0.267, 0.005, 0.329], [0.283, 0.141, 0.458], [0.254, 0.265, 0.530], [0.207, 0.372, 0.553], [0.164, 0.471, 0.558], [0.128, 0.567, 0.551], [0.478, 0.821, 0.318], [0.993, 0.906, 0.144]],
  greens: [[0.969, 0.988, 0.961], [0.780, 0.914, 0.753], [0.455, 0.769, 0.462], [0.137, 0.545, 0.271], [0.000, 0.267, 0.106]],
  magma: [[0.001, 0.000, 0.014], [0.279, 0.059, 0.412], [0.639, 0.190, 0.408], [0.945, 0.377, 0.365], [0.996, 0.702, 0.384], [0.987, 0.991, 0.749]] };
const pack = (r, g, b) => (255 << 24 | b << 16 | g << 8 | r) >>> 0;                                                                    // RGBA as a little-endian word
function colour(name, t) {
  const s = CMAPS[name] || CMAPS.viridis, f = Math.min(Math.max(t, 0), 1) * (s.length - 1), i = Math.floor(f), w = f - i, a = s[i], b = s[Math.min(i + 1, s.length - 1)];
  return pack(...a.map((v, k) => Math.round(255 * (v + w * (b[k] - v)))));
}
const hex = h => pack(h >> 16 & 255, h >> 8 & 255, h & 255);
const BARE = hex(0xf57c00), CONVERTED = hex(0x9e9e9e), REASON = { 1: 0x4d4d4d, 2: 0xf48fb1, 3: 0xc2185b, 4: 0xdce775, 5: 0xfdd835, 6: 0x8d6e63, 7: 0xbdbdbd, 8: 0x7e57c2, 9: 0x00bcd4, 10: 0xff7043 }, POSSIBLE = new Set([4, 9, 10]);      // (10 was missing here: such ground drew grey in the streamed form; POSSIBLE as the server's POSSIBLE_REASONS)
const LAND_NAMES = { 0: 'other ground (never forest by the layers, marsh, water)', 1: 'forest land with trees', 2: 'bare forest land: cleared, not converted', 3: 'converted: was forest or holds trees, now developed or farm land or a road' };
/* ---- an area: its pixels by id. The polygon is filled as GDAL fills it: a pixel is inside when its centre is (even-odd), in the raster's own projection ---- */
const ringsOf = g => g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : (() => { throw new Error('a polygon is needed, not a ' + g.type); })();
async function spansOf(tif, geometry, maxPixels = 200e6) {            // -> { r0, r1, spans: by row the runs of columns inside }, or null where the area lies off the raster
  await tif.open(); const l = tif.levels[0], rings = ringsOf(geometry).map(r => r.map(p => { const [X, Y] = Albers.to(p[0], p[1]); return [(X - tif.x0) / tif.res, (tif.y0 - Y) / tif.res]; }));
  return fillRings(rings, l.width, l.height, maxPixels);
}
function fillRings(rings, width, height, maxPixels = Infinity) {
  let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity; for (const r of rings) for (const [c, w] of r) { c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, w); r1 = Math.max(r1, w); }
  if (c1 < 0 || r1 < 0 || c0 >= width || r0 >= height) return null;
  c0 = Math.max(Math.floor(c0), 0); r0 = Math.max(Math.floor(r0), 0); c1 = Math.min(Math.ceil(c1), width - 1); r1 = Math.min(Math.ceil(r1), height - 1);
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > maxPixels) throw new Error(`AOI window ${c1 - c0 + 1}\u00d7${r1 - r0 + 1} exceeds ${maxPixels} px; refine AOI`);
  const spans = Array.from({ length: r1 - r0 + 1 }, () => []), cross = Array.from({ length: r1 - r0 + 1 }, () => []);
  for (const g of rings) for (let i = 0, j = g.length - 1; i < g.length; j = i++) {
    let [xa, ya] = g[j], [xb, yb] = g[i]; if (ya === yb) continue; if (ya > yb) [xa, ya, xb, yb] = [xb, yb, xa, ya];
    for (let r = Math.max(Math.ceil(ya - 0.5), r0); r + 0.5 < yb && r <= r1; r++) if (r + 0.5 >= ya) cross[r - r0].push(xa + (r + 0.5 - ya) * (xb - xa) / (yb - ya));
  }
  cross.forEach((xs, k) => { xs.sort((a, b) => a - b); for (let i = 0; i + 1 < xs.length; i += 2) { const a = Math.max(Math.floor(xs[i] + 0.5), c0), b = Math.min(Math.floor(xs[i + 1] + 0.5), c1 + 1); if (b > a) spans[k].push([a, b]); } });
  return { r0, r1, spans };
}
function fillMask(g, w, h, at) {                                     // 1 where a pixel's centre lies inside; at(lon, lat) -> [column, row]
  const m = new Uint8Array(w * h), f = fillRings(ringsOf(g).map(r => r.map(p => at(p[0], p[1]))), w, h); if (f) f.spans.forEach((v, k) => { for (const [a, b] of v) m.fill(1, (f.r0 + k) * w + a, (f.r0 + k) * w + b); }); return m;
}
async function tally(tif, geometry) {
  const counts = new Map(), cells = await spansOf(tif, geometry); if (!cells) return counts; const l = tif.levels[0], { r0, r1, spans } = cells;
  for (let ty = Math.floor(r0 / l.th); ty <= Math.floor(r1 / l.th); ty++) {
    const a = Math.max(ty * l.th, r0), b = Math.min((ty + 1) * l.th, r1 + 1), need = new Set();
    for (let r = a; r < b; r++) for (const [s, t] of spans[r - r0]) for (let tx = Math.floor(s / l.tw); tx <= Math.floor((t - 1) / l.tw); tx++) need.add(tx);
    await Promise.all([...need].map(async tx => {
      const v = await tif.tile(0, tx, ty), x0 = tx * l.tw; let last = NONE, n = 0;                                                     // runs of one id are counted together
      for (let r = a; r < b; r++) for (const [s, t] of spans[r - r0]) for (let c = Math.max(s, x0), e = Math.min(t, x0 + l.tw), o = (r - ty * l.th) * l.tw + c - x0; c < e; c++, o++) {
        const id = v[o]; if (id === last) { n++; continue; } if (n && last !== NONE) counts.set(last, (counts.get(last) || 0) + n); last = id; n = 1; }
      if (n && last !== NONE) counts.set(last, (counts.get(last) || 0) + n);
    }));
  }
  if (tif.nodata !== NONE) counts.delete(tif.nodata); return counts;
}
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
function bbox(g) { const p = ringsOf(g).flat(), x = p.map(q => q[0]), y = p.map(q => q[1]), lo = v => v.reduce((a, b) => Math.min(a, b)), hi = v => v.reduce((a, b) => Math.max(a, b)); return { west: lo(x), south: lo(y), east: hi(x), north: hi(y) }; }
/* the summary of an area of a source of plots or stand tables */
function plotSummary(counts, T, geometry) {
  const acc = new Map(), sums = [0, 0, 0, 0, 0]; let npixels = 0, acres = 0, ba = 0, stems = 0;
  for (const [id, px] of counts) {
    const ac = px * ACRES; npixels += px; acres += ac; const t = T.totals_by_id[id]; if (t) t.forEach((v, i) => { if (v != null) sums[i] += v * ac; });
    const c = T.cells[id] || []; for (let i = 0; i < c.length; i += 4) { const k = c[i] * 100 + c[i + 1], a = acc.get(k) || [0, 0]; a[0] += c[i + 2] * ac; a[1] += c[i + 3] * ac; acc.set(k, a); stems += c[i + 2] * ac; ba += c[i + 3] * ac; }
  }
  const by = new Map(); for (const [k, v] of acc) { const s = Math.floor(k / 100); by.set(s, (by.get(s) || 0) + v[1]); }
  const keys = [...acc.keys()].sort((p, q) => { const s = Math.floor(p / 100), t = Math.floor(q / 100); return by.get(t) - by.get(s) || s - t || p - q; });
  return { nplots: counts.size, npixels, bbox: bbox(geometry), geometry, acres: round(acres, 1), ba_total: round(ba, 1), tpa_expanded: round(stems), carbon_l: round(sums[0], 1), carbon_d: round(sums[1], 1), carbon_dwn: round(sums[2], 1),
    drybio_l: round(sums[3], 1), volcfnet_l: round(sums[4]), cells: keys.map(k => { const s = Math.floor(k / 100), n = T.species[s] || ['', '']; return { spcd: s, symbol: n[0], common: n[1], dbh_lo: k % 100, count: round(acc.get(k)[0], 2), ba: round(acc.get(k)[1], 2) }; }) };
}
/* the summary of an area of a source of micro-stand statistics. U: units.json and the model's head (centre, G, c, stems, ba); means(first, last): the readings of the micro-stands first to last */
async function unitSummary(counts, U, means, geometry, gap = 600, atOnce = 8) {
  const ids = [...counts.keys()].filter(i => i >= 1 && i <= U.units).sort((a, b) => a - b), W = new Float64Array(U.bank), w = new Float64Array(U.bank), d = new Float64Array(U.k), bare = counts.get(0) || 0; let px = bare;
  const runs = []; for (const i of ids) { const r = runs[runs.length - 1]; if (r && i - r.last <= gap && i - r.first < 40000) { r.last = i; r.ids.push(i); } else runs.push({ first: i, last: i, ids: [i] }); }
  const one = async run => {
    const m = await means(run.first, run.last); let n = 0;
    for (const i of run.ids) {
      const o = (i - run.first) * U.k, c = counts.get(i), ac = c * ACRES; px += c; for (let a = 0; a < U.k; a++) d[a] = m[o + a] - U.centre[a];
      let top = -Infinity, sum = 0; for (let j = 0, g = 0; j < U.bank; j++) { let s = U.c[j]; for (let a = 0; a < U.k; a++) s += U.G[g++] * d[a]; w[j] = s; if (s > top) top = s; }
      for (let j = 0; j < U.bank; j++) sum += w[j] = Math.exp(w[j] - top); const f = ac / sum; for (let j = 0; j < U.bank; j++) W[j] += w[j] * f;
      if (++n % 400 === 0) await new Promise(r => setTimeout(r));                                                                      // (the map's tiles are answered in between)
    }
  };
  let next = 0; await Promise.all(Array.from({ length: atOnce }, async () => { while (next < runs.length) await one(runs[next++]); }));
  const S = new Float64Array(U.slots), B = new Float64Array(U.slots); for (let j = 0, o = 0; j < U.bank; j++) for (let s = 0; s < U.slots; s++, o++) { S[s] += W[j] * U.stems[o]; B[s] += W[j] * U.ba[o]; }
  const acc = new Map(), by = new Map(); for (let s = 0; s < U.slots; s++) { if (!(S[s] > 0)) continue; const y = U.slot_sym[s], k = y + ' ' + (1 + 2 * (s % U.classes)), a = acc.get(k) || { y, lo: 1 + 2 * (s % U.classes), n: 0, b: 0 }; a.n += S[s]; a.b += B[s]; acc.set(k, a); }
  for (const a of acc.values()) by.set(a.y, (by.get(a.y) || 0) + a.b);
  const code = new Map([...by.keys()].sort((p, q) => by.get(q) - by.get(p) || (p < q ? -1 : 1)).map((y, i) => [y, i + 1])), add = v => v.reduce((a, b) => a + b, 0);
  return { nplots: ids.length, npixels: px, bbox: bbox(geometry), geometry, acres: round(px * ACRES, 1), bare_acres: round(bare * ACRES, 1), ba_total: round(add(B), 1), tpa_expanded: round(add(S)), carbon_l: 0, carbon_d: 0, carbon_dwn: 0, drybio_l: 0, volcfnet_l: 0,
    cells: [...acc.values()].sort((p, q) => code.get(p.y) - code.get(q.y) || p.lo - q.lo).map(a => ({ spcd: code.get(a.y), symbol: a.y, common: a.y, dbh_lo: a.lo, count: round(a.n, 2), ba: round(a.b, 2) })),
    note: 'statistics of the stand embedding: basal area and stems by species and 2-inch class; no carbon, biomass or volume in this source' + (bare > 0 ? '; bare forest land (cleared in the last years) holds no trees and counts in the area' : '') };
}
/* ---- a source: one bundle (scripts/stream/build_source.py) ---- */
class Source {
  constructor(store, attrs) { this.z = store; this.attrs = attrs; this.tifs = new Map(); this.memo = new Map(); }
  once(k, f) { if (!this.memo.has(k)) this.memo.set(k, f().catch(e => { this.memo.delete(k); throw e; })); return this.memo.get(k); }
  tif(n) { if (!this.tifs.has(n)) this.tifs.set(n, new Tiff((a, b) => this.z.read(n, a, b))); return this.tifs.get(n); }
  meta() { return this.once('meta', async () => JSON.parse(await this.z.text('meta.json'))); }
  plots() { return this.once('plots', async () => JSON.parse(await this.z.text('plots.json'))); }
  floats(n) { return this.once(n, async () => new Float32Array((await this.z.unpacked(n)).buffer)); }
  async units() { return this.once('units', async () => { const [j, centre, G, c, stems, ba] = await Promise.all([this.z.text('units.json'), ...['head_centre', 'head_G', 'head_c', 'bank_stems', 'bank_ba'].map(n => this.floats(n + '.f32'))]); return { ...JSON.parse(j), centre, G, c, stems, ba }; }); }
  /* the colours of one tile (RGBA words); null: nothing there */
  async tile(attr, z, x, y) {
    const spec = this.attrs.find(a => a.name === attr) || this.attrs.find(a => a.name === 'carbon_l'), m = await this.meta(); let lut; if (!spec) return null;
    if (m.kind === 'units') {
      if (!(m.attrs || []).includes(spec.name)) return null;
      lut = await this.once('lut ' + spec.name, async () => { const t = new Uint32Array(256); for (let i = 0; i <= 253; i++) t[i] = colour(spec.cmap, i / 253); return t; });
      const v = await warpTile(this.tif(`attr_${spec.name}.tif`), z, x, y); return v && v.map(i => i < 256 ? lut[i] : 0);
    }
    lut = await this.once('lut ' + spec.name, async () => { const T = await this.plots(), k = T.attrs.indexOf(spec.name), ids = Object.keys(T.by_id), t = new Uint32Array(Math.max(...ids.map(Number)) + 1); for (const id of ids) { const v = T.by_id[id][k]; if (v != null) t[id] = colour(spec.cmap, (v - spec.lo) / (spec.hi - spec.lo)); } return t; });
    const v = await warpTile(this.tif('ids.tif'), z, x, y); return v && v.map(i => i < lut.length ? lut[i] : 0);
  }
  async landTile(kind, z, x, y) {
    if (kind === 'possible') { if (!(await this.z.has('land_reason.tif'))) return null; const v = await warpTile(this.tif('land_reason.tif'), z, x, y); return v && v.map(c => c !== NONE && POSSIBLE.has(c & 15) ? hex(REASON[c & 15]) : 0); }      // possible forest land
    if (kind === 'converted' && await this.z.has('land_reason.tif')) { const v = await warpTile(this.tif('land_reason.tif'), z, x, y); return v && v.map(c => c === NONE || c === 0 ? 0 : REASON[c & 15] ? hex(REASON[c & 15]) : CONVERTED); }
    const v = await warpTile(this.tif('land.tif'), z, x, y), [cls, col] = kind === 'bare' ? [2, BARE] : [3, CONVERTED]; return v && v.map(c => c === cls ? col : 0);
  }
  async landAt(lon, lat) {
    const m = await this.meta(), c = await valueAt(this.tif('land.tif'), lon, lat); if (c == null) return { source: m.id, class: null, name: "outside the source's ground", reason: null };
    let reason = null; const rs = m.land && m.land.reasons;
    if (c === 3 && rs && await this.z.has('land_reason.tif')) { const r = await valueAt(this.tif('land_reason.tif'), lon, lat); if (r) { const k = r & 15; reason = { code: k, name: (rs.names || {})[k] || 'converted', why: (rs.why || {})[k] || '', last_seen: (rs.last_seen || [])[r >> 4] || '' }; } }
    return { source: m.id, class: c, name: LAND_NAMES[c] || 'class ' + c, reason };
  }
  async summary(geometry) {
    const m = await this.meta(), counts = await tally(this.tif('ids.tif'), geometry); if (m.kind !== 'units') return plotSummary(counts, await this.plots(), geometry);
    const U = await this.units(); return unitSummary(counts, U, async (a, b) => new Float32Array((await this.z.read('unit_means.f32', 4 * U.k * (a - 1), 4 * U.k * b - 1)).slice().buffer), geometry);
  }
}
if (typeof module !== 'undefined') { const t = require('./tiff.js'); globalThis.Tiff = t.Tiff; module.exports = { Albers, HALF, NONE, bbox, round, spansOf, fillMask, warpTile, valueAt, tally, plotSummary, unitSummary, Source, colour, ACRES }; }
