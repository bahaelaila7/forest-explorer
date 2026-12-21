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
  /* the same hues in darker steps for a white page (the report): each at least 3:1 on white, neighbours told apart also under red-green colour blindness */
  const PALETTE_LIGHT = ['#16a34a', '#0284c7', '#d97706', '#db2777', '#7c3aed', '#a88a00', '#be123c', '#0d9488', '#64748b'];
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
  /* a value axis over [lo, hi] that may go below 0 (differences): round steps as valueAxis -> { bottom, top, values, digits } */
  function signedAxis(lo, hi) {
    if (!(lo < 0)) return { bottom: 0, ...valueAxis(hi) };
    const a = valueAxis(Math.max(hi, 0) - lo), step = a.values[1] - a.values[0], bottom = Math.floor(lo / step + 1e-9) * step, top = Math.max(step, Math.ceil(Math.max(hi, 0) / step - 1e-9) * step), values = [];
    for (let k = 0; bottom + k * step <= top + step * 1e-6; k++) values.push(+(bottom + k * step).toFixed(10));
    return { bottom, top, values, digits: a.digits };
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
     area take the palette (theme 'light': PALETTE_LIGHT), the rest are "other" -> { order: [symbols], color: {symbol: colour}, name: {symbol: common name}, hasOther } */
  function speciesColors(cellLists, theme) {
    const pal = theme === 'light' ? PALETTE_LIGHT : PALETTE;
    const total = {}, name = {};
    cellLists.forEach(cells => (cells || []).forEach(c => { total[c.symbol] = (total[c.symbol] || 0) + c.ba; name[c.symbol] = c.common || name[c.symbol] || ''; }));
    const order = Object.keys(total).sort((a, b) => total[b] - total[a]).slice(0, pal.length - 1), color = {};
    order.forEach((s, i) => { color[s] = pal[i]; });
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

  /* ---- for the report on paper (report.js): lines named at their ends, a dash and a marker shape per scenario, bars per period ---- */
  const INK = { text: '#191919', muted: '#5f6368', grid: '#e7e7e7', axis: '#b8b8b8' };
  /* label positions near ys that keep at least `gap` apart inside [lo, hi]: pushed down in order, then back up from the bottom */
  function nudge(ys, gap, lo, hi) {
    const order = ys.map((y, i) => i).sort((a, b) => ys[a] - ys[b] || a - b), out = ys.slice();
    let last = -Infinity; order.forEach(i => { out[i] = Math.max(ys[i], lo, last + gap); last = out[i]; });
    let next = Infinity; [...order].reverse().forEach(i => { out[i] = Math.min(out[i], hi, next - gap); next = out[i]; });
    return out;
  }
  /* a marker of a shape (ReportText.SHAPES) at x, y, radius r, with a white ring so it stays legible where lines cross */
  function marker(shape, x, y, r, color) {
    const f = v => v.toFixed(1), ring = ` stroke="#fff" stroke-width="1.5"`;
    if (shape === 'square') return `<rect x="${f(x - r * 0.9)}" y="${f(y - r * 0.9)}" width="${f(r * 1.8)}" height="${f(r * 1.8)}" fill="${color}"${ring}/>`;
    if (shape === 'triangle') return `<path d="M${f(x)},${f(y - r * 1.15)} L${f(x + r * 1.1)},${f(y + r * 0.8)} L${f(x - r * 1.1)},${f(y + r * 0.8)}Z" fill="${color}"${ring}/>`;
    if (shape === 'down') return `<path d="M${f(x)},${f(y + r * 1.15)} L${f(x + r * 1.1)},${f(y - r * 0.8)} L${f(x - r * 1.1)},${f(y - r * 0.8)}Z" fill="${color}"${ring}/>`;
    if (shape === 'diamond') return `<path d="M${f(x)},${f(y - r * 1.25)} L${f(x + r * 1.15)},${f(y)} L${f(x)},${f(y + r * 1.25)} L${f(x - r * 1.15)},${f(y)}Z" fill="${color}"${ring}/>`;
    if (shape === 'ring') return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r * 0.85)}" fill="#fff" stroke="${color}" stroke-width="2"/>`;
    if (shape === 'box') return `<rect x="${f(x - r * 0.8)}" y="${f(y - r * 0.8)}" width="${f(r * 1.6)}" height="${f(r * 1.6)}" fill="#fff" stroke="${color}" stroke-width="2"/>`;
    if (shape === 'plus') return `<path d="M${f(x - r)},${f(y)} H${f(x + r)} M${f(x)},${f(y - r)} V${f(y + r)}" stroke="${color}" stroke-width="2.4"/>`;
    return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${color}"${ring}/>`;
  }
  /* the key of a series in a legend: a short stretch of its line with its dash and marker */
  const seriesKey = s => `<svg class="key" viewBox="0 0 30 12" width="30" height="12" aria-hidden="true"><path d="M1,6 H29" stroke="${s.color}" stroke-width="2" stroke-dasharray="${s.dash || ''}"/>${marker(s.shape, 15, 6, 3.6, s.color)}</svg>`;
  const shortName = (t, n = 22) => t.length > n ? t.slice(0, n - 1) + '…' : t;
  /* the values a chart shows on hover (the report's own small script reads data-hover): the x positions in viewBox units, the times, the values */
  const signed = (v, digits) => (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v), digits);
  const hoverData = (xs, X, series, digits, unit, Y, sign) => esc(JSON.stringify({ x: xs.map(x => +X(x).toFixed(1)), t: xs.map(x => x === 0 ? 'today' : `+${x} yr`), u: unit, yr: xs,
    s: series.map(s => ({ n: s.name, c: s.color, k: s.slot, v: xs.map(x => { const p = s.pts.find(q => q.x === x); return p ? (sign ? signed(p.y, digits) : num(p.y, digits)) : '–'; }),
      ...(Y ? { py: xs.map(x => { const p = s.pts.find(q => q.x === x); return p ? +Y(p.y).toFixed(1) : null; }) } : {}) })) }));
  function xAxis(xs, X, mL, pw, ph, mT, H, title, spacing) {
    let g = `<line x1="${mL}" y1="${mT + ph}" x2="${mL + pw}" y2="${mT + ph}" stroke="${INK.axis}"/>`;
    const label = x => x === 0 ? 'today' : '+' + x;
    ticks(xs.map(label), spacing || (xs.length > 1 ? pw / (xs.length - 1) : pw)).forEach(i => {
      g += `<line x1="${X(xs[i]).toFixed(1)}" y1="${mT + ph}" x2="${X(xs[i]).toFixed(1)}" y2="${mT + ph + 4}" stroke="${INK.axis}"/><text x="${X(xs[i]).toFixed(1)}" y="${mT + ph + 16}" text-anchor="middle" font-size="11" fill="${INK.muted}">${label(xs[i])}</text>`;
    });
    return g + `<text x="${mL + pw / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="${INK.muted}">${esc(title || 'years from now')}</text>`;
  }
  const grid = (axis, Y, x0, x1) => axis.values.map(v => `<line x1="${x0}" y1="${Y(v).toFixed(1)}" x2="${x1}" y2="${Y(v).toFixed(1)}" stroke="${v === 0 && axis.bottom < 0 ? INK.axis : INK.grid}"/><text x="${x0 - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${INK.muted}">${num(v, axis.digits)}</text>`).join('');
  /* series: [{ name, color, dash, shape, slot, pts: [{x, y}] }]; opts: W, H, unit and digits (for hover), xTitle, label. Each line is named at its
     end, the names nudged apart and tied to their line by a short leader. One value axis from 0 (below 0 too when a value is: differences;
     opts.signed writes the hover values with their sign).
     opts.live (the report on screen): every series in a group of its own (data-s: its slot, for highlighting), a faint copy of the line under
     the line itself, which is clipped (clipPath id opts.id) so a script can draw it up to a year; the hover data then carries the points'
     y positions. opts.events: [{ slot, color, band, marks: [{ x, kind: cut | clearcut | plant }] }]: a lane per scenario above the plot. */
  function labelledLines(series, opts = {}) {
    const live = !!opts.live, ev = live ? (opts.events || []).filter(e => e.band || e.marks.length) : [];
    const W = opts.W || 760, H = (opts.H || 250) + ev.length * 9, mT = 12 + ev.length * 9, mB = 42, xs = [...new Set(series.flatMap(s => s.pts.map(p => p.x)))].sort((a, b) => a - b);
    const ys = series.flatMap(s => s.pts.map(p => p.y)), yAxis = signedAxis(Math.min(0, ...ys), Math.max(0, ...ys)), mL = axisLeft(yAxis, 44) + 4, names = series.map(s => shortName(s.name));
    const mR = Math.min(190, Math.max(...names.map(n => n.length)) * 6.4 + 26), pw = W - mL - mR, ph = H - mT - mB, xmax = Math.max(1, ...xs);
    const X = x => mL + pw * x / xmax, Y = y => mT + ph - ph * (y - yAxis.bottom) / (yAxis.top - yAxis.bottom), slot = (s, k) => s.slot != null ? s.slot : k;
    let g = grid(yAxis, Y, mL, mL + pw) + xAxis(xs, X, mL, pw, ph, mT, H, opts.xTitle);
    ev.forEach((e, j) => {
      const y = 8 + j * 9, col = e.color;
      g += `<g class="ev" data-s="${e.slot}">` + (e.band ? `<rect x="${mL}" y="${y - 3}" width="${pw}" height="6" rx="2" fill="${col}" fill-opacity=".18"/>` : '')
        + e.marks.map(m => { const x = X(m.x) + (m.kind === 'plant' && e.marks.some(o => o.kind !== 'plant' && o.x === m.x) ? 8 : 0); return m.kind === 'plant' ? `<circle cx="${x.toFixed(1)}" cy="${y}" r="2.8" fill="#fff" stroke="${col}" stroke-width="1.6"/>`
          : m.kind === 'clearcut' ? `<rect x="${(x - 3.2).toFixed(1)}" y="${y - 3.2}" width="6.4" height="6.4" fill="${col}"/>` : `<path d="M${(x - 3.8).toFixed(1)},${y - 3.2} L${(x + 3.8).toFixed(1)},${y - 3.2} L${x.toFixed(1)},${y + 3.4}Z" fill="${col}"/>`; }).join('') + '</g>';
    });
    g += `<line class="xh" x1="0" y1="${mT}" x2="0" y2="${mT + ph}" stroke="${INK.muted}" stroke-width="1" visibility="hidden"/>`;
    const ends = series.map(s => s.pts.length ? s.pts[s.pts.length - 1] : null), at = nudge(ends.map(p => p ? Y(p.y) : mT), 14, mT + 4, mT + ph);
    const path = s => `M${s.pts.map(p => X(p.x).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' L')}`;
    const line = s => `<path d="${path(s)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;
    if (live) {
      g += `<clipPath id="${opts.id}"><rect class="cr" x="0" y="0" width="${W}" height="${H}"/></clipPath>`;
      series.forEach((s, k) => { if (!s.pts.length) return;
        g += `<g class="ser" data-s="${slot(s, k)}"><path class="ghost" d="${path(s)}" fill="none" stroke="${s.color}" stroke-width="1.5"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`
          + `<g class="upto" clip-path="url(#${opts.id})">${line(s)}${s.pts.map(p => marker(s.shape, X(p.x), Y(p.y), 3.6, s.color)).join('')}</g></g>`; });
    } else {
      series.forEach(s => { if (s.pts.length) g += line(s); });
      series.forEach(s => { s.pts.forEach(p => { g += marker(s.shape, X(p.x), Y(p.y), 3.6, s.color); }); });
    }
    series.forEach((s, k) => {
      const p = ends[k]; if (!p) return;
      const x0 = X(p.x) + 6, y0 = Y(p.y), lx = mL + pw + 12;
      const t = `<path d="M${x0.toFixed(1)},${y0.toFixed(1)} L${(lx - 4).toFixed(1)},${at[k].toFixed(1)}" stroke="${INK.axis}" fill="none"/>`
        + `<text x="${lx}" y="${(at[k] + 4).toFixed(1)}" font-size="11.5" fill="${INK.text}">${esc(names[k])}</text>`;
      g += live ? `<g class="nm" data-s="${slot(s, k)}">${t}</g>` : t;
    });
    if (live) g += `<line class="yl" x1="0" y1="${mT}" x2="0" y2="${mT + ph}" stroke="${INK.text}" stroke-width="1" visibility="hidden"/><g class="yd"></g>`;
    return `<svg class="hov${live ? ' live' : ''}" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block" data-hover="${hoverData(xs, X, series, opts.digits || 0, opts.unit || '', live ? Y : null, opts.signed)}" role="img" aria-label="${esc(opts.label || '')}">${g}</svg>`;
  }
  /* series: [{ name, color, slot, pts: [{x, y}] }] (the scenarios that have any); bars side by side per time, 2 px apart, at most 24 px wide,
     rounded at the top. Each bar carries class "bar s<slot>": the report's print style lays a texture on it. */
  function groupedBars(series, opts = {}) {
    const W = opts.W || 760, H = opts.H || 230, mT = 12, mB = 42, mR = 12;
    const xs = [...new Set(series.flatMap(s => s.pts.filter(p => p.y > 0).map(p => p.x)).concat(series.flatMap(s => s.pts.map(p => p.x)).filter(x => x > 0)))].sort((a, b) => a - b);
    const yAxis = valueAxis(Math.max(0, ...series.flatMap(s => s.pts.map(p => p.y)))), mL = axisLeft(yAxis, 44) + 4, pw = W - mL - mR, ph = H - mT - mB;
    const band = pw / Math.max(1, xs.length), k = Math.max(1, series.length), bw = Math.max(2, Math.min(24, (band * 0.78 - 2 * (k - 1)) / k)), gw = k * bw + 2 * (k - 1);
    const X = x => mL + band * (xs.indexOf(x) + 0.5), Y = y => mT + ph - ph * y / yAxis.top;
    let g = grid(yAxis, Y, mL, mL + pw);
    g += `<line class="xh" x1="0" y1="${mT}" x2="0" y2="${mT + ph}" stroke="${INK.muted}" stroke-width="1" visibility="hidden"/>`;
    series.forEach((s, j) => s.pts.forEach(p => {
      if (!(p.y > 0) || xs.indexOf(p.x) < 0) return;
      const x = X(p.x) - gw / 2 + j * (bw + 2), y = Y(p.y), h = mT + ph - y, r = Math.min(4, bw / 2, h);
      g += `<path class="bar s${s.slot}" d="M${x.toFixed(1)},${(mT + ph).toFixed(1)} V${(y + r).toFixed(1)} Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)} H${(x + bw - r).toFixed(1)} Q${(x + bw).toFixed(1)},${y.toFixed(1)} ${(x + bw).toFixed(1)},${(y + r).toFixed(1)} V${(mT + ph).toFixed(1)}Z" fill="${s.color}"${opts.live ? ` data-s="${s.slot}" data-x="${p.x}"` : ''}/>`;
    }));
    g += xAxis(xs, X, mL, pw, ph, mT, H, opts.xTitle, band);
    if (opts.live) g += `<line class="yl" x1="0" y1="${mT}" x2="0" y2="${mT + ph}" stroke="${INK.text}" stroke-width="1" visibility="hidden"/>`;
    return `<svg class="hov${opts.live ? ' live' : ''}" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block" data-hover="${hoverData(xs, X, series, opts.digits || 0, opts.unit || '')}" role="img" aria-label="${esc(opts.label || '')}">${g}</svg>`;
  }
  /* a small line of one measure over time (a scenario card on screen): no axes, the end marked, the area under it lightly filled */
  function spark(pts, color, opts = {}) {
    const W = opts.W || 120, H = opts.H || 30, p = 3, xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    if (pts.length < 2) return '';
    const x0 = Math.min(...xs), x1 = Math.max(...xs), lo = Math.min(0, ...ys), hi = Math.max(...ys, lo + 1e-9);
    const X = x => p + (W - 2 * p) * (x - x0) / Math.max(1e-9, x1 - x0), Y = y => H - p - (H - 2 * p) * (y - lo) / (hi - lo), d = pts.map(q => X(q.x).toFixed(1) + ',' + Y(q.y).toFixed(1)).join(' L');
    const z = pts[pts.length - 1];
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><path d="M${X(x0).toFixed(1)},${Y(lo).toFixed(1)} L${d} L${X(x1).toFixed(1)},${Y(lo).toFixed(1)}Z" fill="${color}" fill-opacity=".1"/>`
      + `<path d="M${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${X(z.x).toFixed(1)}" cy="${Y(z.y).toFixed(1)}" r="2.6" fill="${color}"/></svg>`;
  }
  return { PALETTE, PALETTE_LIGHT, RAMPS, ramp, rampCss, ticks, valueAxis, axisLeft, perAcre, speciesColors, dbhClasses, dbhMax, speciesDbh, speciesLegend, lines, linesLegend, num, esc,
           nudge, marker, signedAxis, spark, seriesKey, labelledLines, groupedBars };
})();
if (typeof module !== 'undefined') module.exports = Charts;      // for the node test
