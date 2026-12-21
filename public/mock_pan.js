'use strict';
/* DEV ONLY — loaded when the URL contains ?mock=1.
   Intercepts window.fetch for the new /api/pan/* endpoints, the Pan engines of /api/simulate and the
   `pan` block of /api/meta, returning canned responses so the UI can be exercised without the Julia backend.
   Everything else (/api/aoi, tiles, FVS simulate ...) passes through to the real server; if the real
   server is unreachable /api/meta, /api/attrs and /api/aoi fall back to minimal canned replies. */
(function () {
  const realFetch = window.fetch.bind(window);
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  const text = (t, status = 200, type = 'text/plain') => new Response(t, { status, headers: { 'Content-Type': type } });
  const delay = ms => new Promise(r => setTimeout(r, ms));

  const ENGINES = [
    { id: 'pan-biomass', label: 'Pan · Biomass Succession', plugin: 'biomass', climate: false },
    { id: 'pan-pnet', label: 'Pan · PnET-Succession', plugin: 'pnet', climate: true },
    { id: 'pan-hbad', label: 'Pan · HBAD v1', plugin: 'hbad', climate: false },
    { id: 'pan-hbad2', label: 'Pan · HBAD v2 (process-based)', plugin: 'hbad2', climate: false },
    { id: 'pan-hbad3p', label: 'Pan · HBAD3P (process-based)', plugin: 'hbad3p', climate: true },
    { id: 'pan-hbad4p', label: 'Pan · HBAD4P (stand table; experimental)', plugin: 'hbad4p', climate: true },
  ];
  const yamlOf = (plugin, name, extra = '') => `pan_params:\n  plugin: ${plugin}\n  name: ${name}\n  description: mock ${plugin} set\nspecies: [PITA, QUAL, LIST, PIEL, QUNI]\n${extra}`;
  const SAMPLE_FILES = {
    'mock_biomass.yml': yamlOf('biomass', 'Mock Biomass v1'),
    'mock_pnet.yml': yamlOf('pnet', 'Mock PnET v1'),
    'mock_pnet_warn.yml': yamlOf('pnet', 'Mock PnET (with warnings)', 'warn: true\n'),
    'mock_hbad.yml': yamlOf('hbad', 'Mock HBAD v1'),
  };
  const BUNDLE = {
    format: 'forest-explorer-bundle', version: 1, created: new Date().toISOString(),
    aoi: { patches: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-83.6, 31.0], [-83.4, 31.0], [-83.4, 31.2], [-83.6, 31.2], [-83.6, 31.0]]] } }] },
    scenarios: [
      { name: 'Grow only (PnET)', engine: 'pan-pnet', params: { name: 'Mock PnET v1', plugin: 'pnet', yaml: SAMPLE_FILES['mock_pnet.yml'] },
        climate: { baseline: { mode: 'forecast', T: 30, K: 3 }, co2: { mode: 'linear', rate_ppm_per_yr: 2.0 }, changes: [{ var: 'tmean', kind: 'add', value: 2, shape: 'ramp', start_year: 2030, end_year: 2080, months: null }] },
        plan: { name: 'plan', cycles: 8, period: 10, actions: [] } },
      { name: 'Harvest 40% (BS)', engine: 'pan-biomass', params: null, climate: null,
        plan: { name: 'plan', cycles: 8, period: 10, actions: [{ kind: 'harvest', cycle: 2, label: 'thin from below', repeat_every: 3,
          selection: { species: 'all', age_lo: 0, age_hi: 999, dbh_lo: 0, dbh_hi: 999 }, removal: { type: 'percent_biomass', value: 40, direction: 'below' },
          stands: { rank: 'all', area_pct: 100 }, plant_after: { species: 'PITA', tpa: 600, survival: 80 } }] } },
    ],
    active: 0,
  };
  const SAMPLES = {
    params: [
      { id: 'mock-bs', file: 'mock_biomass.yml', plugin: 'biomass', name: 'Mock Biomass v1', description: 'canned' },
      { id: 'mock-pnet', file: 'mock_pnet.yml', plugin: 'pnet', name: 'Mock PnET v1', description: 'canned' },
      { id: 'mock-pnet-w', file: 'mock_pnet_warn.yml', plugin: 'pnet', name: 'Mock PnET (warnings)', description: 'canned, returns warnings' },
      { id: 'mock-hbad', file: 'mock_hbad.yml', plugin: 'hbad', name: 'Mock HBAD v1', description: 'canned' },
    ],
    aois: [], bundles: [{ name: 'Mock two-scenario bundle', file: 'mock_bundle.json', description: 'PnET grow-only + biomass harvest' }], climates: [],
  };

  let pid = 0;
  const knownParams = {};
  function parseParams(t) {
    const m = /pan_params:\s*[\r\n]+\s+plugin:\s*["']?(\w+)/.exec(t);
    if (!m) return { error: 'missing pan_params header (mock parser)' };
    if (!['biomass', 'pnet', 'hbad', 'hbad2', 'hbad3p', 'hbad4p'].includes(m[1])) return { error: 'unknown plugin ' + m[1] };
    const nm = /name:\s*(.+)/.exec(t);
    const info = {
      params_id: 'mock-' + (++pid), plugin: m[1], name: nm ? nm[1].trim() : 'uploaded', description: 'mock parse',
      n_species: 5, n_ecos: 3, region: { states: ['GA', 'FL'], l3: ['65', '75'] }, species: ['PITA', 'QUAL', 'LIST', 'PIEL', 'QUNI'],
      warnings: /warn:\s*true/.test(t) ? ['mock warning: 2 species have no shade tolerance, defaulted to 3', 'mock warning: ecoregion 8.5.1 has no soil data'] : [],
    };
    knownParams[info.params_id] = info;
    return info;
  }
  const defaultParams = pl => ({ params_id: 'mock-default-' + pl, plugin: pl, name: 'Default ' + pl, description: 'shipped default (mock)', n_species: 12, n_ecos: 9, region: { name: 'Region 4' }, species: ['PITA', 'QUAL', 'LIST', 'PIEL', 'QUNI', 'ACRU', 'LITU', 'PIVI', 'CAGL', 'CATO', 'FAGR', 'PIST'], warnings: [] });

  /* ---- climate preview ---- */
  function climatePreview(body) {
    const y0 = body.start_year || 2025, n = body.years || 100, c = body.climate || {};
    const defs = [['tmin', 'Minimum temperature', '°C', 9, 7], ['tmax', 'Maximum temperature', '°C', 24, 8], ['tmean', 'Mean temperature', '°C', 16.5, 7.5], ['ppt', 'Precipitation', 'mm/month', 105, 35], ['co2', 'CO₂', 'ppm', 420, 0]];
    const co = c.co2 || { mode: 'constant' };
    const vars = defs.map(([name, label, units, mean, amp]) => {
      const bm = [], mm = [], ba = [], ma = [];
      for (let k = 0; k < n; k++) {
        let sb = 0, sm = 0;
        for (let m = 0; m < 12; m++) {
          let base, mod;
          if (name === 'co2') {
            base = 420;
            mod = base + (co.mode === 'linear' ? (co.rate_ppm_per_yr || 0) * k : co.mode === 'ssp245' ? 1.8 * k : co.mode === 'ssp585' ? 3.2 * k : 0);
          } else {
            const seas = name === 'ppt' ? Math.max(5, mean + amp * 0.6 * Math.sin(2 * Math.PI * (m - 3) / 12) + 10 * Math.sin(k * 0.7 + m)) : mean - amp * Math.cos(2 * Math.PI * (m + 0.5) / 12) + 0.3 * Math.sin(k * 0.9 + m);
            base = seas + (name !== 'ppt' ? 0.02 * k : 0); mod = base;
            (c.changes || []).forEach(ch => {
              if (!(ch.var === name || (ch.var === 'tmean' && (name === 'tmin' || name === 'tmax')))) return;
              if (ch.months && ch.months.length && !ch.months.includes(m + 1)) return;
              const yr = y0 + k; let f;
              if (ch.shape === 'ramp') f = yr < ch.start_year ? 0 : yr >= ch.end_year ? 1 : (yr - ch.start_year) / Math.max(1, ch.end_year - ch.start_year);
              else f = (yr >= ch.start_year && yr <= ch.end_year) ? 1 : 0;
              if (ch.kind === 'add') mod += ch.value * f; else mod *= 1 + (ch.value / 100) * f;
            });
          }
          bm.push(base); mm.push(mod); sb += base; sm += mod;
        }
        ba.push(sb / 12); ma.push(sm / 12);
      }
      return { name, label, units, years: Array.from({ length: n }, (_, i) => y0 + i), baseline_annual: ba, modified_annual: ma, baseline_monthly: bm, modified_monthly: mm };
    });
    return { l4s: ['8.3.5a', '8.5.1b', '8.3.4c'], start_year: y0, vars };
  }

  /* ---- simulate ---- */
  function simulate(body) {
    const p = body.plan || {}, cyc = p.cycles || 10, per = p.period || 10, acts = p.actions || [];
    // texts as the server and the Pan worker write them (messages.js reads them into plain words)
    const fvs = !body.engine || body.engine === 'fvs';
    const warn = fvs ? [] : ['Pan volumes: FIA Region-4 species equations at each cohort\'s QMD and height (total-stem ft³; board feet International ¼-inch); carbon_total = live above + belowground (roots 0.2×AG); no dead-wood pools',
      '2 plots (12.5 % of the area) have no curated FIA cohorts (mostly pre-2008 visits); their vegetation comes from a TreeMap donor plot of the same forest type',
      'eco cell 65|lu=C not in the parameter set; used 65|lu=NA'];
    if (body.engine === 'pan-pnet' && body.climate) warn.unshift('PnET climate: pan_climate.duckdb not found — using the 1980–2025 cache (later years repeat 2025); climate scenarios unavailable');
    if (fvs && body.stands && body.stands.some(st => st.riparian)) warn.push(`${body.stands.filter(st => st.riparian).length} of ${body.stands.length} stands are riparian, but FVSjl runs the stands as one and does not leave them out of the plan's cutting (the Pan engines do)`);
    const cycles = []; const dist = []; let ba = 60, rem = 0;
    for (let i = 0; i <= cyc; i++) {
      let removed = 0;
      acts.forEach(a => {
        const rep = a.repeat_every > 0 && i > a.cycle && (i - a.cycle) % a.repeat_every === 0;
        if ((a.kind === 'harvest' || a.kind === 'thin') && i > 0 && (a.cycle === i || rep)) { const f = a.kind === 'harvest' ? (a.removal.type === 'percent_biomass' ? a.removal.value / 100 : 0.4) : 0.35; removed = ba * f * 30; ba *= (1 - f); }
      });
      ba += (130 - ba) * 0.12 * (body.engine === 'pan-pnet' && body.climate ? 0.9 : 1);
      cycles.push({ elapsed: i * per, ba_ac: ba, carbon_total: ba * 11 * 40, carbon_live_ag: ba * 8 * 40, volume: ba * 30 * 40, removed_volume: removed * 40 });
      dist.push([['PITA', 'Loblolly pine', 0.55], ['QUAL', 'Laurel oak', 0.3], ['LIST', 'Sweetgum', 0.15]].flatMap(([s, cm, w]) =>
        [0, 2, 4, 6, 8, 10, 14, 20].map((d, k) => ({ symbol: s, common: cm, dbh_lo: d, ba: ba * w * Math.exp(-Math.pow((d - 8 - i), 2) / 40) / 3 }))));
    }
    const out = { engine: body.engine || 'fvs', warnings: warn, acres: 480, sim_acres: 452.5, engine_info: { params_name: body.params_id ? (knownParams[body.params_id] || {}).name || body.params_id : 'default', plugin: (ENGINES.find(e => e.id === body.engine) || {}).plugin },
      cycles, dist, ncycles: cycles.length, period: per, nplots_sim: 12, nplots_aoi: 12, capped: false, image: null, domains: {} };
    if (body.stands && body.stands.length) {            // the stands source: a per-stand result, each stand a little different, values per cycle for the map
      out.stands = body.stands.map((st, k) => {
        const f = 0.7 + 0.6 * ((k * 37) % 10) / 10, own = cycles.map(c => ({ ...c, ba_ac: c.ba_ac * f, removed_volume: c.removed_volume / body.stands.length }));
        return { id: st.id, area_ac: 25 + 5 * k, nplots: 3, nplots_sim: 3, cycles: own,
                 map: { ba: own.map(c => c.ba_ac), carbon: own.map(c => c.ba_ac * 0.9), volume: own.map(c => c.ba_ac * 30) } };
      });
      const range = m => { const v = out.stands.flatMap(st => st.map[m]); return [Math.min(...v), Math.max(...v)]; };
      out.nstands = out.stands.length; out.acres = out.sim_acres = out.stands.reduce((a, st) => a + st.area_ac, 0); out.domains = { carbon: range('carbon'), ba: range('ba'), volume: range('volume') };
    }
    return out;
  }

  const RUN_MS = 2400; let RUN = null;                   // the run under way (for /api/simprogress)
  const bodyJSON = init => { try { return JSON.parse(init && init.body); } catch (_) { return {}; } };

  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : input.url;
    const path = url.split('?')[0], q = new URLSearchParams(url.split('?')[1] || '');
    const method = ((init && init.method) || 'GET').toUpperCase();
    if (path === '/api/meta') {
      let m;
      try { const r = await realFetch(input, init); m = await r.json(); }
      catch (_) { m = { default_attr: 'carbon_l', bounds: { west: -127.9, south: 22.7, east: -65.3, north: 51.6 }, nplots_total: 0, sources: [{ id: 'mock', name: 'mock source' }, { id: 'ae-mock', name: 'AlphaEarth-anchored vegetation (mock)', detail: 'mock micro-stands', raster: true, pan_only: true, bounds: { west: -83, south: 30, east: -81, north: 32 }, land: { hectares: { 1: 1000, 2: 80, 3: 300 }, reasons: { last_seen: ['now', '2016', '2014', '2001', 'none of them'], names: { 1: 'road', 6: 'cleared, now pasture', 7: 'farm type, no clearing on record' }, why: { 7: 'an earlier year reads trees here' }, hectares: { 1: 40, 6: 60, 7: 200 } } } }, { id: 'aes-mock', name: 'AlphaEarth-anchored vegetation (mock): stand statistics', detail: 'mock micro-stands', raster: true, kind: 'units', attrs: ['balive', 'qmd', 'standht', 'tpa_live'], pan_only: true, bounds: { west: -83, south: 30, east: -81, north: 32 }, land: { hectares: { 1: 1000, 2: 80, 3: 300 }, reasons: { last_seen: ['now', '2016', '2014', '2001', 'none of them'], names: { 1: 'road', 6: 'cleared, now pasture', 7: 'farm type, no clearing on record', 9: 'recent forest loss, no regrowth yet (pasture type): potential forest', 10: 'cleared long ago, no trees since' }, why: { 7: 'an earlier year reads trees here', 9: 'it may be forest land that has not grown back yet' }, hectares: { 1: 30, 6: 60, 7: 200, 9: 4, 10: 6 } } } }], engines: [{ id: 'fvsjl', name: 'FVSjl' }] }; }
      if (!m.pan) m.pan = { available: true, engines: ENGINES, message: '' };
      if (q.get('unavailable') || /[?&]panoff=1/.test(location.search)) m.pan = { available: false, engines: ENGINES, message: 'mock: Pan is not installed on this backend' };
      return json(m);
    }
    if (path === '/api/attrs') {
      try { return await realFetch(input, init); } catch (_) { return json([{ name: 'carbon_l', label: 'Live carbon', units: 't/ha', lo: 0, hi: 100, cmap: 'greens' }, { name: 'balive', label: 'Live basal area', units: 'ft²/ac', lo: 0, hi: 250, cmap: 'viridis' },
        { name: 'qmd', label: 'Quadratic mean diameter', units: 'in', lo: 0, hi: 24, cmap: 'magma' }, { name: 'tpa_live', label: 'Live trees per acre', units: '/ac', lo: 0, hi: 1500, cmap: 'viridis' }, { name: 'standht', label: 'Dominant stand height', units: 'ft', lo: 0, hi: 150, cmap: 'viridis' }]); }
    }
    if (path === '/api/aoi' && method === 'POST') {
      try { return await realFetch(input, init); }
      catch (_) { return json({ nplots: 12, acres: 480, npixels: 2100, carbon_l: 12000, drybio_l: 30000, volcfnet_l: 1.2e6, ba_total: 40000,
        bbox: { west: -83.7, south: 30.9, east: -83.3, north: 31.3 }, cells: [{ symbol: 'PITA', common: 'Loblolly pine', dbh_lo: 6, ba: 40 }, { symbol: 'QUAL', common: 'Laurel oak', dbh_lo: 10, ba: 20 }] }); }
    }
    if (path === '/api/pan/samples') { await delay(80); return json(SAMPLES); }
    if (path === '/api/pan/sample') {
      const f = q.get('file');
      if (f === 'mock_bundle.json') return text(JSON.stringify(BUNDLE), 200, 'application/json');
      return SAMPLE_FILES[f] ? text(SAMPLE_FILES[f], 200, 'text/yaml') : json({ error: 'no such sample' }, 404);
    }
    if (path === '/api/pan/default_params') { await delay(80); return json(defaultParams(q.get('plugin') || 'biomass')); }
    if (path === '/api/pan/params' && method === 'POST') {
      await delay(150);
      const info = parseParams(String(init.body));
      return info.error ? json({ error: info.error }, 400) : json(info);
    }
    if (path === '/api/pan/climate_preview' && method === 'POST') { await delay(250); return json(climatePreview(bodyJSON(init))); }
    if (path === '/api/simprogress') {                    // a run of the mock lasts RUN_MS: the share done by the clock, stand by stand
      if (!RUN) { try { return await realFetch(input, init); } catch (_) { return json({ done: 0, total: 0, running: false }); } }
      const f = Math.min(1, (Date.now() - RUN.t0) / RUN_MS), n = RUN.units;
      return json(n > 1 ? { done: Math.floor(10 * ((f * n) % 1)), total: 10, running: true, units_done: Math.floor(f * n), units_total: n } : { done: Math.floor(f * 20), total: 20, running: true });
    }
    if (path === '/api/simulate' && method === 'POST') {
      const b = bodyJSON(init);
      if (b.engine && b.engine !== 'fvs') {
        RUN = { t0: Date.now(), units: (b.stands || []).length }; await delay(RUN_MS); RUN = null;
        if (b.params_id && !knownParams[b.params_id] && !String(b.params_id).startsWith('mock-default')) return json({ error: 'unknown params_id ' + b.params_id }, 400);
        return json(simulate(b));
      }
      try { return await realFetch(input, init); }               // FVSjl: the server's, else a canned run that reads only what the server's _parse_plan reads
      catch (_) {
        const odd = ((b.plan || {}).actions || []).filter(a => !['thin', 'plant'].includes(a.kind));
        if (odd.length) return json({ error: `mock FVSjl: the plan holds actions FVSjl does not read (${odd.map(a => a.kind).join(', ')})` }, 400);
        RUN = { t0: Date.now(), units: 0 }; await delay(RUN_MS); RUN = null; return json(simulate(b));
      }
    }
    if (path === '/api/landscape' && method === 'POST') {
      try { return await realFetch(input, init); }
      catch (_) { const pol = bodyJSON(init).policy || {}; return json({ variant: 'SN', nplots: 12, nexcluded: 0, capped: false, cycles: Array.from({ length: pol.cycles || 3 }, (_, i) => ({ elapsed: i * (pol.period || 10), target: 1000, resource: 800 + 60 * i, pct_of_target: 80 + 6 * i, ncut: 3 + i, nstands: 12, hvpart: 0 })) }); }
    }
    if (path === '/api/health') {                          // what the server found (E12): the server's, else a made table with one file missing
      try { const r = await realFetch(input, init); if (r.ok) return r; throw new Error('absent'); }
      catch (_) { return json({ ok: true, data: [{ what: 'TreeMap 2022 (raster, plot table, tree table)', path: '/data/treemap', found: true, without: 'nothing: the server does not start without it' },
        { what: 'ownership map (FE_OWNER_TIF)', path: '/data/owner_class.tif', found: false, without: 'Harvest as usual cannot read the owner from the map: an owner class is chosen instead' }], pan: { available: true }, dev: false }); }
    }
    if (path === '/landat') {                              // the ground at a point (the map tools, a click beside the stands)
      try { const r = await realFetch(input, init); if (r.ok) return r; throw new Error('absent'); }
      catch (_) { return json({ class: 3, reason: { name: 'road', last_seen: '2016', why: 'a road of the road map crosses this pixel' } }); }
    }
    return realFetch(input, init);
  };
  console.info('[mock_pan] Pan endpoints are mocked (?mock=1). Add &panoff=1 to simulate an unavailable Pan install.');
})();
