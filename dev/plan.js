'use strict';
/* ONE plan for every engine (docs/USABILITY.md B): the page builds one cutting action, kind `harvest` (the schema the Pan engines read), beside `plant`
   and Harvest as usual (`bau_harvest` / `rx_harvest`, unchanged). What an engine can run is the table CAN below; Plan.forEngine gives the plan of a
   request and, in plain words, what the chosen engine cannot do of it. No DOM here: node reads this file too (test/ui_plan.js).
   What the table says is what the code does (read 2026-12-21):
   - FVSjl (src/FiaSim.jl plan_keywords, Server.jl _parse_plan / _strip_harvest / _ppe_setup): only `thin` and `plant` reach it; a thin fires at
     cycle >= 1 only. All species: THINBBA / THINABA / THINBTA / THINATA, residual basal area or trees per acre, from below or above, a diameter range,
     target 0 = everything in the range. Species named: THINDBH per species, which takes the same share of every eligible tree (FVSjl
     src/engine/cuts.jl _thindbh!: "in proportion"), residual basal area or trees per acre. A residual SDI goes as THINSDI with its fields one place
     off (species <- the lower diameter, the diameter range <- 999..999), which FVS ignores as a bad range: so FVSjl is said here not to leave an SDI.
     No age, no share of biomass, no ranking of stands, no share of the area: every plot is cut, or those the PPE budget picks (`mode: 'ppe'`, one
     budget a plan: the first). No Harvest as usual.
   - The Pan engines (landis_fe src/scenario.jl _plan_events, _select_stands, _apply_removal!): `harvest` with every removal (clearcut, residual BA /
     TPA / SDI, a share of the biomass), from below / above / in proportion, species / age / diameter filters, stands all / by biomass / oldest /
     random with a share of the area, repeats, planting after, a cut at cycle 0; a `thin` they turn into the same harvest. No PPE budget. */
const Plan = (() => {
  const PAN_RANKS = ['all', 'max_biomass', 'oldest', 'random'];
  const CAN = {
    fvs: { name: 'FVSjl', removal: ['clearcut', 'residual_ba', 'residual_tpa'], dirAll: ['below', 'above'], dirSpecies: ['proportional'], age: false,
           ranks: ['all', 'budget'], areaPct: false, now: false, bau: false, budget: true },
    pan: { name: 'the Pan engines', removal: ['clearcut', 'residual_ba', 'residual_tpa', 'residual_sdi', 'percent_biomass'], dirAll: ['below', 'above', 'proportional'],
           dirSpecies: ['below', 'above', 'proportional'], age: true, ranks: PAN_RANKS, areaPct: true, now: true, bau: true, budget: false },
  };
  const isFvs = id => !id || id === 'fvs' || id === 'fvsjl';
  const can = id => isFvs(id) ? CAN.fvs : CAN.pan;
  const clone = o => JSON.parse(JSON.stringify(o));
  const allSp = s => { const t = String(s == null ? '' : s).trim(); return !t || t.toLowerCase() === 'all'; };
  const PLANT_TPA = 600, PLANT_SURV = 80;

  /* ---- the actions "+ Add action" offers: the first three are the same cut with other starting values ---- */
  function cut(preset = 'thinning', plantSpecies = 'PITA') {
    const a = { kind: 'harvest', cycle: 1, label: '', repeat_every: 0, selection: { species: 'all', age_lo: 0, age_hi: 999, dbh_lo: 0, dbh_hi: 999 },
                removal: { type: 'residual_ba', value: 80, direction: 'below' }, stands: { rank: 'all', area_pct: 100 }, plant_after: null };
    if (preset === 'clearcut') { a.removal = { type: 'clearcut', value: 0, direction: 'below' }; a.plant_after = { species: plantSpecies, tpa: PLANT_TPA, survival: PLANT_SURV }; }
    if (preset === 'partial') a.removal = { type: 'percent_biomass', value: 30, direction: 'below' };
    return a;
  }
  const plant = (species = 'DF') => ({ kind: 'plant', cycle: 1, species, tpa: 300, survival: 85 });

  /* ---- an action or a plan of any age read into today's form (a saved file, a bundle, a scenario of before) ---- */
  const METRIC = { BA: 'residual_ba', TPA: 'residual_tpa', SDI: 'residual_sdi' };
  function fromAction(a) {
    if (!a || typeof a !== 'object') return a;
    if (a.kind === 'thin') {                                       // FVS-shaped: metric / target -> what is left, target 0 -> clearcut; ppe -> the budget
      const t = +a.target, out = cut('thinning');
      out.cycle = Number.isInteger(+a.cycle) ? +a.cycle : 1; out.label = a.label || '';
      out.selection = { species: a.species || 'all', age_lo: 0, age_hi: 999, dbh_lo: +(a.dbh_lo ?? 0), dbh_hi: +(a.dbh_hi ?? 999) };
      out.removal = !(t > 0) ? { type: 'clearcut', value: 0, direction: a.direction || 'below' }
                             : { type: METRIC[String(a.metric || 'BA').toUpperCase()] || 'residual_ba', value: t, direction: a.direction || 'below' };
      if (a.mode === 'ppe') out.stands = { rank: 'budget', area_pct: 100, budget: { target_expr: a.target_expr || '1000', priority_expr: a.priority_expr || 'BBA', credit_expr: a.credit_expr || 'BBA' } };
      return out;
    }
    if (a.kind === 'harvest') {                                    // a harvest of before: every part there
      const d = cut('thinning'), out = { ...d, ...a };
      out.selection = { ...d.selection, ...(a.selection || {}) }; out.removal = { ...d.removal, ...(a.removal || {}) }; out.stands = { ...d.stands, ...(a.stands || {}) };
      if (out.label == null) out.label = ''; if (out.repeat_every == null) out.repeat_every = 0; if (out.plant_after === undefined) out.plant_after = null;
      if (out.stands.rank === 'budget' && !out.stands.budget) out.stands.budget = { target_expr: '1000', priority_expr: 'BBA', credit_expr: 'BBA' };
      return out;
    }
    return a;
  }
  function fromAny(p) {
    p = p || {};
    return { ...p, name: p.name || 'plan', cycles: +p.cycles || 10, period: +p.period || 10, actions: (Array.isArray(p.actions) ? p.actions : []).map(a => fromAction(clone(a))), format: 2 };      // (a file without `format` is of before 0.2.0)
  }
  const isCut = a => a && a.kind === 'harvest';
  const tagOf = a => isCut(a) ? ((a.removal || {}).type === 'clearcut' ? 'Clearcut' : 'Cut') : a.kind === 'plant' ? 'Plant' : 'Harvest as usual';

  /* ---- what an engine cannot do of a plan, in plain words: [{ i, path, text }] (path: the field to change; '' the whole action) ---- */
  function problemsFor(plan, engineId) {
    const c = can(engineId), out = [], fvs = isFvs(engineId), add = (i, path, text) => out.push({ i, path, text });
    let budgets = 0;
    (plan.actions || []).forEach((a0, i) => {
      const a = fromAction(a0);
      if ((a.kind === 'bau_harvest' || a.kind === 'rx_harvest') && !c.bau) add(i, '', 'FVSjl cannot run Harvest as usual: it needs a Pan engine. Remove the action, or choose another engine.');
      if (!isCut(a)) return;
      const s = a.selection, r = a.removal, st = a.stands, sp = !allSp(s.species);
      if (st.rank === 'budget') {
        budgets++;
        if (!c.budget) add(i, 'stands.rank', 'A harvest budget across stands is a tool of FVSjl only: choose the stands another way, or choose FVSjl.');
        else {
          if (budgets > 1) add(i, 'stands.rank', 'FVSjl runs one harvest budget a plan: choose the stands of this cut another way.');
          if (a.repeat_every > 0) add(i, 'repeat_every', 'A harvest budget picks the periods itself: set "repeat every" to 0.');
          if (a.plant_after) add(i, 'plant_after.on', 'With a harvest budget FVSjl would plant every stand, not only those cut: plant in an action of its own, or choose the stands another way.');
        }
      }
      if (!c.removal.includes(r.type))
        add(i, 'removal.type', r.type === 'percent_biomass' ? `${c.name} cannot take a share of the biomass: say what is left (basal area or trees per acre), or choose another engine.`
                             : `${c.name} cannot leave a stand density index: say what is left by basal area or trees per acre, or choose another engine.`);
      if (r.type !== 'clearcut') {
        const dirs = sp ? c.dirSpecies : c.dirAll;
        if (!dirs.includes(r.direction || 'below'))
          add(i, 'removal.direction', sp ? `With species named, ${c.name} takes the same share of every tree of those species (in proportion), not from below or above: choose "in proportion", all species, or another engine.`
                                         : `${c.name} thins all species from below or from above, not in proportion: choose one of those, or another engine.`);
      }
      if (!c.age && (s.age_lo > 0 || s.age_hi < 999)) add(i, 'selection.age_lo', `${c.name} cannot choose trees by age: set the ages to 0 and 999, or choose another engine.`);
      if (st.rank !== 'budget' && !c.ranks.includes(st.rank)) add(i, 'stands.rank', `${c.name} cuts every stand (or those a harvest budget picks): it cannot rank stands by biomass, age or at random. Choose "all stands", or another engine.`);
      if (!c.areaPct && st.rank !== 'budget' && st.area_pct < 100) add(i, 'stands.area_pct', `${c.name} cuts all of the stands chosen: set the share of the stands to 100 %, or choose another engine.`);
      if (!c.now && a.cycle === 0) add(i, 'cycle', `${c.name} cannot cut at the start: its first cut comes after the first period. Set "at" to 1 or later, or choose another engine.`);
    });
    return out;
  }

  /* ---- the plan of a request ---- */
  function forEngine(plan, engineId) {
    const problems = problemsFor(plan, engineId), p = clone(plan); p.actions = (p.actions || []).map(fromAction);
    if (!isFvs(engineId)) return { plan: p, problems };
    const acts = [], cycles = +p.cycles || 10;
    for (const a of p.actions) {
      if (a.kind === 'plant') { acts.push({ kind: 'plant', cycle: a.cycle, species: a.species, tpa: a.tpa, survival: a.survival }); continue; }
      if (!isCut(a)) continue;                                       // (Harvest as usual: a problem above; nothing of it reaches FVSjl)
      const r = a.removal, s = a.selection, budget = a.stands.rank === 'budget';
      const metric = r.type === 'residual_tpa' ? 'TPA' : r.type === 'residual_sdi' ? 'SDI' : 'BA', target = r.type === 'clearcut' ? 0 : +r.value;
      const at = budget || !(a.repeat_every > 0) ? [a.cycle] : (() => { const l = []; for (let c = a.cycle; c <= cycles - 1; c += a.repeat_every) l.push(c); return l; })();
      for (const c of at) {
        acts.push({ kind: 'thin', cycle: c, metric, target, direction: r.direction === 'above' ? 'above' : 'below', species: allSp(s.species) ? 'all' : s.species,
                    dbh_lo: +s.dbh_lo || 0, dbh_hi: s.dbh_hi == null ? 999 : +s.dbh_hi, mode: budget ? 'ppe' : 'rule',
                    ...(budget ? { target_expr: a.stands.budget.target_expr, priority_expr: a.stands.budget.priority_expr, credit_expr: a.stands.budget.credit_expr } : {}) });
        if (a.plant_after) acts.push({ kind: 'plant', cycle: c, species: a.plant_after.species, tpa: a.plant_after.tpa, survival: a.plant_after.survival });
      }
    }
    p.actions = acts;
    return { plan: p, problems };
  }

  /* ---- the one text of an action (scenario chips, the compare table, the report) ---- */
  const DIR = { below: 'from below', above: 'from above', proportional: 'in proportion' };
  const RANK = { all: '', max_biomass: 'the stands of most biomass first', oldest: 'the oldest stands first', random: 'stands at random', budget: 'stands picked by a harvest budget' };
  function summary(a, p = {}) {
    a = fromAction(a); const per = +p.period || 10, when = c => c === 0 ? 'now' : `at +${c * per} yr`;
    if (a.kind === 'plant') return `Plant ${a.tpa} trees/ac of ${a.species} ${when(a.cycle)} (${a.survival} % survive)`;
    if (a.kind === 'bau_harvest' || a.kind === 'rx_harvest') return (typeof PanUI !== 'undefined' && PanUI.bauSummary) ? PanUI.bauSummary(a) : 'Harvest as usual';
    if (!isCut(a)) return a.kind;
    const r = a.removal, s = a.selection, st = a.stands;
    const what = r.type === 'clearcut' ? 'all trees' : r.type === 'percent_biomass' ? `take ${r.value} % of the biomass, ${DIR[r.direction] || r.direction}`
      : `leave ${r.value} ${{ residual_ba: 'ft²/ac of basal area', residual_tpa: 'trees/ac', residual_sdi: 'of stand density index' }[r.type]}, ${DIR[r.direction] || r.direction}`;
    const which = [allSp(s.species) ? '' : s.species, (s.dbh_lo > 0 || s.dbh_hi < 999) ? `${s.dbh_lo}–${s.dbh_hi} in` : '', (s.age_lo > 0 || s.age_hi < 999) ? `aged ${s.age_lo}–${s.age_hi} yr` : ''].filter(Boolean).join(', ');
    const stands = [st.rank in RANK ? RANK[st.rank] : st.rank, st.rank !== 'budget' && st.area_pct < 100 ? `${st.area_pct} % of the area` : ''].filter(Boolean).join(', ');
    return `${a.label ? a.label + ': ' : ''}${tagOf(a)} ${when(a.cycle)}${a.repeat_every > 0 ? `, every ${a.repeat_every * per} yr` : ''}: ${what}${which ? ' (' + which + ')' : ''}` +
      (stands ? `; ${stands}` : '') + (a.plant_after ? `; then plant ${a.plant_after.tpa}/ac of ${a.plant_after.species}` : '');
  }
  const planSummary = p => (p.actions || []).length ? p.actions.map(a => summary(a, p)).join(' · ') : 'grow only';

  return { CAN, can, isFvs, cut, plant, fromAction, fromAny, forEngine, problemsFor, summary, planSummary, tagOf };
})();
if (typeof module !== 'undefined') module.exports = Plan;
