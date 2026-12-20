/* What the local Explorer's server does around an engine, done here by the same rules: the trees and the site of every polygon (Server.jl `_gen_stand`,
   `_resolve_plots`, `_plot_sites`, `_map_site`, `_map_owner`; Units.jl), the request to the engine (PanEngine.jl `_plot_records`), and what the page shows of
   its answer (`_simulate_stands_response`, `_simulate_response`, `_series`, `bau_merge`, `_render_sim_images`).
   `bundles(type)` -> the data's bundles; `asset(path)` -> the bytes of one of the engine's own files; `pool.run(request, tables)` -> the engine's answer.
   Nothing of the page is used: a worker runs it (sim_worker.js), and so does the test (node test/stream_sim.js). */
const MAX_PLOTS = 200, MAX_UNITS = 1000, MAX_STANDS = 1000, HA_AC = 0.40468564224, ID_STEP = 1000000, PLUGIN = { 'pan-biomass': 'biomass', 'pan-pnet': 'pnet', 'pan-hbad4p': 'hbad4p' }, CLIMATE = ['pnet', 'hbad4p'];
const SIM = { carbon: ['carbon_live_ag', 'greens'], ba: ['ba', 'viridis'], volume: ['tcuft', 'viridis'] };
const TABLES = { 'volume_eqs.csv': 'tables/volume_eqs.csv', 'species.json': 'tables/species.json', 'harvest_rx.json': 'tables/harvest_rx.json', 'bau_gafl.json': 'tables/bau_gafl.json', 'bau_r4.json': 'tables/bau_r4.json', 'bau_verify.json': 'tables/bau_verify.json', 'outline.json': 'tables/outline.json', 'hbad_translation.json': 'tables/hbad_translation.json' };
// the default parameter sets of an engine, in order: a plot the first cannot place (out_of_region) is run with the next. Biomass: the GA+FL nested-CV
// calibration first, the Region 4 set for plots outside its ecoregions.
const DEFAULTS = { hbad4p: ['params/gafl_hbad4p.yaml'], biomass: ['params/gafl_biomass_ncv.yaml', 'params/r4_biomass_v1.yaml'], pnet: ['params/gafl_pnet_v1.yaml', 'params/r4_pnet_v1.yaml'] };
const lonlat = (X, Y) => {                                          // CONUS Albers back to longitude and latitude (Snyder 14-8 to 14-11, 3-16)
  const { n, rho0, R } = Albers, a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), e = Math.sqrt(e2), dy = rho0 - Y, rho = Math.hypot(X, dy);
  const s1 = Math.sin(29.5 * R), m1 = (1 - s1 * s1) / (1 - e2 * s1 * s1), qq = s => (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e)), C = m1 + n * qq(s1), q = (C - (rho * n / a) ** 2) / n;
  let p = Math.asin(q / 2); for (let i = 0; i < 12; i++) { const s = Math.sin(p), d = (1 - e2 * s * s) ** 2 / (2 * Math.cos(p)) * (q / (1 - e2) - s / (1 - e2 * s * s) + Math.log((1 - e * s) / (1 + e * s)) / (2 * e)); p += d; if (Math.abs(d) < 1e-14) break; }
  return [Math.atan2(X, dy) / n / R - 96, p / R];
};
function shape(g) {                                                  // area (m2) and centroid in the map's projection, holes taken out
  let A = 0, x = 0, y = 0; for (const P of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) P.forEach((ring, h) => {
    const q = ring.map(p => Albers.to(p[0], p[1])), [ox, oy] = q[0]; let a = 0, sx = 0, sy = 0; for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const x0 = q[j][0] - ox, y0 = q[j][1] - oy, x1 = q[i][0] - ox, y1 = q[i][1] - oy, c = x0 * y1 - x1 * y0; a += c; sx += (x0 + x1) * c; sy += (y0 + y1) * c; }
    if (!a) return; const k = (h ? -1 : 1) * Math.sign(a), s = k * a / 2; A += s; x += s * (ox + sx / (3 * a)); y += s * (oy + sy / (3 * a)); });
  return { area: A, x: x / A, y: y / A };
}
/* every pixel of an area, row by row of tiles: f(values of a raster at them, columns, rows) is called with runs */
async function eachRun(tif, geometry, f) {
  await tif.open(); const l = tif.levels[0], cells = await spansOf(tif, geometry); if (!cells) return; const { r0, r1, spans } = cells;
  for (let ty = Math.floor(r0 / l.th); ty <= Math.floor(r1 / l.th); ty++) {
    const a = Math.max(ty * l.th, r0), b = Math.min((ty + 1) * l.th, r1 + 1), need = new Set(); for (let r = a; r < b; r++) for (const [s, t] of spans[r - r0]) for (let tx = Math.floor(s / l.tw); tx <= Math.floor((t - 1) / l.tw); tx++) need.add(tx);
    for (const tx of need) { const x0 = tx * l.tw, run = []; for (let r = a; r < b; r++) for (const [s, t] of spans[r - r0]) { const c = Math.max(s, x0), e = Math.min(t, x0 + l.tw); if (e > c) run.push([r, c, e, (r - ty * l.th) * l.tw + c - x0]); } if (run.length) await f(tx, ty, run); }
  }
}
const GENERATED = 'initial vegetation: generative stand cohorts (TreeMap-independent)';      // the engine's words for a stand table
const cohort = rows => (rows || []).map(r => ({ sym: r[0], age: r[1], tph: r[2], qmd_cm: r[3], ht_m: r[4], cr: r[5] }));
const r1 = v => round(v, 1), num = v => v == null ? NaN : +v;

class Simulator {
  constructor({ bundles, asset, pool, images }) { Object.assign(this, { bundles, asset, pool, images }); this.memo = new Map(); this.sources = new Map(); this.token = Date.now() % 1e9; this.progress = { total: 0, done: 0, running: false }; this.params = new Map(); }
  once(k, f) { if (!this.memo.has(k)) this.memo.set(k, Promise.resolve().then(f).catch(e => { this.memo.delete(k); throw e; })); return this.memo.get(k); }

  /* ---- what there is ---- */
  async source(id) { const all = await this.bundles('raster'), b = id ? all.find(x => x.id === id) : all[0]; if (!b) throw new Error(`unknown vegetation source "${id || ''}"`); if (!this.sources.has(b.url)) this.sources.set(b.url, new Source(b.store, b.attributes || [])); const s = this.sources.get(b.url); s.id = b.id; s.title = b.title; return s; }
  place() { return this.once('place', async () => { const [b] = await this.bundles('place'); if (!b) throw new Error('the data set has no ground data (a bundle of type "place"): nothing can be simulated'); const j = JSON.parse(await b.store.text('place.json')), tif = n => new Tiff((p, q) => b.store.read(n, p, q)); return { z: b.store, ...j, tif: Object.fromEntries(['l4', 'owner', 'site_class', 'soil_por', 'soil_fc', 'soil_wp', 'soil_rd'].map(n => [n, tif(n + '.tif')])) }; }); }
  async treesOf(id) { const b = (await this.bundles('trees')).find(x => x.for === id); if (!b) throw new Error(`the data set has no tree tables for "${id}" (a bundle of type "trees"): it cannot be simulated`); return b; }
  async own() { const out = new Map(); for (const [k, f] of Object.entries(TABLES)) out.set(k, await this.once('asset ' + f, () => this.asset(f))); return out; }      // the engine's own tables
  async tables(l4s, cns, inv) {                                      // what a run is given; of inventory plots one table each, which an engine's thread keeps
    const t = await this.ground_tables(l4s); if (!inv) return t; const out = new Map(t); for (const c of cns) out.set('plots/' + c, inv.table(c)); return out;
  }
  ground_tables(l4s) { return this.once('tables ' + l4s.join(), async () => {
    const P = await this.place(), [first, last] = P.climate.years, n = 3 * (last - first + 1) * 12 * 8, out = await this.own();
    out.set('co2.csv', await this.once('co2', () => P.z.unpacked('co2.csv'))); for (const l of l4s) { const i = P.climate.l4.indexOf(l); if (i >= 0) out.set('climate/' + l, await this.once('climate ' + l, () => P.z.read('climate.f64', i * n, (i + 1) * n - 1))); } return out; }); }

  /* ---- the ground ---- */
  async l4At(lon, lat) { const P = await this.place(), v = await valueAt(P.tif.l4, lon, lat); return v ? P.l4[v - 1] : ''; }
  async most(tif, geometry, name) { const n = new Map(); for (const [v, c] of await tally(tif, geometry)) { const k = name(v); if (k != null) n.set(k, (n.get(k) || 0) + c); } const top = Math.max(...n.values()); return n.size ? [...n.keys()].filter(k => n.get(k) === top).sort((a, b) => a < b ? -1 : 1)[0] : null; }
  async siteClass(g) { return this.most((await this.place()).tif.site_class, g, v => v >= 1 && v <= 7 ? v : null); }
  async owner(g) { const P = await this.place(); return await this.most(P.tif.owner, g, v => P.owners[v] || null) || 'unknown'; }
  async soil(lon, lat) { const P = await this.place(), v = await Promise.all(['por', 'fc', 'wp', 'rd'].map(k => valueAt(P.tif['soil_' + k], lon, lat))); return v.every(x => x > 0) ? [v[0] / P.soil.scale, v[1] / P.soil.scale, v[2] / P.soil.scale, v[3]] : null; }

  /* ---- the trees ---- */
  async standTrees(map, id) {                                        // a stand of a county: its rows and its record (build_trees.py)
    if (!(id >= ID_STEP)) throw new Error(`stand ${id} is of a prototype area: only the stands of the counties' maps can be simulated here`);
    const b = await this.treesOf(map), T = await this.once('trees ' + map, async () => JSON.parse(await b.store.text('trees.json'))), geo = String(Math.floor(id / T.id_step)).padStart(5, '0'), n = id % T.id_step, blocks = T.counties[geo] || [], k = blocks.findIndex(x => n >= x[0] && n <= x[1]); if (k < 0) return null;
    const B = await this.once(`block ${map} ${geo} ${k}`, async () => { const [, , at, len] = blocks[k], z = await b.store.read(geo + '.trees', at, at + len - 1); return (await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); });
    const v = new DataView(B), S = v.getUint32(0, true), R = v.getUint32(4, true); let i = 0; while (i < S && v.getUint32(8 + 4 * i, true) !== n) i++; if (i === S) return null;
    const end = 8 + 4 * S, age = end + 4 * S, pl = age + 2 * S, tph = pl + 2 * S, a = tph + 4 * R, d = a + 2 * R, h = d + 2 * R, c = h + 2 * R, sp = c + 2 * R, opt = (o, s) => { const x = v.getUint16(o + 2 * i, true); return x === 65535 ? null : x / s; }, rows = [];
    for (let r = i ? v.getUint32(end + 4 * (i - 1), true) : 0, e = v.getUint32(end + 4 * i, true); r < e; r++) rows.push({ sym: T.species[v.getUint8(sp + r)], age: v.getUint16(a + 2 * r, true) / 10, tph: v.getUint32(tph + 4 * r, true) / 1000, qmd_cm: v.getUint16(d + 2 * r, true) / 100, ht_m: v.getUint16(h + 2 * r, true) / 100, cr: v.getUint16(c + 2 * r, true) / 1000 });
    return { rows, age: opt(age, 10), planted: opt(pl, 1000) };
  }
  async inventory(id) {                                              // a source of FIA plots (TreeMap): the CN of every raster id, and what the engine asks of a CN (build_trees.py `plots`)
    return this.once('inventory ' + id, async () => { const b = await this.treesOf(id), T = JSON.parse(await b.store.text('inventory.json')), enc = new TextEncoder(); if (!T.by_id) throw new Error(`the tree tables of "${id}" hold no inventory plots`);
      return { cn: T.by_id, visit: T.visit || {}, table: cn => { const d = T.donors[cn], plots = {}; for (const c of [cn, d]) if (c && T.plots[c]) plots[c] = T.plots[c]; return enc.encode(JSON.stringify({ format: 1, plots, donors: d ? { [cn]: d } : {} })); } }; });
  }
  async tablesOf(id) { return this.once('tables of ' + id, async () => { const b = await this.treesOf(id); try { return JSON.parse(await b.store.text('tables.json')); } catch (e) { throw new Error(`HBAD4P starts from stand tables, and the tree file of "${id}" has none (${e.message})`); } }); }
  async sourceTrees(src, ids) {                                      // raster id -> cohort rows
    const m = await src.meta(), b = await this.treesOf(src.id), out = new Map();
    if (m.kind === 'units') { const U = await src.units(), X = await this.once('bank ' + src.id, async () => ({ ...JSON.parse(await b.store.text('units_trees.json')), sh: new Float32Array((await b.store.unpacked('bank_sh.f32')).slice().buffer), sc: new Float32Array((await b.store.unpacked('bank_sc.f32')).slice().buffer) }));
      const runs = []; for (const i of [...ids].sort((a, b) => a - b)) { if (i === 0) { out.set(0, []); continue; } const r = runs[runs.length - 1]; if (r && i - r.last <= 600) { r.last = i; r.ids.push(i); } else runs.push({ first: i, last: i, ids: [i] }); }      // neighbours are read together
      await Promise.all(runs.map(async r => { const m = new Float32Array((await src.z.read('unit_means.f32', 4 * U.k * (r.first - 1), 4 * U.k * r.last - 1)).slice().buffer); for (const i of r.ids) out.set(i, unitCohorts(U, X, m.subarray(U.k * (i - r.first), U.k * (i - r.first + 1)))); })); return out; }
    const C = await this.once('cohorts ' + src.id, async () => JSON.parse(await b.store.text('cohorts.json'))), by = C.stands; for (const i of ids) out.set(i, cohort(by[i])); return out;
  }

  /* ---- a polygon as the engine's plots ---- */
  async ownStand(st, map, owner) {                                   // a delineated stand with its own trees: one plot (_gen_stand)
    const cn = 'stand:' + st.id, s = shape(st.geometry), [lon, lat] = lonlat(s.x, s.y), [l4, sc, soil, t] = await Promise.all([this.l4At(lon, lat), this.siteClass(st.geometry), this.soil(lon, lat), this.standTrees(map, st.id)]), acres = s.area / 4046.8564224;
    const p = { cn, acres, stand: String(st.id), l4, lon, lat, soil, cohorts: t ? t.rows : [] }; if (owner) p.owner = owner; if (sc != null) p.site_class = sc; if (t && t.age != null) p.stand_age = t.age; if (t && t.planted != null) p.planted_chance = t.planted;
    return { id: st.id, gen: true, bare: !t, acres: new Map([[cn, acres]]), plots: l4 ? [p] : [] };
  }
  async ground(st, src, owner, cap, plugin) {                                // any other polygon: what the vegetation source holds there (_resolve_plots, _plot_sites)
    const m = await src.meta(), P = await this.place(), ids = src.tif('ids.tif'), units = m.kind === 'units', acc = new Map(), nodata = (await ids.open()).nodata, l4 = await P.tif.l4.open();
    await eachRun(ids, st.geometry, async (tx, ty, runs) => {
      const v = await ids.tile(0, tx, ty), L = l4.levels[0], e = await l4.tile(0, tx, ty); if (L.tw !== ids.levels[0].tw || l4.x0 !== ids.x0 || l4.y0 !== ids.y0) throw new Error('the ecoregions are not on the grid of this source');
      for (const [r, c0, c1, o0] of runs) for (let c = c0, o = o0; c < c1; c++, o++) { const id = v[o]; if (id === nodata) continue; let a = acc.get(id); if (!a) acc.set(id, a = { n: 0, x: 0, y: 0, l4: new Map() }); a.n++; a.x += c + 0.5; a.y += r + 0.5; if (e[o]) a.l4.set(e[o], (a.l4.get(e[o]) || 0) + 1); }
    });
    const inv = !units && !m.pan_only ? await this.inventory(src.id) : null, own = inv && plugin === 'hbad4p' ? await this.tablesOf(src.id) : null;      // (HBAD4P starts from stand tables: those of the plots' measured trees)
    const lost = id => { throw new Error(`the tree file of "${src.id}" is not of this version of the map: it has no plot ${id}`); };
    const pre = units ? 'aes:' : 'ae:', acres = new Map(), bank = units ? await src.units() : null, known = units ? null : (await src.plots()).by_id; let list = [...acc].filter(([id]) => units ? id >= 0 && id <= bank.units : known[id]).map(([id, a]) => ({ id, a, cn: inv ? inv.cn[id] || lost(id) : pre + id, ac: a.n * ACRES })).sort((p, q) => q.ac - p.ac || p.id - q.id); for (const x of list) acres.set(x.cn, x.ac);
    const total = list.length; list = list.slice(0, cap); 
    const [sc, trees] = await Promise.all([this.siteClass(st.geometry), own ? new Map(list.map(x => [x.id, cohort(own.stands[x.cn])])) : inv ? null : this.sourceTrees(src, list.map(x => x.id))]), plots = await Promise.all(list.map(async ({ id, a, cn, ac }) => {
      const [lon, lat] = lonlat(ids.x0 + a.x / a.n * ids.res, ids.y0 - a.y / a.n * ids.res), top = Math.max(0, ...a.l4.values()), k = [...a.l4.keys()].find(q => a.l4.get(q) === top), p = { cn, acres: ac, l4: k ? P.l4[k - 1] : '', lon, lat, soil: await this.soil(lon, lat), ...(trees ? { cohorts: trees.get(id) } : {}) };
      const rec = own && own.records[cn]; if (rec) { if (rec.age != null) p.stand_age = rec.age; p.planted_chance = rec.planted_chance; } if (st.id != null) p.stand = String(st.id); if (owner) p.owner = owner; if (sc != null) p.site_class = sc; return p; }));
    return { id: st.id, gen: false, inv: own ? null : inv, measured: own ? m.name : '', acres, plots, total, idOf: new Map(list.map(x => [x.id, x.cn])) };
  }

  /* ---- the engine ---- */
  async engine(plots, req, plugin, inv = null, measured = '') {                                 // -> per plot the metrics and tallies, the warnings, the harvest log (pan_simulate)
    const r = await this.runSet(plots, req, plugin, inv, 0);
    for (let k = 1; !req.params_id && k < DEFAULTS[plugin].length; k++) {                        // the default sets in turn, for the plots the earlier ones could not place
      const rest = plots.filter(p => r.plots[p.cn] && r.plots[p.cn].status === 'out_of_region'); if (!rest.length) break;
      const r2 = await this.runSet(rest, req, plugin, inv, k); let n = 0;
      for (const p of rest) { const v = r2.plots[p.cn]; if (v && v.status !== 'out_of_region') { r.plots[p.cn] = v; n++; } }
      if (n) {
        const a = (r.engine_info && r.engine_info.params_name) || 'the default set', b = (r2.engine_info && r2.engine_info.params_name) || 'the next default set';
        r.warnings = [...r.warnings, `${n} of ${plots.length} plots lie outside the ecoregions of “${a}” and were run with “${b}”`, ...r2.warnings.filter(w => !r.warnings.includes(w))];
        r.engine_info = { ...r.engine_info, params_name: `${a} + ${b} (outside its ecoregions)` }; r.spsym = { ...r2.spsym, ...r.spsym }; r.bau = mergeBau([r.bau, r2.bau].filter(Boolean)) || r.bau;
      }
    }
    return this.read(r, plots, inv, measured);
  }
  async runSet(plots, req, plugin, inv, k) {                                                    // one engine call with the request's set, or the k-th default
    const P = await this.parameters(req.params_id, plugin, k);
    return this.pool.run({ op: 'simulate', plugin, yaml_id: P.id, plots, plan: req.plan, climate: CLIMATE.includes(plugin) ? req.climate || null : null, seed: 1 }, await this.tables([...new Set(plots.map(p => p.l4).filter(Boolean))].sort(), inv && plots.map(p => p.cn), inv), P);
  }
  read(r, plots, inv, measured) {                                                                 // an engine's answer as the page reads it
    if (measured) r.warnings = r.warnings.map(w => w.startsWith(GENERATED) ? `initial vegetation: ${measured} (each FIA plot's trees as measured, in 1997 to 2022, standing for the ground in 2022 as TreeMap means them; ages read from diameters)` + w.slice(GENERATED.length).replace('state of', 'started in') : w);
    const out = new Map(), counts = {}; for (const p of plots) { const v = r.plots[p.cn]; if (!v) continue; counts[v.status] = (counts[v.status] || 0) + 1; if (v.status === 'ok') out.set(p.cn, v); }
    const moved = inv ? plots.filter(p => inv.visit[p.cn] && out.has(p.cn)) : [], far = moved.map(p => Math.abs(inv.visit[p.cn][0] - inv.visit[p.cn][1])).sort((a, b) => a - b), ac = v => v.reduce((a, p) => a + p.acres, 0);
    if (moved.length) r.warnings.push(`${moved.length} plots (${round(100 * ac(moved) / ac(plots), 1)} % of the area) start from another visit of the same plot, ${far[far.length >> 1]} years from TreeMap's at the median: the curated records lack that visit`);
    const bad = Object.entries(counts).filter(([k]) => k !== 'ok'), nbad = bad.reduce((a, [, v]) => a + v, 0), warnings = [...r.warnings];
    if (nbad) warnings.unshift(`${nbad} of ${plots.length} plots not simulated by Pan: ${bad.map(([k, v]) => v + ' ' + k).join(', ')} (out_of_region = the AOI location is outside the parameter set's ecoregions; no_data = no FIA cohorts and no donor)`);
    return { out, warnings, info: r.engine_info, bau: r.bau, sym: r.spsym };
  }
  async parameters(id, plugin, k = 0) {
    if (id) { const p = this.params.get(id); if (!p) throw new Error(`unknown params_id ${id} — upload the parameter file again (worker restarted?)`); if (p.plugin !== plugin) throw new Error(`the parameter set '${p.name}' is for plugin '${p.plugin}', but the selected engine is '${plugin}'`); return p; }
    if (!DEFAULTS[plugin]) throw new Error(`the engine '${plugin}' does not run in the browser yet`); return this.once(`default ${plugin} ${k}`, async () => { const p = await this.loadParams(new TextDecoder().decode(await this.asset(DEFAULTS[plugin][k]))); return this.params.get(p.params_id); });
  }
  async loadParams(yaml) { const d = await this.pool.run({ op: 'load_params', yaml }, await this.own()); this.params.set(d.params_id, { id: d.params_id, plugin: d.plugin, name: d.name, yaml, described: d }); return d; }
  async defaultParams(plugin) { return (await this.parameters(null, plugin)).described; }

  async simulate(b) {
    const plugin = PLUGIN[b.engine]; if (!plugin) throw new Error(`the engine ${b.engine} does not run in the browser`); const run = this.progress = { total: 1, done: 0, running: true, live: new Map() };
    try { return b.stands ? await this.stands(b, plugin, run) : await this.area(b, plugin); } finally { run.running = false; }
  }
  /* what /api/simprogress answers: the polygons done, and what the oldest of those under way has waited for, once that is long */
  status() {
    const p = this.progress, now = Date.now(); let old = null; for (const x of (p.live || new Map()).values()) if (!old || x.t < old.t) old = x;
    return { total: p.total, done: p.done, running: p.running, ...(old && now - old.t > 15000 ? { wait: { what: old.what, stand: old.stand, s: Math.round((now - old.t) / 1000) } } : {}) };
  }
  /* polygon by polygon (_simulate_stands_response). A polygon that fails is tried once more, then left out and named; when more fail than a twentieth
     (at least 3), the run stops with the first reason. Each polygon's answer is summed into the area's totals as soon as those before it are in, in their
     order, and let go: a run of a thousand stands keeps a thousand small summaries, not a thousand engine answers. */
  async stands(b, plugin, run = this.progress) {
    const n = b.stands.length; if (!n || n > MAX_STANDS) throw new Error(`select 1–${MAX_STANDS} stands (got ${n})`); const map = b.stand_map || ((await this.bundles('stands'))[0] || {}).id, byMap = wantsOwner(b.plan), warnings = [], details = [], notes = []; let info = null, src = null; run.total = n;
    const vegOf = st => st.vegetation || b.vegetation || 'treemap', ownOf = st => vegOf(st) !== 'treemap' && vegOf(st) !== 'source';
    for (const st of b.stands) if (ownOf(st) && st.id < 0) throw new Error(`polygon ${st.id} is not a delineated stand: it has no cohorts of its own (${vegOf(st)})`);
    const area = u => [...u.acres.values()].reduce((a, v) => a + v, 0), keep = new Array(n), failed = [], limit = Math.max(3, Math.ceil(n / 20)), tot = new Totals(); let next = 0, folded = 0, fatal = null, stop = null;
    const stopped = new Promise((_, no) => { stop = no; }); stopped.catch(() => {});
    const fold = () => { for (; folded < n && keep[folded]; folded++) { const k = keep[folded]; for (const x of k.units || []) tot.add(...x); k.units = null; } };
    const once = async (i, st) => {
      const own = ownOf(st); run.live.set(i, { what: 'data', stand: st.id, t: Date.now() });
      const o = byMap ? await this.owner(st.geometry) : null; if (!own && !src) src = this.source(b.source).catch(e => { src = null; throw e; });
      const u = own ? await this.ownStand(st, map, o) : await this.ground(st, await src, o, MAX_PLOTS, plugin); run.live.set(i, { what: 'engine', stand: st.id, t: Date.now() });
      return { u, r: u.plots.length ? await this.engine(u.plots, st.no_harvest === true ? { ...b, plan: noHarvestPlan(b.plan) } : b, plugin, u.inv, u.measured) : { out: new Map(), warnings: [], bau: null, sym: {} } };
    };
    const one = async () => { while (next < n && !fatal) {
      const i = next++, st = b.stands[i]; let got = null, err = null;
      for (let k = 0; k < 2 && !got && !fatal; k++) try { got = await once(i, st); } catch (e) { err = e; }
      run.live.delete(i); if (fatal) return;
      if (!got) { failed.push([st.id, String(err && err.message || err)]); keep[i] = { failed: true }; if (failed.length >= limit) { fatal = new Error(failed[0][1] + (failed.length > 1 ? ` (and ${failed.length - 1} more stands failed)` : '')); stop(fatal); return; } }
      else {
        const { u, r } = got, ac = area(u), units = [...r.out].map(([cn, v]) => [v, u.acres.get(cn), r.sym]), [, cycles] = series(units, b.plan.period), mapv = {};
        for (const [k, [f]] of Object.entries(SIM)) mapv[k] = Array.from({ length: cycles.length }, (_, c) => { let s = 0, d = 0; for (const [v, a] of units) { const q = v.metrics[c], x = q ? num(q[f]) : NaN; if (!isNaN(x)) { s += x * a; d += a; } } return d > 0 ? s / d : NaN; });
        keep[i] = { id: u.id, ac, gen: u.gen, bare: u.bare, nsim: r.out.size, warnings: r.warnings, info: r.info, bau: r.bau, units, sum: { id: u.id, area_ac: r1(ac), nplots: u.acres.size, nplots_sim: r.out.size, cycles, map: mapv } };
      }
      run.done++; fold();
    } };
    await Promise.race([Promise.all(Array.from({ length: Math.min(n, 2 * this.pool.size) }, one)), stopped]); if (fatal) throw fatal; if (failed.length === n) throw new Error(failed[0][1] + (n > 1 ? ` (and the other ${n - 1} polygons failed too)` : '')); fold();
    const ok = keep.filter(k => !k.failed), totalAll = ok.reduce((a, k) => a + k.ac, 0);
    for (const k of ok) { if (k.info) info = k.info; for (const w of k.warnings) if (w.startsWith('Pan volumes')) { if (!warnings.includes(w)) warnings.push(w); } else notes.push([k.id, w, k.ac]); }
    summarise(warnings, details, notes, n, totalAll);
    const nocut = ok.filter(k => b.stands.some(st => st.id === k.id && st.no_harvest === true)); if (nocut.length && cuts(b.plan)) warnings.push(`${nocut.length} of ${n} stands are not harvestable (riparian zone; ${Math.round(nocut.reduce((a, k) => a + k.ac, 0))} acres): the plan's cutting was not applied to them`);
    const sums = ok.map(k => k.sum), none = ok.filter(k => !k.nsim), [ncyc, cycles, dist] = tot.out(b.plan.period), domains = {}; for (const k of Object.keys(SIM)) { const v = sums.flatMap(s => s.map[k]).filter(x => !isNaN(x)), lo = Math.min(...v), hi = Math.max(...v); if (isFinite(lo) && hi > lo) domains[k] = [Math.floor(lo), Math.ceil(hi)]; }
    const label = id => id < 0 ? 'patch ' + -id : String(id), g = none.filter(u => u.gen).map(u => label(u.id)), s = none.filter(u => !u.gen).map(u => label(u.id)), bare = ok.filter(k => k.gen && k.bare).length;
    if (failed.length) warnings.unshift(`${failed.length} of ${n} polygons could not be simulated and are left out: ` + failed.map(([id, w]) => `${label(id)} (${w})`).join('; '));
    if (g.length) warnings.push("not simulated (no L4 ecoregion at the centroid, or outside the parameter set's ecoregions): stand(s) " + g.join(', ')); if (s.length) warnings.push('nothing of the vegetation source simulated for ' + s.join(', ') + " (none of its pixels or micro-stands there, e.g. harvested; or plots outside the parameter set's ecoregions)");
    if (bare) warnings.push(`${bare} stand(s) have no generative cohorts (not in the generative map, or bare); they start empty (regeneration only)`);
    return { plan: b.plan.name, source: 'stands', nstands: sums.length, nplots_aoi: sums.reduce((a, x) => a + x.nplots, 0), nplots_sim: tot.n, capped: false, acres: r1(sums.reduce((a, x) => a + x.area_ac, 0)), sim_acres: r1(tot.acres), ncycles: ncyc, period: b.plan.period, cycles, dist, domains, ppe: null,
      engine: b.engine, warnings, warning_details: details, engine_info: info, image: null, bau: mergeBau(ok.map(k => k.bau)), stands: sums.map(x => ({ ...x, map: Object.fromEntries(Object.entries(x.map).map(([k, v]) => [k, v.map(y => isNaN(y) ? null : round(y, 2))])) })) };
  }
  async area(b, plugin) {                                            // one drawn area as a whole, with its picture (_simulate_response)
    const src = await this.source(b.source), m = await src.meta(), cap = m.kind === 'units' ? MAX_UNITS : MAX_PLOTS, own = wantsOwner(b.plan) ? await this.owner(b.geometry) : null, u = await this.ground({ id: null, geometry: b.geometry }, src, own, cap, plugin); if (!u.plots.length) throw new Error('nothing of the vegetation source lies in this area');
    const r = await this.engine(u.plots, b, plugin, u.inv, u.measured), pre = GENERATED, how = m.kind === 'units' ? "micro-stands, each a stand table read from the stand embedding: the model's decoded tables at the latent's draws, weighted" : 'micro-stands, each the stand table of an FIA plot drawn by its AlphaEarth vectors';
    const warnings = r.warnings.map(w => w.startsWith(pre) ? `initial vegetation: ${m.name} (${how}; TreeMap-independent)` + w.slice(pre.length) : w); if (own) warnings.push(`harvest prescriptions: the owner class of most of the area's forest on the ownership map (${own}) is used for all of it; select stands to give each stand its own class`);
    const units = [...r.out].map(([cn, v]) => [v, u.acres.get(cn), r.sym]), [ncyc, cycles, dist] = series(units, b.plan.period), domains = {};
    for (const [k, [f]] of Object.entries(SIM)) { let lo = Infinity, hi = -Infinity; for (const [v] of units) for (const q of v.metrics) { const x = num(q[f]); if (x < lo) lo = x; if (x > hi) hi = x; } if (isFinite(lo) && hi > lo) domains[k] = [Math.floor(lo), Math.ceil(hi)]; }
    const image = ncyc ? await this.pictures(b.geometry, src, u.idOf, r.out, domains, ncyc) : null;
    return { plan: b.plan.name, nplots_aoi: u.total, nplots_sim: r.out.size, capped: u.total > cap, acres: r1([...u.acres.values()].reduce((a, v) => a + v, 0)), sim_acres: r1(units.reduce((a, x) => a + x[1], 0)), ncycles: ncyc, period: b.plan.period, cycles, dist, domains, ppe: null, engine: b.engine, warnings, engine_info: r.info, bau: mergeBau([r.bau]), image };
  }
  async pictures(g, src, idOf, out, domains, ncyc) {                 // the area's pixels coloured by each metric at each cycle (_render_sim_images)
    const bb = bbox(g), X = l => l / 180 * HALF, Y = p => 6378137 * Math.atanh(Math.sin(p * Math.PI / 180)), x0 = X(bb.west), x1 = X(bb.east), y0 = Y(bb.south), y1 = Y(bb.north), wm = Math.max(x1 - x0, 1), hm = Math.max(y1 - y0, 1), top = Math.max(wm, hm), L = Math.min(Math.max(Math.round(top / 30), 128), 1200), w = Math.max(1, Math.round(wm / top * L)), h = Math.max(1, Math.round(hm / top * L));
    const tif = src.tif('ids.tif'), T = await tif.open(), l = T.levels[0], ids = new Uint32Array(w * h).fill(NONE), inside = fillMask(g, w, h, (lon, lat) => [(X(lon) - x0) / wm * w, (y1 - Y(lat)) / hm * h]), want = new Map(), at = new Int32Array(w * h);
    for (let r = 0, o = 0; r < h; r++) { const lat = Math.asin(Math.tanh((y1 - (r + 0.5) / h * hm) / 6378137)) * 180 / Math.PI; for (let c = 0; c < w; c++, o++) { if (!inside[o]) continue; const [px, py] = Albers.to((x0 + (c + 0.5) / w * wm) / HALF * 180, lat), q = Math.floor((px - T.x0) / T.res), s = Math.floor((T.y0 - py) / T.res); if (q < 0 || s < 0 || q >= l.width || s >= l.height) continue; const tx = Math.floor(q / l.tw), ty = Math.floor(s / l.th), k = tx + ',' + ty; let e = want.get(k); if (!e) want.set(k, e = { tx, ty, px: [] }); e.px.push(o); at[o] = (s - ty * l.th) * l.tw + q - tx * l.tw; } }
    for (const e of want.values()) { const v = await T.tile(0, e.tx, e.ty); for (const o of e.px) ids[o] = v[at[o]]; }
    const token = ++this.token, by = new Map([...idOf].map(([id, cn]) => [id, out.get(cn)])), files = []; for (const [k, [f, cmap]] of Object.entries(SIM)) { if (!domains[k]) continue; const [lo, hi] = domains[k]; for (let c = 0; c < ncyc; c++) {
      const col = new Map([...by].map(([id, v]) => { const x = v && v.metrics[c] ? num(v.metrics[c][f]) : NaN; return [id, isNaN(x) ? 0 : colour(cmap, (x - lo) / (hi - lo))]; })), px = new Uint32Array(w * h); for (let o = 0; o < px.length; o++) px[o] = col.get(ids[o]) || 0; files.push([`/simimage/${token}/${k}/${c}.png`, await encodePng(px, w, h)]); } }
    if (this.images) await this.images(files, token); return { token, width: w, height: h, corners: [[bb.west, bb.north], [bb.east, bb.north], [bb.east, bb.south], [bb.west, bb.south]], metrics: Object.keys(SIM).filter(k => domains[k]) };
  }
  async climatePreview(b) { const src = await this.source(b.source), u = await this.ground({ id: null, geometry: b.geometry }, src, null, MAX_PLOTS); if (!u.plots.length) return { error: 'no plots resolved in the AOI' }; return this.pool.run({ op: 'climate_preview', plots: u.plots, climate: b.climate || null, start_year: b.start_year || 2025, years: b.years || 100 }, await this.tables([...new Set(u.plots.map(p => p.l4).filter(Boolean))].sort())); }
}
const CUT_KINDS = ['harvest', 'thin', 'bau_harvest', 'rx_harvest'], cuts = plan => (plan.actions || []).some(a => CUT_KINDS.includes(a.kind));      // (Server.jl _CUT_KINDS)
const noHarvestPlan = plan => ({ ...plan, actions: (plan.actions || []).filter(a => !CUT_KINDS.includes(a.kind)) });   // a stand that is not harvestable (a riparian stand, standmap G78) runs without the plan's cutting
const wantsOwner = plan => (plan.actions || []).some(a => (a.kind === 'rx_harvest' || a.kind === 'bau_harvest') && a.owner === 'map');
/* the notes of many stands, one line a kind of note (_summarise_stand_notes!) */
function summarise(warnings, details, notes, nstands, total) {
  const kinds = new Map(), given = new Set(); let uses = 0, acres = 0;
  for (const [id, x, ac] of notes) { details.push(`stand ${id}: ${x}`); const m = /^(\d+) plots \(([\d.]+) % of the area\) have no curated FIA cohorts/.exec(x); if (m) { given.add(id); uses += +m[1]; acres += ac * m[2] / 100; continue; } const k = x.replace(/[\d.]+/g, '#'); if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push([id, x]); }
  if (given.size) warnings.push(`${given.size} of ${nstands} stands include FIA plots without curated cohorts (mostly pre-2008 visits; ${uses} plot-uses, ${(100 * acres / Math.max(total, 1e-9)).toFixed(1)} % of the selected area): their vegetation comes from TreeMap donor plots of the same forest type`);
  for (const v of kinds.values()) warnings.push(v.length === 1 ? `stand ${v[0][0]}: ${v[0][1]}` : `${v.length} stands, the first of them: ${v[0][1]} (see details)`);
}
/* the area's totals by cycle and its trees by species and 2-inch class (_series) */
class Totals {                                                       // the sums of _series, filled unit by unit (in the units' order, so that the sums are the same)
  constructor() { this.c = []; this.len = 0; this.acres = 0; this.n = 0; }
  add(v, a, sym) {
    this.n++; this.acres += a; this.len = Math.max(this.len, v.metrics.length);
    for (let i = 0; i < v.metrics.length; i++) { const m = v.metrics[i]; if (!m) continue; const t = this.c[i] || (this.c[i] = { baw: 0, w: 0, vol: 0, rem: 0, ct: 0, cl: 0, agg: new Map() });
      t.baw += m.ba * a; t.w += a; t.vol += num(m.tcuft) * a; t.rem += num(m.rem_tcuft) * a; if (m.carbon_total != null) t.ct += m.carbon_total * a * HA_AC; if (m.carbon_live_ag != null) t.cl += m.carbon_live_ag * a * HA_AC;
      for (const [s, lo, c, b] of v.dist[m.year] || []) { const k = s + ' ' + lo, x = t.agg.get(k) || { spcd: s, symbol: sym[s] || '', dbh_lo: lo, count: 0, ba: 0 }; x.count += c * a; x.ba += b * a; t.agg.set(k, x); } }
  }
  out(period) {
    const cycles = [], dist = [];
    for (let i = 0; i < this.len; i++) { const t = this.c[i] || { baw: 0, w: 0, vol: 0, rem: 0, ct: 0, cl: 0, agg: new Map() };
      cycles.push({ cycle: i, elapsed: i * period, ba_ac: t.w > 0 ? r1(t.baw / t.w) : 0, volume: round(t.vol), removed_volume: round(t.rem), carbon_total: r1(t.ct), carbon_live_ag: r1(t.cl) }); dist.push([...t.agg.values()].map(x => ({ ...x, count: r1(x.count), ba: r1(x.ba) }))); }
    return [this.len, cycles, dist];
  }
}
function series(units, period) { const t = new Totals(); for (const [v, a, sym] of units) t.add(v, a, sym); return t.out(period); }
/* the harvest logs of many runs as one (bau_merge) */
function mergeBau(logs) {
  logs = logs.filter(Boolean); if (!logs.length) return null; const a = logs[0], n = a.replicates, KS = [...new Set(logs.flatMap(l => l.kinds || ['clearcut', 'thinning', 'other cutting']))], add = v => v.reduce((x, y) => x + y, 0), of = f => Object.fromEntries(KS.map(k => [k, f(k)]));
  const cycles = a.cycles.map((c, i) => { const runs = of(k => Array.from({ length: n }, (_, r) => add(logs.map(l => +((l.cycles[i].acres_runs || {})[k] || [])[r] || 0)))); return { cycle: c.cycle, acres_runs: runs, acres: of(k => add(runs[k]) / n), acres_min: of(k => Math.min(...runs[k])), acres_max: of(k => Math.max(...runs[k])), units: of(k => add(logs.map(l => +(l.cycles[i].units || {})[k] || 0))) }; });
  const seen = new Set(), models = logs.map(l => l.model).filter(m => { const k = `${m.made || ''}${m.intervals || ''}`; return seen.has(k) ? false : seen.add(k); });
  const out = { model: a.model, replicates: n, period: a.period, settings: a.settings, kinds: KS, generator: a.generator || 'survival model', models, models_mixed: models.length > 1, area_acres: add(logs.map(l => l.area_acres)), units: add(logs.map(l => l.units)), cycles };
  if (a.cut_by_rule) { const cut = {}, at = {}, own = {}; for (const l of logs) { for (const [r, v] of Object.entries(l.cut_by_rule || {})) { const c = cut[r] || (cut[r] = { acres: 0, units: 0 }); c.acres += v.acres; c.units += v.units; } for (const [r, v] of Object.entries(l.acres_by_rule_at_start || {})) at[r] = (at[r] || 0) + v; for (const [o, v] of Object.entries(l.acres_by_owner || {})) own[o] = (own[o] || 0) + v; } Object.assign(out, { cut_by_rule: cut, acres_by_rule_at_start: at, acres_by_owner: own }); }
  return out;
}
/* a micro-stand's statistics as cohorts (Units.jl: weights, table, pool_minor, cohorts) */
function unitCohorts(U, X, mean) {
  const l = new Float64Array(U.bank), S = new Float64Array(U.slots), B = new Float64Array(U.slots), H = new Float64Array(U.slots), C = new Float64Array(U.slots); let top = -Infinity, sum = 0;
  for (let j = 0, g = 0; j < U.bank; j++) { let s = U.c[j]; for (let a = 0; a < U.k; a++) s += U.G[g++] * (mean[a] - U.centre[a]); l[j] = s; if (s > top) top = s; } for (let j = 0; j < U.bank; j++) sum += l[j] = Math.exp(l[j] - top);
  for (let j = 0, o = 0; j < U.bank; j++) { const w = l[j] / sum; if (w < 1e-13) { o += U.slots; continue; } for (let s = 0; s < U.slots; s++, o++) { S[s] += w * U.stems[o]; B[s] += w * U.ba[o]; H[s] += w * X.sh[o]; C[s] += w * X.sc[o]; } }
  const by = new Map(), byg = new Map(), lead = {}, minor = new Set(); if (X.minor > 0) { for (let s = 0; s < U.slots; s++) { const y = U.slot_sym[s], k = X.slot_group[s] + ' ' + y; by.set(y, (by.get(y) || 0) + B[s]); byg.set(k, (byg.get(k) || 0) + B[s]); } let t = 0; for (const v of by.values()) t += v;
    for (const k of [...byg.keys()].sort((p, q) => byg.get(q) - byg.get(p) || (p.split(' ')[1] < q.split(' ')[1] ? -1 : 1))) { const [g, y] = k.split(' '); if (!(g in lead)) lead[g] = y; } for (const [y, v] of by) if (!(v >= X.minor * t)) minor.add(y); }
  const acc = new Map(); for (let s = 0; s < U.slots; s++) { if (!(S[s] > 0)) continue; const y = minor.has(U.slot_sym[s]) ? lead[X.slot_group[s]] : U.slot_sym[s], k = y + ' ' + s % U.classes, a = acc.get(k); if (a) { a.n += S[s]; a.b += B[s]; a.h += H[s]; a.c += C[s]; } else acc.set(k, { y, g: X.slot_group[s], n: S[s], b: B[s], h: H[s], c: C[s] }); }
  const rows = [...acc.values()].sort((p, q) => q.b - p.b), tb = rows.reduce((a, r) => a + r.b, 0), ts = rows.reduce((a, r) => a + r.n, 0), out = []; let cb = 0, cs = 0;
  for (const r of rows) { if (cb >= X.keep * tb && cs >= X.keep * ts) break; cb += r.b; cs += r.n; const d = Math.sqrt(r.b / (0.005454 * r.n)), [a, sl] = X.age[r.g]; out.push({ sym: r.y, age: r1(Math.exp(a + sl * Math.log(d)) + X.to_bh), tph: r.n * X.ac_ha, qmd_cm: round(d * 2.54, 2), ht_m: round(r.h / r.n * 0.3048, 2), cr: round(r.c / r.n / 100, 3) }); }
  for (const r of out) r.tph = round(r.tph * tb / cb, 3); return out;
}
if (typeof module !== 'undefined') module.exports = { Simulator, shape, lonlat, unitCohorts, mergeBau, series, noHarvestPlan };
