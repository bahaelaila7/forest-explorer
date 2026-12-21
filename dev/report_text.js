'use strict';
/* The words and figures of the downloadable report (report.js), worked out from the scenarios alone: nothing here reads the page, so the node
   test (test/ui_report.js) checks them on made scenarios.

   A scenario is { name, plan, result }; result.cycles[{ elapsed, ba_ac, carbon_total, volume, removed_volume }] with carbon (t) and volume (ft³)
   as totals over the simulated acres (result.sim_acres, else result.acres) and basal area per acre. The first scenario is the one the others are
   compared with, as on the page. A difference under 2 % reads "about the same". The sentences state differences, never a cause. */
const ReportText = (() => {
  /* the scenarios' colours on white paper: the hue order of the page's chips (app.js SCEN_COLORS: green, yellow, blue, pink, orange, violet,
     emerald, red), each stepped to clear 3:1 on white; the 7th (emerald, the same hue as the 1st) is moved to teal. Checked with the dataviz
     palette validator: adjacent pairs pass on white, also under simulated red-green colour blindness; the first four pass as all pairs. */
  const COLORS = ['#2f7d1e', '#bd8a00', '#1c7ed6', '#c0369d', '#f76707', '#6741d9', '#00897b', '#e03131'];
  /* the second cue of a scenario, so a grey print still reads: a dash pattern of its line and the shape of its markers */
  const DASHES = ['', '7 4', '2 3', '10 3 2 3', '4 4', '1 4', '14 4', '6 2 1 2'];
  const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'down', 'ring', 'box', 'plus'];
  const color = i => COLORS[i % COLORS.length], dash = i => DASHES[i % DASHES.length], shape = i => SHAPES[i % SHAPES.length];
  const ABOUT = 0.02;                                               // under 2 %: "about the same"

  const num = (n, d = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const q = name => `“${name}”`;
  const plural = (k, one, many = one + 's') => `${num(k)} ${k === 1 ? one : many}`;
  /* the relative difference of v from base, or null when base is 0 */
  const rel = (v, base) => base ? (v - base) / Math.abs(base) : null;
  const pctOf = r => Math.round(Math.abs(r) * 100);
  /* "+12 %", "−4 %", "about the same"; '' with no base */
  const change = r => r == null ? '' : Math.abs(r) < ABOUT ? 'about the same' : `${r > 0 ? '+' : '−'}${pctOf(r)} %`;

  /* ---- the figures of a scenario: today, the end, the change, and what was removed ---- */
  const MEASURES = { ba: { key: 'ba_ac', unit: 'ft²/ac', digits: 1, word: 'basal area' },
                     carbon: { key: 'carbon_total', unit: 't', digits: 0, word: 'carbon' },
                     volume: { key: 'volume', unit: 'ft³', digits: 0, word: 'standing volume' } };
  function figures(scenarios) {
    return scenarios.map((s, i) => {
      const r = s.result || {}, cycles = r.cycles || [], a = cycles[0] || {}, z = cycles[cycles.length - 1] || {};
      const acres = r.sim_acres != null ? r.sim_acres : r.acres, out = { name: s.name, color: color(i), years: +z.elapsed || 0, acres: +acres || 0 };
      Object.entries(MEASURES).forEach(([k, m]) => { const t = +a[m.key] || 0, e = +z[m.key] || 0; out[k] = { today: t, end: e, change: rel(e, t) }; });
      out.removed = cycles.reduce((sum, c) => sum + (+c.removed_volume || 0), 0);
      return out;
    });
  }

  /* ---- the sentences of "At a glance" ---- */
  /* "12 % more than", "about the same as" */
  const than = r => r == null ? 'compared with' : Math.abs(r) < ABOUT ? 'about the same as' : `${pctOf(r)} % ${r > 0 ? 'more' : 'less'} than`;
  /* where a measure ends, over two or more scenarios: the highest and the lowest against the first */
  function compareEnds(f, k) {
    const m = MEASURES[k], v = f.map(x => x[k].end), F = f[0], word = m.word[0].toUpperCase() + m.word.slice(1), amount = x => `${num(x, m.digits)} ${m.unit}`;
    if (v.every(x => Math.abs(rel(x, v[0]) || 0) < ABOUT)) return f.length === 2
      ? `${q(f[1].name)} ends with about the same ${m.word} as ${q(F.name)}: ${amount(v[1])} against ${amount(v[0])}.`
      : `All ${f.length} scenarios end with about the same ${m.word}: ${num(Math.min(...v), m.digits)} to ${amount(Math.max(...v))}.`;
    let H = 0, L = 0; v.forEach((x, i) => { if (x > v[H]) H = i; if (x < v[L]) L = i; });
    const low = `lowest under ${q(f[L].name)}, ${than(rel(v[L], v[0]))} ${q(F.name)}`;
    if (H === 0) return `${word} ends highest under ${q(F.name)}: ${amount(v[0])}; ${low}.`;
    return `${word} ends highest under ${q(f[H].name)}: ${amount(v[H])}, ${than(rel(v[H], v[0]))} ${q(F.name)}${L !== 0 && L !== H ? '; ' + low : L === 0 && f.length > 2 ? ', the lowest' : ''}.`;
  }
  /* one scenario alone: its change from today */
  function fromToday(x, k) {
    const m = MEASURES[k], d = m.digits, r = x[k].change;
    if (r != null && Math.abs(r) < ABOUT) return `${m.word} stays about the same: ${num(x[k].today, d)} ${m.unit} today, ${num(x[k].end, d)} ${m.unit} at the end`;
    return `${m.word} goes from ${num(x[k].today, d)} to ${num(x[k].end, d)} ${m.unit}${r == null ? '' : ` (${change(r)})`}`;
  }
  function removal(f) {
    const by = f.map((x, i) => i).filter(i => f[i].removed > 0).sort((a, b) => f[b].removed - f[a].removed);
    if (f.length === 1) return by.length ? `It removes ${num(f[0].removed)} ft³ of wood in all.` : `${q(f[0].name)} removes no wood.`;
    if (!by.length) return 'None of the scenarios removes any wood.';
    const none = f.filter(x => !(x.removed > 0)), rest = !none.length ? '' : none.length <= 2 ? `; ${none.map(x => q(x.name)).join(' and ')} ${none.length === 1 ? 'removes' : 'remove'} none`
      : `; ${none.length} others remove none`;
    if (by.length === 1) return `Only ${q(f[by[0]].name)} removes wood: ${num(f[by[0]].removed)} ft³ in all${rest}.`;
    return `${q(f[by[0]].name)} removes the most wood: ${num(f[by[0]].removed)} ft³ in all; next ${q(f[by[1]].name)} with ${num(f[by[1]].removed)} ft³${rest}.`;
  }
  /* problemsOf(scenario) -> how many "not done as asked" notes the run has (report.js: Messages.group(warnings).problem.length) */
  function glance(scenarios, problemsOf = () => 0) {
    const f = figures(scenarios); if (!f.length) return [];
    const has = k => f.some(x => x[k].end || x[k].today), shown = ['carbon', 'volume', 'ba'].filter(has).slice(0, 2), out = [];
    if (f.length === 1) {
      const x = f[0], [a, b] = shown;
      if (a) out.push(`Over ${num(x.years)} years under ${q(x.name)}, ${fromToday(x, a)}.`);
      if (b) { const t = fromToday(x, b); out.push(t[0].toUpperCase() + t.slice(1) + '.'); }
    } else {
      shown.forEach(k => out.push(compareEnds(f, k)));
      const years = [...new Set(f.map(x => x.years))].sort((x, y) => x - y);
      if (years.length > 1) out.push(`The runs end in different years (${years.map(y => '+' + num(y) + ' yr').join(', ')}): each is read at its own end.`);
    }
    out.push(removal(f));
    const p = scenarios.map(s => +problemsOf(s) || 0), total = p.reduce((a, b) => a + b, 0), runs = p.filter(x => x > 0).length;
    if (total) out.push(f.length === 1 ? `The run has ${plural(total, 'note')} on what was not done as asked: see “Not done as asked” below.`
      : runs === 1 ? `${q(f[p.findIndex(x => x > 0)].name)} has ${plural(total, 'note')} on what was not done as asked: see “Not done as asked” below.`
      : `${runs === f.length ? `All ${runs}` : `${runs} of the ${f.length}`} runs have notes on what was not done as asked (${total} in all): see “Not done as asked” below.`);
    return out;
  }

  /* ---- the species that gained and lost most basal area per acre between today and the end ---- */
  /* nameOf(code) -> a common name for a code the cells name none for ('' when unknown) */
  function speciesChange(dist, acres, period, nameOf = () => '') {
    if (!dist || dist.length < 2) return '';
    const per = cells => { const o = {}, name = {}; (cells || []).forEach(c => { o[c.symbol] = (o[c.symbol] || 0) + (+c.ba || 0) / (acres > 0 ? acres : 1); name[c.symbol] = c.common || ''; }); return [o, name]; };
    const [a, na] = per(dist[0]), [z, nz] = per(dist[dist.length - 1]), names = { ...na, ...nz };
    const d = [...new Set([...Object.keys(a), ...Object.keys(z)])].map(s => ({ s, from: a[s] || 0, to: z[s] || 0, d: (z[s] || 0) - (a[s] || 0) }));
    const sum = o => Object.values(o).reduce((p, v) => p + v, 0), least = 0.01 * Math.max(sum(a), sum(z));      // a change under 1 % of the stand's basal area is none
    const up = d.filter(x => x.d > least).sort((x, y) => y.d - x.d)[0], down = d.filter(x => x.d < -least).sort((x, y) => x.d - y.d)[0];
    const who = x => { const n = names[x.s] || nameOf(x.s); return n ? `${n[0].toLowerCase() + n.slice(1)} (${x.s})` : x.s; }, ft = x => { const k = Math.max(x.from, x.to) < 1 ? 2 : 1; return `${num(x.from, k)} to ${num(x.to, k)} ft²/ac`; };
    const when = `From today to +${num((dist.length - 1) * (period || 0))} yr`;
    if (!up && !down) return `${when}, no species gains or loses basal area.`;
    if (!up) return `${when}, no species gains basal area; ${who(down)} loses the most: ${ft(down)}.`;
    return `${when}, ${who(up)} gains the most basal area: ${ft(up)}; ${down ? `${who(down)} loses the most: ${ft(down)}` : 'no species loses basal area'}.`;
  }

  /* a run's note as the report says it: the page's "In 10 stands (the first of them shown; all in the details): …" has no details here,
     so "In 10 stands: …", and the note alone when those are all the run's stands (nstands) */
  function noteText(text, nstands) {
    const m = /^In ([\d,]+) stands \(the first of them shown; all in the details\): (.+)$/s.exec(String(text));
    if (!m) return String(text);
    return +m[1].replace(/,/g, '') === +nstands ? m[2][0].toUpperCase() + m[2].slice(1) : `In ${m[1]} stands: ${m[2]}`;
  }

  /* ---- a plan on its time line: the periods, the marks where it cuts or plants, a band for "Cut as usual" ---- */
  function planMarks(plan) {
    const p = (typeof Plan !== 'undefined' && Plan.fromAny) ? Plan.fromAny(plan) : (plan || {}), cycles = +p.cycles || 10, period = +p.period || 10, marks = [];
    let band = false;
    (p.actions || []).forEach(a => {
      if (!a) return;
      if (a.kind === 'bau_harvest' || a.kind === 'rx_harvest') { band = true; return; }
      if (a.kind === 'plant') { marks.push({ cycle: +a.cycle || 0, kind: 'plant' }); return; }
      if (a.kind !== 'harvest' && a.kind !== 'thin') return;
      const clear = a.kind === 'thin' ? !(+a.target > 0) : (a.removal || {}).type === 'clearcut', budget = a.stands && a.stands.rank === 'budget';
      const step = a.repeat_every > 0 && !budget ? +a.repeat_every : 0, at = [+a.cycle || 0];        // repeats up to the last period that has one after it (plan.js forEngine)
      if (step) for (let c = at[0] + step; c <= cycles - 1; c += step) at.push(c);
      at.forEach(c => { marks.push({ cycle: c, kind: clear ? 'clearcut' : 'cut' }); if (a.plant_after) marks.push({ cycle: c, kind: 'plant' }); });
    });
    return { cycles, period, years: cycles * period, marks, band, none: !(p.actions || []).length };
  }

  return { COLORS, DASHES, SHAPES, ABOUT, color, dash, shape, num, rel, change, figures, glance, speciesChange, noteText, planMarks };
})();
if (typeof module !== 'undefined') module.exports = ReportText;      // for the node test
