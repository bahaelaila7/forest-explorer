/* The default parameter sets of the streamed page, run through public/stream/sim.js with the real engine (public/engine/pan_engine.wasm) in this thread:
   the engine's own files as the page reads them, the ground tables and the plots of the engine's golden cases (the Pan repository, wasm/golden).
     node test/stream_defaults.js GOLDEN_DIR      exit 0 only when every check passes */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), P = path.join(__dirname, '../public/');
const { Simulator } = require(P + 'stream/sim.js'), { WasmEngine } = require(P + 'stream/wasm_engine.js');
const [golden] = process.argv.slice(2); if (!golden) { console.error('usage: node test/stream_defaults.js GOLDEN_DIR'); process.exit(2); }
let bad = 0; const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!ok) bad++; };
const read = f => f.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(f)) : fs.readFileSync(f), gcase = n => JSON.parse(read(path.join(golden, 'cases', n + '.json.gz')));
(async () => {
  // no method of the simulator is defined twice (a second one hides the first: the page's request handler once hid a helper of the same name)
  const src = fs.readFileSync(P + 'stream/sim.js', 'utf8'), body = src.slice(src.indexOf('class Simulator'), src.indexOf('\nclass ', src.indexOf('class Simulator') + 1)), methods = [...body.matchAll(/^  (?:async )?([A-Za-z_]\w*)\s*\(/gm)].map(m => m[1]).filter(n => !["for", "if", "while", "switch", "catch", "return", "function"].includes(n));
  const twice = methods.filter((n, i) => methods.indexOf(n) !== i); check('every method of the simulator is defined once', !twice.length, twice.join(' '));
  check('simulate is the page’s request handler', Simulator.prototype.simulate.length === 1 && /b\.engine/.test(Simulator.prototype.simulate.toString().slice(0, 300)));

  const eng = new WasmEngine(fs.readFileSync(P + 'engine/pan_engine.wasm')), asked = [];
  const sim = new Simulator({ bundles: async () => [], asset: async f => new Uint8Array(fs.readFileSync(P + 'engine/' + f)), images: async () => {},
    pool: { size: 1, run: async (req, tables, params) => { if (req.op === 'simulate') asked.push({ yaml: params && params.yaml.match(/name: "([^"]*)"/)[1], n: req.plots.length }); return eng.run(req, tables, params); } } });
  const ground = new Map(); for (const f of ['co2.csv.gz', ...fs.readdirSync(path.join(golden, 'tables/climate')).map(f => 'climate/' + f)]) ground.set(f.replace(/\.gz$/, ''), new Uint8Array(read(path.join(golden, 'tables', f))));
  sim.ground_tables = async () => { const out = await sim.own(); for (const [k, v] of ground) out.set(k, v); return out; };      // the place bundle's part, from the golden tables
  const run = async (plots, plan, plugin, params_id) => { asked.length = 0; return sim.engine(plots, { plan, params_id }, plugin); };
  const statuses = r => [...r.out.values()].length, names = r => (r.info && r.info.params_name) || '';

  // Biomass Succession: GA+FL plots on the GA+FL nested-CV set; two of them moved to Tennessee go to the Region 4 set
  const fl = gcase('bs_grow_fl'), plan = { ...fl.request.plan, cycles: 3 }, moved = fl.request.plots.map((p, i) => i < 2 ? { ...p, cn: p.cn + '_tn', l4: '8.4.2.67f', lat: 35.6, lon: -84.3 } : p);
  let r = await run(fl.request.plots, plan, 'biomass');
  check('Biomass Succession, GA+FL plots: all run, on the GA+FL set alone', statuses(r) === fl.request.plots.length && asked.length === 1 && asked[0].yaml === 'GA+FL Biomass Succession, nested-CV final' && !r.warnings.some(w => w.includes('were run with')), `${statuses(r)} of ${fl.request.plots.length}; ${names(r)}`);
  r = await run(moved, plan, 'biomass');
  const w = r.warnings.find(x => x.includes('were run with')) || '';
  check('Biomass Succession, two plots outside GA+FL: all run, those two on the Region 4 set', statuses(r) === moved.length && asked.length === 2 && asked[1].yaml === 'Region 4 biomass v1' && asked[1].n === 2 && w.startsWith('2 of 24 plots'), `${statuses(r)} of ${moved.length}; ${w}`);
  check('… and the run says which sets ran', names(r).includes('GA+FL Biomass Succession, nested-CV final') && names(r).includes('Region 4 biomass v1'), names(r));
  check('… their results are those of the Region 4 set', r.out.has(moved[0].cn) && r.out.has(moved[1].cn));

  // a set the user loaded is used alone: plots outside it stay out of region
  const own = await sim.loadParams(fs.readFileSync(P + 'engine/params/gafl_biomass_ncv.yaml', 'utf8'));
  r = await run(moved, plan, 'biomass', own.params_id);
  check('a set the user loaded runs alone', asked.length === 1 && statuses(r) === moved.length - 2 && r.warnings.some(x => /2 of 24 plots not simulated by Pan: 2 out_of_region/.test(x)), `${statuses(r)} run`);

  // PnET: the GA+FL v1 set, with business as usual
  const pb = gcase('pnet_bau'); r = await run(pb.request.plots, { ...pb.request.plan, cycles: 3 }, 'pnet');
  check('PnET, business as usual: all run on the GA+FL set, with a cutting log', statuses(r) === pb.request.plots.length && asked.length === 1 && asked[0].yaml === 'GA+FL PnET-Succession v1' && !!r.bau, `${statuses(r)} of ${pb.request.plots.length}; ${names(r)}; bau ${!!r.bau}`);
  // Biomass Succession with business as usual
  const bb = gcase('bs_bau'); r = await run(bb.request.plots, { ...bb.request.plan, cycles: 3 }, 'biomass');
  check('Biomass Succession, business as usual: a cutting log', statuses(r) > 0 && !!r.bau, `${statuses(r)} of ${bb.request.plots.length}; ${names(r)}`);
  // HBAD4P as before
  const hb = gcase('grow_fl'); r = await run(hb.request.plots, { ...hb.request.plan, cycles: 3 }, 'hbad4p');
  check('HBAD4P: its GA+FL set as before', statuses(r) > 0 && asked.length === 1, `${statuses(r)} of ${hb.request.plots.length}; ${names(r)}`);
  console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
