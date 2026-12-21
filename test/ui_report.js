/* The report's words, figures and colours (public/report_text.js) and its chart helpers (public/charts.js) on made scenarios:
     node test/ui_report.js      PASS / FAIL lines, exit code 1 on any FAIL.
   Every expected value is worked out here by hand from the made numbers, not copied from a run. */
global.Plan = require('../public/plan.js'); const Messages = require('../public/messages.js'), T = require('../public/report_text.js'), Charts = require('../public/charts.js');
let bad = 0; const check = (n, ok, d = '') => { console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (d !== '' ? '  — ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); if (!ok) bad++; };
const same = (got, want) => JSON.stringify(got) === JSON.stringify(want);

/* a scenario from columns: years, basal area, carbon, volume, removed; acres simulated */
const scen = (name, years, ba, carbon, volume, removed, acres = 100, warnings = []) => ({ name, plan: { cycles: years.length - 1, period: years[1] - years[0], actions: [] },
  result: { sim_acres: acres, acres, warnings, cycles: years.map((y, k) => ({ elapsed: y, ba_ac: ba[k], carbon_total: carbon[k], carbon_live_ag: carbon[k] * 0.7, volume: volume[k], removed_volume: removed[k] })) } });
const problems = s => Messages.group(s.result.warnings).problem.length;

// ---- two scenarios far apart
const grow = scen('Grow', [0, 10, 20], [60, 80, 100], [1000, 1500, 2000], [3000, 4000, 5000], [0, 0, 0]);
const thin = scen('Thin', [0, 10, 20], [60, 50, 70], [1000, 900, 1400], [3000, 2500, 3500], [0, 800, 0]);
let said = T.glance([grow, thin], problems);
check('far apart: carbon ends highest under the first; the other 30 % less (1,400 against 2,000)', said[0] === 'Carbon ends highest under “Grow”: 2,000 t; lowest under “Thin”, 30 % less than “Grow”.', said[0]);
check('far apart: standing volume the same way (3,500 against 5,000)', said[1] === 'Standing volume ends highest under “Grow”: 5,000 ft³; lowest under “Thin”, 30 % less than “Grow”.', said[1]);
check('far apart: one removes wood, the other none', said[2] === 'Only “Thin” removes wood: 800 ft³ in all; “Grow” removes none.', said[2]);
check('far apart: three sentences, no note sentence', said.length === 3, said);
const f = T.figures([grow, thin]);
check('figures: the end, today and the change (Thin basal area 60 -> 70: +17 %; carbon 1,000 -> 1,400: +40 %)', f[1].ba.end === 70 && f[1].ba.today === 60 && T.change(f[1].ba.change) === '+17 %' && T.change(f[1].carbon.change) === '+40 %' && f[1].removed === 800 && f[1].acres === 100 && f[1].years === 20, f[1]);
check('figures: a fall has a minus sign (Thin volume against Grow: 3,500 against 5,000: −30 %); under 2 % "about the same"; no base: nothing', T.change(T.rel(3500, 5000)) === '−30 %' && T.change(0.0199) === 'about the same' && T.change(-0.0199) === 'about the same' && T.change(0.02) === '+2 %' && T.change(null) === '' && T.rel(5, 0) === null);

// ---- two within 2 %
const a = scen('A', [0, 25, 50], [80, 85, 90], [8000, 9000, 10000], [18000, 19000, 20000], [0, 500, 0]);
const b = scen('B', [0, 25, 50], [80, 86, 91], [8000, 9100, 10150], [18000, 19000, 19700], [0, 700, 500]);
said = T.glance([a, b], problems);
check('within 2 %: carbon about the same (10,150 against 10,000 is +1.5 %)', said[0] === '“B” ends with about the same carbon as “A”: 10,150 t against 10,000 t.', said[0]);
check('within 2 %: standing volume about the same (19,700 against 20,000 is −1.5 %)', said[1] === '“B” ends with about the same standing volume as “A”: 19,700 ft³ against 20,000 ft³.', said[1]);
check('within 2 %: both remove; the most first, then the next (1,200 and 500)', said[2] === '“B” removes the most wood: 1,200 ft³ in all; next “A” with 500 ft³.', said[2]);

// ---- one alone
const solo = scen('Solo', [0, 25, 50], [50, 70, 98.5], [1000, 1500, 1970], [3000, 3010, 3030], [0, 0, 0]);
said = T.glance([solo], problems);
check('one alone: its carbon from today to the end (1,000 -> 1,970: +97 %)', said[0] === 'Over 50 years under “Solo”, carbon goes from 1,000 to 1,970 t (+97 %).', said[0]);
check('one alone: volume within 2 % stays about the same (3,000 -> 3,030 is +1 %)', said[1] === 'Standing volume stays about the same: 3,000 ft³ today, 3,030 ft³ at the end.', said[1]);
check('one alone: no wood removed', said[2] === '“Solo” removes no wood.' && said.length === 3, said);
const cut = scen('Cut', [0, 10], [60, 40], [1000, 700], [3000, 2000], [0, 12345.6]);
check('one alone that removes: the total with thousands separators', T.glance([cut])[2] === 'It removes 12,346 ft³ of wood in all.', T.glance([cut]));

// ---- none removes wood; the highest is not the first
const c1 = scen('One', [0, 10], [60, 70], [900, 1000], [3000, 3300], [0, 0]), c2 = scen('Two', [0, 10], [60, 80], [900, 1300], [3000, 3900], [0, 0]), c3 = scen('Three', [0, 10], [60, 65], [900, 900], [3000, 3000], [0, 0]);
said = T.glance([c1, c2, c3], problems);
check('three: carbon highest under the second (1,300: 30 % more than 1,000), lowest under the third (900: 10 % less)', said[0] === 'Carbon ends highest under “Two”: 1,300 t, 30 % more than “One”; lowest under “Three”, 10 % less than “One”.', said[0]);
check('three: none removes any wood', said[2] === 'None of the scenarios removes any wood.' && said.length === 3, said);

const d1 = scen('Ten', [0, 5, 10], [60, 70, 80], [900, 1000, 1100], [3000, 3300, 3600], [0, 0, 0]), d2 = scen('Fifteen', [0, 5, 10, 15], [60, 70, 80, 90], [900, 1000, 1100, 1210], [3000, 3300, 3600, 3900], [0, 0, 0, 0]);
said = T.glance([d1, d2, scen('Low', [0, 10], [60, 50], [900, 990], [3000, 3000], [0, 0])], problems);
check('runs of different lengths: said, with the years (+10, +15 yr); each compared at its own end (1,210 and 990 against 1,100)', said[0] === 'Carbon ends highest under “Fifteen”: 1,210 t, 10 % more than “Ten”; lowest under “Low”, 10 % less than “Ten”.' && said[2] === 'The runs end in different years (+10 yr, +15 yr): each is read at its own end.', said);
said = T.glance([scen('First', [0, 10], [60, 50], [900, 800], [3000, 3000], [0, 0]), c2, c1], problems);
check('three, the first lowest: said with the highest', said[0] === 'Carbon ends highest under “Two”: 1,300 t, 63 % more than “First”, the lowest.', said[0]);
check('species: a code without a name in the cells takes the name given', T.speciesChange([[{ symbol: 'PIEL', dbh_lo: 4, ba: 100 }], [{ symbol: 'PIEL', dbh_lo: 4, ba: 300 }]], 10, 5, c => ({ PIEL: 'Slash pine' })[c] || '') === 'From today to +5 yr, slash pine (PIEL) gains the most basal area: 10.0 to 30.0 ft²/ac; no species loses basal area.');

// ---- notes on what was not done as asked
const RIP = "3 of 10 stands are riparian (42 acres): the plan's cutting was not applied to them", FVS = "2 of 3 stands are riparian, but FVSjl runs the stands as one and does not leave them out of the plan's cutting (the Pan engines do)";
check('the made notes are "not done as asked" (messages.js), the method note is not', problems({ result: { warnings: [RIP, FVS, 'Pan volumes: FIA Region-4 species equations at each cohort\'s QMD and height (total-stem ft³; board feet International ¼-inch); carbon_total = live above + belowground (roots 0.2×AG); no dead-wood pools'] } }) === 2);
const n1 = scen('Plain', [0, 10], [60, 70], [900, 1000], [3000, 3300], [0, 0]), n2 = scen('Noted', [0, 10], [60, 70], [900, 1000], [3000, 3300], [0, 0], 100, [RIP, FVS]);
said = T.glance([n1, n2], problems);
check('notes in one run: how many, and where to look', said[said.length - 1] === '“Noted” has 2 notes on what was not done as asked: see “Not done as asked” below.' && said.length === 4, said);
said = T.glance([n2, scen('Also', [0, 10], [60, 70], [900, 1000], [3000, 3300], [0, 0], 100, [RIP])], problems);
check('notes in two runs of two: all, and how many notes', said[said.length - 1] === 'All 2 runs have notes on what was not done as asked (3 in all): see “Not done as asked” below.', said[said.length - 1]);
check('notes in two runs of three', T.glance([n2, n1, scen('Also', [0, 10], [60, 70], [900, 1000], [3000, 3300], [0, 0], 100, [RIP])], problems).pop() === '2 of the 3 runs have notes on what was not done as asked (3 in all): see “Not done as asked” below.');
check('one alone with a note', T.glance([scen('S', [0, 10], [60, 70], [900, 1000], [3000, 3300], [0, 0], 100, [RIP])], problems).pop() === 'The run has 1 note on what was not done as asked: see “Not done as asked” below.');
check('every set of sentences is three to five long', [[grow, thin], [a, b], [solo], [c1, c2, c3], [n1, n2]].every(x => { const l = T.glance(x, problems).length; return l >= 3 && l <= 5; }));

// ---- the species that gained and lost most (totals over 100 acres: 1,000 ft² = 10 ft²/ac)
const dist = [[{ symbol: 'PITA', common: 'Loblolly pine', dbh_lo: 4, ba: 600 }, { symbol: 'PITA', common: 'Loblolly pine', dbh_lo: 8, ba: 400 }, { symbol: 'LIST', common: 'Sweetgum', dbh_lo: 4, ba: 500 }],
              [{ symbol: 'PITA', common: 'Loblolly pine', dbh_lo: 8, ba: 3000 }, { symbol: 'LIST', common: 'Sweetgum', dbh_lo: 4, ba: 200 }, { symbol: 'QUNI', common: 'Water oak', dbh_lo: 2, ba: 100 }]];
check('species: the most gained and the most lost, per acre', T.speciesChange(dist, 100, 25) === 'From today to +25 yr, loblolly pine (PITA) gains the most basal area: 10.0 to 30.0 ft²/ac; sweetgum (LIST) loses the most: 5.0 to 2.0 ft²/ac.', T.speciesChange(dist, 100, 25));
check('species: none loses', T.speciesChange([dist[0], dist[0].concat([{ symbol: 'QUNI', common: 'Water oak', dbh_lo: 2, ba: 100 }])], 100, 10) === 'From today to +10 yr, water oak (QUNI) gains the most basal area: 0.0 to 1.0 ft²/ac; no species loses basal area.');

// ---- a run's notes: the page's "(the first of them shown; all in the details)" has no details in the report
const folded = k => Messages.read(`${k} stands: eco cell 65|lu=C not in the parameter set; used 65|lu=NA (see details)`).text;
check('notes: the page says "all in the details"', /all in the details/.test(folded(10)), folded(10));
check('notes: the report says "In 10 stands: …" of a run of 12 stands', T.noteText(folded(10), 12) === 'In 10 stands: ' + Messages.read('eco cell 65|lu=C not in the parameter set; used 65|lu=NA').text, T.noteText(folded(10), 12));
check('notes: the note alone when it is all the run\'s stands; others as they are', T.noteText(folded(1200), 1200) === Messages.read('eco cell 65|lu=C not in the parameter set; used 65|lu=NA').text && T.noteText('Stand 7: x', 3) === 'Stand 7: x', T.noteText(folded(1200), 1200));
check('species: a pooled key takes the name given (the page\'s, pan.js)', T.speciesChange([[{ symbol: '_H', dbh_lo: 4, ba: 100 }], [{ symbol: '_H', dbh_lo: 4, ba: 300 }]], 10, 5, c => ({ _H: 'other hardwoods, pooled' })[c] || '') === 'From today to +5 yr, other hardwoods, pooled (_H) gains the most basal area: 10.0 to 30.0 ft²/ac; no species loses basal area.');

// ---- the plan on its time line
const P = { cycles: 6, period: 10, actions: [{ kind: 'harvest', cycle: 1, repeat_every: 2, removal: { type: 'residual_ba', value: 60, direction: 'below' } },
  { kind: 'harvest', cycle: 2, removal: { type: 'clearcut', value: 0 }, plant_after: { species: 'PITA', tpa: 600, survival: 80 } }, { kind: 'plant', cycle: 4, species: 'PITA', tpa: 300, survival: 85 }] };
const m = T.planMarks(P), at = k => m.marks.filter(x => x.kind === k).map(x => x.cycle).sort((x, y) => x - y);
check('time line: a cut repeated every 2 periods from period 1 (1, 3, 5), a clearcut at 2 planted, a planting at 4', same(at('cut'), [1, 3, 5]) && same(at('clearcut'), [2]) && same(at('plant'), [2, 4]) && !m.band && !m.none && m.years === 60, m);
check('time line: cut as usual is a band; no action is "the stands only grow"', T.planMarks({ cycles: 5, period: 5, actions: [{ kind: 'bau_harvest', cycle: 0 }] }).band === true && T.planMarks({ cycles: 5, period: 5, actions: [] }).none === true);
check('time line: an FVS-shaped thinning to 0 is a clearcut', same(T.planMarks({ cycles: 4, period: 5, actions: [{ kind: 'thin', cycle: 3, target: 0 }] }).marks, [{ cycle: 3, kind: 'clearcut' }]));

// ---- the colours on white: contrast, and adjacent scenarios apart in OKLab (×100), also under simulated red-green colour blindness (Machado 2009, severity 1)
const lin = h => [1, 3, 5].map(k => { const c = parseInt(h.slice(k, k + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const lum = h => { const [r, g, b] = lin(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (x, y) => { const [h, l] = [lum(x), lum(y)].sort((p, q) => q - p); return (h + 0.05) / (l + 0.05); };
const oklab = ([r, g, b]) => { const c = v => Math.cbrt(Math.max(0, v)); const l = c(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), mm = c(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = c(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * mm - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * mm + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * mm - 0.8086757660 * s]; };
const SIM = { none: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]], deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]] };
const seen = (h, k) => oklab(SIM[k].map(row => Math.min(1, Math.max(0, row[0] * lin(h)[0] + row[1] * lin(h)[1] + row[2] * lin(h)[2]))));
const dE = (x, y, k) => 100 * Math.hypot(...seen(x, k).map((v, i) => v - seen(y, k)[i]));
const C = T.COLORS, pairs = C.slice(1).map((c, i) => [C[i], c]);
check('8 scenario colours, all different from the page\'s chips', C.length === 8 && new Set(C).size === 8);
check('every scenario colour clears 3:1 on white', C.every(c => contrast(c, '#ffffff') >= 3), C.map(c => c + ' ' + contrast(c, '#ffffff').toFixed(2)).join(', '));
check('adjacent scenario colours apart to normal vision (OKLab ΔE ≥ 15)', pairs.every(([x, y]) => dE(x, y, 'none') >= 15), Math.min(...pairs.map(([x, y]) => dE(x, y, 'none'))).toFixed(1));
check('adjacent scenario colours apart under red-green colour blindness (ΔE ≥ 8, protan and deutan)', pairs.every(([x, y]) => Math.min(dE(x, y, 'protan'), dE(x, y, 'deutan')) >= 8), Math.min(...pairs.map(([x, y]) => Math.min(dE(x, y, 'protan'), dE(x, y, 'deutan')))).toFixed(1));
const four = C.slice(0, 4).flatMap((x, i) => C.slice(i + 1, 4).map(y => [x, y]));
check('the first four apart as all pairs (normal ≥ 15, red-green ≥ 8)', four.every(([x, y]) => dE(x, y, 'none') >= 15 && Math.min(dE(x, y, 'protan'), dE(x, y, 'deutan')) >= 8));
const SP = Charts.PALETTE_LIGHT.slice(0, Charts.PALETTE_LIGHT.length - 1), spPairs = SP.slice(1).map((c, i) => [SP[i], c]);     // the species colours of the stand-structure charts on white (the last slot is never a species)
check('species colours on white: the same number as the page\'s, each clears 3:1', Charts.PALETTE_LIGHT.length === Charts.PALETTE.length && SP.every(c => contrast(c, '#ffffff') >= 3), SP.map(c => c + ' ' + contrast(c, '#ffffff').toFixed(2)).join(', '));
check('species colours on white: neighbours in a stack apart (normal ≥ 15, red-green ≥ 8)', spPairs.every(([x, y]) => dE(x, y, 'none') >= 15 && Math.min(dE(x, y, 'protan'), dE(x, y, 'deutan')) >= 8),
  Math.min(...spPairs.map(([x, y]) => dE(x, y, 'none'))).toFixed(1) + ' / ' + Math.min(...spPairs.map(([x, y]) => Math.min(dE(x, y, 'protan'), dE(x, y, 'deutan')))).toFixed(1));
const cl = [[{ symbol: 'PITA', dbh_lo: 4, ba: 9 }, { symbol: 'QUAL', dbh_lo: 4, ba: 5 }]];
check('species colours: the light theme on its own steps, the page\'s dark ones as before', Charts.speciesColors(cl, 'light').color.PITA === Charts.PALETTE_LIGHT[0] && Charts.speciesColors(cl).color.PITA === Charts.PALETTE[0]);
check('a dash pattern and a marker shape of its own per scenario', new Set(T.DASHES).size === 8 && new Set(T.SHAPES).size === 8);

// ---- the chart helpers
const n = Charts.nudge([100, 101, 103, 50], 14, 10, 200);
check('end labels: nudged at least 14 apart, the lone one left where it is', n[3] === 50 && [n[0], n[1], n[2]].sort((x, y) => x - y).every((v, i, s) => !i || v - s[i - 1] >= 14 - 1e-9), n);
const crowd = Charts.nudge([195, 196, 197, 198, 199], 14, 10, 200);
check('end labels: pushed back up from the bottom, inside the plot', Math.max(...crowd) <= 200 && Math.min(...crowd) >= 10 && crowd.slice().sort((x, y) => x - y).every((v, i, s) => !i || v - s[i - 1] >= 14 - 1e-9), crowd);
const series = [grow, thin].map((s, i) => ({ name: s.name, color: T.color(i), dash: T.dash(i), shape: T.shape(i), slot: i, pts: s.result.cycles.map(c => ({ x: c.elapsed, y: c.carbon_total })) }));
const svg = Charts.labelledLines(series, { W: 760, H: 240, unit: 't' }), hov = JSON.parse(svg.match(/data-hover="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
check('lines: each named at its end, the second dashed, hover values per time', /<text[^>]*>Grow<\/text>/.test(svg) && /<text[^>]*>Thin<\/text>/.test(svg) && svg.includes(`stroke-dasharray="${T.dash(1)}"`) && same(hov.t, ['today', '+10 yr', '+20 yr']) && same(hov.s[1].v, ['1,000', '900', '1,400']), hov);
const bars = Charts.groupedBars([{ name: 'Thin', color: T.color(1), slot: 1, pts: thin.result.cycles.map(c => ({ x: c.elapsed, y: c.removed_volume })) }], { W: 760, H: 220, unit: 'ft³' });
const widths = [...bars.matchAll(/class="bar s1" d="M([\d.]+),[\d.]+ V[\d.]+ Q[\d.]+,[\d.]+ [\d.]+,[\d.]+ H[\d.]+ Q([\d.]+)/g)].map(x => +x[2] - +x[1]);
check('bars: one per period with wood removed, at most 24 wide, marked for the print texture', widths.length === 1 && widths[0] <= 24 + 1e-6, widths);

const sa = Charts.signedAxis(-1234, 560);
check('a signed axis (differences): round steps from below the lowest to above the highest, 0 among them', sa.bottom <= -1234 && sa.top >= 560 && sa.values.includes(0) && sa.values.every((v, i, a) => !i || Math.abs(v - a[i - 1] - (a[1] - a[0])) < 1e-9), sa);
const lv = Charts.labelledLines(series, { W: 560, H: 220, unit: 't', live: true, id: 'cl9', events: [{ slot: 1, color: T.color(1), band: false, marks: [{ x: 10, kind: 'cut' }, { x: 10, kind: 'plant' }] }] });
const lh = JSON.parse(lv.match(/data-hover="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
check('lines on screen: a group per scenario (for the highlight), the line clipped for the year, a lane of the plan\'s marks, the points\' heights for the year\'s dots',
  (lv.match(/<g class="ser" data-s="\d"/g) || []).length === 2 && lv.includes('<clipPath id="cl9">') && /<g class="ev" data-s="1">/.test(lv) && lh.s.every(s => s.py.length === 3) && same(lh.yr, [0, 10, 20]), lh);
console.log(bad ? 'UI_REPORT_FAILED' : 'UI_REPORT_DONE'); process.exit(bad ? 1 : 0);
