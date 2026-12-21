/* The charts' markup (public/charts.js), read as text: node test/ui_charts.js      PASS / FAIL lines, exit code 1 on any FAIL.
   The basal area chart of a large area: its cells are totals, the chart is per acre, and no label of the value axis starts left of the picture. */
const Charts = require('../public/charts.js'); let bad = 0; const check = (n, ok, d = '') => { console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (d ? '  — ' + d : '')); if (!ok) bad++; };
const cells = acres => [['PITA', 4, 30], ['PITA', 8, 45], ['QUNI', 12, 12.5], ['ACRU', 20, 2.5]].map(([symbol, dbh_lo, ba]) => ({ symbol, common: symbol, dbh_lo, count: 10 * acres, ba: ba * acres }));
/* the value axis' labels: text-anchor end at x; a label's left edge is x less its width (6 px a character of a 10 px label is the widest the page's fonts give) */
const yLabels = svg => [...svg.matchAll(/<text x="([\d.]+)" y="[\d.]+" text-anchor="end" font-size="10"[^>]*>([^<]*)<\/text>/g)].map(m => ({ x: +m[1], text: m[2] }));
const leftEdge = svg => Math.min(...yLabels(svg).map(l => l.x - l.text.length * 6));
const titles = svg => [...svg.matchAll(/<title>([^<]*)<\/title>/g)].map(m => m[1]);

const small = Charts.speciesDbh(Charts.perAcre(cells(100), 100), { W: 300 }), large = Charts.speciesDbh(Charts.perAcre(cells(2500000), 2500000), { W: 300 });
check('per acre: an area of 100 acres and one of 2,500,000 acres with the same stand draw the same chart', small === large);
check('per acre: the bars say their value per acre', titles(small).includes('PITA 8–12″: 45 ft²/ac') && titles(small).includes('ACRU 20–24″: 2.5 ft²/ac'), titles(small).join(' | '));
check('per acre: the axis names its unit', small.includes('>ft²/ac</text>'));
check('per acre: without the acres the cells are left as they are', Charts.perAcre(cells(3), 0)[0].ba === 90 && Charts.perAcre(cells(3), null)[1].ba === 135 && Charts.perAcre(null, 5).length === 0);
const totals = Charts.speciesDbh(cells(2500000), { W: 300, unit: 'ft²' }), labels = yLabels(totals);
check('totals of a large area (112,500,000 at the most): every label of the value axis is whole inside the picture', labels.some(l => l.text.replace(/\D/g, '').length >= 9) && leftEdge(totals) >= 0, `labels ${labels.map(l => l.text).join(' ')}; left edge ${leftEdge(totals).toFixed(1)} px`);
check('small values keep the narrow margin', Charts.axisLeft(Charts.valueAxis(45), 34) === 34 && Charts.axisLeft(Charts.valueAxis(112500000), 34) > 60, [Charts.axisLeft(Charts.valueAxis(45), 34), Charts.axisLeft(Charts.valueAxis(112500000), 34)].join(', '));
const line = Charts.lines([{ name: 'a', color: '#000', pts: [{ x: 0, y: 3.2e12 }, { x: 10, y: 4.1e12 }] }], { W: 560 });
check('the lines over time: labels of very large totals are whole inside the picture too', leftEdge(line) >= 0 && yLabels(line).length >= 4, `left edge ${leftEdge(line).toFixed(1)} px`);
console.log(bad ? 'UI_CHARTS_FAILED' : 'UI_CHARTS_DONE'); process.exit(bad ? 1 : 0);
