/* One plan for every engine (public/plan.js): old plans read, the plan of FVSjl made from the one cutting action against hand-made expectations, and
   what an engine cannot run said in plain words.     node test/ui_plan.js      PASS / FAIL lines, exit 1 on any FAIL */
const path = require('path'), assert = require('assert');
const Plan = require(path.join(__dirname, '..', 'public', 'plan.js'));
let bad = 0; const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); if (!ok) bad++; };
const same = (a, b) => { try { assert.deepStrictEqual(a, b); return true; } catch (_) { return false; } };
const J = x => JSON.stringify(x);

/* ---- old plans ---- */
const old = { name: 'old', cycles: 5, period: 10, actions: [
  { kind: 'thin', cycle: 1, metric: 'BA', target: 80, direction: 'below', species: 'all', dbh_lo: 0, dbh_hi: 999, mode: 'rule', target_expr: '1000', priority_expr: 'BBA', credit_expr: 'BBA' },
  { kind: 'thin', cycle: 2, metric: 'TPA', target: 0, direction: 'above', species: 'LP', dbh_lo: 5, dbh_hi: 20, mode: 'rule' },
  { kind: 'thin', cycle: 1, metric: 'SDI', target: 200, direction: 'below', species: 'all', dbh_lo: 0, dbh_hi: 999, mode: 'ppe', target_expr: '500', priority_expr: 'AGE', credit_expr: 'SELECTED * BBA' },
  { kind: 'plant', cycle: 1, species: 'LP', tpa: 300, survival: 85 },
  { kind: 'harvest', cycle: 2, removal: { type: 'percent_biomass', value: 40, direction: 'below' } }] };
const r = Plan.fromAny(old);
check('a plan without format is read into the form with one cutting action (format 2)', r.format === 2 && r.actions.every(a => a.kind !== 'thin') && r.actions.length === 5);
check('thin BA 80 -> a cut that leaves 80 ft²/ac of basal area, from below', same(r.actions[0].removal, { type: 'residual_ba', value: 80, direction: 'below' }) && r.actions[0].stands.rank === 'all', J(r.actions[0]));
check('thin to 0 -> a clearcut (its species and diameters kept)', r.actions[1].removal.type === 'clearcut' && r.actions[1].selection.species === 'LP' && r.actions[1].selection.dbh_lo === 5 && Plan.tagOf(r.actions[1]) === 'Clearcut', J(r.actions[1]));
check('ppe -> the stands chosen by the budget, its three expressions kept', r.actions[2].stands.rank === 'budget' && same(r.actions[2].stands.budget, { target_expr: '500', priority_expr: 'AGE', credit_expr: 'SELECTED * BBA' }) && r.actions[2].removal.type === 'residual_sdi', J(r.actions[2]));
check('a harvest of before gets every part it lacks', same(r.actions[4].selection, { species: 'all', age_lo: 0, age_hi: 999, dbh_lo: 0, dbh_hi: 999 }) && r.actions[4].stands.rank === 'all' && r.actions[4].plant_after === null && r.actions[4].repeat_every === 0);
check('the plan given is not changed', old.actions[0].kind === 'thin');

/* ---- FVSjl: the translation ---- */
const P = (actions, cycles = 6) => ({ name: 't', cycles, period: 5, actions });
const thinning = Plan.cut('thinning');
let f = Plan.forEngine(P([thinning]), 'fvs');
check('Thinning for FVSjl: one thin, BA 80 from below, every stand', f.problems.length === 0 && same(f.plan.actions, [{ kind: 'thin', cycle: 1, metric: 'BA', target: 80, direction: 'below', species: 'all', dbh_lo: 0, dbh_hi: 999, mode: 'rule' }]), J(f));
const cc = Plan.cut('clearcut', 'LP'); cc.cycle = 2; cc.repeat_every = 2;
f = Plan.forEngine(P([cc]), 'fvs');
check('a clearcut that repeats and plants after: a thin to 0 and a plant at every period it falls on (2, 4; not past the last period)', f.problems.length === 0 && same(f.plan.actions, [
  { kind: 'thin', cycle: 2, metric: 'BA', target: 0, direction: 'below', species: 'all', dbh_lo: 0, dbh_hi: 999, mode: 'rule' }, { kind: 'plant', cycle: 2, species: 'LP', tpa: 600, survival: 80 },
  { kind: 'thin', cycle: 4, metric: 'BA', target: 0, direction: 'below', species: 'all', dbh_lo: 0, dbh_hi: 999, mode: 'rule' }, { kind: 'plant', cycle: 4, species: 'LP', tpa: 600, survival: 80 }]), J(f.plan.actions));
const tpa = Plan.cut(); tpa.removal = { type: 'residual_tpa', value: 150, direction: 'proportional' }; tpa.selection.species = 'LP,SA';
f = Plan.forEngine(P([tpa]), 'fvs');
check('species named, in proportion: one thin with the species (FVSjl writes THINDBH per species), trees per acre', f.problems.length === 0 && f.plan.actions.length === 1 && f.plan.actions[0].metric === 'TPA' && f.plan.actions[0].species === 'LP,SA' && f.plan.actions[0].target === 150, J(f));
const bud = Plan.fromAction(old.actions[2]); bud.removal = { type: 'residual_ba', value: 70, direction: 'below' };
f = Plan.forEngine(P([bud]), 'fvs');
check('the budget: one thin with mode ppe and the three expressions', f.problems.length === 0 && same(f.plan.actions, [{ kind: 'thin', cycle: 1, metric: 'BA', target: 70, direction: 'below', species: 'all', dbh_lo: 0, dbh_hi: 999, mode: 'ppe', target_expr: '500', priority_expr: 'AGE', credit_expr: 'SELECTED * BBA' }]), J(f));
f = Plan.forEngine(P([Plan.plant('LP')]), 'fvs'); check('a plant stays a plant', f.problems.length === 0 && f.plan.actions[0].kind === 'plant');

/* ---- FVSjl: what it cannot run ---- */
const probs = (a, eng = 'fvs') => Plan.forEngine(P([a]), eng).problems;
const part = Plan.cut('partial');
let q = probs(part); check('a share of the biomass: FVSjl cannot, said plainly, on the removal field', q.length === 1 && q[0].path === 'removal.type' && /cannot take a share of the biomass/.test(q[0].text) && q[0].i === 0, J(q));
const sdi = Plan.cut(); sdi.removal = { type: 'residual_sdi', value: 200, direction: 'below' }; q = probs(sdi); check('a stand density index left: FVSjl cannot', q.length === 1 && /density index/.test(q[0].text));
const age = Plan.cut(); age.selection.age_lo = 20; q = probs(age); check('trees by age: FVSjl cannot', q.length === 1 && q[0].path === 'selection.age_lo');
const now = Plan.cut(); now.cycle = 0; q = probs(now); check('a cut at the start: FVSjl cannot', q.length === 1 && q[0].path === 'cycle');
const rank = Plan.cut(); rank.stands = { rank: 'oldest', area_pct: 50 }; q = probs(rank); check('ranked stands and a share of the area: two problems', q.length === 2 && q.some(x => x.path === 'stands.rank') && q.some(x => x.path === 'stands.area_pct'), J(q));
const spBelow = Plan.cut(); spBelow.selection.species = 'LP'; q = probs(spBelow); check('species named, from below: FVSjl takes them in proportion: a problem', q.length === 1 && q[0].path === 'removal.direction');
const allProp = Plan.cut(); allProp.removal.direction = 'proportional'; q = probs(allProp); check('all species in proportion: FVSjl cannot', q.length === 1 && q[0].path === 'removal.direction');
const bau = { kind: 'bau_harvest', owner: 'private', level: 'recent', multiplier: 1, replicates: 5 }; q = probs(bau); check('Harvest as usual: FVSjl cannot, the whole action', q.length === 1 && q[0].path === '' && /Harvest as usual/.test(q[0].text));
const b2 = JSON.parse(JSON.stringify(bud)); b2.repeat_every = 2; b2.plant_after = { species: 'LP', tpa: 500, survival: 80 }; q = probs(b2); check('a budget that repeats and plants: two problems', q.length === 2, J(q));
q = Plan.forEngine(P([bud, bud]), 'fvs').problems; check('two budgets: the second is a problem', q.length === 1 && q[0].i === 1);
const ccSp = Plan.cut('clearcut'); ccSp.selection.species = 'LP'; q = probs(ccSp); check('a clearcut of named species needs no direction', q.length === 0, J(q));

/* ---- the Pan engines ---- */
for (const a of [part, sdi, age, now, rank, spBelow, allProp, bau, cc]) { const g = Plan.forEngine(P([a]), 'pan-hbad4p'); if (g.problems.length || g.plan.actions[0].kind !== a.kind) { check('Pan runs ' + J(a).slice(0, 60), false, J(g)); } }
check('the Pan engines run every cut, as it is', true);
q = probs(bud, 'pan-biomass'); check('the budget with a Pan engine: a problem that names FVSjl', q.length === 1 && /FVSjl/.test(q[0].text));
const pp = Plan.forEngine(P([cc]), 'pan-pnet').plan; check('the Pan plan keeps the repeat and the planting in the action (Pan expands them)', pp.actions.length === 1 && pp.actions[0].repeat_every === 2 && pp.actions[0].plant_after.species === 'LP');
check('an old thin given to a Pan engine becomes the same harvest Pan itself makes of it', same(Plan.forEngine(P([old.actions[0]]), 'pan-hbad').plan.actions[0].removal, { type: 'residual_ba', value: 80, direction: 'below' }));

/* ---- one text of an action ---- */
check('summary of a thinning', Plan.summary(thinning, { period: 5 }) === 'Cut at +5 yr: leave 80 ft²/ac of basal area, from below', Plan.summary(thinning, { period: 5 }));
check('summary of a clearcut that repeats and plants', /^Clearcut at \+10 yr, every 10 yr: all trees; then plant 600\/ac of LP$/.test(Plan.summary(cc, { period: 5 })), Plan.summary(cc, { period: 5 }));
check('summary of a budget and of an old thin', /stands picked by a harvest budget/.test(Plan.summary(old.actions[2], { period: 10 })), Plan.summary(old.actions[2], { period: 10 }));
check('summary of a plan without actions', Plan.planSummary({ actions: [] }) === 'grow only');
process.exit(bad ? 1 : 0);
