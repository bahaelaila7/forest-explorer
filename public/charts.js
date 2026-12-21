'use strict';
/* Chart markup shared by the app (dark panels) and the downloaded report (white page). Every function returns markup as a string and
   reads nothing from the page, so a chart looks the same wherever it is placed.
     speciesDbh   stacked bars of basal area by diameter class and species
     lines        one line per scenario over time
   Colour ramps for projected values (ramp / rampCss) are here too, so the report's map frames use the app's colours. */
const Charts = (() => {
  const THEME = { dark:  { grid: '#26332b', text: '#8ba393', other: '#64748b' },
                  light: { grid: '#e5e7eb', text: '#4b5563', other: '#94a3b8' } };
  const PALETTE = ['#4ade80', '#38bdf8', '#f59e0b', '#f472b6', '#a78bfa', '#facc15', '#fb7185', '#2dd4bf', '#94a3b8'];
  const RAMPS = { greens: ['#f7fcf5', '#c7e9c0', '#74c476', '#238b45', '#00441b'], viridis: ['#440154', '#414487', '#2a788e', '#22a884', '#7ad151', '#fde725'],
                  magma: ['#000004', '#3b0f70', '#8c2981', '#de4968', '#fe9f6d', '#fcfdbf'] };
  const num = (n, d = 0) => Number(n).toLocaleString(undefined, { maximumFractionDigits: d });
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TEXT_PX = 5.6;                                  // width of one character of a 10 px axis label, with a little air

  /* the colour of a value's position t in [0, 1] along a ramp */
  function ramp(name, t) {
    const stops = RAMPS[name] || RAMPS.viridis, x = Math.min(1, Math.max(0, t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
    const rgb = h => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16)), a = rgb(stops[i]), b = rgb(stops[i + 1]);
    return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
  }
  const rampCss = name => `linear-gradient(90deg,${(RAMPS[name] || RAMPS.viridis).join(',')})`;

  /* which tick labels to draw so that none touches its neighbour: indices into `labels`, evenly stepped, the last one only if it has room */
  function ticks(labels, spacing) {
    const widest = Math.max(...labels.map(l => String(l).length)) * TEXT_PX + 6, step = Math.max(1, Math.ceil(widest / spacing));
    const shown = labels.map((_, i) => i).filter(i => i % step === 0), last = labels.length - 1;
    if (shown[shown.length - 1] !== last && (last - shown[shown.length - 1]) * spacing >= widest) shown.push(last);
    return shown;
  }

  /* a value axis from 0 to at least `max` in round steps (1, 2, 2.5 or 5 times a power of ten; 4 to 6 steps) -> { top, values } */
  function valueAxis(max) {
    if (!(max > 0)) return { top: 1, values: [0, 1], digits: 0 };
    const raw = Math.max(max, 1e-9) / 4, pow = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(m => m * pow >= raw) * pow;
    const n = Math.ceil(Math.max(max, 1e-9) / step - 1e-9), digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) + (step / pow === 2.5 ? 1 : 0);
    return { top: n * step, values: Array.from({ length: n + 1 }, (_, i) => i * step), digits };
  }
  /* the left margin a value axis needs: its widest label with air, never under `least` (a fixed margin cut the labels of large numbers, 2026-12-21) */
  const axisLeft = (axis, least) => Math.max(least, Math.ceil(Math.max(...axis.values.map(v => num(v, axis.digits).length)) * TEXT_PX) + 12);
  /* cells per acre: an area's and a run's cells hold totals over their acres (ft2 and stems), which grow with the area; the chart is read per acre,
     as the card above it. Without the acres the cells are returned as they are. */
  const perAcre = (cells, acres) => acres > 0 ? (cells || []).map(c => ({ ...c, ba: c.ba / acres, count: c.count / acres })) : (cells || []);
  function valueGrid(axis, y, x0, x1, th) {
    return axis.values.map(v => `<line x1="${x0}" y1="${y(v)}" x2="${x1}" y2="${y(v)}" stroke="${th.grid}"/><text x="${x0 - 5}" y="${y(v) + 3}" text-anchor="end" font-size="10" fill="${th.text}">${num(v, axis.digits)}</text>`).join('');
  }

  /* ---- species × diameter class ---- */
  /* one colour per species over several cell lists (so charts of several times and scenarios read alike): the species with the most basal
     area take the palette, the rest are "other" -> { order: [symbols], color: {symbol: colour}, name: {symbol: common name}, hasOther } */
  function speciesColors(cellLists) {
    const total = {}, name = {};
    cellLists.forEach(cells => (cells || []).forEach(c => { total[c.symbol] = (total[c.symbol] || 0) + c.ba; name[c.symbol] = c.common || name[c.symbol] || ''; }));
    const order = Object.keys(total).sort((a, b) => total[b] - total[a]).slice(0, PALETTE.length - 1), color = {};
    order.forEach((s, i) => { color[s] = PALETTE[i]; });
    return { order, color, name, hasOther: Object.keys(total).length > order.length };
  }
  /* the diameter classes of several cell lists as one even axis: every class from the smallest to the largest lower bound, in equal steps
     (classes without trees keep their place, so the axis is a scale and not a list) -> { classes: [lower bounds], step } */
  function dbhClasses(cellLists) {
    const seen = [...new Set(cellLists.flatMap(cells => (cells || []).map(c => c.dbh_lo)))].sort((a, b) => a - b);
    if (!seen.length) return { classes: [], step: 2 };
    const gaps = seen.slice(1).map((v, i) => v - seen[i]).filter(g => g > 0), step = gaps.length ? Math.min(...gaps) : 2, classes = [];
    for (let c = seen[0]; c <= seen[seen.length - 1] + 1e-9; c += step) classes.push(Math.round(c * 100) / 100);
    return { classes, step };
  }
  const stackOf = (cells, top) => { const s = {}; (cells || []).forEach(c => { const k = top.includes(c.symbol) ? c.symbol : 'other'; (s[c.dbh_lo] ||= {})[k] = ((s[c.dbh_lo] || {})[k] || 0) + c.ba; }); return s; };
  /* the tallest bar of a cell list (for a shared y scale) */
  function dbhMax(cells, top) { return Math.max(0, ...Object.values(stackOf(cells, top)).map(s => Object.values(s).reduce((a, b) => a + b, 0))); }

  /* opts: W, H, theme ('dark' | 'light'), species (speciesColors; default: this list's own), axis (dbhClasses; default: own), ymax (default: own),
     unit (of the cells' ba as given: 'ft²/ac' by default, so give cells per acre: perAcre) */
  function speciesDbh(cells, opts = {}) {
    const W = opts.W || 420, H = opts.H || 240, th = THEME[opts.theme || 'dark'];
    const sp = opts.species || speciesColors([cells]), axis = opts.axis || dbhClasses([cells]), classes = axis.classes;
    if (!cells || !cells.length || !classes.length) return `<svg viewBox="0 0 ${W} ${H}" width="100%"><text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="12" fill="${th.text}">no tree records</text></svg>`;
    const stacks = stackOf(cells, sp.order), yAxis = valueAxis(opts.ymax || dbhMax(cells, sp.order)), ymax = yAxis.top;
    const unit = opts.unit || 'ft²/ac', mL = axisLeft(yAxis, 34), mR = 8, mT = 16, mB = 40, pw = W - mL - mR, ph = H - mT - mB, gap = pw / classes.length, bw = gap * 0.74;
    const label = c => (c >= 40 ? '40+' : String(c));
    let g = valueGrid(yAxis, v => mT + ph - ph * v / ymax, mL, W - mR, th) + `<text x="${mL}" y="9" font-size="10" fill="${th.text}">${esc(unit)}</text>`;
    classes.forEach((c, i) => {
      const x = mL + i * gap + (gap - bw) / 2; let top = mT + ph;
      [...sp.order, 'other'].forEach(s => {
        const v = (stacks[c] || {})[s]; if (!v) return;
        const h = ph * v / ymax; top -= h;
        g += `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h, 0.5).toFixed(1)}" fill="${sp.color[s] || th.other}" rx="1"><title>${esc(s)} ${c}–${c + axis.step}″: ${num(v, v < 10 ? 2 : 1)} ${esc(unit)}</title></rect>`;
      });
    });
    ticks(classes.map(label), gap).forEach(i => {
      const x = mL + i * gap + gap / 2;
      g += `<line x1="${x}" y1="${mT + ph}" x2="${x}" y2="${mT + ph + 4}" stroke="${th.text}"/><text x="${x}" y="${mT + ph + 15}" text-anchor="middle" font-size="10" fill="${th.text}">${label(classes[i])}</text>`;
    });
    g += `<text x="${mL + pw / 2}" y="${H - 6}" text-anchor="middle" font-size="10" fill="${th.text}">diameter class (in, lower bound)</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block">${g}</svg>`;
  }
  /* the legend of speciesColors, as swatch spans (the caller styles .sw and the container) */
  function speciesLegend(sp, theme) {
    return sp.order.map(s => `<span><i class="sw" style="background:${sp.color[s]}"></i>${esc(s)}${sp.name[s] ? ' · ' + esc(sp.name[s]) : ''}</span>`).join('')
      + (sp.hasOther ? `<span><i class="sw" style="background:${THEME[theme || 'dark'].other}"></i>other species</span>` : '');
  }

  /* ---- lines over time ---- */
  /* series: [{ name, color, pts: [{x, y}] }]; opts: W, H, theme, xTitle. The legend is NOT in the chart (see linesLegend): several charts of
     the same scenarios share one. */
  function lines(series, opts = {}) {
    const W = opts.W || 560, H = opts.H || 230, th = THEME[opts.theme || 'dark'], mR = 14, mT = 12, mB = 40;
    const xs = [...new Set(series.flatMap(s => s.pts.map(p => p.x)))].sort((a, b) => a - b);
    const yAxis = valueAxis(Math.max(0, ...series.flatMap(s => s.pts.map(p => p.y)))), xmax = Math.max(1, ...xs), ymax = yAxis.top, mL = axisLeft(yAxis, 64), pw = W - mL - mR, ph = H - mT - mB;
    const X = x => mL + pw * x / xmax, Y = y => mT + ph - ph * y / ymax;
    let g = valueGrid(yAxis, Y, mL, W - mR, th);
    ticks(xs.map(x => '+' + x), xs.length > 1 ? pw / (xs.length - 1) : pw).forEach(i => {
      g += `<line x1="${X(xs[i])}" y1="${mT + ph}" x2="${X(xs[i])}" y2="${mT + ph + 4}" stroke="${th.text}"/><text x="${X(xs[i])}" y="${mT + ph + 15}" text-anchor="middle" font-size="10" fill="${th.text}">+${xs[i]}</text>`;
    });
    g += `<text x="${mL + pw / 2}" y="${H - 6}" text-anchor="middle" font-size="10" fill="${th.text}">${esc(opts.xTitle || 'years from now')}</text>`;
    series.forEach(s => {
      if (!s.pts.length) return;
      g += `<path d="M${s.pts.map(p => X(p.x).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' L')}" fill="none" stroke="${s.color}" stroke-width="2"/>`
        + s.pts.map(p => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="2.4" fill="${s.color}"><title>${esc(s.name)} +${p.x} yr: ${num(p.y, 1)}</title></circle>`).join('');
    });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block">${g}</svg>`;
  }
  function linesLegend(series) {
    return series.map(s => `<span><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span>`).join('');
  }
  return { PALETTE, RAMPS, ramp, rampCss, ticks, valueAxis, axisLeft, perAcre, speciesColors, dbhClasses, dbhMax, speciesDbh, speciesLegend, lines, linesLegend, num, esc };
})();
if (typeof module !== 'undefined') module.exports = Charts;      // for the node test
