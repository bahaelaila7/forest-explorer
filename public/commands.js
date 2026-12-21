'use strict';
/* The page's commands (2026-12-21): what the Explorer does, as a list of named commands with typed inputs, for a program that drives the
   page for a person (an AI agent in or beside the browser). Only the list is here; how an agent reaches it is another matter (docs/COMMANDS.md).

     FECommands.list()              -> [{ name, tier, description, inputSchema (JSON Schema), readOnly }]
     FECommands.call(name, args)    -> a promise of { ok: true, ... } or { ok: false, error: 'plain words', ... }; it never rejects
     FECommands.ready()             -> a promise: the page has started

   Two tiers. GRANULAR: one step of the page each. COMPOSITE: built from the granular ones here (one implementation of every step), so that a whole
   piece of work costs one call. Three rules keep the calls few and their answers short:
     - a short answer by default (a result is a few numbers; the series over the years, the species, the notes of a run come when asked for);
     - no polling: a command that reads the area or runs a scenario answers when that is done;
     - a command that sets something answers with what is now so, not with the whole state.
   A command does what the page's own control does: it sets the control and lets the page's handler act, or calls the function behind the button. What is
   refused is refused in the page's own words. Commands that change something run one after the other; those that only read answer at once.
   Not here, on purpose: files of the person (upload, download, bundles, the report), the inventory-plot panel (plot locations are protected), the
   harvest budget of FVSjl and uploaded parameter sets.
   Loaded after app.js; like pan.js it reads and sets app.js's own variables (plan, aoiParts, scenarios, lastSim, map ...) at call time. */
const Commands = (() => {
  class Refused extends Error { constructor(text, more) { super(text); this.more = more || {}; } }
  const no = (text, more) => { throw new Refused(text, more); };
  const REG = new Map();
  const round = (v, d = 1) => (v == null || !isFinite(v)) ? null : (Math.round(v * 10 ** d) / 10 ** d) + 0;      // (+ 0: no "-0")
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function until(cond, ms, what) { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) no(`${what} did not finish in ${Math.round(ms / 1000)} s.`); await sleep(40); } }
  const failed = () => status.classList.contains('err');
  const clone = o => JSON.parse(JSON.stringify(o));

  /* ---------------- inputs: a small JSON Schema, checked here ---------------- */
  const T = {
    str: (description, choices) => ({ type: 'string', description, ...(choices ? { enum: choices } : {}) }),
    num: description => ({ type: 'number', description }), int: description => ({ type: 'integer', description }), bool: description => ({ type: 'boolean', description }),
    list: (items, description) => ({ type: 'array', items, description }),
    obj: (properties, required = [], description) => ({ type: 'object', properties, required, additionalProperties: false, ...(description ? { description } : {}) }),
    free: description => ({ type: 'object', description }),          // an object whose parts the command reads itself (a GeoJSON shape, a plan, an action)
    any: description => ({ description }),
  };
  const KIND = { string: 'text', number: 'a number', integer: 'a whole number', boolean: 'true or false', array: 'a list', object: 'an object' };
  function wrong(s, v, at) {                                       // '' or what is wrong with a value, in plain words
    if (!s.type) return '';
    const is = { string: typeof v === 'string', number: typeof v === 'number' && isFinite(v), integer: Number.isInteger(v), boolean: typeof v === 'boolean', array: Array.isArray(v),
                 object: !!v && typeof v === 'object' && !Array.isArray(v) }[s.type];
    if (!is) return `${at} must be ${KIND[s.type]}`;
    if (s.enum && !s.enum.includes(v)) return `${at} must be one of: ${s.enum.join(', ')}`;
    if (s.type === 'array') for (let i = 0; i < v.length; i++) { const w = wrong(s.items || {}, v[i], `${at}, item ${i + 1},`); if (w) return w; }
    if (s.type === 'object' && s.properties) {
      for (const k of s.required || []) if (v[k] === undefined || (v[k] === null && s.properties[k].type)) return `${at}: "${k}" is missing`;
      for (const k of Object.keys(v)) {
        if (v[k] == null && s.properties[k] && s.properties[k].type) continue;                   // (null for something left out)
        if (!(k in s.properties)) { if (s.additionalProperties === false) return `${at}: there is no "${k}" (there ${Object.keys(s.properties).length === 1 ? 'is' : 'are'}: ${Object.keys(s.properties).join(', ') || 'no inputs'})`; continue; }
        const w = wrong(s.properties[k], v[k], `"${k}"`); if (w) return w;
      }
    }
    return '';
  }
  const given = (a, k) => a[k] != null;
  const POINT = T.obj({ lat: T.num('latitude, decimal degrees (WGS 84)'), lng: T.num('longitude, decimal degrees (WGS 84)') }, ['lat', 'lng']);
  const BBOX = T.obj({ west: T.num('longitude'), south: T.num('latitude'), east: T.num('longitude'), north: T.num('latitude') }, ['west', 'south', 'east', 'north'], 'a box in decimal degrees');

  /* one of a list by its id or its name: the exact one, else the only one that holds the text; else refused with what there is */
  function pick(list, q, what, keys = x => [x.id, x.label]) {
    const t = String(q).trim().toLowerCase(), names = x => keys(x).filter(k => k != null).map(k => String(k).toLowerCase()), show = l => l.slice(0, 8).map(x => keys(x)[1] || keys(x)[0]).join('; ') + (l.length > 8 ? '; …' : '');
    const exact = list.filter(x => names(x).includes(t)); if (exact.length === 1) return exact[0];
    const part = exact.length ? exact : list.filter(x => names(x).some(n => n.includes(t))); if (part.length === 1) return part[0];
    return no(part.length ? `"${q}" fits ${part.length}: ${show(part)}. Say which ${what}.` : `There is no ${what} "${q}" here. There ${list.length === 1 ? 'is' : 'are'}: ${show(list) || 'none'}.`);
  }
  /* a control of the page set as a person sets it: the value, then the page's own handler */
  function setControl(id, value, label) {
    const e = el(id); if (!e) no(`This page has no ${label}.`);
    if (e.type === 'checkbox') { if (e.checked === !!value) return false; e.checked = !!value; }
    else { const o = [...(e.options || [])].find(x => x.value === String(value)); if (e.options && (!o || o.disabled)) no(`${label}: there is no "${value}" here. There ${e.options.length === 1 ? 'is' : 'are'}: ${[...e.options].filter(x => !x.disabled && x.value !== '').map(x => x.value).join(', ')}.`);
      if (e.value === String(value)) return false; e.value = String(value); }
    e.dispatchEvent(new Event('change', { bubbles: true })); return true;
  }

  /* ---------------- what is so now, briefly ---------------- */
  const countyText = c => c === undefined ? null : c === null ? 'none of the counties with stands' : (c.exact ? '' : 'about ') + c.label;
  function mapBrief() { const c = map.getCenter(); return { lat: round(c.lat, 5), lng: round(c.lng, 5), zoom: round(map.getZoom(), 1), county: countyText(MapTools.countyAt(c.lng, c.lat)) }; }
  function areaBrief() {
    if (!aoiParts.length) return { chosen: false };
    const ns = aoiStandIds.filter(id => id != null).length, nr = aoiParts.filter(g => aoiRiparian.has(g)).length, age = aoiStandAge();
    return { chosen: true, stands: ns, drawn_areas: aoiParts.length - ns, ...(nr ? { riparian_stands: nr, riparian_note: 'riparian stands are not cut: a plan runs on them without its harvests' } : {}),
             acres_of_forest: aoiOk && lastAoi ? round(lastAoi.acres, 1) : null, ...(age ? { stand_age_years: { mean: round(age.mean, 0), least: age.lo, most: age.hi } } : {}),
             simulated: isStandSrc() ? 'every stand and drawn area on its own' : 'as one area', ...(aoiOk ? {} : { note: 'the area is still being read' }) };
  }
  const sourceBrief = () => { const s = sourceInfo(); return { id: s.id || '', name: s.name || '', ...(s.pan_only ? { note: 'runs on the Pan engines only' } : {}) }; };
  function engineBrief() {
    const e = PanUI.engineById(PAN.engine) || {}, p = PanUI.curParams();
    return { id: PAN.engine, name: PanUI.engineLabel(), ...(PanUI.isPan() ? { parameter_set: p ? p.name || 'default' : 'loading' } : {}), ...(e.climate ? { climate: ClimateUI.summary(PAN.climate) } : {}) };
  }
  function planNow() { plan.cycles = +el('pCycles').value || plan.cycles; plan.period = +el('pPeriod').value || plan.period; return plan; }
  function planBrief() {
    const p = planNow(), block = runBlock();
    return { name: p.name, periods: p.cycles, years_per_period: p.period, to_year: new Date().getFullYear() + p.cycles * p.period,
             actions: p.actions.length ? p.actions.map((a, i) => `${i + 1}. ${Plan.summary(a, p)}`) : ['no action: the stands only grow'], ready_to_run: !block, ...(block ? { stops_a_run: block.text } : {}) };
  }
  const shown = id => { const e = el(id); return !!(e && e.checked); }, there = row => { const e = el(row); return !!(e && !e.hidden); };
  function displayBrief() {
    const b = el('basemap'), sim = lastSim && there('simLayerGrp');
    return { background: { id: curBasemap, name: (b.selectedOptions[0] || {}).textContent || curBasemap },
             layers: { stands: StandsUI.on(), vegetation: shown('showAttr'), ...(there('bareRow') ? { bare_forest_land: shown('showBare') } : {}), ...(there('convRow') ? { converted_ground: shown('showConv') } : {}),
                       ...(there('possibleRow') ? { possible_forest_land: shown('showPossible') } : {}), ...(sim ? { result: shown('showSim') } : {}) },
             ...(shown('showAttr') ? { vegetation_colour: curAttr } : {}), ...(StandsUI.on() ? { stands_shown: StandsUI.area().label, stands_colour: el('stColor') ? el('stColor').value : 'status' } : {}),
             ...(sim ? { result_colour: effSimMetric(), result_period: simCycle } : {}), bearing: round(map.getBearing(), 0), pitch: round(map.getPitch(), 0) };
  }
  const scenList = () => scenarios.map((s, i) => ({ number: i + 1, name: s.name, engine: PanUI.shortLabel(s.engine || 'fvs'), run: !!s.result, ...(i === activeIdx ? { active: true } : {}) }));
  function scenOf(q) {
    if (q == null) { const s = scenarios[activeIdx] || scenarios.filter(x => x.result).slice(-1)[0]; return s || no('No scenario has been run yet.'); }
    if (Number.isInteger(q)) return scenarios[q - 1] || no(`There is no scenario ${q}: there ${scenarios.length === 1 ? 'is 1' : 'are ' + scenarios.length}.`);
    return pick(scenarios, q, 'scenario', x => [x.name, x.name]);
  }

  /* ---------------- results ---------------- */
  const MEASURES = { ba_ac: ['Basal area', 'ft²/ac'], carbon_total: ['Total carbon', 't'], carbon_live_ag: ['Live carbon above ground', 't'], volume: ['Standing volume', 'ft³'], removed_volume: ['Removed volume', 'ft³'] };
  const INCLUDE = ['series', 'species', 'notes'];
  const spLabel = c => c.common || (typeof SPECIES_NAMES !== 'undefined' && SPECIES_NAMES[c.symbol]) || '';
  function bySpecies(cells, acres, top = 8) {                      // basal area per acre by species, the most first
    const m = new Map(); for (const c of cells || []) { const x = m.get(c.symbol) || { code: c.symbol, name: spLabel(c), ba: 0 }; x.ba += +c.ba || 0; m.set(c.symbol, x); }
    const all = [...m.values()].sort((a, b) => b.ba - a.ba), tot = all.reduce((a, x) => a + x.ba, 0) || 1;
    return all.slice(0, top).map(x => ({ code: x.code, ...(x.name ? { name: x.name } : {}), basal_area_ft2_ac: round(acres > 0 ? x.ba / acres : x.ba, 2), share_pct: round(100 * x.ba / tot, 0) }));
  }
  function resultBrief(s, a = {}) {
    const d = s.result; if (!d) no(`Scenario "${s.name}" has not been run.`);
    const cy = d.cycles || [], ms = a.measures && a.measures.length ? a.measures : Object.keys(MEASURES), inc = a.include || [], acres = d.sim_acres != null ? d.sim_acres : d.acres, out = {};
    for (const m of ms) {
      const v = cy.map(c => +c[m] || 0), dp = m === 'ba_ac' ? 1 : 0, o = { name: MEASURES[m][0], unit: MEASURES[m][1] };
      if (m === 'removed_volume') { o.total = round(v.reduce((x, y) => x + y, 0), 0); const k = v.reduce((b, x, i) => x > v[b] ? i : b, 0); if (v[k] > 0) o.most = { value: round(v[k], 0), at_year: cy[k].elapsed }; }
      else if (v.length) { const k = v.reduce((b, x, i) => x > v[b] ? i : b, 0), st = v[0], en = v[v.length - 1];
        Object.assign(o, { start: round(st, dp), end: round(en, dp), change: round(en - st, dp), ...(st ? { change_pct: round(100 * (en - st) / st, 0) } : {}), peak: { value: round(v[k], dp), at_year: cy[k].elapsed } }); }
      if (inc.includes('series')) o.values = v.map(x => round(x, dp));
      out[m] = o;
    }
    const g = Messages.group(d.warnings || []), r = { scenario: s.name, engine: PanUI.engineLabel(s.engine || 'fvs'), plan: Plan.planSummary(s.plan), acres_simulated: round(acres, 1),
      ...(d.acres > acres ? { acres_chosen: round(d.acres, 1) } : {}), ...(d.stands ? { stands: d.nstands } : {}), years: cy.length ? cy[cy.length - 1].elapsed : 0, measures: out,
      not_done_as_asked: g.problem.map(x => x.text) };
    if (inc.includes('series')) r.at_years = cy.map(c => c.elapsed);
    if (inc.includes('species') && d.dist) r.species = { at_start: bySpecies(d.dist[0], acres), at_end: bySpecies(d.dist[d.dist.length - 1], acres) };
    if (inc.includes('notes')) r.notes = { data_filled_in: g.data.map(x => x.text), how_this_run_was_made: g.method.map(x => x.text) }; else if (g.data.length + g.method.length) r.more_notes = g.data.length + g.method.length;
    return r;
  }
  function compareBrief() {
    const ran = cmpS(); if (!ran.length) no('No scenario has been run yet.');
    const last = x => (x.cycles && x.cycles.length) ? x.cycles[x.cycles.length - 1] : {}, rem = x => (x.cycles || []).reduce((a, c) => a + (+c.removed_volume || 0), 0), b = last(ran[0].result);
    return { scenarios: ran.map((s, i) => { const L = last(s.result), d = k => i === 0 ? {} : { ['vs_first_' + k]: round(L[k] - b[k], k === 'ba_ac' ? 1 : 0) };
      return { name: s.name, engine: PanUI.shortLabel(s.engine || 'fvs'), plan: Plan.planSummary(s.plan), at_year: L.elapsed, basal_area_ft2_ac: round(L.ba_ac, 1), ...d('ba_ac'), total_carbon_t: round(L.carbon_total, 0), ...d('carbon_total'),
               standing_volume_ft3: round(L.volume, 0), ...d('volume'), removed_volume_ft3: round(rem(s.result), 0), acres_simulated: round(s.result.sim_acres != null ? s.result.sim_acres : s.result.acres, 1) }; }),
      note: ran.length > 1 ? 'values at the last year; "vs_first" is the difference from the first scenario' : 'values at the last year' };
  }

  /* ---------------- the area ---------------- */
  /* a shape given as a box or as GeoJSON (a geometry, a feature or a collection) -> a list of polygons' coordinates, rings closed */
  function polygonsOf(a) {
    let polys = [];
    if (given(a, 'bbox')) { const b = a.bbox; if (!(b.west < b.east && b.south < b.north)) no('The box needs west below east and south below north.'); polys = [[[[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north], [b.west, b.south]]]]; }
    else { const take = g => { if (!g) return; if (g.type === 'FeatureCollection') (g.features || []).forEach(take); else if (g.type === 'Feature') take(g.geometry); else if (g.type === 'Polygon') polys.push(g.coordinates); else if (g.type === 'MultiPolygon') polys.push(...g.coordinates); };
      take(a.polygon); if (!polys.length) no('"polygon" must be GeoJSON with a Polygon or MultiPolygon (positions are longitude first, then latitude).'); }
    let w = 180, s = 90, e = -180, n = -90;
    polys = polys.map(p => { if (!Array.isArray(p) || !p.length) no('A polygon needs at least one ring.'); return p.map(r => {
      if (!Array.isArray(r) || r.length < 3) no('A ring needs at least three positions.');
      const q = r.map(c => { if (!Array.isArray(c) || !isFinite(c[0]) || !isFinite(c[1]) || Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) no('A position is [longitude, latitude] in decimal degrees.'); w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); return [+c[0], +c[1]]; });
      if (q[0][0] !== q[q.length - 1][0] || q[0][1] !== q[q.length - 1][1]) q.push([q[0][0], q[0][1]]);
      return q; }); });
    const B = (window.FE_META || {}).bounds;
    if (B && (e < B.west || w > B.east || n < B.south || s > B.north)) no(`The shape lies outside the ground this page covers (longitude ${round(B.west, 2)} to ${round(B.east, 2)}, latitude ${round(B.south, 2)} to ${round(B.north, 2)}). Positions are longitude first, then latitude.`);
    return polys;
  }
  const standBrief = f => { const p = f.properties || {}; return { number: p.stand_id, acres: round((+p.area_ha || 0) * 2.47105, 1), ...(p.AE_AGE != null && p.AE_AGE !== '' ? { age_years: +p.AE_AGE } : {}), ...((p.riparian === 1 || p.riparian === '1') ? { riparian: true } : {}) }; };
  async function groundSaid(lng, lat) { const d = await MapTools.groundAt(lng, lat); return d ? MapTools.groundText(d) + (d.reason && d.reason.why ? ` (${d.reason.why})` : '') : null; }

  /* ---------------- finding stands: find_stands, set_area's "find", the nearest stand go_to and describe_ground name ---------------- */
  const RAD = Math.PI / 180, MI = 3958.8, DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], SORTS = ['nearest', 'largest', 'oldest', 'youngest'], FILTERS = ['min_acres', 'max_acres', 'min_age', 'max_age', 'riparian'];
  const milesTo = (a, b) => { const h = Math.sin((b[1] - a[1]) * RAD / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin((b[0] - a[0]) * RAD / 2) ** 2; return 2 * MI * Math.asin(Math.min(1, Math.sqrt(h))); };
  const dirTo = (a, b) => { const d = (b[0] - a[0]) * RAD, y = Math.sin(d) * Math.cos(b[1] * RAD), x = Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) - Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos(d); return DIRS[Math.round((Math.atan2(y, x) / RAD + 360) / 45) % 8]; };
  const toBox = (p, b) => 0.98 * milesTo(p, [Math.min(Math.max(p[0], b[0]), b[2]), Math.min(Math.max(p[1], b[1]), b[3])]);      // miles from a point to a box [w, s, e, n], a little short (0 inside)
  const inBox = (c, b) => c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3], meets = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
  const ageOf = f => { const v = f.properties.AE_AGE; return v == null || v === '' || !isFinite(+v) ? null : +v; }, acresOf = f => round((+f.properties.area_ha || 0) * 2.47105, 1);
  const FIND = { where: T.str('near: round a point (the default); view: the stands whose centre is in the map\'s view; county: the county shown, or the one named by "county" (the default when "county" is given)', ['near', 'view', 'county']),
    lat: T.num('latitude of the point (default: the map centre); miles and directions are from it'), lng: T.num('longitude of the point'), within_miles: T.num('for "near": how far from the point, miles (default 3, at most 30)'),
    county: T.str("for \"county\": a county's name, e.g. \"Alachua\" (default: the county shown)"), min_acres: T.num('only stands of at least so many acres'), max_acres: T.num('only stands of at most so many acres'),
    min_age: T.num('only stands at least so many years old'), max_age: T.num('only stands at most so many years old'), riparian: T.bool('true: only riparian stands (a plan does not cut them); false: none of them'),
    sort: T.str('nearest (the default for near and view), largest (the default for county), oldest, youngest', SORTS), limit: T.int('how many to list (default 10, at most 50)') };
  /* the stands of the stand map shown that fit q (FIND), sorted. `first`: only the nearest is wanted, so the counties are read nearest first and no further
     than needed. -> { list: [{ f, c (its centre, as "stands inside a shape" takes it), d (miles), dir }], from, sort, notes, county } */
  async function search(q, first) {
    const where = q.where || (given(q, 'county') ? 'county' : 'near'), r = q.within_miles ?? 3, lim = q.limit ?? 10;
    if (given(q, 'lat') !== given(q, 'lng')) no('Give both "lat" and "lng", or neither (the map centre).');
    if (given(q, 'within_miles') && where !== 'near') no('"within_miles" goes with where "near".');
    if (given(q, 'county') && where !== 'county') no('"county" goes with where "county".');
    if (!(r > 0 && r <= 30)) no('"within_miles" is above 0 and at most 30.');
    if (!(lim >= 1 && lim <= 50)) no('"limit" is 1 to 50.');
    const m = map.getCenter(), from = given(q, 'lat') ? [q.lng, q.lat] : [m.lng, m.lat]; if (Math.abs(from[1]) > 90 || Math.abs(from[0]) > 180) no('Latitude is −90 to 90, longitude −180 to 180.');
    const sort = q.sort || (where === 'county' ? 'largest' : 'nearest'), byAge = sort === 'oldest' || sort === 'youngest' || given(q, 'min_age') || given(q, 'max_age');
    const shown = StandsUI.areas().find(x => x.id === StandsUI.area().id) || {}, cs = StandsUI.areas().filter(x => x.kind === 'county' && x.same_map && x.bounds), notes = [];
    const vb = map.getBounds(), view = [vb.getWest(), vb.getSouth(), vb.getEast(), vb.getNorth()];
    let units, county = null;                                      // what is read: counties ({ id, label, bounds }), or the stand map shown whole (id null)
    if (shown.kind === 'other') { if (where === 'county') no('The stand map shown is not cut by county: use where "near" or "view".'); units = [{ id: null, label: shown.label }]; }
    else if (!cs.length) no('This page has no stand map.');
    else if (where === 'county') {
      county = given(q, 'county') ? pick(cs, q.county, 'county') : shown.kind === 'county' ? shown
        : cs.filter(x => inBox([m.lng, m.lat], x.bounds)).sort((x, y) => (x.bounds[2] - x.bounds[0]) * (x.bounds[3] - x.bounds[1]) - (y.bounds[2] - y.bounds[0]) * (y.bounds[3] - y.bounds[1]))[0]
        || no('No county of the stand map is at the map centre: name one ("county"), or go to one first.');
      units = [county];
    } else {
      units = cs.filter(x => where === 'view' ? meets(x.bounds, view) : toBox(from, x.bounds) <= r).sort((x, y) => toBox(from, x.bounds) - toBox(from, y.bounds));
      if (!units.length) notes.push(where === 'view' ? 'No county of the stand map is in the map\'s view.' : `No county of the stand map lies within ${r} miles of the point.`);
    }
    const list = []; let best = Infinity, noAge = 0;
    for (const u of units) {
      if (first && u.bounds && best <= toBox(from, u.bounds)) break;
      let got; try { got = await StandsUI.standsOf(u.id); } catch (_) { no(`The stands of ${u.label} could not be read.`); }
      if (!got) { if (u.id == null) no('This page has no stand map.'); continue; }
      for (const { f, c } of got) {
        const d = milesTo(from, c), p = f.properties, ac = acresOf(f), age = ageOf(f);
        if ((where === 'near' && d > r) || (where === 'view' && !inBox(c, view))) continue;
        if ((given(q, 'min_acres') && ac < q.min_acres) || (given(q, 'max_acres') && ac > q.max_acres) || (given(q, 'riparian') && (p.riparian === 1 || p.riparian === '1') !== q.riparian)) continue;
        if (byAge && age == null) { noAge++; continue; }
        if ((given(q, 'min_age') && age < q.min_age) || (given(q, 'max_age') && age > q.max_age)) continue;
        list.push({ f, c, d, dir: dirTo(from, c) }); best = Math.min(best, d);
      }
    }
    const key = { nearest: x => x.d, largest: x => -(+x.f.properties.area_ha || 0), oldest: x => -ageOf(x.f), youngest: x => ageOf(x.f) }[sort];
    list.sort((x, y) => key(x) - key(y) || x.f.properties.stand_id - y.f.properties.stand_id);
    if (noAge) notes.push(`${noAge} stand${noAge === 1 ? '' : 's'} with no age left out.`);
    if (!list.length) { const fl = FILTERS.some(k => given(q, k)), that = fl ? ' that fits the filters' : '';
      notes.push(where === 'near' ? `No stand${that} lies within ${r} miles. To find more: a larger "within_miles" (at most 30)${fl ? ', fewer filters' : ''}, or where "county".`
        : where === 'view' ? `No stand${that} has its centre in the map's view. To find more: zoom out (go_to with "zoom_by": -1), or where "near" with a larger "within_miles"${fl ? ', or fewer filters' : ''}.`
        : `No stand of ${county.label}${that}. To find more: fewer filters, or another county.`); }
    return { list, from, sort, notes, county: county && county.label };
  }
  const standFound = (x, brief) => ({ ...(brief ? { number: x.f.properties.stand_id, acres: acresOf(x.f) } : standBrief(x.f)), ...(brief ? {} : { lat: round(x.c[1], 5), lng: round(x.c[0], 5) }), miles: round(x.d, 1), direction: x.dir });
  async function findStands(q) {
    const s = await search(q), list = s.list.slice(0, q.limit ?? 10);
    return { found: s.list.length, listed: list.length, from: { lat: round(s.from[1], 5), lng: round(s.from[0], 5) }, ...(s.county ? { county: s.county } : {}), stands: list.map(x => standFound(x)), ...(s.notes.length ? { note: s.notes.join(' ') } : {}) };
  }
  /* where a point is not on a stand: the nearest within 30 miles ({ number, acres, miles, direction }), null if none, undefined if the page has no stand map */
  async function nearestStand(lng, lat) {
    let s; try { s = await search({ where: 'near', lat, lng, within_miles: 30, limit: 1 }, true); } catch (err) { if (err instanceof Refused) return undefined; throw err; }
    return s.list.length ? standFound(s.list[0], true) : null;
  }
  async function standHere(lng, lat, at) {                         // what go_to (at the map centre) and describe_ground (at a point no stand covers) say of the stands there
    const f = at ? null : await StandsUI.standAt(lng, lat); if (f) return { stand: standBrief(f) };
    const n = await nearestStand(lng, lat); if (n === undefined && !at) return {};
    return { stand_note: `no stand of the stand map shown covers ${at || 'the map centre'}${n === null ? '; none lies within 30 miles' : ''}`, ...(n === undefined ? {} : { nearest_stand: n }) };
  }
  async function setArea(a) {
    const ways = ['polygon', 'bbox', 'stand_numbers', 'stands_at', 'find'].filter(k => given(a, k));
    if (ways.length !== 1) no('Give one of: "polygon", "bbox", "stand_numbers", "stands_at", "find".');
    const asStands = a.as === 'stands', shape = ways[0] === 'polygon' || ways[0] === 'bbox'; if (a.as && !shape) no('"as" goes with "polygon" or "bbox".');
    const had = aoiParts.length ? { parts: aoiParts, ids: aoiStandIds } : null, base = a.add ? aoiParts.length : 0, room = () => no(`One run takes at most ${MAX_UNITS} stands and drawn areas, each on its own. Choose fewer.`);
    let added = [], parts = [], note = '';
    if (shape && !asStands) parts = polygonsOf(a).map(c => ({ type: 'Polygon', coordinates: c }));
    else if (ways[0] === 'stand_numbers') {
      if (!a.stand_numbers.length) no('"stand_numbers" is empty.');
      for (const id of a.stand_numbers) { const f = await StandsUI.feature(id); if (!f) no(`There is no stand ${id} in the stand map.`); added.push(f); }
    } else if (ways[0] === 'stands_at') {
      if (!a.stands_at.length) no('"stands_at" is empty.');
      for (const p of a.stands_at) { const f = await StandsUI.standAt(p.lng, p.lat);
        if (!f) { const g = await groundSaid(p.lng, p.lat); no(`No stand of the stand map shown covers the point ${p.lat}, ${p.lng}.` + (g ? ` The ground there: ${g}.` : '')); }
        if (!added.some(x => x.properties.stand_id === f.properties.stand_id)) added.push(f); }
    } else if (ways[0] === 'find') {                               // the stands find_stands finds, as many as one run takes
      const left = MAX_UNITS - base; if (left < 1) room();
      const s = await search(a.find), fit = a.add ? s.list.filter(x => !aoiStandIds.includes(x.f.properties.stand_id)) : s.list, k = Math.min(a.find.limit ?? 10, left, fit.length);
      if (!k) no(s.list.length ? 'The stands found are in the area already.' : s.notes.join(' '));
      added = fit.slice(0, k).map(x => x.f);
      note = [k < fit.length ? `${fit.length} stands fit; the ${k} ${s.sort} were taken${k === left && left < (a.find.limit ?? 10) ? ` (one run takes at most ${MAX_UNITS})` : ''}.` : `${k} stand${k === 1 ? '' : 's'} found and taken.`, ...s.notes].join(' ');
    }
    const stands = added.length || asStands || (a.add && isStandSrc());
    if (stands && base + added.length + parts.length > MAX_UNITS) room();
    clearTimeout(aoiTimer);
    if (!a.add) { aoiParts = []; aoiStandIds = []; }
    if (shape && asStands) {                                       // the stands whose centre lies inside the shape (the page's "Select stands in polygon")
      const polys = polygonsOf(a), k = await StandsUI.selectInPolygon(polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }, 'the shape given');
      clearTimeout(aoiTimer); note = StandsUI.said() || status.textContent;
      if (!k) { if (!a.add && had) { aoiParts = had.parts; aoiStandIds = had.ids; } no(note.charAt(0).toUpperCase() + note.slice(1) + '.'); }
    } else {
      for (const f of added) noteStandRiparian(f);
      if (added.length) { addStandParts(added.map(f => [f.properties.stand_id, f.geometry])); clearTimeout(aoiTimer); }
      for (const g of parts) aoiParts.push(g);
    }
    await submitAoiUnion();
    if (!aoiOk) no(failed() ? status.textContent : 'The area could not be read.');
    if (a.show !== false) zoomToAoi();
    return { area: areaBrief(), ...(note ? { note } : {}) };
  }
  function areaSummary(a = {}) {
    if (!aoiParts.length) no('No area is chosen: use set_area.');
    if (!aoiOk || !lastAoi) no('The area is still being read.');
    const d = lastAoi, ac = Math.max(d.acres, 1), stats = sourceInfo().kind === 'units';
    const out = { ...areaBrief(), source: sourceInfo().name || '', basal_area_ft2_ac: round(d.ba_total / ac, 1),
      ...(stats ? { stems_per_acre: round(d.tpa_expanded / ac, 0), ...(d.bare_acres > 0 ? { bare_forest_land_acres: round(d.bare_acres, 1) } : {}) }
                : { live_carbon_tons: round(d.carbon_l, 0), live_biomass_tons: round(d.drybio_l, 0), live_volume_ft3: round(d.volcfnet_l, 0) }),
      species: bySpecies(d.cells, d.acres, a.detail ? 40 : 6) };
    if (a.detail) out.basal_area_by_species_and_diameter = Charts.perAcre(d.cells, d.acres).map(c => ({ code: c.symbol, diameter_from_in: c.dbh_lo, ft2_ac: round(c.ba, 2) })).filter(c => c.ft2_ac > 0);
    return out;
  }

  /* ---------------- source, engine ---------------- */
  async function areaRead() { if (currentAoiGeom) { await until(() => aoiOk || failed(), 120000, 'Reading the area'); if (!aoiOk) no(status.textContent); } }
  async function setSource(a) {
    const out = {}, n = scenarios.length;
    if (given(a, 'source')) { const s = pick(SOURCES, a.source, 'vegetation source', x => [x.id, x.name]); setControl('source', s.id, 'vegetation source'); await areaRead(); out.source = sourceBrief(); out.engine = engineBrief(); }
    if (given(a, 'stand_vegetation')) { setControl('standVeg', a.stand_vegetation, "the stands' vegetation"); await areaRead(); out.stand_vegetation = standVeg; }
    if (!Object.keys(out).length) no('Give "source", "stand_vegetation" or both.');
    if (aoiParts.length) out.area = areaBrief();
    if (n && !scenarios.length) out.note = `${n} scenario${n === 1 ? '' : 's'} of the vegetation before ${n === 1 ? 'was' : 'were'} cleared`;
    return out;
  }
  function climateOf(c) {
    if (c === 'default') return null;
    if (!c || typeof c !== 'object') no('"climate" is "default" or a climate scenario (list_options with what: ["climate"] shows its form).');
    const d = ClimateUI.defaultClimate(), w = { baseline: { ...d.baseline, ...(c.baseline || {}) }, co2: { ...d.co2, ...(c.co2 || {}) }, changes: Array.isArray(c.changes) ? clone(c.changes) : [] };
    const BM = ['forecast', 'repeat', 'average'], CM = ['constant', 'linear', 'ssp245', 'ssp585'], VARS = ['tmean', 'tmin', 'tmax', 'ppt'];
    if (!BM.includes(w.baseline.mode)) no(`The climate's baseline mode must be one of: ${BM.join(', ')}.`);
    if (!CM.includes(w.co2.mode)) no(`The climate's CO₂ mode must be one of: ${CM.join(', ')}.`);
    w.changes.forEach((ch, i) => { if (!ch || !VARS.includes(ch.var) || !['add', 'mul'].includes(ch.kind) || !['step', 'ramp'].includes(ch.shape)) no(`Climate change ${i + 1}: "var" is one of ${VARS.join(', ')}; "kind" is add (in the variable's unit) or mul (percent); "shape" is step or ramp.`); if (ch.months === undefined) ch.months = null; });
    const p = ClimateUI.problems(w); if (p.any) no('The climate scenario: ' + [p.base, p.co2, ...p.rows.flatMap((m, i) => Object.values(m).map(t => `change ${i + 1}: ${t}`))].filter(Boolean).join('; ') + '.');
    return ClimateUI.isDefault(w) ? null : w;
  }
  async function setEngine(a) {
    if (!given(a, 'engine') && !given(a, 'climate')) no('Give "engine", "climate" or both.');
    if (given(a, 'engine')) {
      const e = pick(PAN.engines, a.engine, 'engine', x => [x.id, x.label]);
      if (!e.enabled) no(`${e.label} is not available on this page.` + (PAN.meta && PAN.meta.message ? ' ' + PAN.meta.message : ''));
      if (e.id !== PAN.engine && !PanUI.setEngine(e.id)) no(`${e.label} could not be chosen.`);
      if (PanUI.isPan()) await until(() => !!PanUI.curParams() || failed(), 60000, 'Reading the parameter set'); if (PanUI.isPan() && !PanUI.curParams()) no(status.textContent);
    }
    if (given(a, 'climate')) {
      const e = PanUI.engineById(PAN.engine); if (!e || !e.climate) no(`${PanUI.engineLabel()} takes no climate scenario. Engines that do: ${PAN.engines.filter(x => x.enabled && x.climate).map(x => x.label).join('; ') || 'none here'}.`);
      PAN.climate = climateOf(a.climate); ClimateUI.renderSummary();
    }
    return { engine: engineBrief(), ...canRun() };
  }

  /* ---------------- the plan ---------------- */
  const firstSpecies = () => PanUI.isPan() ? ((PanUI.curParams() && (PanUI.curParams().species || [])[0]) || 'PITA') : 'LP';
  const usual = () => ({ kind: 'bau_harvest', label: 'Business as usual', owner: 'private', reserved: false, level: 'recent', multiplier: 1, replicates: 5 });
  const KINDS = ['harvest', 'plant', 'bau_harvest', 'rx_harvest', 'thin'];
  function actionOf(a, at) {                                       // an action as given, its missing parts filled as "+ Add action" fills them
    if (!a || typeof a !== 'object' || Array.isArray(a) || !KINDS.includes(a.kind)) no(`${at}: "kind" must be harvest (a cut), plant or bau_harvest (Cut as usual). list_options with what: ["plan"] shows an action of each.`);
    if (a.kind === 'plant') return { ...Plan.plant(firstSpecies()), ...clone(a) };
    if (a.kind === 'bau_harvest') return { ...usual(), ...clone(a) };
    return Plan.fromAction(clone(a));
  }
  function showPlan() { el('pCycles').value = plan.cycles; el('pPeriod').value = plan.period; renderActions(); }
  function putPlan(doc) {
    const acts = doc.actions == null ? [] : doc.actions; if (!Array.isArray(acts)) no('"actions" must be a list (an empty one: the stands only grow).');
    const cycles = doc.periods ?? doc.cycles ?? planNow().cycles, period = doc.years_per_period ?? doc.period ?? planNow().period;
    if (!(Number.isInteger(cycles) && cycles >= 1 && cycles <= 40)) no('"periods" must be a whole number from 1 to 40.');
    if (!(Number.isInteger(period) && period >= 1 && period <= 20)) no('"years_per_period" must be a whole number from 1 to 20.');
    plan = Plan.fromAny({ name: typeof doc.name === 'string' && doc.name ? doc.name : plan.name, cycles, period, actions: acts.map((x, i) => actionOf(x, `Action ${i + 1}`)) });
    showPlan();
  }
  const planDoc = () => { const p = Plan.fromAny(planNow()); return { name: p.name, periods: p.cycles, years_per_period: p.period, actions: p.actions }; };
  const actionAt = n => plan.actions[n - 1] || no(`There is no action ${n}: the plan holds ${plan.actions.length}.`);
  function setField(a) {
    const act = actionAt(a.number), path = String(a.field).split('.'), key = path.pop(); let o = act;
    for (const k of path) { o = o == null ? o : o[k]; if (o == null || typeof o !== 'object') no(k === 'plant_after' ? 'This cut plants nothing after it: set the field "plant_after" first (to { species, tpa, survival }).' : `Action ${a.number} has no "${a.field}".`); }
    if (!(key in o)) no(`Action ${a.number} has no "${a.field}". Its fields: ${fieldsOf(act).join(', ')}.`);
    const was = o[key], v = a.value;
    if (a.field === 'kind') no('The kind of an action is not changed: remove it and add another.');
    if (a.field === 'plant_after') { if (v !== null && (typeof v !== 'object' || Array.isArray(v))) no('"plant_after" is null (plant nothing) or { species, tpa, survival }.'); o[key] = v === null ? null : { species: firstSpecies(), tpa: 600, survival: 80, ...v }; }
    else { if (was != null && typeof was !== typeof v) no(`"${a.field}" takes ${typeof was === 'number' ? 'a number' : typeof was === 'boolean' ? 'true or false' : 'text'}.`); o[key] = key === 'species' ? String(v).replace(/\s+/g, '') : v; }
    renderActions();
    return { action: `${a.number}. ${Plan.summary(plan.actions[a.number - 1], plan)}`, ...canRun() };
  }
  function fieldsOf(o, pre = '') { return Object.keys(o).flatMap(k => k === 'kind' ? [] : (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) && k !== 'budget') ? fieldsOf(o[k], pre + k + '.') : [pre + k]); }
  const canRun = () => { const b = runBlock(); return b ? { ready_to_run: false, stops_a_run: b.text } : { ready_to_run: true }; };
  const TEMPLATES = ['grow_only', 'thin', 'partial_cut', 'clearcut_replant', 'cut_as_usual'];
  function templateActions(a) {
    const at = a.at ?? 1, rep = c => { c.cycle = at; if (a.every) c.repeat_every = a.every; if (given(a, 'cut_species')) c.selection.species = a.cut_species; return c; };
    if (a.template === 'grow_only') return [];
    if (a.template === 'cut_as_usual') return [usual()];
    if (a.template === 'thin') { const c = rep(Plan.cut('thinning')); if (given(a, 'leave_basal_area')) c.removal.value = a.leave_basal_area; return [c]; }
    if (a.template === 'partial_cut') { const c = rep(Plan.cut('partial')); if (given(a, 'take_percent')) c.removal.value = a.take_percent; return [c]; }
    const c = rep(Plan.cut('clearcut', a.plant_species || firstSpecies())); if (given(a, 'trees_per_acre')) c.plant_after.tpa = a.trees_per_acre; return [c];
  }
  const TEMPLATE = { template: T.str('the pattern: grow_only (no action), thin (leave a basal area, from below), partial_cut (take a share of the biomass), clearcut_replant, cut_as_usual (cutting as the forest inventory records it; Pan engines)', TEMPLATES),
    at: T.int('the period at which the cut is made (1 = after the first period; 0 = now, Pan engines only). Default 1'), every: T.int('repeat the cut every so many periods (0 or left out: once)'),
    leave_basal_area: T.num('thin: the basal area left, ft²/ac (default 80)'), take_percent: T.num('partial_cut: the share of the biomass taken, % (default 30)'),
    cut_species: T.str('the species cut: "all" (default) or codes with commas between, e.g. "PITA,PIEL"'), plant_species: T.str('clearcut_replant: the species planted, a code or several with commas (default: the first species of the engine)'),
    trees_per_acre: T.num('clearcut_replant: trees planted per acre (default 600)'), periods: T.int('how many periods to simulate (1 to 40)'), years_per_period: T.int('the years of a period (1 to 20)'), name: T.str("the plan's name") };
  function planFromTemplate(a) { putPlan({ name: a.name || a.template.replace(/_/g, ' '), periods: a.periods, years_per_period: a.years_per_period, actions: templateActions(a) }); return planBrief(); }

  /* ---------------- a run ---------------- */
  let lastRun = null;                                              // the outcome of the last run a command started: { ok, name | error }
  const runError = () => (el('runPill').className === 'err' && el('pillLine').textContent) || status.textContent;
  async function finish(before, job) {
    try { await job.p; lastRun = (lastSim && lastSim !== before && !failed()) ? { ok: true, name: (scenarios[activeIdx] || {}).name } : { ok: false, error: runError() }; }
    catch (err) { lastRun = { ok: false, error: Messages.error(err, 'simulate error').text }; }
    if (!lastRun.ok && activeIdx < 0 && job.was >= 0 && scenarios[job.was]) { activeIdx = job.was; el('scenName').value = scenarios[job.was].name; renderScenarioChips(); }
    return lastRun;
  }
  async function runScenario(a = {}) {
    if (running) no('A run is under way: wait for it (run_status says how far it is).');
    planNow(); const block = runBlock(); if (block) no(block.text);
    if (given(a, 'name') && scenarios.some((s, i) => s.name === a.name && !(a.replace && i === activeIdx))) no(`A scenario is called "${a.name}" already: give another name.`);
    const was = activeIdx;
    if (!a.replace) { if (scenarios.length >= MAX_SCENARIOS) no(`The page keeps at most ${MAX_SCENARIOS} scenarios: delete one (delete_scenario), or run with "replace": true to run the active one again.`); activeIdx = -1; el('scenName').value = ''; }
    else if (activeIdx < 0) no('"replace" runs the active scenario again, and none is active.');
    if (given(a, 'name')) el('scenName').value = a.name;
    const before = lastSim, job = { was, p: runSim() }, done = finish(before, job);
    if (a.wait === false) return { started: true, note: 'run_status says how far it is; get_results gives the result when it is done' };
    const r = await done; if (!r.ok) no(r.error);
    return resultBrief(scenarios[activeIdx], a);
  }
  function runStatus() {
    if (running) return { running: true, done_pct: el('ringPct').textContent.replace('%', '').trim() || null, now: el('pillLine').textContent, ...(el('pillSub').textContent ? { waiting: el('pillSub').textContent } : {}), for: el('pillTime').textContent };
    return { running: false, ...(lastRun ? { last_run: lastRun } : {}), scenarios: scenList() };
  }

  /* ---------------- the map ---------------- */
  async function atRest() { await sleep(60); try { await until(() => !map.isMoving(), 5000, 'Moving the map'); } catch (_) { /* a slow machine: the map is where it is */ } }
  const boundsOf = gs => { let w = 180, s = 90, e = -180, n = -90; const walk = c => { if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk); }; gs.forEach(g => walk(g.coordinates)); return [[w, s], [e, n]]; };
  async function goTo(a) {
    const out = {}, places = ['county', 'lat', 'stand', 'area', 'bbox'].filter(k => k === 'lat' ? given(a, 'lat') || given(a, 'lng') : k === 'area' ? a.area === true : given(a, k)), place = places[0];
    if (places.length > 1) no('Go to one place at a time: "county", "lat" and "lng", "stand", "area" or "bbox". "move", "zoom" and "zoom_by" may go with it.');
    if (given(a, 'zoom') && given(a, 'zoom_by')) no('Give "zoom" or "zoom_by", not both.');
    if (place === 'county') {
      const list = StandsUI.areas().filter(x => x.kind === 'county' && x.same_map); if (!list.length) no('This page has no county stand map: go to a point instead ("lat", "lng").');
      const c = pick(list, a.county, 'county'); StandsUI.showArea(c.id, true);
      await until(() => !!map.getLayer('stands-fill') || !StandsUI.on(), 60000, 'Reading the stands of the county'); if (!StandsUI.on()) no(`The stands of ${c.label} could not be read.`);
      out.shown = { county: c.label, stands: c.stands };
    } else if (place === 'lat') {
      if (!given(a, 'lat') || !given(a, 'lng')) no('Give both "lat" and "lng".');
      if (Math.abs(a.lat) > 90 || Math.abs(a.lng) > 180) no('Latitude is −90 to 90, longitude −180 to 180.');
      map.jumpTo({ center: [a.lng, a.lat], zoom: given(a, 'zoom') ? a.zoom : Math.max(map.getZoom(), 12) });
    } else if (place === 'stand') { const f = await StandsUI.feature(a.stand); if (!f) no(`There is no stand ${a.stand} in the stand map shown.`); map.fitBounds(boundsOf([f.geometry]), { padding: 80, maxZoom: 17, duration: 0 }); }
    else if (place === 'area') { if (!aoiParts.length) no('No area is chosen: use set_area.'); map.fitBounds(boundsOf(aoiParts), { padding: 80, maxZoom: 16, duration: 0 }); }
    else if (place === 'bbox') { polygonsOf({ bbox: a.bbox }); map.fitBounds([[a.bbox.west, a.bbox.south], [a.bbox.east, a.bbox.north]], { padding: 20, duration: 0 }); }
    else if (!['move', 'zoom', 'zoom_by'].some(k => given(a, k))) no('Give a place ("county", "lat" and "lng", "stand", "area": true or "bbox"), or "move", "zoom" or "zoom_by".');
    await atRest();
    if (given(a, 'move')) {                                        // the centre shifted so many miles (default: half the view's width) towards a direction
      const c = map.getCenter(), b = map.getBounds(), mi = a.move.miles ?? milesTo([b.getWest(), c.lat], [b.getEast(), c.lat]) / 2, t = DIRS.indexOf(a.move.direction) * 45 * RAD;
      if (!(mi > 0)) no('"miles" is above 0.');
      const lat = c.lat + mi * Math.cos(t) / (MI * RAD), lng = c.lng + mi * Math.sin(t) / (MI * RAD * Math.max(Math.cos(c.lat * RAD), 0.01));
      map.jumpTo({ center: [((lng + 540) % 360) - 180, Math.max(-85, Math.min(85, lat))] }); await atRest();
    }
    if ((given(a, 'zoom') && place !== 'lat') || given(a, 'zoom_by')) { map.jumpTo({ zoom: given(a, 'zoom') ? a.zoom : map.getZoom() + a.zoom_by }); await atRest(); }
    out.map = mapBrief(); const c = map.getCenter(); return { ...out, ...(await standHere(c.lng, c.lat)) };
  }
  const LAYERS = { stands: ['stOn', null, 'stands layer'], vegetation: ['showAttr', null, 'vegetation layer'], bare_forest_land: ['showBare', 'bareRow', 'layer of bare forest land'],
                   converted_ground: ['showConv', 'convRow', 'layer of converted ground'], possible_forest_land: ['showPossible', 'possibleRow', 'layer of possible forest land'], result: ['showSim', 'simLayerGrp', "layer of a run's result"] };
  async function setDisplay(a) {
    if (!Object.keys(a).some(k => given(a, k))) no('Give at least one of: background, layers, vegetation_colour, stands_colour, result_colour, result_period.');
    if (given(a, 'background')) { const b = pick([...el('basemap').options].map(o => ({ id: o.value, label: o.textContent.trim() })), a.background, 'background'); setControl('basemap', b.id, 'background'); }
    for (const [k, on] of Object.entries(a.layers || {})) { if (on == null) continue; const L = LAYERS[k]; if (L[1] && !there(L[1])) no(k === 'result' ? 'No result is on the map: run a scenario first.' : `This page has no ${L[2]} for the vegetation source chosen.`); setControl(L[0], on, L[2]); }
    if (given(a, 'vegetation_colour')) { const o = pick(Object.values(attrs).map(x => ({ id: x.name, label: x.label })), a.vegetation_colour, 'colouring of the vegetation layer'); setControl('attr', o.id, 'the colouring of the vegetation layer'); }
    if (given(a, 'stands_colour')) { const o = pick([...el('stColor').options].filter(x => !x.disabled).map(x => ({ id: x.value, label: x.textContent.trim() })), a.stands_colour, 'colouring of the stands'); setControl('stColor', o.id, 'the colouring of the stands'); }
    if (given(a, 'result_colour') || given(a, 'result_period')) {
      if (!lastSim) no('No result is shown: run a scenario first.');
      if (given(a, 'result_colour')) setControl('simMapMetric', a.result_colour, "the colouring of the run's result");
      if (given(a, 'result_period')) { const mx = +el('simSlider').max; if (a.result_period < 0 || a.result_period > mx) no(`The result holds periods 0 (now) to ${mx}.`); onSlider(a.result_period); }
    }
    if (a.layers && a.layers.stands) await until(() => !!map.getLayer('stands-fill') || !StandsUI.on(), 60000, 'Reading the stands layer').catch(() => {});
    return { display: displayBrief() };
  }

  /* ---------------- the list ---------------- */
  function def(name, tier, description, inputSchema, run, opts = {}) { REG.set(name, { name, tier, description, inputSchema, run, readOnly: !!opts.readOnly, duringRun: !!opts.duringRun || !!opts.readOnly }); }
  const NONE = T.obj({});
  const RESULT = { measures: T.list(T.str('a measure', Object.keys(MEASURES)), 'the measures wanted (default: all five)'),
                   include: T.list(T.str('', INCLUDE), 'more than the short answer: "series" (every period\'s value), "species" (basal area by species at the start and the end), "notes" (how the run was made, data filled in)') };
  const AREA = { polygon: T.free('a GeoJSON Polygon or MultiPolygon (a geometry, a feature or a collection); positions are [longitude, latitude]'), bbox: BBOX,
    as: T.str('with "polygon" or "bbox": "area" (default) takes the shape itself as a drawn area; "stands" takes the mapped stands whose centre lies inside it (as many as one run takes, spread evenly)', ['area', 'stands']),
    stand_numbers: T.list(T.int('a stand number of the stand map shown'), 'mapped stands by their numbers'), stands_at: T.list(POINT, 'the mapped stand under each point'),
    find: T.obj(FIND, [], 'the stands find_stands finds (the same inputs) become the area: the first "limit" of them (default 10), as many as one run takes'),
    add: T.bool('true: add to the area chosen; false (default): replace it'), show: T.bool('false: leave the map where it is (default: the map goes to the area)') };
  const SETUP = { source: T.str('the vegetation source: its id or name (list_options)'), stand_vegetation: T.str("what mapped stands take their vegetation from: auto (the vegetation source) or stands-gen (the stand's own generated vegetation, where offered)", ['auto', 'stands-gen']),
    engine: T.str('the engine: its id or name, e.g. "HBAD4P", "PnET", "Biomass Succession", "FVSjl" (list_options)'), climate: T.any('"default", or a climate scenario { baseline, co2, changes } for an engine that takes one (list_options with what: ["climate"])') };
  const PLAN_DOC = T.free('the plan: { name, periods (1 to 40), years_per_period (1 to 20), actions: [...] }. An action is { kind: "harvest" | "plant" | "bau_harvest", ... }; "cycle" is the period at which it happens (0 = now, 1 = after the first period). Parts left out take the page\'s starting values. list_options with what: ["plan"] shows an action of each kind and the choices of each field; a plan file saved by the page (cycles, period) reads too');

  // ---- granular: read
  def('get_state', 'granular', 'Where things stand: the map, the vegetation source, the engine, the area chosen, the plan, the scenarios, what the map shows.', NONE, () => ({
    version: (window.FE_VERSION || {}).version || null, map: mapBrief(), source: sourceBrief(), stand_vegetation: standVeg, ...(RUNS ? { engine: engineBrief() } : { engine: null, note: 'this page runs no simulation' }),
    area: areaBrief(), plan: planBrief(), running: running, scenarios: scenList(), display: displayBrief() }), { readOnly: true });
  def('list_options', 'granular', 'What is on offer. Without "what": the vegetation sources, engines, backgrounds, layers, measures and plan templates. Ask for the long lists by name: "counties", "species" (of the engine chosen, with names), "plan" (an action of each kind and the choices of its fields), "climate" (the form of a climate scenario).',
    T.obj({ what: T.list(T.str('', ['sources', 'engines', 'backgrounds', 'layers', 'measures', 'templates', 'counties', 'species', 'plan', 'climate']), 'the lists wanted'), filter: T.str('for counties and species: only those whose name or code holds this text') }), a => {
      const what = a.what && a.what.length ? a.what : ['sources', 'engines', 'backgrounds', 'layers', 'measures', 'templates'], out = {}, f = String(a.filter || '').trim().toLowerCase(), hit = (...t) => !f || t.some(x => String(x || '').toLowerCase().includes(f));
      const opts = id => el(id) ? [...el(id).options].filter(o => !o.disabled && o.value !== '').map(o => ({ id: o.value, name: o.textContent.trim() })) : [];
      for (const w of what) {
        if (w === 'sources') { out.sources = SOURCES.map(s => ({ id: s.id, name: s.name, ...(s.detail ? { about: s.detail } : {}), ...(s.pan_only ? { note: 'Pan engines only' } : {}), ...(s.id === sourceInfo().id ? { chosen: true } : {}) })); out.stand_vegetation = opts('standVeg'); }
        if (w === 'engines') { out.engines = PAN.engines.map(e => ({ id: e.id, name: e.label, available: !!e.enabled, takes_climate: !!e.climate, ...(e.id === PAN.engine ? { chosen: true } : {}) }));
          out.what_a_plan_may_hold = { FVSjl: 'a cut that leaves a basal area or trees per acre or takes all trees, from below or above, by diameter; planting; first cut after the first period; no Cut as usual',
                                       'the Pan engines': 'every cut of the page (also a share of the biomass, a stand density index, by age, in proportion, some of the stands, at the start), planting, Cut as usual' }; }
        if (w === 'backgrounds') out.backgrounds = opts('basemap');
        if (w === 'layers') { out.layers = Object.keys(LAYERS).filter(k => !LAYERS[k][1] || there(LAYERS[k][1]) || k === 'result'); out.vegetation_colours = opts('attr'); out.stands_colours = opts('stColor'); out.result_colours = opts('simMapMetric'); }
        if (w === 'measures') out.measures = Object.entries(MEASURES).map(([id, [name, unit]]) => ({ id, name, unit }));
        if (w === 'templates') out.templates = TEMPLATES;
        if (w === 'counties') { const l = StandsUI.areas().filter(x => x.kind === 'county' && x.same_map && hit(x.label)); out.counties = l.slice(0, 400).map(x => x.label); if (l.length > 400) out.counties_more = l.length - 400; out.stand_map_shown = StandsUI.area().label; }
        if (w === 'species') { const l = PanUI.speciesList().filter(c => hit(c, PanUI.spName(c))); out.species = l.slice(0, 300).map(c => PanUI.spName(c) ? { code: c, name: PanUI.spName(c) } : { code: c }); if (l.length > 300) out.species_more = l.length - 300; out.species_of = PanUI.engineLabel(); }
        if (w === 'plan') out.plan = { actions: { cut: Plan.cut('thinning'), clearcut_and_plant: Plan.cut('clearcut', firstSpecies()), plant: Plan.plant(firstSpecies()), cut_as_usual: usual() },
          fields: { cycle: 'the period at which it happens: 0 = now (Pan engines), 1 = after the first period', repeat_every: 'periods between repeats, 0 = once', 'selection.species': '"all" or codes with commas between',
            'selection.age_lo/age_hi, dbh_lo/dbh_hi': 'the trees cut, by age (years) and diameter (inches); 0 and 999: no limit',
            'removal.type': { residual_ba: 'leave a basal area, ft²/ac', residual_tpa: 'leave trees per acre', residual_sdi: 'leave a stand density index', percent_biomass: 'take a share of the biomass, %', clearcut: 'all trees' },
            'removal.direction': { below: 'small trees first', above: 'large trees first', proportional: 'the same share of every size' },
            'stands.rank': { all: 'all stands', max_biomass: 'the most biomass first', oldest: 'the oldest first', random: 'at random' }, 'stands.area_pct': 'the share of the stands cut, %',
            plant_after: 'null, or { species, tpa (trees per acre), survival (%) }', 'plant: species, tpa, survival': 'species codes with commas, trees per acre of each, the share that survive (%)',
            'cut as usual: owner': ['private', 'national forest', 'other federal', 'state and local', 'recorded', 'map'], 'cut as usual: level': { recent: 'the last five years continue', long_run: 'the long-run level' },
            'cut as usual: multiplier, replicates, reserved': 'the rate times this (above 0, at most 10); runs (1 to 30); reserved land (public owners only)' } };
        if (w === 'climate') out.climate = { default: 'default', form: ClimateUI.defaultClimate(), baseline_modes: { forecast: 'the future climate supplied', repeat: 'repeat the last T years', average: 'the average of the last K windows of T years' },
          co2_modes: ['constant', 'linear (rate_ppm_per_yr)', 'ssp245', 'ssp585'], change: { var: 'tmean | tmin | tmax | ppt', kind: 'add (°C, mm) | mul (percent)', value: 2, shape: 'step | ramp', start_year: 2030, end_year: 2080, months: 'null (all) or a list of 1 to 12' } };
      }
      return out;
    }, { readOnly: true });
  def('describe_ground', 'granular', 'What is at a point (default: the map centre): the county, the ground (forest land, bare, converted and why, possible forest land) and the mapped stand that covers it; where none does, the nearest stand within 30 miles.', T.obj({ lat: T.num('latitude'), lng: T.num('longitude') }), async a => {
    if (given(a, 'lat') !== given(a, 'lng')) no('Give both "lat" and "lng", or neither (the map centre).');
    const c = map.getCenter(), lng = given(a, 'lng') ? a.lng : c.lng, lat = given(a, 'lat') ? a.lat : c.lat, f = await StandsUI.standAt(lng, lat), g = await groundSaid(lng, lat);
    return { lat: round(lat, 5), lng: round(lng, 5), county: countyText(MapTools.countyAt(lng, lat)), ground: g || 'this page cannot say what the ground is here', stand: f ? standBrief(f) : null,
             ...(f ? {} : await standHere(lng, lat, 'this point')) };
  }, { readOnly: true });
  def('find_stands', 'granular', 'Find mapped stands and list them briefly, each with its number, acres, age, centre, and miles and direction from the point: round a point (default: the map centre), in the map\'s view, or in a county; by size, age and the riparian mark; nearest, largest, oldest or youngest first. set_area with "find" takes the same inputs and makes the stands found the area.',
    T.obj(FIND), findStands, { readOnly: true });

  // ---- granular: the area
  def('go_to', 'granular', 'Move the map: to a county of the stand map (its stands are shown), a point, a stand by number, the area chosen, or a box; then, if wanted, shift it some miles towards a direction, or zoom in or out. Says the stand at the map centre, else the nearest one.',
    T.obj({ county: T.str("a county's name, e.g. \"Alachua\" or \"Clarke County, GA\""), lat: T.num('latitude'), lng: T.num('longitude'), stand: T.int('a stand number: the map fits the stand'), area: T.bool('true: the map fits the area chosen'), bbox: BBOX,
            move: T.obj({ direction: T.str('the direction', DIRS), miles: T.num("how far (default: half the view's width)") }, ['direction'], 'shift the map centre'), zoom: T.num('map zoom, 3 (far) to 19 (near)'), zoom_by: T.num('added to the zoom: 1 nearer, -1 further') }), goTo, { duringRun: true });
  def('set_area', 'granular', 'Choose the area to summarise and simulate, in one of five ways: a shape ("polygon" or "bbox") taken as a drawn area, the mapped stands inside a shape ("as": "stands"), mapped stands by number, the mapped stands under points, or the stands find_stands finds ("find"). Answers when the area has been read, with its acres and stands.', T.obj(AREA), setArea);
  def('clear_area', 'granular', 'Clear the area chosen (its scenarios go with it).', NONE, () => { clearAoi(); return { area: areaBrief() }; });
  def('summarize_area', 'granular', 'The vegetation of the area chosen now: acres, stand age, basal area, carbon or stems, and the leading species. "detail": every species, and basal area by species and diameter class.', T.obj({ detail: T.bool('true: the long form') }), areaSummary, { readOnly: true });

  // ---- granular: source and engine
  def('set_source', 'granular', 'Choose the vegetation source (what the area is read from) and what mapped stands take their vegetation from. The area chosen is read again; scenarios of the vegetation before are cleared.', T.obj({ source: SETUP.source, stand_vegetation: SETUP.stand_vegetation }), setSource);
  def('set_engine', 'granular', 'Choose the simulation engine, and for an engine that takes one, the climate scenario.', T.obj({ engine: SETUP.engine, climate: SETUP.climate }), setEngine);

  // ---- granular: the plan
  def('get_plan', 'granular', 'The plan as it stands, whole (to change and send back with set_plan), with a line for each action and whether it can run.', NONE, () => ({ plan: planDoc(), ...planBrief() }), { readOnly: true });
  def('set_plan', 'granular', 'Replace the plan. Answers with a line for each action, and what stops a run if something does.', T.obj({ plan: PLAN_DOC }, ['plan']), a => { putPlan(a.plan); return planBrief(); });
  def('add_action', 'granular', 'Add one action to the plan: a starting form by name ("preset"), or a whole action; "fields" then sets some of its fields.',
    T.obj({ preset: T.str('thinning (leave 80 ft²/ac from below), clearcut (and plant), partial (take 30 % of the biomass), plant, cut_as_usual', ['thinning', 'clearcut', 'partial', 'plant', 'cut_as_usual']), action: T.free('a whole action instead of a preset (see set_plan)'),
            fields: T.free('fields of the new action to set, by path: e.g. { "cycle": 2, "removal.value": 60, "selection.species": "PITA" }') }), a => {
      if (given(a, 'preset') === given(a, 'action')) no('Give "preset" or "action" (one of them).');
      if (a.preset === 'cut_as_usual' || (a.action && a.action.kind === 'bau_harvest')) { if (plan.actions.some(x => x.kind === 'bau_harvest' || x.kind === 'rx_harvest')) no('A plan holds one Cut as usual: it is in the plan already.'); }
      const act = a.action ? actionOf(a.action, 'The action') : a.preset === 'cut_as_usual' ? usual() : a.preset === 'plant' ? Plan.plant(firstSpecies()) : Plan.cut(a.preset, firstSpecies());
      plan.actions.push(act); const n = plan.actions.length;
      try { for (const [field, value] of Object.entries(a.fields || {})) setField({ number: n, field, value }); } catch (err) { plan.actions.pop(); renderActions(); throw err; }
      renderActions(); return { number: n, action: `${n}. ${Plan.summary(plan.actions[n - 1], plan)}`, ...canRun() };
    });
  def('remove_action', 'granular', 'Remove an action from the plan by its number (as get_plan lists them).', T.obj({ number: T.int('the action\'s number, from 1') }, ['number']), a => { actionAt(a.number); plan.actions.splice(a.number - 1, 1); renderActions(); return planBrief(); });
  def('set_action_field', 'granular', 'Change one field of one action, e.g. field "cycle", "removal.value", "selection.species", "plant_after.tpa"; for the plan as a whole: field "periods" or "years_per_period" with number 0.',
    T.obj({ number: T.int('the action\'s number, from 1 (0: the plan itself)'), field: T.str('the field, by path'), value: T.any('the new value') }, ['number', 'field', 'value']), a => {
      if (a.number === 0) { if (!['periods', 'years_per_period', 'name'].includes(a.field)) no('Of the plan itself: "periods", "years_per_period" or "name".'); putPlan({ ...planDoc(), [a.field]: a.value }); return planBrief(); }
      return setField(a);
    });
  def('check_plan', 'granular', 'Can the plan run as it stands, on the area and engine chosen? If not: what stops it, in the page\'s words.', NONE, () => ({ ...canRun(), plan: planBrief().actions }), { readOnly: true });

  // ---- granular: runs and results
  def('run_scenario', 'granular', 'Run the plan on the area chosen and answer when the run is done, with the short result. Each run is a new scenario unless "replace" is true. A run takes seconds to minutes.',
    T.obj({ name: T.str('the scenario\'s name (default: Scenario N)'), replace: T.bool('true: run the active scenario again in its place'), wait: T.bool('false: start the run and answer at once (then run_status, get_results)'), ...RESULT }), runScenario);
  def('run_status', 'granular', 'Is a run under way, and how far is it? Else how the last run ended, and the scenarios there are.', NONE, runStatus, { readOnly: true });
  def('get_results', 'granular', 'The result of a scenario (default: the active one): for each measure its start, end, change and peak; removed volume as a total. "include" adds the series, the species and the notes of the run.',
    T.obj({ scenario: T.any("a scenario's name or number (default: the active one)"), ...RESULT }), a => resultBrief(scenOf(a.scenario), a), { readOnly: true });
  def('select_scenario', 'granular', 'Make a scenario the active one: its plan, engine and result are shown.', T.obj({ scenario: T.any("the scenario's name or number") }, ['scenario']), a => { const s = scenOf(a.scenario); activateScenario(scenarios.indexOf(s)); return { scenarios: scenList(), plan: planBrief() }; });
  def('delete_scenario', 'granular', 'Delete a scenario, by its name or number.', T.obj({ scenario: T.any("the scenario's name or number") }, ['scenario']), a => { const s = scenOf(a.scenario); deleteScenario(scenarios.indexOf(s)); return { scenarios: scenList() }; });
  def('compare_scenarios', 'granular', 'The scenarios that have been run, side by side at their last year, with the differences from the first. "show": also open the page\'s comparison for the person.', T.obj({ show: T.bool('true: open the comparison on the page (needs two scenarios)') }), a => {
    const out = compareBrief(); if (a.show) { if (cmpS().length < 2) no('The page\'s comparison needs two scenarios that have been run.'); openCompare(); } return out; }, { readOnly: false, duringRun: true });

  // ---- granular: the map's display
  def('set_map_display', 'granular', 'What the map shows: the background, the layers on or off, their colouring, the period of a run\'s result.',
    T.obj({ background: T.str('a background: its id or name, e.g. "satellite", "Esri as of Dec 2019", "s2_2022" (list_options)'),
            layers: T.obj(Object.fromEntries(Object.keys(LAYERS).map(k => [k, T.bool('on or off')])), [], 'layers to switch: true on, false off'),
            vegetation_colour: T.str('what the vegetation layer is coloured by: its id or name'), stands_colour: T.str('what the stands are coloured by: its id or name, e.g. "status"'),
            result_colour: T.str("what a run's result is coloured by", ['carbon', 'ba', 'volume']), result_period: T.int('the period of the result shown: 0 = now') }), setDisplay, { duringRun: true });
  def('reset_view', 'granular', 'Turn the map north up and look straight down again.', NONE, async () => { map.resetNorthPitch({ duration: 0 }); await atRest(); return { map: mapBrief(), bearing: round(map.getBearing(), 0), pitch: round(map.getPitch(), 0) }; }, { duringRun: true });

  // ---- composites: whole pieces of work in one call
  const inner = async (name, args) => { const c = REG.get(name), a = args || {}, w = wrong(c.inputSchema, a, name); if (w) no(w + '.', { step: name }); try { return await c.run(a); } catch (err) { if (err instanceof Refused && !err.more.step) err.more.step = name; throw err; } };
  async function setUp(a) {
    const out = {};
    if (given(a, 'source') || given(a, 'stand_vegetation')) Object.assign(out, await inner('set_source', { source: a.source, stand_vegetation: a.stand_vegetation }));
    if (given(a, 'engine') || given(a, 'climate')) Object.assign(out, await inner('set_engine', { engine: a.engine, climate: a.climate }));
    if (given(a, 'area')) Object.assign(out, await inner('set_area', a.area));
    return out;
  }
  const PLAN_OR = { plan: PLAN_DOC, template: T.obj(TEMPLATE, ['template'], 'a plan by pattern instead of "plan" (see plan_from_template)') };
  function planIn(a, need) { if (given(a, 'plan') && given(a, 'template')) no('Give "plan" or "template", not both.'); if (given(a, 'plan')) putPlan(a.plan); else if (given(a, 'template')) innerNow('plan_from_template', a.template); else if (need) no('Give "plan" or "template".'); }
  const innerNow = (name, args) => { const c = REG.get(name), w = wrong(c.inputSchema, args, name); if (w) no(w + '.', { step: name }); return c.run(args); };
  def('plan_from_template', 'composite', 'Build the whole plan from a pattern (it replaces the plan): no action, a thinning, a partial cut, a clearcut with planting, or cutting as usual.', T.obj(TEMPLATE, ['template']), planFromTemplate);
  def('set_up', 'composite', 'In one call: the vegetation source, the engine and the area (any of them). Answers when the area has been read.', T.obj({ ...SETUP, area: T.obj(AREA, [], 'the area, as set_area takes it') }), async a => {
    if (!Object.keys(a).some(k => given(a, k))) no('Give at least one of: source, stand_vegetation, engine, climate, area.'); return setUp(a); });
  def('what_if', 'composite', 'In one call: set what is given of the source, engine and area, set the plan (whole, or by pattern; left out: the plan as it stands), run it as a new scenario, and answer with the short result when the run is done.',
    T.obj({ ...SETUP, area: T.obj(AREA, [], 'the area, as set_area takes it (left out: the area chosen)'), ...PLAN_OR, name: T.str("the scenario's name"), ...RESULT }), async a => {
      await setUp(a); planIn(a, false);
      return inner('run_scenario', { name: a.name, measures: a.measures, include: a.include });
    });
  def('compare_plans', 'composite', 'Run several plans on the area chosen, one after the other, each a new scenario, and answer with them side by side.',
    T.obj({ plans: T.list(T.obj({ name: T.str("the scenario's name"), ...PLAN_OR }, ['name']), 'the plans: each { name, plan } or { name, template }'), ...SETUP, area: T.obj(AREA, [], 'the area, as set_area takes it (left out: the area chosen)') }, ['plans']), async a => {
      if (a.plans.length < 2) no('Give two plans or more.');
      if (new Set(a.plans.map(p => p.name)).size < a.plans.length) no('Give every plan its own name.');
      await setUp(a);
      if (scenarios.length + a.plans.length > MAX_SCENARIOS) no(`The page keeps at most ${MAX_SCENARIOS} scenarios and holds ${scenarios.length}: delete some first, or compare fewer plans.`);
      const ran = [];
      for (const p of a.plans) {
        try { planIn(p, true); await inner('run_scenario', { name: p.name }); ran.push(p.name); }
        catch (err) { if (err instanceof Refused) { err.message = `Plan "${p.name}": ${err.message}`; err.more = { ...err.more, plans_run: ran }; } throw err; }
      }
      const all = compareBrief(); return { ...all, scenarios: all.scenarios.filter(s => ran.includes(s.name) || s === all.scenarios[0]), ran };
    });
  def('look_at', 'composite', 'In one call: move the map (as go_to does) and set what it shows.', T.obj({ ...REG.get('go_to').inputSchema.properties, ...REG.get('set_map_display').inputSchema.properties }), async a => {
    const go = {}, show = {}; for (const k of Object.keys(a)) if (given(a, k)) (k in REG.get('go_to').inputSchema.properties ? go : show)[k] = a[k];
    if (!Object.keys(go).length && !Object.keys(show).length) no('Give where to go (as go_to takes it), something to show, or both.');
    return { ...(Object.keys(go).length ? await inner('go_to', go) : {}), ...(Object.keys(show).length ? await inner('set_map_display', show) : { display: displayBrief() }) };
  }, { duringRun: true });
  def('snapshot', 'composite', 'Everything needed to pick up where things stand, in one answer: the state, the plan whole, the area\'s vegetation and the active scenario\'s short result.', NONE, async () => {
    const out = await REG.get('get_state').run({}); out.plan_whole = planDoc();
    if (aoiParts.length && aoiOk && lastAoi) out.area_vegetation = areaSummary({});
    const s = scenarios[activeIdx]; if (s && s.result) out.active_result = resultBrief(s, {});
    return out;
  }, { readOnly: true });
  def('do', 'composite', 'Run several commands in order in one call; it stops at the first one refused and says which. Each item is { name, args }.',
    T.obj({ commands: T.list(T.obj({ name: T.str('a command of this list'), args: T.free('its inputs') }, ['name']), 'the commands, in order (at most 20)') }, ['commands']), async a => {
      if (!a.commands.length || a.commands.length > 20) no('Give 1 to 20 commands.');
      const done = [];
      for (let i = 0; i < a.commands.length; i++) {
        const { name, args } = a.commands[i], c = REG.get(name);
        if (!c || name === 'do') return { done, stopped_at: i + 1, command: name, error: !c ? `There is no command "${name}".` : 'A "do" does not hold another.', not_run: a.commands.length - i - 1 };
        if (running && !c.duringRun) return { done, stopped_at: i + 1, command: name, error: 'A run is under way: wait for it.', not_run: a.commands.length - i - 1 };
        try { done.push({ command: name, ...(await inner(name, args || {})) }); }
        catch (err) { if (!(err instanceof Refused)) throw err; return { done, stopped_at: i + 1, command: name, error: err.message, not_run: a.commands.length - i - 1 }; }
      }
      return { done };
    }, { duringRun: true });

  /* ---------------- calling ---------------- */
  let up = false;                                                  // once started, started: the map is "not loaded" again whenever it fetches tiles
  const started = () => { if (!up) { try { up = typeof map !== 'undefined' && !!map && map.isStyleLoaded() && !!PAN.meta && StandsUI.ready(); } catch (_) { up = false; } } return up; };
  async function ready() { await until(started, 120000, 'Starting the page'); return true; }
  async function exec(name, args) {
    const c = REG.get(name);
    try {
      if (!c) no(`There is no command "${name}". The commands: ${[...REG.keys()].join(', ')}.`);
      const a = args == null ? {} : args, w = wrong(c.inputSchema, a, name); if (w) no(w + '.');
      if (!started()) await ready();
      if (running && !c.duringRun) no('A run is under way: wait for it (run_status says how far it is).');
      return { ok: true, ...(await c.run(a)) };
    } catch (err) {
      if (err instanceof Refused) return { ok: false, error: err.message, ...err.more };
      console.error('[commands]', name, err); return { ok: false, error: Messages.error(err, 'error').text };
    }
  }
  let chain = Promise.resolve();
  function call(name, args) {
    const c = REG.get(name); if (!c || c.readOnly) return exec(name, args);
    const p = chain.then(() => exec(name, args)); chain = p.then(() => {}, () => {}); return p;
  }
  const list = () => [...REG.values()].map(({ name, tier, description, inputSchema, readOnly }) => ({ name, tier, description, inputSchema, readOnly }));
  return { list, call, ready };
})();
window.FECommands = Commands;
