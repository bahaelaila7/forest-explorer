/* The streamed version's answers against the server's own (test/stream_reference.jl), read through the stand-in host by byte range.
     node test/stream_engine.js REFERENCE_FOLDER HOST_URL          exit 0 only when every check passes
   Rules, set before the first run: an area's counts of pixels and ids equal, its sums within one part in 100,000; the ground's class at a point
   equal; the plots' answers equal (numbers to two parts in a million; a change per year to a millionth of the chart's largest); a map tile the same
   colours (within 3 of 255 a channel) on at least 99.5 % of its pixels at zoom 12 and nearer, and on at least 90 % further out, where which pixel
   stands for its neighbours depends on the overviews. TreeMap's overviews are made again on the cut grid, so further out its tiles are compared as a
   whole: the pixels drawn within 2 %, the average colour within 3 of 255. */
const fs = require('fs'), path = require('path'), { ZipStore } = require('../public/stream/zipstore.js'), { Source } = require('../public/stream/engine.js'), { FiaPlots } = require('../public/stream/fia.js'), { catalogue } = require('../public/stream/catalogue.js');
const [dir, host] = process.argv.slice(2), attrs = JSON.parse(fs.readFileSync(path.join(__dirname, '../scripts/stream/attributes.json'))), cases = JSON.parse(fs.readFileSync(path.join(dir, 'cases.json')));
let bad = 0, asked = 0, bytes = 0; const check = (n, ok, d = '') => { console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (d ? '  ' + d : '')); if (!ok) bad++; };
const store = f => new ZipStore(new URL(f, host).href, async (u, o) => { const r = await fetch(u, o); asked++; bytes += +r.headers.get('content-length'); return r; });
const sources = {}; let fia; const read = (k, n) => JSON.parse(fs.readFileSync(path.join(dir, `${k}_${n}.json`)));
function differ(a, b, tol, at = '') {                              // the first place where two answers differ, or null
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-9) ? null : `${at}: ${a} for ${b}`;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b ? null : `${at}: ${JSON.stringify(a)} for ${JSON.stringify(b)}`;
  if (Array.isArray(a) && a.length !== b.length) return `${at}: ${a.length} items for ${b.length}`;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = differ(a[k] === undefined ? null : a[k], b[k] === undefined ? null : b[k], tol, at + '.' + k); if (d) return d; } return null;
}
(async () => {
  for (const b of await catalogue({ list: new URL('/?list-type=2', host).href }, store)) if (b.type === 'raster') sources[b.id] = new Source(b.store, b.attributes); else if (b.type === 'fia') fia = new FiaPlots(b.store);
  const land = { n: 0, bad: 0 }, near = [], far = [], traj = { n: 0, sampled: 0, bad: [] };
  for (const c of cases) {
    if (c.kind === 'tile') {
      const want = new Uint8Array(fs.readFileSync(path.join(dir, `tile_${c.n}.rgba`))), s = sources[c.source], t0 = Date.now(), got = ['bare', 'converted'].includes(c.what) ? await s.landTile(c.what, c.z, c.x, c.y) : await s.tile(c.what, c.z, c.x, c.y), b = got ? new Uint8Array(got.buffer) : new Uint8Array(want.length);
      let ok = 0, seen = 0; for (let i = 0; i < want.length; i += 4) { if (want[i + 3]) seen++; if (want[i + 3] === b[i + 3] && (!want[i + 3] || [0, 1, 2].every(k => Math.abs(want[i + k] - b[i + k]) <= 3))) ok++; }
      const share = ok / (want.length / 4);
      if (c.source === 'treemap2022' && c.z < 12) {
        const sum = v => { const t = [0, 0, 0, 0]; for (let i = 0; i < v.length; i += 4) if (v[i + 3]) { t[3]++; for (let k = 0; k < 3; k++) t[k] += v[i + k]; } return t; }, p = sum(want), q = sum(b), off = Math.max(...[0, 1, 2].map(k => Math.abs(p[k] / p[3] - q[k] / q[3])));
        check(`tile ${c.source} ${c.what} ${c.z}/${c.x}/${c.y}, as a whole`, Math.abs(q[3] / p[3] - 1) <= 0.02 && off <= 3, `drawn ${q[3]} for ${p[3]}, average colour off by ${off.toFixed(2)}`); continue;
      } (c.z >= 12 ? near : far).push(share); check(`tile ${c.source} ${c.what} ${c.z}/${c.x}/${c.y}`, share >= (c.z >= 12 ? 0.995 : 0.9), `${(100 * share).toFixed(2)} % the same, ${seen} pixels drawn, ${Date.now() - t0} ms`);
    } else if (c.kind === 'aoi') {
      const t0 = Date.now(), n0 = asked, b0 = bytes, got = await sources[c.source].summary(c.geometry), want = read('aoi', c.n); delete got.geometry; delete want.geometry;
      const d = ['nplots', 'npixels', 'acres', 'bare_acres'].map(k => got[k] === want[k] ? null : `${k} ${got[k]} for ${want[k]}`).find(Boolean) || differ(got.cells.map(x => [x.spcd, x.symbol, x.common, x.dbh_lo]), want.cells.map(x => [x.spcd, x.symbol, x.common, x.dbh_lo]), 0) || differ(got.cells.map(x => [x.count + 1000, x.ba + 1000]), want.cells.map(x => [x.count + 1000, x.ba + 1000]), 1e-5) || differ({ ...got, cells: 0 }, { ...want, cells: 0 }, 1e-5);
      check(`area ${c.area} of ${c.source}: ${want.nplots} ids, ${want.npixels} pixels, ${want.cells.length} cells`, !d, d || `${Date.now() - t0} ms, ${asked - n0} requests, ${((bytes - b0) / 1e6).toFixed(1)} MB`);
    } else if (c.kind === 'landat') { land.n++; if (differ(await sources[c.source].landAt(c.lon, c.lat), c.answer, 0)) land.bad++;
    } else {
      const b = c.body, want = read('fia', c.n), got = c.kind === 'options' ? await fia.options(b.source) : c.kind === 'points' ? await fia.points(b) : await fia.trajectories(b); delete want.db; delete got.db; if (c.kind === 'trajectories' && want.derivative) { const top = Math.max(1e-9, ...want.trees.flatMap(t => t.segs.flatMap(g => g.y.map(Math.abs)))), flat = r => r.trees.forEach(t => t.segs.forEach(g => { g.y = g.y.map(v => 1 + v / top); })); flat(got); flat(want); for (const r of [got, want]) if (r.fit) r.fit = null; }
      if (c.kind === 'points' && want.truncated) {                  // plots of one longitude stand in no fixed order, so the thinned set may take the neighbour
        const k = new Set(want.points.map(p => p.key)), same = got.points.filter(p => k.has(p.key)).length; check(`FIA points ${b.source}, ${want.n_match} plots thinned to ${want.shown}`, got.n_match === want.n_match && got.shown === want.shown && same >= 0.998 * want.shown, `${same} the same`); continue;
      }
      const d = differ(got, want, 2e-6);
      if (c.kind === 'trajectories') { traj.n++; if (d) traj.bad.push(`${b.source} ${JSON.stringify(b.options)} ${d}`); } else check(`FIA ${c.kind} ${b.source}${c.kind === 'points' ? `, ${want.n_match} plots` : ''}`, !d, d || '');
    }
  }
  check(`the ground at ${land.n} points`, land.n > 0 && !land.bad, `${land.bad} differ`); check(`the charts of ${traj.n} plots`, traj.n > 0 && !traj.bad.length, traj.bad.slice(0, 5).join(' | '));
  console.log(`tiles: least ${(100 * Math.min(...near)).toFixed(2)} % (zoom 12 and nearer), ${(100 * Math.min(...far)).toFixed(2)} % (further out); ${asked} requests, ${(bytes / 1e6).toFixed(0)} MB`); console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
