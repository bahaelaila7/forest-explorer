/* The FIA plots and their trees' trajectories, answered from a bundle (scripts/stream/build_fia.py) by the rules of src/FiaTrajectories.jl: options, the
   plots in a window, a plot by its key, and the chart of one plot. One difference: where a plot has more trees than the chart shows, the server draws
   its sample with the database's own generator; here the sample is drawn by a hash of the tree's number (as fixed, not the same trees). */
const FIA_LABEL = { curated: 'Curated (rule-based completion)', nimiwae: 'NIMIWAE median (Georgia, provisional)', nimiwae_draw: 'NIMIWAE one posterior draw (Georgia, provisional)', nimiwae_tg: 'NIMIWAE triple-goal (Georgia, provisional)' };
const FIA_LEAD = ['phantom_backfill', 'nimiwae_pre'], FIA_IMPUTED = ['phantom_backfill', 'gap_interpolated', 'nimiwae_pre', 'nimiwae_gap', 'nimiwae_post'], FIA_MAX = 5000, FIA_OWN = { 10: 'USFS', 20: 'Other federal', 30: 'State/local', 40: 'Private' };
const FIA_AXES = [['drybio_g', 'Biomass (g)', 'AG dry biomass (g / tree)', 'g'], ['age_calc', 'Age \u2014 Selected', 'Age \u2014 selected (yr)', 'yr'], ['age_totage', 'Age \u2014 TOTAGE', 'Age \u2014 TOTAGE (yr)', 'yr'], ['age_stdage', 'Age \u2014 STDAGE', 'Age \u2014 STDAGE (yr)', 'yr'],
  ['age_estage', 'Age \u2014 estage', 'Age \u2014 estage (yr)', 'yr'], ['age_model', 'Age \u2014 ML model', 'Age \u2014 ML model (yr)', 'yr'], ['dia', 'Diameter (in)', 'Diameter (in)', 'in'], ['ht', 'Height (ft)', 'Height (ft)', 'ft']];
const FIA_ECO = [['epa_l3', 'EPA L3', 'e3'], ['epa_l4', 'EPA L4', 'e4'], ['ecosubcd', 'Ecosubcd', 'es']], FIA_COLOR = ['species_symbol', 'land_use', 'terminal_fate', 'cut_event_type', 'owngrpcd', 'sftwd_hrdwd', 'cycle', 'age_source', 'spcd_changed'], FIA_REPR = ['all', 'first', 'last'];
const FIA_NIM_AGE = { nimiwae: ['Age \u2014 NIMIWAE (median)', 'Age \u2014 NIMIWAE posterior median (yr)'], nimiwae_draw: ['Age \u2014 NIMIWAE (one draw)', 'Age \u2014 NIMIWAE, one posterior draw (yr)'], nimiwae_tg: ['Age \u2014 NIMIWAE (triple-goal)', 'Age \u2014 NIMIWAE triple-goal (yr)'] };
const FIA_CURATED_AGE = ['age_totage', 'age_stdage', 'age_estage', 'age_model'];
const fiaAxisLabel = (s, id, t) => !FIA_NIM_AGE[s] ? t : id === 'age_calc' ? FIA_NIM_AGE[s][0] : FIA_CURATED_AGE.includes(id) ? t + ' (curated)' : t;
const fiaAxisTitle = (s, id, t) => !FIA_NIM_AGE[s] ? t : id === 'age_calc' ? FIA_NIM_AGE[s][1] : FIA_CURATED_AGE.includes(id) ? t.replace(' (yr)', ' (curated, yr)') : t;
const TAB10 = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf'], TAB20B = ['#aec7e8', '#ffbb78', '#98df8a', '#ff9896', '#c5b0d5', '#c49c94', '#f7b6d2', '#393b79', '#dbdb8d', '#9edae5'], PAL20 = [...TAB10.slice(0, 7), '#636b2f', ...TAB10.slice(8), ...TAB20B];
function fiaHash(t) { let h = 2166136261; for (const c of new TextEncoder().encode(t)) h = Math.imul(h ^ c, 16777619) >>> 0; return h; }
function fiaHashColor(l) {
  const h = fiaHash(l), hue = h % 360, li = [0.40, 0.52, 0.64][Math.floor(h / 360) % 3], c = (1 - Math.abs(2 * li - 1)) * 0.62, x = c * (1 - Math.abs((hue / 60) % 2 - 1)), m = li - c / 2;
  const rgb = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + rgb.map(v => Math.min(Math.max(Math.round(255 * (v + m)), 0), 255).toString(16).padStart(2, '0')).join('');
}
const fiaColor = (lv, l) => { const k = lv.indexOf(l); return k < 0 ? fiaHashColor(l) : lv.length <= 10 ? TAB10[k] : k < 20 ? PAL20[k] : fiaHashColor(l); };
const FIA_MARK = { alive_censored: ['circle', false], dead_natural: ['triangle-down', true], dead_disturbance: ['cross', true], silvicultural_death: ['square', true], harvest_inferred: ['square', false], disappeared_inferred_removal: ['diamond', false], diverted_landuse: ['diamond', true], nimiwae_alive: ['circle', false], nimiwae_died: ['triangle-down', false], nimiwae_cut: ['square', false] };
const r7 = v => Number(v.toPrecision(7)), r5 = v => Math.round(v * 1e5) / 1e5, lstr = v => v == null ? null : String(v);
function fiaFit(xs, ys, logx, logy) {
  if (xs.length < 2) return null; const p = xs.map((x, i) => [logx ? Math.log10(x) : x, logy ? Math.log10(ys[i]) : ys[i]]).filter(q => Number.isFinite(q[0]) && Number.isFinite(q[1])), n = p.length; if (n < 2) return null;
  const lo = p.reduce((a, q) => Math.min(a, q[0]), Infinity), hi = p.reduce((a, q) => Math.max(a, q[0]), -Infinity); if (!(hi > lo)) return null;
  const mx = p.reduce((a, q) => a + q[0], 0) / n, my = p.reduce((a, q) => a + q[1], 0) / n, b = p.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0) / p.reduce((a, q) => a + (q[0] - mx) ** 2, 0), a0 = my - b * mx;
  const ssr = p.reduce((a, q) => a + (q[1] - b * q[0] - a0) ** 2, 0), sst = p.reduce((a, q) => a + (q[1] - my) ** 2, 0), gx = Array.from({ length: 100 }, (_, i) => lo + (hi - lo) * i / 99), gy = gx.map(x => b * x + a0);
  return { slope: b, intercept: a0, r2: sst > 0 ? 1 - ssr / sst : null, n, logx, logy, x: gx.map(v => r7(logx ? 10 ** v : v)), y: gy.map(v => r7(logy ? 10 ** v : v)) };
}
class FiaPlots {
  constructor(store) { this.z = store; this.memo = new Map(); }
  once(k, f) { if (!this.memo.has(k)) this.memo.set(k, f().catch(e => { this.memo.delete(k); throw e; })); return this.memo.get(k); }
  index() { return this.once('index', async () => JSON.parse(await this.z.text('index.json'))); }
  async source(s) { s = s || 'curated'; const ix = await this.index(); if (!FIA_LABEL[s]) throw new Error('unknown source: ' + s); if (!ix.sources.includes(s)) throw new Error(`the source '${s}' is not in this data set`); return s; }
  summary(s) { return this.once('sum ' + s, async () => { const S = JSON.parse(await this.z.text(s + '.summary.json')); S.order = S.lon.map((_, i) => i).sort((a, b) => S.lon[a] - S.lon[b] || a - b); S.at = new Map(S.key.map((k, i) => [k, i])); return S; }); }
  filters(o, S, lenient = false) {
    const g = k => o == null ? null : o[k], list = v => v == null ? [] : typeof v === 'string' ? v.split(',').map(t => t.trim()).filter(Boolean) : v.map(String), none = v => v == null || ['', '(all)', 'all'].includes(v) ? '' : String(v), O = S.options;
    const chk = (v, ok, what) => { const bad = v.filter(x => !ok.includes(x)); if (bad.length && !lenient) throw new Error(`unknown ${what}: ${bad[0]}`); return v.filter(x => ok.includes(x)); };
    const eco = FIA_ECO.find(e => e[0] === (g('eco_field') || 'epa_l3')); if (!eco) throw new Error('unknown ecoregion level: ' + g('eco_field'));
    const one = (v, ok, what) => v === '' ? [] : chk([v], ok, what), cy = none(g('cycle'));
    return { sps: chk(list(g('species')), O.sps, 'species'), lu: chk(list(g('land_use')), O.lu, 'land use'), ce: chk(list(g('cut_event')), O.ce, 'cut event'), tf: chk(list(g('fate')), O.tf, 'terminal fate'), og: chk(list(g('own')).map(Number), O.og, 'ownership'),
      sh: one(none(g('swhw')), O.sh, 'soft/hardwood'), cy: cy === '' || +cy === 0 ? [] : chk([+cy], O.cy, 'cycle'), ecoKey: eco[2], eco: one(g('eco_val') ? String(g('eco_val')) : '', O[eco[2]], 'ecoregion') };
  }
  select(S, f, w, s, e, n) {
    const sets = ['sps', 'lu', 'ce', 'tf', 'og', 'sh', 'cy'].filter(k => f[k].length).map(k => [S[k], new Set(f[k].map(v => S.options[k].indexOf(v)))]), eco = f.eco.length ? S.options[f.ecoKey].indexOf(f.eco[0]) : -1;
    return S.order.filter(i => S.lon[i] >= w && S.lon[i] <= e && S.lat[i] >= s && S.lat[i] <= n && (eco < 0 || S[f.ecoKey][i] === eco) && sets.every(([col, want]) => col[i].some(v => want.has(v))));
  }
  async options(source) {
    const s = await this.source(source), S = await this.summary(s), ix = await this.index(), O = S.options, cnt = new Map(); for (const l of S.sps) for (const x of l) cnt.set(x, (cnt.get(x) || 0) + 1);
    return { n_plots: S.key.length, species: O.sps.map((id, i) => ({ id, plots: cnt.get(i) || 0 })), land_use: O.lu, cut_event: O.ce, fate: O.tf, own: O.og.map(id => ({ id, label: FIA_OWN[id] || String(id) })), swhw: O.sh, cycle: O.cy, eco_fields: FIA_ECO.map(([id, label, k]) => ({ id, label, values: O[k] })),
      axes: FIA_AXES.map(([id, label, title, unit]) => ({ id, label: fiaAxisLabel(s, id, label), title: fiaAxisTitle(s, id, title), unit })), color_by: FIA_COLOR, reprs: FIA_REPR, max_points: FIA_MAX, db: 'streamed', source: s, source_label: FIA_LABEL[s],
      sources: Object.keys(FIA_LABEL).map(id => ({ id, label: FIA_LABEL[id], available: ix.sources.includes(id) })), defaults: { x: 'age_calc', y: 'drybio_g', color_by: 'species_symbol', max_traj: 300, repr: 'all', imputed: true } };
  }
  async points(b) {
    const s = await this.source(b.source), S = await this.summary(s); let idx = this.select(S, this.filters(b, S), +b.west, +b.south, +b.east, +b.north); const total = idx.length, truncated = total > FIA_MAX;
    if (truncated) { const step = total / FIA_MAX, pick = new Set(), even = v => { const r = Math.round(v); return Math.abs(v % 1) === 0.5 && r % 2 ? r - 1 : r; }; for (let k = 0; 1 + k * step <= total; k++) pick.add(even(1 + k * step)); idx = [...pick].map(k => idx[k - 1]); }
    return { n_match: total, shown: idx.length, truncated, cap: FIA_MAX, points: idx.map(i => ({ key: S.key[i], lat: r5(S.lat[i]), lon: r5(S.lon[i]), n_trees: S.nt[i], n_visits: S.nv[i], species: S.sps[i].slice(0, 5).map(x => S.options.sps[x]) })) };
  }
  async locate(source, key) { const S = await this.summary(await this.source(source)), i = S.at.get(key); if (i == null) throw new Error('unknown plot: ' + key); return { key, lat: r5(S.lat[i]), lon: r5(S.lon[i]), n_trees: S.nt[i], n_visits: S.nv[i] }; }
  async rows(s, S, i) {                                            // a plot's tree records, as columns
    const a = i ? S.ends[i - 1] : 0, b = await this.z.read(s + '.trees', a, S.ends[i] - 1), t = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
    return Object.fromEntries((await this.index()).cols.map((c, k) => [c, t[k]]));
  }
  async trajectories(b) {
    const s = await this.source(b.source), S = await this.summary(s), key = b.plot || '', i = S.at.get(key); if (i == null) throw new Error('unknown plot: ' + key);
    const f = this.filters(b.filters, S, !!b.lenient), o = b.options || {}, og = (k, d) => o[k] == null ? d : o[k], x = og('x', 'age_calc'), y = og('y', 'drybio_g'), ax = FIA_AXES.find(a => a[0] === x), ay = FIA_AXES.find(a => a[0] === y); if (!ax || !ay) throw new Error('unknown axis');
    const cby = og('color_by', 'species_symbol'), repr = og('repr', 'all'); if (!FIA_COLOR.includes(cby)) throw new Error('unknown colour-by: ' + cby); if (!FIA_REPR.includes(repr)) throw new Error('unknown points mode: ' + repr);
    const maxT = Math.min(Math.max(Math.trunc(+og('max_traj', 300)), 1), 5000), imputed = !!og('imputed', true), deriv = !!og('derivative', false), logx = !!og('logx', false), logy = !!og('logy', false), D = await this.rows(s, S, i), n = D.subp.length, num = v => v == null ? null : +v;
    const test = [['species_symbol', f.sps], ['land_use', f.lu], ['cut_event_type', f.ce], ['terminal_fate', f.tf], ['owngrpcd', f.og, num], ['sftwd_hrdwd', f.sh], ['cycle', f.cy, num]].filter(t => t[1].length), ecoOk = !f.eco.length || S[f.ecoKey][i] === S.options[f.ecoKey].indexOf(f.eco[0]);
    let groups = []; for (let r = 0; r < n; r++) { const id = D.subp[r] + '-' + D.tree[r]; if (!r || groups[groups.length - 1].id !== id) groups.push({ id, rows: [] }); groups[groups.length - 1].rows.push(r); }
    groups = groups.filter(g => ecoOk && g.rows.some(r => test.every(([c, v, as]) => v.includes(as ? as(D[c][r]) : D[c][r])))); const n_match = groups.length;
    if (b.trees) { const want = new Set(b.trees.map(String)); groups = groups.filter(g => want.has(g.id)); }
    else if (n_match > maxT) { const keep = new Set([...groups].sort((p, q) => fiaHash(key + ' ' + p.id) - fiaHash(key + ' ' + q.id)).slice(0, maxT)); groups = groups.filter(g => keep.has(g)); }
    const O = S.options, plot = { key, lat: r5(S.lat[i]), lon: r5(S.lon[i]), n_trees: S.nt[i], n_visits: S.nv[i], first_year: S.y0[i], last_year: S.y1[i], epa_l3: O.e3[S.e3[i]] || '', epa_l4: O.e4[S.e4[i]] || '', ecosubcd: O.es[S.es[i]] || '', land_use: S.lu[i].map(v => O.lu[v]), cut_events: S.ce[i].map(v => O.ce[v]),
      ownership: S.og[i].map(v => FIA_OWN[O.og[v]] || String(O.og[v])), cycles: S.cy[i].map(v => O.cy[v]), species: S.sps[i].slice(0, 12).map(v => O.sps[v]) };
    const xt = fiaAxisTitle(s, x, ax[2]), yt = fiaAxisTitle(s, y, ay[2]), der = deriv && repr === 'all';
    const meta = { source: s, plot, n_match, x, y, color_by: cby, repr, x_title: xt + (logx ? '  (log)' : ''), y_title: (der ? `\u0394(${yt}) / \u0394(${ax[3]})` : yt) + (logy ? '  (log)' : ''), derivative: der, logx, logy, imputed };
    if (!groups.length) return { ...meta, n_plotted: 0, sampled: false, levels: [], trees: [], fit: null };
    const glv = (await this.index()).levels[cby], X = D[x], Y = D[y], ok = r => X[r] != null && Y[r] != null, cl = l => l == null ? '#808080' : fiaColor(glv, l), trees = [], fx = [], fy = [], used = new Set();
    const term = (r, px, py, j) => { const fate = String(D.terminal_fate[r]), m = FIA_MARK[fate] || ['circle', false]; return { x: r7(px[j]), y: r7(py[j]), fate, shape: m[0], filled: m[1] }; };
    for (const { id, rows: all } of groups) {
      if (repr !== 'all') {                                        // one real measurement a tree
        const rows = all.filter(r => ok(r) && D.intro_type[r] === 'real'); if (!rows.length) continue; const q = repr === 'first' ? rows[0] : rows[rows.length - 1], lv = lstr(D[cby][q]); if (lv != null) used.add(lv);
        trees.push({ id, lv, color: cl(lv), segs: [], dot: true, dotxy: [r7(X[q]), r7(Y[q])], imp: [], term: null }); fx.push(X[q]); fy.push(Y[q]); continue;
      }
      const rows = all.filter(ok); if (!rows.length) continue; const q = rows.find(r => D[cby][r] != null), lv = q == null ? null : lstr(D[cby][q]), px = rows.map(r => X[r]), py = rows.map(r => Y[r]);
      if (deriv) {
        if (rows.length < 2) continue; const qx = [], qy = []; for (let j = 1; j < rows.length; j++) if (px[j] > px[j - 1]) { qx.push(px[j]); qy.push((py[j] - py[j - 1]) / (px[j] - px[j - 1])); } if (!qx.length) continue;
        if (lv != null) used.add(lv); trees.push({ id, lv, color: cl(lv), segs: [{ dash: false, x: qx.map(r7), y: qy.map(r7) }], dot: false, imp: [], term: null }); fx.push(...qx); fy.push(...qy); continue;
      }
      if (lv != null) used.add(lv); const intro = rows.map(r => D.intro_type[r]); fx.push(...px); fy.push(...py);
      if (rows.length < 2) { trees.push({ id, lv, color: cl(lv), segs: [], dot: true, dotxy: [r7(px[0]), r7(py[0])], imp: [], term: term(rows[0], px, py, 0) }); continue; }
      let k = intro.findIndex(t => !FIA_LEAD.includes(t)); if (k < 0) k = intro.length; const seg = (dash, a, z) => ({ dash, x: px.slice(a, z).map(r7), y: py.slice(a, z).map(r7) });
      const ti = rows.findIndex(r => D.is_terminal[r] === true);
      trees.push({ id, lv, color: cl(lv), segs: k > 0 && k < px.length ? [seg(true, 0, k + 1), seg(false, k)] : [seg(false, 0)], dot: false, imp: imputed ? intro.flatMap((t, j) => FIA_IMPUTED.includes(t) ? [[r7(px[j]), r7(py[j])]] : []) : [], term: ti < 0 ? null : term(rows[ti], px, py, ti) });
    }
    return { ...meta, n_plotted: trees.length, sampled: n_match > maxT, levels: [...used].sort().map(level => ({ level, color: fiaColor(glv, level) })), trees, fit: og('fit', false) ? fiaFit(fx, fy, logx, logy) : null, has_phantom: groups.some(g => g.rows.some(r => FIA_LEAD.includes(D.intro_type[r]))) };
  }
}
if (typeof module !== 'undefined') module.exports = { FiaPlots };
