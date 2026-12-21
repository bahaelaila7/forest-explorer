'use strict';
/* The downloadable report of a scenario comparison: one self-contained HTML file.

   The map in it is drawn here, not copied from the screen: for every scenario and every cycle one frame = the basemap tiles of the AOI's
   extent, the projected state on top (the stand polygons coloured by value, or the server's pixel image), the AOI outline, the time and the
   colour scale. The frames are embedded as JPEGs and played by a small script in the report (play / pause, a slider, one tab per scenario);
   on paper the first and the last frame of each scenario are printed instead. So the picture does not depend on what the map on screen
   happened to show, on the side panels covering it, or on reading the WebGL canvas.

   The report opens with what happened (sentences and figures worked out in report_text.js), then the plans, the charts, the table, the map, the
   stand structure and how the runs were made. It is made for white paper as much as for the screen: its own scenario colours (ReportText.COLORS,
   not the page's chips, which are made for the dark panel), each scenario also told by a dash and a marker shape, Letter pages that cut no chart.

   Reads the app's state (app.js): aoiParts, aoiStandIds, cmpS(), planSummary, activeMetrics, cmpLabel, lastAoi, aoiCountText, aoiStandAge,
   sourceInfo, BASEMAPS, curBasemap, SIM_MAP_META, PanUI; and Messages, Plan, MapTools, ReportText. */
const ReportUI = (() => {
  const FRAME_W = 880, FRAME_H = 520, MAX_TILES = 48, TILE_TIMEOUT_MS = 9000;
  const METRIC_ORDER = ['ba_ac', 'volume', 'carbon_live_ag', 'carbon_total', 'removed_volume'];      // the stand first, then what was taken from it
  const esc = t => Charts.esc(t);

  /* ---- the frame's extent, in Web-Mercator world units (0..1 both ways) ---- */
  const worldX = lon => (lon + 180) / 360;
  const worldY = lat => { const s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  const ringsOf = geom => (geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : []).flat();
  /* the AOI's bounding box with a margin, widened to the frame's shape -> { x0, y0, scale } (scale: pixels per world unit) */
  function viewOf(parts, margin = 0.18) {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    parts.forEach(g => ringsOf(g).forEach(ring => ring.forEach(([lon, lat]) => {
      const x = worldX(lon), y = worldY(lat); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); })));
    if (x1 <= x0 || y1 <= y0) return null;
    const scale = Math.min(FRAME_W / ((x1 - x0) * (1 + 2 * margin)), FRAME_H / ((y1 - y0) * (1 + 2 * margin)));
    return { x0: (x0 + x1) / 2 - FRAME_W / scale / 2, y0: (y0 + y1) / 2 - FRAME_H / scale / 2, scale };
  }
  const px = (view, lon, lat) => [(worldX(lon) - view.x0) * view.scale, (worldY(lat) - view.y0) * view.scale];

  function loadImage(url, crossOrigin) {
    return new Promise((resolve, reject) => {
      const im = new Image(), timer = setTimeout(() => reject(new Error('timeout ' + url)), TILE_TIMEOUT_MS);
      if (crossOrigin) im.crossOrigin = 'anonymous';               // without it the frame could not be exported
      im.onload = () => { clearTimeout(timer); resolve(im); };
      im.onerror = () => { clearTimeout(timer); reject(new Error('not loaded ' + url)); };
      im.src = url;
    });
  }
  /* the basemap of the view on a canvas -> { canvas, ok }: ok false when no tile could be used (offline, blocked, not exportable) */
  async function basemap(view) {
    const canvas = document.createElement('canvas'); canvas.width = FRAME_W; canvas.height = FRAME_H;
    const g = canvas.getContext('2d'), base = BASEMAPS[curBasemap] || BASEMAPS.satellite;
    const ground = () => { g.fillStyle = '#dde3de'; g.fillRect(0, 0, FRAME_W, FRAME_H); };
    ground();
    let z = Math.min(base.maxzoom, Math.max(0, Math.ceil(Math.log2(view.scale / 256))));           // tiles drawn at 128 to 256 px
    const span = zz => { const n = 2 ** zz; return [Math.floor(view.x0 * n), Math.floor((view.x0 + FRAME_W / view.scale) * n), Math.floor(view.y0 * n), Math.floor((view.y0 + FRAME_H / view.scale) * n), n]; };
    while (z > 0 && (span(z)[1] - span(z)[0] + 1) * (span(z)[3] - span(z)[2] + 1) > MAX_TILES) z--;
    const [tx0, tx1, ty0, ty1, n] = span(z), jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      if (ty < 0 || ty >= n) continue;
      const url = base.tiles[0].replace('{z}', z).replace('{x}', ((tx % n) + n) % n).replace('{y}', ty);
      jobs.push(loadImage(url, true).then(im => ({ im, tx, ty })));
    }
    const tiles = (await Promise.allSettled(jobs)).filter(r => r.status === 'fulfilled').map(r => r.value), size = view.scale / n;
    tiles.forEach(({ im, tx, ty }) => g.drawImage(im, Math.floor((tx / n - view.x0) * view.scale), Math.floor((ty / n - view.y0) * view.scale), Math.ceil(size) + 1, Math.ceil(size) + 1));
    try { g.getImageData(0, 0, 1, 1); } catch (err) { ground(); return { canvas, ok: false }; }      // a tile without CORS: start again on plain ground
    return { canvas, ok: tiles.length > 0 };
  }

  function tracePolygons(g, view, geoms) {
    g.beginPath();
    geoms.forEach(geom => ringsOf(geom).forEach(ring => { ring.forEach(([lon, lat], i) => { const [x, y] = px(view, lon, lat); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); }));
  }
  function labelBox(g, text, x, y, align = 'left') {
    g.font = '600 15px system-ui, sans-serif';
    const w = g.measureText(text).width + 18, left = align === 'right' ? x - w : x;
    g.fillStyle = 'rgba(12,20,16,.78)'; g.fillRect(left, y, w, 28);
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, left + 9, y + 14);
  }
  function scaleBox(g, cmap, domain, units) {
    const x = 12, y = FRAME_H - 52, w = 190;
    g.fillStyle = 'rgba(12,20,16,.78)'; g.fillRect(x, y, w + 20, 40);
    const grad = g.createLinearGradient(x + 10, 0, x + 10 + w, 0), stops = Charts.RAMPS[cmap] || Charts.RAMPS.viridis;
    stops.forEach((c, i) => grad.addColorStop(i / (stops.length - 1), c));
    g.fillStyle = grad; g.fillRect(x + 10, y + 7, w, 10);
    g.fillStyle = '#fff'; g.font = '11px system-ui, sans-serif'; g.textBaseline = 'alphabetic';
    g.textAlign = 'left'; g.fillText(Charts.num(domain[0]), x + 10, y + 32);
    g.textAlign = 'right'; g.fillText(Charts.num(domain[1]), x + 10 + w, y + 32);
    g.textAlign = 'center'; g.fillText(units, x + 10 + w / 2, y + 32); g.textAlign = 'left';
  }

  /* the metric a scenario's map can show: the one chosen on screen if the run has it, else the first it has */
  function mapMetric(result) {
    const chosen = el('simMapMetric') ? el('simMapMetric').value : 'carbon', domains = result.domains || {};
    return domains[chosen] ? chosen : Object.keys(domains)[0] || null;
  }
  /* one scenario's frames -> { metric, units, frames: [{ when, src }] } */
  async function framesOf(scenario, view, base, sharedDomain, onFrame) {
    const r = scenario.result, metric = mapMetric(r), meta = SIM_MAP_META[metric] || SIM_MAP_META.carbon;
    const n = Math.max(1, r.ncycles || (r.cycles || []).length), period = r.period || scenario.plan.period, frames = [];
    const domain = (r.stands && sharedDomain[metric]) || (r.domains || {})[metric] || [0, 1], spanOf = domain[1] > domain[0] ? domain[1] - domain[0] : 1;
    const byStand = new Map((r.stands || []).map(s => [s.id, s]));
    let missing = 0;                                               // cycles whose pixel image the server no longer has
    for (let cycle = 0; cycle < n; cycle++) {
      const canvas = document.createElement('canvas'); canvas.width = FRAME_W; canvas.height = FRAME_H;
      const g = canvas.getContext('2d');
      g.drawImage(base.canvas, 0, 0);
      if (r.stands && metric) {                                      // the stand polygons, coloured by their value at this cycle
        aoiParts.forEach((geom, i) => {
          const stand = byStand.get(unitId(i)), values = stand && stand.map && stand.map[metric], v = values ? values[cycle] : null;
          tracePolygons(g, view, [geom]);
          g.globalAlpha = 0.86; g.fillStyle = v == null ? '#7a7a7a' : Charts.ramp(meta.cmap, (v - domain[0]) / spanOf); g.fill('evenodd');
          g.globalAlpha = 1; g.strokeStyle = '#111'; g.lineWidth = 1; g.stroke();
        });
      } else if (r.image && metric) {                                // the server's pixel image of this cycle, between its corners
        try {
          const im = await loadImage(`/simimage/${r.image.token}/${metric}/${cycle}.png`, false), c = r.image.corners;
          const [xa, ya] = px(view, c[0][0], c[0][1]), [xb, yb] = px(view, c[2][0], c[2][1]);
          g.imageSmoothingEnabled = false; g.globalAlpha = 0.9; g.drawImage(im, xa, ya, xb - xa, yb - ya); g.globalAlpha = 1; g.imageSmoothingEnabled = true;
        } catch (err) { missing++; console.warn('report: projected image not available', err); }
      }
      tracePolygons(g, view, aoiParts);
      g.strokeStyle = r.stands ? 'rgba(255,255,255,.9)' : '#4ade80'; g.lineWidth = r.stands ? 1.2 : 2.2; g.stroke();
      const when = cycle === 0 ? 'today' : `+${cycle * period} yr`;
      labelBox(g, when, 12, 12);
      if (metric) scaleBox(g, meta.cmap, domain, `${metric} · ${meta.units}`);
      g.font = '10px system-ui, sans-serif'; g.textBaseline = 'alphabetic';
      const credit = base.ok ? (BASEMAPS[curBasemap] || {}).attribution || '' : 'basemap not available';
      g.fillStyle = 'rgba(12,20,16,.6)'; g.fillRect(FRAME_W - g.measureText(credit).width - 14, FRAME_H - 18, g.measureText(credit).width + 14, 18);
      g.fillStyle = '#e5e7eb'; g.fillText(credit, FRAME_W - g.measureText(credit).width - 7, FRAME_H - 5);
      frames.push({ when, src: canvas.toDataURL('image/jpeg', 0.8) });
      onFrame();
      await new Promise(done => setTimeout(done));                   // let the page breathe between frames
    }
    return { metric, units: meta.units, frames, missing };
  }
  /* every scenario's frames -> [{ name, color, metric, units, frames }], and whether the basemap could be drawn */
  async function allFrames(scenarios) {
    const view = viewOf(aoiParts); if (!view) return { players: [], basemapOk: false };
    setStatus('report: loading the background of the area…');
    const base = await basemap(view), sharedDomain = {};
    scenarios.forEach(s => { const m = mapMetric(s.result), d = s.result.stands && (s.result.domains || {})[m];      // stands: one colour scale over the scenarios
      if (d) sharedDomain[m] = sharedDomain[m] ? [Math.min(sharedDomain[m][0], d[0]), Math.max(sharedDomain[m][1], d[1])] : d.slice(); });
    const total = scenarios.reduce((a, s) => a + Math.max(1, s.result.ncycles || 1), 0); let done = 0;
    const players = [];
    for (let i = 0; i < scenarios.length; i++) {
      const f = await framesOf(scenarios[i], view, base, sharedDomain, () => setStatus(`report: drawing the map, frame ${++done} of ${total}…`));
      players.push({ name: scenarios[i].name, color: scenColor(i), ...f });
    }
    return { players, basemapOk: base.ok };
  }

  /* ---- the report's parts, in their order: the area, at a glance, not done as asked, the plans, over time, where each ends, the area through
     time, stand structure, harvest scheduling, how the runs were made ---- */
  const T = ReportText, colorOf = i => T.color(i), num = T.num;
  const swatch = i => `<i class="sw" style="background:${colorOf(i)}"></i>`;
  const named = (s, i) => `<span class="who">${swatch(i)}${esc(s.name)}</span>`;
  const acresOf = r => r.sim_acres != null ? r.sim_acres : r.acres;
  /* a large total in few characters: 12,345 / 1.2 million */
  const big = n => Math.abs(n) >= 1e6 ? `${num(n / 1e6, 1)} million` : num(n);
  /* a run's notes in the page's words (messages.js), as the report says them (no "details" here: ReportText.noteText) */
  const notesOf = s => { const g = Messages.group((s.result && s.result.warnings) || []), n = s.result && s.result.nstands;
    Object.keys(g).forEach(k => { g[k] = g[k].map(r => ({ ...r, text: T.noteText(r.text, n) })); }); return g; };
  const problemsOf = s => notesOf(s).problem;
  /* a species code's name: FIA's common name, else the page's (pan.js spName: the parameter sets' pooled keys, "other hardwoods, pooled").
     spName names pooled keys only while a Pan engine is chosen on the page; a report made with an FVS scenario chosen names them by the same rules here */
  const pooledName = c => /^_GRP_\d+/.test(c) ? `species group ${c.match(/\d+/)[0]}, pooled` : /^_S/.test(c) ? 'other softwoods, pooled' : /^_H/.test(c) ? 'other hardwoods, pooled' : '';
  const speciesName = code => (typeof SPECIES_NAMES !== 'undefined' && SPECIES_NAMES[code]) || (typeof PanUI !== 'undefined' && PanUI.spName ? PanUI.spName(code) : '') || pooledName(String(code));

  /* the area in one line: county, acres, stands, stand age, leading species, data source */
  function areaLine(scenarios) {
    const bits = [];
    try {
      let w = 180, s = 90, e = -180, n = -90;
      aoiParts.forEach(g => ringsOf(g).forEach(ring => ring.forEach(([x, y]) => { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); })));
      const c = (typeof MapTools !== 'undefined' && MapTools.countyAt && e >= w) ? MapTools.countyAt((w + e) / 2, (s + n) / 2) : undefined;
      if (c) bits.push((c.exact ? '' : 'about ') + c.label);
    } catch (err) { /* no county: left out */ }
    const r0 = scenarios[0].result, acres = (lastAoi && lastAoi.acres) || r0.acres;
    if (acres) bits.push(`${num(acres)} acres`);
    if (typeof aoiCountText === 'function' && aoiParts.length) bits.push(aoiCountText());
    const age = typeof aoiStandAge === 'function' ? aoiStandAge() : null;
    if (age) bits.push(`stand age ${num(age.lo)} to ${num(age.hi)} years (mean ${num(age.mean)})`);
    const cells = (lastAoi && lastAoi.cells && lastAoi.cells.length) ? lastAoi.cells : (r0.dist || [])[0] || [], by = {}, name = {};
    cells.forEach(c => { by[c.symbol] = (by[c.symbol] || 0) + (+c.ba || 0); name[c.symbol] = c.common || name[c.symbol] || ''; });
    const all = Object.values(by).reduce((a, b) => a + b, 0), top = Object.keys(by).sort((a, b) => by[b] - by[a])[0];
    const common = top && (name[top] || speciesName(top));
    if (top && all > 0) bits.push(`mostly ${common ? common[0].toLowerCase() + common.slice(1) : top} (${Math.round(100 * by[top] / all)} % of the basal area)`);
    const src = [...new Set(scenarios.map(s => s.vegName).filter(Boolean))];
    const source = src.length ? src.join(', ') : (typeof sourceInfo === 'function' ? sourceInfo().name || '' : '');
    if (source) bits.push(`vegetation from ${source}`);
    return bits.join(' · ');
  }

  /* at a glance: the sentences, then one row of figures per scenario (the end, its change from today, per acre under the area's totals) */
  function glanceHTML(scenarios) {
    const said = T.glance(scenarios, s => problemsOf(s).length), f = T.figures(scenarios);
    const cell = (k, x, unit, digits) => {
      const m = x[k], per = k === 'ba' ? '' : x.acres > 0 ? `<div class="per">${num(m.end / x.acres, 1)} ${unit}/ac</div>` : '';
      const ch = T.change(m.change);
      return `<td class="fig" data-fig="${k}"><div class="v">${k === 'ba' ? num(m.end, digits) : big(m.end)} <small>${unit}</small></div>`
        + `<div class="d">${ch ? (ch === 'about the same' ? 'about the same as today' : ch + ' from today') : ''}</div>${per}</td>`;
    };
    const rows = f.map((x, i) => `<tr class="figrow"><th scope="row">${named(scenarios[i], i)}</th>${cell('ba', x, 'ft²/ac', 1)}${cell('carbon', x, 't', 0)}${cell('volume', x, 'ft³', 0)}`
      + `<td class="fig" data-fig="removed">${x.removed > 0 ? `<div class="v">${big(x.removed)} <small>ft³</small></div><div class="d">in all</div>${x.acres > 0 ? `<div class="per">${num(x.removed / x.acres, 1)} ft³/ac</div>` : ''}` : '<div class="v none">none</div>'}</td></tr>`).join('');
    const years = [...new Set(f.map(x => x.years))];
    return `<section id="glance"><h2>At a glance</h2>
      <ul class="said">${said.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      <table class="figs"><thead><tr><th></th><th>Basal area</th><th>Carbon</th><th>Standing volume</th><th>Volume removed</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="muted">At the end of the run (${years.map(y => '+' + num(y) + ' yr').join(', ')}). Carbon and volume are totals over the simulated acres, with the amount per acre below; basal area is per acre.</p></section>`;
  }

  /* not done as asked: only when a run has such notes; a note several runs share is said once, with the runs it concerns */
  function notDoneHTML(scenarios) {
    const notes = new Map();
    scenarios.forEach((s, i) => problemsOf(s).forEach(r => { if (!notes.has(r.text)) notes.set(r.text, []); if (!notes.get(r.text).includes(i)) notes.get(r.text).push(i); }));
    if (!notes.size) return '';
    return `<section id="notdone" class="note"><h2><span class="mark" aria-hidden="true">!</span> Not done as asked</h2>
      <ul>${[...notes].map(([text, runs]) => `<li><div class="runs">${runs.map(i => named(scenarios[i], i)).join('')}</div><div class="text">${esc(text)}</div></li>`).join('')}</ul></section>`;
  }

  /* the plans: a card each, with the plan on its time line */
  function timelineSVG(plan, i) {
    const m = T.planMarks(plan), W = 340, H = 50, x0 = 14, x1 = W - 16, y = 34, X = c => x0 + (x1 - x0) * c / Math.max(1, m.cycles), col = colorOf(i);
    let g = '';
    if (m.band) g += `<rect x="${x0}" y="${y - 16}" width="${x1 - x0}" height="12" rx="2" fill="${col}" fill-opacity="0.16" stroke="${col}" stroke-opacity="0.5"/><text x="${(x0 + x1) / 2}" y="${y - 7}" text-anchor="middle" font-size="9.5" fill="#191919">cut as usual, every period</text>`;
    g += `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="#9a9a9a"/>`;
    const labels = Array.from({ length: m.cycles + 1 }, (_, c) => c === 0 ? 'today' : '+' + c * m.period);
    for (let c = 0; c <= m.cycles; c++) g += `<line x1="${X(c).toFixed(1)}" y1="${y - 2}" x2="${X(c).toFixed(1)}" y2="${y + 3}" stroke="#9a9a9a"/>`;
    Charts.ticks(labels, (x1 - x0) / Math.max(1, m.cycles)).forEach(c => { g += `<text x="${X(c).toFixed(1)}" y="${y + 14}" text-anchor="middle" font-size="9.5" fill="#5f6368">${labels[c]}</text>`; });
    const stack = {};
    m.marks.forEach(k => {
      const n = stack[k.cycle] = (stack[k.cycle] || 0) + 1, cx = X(k.cycle), cy = y - 7 - (n - 1) * 11;
      g += k.kind === 'plant' ? `<circle cx="${cx.toFixed(1)}" cy="${cy}" r="3.6" fill="#fff" stroke="${col}" stroke-width="2"/>`
        : k.kind === 'clearcut' ? `<rect x="${(cx - 4).toFixed(1)}" y="${cy - 4}" width="8" height="8" fill="${col}"/>`
        : `<path d="M${(cx - 4.5).toFixed(1)},${cy - 4} L${(cx + 4.5).toFixed(1)},${cy - 4} L${cx.toFixed(1)},${cy + 4}Z" fill="${col}"/>`;
    });
    return `<svg class="tl" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block" role="img" aria-label="time line of the plan">${g}</svg>`;
  }
  const TL_KEY = `<div class="tlkey"><span><svg viewBox="0 0 10 10" width="10" height="10"><path d="M0.5,1 L9.5,1 L5,9Z" fill="#5f6368"/></svg> cut</span>
    <span><svg viewBox="0 0 10 10" width="10" height="10"><rect x="1" y="1" width="8" height="8" fill="#5f6368"/></svg> clearcut</span>
    <span><svg viewBox="0 0 10 10" width="10" height="10"><circle cx="5" cy="5" r="3.6" fill="#fff" stroke="#5f6368" stroke-width="2"/></svg> plant</span>
    <span><svg viewBox="0 0 18 10" width="18" height="10"><rect x="0.5" y="1" width="17" height="8" rx="2" fill="#5f6368" fill-opacity=".16" stroke="#5f6368" stroke-opacity=".5"/></svg> cut as usual</span></div>`;
  function vegetation(s) {
    return (s.veg === 'stands-ae') ? 'delineated stands, stand tables of the AlphaEarth-anchored vegetation map, simulated per stand'
      : (s.veg === 'stands-gen') ? 'delineated stands, generated vegetation, simulated per stand'
      : (s.veg === 'stands-mixed') ? `${s.vegName || 'the data source'}; stands and drawn patches together, each polygon simulated on its own (a stand of that source with its own stand table, any other polygon read from the source)`
      : (s.veg === 'stands' || (s.result && s.result.stands)) ? `delineated stands read from ${s.vegName || 'the data source'}, simulated per stand` : `${s.vegName || 'TreeMap 2022 pixels'}`;
  }
  function plansHTML(scenarios) {
    const cards = scenarios.map((s, i) => {
      const m = T.planMarks(s.plan);
      return `<div class="card plan"><div class="head">${named(s, i)}<span class="span">${m.cycles} periods of ${m.period} years</span></div>
        <div class="what">${m.none ? 'No action: the stands only grow.' : esc(planSummary(s.plan))}</div>
        ${timelineSVG(s.plan, i)}
        <div class="muted">${esc(PanUI.scenMeta(s))} · vegetation: ${esc(vegetation(s))}</div></div>`;
    }).join('');
    return `<section id="plans"><h2>${scenarios.length === 1 ? 'The plan' : 'The plans'}</h2><div class="cards">${cards}</div>${TL_KEY}</section>`;
  }

  /* over time: a chart per measure, each line named at its end; removed volume as bars per period */
  const UNIT = { ba_ac: 'ft²/ac', volume: 'ft³', carbon_live_ag: 't', carbon_total: 't', removed_volume: 'ft³' };
  const DIGITS = { ba_ac: 1, volume: 0, carbon_live_ag: 0, carbon_total: 0, removed_volume: 0 };
  function overTimeHTML(scenarios) {
    const shown = METRIC_ORDER.filter(m => activeMetrics().includes(m));
    if (!shown.length) return '';
    const series = m => scenarios.map((s, i) => ({ name: s.name, color: colorOf(i), dash: T.dash(i), shape: T.shape(i), slot: i, pts: (s.result.cycles || []).map(c => ({ x: c.elapsed, y: +c[m] || 0 })) }));
    const legend = scenarios.length < 2 ? '' : `<div class="legend">${series(shown[0]).map(s => `<span>${Charts.seriesKey(s)}${esc(s.name)}</span>`).join('')}</div>`;
    const charts = shown.map(m => {
      const opts = { W: 760, unit: UNIT[m], digits: DIGITS[m], label: cmpLabel(m) };
      if (m === 'removed_volume') {
        const sr = series(m).filter(s => s.pts.some(p => p.y > 0));
        return `<figure class="chart"><figcaption>${esc(cmpLabel(m))}, in each period</figcaption>${sr.length < scenarios.length || sr.length > 1 ? `<div class="legend small">${sr.map(s => `<span><svg class="key" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect class="bar s${s.slot}" width="12" height="12" rx="2" fill="${s.color}"/></svg>${esc(s.name)}</span>`).join('')}</div>` : ''}${Charts.groupedBars(sr, { ...opts, H: 220 })}</figure>`;
      }
      return `<figure class="chart"><figcaption>${esc(cmpLabel(m))}</figcaption>${Charts.labelledLines(series(m), { ...opts, H: 240 })}</figure>`;
    }).join('');
    return `<section id="overtime"><h2>Over time</h2>
      <p class="muted">Carbon and volume are totals over the simulated acres; basal area is per acre. Every number is also in the tables at the end.<span class="screen"> Point at a chart to read its values.</span></p>
      ${legend}${charts}</section>`;
  }

  /* where each scenario ends: the report's own table, differences from the first in columns of their own */
  function endsHTML(scenarios) {
    const f = T.figures(scenarios), one = scenarios.length === 1, F = f[0];
    const diff = (x, k, i) => one ? '' : `<td class="num d">${i === 0 ? '<span class="muted">first</span>' : esc(T.change(T.rel(x[k].end, F[k].end)) || '–')}</td>`;
    const top = (t, u) => one ? `<th class="num">${t}<br><small>${u}</small></th>` : `<th class="num grp" colspan="2">${t} <small>${u}</small></th>`;
    const sub = one ? '' : `<tr class="sub">${'<th class="num">at the end</th><th class="num d">vs first</th>'.repeat(3)}</tr>`;
    const rows = f.map((x, i) => `<tr><th scope="row">${named(scenarios[i], i)}</th>
      <td class="num">${num(x.ba.end, 1)}</td>${diff(x, 'ba', i)}<td class="num">${num(x.carbon.end)}</td>${diff(x, 'carbon', i)}
      <td class="num">${num(x.volume.end)}</td>${diff(x, 'volume', i)}<td class="num">${num(x.removed)}</td><td class="num">${num(x.acres)}</td></tr>`).join('');
    return `<section id="ends"><h2>${one ? 'Where the scenario ends' : 'Where each scenario ends'}</h2>
      <table class="ends"><thead><tr><th${one ? '' : ' rowspan="2"'}>Scenario</th>${top('Basal area', 'ft²/ac')}${top('Carbon', 't')}${top('Standing volume', 'ft³')}${one ? top('Removed in all', 'ft³') + top('Acres', 'simulated')
        : '<th class="num" rowspan="2">Removed<br><small>in all, ft³</small></th><th class="num" rowspan="2">Acres<br><small>simulated</small></th>'}</tr>${sub}</thead>
      <tbody>${rows}</tbody></table>
      ${one ? '' : `<p class="muted">At each scenario’s last period. “vs first” is the difference from “${esc(scenarios[0].name)}”; under 2 % it reads “about the same”.</p>`}</section>`;
  }

  /* the player: tabs (scenarios), the frame, play / slider / speed; for print, the first and last frame of every scenario */
  function playerHTML(players, basemapOk) {
    if (!players.length || !players.some(p => p.frames.length)) return '';
    const tabs = players.length < 2 ? '' : players.map((p, i) => `<button type="button" class="tab" data-i="${i}"><i class="sw" style="background:${p.color}"></i>${esc(p.name)}</button>`).join('');   // one scenario: nothing to switch
    return `<section id="map"><h2>The area through time</h2>
      <div class="player" id="player">
        <div class="tabs" role="tablist" aria-label="Scenario">${tabs}</div>
        <img id="plFrame" alt="Projected map of the area of interest">
        <div class="ctl">
          <button type="button" id="plPlay" aria-label="Play">▶ Play</button>
          <input type="range" id="plPos" min="0" value="0" step="1" aria-label="Time">
          <output id="plWhen" for="plPos"></output>
          <label for="plSpeed">speed</label><select id="plSpeed"><option value="1500">slow</option><option value="850" selected>normal</option><option value="400">fast</option></select>
        </div>
        <div class="stills" id="plStills"></div>
        <div class="muted" id="plNote">${basemapOk ? '' : 'The basemap imagery could not be loaded when this report was made: the projected state is drawn on plain ground. '}${
          players.filter(p => p.missing).map(p => `${esc(p.name)}: the projected map of ${p.missing} of ${p.frames.length} cycles was no longer held by the server (run the scenario again to have it). `).join('')}</div>
      </div>
      <script>(function () {
        var P = ${JSON.stringify(players.map(p => ({ name: p.name, metric: p.metric, units: p.units, frames: p.frames }))).replace(/</g, '\\u003c')};
        var safe = function (t) { var d = document.createElement('span'); d.textContent = t; return d.innerHTML; };
        var $ = function (id) { return document.getElementById(id); }, cur = 0, pos = 0, timer = null;
        function show() {
          var f = P[cur].frames[pos]; $('plFrame').src = f.src; $('plPos').max = P[cur].frames.length - 1; $('plPos').value = pos;
          $('plWhen').textContent = f.when + ' · ' + P[cur].name;
          [].forEach.call(document.querySelectorAll('#player .tab'), function (b, i) { b.classList.toggle('on', i === cur); b.setAttribute('aria-selected', i === cur); });
        }
        function stop() { clearInterval(timer); timer = null; $('plPlay').textContent = '▶ Play'; }
        function play() {
          if (pos >= P[cur].frames.length - 1) pos = 0;
          $('plPlay').textContent = '❚❚ Pause'; show();
          timer = setInterval(function () { if (pos >= P[cur].frames.length - 1) { stop(); return; } pos++; show(); }, +$('plSpeed').value);
        }
        $('plPlay').onclick = function () { if (timer) stop(); else play(); };
        $('plPos').oninput = function (e) { stop(); pos = +e.target.value; show(); };
        $('plSpeed').onchange = function () { if (timer) { stop(); play(); } };
        [].forEach.call(document.querySelectorAll('#player .tab'), function (b) { b.onclick = function () { cur = +b.dataset.i; pos = Math.min(pos, P[cur].frames.length - 1); show(); }; });
        $('plStills').innerHTML = P.map(function (p) { var a = p.frames[0], z = p.frames[p.frames.length - 1];
          return '<figure><img src="' + a.src + '" alt=""><figcaption>' + safe(p.name) + ' · ' + a.when + '</figcaption></figure>'
            + (p.frames.length > 1 ? '<figure><img src="' + z.src + '" alt=""><figcaption>' + safe(p.name) + ' · ' + z.when + '</figcaption></figure>' : ''); }).join('');
        show();
      })();<\/script></section>`;
  }

  /* stand structure: one row per scenario, time running left to right (today, halfway, the end), every panel on the same species colours,
     diameter axis and basal-area scale, so rows and columns can be compared by eye; under each scenario's name, the species that gained and lost most */
  function structureHTML(scenarios) {
    const rows = scenarios.map((s, i) => {
      const dist = s.result.dist; if (!dist || !dist.length) return null;
      const last = dist.length - 1, cycles = [...new Set([0, Math.round(last / 2), last])], period = s.result.period || s.plan.period, acres = acresOf(s.result);
      return { s, i, said: T.speciesChange(dist, acres, period, speciesName), panels: cycles.map(c => ({ when: c === 0 ? 'today' : `+${c * period} yr`, cells: Charts.perAcre(dist[c], acres) })) };      // (the run's cells are totals over its acres)
    }).filter(Boolean);
    if (!rows.length) return '';
    const lists = rows.flatMap(r => r.panels.map(p => p.cells)), species = Charts.speciesColors(lists, 'light'), axis = Charts.dbhClasses(lists);
    species.order.forEach(c => { if (!species.name[c]) species.name[c] = speciesName(c); });
    const ymax = Math.max(1e-9, ...lists.map(cells => Charts.dbhMax(cells, species.order)));
    const columns = Math.max(...rows.map(r => r.panels.length));
    const body = rows.map(r => `<div class="srow"><div class="rowhead">${named(r.s, r.i)}</div>${r.said ? `<p class="said1">${esc(r.said)}</p>` : ''}
      <div class="structure" style="--cols:${columns}">${r.panels.map(p => `<figure class="chart small"><figcaption>${esc(p.when)}</figcaption>${Charts.speciesDbh(p.cells, { W: 300, H: 200, theme: 'light', species, axis, ymax })}</figure>`).join('')}</div></div>`).join('');
    return `<section id="structure"><h2>Stand structure through time</h2>
      <p class="muted">Basal area (ft²/ac) by diameter class and species. Each row is a scenario; time runs left to right. All panels share one scale.</p>
      <div class="legend">${Charts.speciesLegend(species, 'light')}</div>${body}</section>`;
  }
  function harvestHTML(scenarios) {
    return scenarios.map((s, i) => {
      const b = s.result && s.result.bau;
      const bau = b ? `<div class="block"><h3>${named(s, i)}</h3><div>${PanUI.bauHTML(b)}</div></div>` : '';
      const p = s.result && s.result.ppe; if (!p) return bau;
      const rows = (p.cycles || []).map(c => `<tr><td>+${c.elapsed} yr</td><td class="num">${c.ncut}/${c.nstands}</td><td class="num">${num(c.resource)}</td><td class="num">${num(c.target)}</td><td class="num">${Math.round(c.pct_of_target)} %</td></tr>`).join('');
      const c = (Plan.fromAny(s.plan).actions || []).find(x => x.kind === 'harvest' && x.stands.rank === 'budget'), a = c ? c.stands.budget : {};
      return bau + `<div class="block"><h3>${named(s, i)} — harvest budget across stands (FVSjl)</h3>
        <p class="muted">${esc(p.variant)} · ${p.nplots} stands${p.nexcluded ? ` · ${p.nexcluded} excluded (other variant)` : ''} · target <code>${esc(a.target_expr || '')}</code> · priority <code>${esc(a.priority_expr || '')}</code> · credit <code>${esc(a.credit_expr || '')}</code></p>
        <table><thead><tr><th>when</th><th class="num">stands cut</th><th class="num">resource</th><th class="num">target</th><th class="num">of target</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }).filter(Boolean).join('');
  }

  /* how the runs were made: engines, parameter sets, vegetation, the notes, and the numbers behind every chart */
  const KEEP_ROWS = 16;
  function methodsHTML(scenarios) {
    const engines = [...new Set(scenarios.map(s => s.engine || 'fvs'))], shown = METRIC_ORDER.filter(m => activeMetrics().includes(m));
    const groups = scenarios.map(notesOf), say = (h, l) => l.length ? `<p><b>${h}.</b> ${l.map(r => esc(r.text)).join(' ')}</p>` : '';
    const shared = k => scenarios.length < 2 ? [] : groups[0][k].filter(r => groups.every(g => g[k].some(x => x.text === r.text))), common = { data: shared('data'), method: shared('method') };
    const own = (g, k) => g[k].filter(r => !common[k].some(x => x.text === r.text));
    const per = scenarios.map((s, i) => {
      const g = { data: own(groups[i], 'data'), method: own(groups[i], 'method') };
      const head = `<tr>${['Years', ...shown.map(m => cmpLabel(m))].map((h, k) => `<th${k ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr>`;
      const tr = (s.result.cycles || []).map(c => `<tr><td>${c.elapsed === 0 ? 'today' : '+' + num(c.elapsed)}</td>${shown.map(m => `<td class="num">${num(+c[m] || 0, DIGITS[m])}</td>`).join('')}</tr>`);
      // on paper: a table of up to 16 rows stays whole; a longer one keeps its first and last three rows together (no row alone on a page)
      const keep = tr.length <= KEEP_ROWS, body = keep ? `<tbody>${tr.join('')}</tbody>`
        : `<tbody class="keep">${tr.slice(0, 3).join('')}</tbody><tbody>${tr.slice(3, -3).join('')}</tbody><tbody class="keep">${tr.slice(-3).join('')}</tbody>`;
      return `<div class="run${keep ? ' short' : ''}"><h3>${named(s, i)}</h3>
        <p>${esc(planSummary(s.plan))} · ${s.plan.cycles} periods of ${s.plan.period} years.<br>${esc(PanUI.scenMeta(s))} · vegetation: ${esc(vegetation(s))}.</p>
        ${say('Data filled in', g.data)}${say('Model and method', g.method)}
        <table class="numbers${keep ? ' keep' : ''}"><thead>${head}</thead>${body}</table></div>`;
    }).join('');
    return `<section id="method"><h2>How the runs were made</h2>
      <ul class="engines">${engines.map(id => `<li><b>${esc(PanUI.engineLabel(id))}</b> — ${esc(PanUI.engineDetail(id))}</li>`).join('')}</ul>
      ${common.data.length || common.method.length ? `<div class="run"><h3>Every run</h3>${say('Data filled in', common.data)}${say('Model and method', common.method)}</div>` : ''}
      ${per}</section>`;
  }

  /* on screen, a chart's values at the time under the pointer (nothing of it on paper) */
  const HOVER = `<script>(function () {
    var tip = document.createElement('div'); tip.className = 'tip'; tip.setAttribute('role', 'status'); document.body.appendChild(tip);
    var safe = function (t) { var d = document.createElement('span'); d.textContent = t; return d.innerHTML; };
    [].forEach.call(document.querySelectorAll('svg.hov'), function (svg) {
      var d = JSON.parse(svg.getAttribute('data-hover')), vb = svg.viewBox.baseVal, xh = svg.querySelector('.xh');
      svg.addEventListener('mousemove', function (e) {
        var r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * vb.width / r.width, i = 0;
        d.x.forEach(function (v, k) { if (Math.abs(v - x) < Math.abs(d.x[i] - x)) i = k; });
        if (xh) { xh.setAttribute('x1', d.x[i]); xh.setAttribute('x2', d.x[i]); xh.setAttribute('visibility', 'visible'); }
        tip.innerHTML = '<b>' + safe(d.t[i]) + '</b>' + d.s.map(function (s) { return '<div><i style="background:' + s.c + '"></i>' + safe(s.n) + '<span>' + safe(s.v[i]) + ' ' + safe(d.u) + '</span></div>'; }).join('');
        tip.style.display = 'block';
        var left = e.clientX + 14, top = e.clientY + 14;
        if (left + tip.offsetWidth > window.innerWidth - 8) left = e.clientX - tip.offsetWidth - 14;
        if (top + tip.offsetHeight > window.innerHeight - 8) top = e.clientY - tip.offsetHeight - 14;
        tip.style.left = left + 'px'; tip.style.top = top + 'px';
      });
      svg.addEventListener('mouseleave', function () { tip.style.display = 'none'; if (xh) xh.setAttribute('visibility', 'hidden'); });
    });
  })();<\/script>`;
  /* on paper, a texture on the bars of all but the first scenario, so a grey print still tells them apart (the screen has hover and colour) */
  function textures() {
    const kinds = [null, [45, 6, 2], [135, 6, 2], [45, 4, 1.6], [135, 4, 1.6], [45, 8, 3], [135, 8, 3], [90, 5, 2]];
    const defs = T.COLORS.map((c, k) => !kinds[k] ? '' : `<pattern id="tx${k}" width="${kinds[k][1]}" height="${kinds[k][1]}" patternUnits="userSpaceOnUse" patternTransform="rotate(${kinds[k][0]})"><rect width="${kinds[k][1]}" height="${kinds[k][1]}" fill="${c}"/><line x1="0" y1="0" x2="0" y2="${kinds[k][1]}" stroke="#fff" stroke-width="${kinds[k][2]}"/></pattern>`).join('');
    return { defs: `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${defs}</defs></svg>`,
             css: T.COLORS.map((c, k) => kinds[k] ? `.bar.s${k}{fill:url(#tx${k})}` : '').join('') };
  }

  const STYLE = `:root{--ink:#191919;--ink2:#5f6368;--line:#e3e3e3;--warn:#a65b00}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact} body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--ink);background:#fff;max-width:880px;margin:28px auto 40px;padding:0 20px}
    header h1{font-size:24px;line-height:1.25;margin:0 0 6px} header .area{font-size:15px;margin:0} header .when{color:var(--ink2);font-size:13px;margin:2px 0 0}
    h2{font-size:19px;margin:36px 0 12px;padding-top:12px;border-top:2px solid var(--ink);break-after:avoid;page-break-after:avoid}
    h3{font-size:15px;margin:20px 0 6px;break-after:avoid;page-break-after:avoid} p{margin:6px 0} .muted{color:var(--ink2);font-size:13px}
    .sw{width:11px;height:11px;border-radius:2px;display:inline-block;flex:none} .who{display:inline-flex;align-items:center;gap:7px;font-weight:600}
    code{background:#f3f4f6;padding:1px 4px;border-radius:3px} figure{margin:0}
    table{width:100%;border-collapse:collapse;font-size:13.5px;margin-top:8px} th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--line);vertical-align:top}
    thead th{font-size:12.5px;font-weight:600;color:var(--ink2);border-bottom:1.5px solid #bdbdbd;vertical-align:bottom} th small,td small{font-weight:400;color:var(--ink2)}
    .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap} thead th.num{white-space:normal} .ends thead th.grp{text-align:center;border-bottom:1px solid var(--line);white-space:nowrap} .ends thead tr.sub th{font-weight:400;font-size:11.5px;white-space:nowrap}
    .ends td.d,.ends th.d{padding-left:4px} td.d{color:var(--ink2)} tr{break-inside:avoid;page-break-inside:avoid}
    .said{font-size:16.5px;line-height:1.5;margin:4px 0 14px;padding-left:22px} .said li{margin:4px 0}
    .figs td.fig{padding:8px 10px} .figs .v{font-size:18px;font-weight:600;white-space:nowrap} .figs .v.none{font-weight:400;color:var(--ink2);font-size:15px} .figs .v small{font-size:12px}
    .figs .d{font-size:13px} .figs .per{font-size:12px;color:var(--ink2)} .figs th[scope=row]{padding-top:10px;max-width:220px}
    .note{border:1.5px solid var(--warn);border-radius:8px;padding:2px 16px 10px;margin-top:30px} .note h2{border-top:none;margin:10px 0 6px;padding-top:0;color:var(--ink)}
    .note .mark{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;border:2px solid var(--warn);color:var(--warn);font-size:14px;margin-right:6px;vertical-align:2px}
    .note ul{margin:4px 0;padding:0;list-style:none} .note li{margin:8px 0;break-inside:avoid;page-break-inside:avoid} .note .runs{display:flex;flex-wrap:wrap;gap:2px 16px} .note .text{font-size:14px;margin-top:2px}
    .cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    .card{border:1px solid var(--line);border-radius:8px;padding:10px 12px;break-inside:avoid;page-break-inside:avoid}
    .card .head{display:flex;justify-content:space-between;align-items:baseline;gap:8px} .card .span{color:var(--ink2);font-size:12px;white-space:nowrap}
    .card.plan{display:flex;flex-direction:column} .card .what{font-size:14px;margin:4px 0 2px} .card .muted{font-size:12px} .tl{margin:auto 0 2px}
    .tlkey,.legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:13px;color:var(--ink);margin:8px 0 10px} .tlkey{color:var(--ink2);font-size:12px}
    .tlkey span,.legend span{display:inline-flex;align-items:center;gap:6px} .legend.small{font-size:12px;margin:2px 0 4px} .key{flex:none}
    .chart{margin:6px 0 18px;break-inside:avoid;page-break-inside:avoid} .chart figcaption{font-size:14px;font-weight:600;margin-bottom:4px}
    .chart.small{margin:0} .chart.small figcaption{font-size:12px;font-weight:600;color:var(--ink2);margin:0}
    .srow{break-inside:avoid;page-break-inside:avoid;margin:14px 0 6px;padding-top:8px;border-top:1px solid var(--line)} .said1{font-size:14px;margin:2px 0 6px}
    .structure{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));gap:4px 14px}
    #ends,.run.short,table.keep,tbody.keep,#harvest .block,#harvest table{break-inside:avoid;page-break-inside:avoid}
    .block{margin-top:6px} .bautab td,.bautab th{padding:3px 8px} .run{margin-top:10px} .run p{font-size:14px} .numbers{font-size:12.5px} .numbers td,.numbers th{padding:3px 8px}
    .engines{padding-left:20px;font-size:14px} .engines li{margin:4px 0}
    .player{border:1px solid var(--line);border-radius:8px;padding:10px}
    .player .tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
    .player .tab{font:inherit;font-size:13px;padding:4px 10px;border-radius:14px;border:1px solid #c9c9c9;background:#fff;cursor:pointer;display:inline-flex;align-items:center;gap:6px;color:var(--ink)}
    .player .tab.on{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink);font-weight:600}
    .player #plFrame{width:100%;display:block;border-radius:4px;background:#dde3de;aspect-ratio:${FRAME_W}/${FRAME_H}}
    .player .ctl{display:flex;align-items:center;gap:10px;margin-top:8px;font-size:13px;flex-wrap:wrap}
    .player .ctl button{font:inherit;padding:5px 12px;border-radius:6px;border:1px solid var(--ink);background:#fff;color:var(--ink);cursor:pointer;min-width:92px}
    .player .ctl input[type=range]{flex:1;min-width:140px} .player output{min-width:150px;font-variant-numeric:tabular-nums}
    .player .stills{display:none} .bautab{font-size:12.5px}
    .tip{position:fixed;display:none;z-index:5;background:#fff;border:1px solid #c9c9c9;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.12);padding:6px 9px;font-size:12.5px;pointer-events:none;min-width:150px}
    .tip b{display:block;margin-bottom:2px} .tip div{display:flex;align-items:center;gap:6px} .tip i{width:9px;height:9px;border-radius:2px;display:inline-block} .tip span{margin-left:auto;padding-left:12px;font-variant-numeric:tabular-nums}
    footer{margin-top:28px;border-top:1px solid #ccc;padding-top:6px;break-before:avoid;page-break-before:avoid}
    button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #1c7ed6;outline-offset:2px}
    @media (max-width:640px){.cards,.structure{grid-template-columns:1fr} .figs{font-size:12px}}
    @page{size:letter portrait;margin:0.55in 0.6in}
    @media print{body{max-width:none;margin:0;padding:0;font-size:12.5px} h2{margin-top:22px;font-size:17px} .said{font-size:14.5px}
      .tip,.xh,.screen{display:none !important} .player{border:none;padding:0} .player .tabs,.player .ctl,.player #plFrame{display:none}
      .player .stills{display:grid;grid-template-columns:repeat(2,1fr);gap:8px} .player .stills figure{break-inside:avoid;page-break-inside:avoid}
      .player .stills img{width:100%} .player .stills figcaption{font-size:11px;color:var(--ink2)} thead{display:table-header-group}
      .TEXTURES}`;

  async function download() {
    const scenarios = cmpS();
    if (!scenarios.length) { setStatus('run a scenario first'); return; }
    const { players: drawn, basemapOk } = await allFrames(scenarios);
    const players = drawn.map((p, i) => ({ ...p, color: colorOf(i) }));
    const harvest = harvestHTML(scenarios), one = scenarios.length === 1, title = `Forest Growth Explorer — ${one ? 'scenario report' : 'scenario comparison'}`, tx = textures();
    const now = new Date(), area = areaLine(scenarios);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${title}</title><style>${STYLE.replace('.TEXTURES', tx.css)}</style></head><body>${tx.defs}
      <header><h1>${title}</h1>${area ? `<p class="area">${esc(area)}</p>` : ''}
        <p class="when">Made ${esc(now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }))}, ${esc(now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))} · ${scenarios.length} scenario${one ? '' : 's'}</p></header>
      ${playerHTML(players, basemapOk)}
      ${glanceHTML(scenarios)}
      ${notDoneHTML(scenarios)}
      ${plansHTML(scenarios)}
      ${overTimeHTML(scenarios)}
      ${endsHTML(scenarios)}
      ${structureHTML(scenarios)}
      ${harvest ? `<section id="harvest"><h2>Harvest scheduling</h2>${harvest}</section>` : ''}
      ${methodsHTML(scenarios)}
      <footer class="muted">Forest Explorer ${esc((window.FE_VERSION || {}).version || 'unknown')}${(window.FE_VERSION || {}).build ? ' · build ' + esc(window.FE_VERSION.build) : ''}</footer>
      ${HOVER}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' })), a = document.createElement('a');
    a.href = url; a.download = `scenario-${one ? 'report' : 'comparison'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.html`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
    setStatus(`report downloaded: ${players.reduce((n, p) => n + p.frames.length, 0)} map frames in ${players.length} scenario${players.length === 1 ? '' : 's'}` + (basemapOk ? '' : ' (basemap not available: plain ground)'));
  }
  return { download, viewOf, METRIC_ORDER };
})();
