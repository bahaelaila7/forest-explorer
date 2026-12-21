/* The plain words of a run's messages (public/messages.js): every text the server, the Pan worker and the browser's engine can send has a pattern.
     node test/ui_messages.js [PAN_REPO]        PASS / FAIL lines, exit 1 on any FAIL
   PAN_REPO: the Pan checkout (branch fe-engine), read only; default $PAN_REPO, else <workspace>/landis_fe (the workspace = four folders above this file,
   as serve_pan.sh finds it). The test reads the Julia sources for `push!(warnings, …` / `pushfirst!(warnings, …` (and the browser's stream/sim.js for
   `warnings.push(…`), makes a sample of each literal (an interpolation becomes "1") and fails on a sample that no pattern takes; the texts built in other
   ways (a variable pushed, bau_said, the start notes) are written out below by hand from their sources. */
const fs = require('fs'), path = require('path');
const APP = path.join(__dirname, '..'), Messages = require(path.join(APP, 'public', 'messages.js'));
const PAN = process.argv[2] || process.env.PAN_REPO || path.join(__dirname, '..', '..', '..', '..', 'landis_fe');
let bad = 0; const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); if (!ok) bad++; };
const known = t => Messages.patterns.some(([re]) => re.test(t)) || Messages.read(t).text !== t;

/* ---- Julia: the samples of a push!(warnings, …) call ---- */
function juliaString(src, i) {                       // src[i] === '"' -> [sample text, index after the closing quote]
  let out = ''; i++;
  while (i < src.length && src[i] !== '"') {
    if (src[i] === '\\') { out += src[i + 1] === 'n' ? '\n' : src[i + 1]; i += 2; continue; }
    if (src[i] === '$') {
      if (src[i + 1] === '(') { let d = 0, j = i + 1; for (; j < src.length; j++) { if (src[j] === '(') d++; else if (src[j] === ')' && --d === 0) break; else if (src[j] === '"') j = juliaString(src, j)[1] - 1; } out += '1'; i = j + 1; continue; }
      const m = /^\$[A-Za-z_]\w*/.exec(src.slice(i)); if (m) { out += '1'; i += m[0].length; continue; }
    }
    out += src[i++];
  }
  return [out, i + 1];
}
function firstLiteral(src, a, b) {                   // the first string literal between a and b (a nested ternary: its first branch)
  for (let i = a; i < b; i++) if (src[i] === '"') return juliaString(src, i)[0];
  return '1';
}
function juliaSamples(src) {
  const out = [], re = /push(?:first)?!\(warnings,/g; let m;
  while ((m = re.exec(src))) {
    // a sample begins with a literal: one that begins with a call (bau_said(…) * "…") is a text built elsewhere, written out by hand below
    let i = m.index + m[0].length, depth = 1, cur = [], hasLit = false, litFirst = null; const flush = () => { if (hasLit && litFirst) out.push(cur.join('')); cur = []; hasLit = false; litFirst = null; };
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '"') { const [s, j] = juliaString(src, i); cur.push(s); hasLit = true; if (litFirst === null) litFirst = true; i = j; continue; }
      if (c === '(') { if (litFirst === null) litFirst = false; let d = 0, j = i; for (; j < src.length; j++) { if (src[j] === '(') d++; else if (src[j] === ')' && --d === 0) break; else if (src[j] === '"') j = juliaString(src, j)[1] - 1; } cur.push(firstLiteral(src, i, j)); i = j + 1; continue; }
      if (c === ')') { depth--; i++; continue; }
      if (c === '?' || (c === ':' && /\s/.test(src[i + 1]) && /\s/.test(src[i - 1]))) { flush(); i++; continue; }
      if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (litFirst === null && /[A-Za-z_]/.test(c)) litFirst = false;
      i++;
    }
    flush();
  }
  return out;
}
/* ---- JavaScript (stream/sim.js): warnings.push(`…`) / unshift ---- */
function jsSamples(src) {
  const out = [], re = /warnings\.(?:push|unshift)\(\s*([`'"])/g; let m;
  while ((m = re.exec(src))) {
    const q = m[1]; let i = re.lastIndex, s = '';
    while (i < src.length && src[i] !== q) {
      if (q === '`' && src[i] === '$' && src[i + 1] === '{') { let d = 0, j = i + 1; for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; } s += '1'; i = j + 1; continue; }
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      s += src[i++];
    }
    i++;
    for (let d = 0; i < src.length; i++) {                                 // what follows, to the call's end: "…" + x.join(', ') + " (…)"
      const c = src[i];
      if (d === 0 && (c === ',' || c === ')' || c === ';')) break;
      if (d === 0 && c === '+' && !/^\s*['"`]/.test(src.slice(i + 1, i + 40))) s += '1';      // + x.join(', '): stands for "1"
      if (c === '(' || c === '[' || c === '{') d++; else if (c === ')' || c === ']' || c === '}') d--;
      else if (d === 0 && (c === "'" || c === '"' || c === '`')) { let j = i + 1, t = ''; while (j < src.length && src[j] !== c) { if (c === '`' && src[j] === '$' && src[j + 1] === '{') { let e = 0, k = j + 1; for (; k < src.length; k++) { if (src[k] === '{') e++; else if (src[k] === '}' && --e === 0) break; } t += '1'; j = k + 1; continue; } t += src[j++]; } s += t; i = j; }
    }
    out.push(s);
  }
  return out;
}

const files = [[path.join(APP, 'src', 'Server.jl'), 'jl'], [path.join(APP, 'src', 'PanEngine.jl'), 'jl'], [path.join(APP, 'public', 'stream', 'sim.js'), 'js'],
  ...['scenario.jl', 'scenario_bau.jl', 'scenario_rx.jl', 'scenario_hbad4p.jl', 'scenario_generative.jl', path.join('config', 'params_yaml.jl')].map(f => [path.join(PAN, 'src', f), 'jl'])];
let total = 0;
for (const [f, kind] of files) {
  if (!fs.existsSync(f)) { check(`source there: ${f}`, false, 'give the Pan checkout as the first argument'); continue; }
  const src = fs.readFileSync(f, 'utf8'), samples = kind === 'jl' ? juliaSamples(src) : jsSamples(src);
  const unknown = samples.filter(s => !known(s)); total += samples.length;
  check(`${path.basename(f)}: every one of its ${samples.length} warning texts has a pattern`, unknown.length === 0, unknown.map(s => JSON.stringify(s.slice(0, 160))).join(' | '));
}
check('the sources hold texts at all (the reader of the sources works)', total > 50, String(total));

/* ---- the texts made in other ways, written out from their sources ---- */
const HAND = [
  ['scenario_eco (scenario.jl)', 'eco cell 65|lu=C not in the parameter set; used 65|lu=NA', 'data', /ecoregion 65 \(site quality C\).*ecoregion 65 \(any site quality\)/],
  ['scenario_eco, another cell', 'eco cell 75|lu=X not in the parameter set; used 75|lu=A', 'data'],
  ['scenario_eco, outside', "EPA L3 45 is outside the parameter set's region", 'problem'],
  ['bau_said, Georgia and Florida', 'business-as-usual harvest is experimental: stands are cut at random at the rates of a survival model fitted to FIA remeasurements (12345 intervals, FL GA); on held-out plots it expects 1.04 cuttings for each one recorded, on the years after 2017 1.21 (thinnings 1.3): too many', 'method', /1\.04 cuttings/],
  ['bau_said, eight States, verified, with HBAD4P', 'business-as-usual harvest is experimental: stands are cut at random at the rates of a survival model fitted to FIA remeasurements (9000 intervals, AL FL GA MS NC SC TN VA); the model of the eight States, as a stand of this run lies outside Georgia and Florida or the run names it; against the inventory over 10 years on 500 plots, simulated over recorded: clearcut 1.0, thinning 1.2 (outside 0.8 to 1.15); with HBAD4P a planted clearcut shows its trees 4 years later, at 1 inch', 'method', /eight southern States.*4 years later/],
  ['start notes: TreeMap measured (Server.jl _MEASURED)', "initial vegetation: TreeMap 2022 CONUS (each FIA plot's trees as measured, in 1997 to 2022, standing for the ground in 2022 as TreeMap means them; ages read from diameters), started in 2025; site class from the location for 3 of 4 stands", 'method', /started in 2025.*3 of 4 stands/],
  ['start notes: a source of stand tables (Server.jl _source_notes)', 'initial vegetation: AlphaEarth-anchored vegetation, Georgia and Florida (micro-stands, each the stand table of an FIA plot drawn by its AlphaEarth vectors; TreeMap-independent), state of 2025; site class from the location for 2 of 2 stands', 'method', /as of 2025/],
  ['start notes: a source of stand statistics', "initial vegetation: AE stats (micro-stands, each a stand table read from the stand embedding: the model's decoded tables at the latent's draws, weighted by their fit to the micro-stand's AlphaEarth vectors; no tree list; TreeMap-independent), state of 2025", 'method'],
  ['start notes: generative', 'initial vegetation: generative stand cohorts (TreeMap-independent), state of 2025; site class from the location for 5 of 7 stands', 'method'],
  ['stream/sim.js: measured start', "initial vegetation: TreeMap 2022 (each FIA plot's trees as measured, in 1997 to 2022, standing for the ground in 2022 as TreeMap means them; ages read from diameters), started in 2025", 'method'],
  ['stream/sim.js: outside the ecoregions', '3 of 10 plots lie outside the ecoregions of “HBAD4P GA+FL” and were run with “HBAD4P R4”', 'data'],
  ['PanEngine.jl: plots not simulated', "3 of 12 plots not simulated by Pan: 2 out_of_region, 1 no_data (out_of_region = the AOI location is outside the parameter set's ecoregions; no_data = no FIA cohorts and no donor)", 'problem', /2 outside the region.*1 without tree records/],
  ['Pan worker: volumes (tools/pan_worker.jl)', 'Pan volumes: FIA Region-4 species equations at each cohort\'s QMD and height (total-stem ft³; board feet International ¼-inch); carbon_total = live above + belowground (roots 0.2×AG); no dead-wood pools', 'method', /roots 0\.2/],
  ['Server.jl: one stand\'s note', 'stand 12001000056: 2 plots (40.0 % of the area) have no curated FIA cohorts (mostly pre-2008 visits); their vegetation comes from a TreeMap donor plot of the same forest type', 'data', /^Stand 12001000056: /],
  ['Server.jl: several stands\' note', "3 stands: eco cell 65|lu=C not in the parameter set; used 65|lu=NA (see details)", 'data', /^In 3 stands/],
  ['stream/sim.js: several stands\' note', '4 stands, the first of them: HBAD4P: cohorts below 1 inch are not part of the stand table and were left out (see details)', 'data'],
  ['Server.jl: riparian, Pan', "2 of 5 stands are riparian (37 acres): the plan's cutting was not applied to them", 'problem'],
  ['Server.jl: riparian, FVSjl', '2 of 5 stands are riparian, but FVSjl runs the stands as one and does not leave them out of the plan\'s cutting (the Pan engines do)', 'problem'],
];
for (const [what, t, kind, re] of HAND) { const r = Messages.read(t); check(`${what}: read as ${kind}`, r.kind === kind && r.text !== t && (!re || re.test(r.text)), r.kind + ' · ' + r.text.slice(0, 200)); }

/* ---- the reader itself ---- */
const u = Messages.read('a text nobody wrote a pattern for'); check('an unknown text is shown as it came, as a problem', u.kind === 'problem' && u.text === u.original);
const g = Messages.group(['Pan volumes: FIA Region-4 species equations at each cohort\'s QMD and height (total-stem ft³; board feet International ¼-inch); carbon_total = live above + belowground (roots 0.2×AG); no dead-wood pools', 'odd text', 'HBAD4P: cohorts below 1 inch are not part of the stand table and were left out']);
check('grouped by kind, in order', g.problem.length === 1 && g.data.length === 1 && g.method.length === 1);
const NO = /\bAOI\b|\bPPE\b|\bcyc\b|\btpa\b|\bL4\b|\bAGB\b|donor|cohort|STDORGCD/;
const plain = [...HAND.map(h => Messages.read(h[1]).text), ...files.filter(([f]) => fs.existsSync(f)).flatMap(([f, k]) => (k === 'jl' ? juliaSamples : jsSamples)(fs.readFileSync(f, 'utf8'))).map(s => Messages.read(s)).filter(r => r.text !== r.original).map(r => r.text)];
const coded = plain.filter(t => NO.test(t)); check('no codes in the plain texts (AOI, PPE, cyc, tpa, L4, AGB, donor, cohort, STDORGCD)', coded.length === 0, coded.slice(0, 3).join(' | '));
const e1 = Messages.error('no plots resolved in the AOI', 'AOI error'); check('a server error in plain words, the original kept', /No forest inventory plots/.test(e1.text) && e1.original === 'AOI error: no plots resolved in the AOI');
check('the server\'s string(e) is unwrapped', /1 to 100 stands/.test(Messages.error('ErrorException("select 1–100 stands (got 0)")', 'simulate error').text));
check('the page cannot reach the server', /cannot be reached/.test(Messages.error(new TypeError('Failed to fetch'), 'simulate error').text));
check('an unknown error keeps its words after a plain start', Messages.error('boom', 'simulate error').text === 'The run failed: boom');
process.exit(bad ? 1 : 0);
