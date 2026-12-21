'use strict';
/* The downloadable report of a scenario comparison: one self-contained HTML file.

   The map in it is drawn here, not copied from the screen: for every scenario and every cycle one frame = the basemap tiles of the AOI's
   extent, the projected state on top (the stand polygons coloured by value, or the server's pixel image), the AOI outline, the time and the
   colour scale. The frames are embedded as JPEGs and played by a small script in the report (play / pause, a slider, one tab per scenario);
   on paper the first and the last frame of each scenario are printed instead. So the picture does not depend on what the map on screen
   happened to show, on the side panels covering it, or on reading the WebGL canvas.

   The report opens with the title and the map, then what happened (sentences and figures worked out in report_text.js), the plans, the charts,
   the table, the stand structure and how the runs were made. One file, two forms. On paper: a plain white column (its own scenario colours,
   ReportText.COLORS, not the page's chips, which are made for the dark panel; each scenario also told by a dash and a marker shape; Letter
   pages that cut no chart; the map as one row of small pictures). On screen: a light, wide layout with cards, a bar at the top of the
   window (sections, Print, scenario highlight, views, the year), and the map's time driving the charts, the stand structure and the
   figures (reportScript, written into the report). Without its script the screen shows the complete static report.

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

  /* at a glance: the sentences, then one row of figures per scenario (the end, its change from today, per acre under the area's totals).
     On screen the rows are cards with a small line of each measure, start to end; with the script, the figures follow the year the map
     shows and the view (values or the difference from the first, totals or per acre), written by the script from the same results.
     On paper and without the script: the end, as worked out here. */
  const FIG = [['ba', 'Basal area', 'ba_ac', 'ft²/ac', 1], ['carbon', 'Carbon', 'carbon_total', 't', 0], ['volume', 'Standing volume', 'volume', 'ft³', 0], ['removed', 'Volume removed', 'removed_volume', 'ft³', 0]];
  function glanceHTML(scenarios) {
    const said = T.glance(scenarios, s => problemsOf(s).length), f = T.figures(scenarios);
    const sparkOf = (s, i, key) => { let run = 0; return Charts.spark((s.result.cycles || []).map(c => ({ x: c.elapsed, y: key === 'removed_volume' ? (run += +c[key] || 0) : +c[key] || 0 })), colorOf(i), { W: 132, H: 30 }); };
    const stat = (k, x, unit, digits) => {
      if (k === 'removed') return x.removed > 0 ? `<div class="v">${big(x.removed)} <small>ft³</small></div><div class="d">in all</div>${x.acres > 0 ? `<div class="per">${num(x.removed / x.acres, 1)} ft³/ac</div>` : ''}` : '<div class="v none">none</div>';
      const m = x[k], per = k === 'ba' ? '' : x.acres > 0 ? `<div class="per">${num(m.end / x.acres, 1)} ${unit}/ac</div>` : '', ch = T.change(m.change);
      return `<div class="v">${k === 'ba' ? num(m.end, digits) : big(m.end)} <small>${unit}</small></div><div class="d">${ch ? (ch === 'about the same' ? 'about the same as today' : ch + ' from today') : ''}</div>${per}`;
    };
    const rows = f.map((x, i) => `<tr class="figrow" data-s="${i}" style="--c:${colorOf(i)}"><th scope="row">${named(scenarios[i], i)}</th>`
      + FIG.map(([k, label, key, unit, digits]) => `<td class="fig" data-fig="${k}"><div class="k">${label}</div><div class="static">${stat(k, x, unit, digits)}</div><div class="live"></div>${sparkOf(scenarios[i], i, key)}</td>`).join('') + '</tr>').join('');
    const years = [...new Set(f.map(x => x.years))];
    return `<section id="glance"><h2>At a glance</h2>
      <ul class="said">${said.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="figwhen jo"><span class="figsay">At the end of the run</span><button type="button" class="toend btn ghost" hidden>Back to the end</button></div>
      <table class="figs"><thead><tr><th></th>${FIG.map(x => `<th>${x[1]}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>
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
      return `<div class="card plan" data-s="${i}" style="--c:${colorOf(i)}"><div class="head">${named(s, i)}<span class="span">${m.cycles} periods of ${m.period} years</span></div>
        <div class="what">${m.none ? 'No action: the stands only grow.' : esc(planSummary(s.plan))}</div>
        ${timelineSVG(s.plan, i)}
        <div class="muted">${esc(PanUI.scenMeta(s))} · vegetation: ${esc(vegetation(s))}</div></div>`;
    }).join('');
    return `<section id="plans"><h2>${scenarios.length === 1 ? 'The plan' : 'The plans'}</h2><div class="cards">${cards}</div>${TL_KEY}</section>`;
  }

  /* over time: a chart per measure, each line named at its end; removed volume as bars per period.
     On paper (and as the figure's caption without the script): the charts as they are printed. On screen: the same measures drawn for the
     window (half the width), in four views (values or the difference from the first; totals or per acre; basal area is per acre either way),
     each plan's cuts and plantings marked above the plot, and the year the map shows drawn on them by the report's script. */
  const UNIT = { ba_ac: 'ft²/ac', volume: 'ft³', carbon_live_ag: 't', carbon_total: 't', removed_volume: 'ft³' };
  const DIGITS = { ba_ac: 1, volume: 0, carbon_live_ag: 0, carbon_total: 0, removed_volume: 0 };
  const DIGITS_AC = { ba_ac: 1, volume: 0, carbon_live_ag: 1, carbon_total: 1, removed_volume: 1 };
  let clipSeq = 0;
  function overTimeHTML(scenarios) {
    const shown = METRIC_ORDER.filter(m => activeMetrics().includes(m));
    if (!shown.length) return '';
    const acres = scenarios.map(s => acresOf(s.result) || 0), first = scenarios[0].name, many = scenarios.length > 1;
    const series = m => scenarios.map((s, i) => ({ name: s.name, color: colorOf(i), dash: T.dash(i), shape: T.shape(i), slot: i, pts: (s.result.cycles || []).map(c => ({ x: c.elapsed, y: +c[m] || 0 })) }));
    const perAcre = (sr, m) => m === 'ba_ac' ? sr : sr.map(s => ({ ...s, pts: s.pts.map(p => ({ x: p.x, y: acres[s.slot] > 0 ? p.y / acres[s.slot] : 0 })) }));
    const diff = sr => sr.map(s => ({ ...s, pts: s.pts.filter(p => sr[0].pts.some(q => q.x === p.x)).map(p => ({ x: p.x, y: p.y - sr[0].pts.find(q => q.x === p.x).y })) }));
    const events = scenarios.map((s, i) => { const k = T.planMarks(s.plan); return { slot: i, color: colorOf(i), band: k.band, marks: k.marks.map(x => ({ x: x.cycle * k.period, kind: x.kind })) }; });
    const legend = !many ? '' : `<div class="legend">${series(shown[0]).map(s => `<span>${Charts.seriesKey(s)}${esc(s.name)}</span>`).join('')}</div>`;
    const charts = shown.map(m => {
      const label = cmpLabel(m), base = label.replace(/\s*\([^)]*\)$/, ''), u = UNIT[m], uac = m === 'ba_ac' ? u : u + '/ac', against = `difference from “${esc(first)}”`;
      const view = (keys, cap, sr, unit, digits, signed, key = '') => `<div class="m" data-k="${keys}"><div class="cap">${cap}</div>${key}<div class="ro" aria-hidden="true"></div>${
        m === 'removed_volume' ? Charts.groupedBars(sr, { W: 560, H: 210, unit, digits, label: cap, live: true })
          : Charts.labelledLines(sr, { W: 560, H: 220, unit, digits, label: cap, live: true, id: 'cl' + (++clipSeq), events, signed })}</div>`;
      if (m === 'removed_volume') {
        const sr = series(m).filter(s => s.pts.some(p => p.y > 0));
        const key = sr.length < scenarios.length || sr.length > 1 ? `<div class="legend small">${sr.map(s => `<span><svg class="key" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect class="bar s${s.slot}" width="12" height="12" rx="2" fill="${s.color}"/></svg>${esc(s.name)}</span>`).join('')}</div>` : '';
        const note = '<span class="difnote"> (amounts: a difference is not drawn for wood removed)</span>';
        return `<figure class="chart" data-m="${m}"><figcaption>${esc(label)}, in each period</figcaption><div class="pkey">${key}</div>
          ${view('val-tot dif-tot', `${esc(label)}, in each period${note}`, sr, u, 0, false, key)}${view('val-pa dif-pa', `${esc(base)} (${uac}), in each period${note}`, perAcre(sr, m), uac, DIGITS_AC[m], false, key)}
          <div class="paper">${Charts.groupedBars(sr, { W: 760, H: 220, unit: u, digits: 0, label })}</div></figure>`;
      }
      const tot = series(m), pa = perAcre(tot, m);
      const views = m === 'ba_ac'
        ? view('val-tot val-pa', esc(label), tot, u, 1) + (many ? view('dif-tot dif-pa', `${esc(base)}: ${against} (${u})`, diff(tot), u, 1, true) : '')
        : view('val-tot', esc(label), tot, u, DIGITS[m]) + view('val-pa', `${esc(base)} (${uac})`, pa, uac, DIGITS_AC[m])
          + (many ? view('dif-tot', `${esc(base)}: ${against} (${u})`, diff(tot), u, DIGITS[m], true) + view('dif-pa', `${esc(base)}: ${against} (${uac})`, diff(pa), uac, DIGITS_AC[m], true) : '');
      return `<figure class="chart" data-m="${m}"><figcaption>${esc(label)}</figcaption>${views}
        <div class="paper">${Charts.labelledLines(tot, { W: 760, H: 240, unit: u, digits: DIGITS[m], label })}</div></figure>`;
    }).join('');
    return `<section id="overtime"><h2>Over time</h2>
      <p class="muted">Carbon and volume are totals over the simulated acres; basal area is per acre. Every number is also in the tables at the end.<span class="screen"> Point at a chart to read its values; the marks above a chart are each plan’s cuts (▼), clearcuts (■) and plantings (○).</span></p>
      ${legend}<div class="charts">${charts}</div></section>`;
  }

  /* where each scenario ends: the report's own table, differences from the first in columns of their own */
  function endsHTML(scenarios) {
    const f = T.figures(scenarios), one = scenarios.length === 1, F = f[0];
    const diff = (x, k, i) => one ? '' : `<td class="num d">${i === 0 ? '<span class="muted">first</span>' : esc(T.change(T.rel(x[k].end, F[k].end)) || '–')}</td>`;
    const top = (t, u) => one ? `<th class="num">${t}<br><small>${u}</small></th>` : `<th class="num grp" colspan="2">${t} <small>${u}</small></th>`;
    const sub = one ? '' : `<tr class="sub">${'<th class="num">at the end</th><th class="num d">vs first</th>'.repeat(3)}</tr>`;
    const rows = f.map((x, i) => `<tr data-s="${i}"><th scope="row">${named(scenarios[i], i)}</th>
      <td class="num">${num(x.ba.end, 1)}</td>${diff(x, 'ba', i)}<td class="num">${num(x.carbon.end)}</td>${diff(x, 'carbon', i)}
      <td class="num">${num(x.volume.end)}</td>${diff(x, 'volume', i)}<td class="num">${num(x.removed)}</td><td class="num">${num(x.acres)}</td></tr>`).join('');
    return `<section id="ends"><h2>${one ? 'Where the scenario ends' : 'Where each scenario ends'}</h2>
      <div class="tw"><table class="ends"><thead><tr><th${one ? '' : ' rowspan="2"'}>Scenario</th>${top('Basal area', 'ft²/ac')}${top('Carbon', 't')}${top('Standing volume', 'ft³')}${one ? top('Removed in all', 'ft³') + top('Acres', 'simulated')
        : '<th class="num" rowspan="2">Removed<br><small>in all, ft³</small></th><th class="num" rowspan="2">Acres<br><small>simulated</small></th>'}</tr>${sub}</thead>
      <tbody>${rows}</tbody></table></div>
      ${one ? '' : `<p class="muted">At each scenario’s last period. “vs first” is the difference from “${esc(scenarios[0].name)}”; under 2 % it reads “about the same”.</p>`}</section>`;
  }

  /* the opening: the title, the area and the date beside the map player (above it on a narrow window). The map opens at the end of the first
     scenario; its time drives the charts and figures below (the report's script). On paper and without the script: one row of small
     pictures, "today" once (the same state for every scenario) and each scenario's last. */
  function heroHTML(players, basemapOk, header) {
    if (!players.length || !players.some(p => p.frames.length)) return `<div class="solo">${header}</div>`;
    const last = p => p.frames[p.frames.length - 1], p0 = players[0];
    const stills = [{ src: p0.frames[0].src, cap: 'today' }].concat(players.filter(p => p.frames.length > 1).map(p => ({ src: last(p).src, cap: `${p.name} · ${last(p).when}` })));
    const tabs = players.length < 2 ? '' : `<div class="tabs jo" role="group" aria-label="Scenario on the map">${players.map((p, i) => `<button type="button" data-i="${i}" aria-pressed="${i === 0}">${swatch(i)}${esc(p.name)}</button>`).join('')}</div>`;
    return `<section id="map" class="hero">${header}
      <div class="ctlbox"><h2>The area through time</h2>
        <p class="lede jo">Play the map, or move its slider: the charts, the stand structure and the figures below follow the year it shows.</p>
        ${tabs}
        <div class="ctl jo">
          <button type="button" class="playbtn btn" aria-label="Play">▶ Play</button>
          <input type="range" class="yearpos" id="plPos" min="0" value="0" step="1" aria-label="Year shown">
          <output class="yearsay" for="plPos">at the end</output>
          <label class="speed">speed <select id="plSpeed"><option value="1500">slow</option><option value="850" selected>normal</option><option value="400">fast</option></select></label>
        </div></div>
      <div class="stage"><img id="plFrame" src="${last(p0).src}" alt="Projected map of the area of interest"><span class="stagewhen" id="stageWhen">${esc(p0.name)} · ${esc(last(p0).when)}</span></div>
      <div class="stills">${stills.map(x => `<figure><img src="${x.src}" alt=""><figcaption>${esc(x.cap)}</figcaption></figure>`).join('')}</div>
      <div class="muted" id="plNote">${basemapOk ? '' : 'The basemap imagery could not be loaded when this report was made: the projected state is drawn on plain ground. '}${
        players.filter(p => p.missing).map(p => `${esc(p.name)}: the projected map of ${p.missing} of ${p.frames.length} cycles was no longer held by the server (run the scenario again to have it). `).join('')}</div></section>`;
  }

  /* the bar at the top of the window (screen only): the sections, the Print button, and with the script a chip per scenario (point or focus:
     that scenario stands out everywhere; click: it stays so; Escape lets go), the views, and the year the map shows */
  const SECTION_NAMES = { map: 'Map', glance: 'At a glance', notdone: 'Not done as asked', plans: 'Plans', overtime: 'Over time', ends: 'Ends', structure: 'Structure', harvest: 'Harvest', method: 'Method' };
  function barHTML(scenarios, ids, hasMap) {
    const many = scenarios.length > 1, seg = (label, a, b) => `<div class="seg" role="group" aria-label="${label}"><button type="button" data-view="${a[0]}" aria-pressed="true" title="${a[2]}">${a[1]}</button><button type="button" data-view="${b[0]}" aria-pressed="false" title="${b[2]}">${b[1]}</button></div>`;
    return `<nav id="bar" aria-label="Report"><div class="inner">
      <ol class="toc">${ids.map(id => `<li><a href="#${id}">${SECTION_NAMES[id]}</a></li>`).join('')}</ol>
      <button type="button" id="printBtn" class="btn jo" title="Print, or save as PDF">Print</button>
      <div class="tools jo">
        ${many ? `<div class="chips" role="group" aria-label="Highlight a scenario: point at it, or click to keep it (Escape lets go)">${scenarios.map((s, i) => `<button type="button" class="chip" data-chip="${i}" aria-pressed="false">${swatch(i)}${esc(s.name)}</button>`).join('')}</div>` : ''}
        <div class="views">${many ? seg('Values or differences', ['val', 'Values', 'Each scenario’s own values'], ['dif', `vs “${esc(scenarios[0].name)}”`, `The difference from “${esc(scenarios[0].name)}”`]) : ''}${seg('Totals or per acre', ['tot', 'Totals', 'Totals over the simulated acres'], ['pa', 'Per acre', 'Per acre'])}</div>
        <div class="yearctl">${hasMap ? '<img id="barMap" alt="" width="64" height="38">' : ''}<button type="button" class="playbtn icon" aria-label="Play">▶</button>
          <input type="range" class="yearpos" id="yPos" min="0" value="0" step="1" aria-label="Year shown"><output class="yearsay" for="yPos" aria-live="polite">at the end</output>
          <button type="button" class="toend btn ghost" hidden>End</button></div>
      </div></div></nav>`;
  }

  /* stand structure: one row per scenario, time running left to right (today, halfway, the end), every panel on the same species colours,
     diameter axis and basal-area scale, so rows and columns can be compared by eye; under each scenario's name, the species that gained and lost
     most. On screen with the script: one panel per scenario at the year the map shows (every period of the run, all on one scale, so growth
     is seen as growth); the three panels are the printed form and the form without the script. */
  function structureHTML(scenarios) {
    const rows = scenarios.map((s, i) => {
      const dist = s.result.dist; if (!dist || !dist.length) return null;
      const last = dist.length - 1, cycles = [...new Set([0, Math.round(last / 2), last])], period = s.result.period || s.plan.period, acres = acresOf(s.result);
      return { s, i, period, said: T.speciesChange(dist, acres, period, speciesName), panels: cycles.map(c => ({ when: c === 0 ? 'today' : `+${c * period} yr`, cells: Charts.perAcre(dist[c], acres) })),      // (the run's cells are totals over its acres)
               frames: dist.map((cells, c) => ({ x: c * period, when: c === 0 ? 'today' : `+${c * period} yr`, cells: Charts.perAcre(cells, acres) })) };
    }).filter(Boolean);
    if (!rows.length) return '';
    const lists = rows.flatMap(r => r.panels.map(p => p.cells)), every = rows.flatMap(r => r.frames.map(p => p.cells));
    const species = Charts.speciesColors(every, 'light'), axis = Charts.dbhClasses(lists), axisAll = Charts.dbhClasses(every);
    species.order.forEach(c => { if (!species.name[c]) species.name[c] = speciesName(c); });
    const ymax = Math.max(1e-9, ...lists.map(cells => Charts.dbhMax(cells, species.order))), ymaxAll = Math.max(1e-9, ...every.map(cells => Charts.dbhMax(cells, species.order)));
    const columns = Math.max(...rows.map(r => r.panels.length));
    const body = rows.map(r => `<div class="srow" data-s="${r.i}" style="--c:${colorOf(r.i)}"><div class="rowhead">${named(r.s, r.i)}</div>${r.said ? `<p class="said1">${esc(r.said)}</p>` : ''}
      <div class="structure" style="--cols:${columns}">${r.panels.map(p => `<figure class="chart small"><figcaption>${esc(p.when)}</figcaption>${Charts.speciesDbh(p.cells, { W: 300, H: 200, theme: 'light', species, axis, ymax })}</figure>`).join('')}</div>
      <div class="mov">${r.frames.map((p, k) => `<figure class="frame" data-x="${p.x}"${k === r.frames.length - 1 ? '' : ' hidden'}><figcaption><b>${esc(p.when)}</b><span class="stop"></span></figcaption>${Charts.speciesDbh(p.cells, { W: 420, H: 220, theme: 'light', species, axis: axisAll, ymax: ymaxAll })}</figure>`).join('')}</div></div>`).join('');
    return `<section id="structure"><h2>Stand structure through time</h2>
      <p class="muted">Basal area (ft²/ac) by diameter class and species. Each row is a scenario; time runs left to right. All panels share one scale.<span class="screen jo"> Each panel shows the year the map shows.</span></p>
      <div class="legend">${Charts.speciesLegend(species, 'light')}</div><div class="rows">${body}</div></section>`;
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

  /* how the runs were made: engines, parameter sets, vegetation, the notes, and the numbers behind every chart. Folded on screen (the script
     folds it: without the script it stays open), always open on paper. */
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
      return `<div class="run${keep ? ' short' : ''}" data-s="${i}" style="--c:${colorOf(i)}"><h3>${named(s, i)}</h3>
        <p>${esc(planSummary(s.plan))} · ${s.plan.cycles} periods of ${s.plan.period} years.<br>${esc(PanUI.scenMeta(s))} · vegetation: ${esc(vegetation(s))}.</p>
        ${say('Data filled in', g.data)}${say('Model and method', g.method)}
        <div class="tw"><table class="numbers${keep ? ' keep' : ''}"><thead>${head}</thead>${body}</table></div></div>`;
    }).join('');
    return `<section id="method"><h2>How the runs were made <button type="button" class="fold btn ghost jo" aria-expanded="true" aria-controls="methodBody">Hide</button></h2>
      <div class="foldbody" id="methodBody">
      <ul class="engines">${engines.map(id => `<li><b>${esc(PanUI.engineLabel(id))}</b> — ${esc(PanUI.engineDetail(id))}</li>`).join('')}</ul>
      ${common.data.length || common.method.length ? `<div class="run"><h3>Every run</h3>${say('Data filled in', common.data)}${say('Model and method', common.method)}</div>` : ''}
      ${per}</div></section>`;
  }

  /* the report's own script, written into it as the source of this function and called with the report's data D: the tooltip on the charts;
     the year the map shows, which moves the charts (drawn up to that year, a dot and the value of each scenario there), the stand structure
     and the figures; the views; the scenario highlight; the section in view; the Print button; the folded methods. It reads only the
     report's own markup and D (no request). Everything it changes is screen only: the printed report is the plain one. */
  function reportScript(D) {
    var doc = document, body = doc.body, years = D.years;
    var $ = function (id) { return doc.getElementById(id); };
    var all = function (sel, el) { return [].slice.call((el || doc).querySelectorAll(sel)); };
    var fmt = function (n, d) { return Number(n).toLocaleString('en-US', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); };
    var big = function (n) { return Math.abs(n) >= 1e6 ? fmt(n / 1e6, 1) + ' million' : fmt(n); };
    var signed = function (n, d) { return (n > 0 ? '+' : n < 0 ? '\u2212' : '') + (d == null ? big(Math.abs(n)) : fmt(Math.abs(n), d)); };
    var change = function (v, base) { if (!base) return ''; var r = (v - base) / Math.abs(base); return Math.abs(r) < 0.02 ? 'about the same' : (r > 0 ? '+' : '\u2212') + Math.round(Math.abs(r) * 100) + ' %'; };
    var safe = function (t) { var e = doc.createElement('span'); e.textContent = t; return e.innerHTML; };
    var when = function (y) { return y === 0 ? 'today' : '+' + y + ' yr'; };
    var upTo = function (xs, y) { if (y == null) return xs.length - 1; var i = -1; for (var k = 0; k < xs.length; k++) if (xs[k] <= y) i = k; return i; };
    var st = { y: null, k: 'val-tot', cur: 0, timer: null, pin: null, hl: null };

    /* the tooltip: a chart's values at the time under the pointer */
    var tip = doc.createElement('div'); tip.className = 'tip'; tip.setAttribute('role', 'status'); body.appendChild(tip);
    all('svg.hov').forEach(function (svg) {
      var d = JSON.parse(svg.getAttribute('data-hover')), vb = svg.viewBox.baseVal, xh = svg.querySelector('.xh');
      svg._d = d;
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

    /* the charts at the year: each line drawn up to it (the rest faint), a dot and the value of each scenario there; a scenario whose run
       ended before it stops at its end; bars of later periods faint */
    function drawCharts() {
      var y = st.y;
      all('svg.live').forEach(function (svg) {
        var d = svg._d, vb = svg.viewBox.baseVal, i = y == null ? -1 : upTo(d.yr, y);
        var cr = svg.querySelector('.cr'), yl = svg.querySelector('.yl'), dots = svg.querySelector('.yd'), ro = svg.parentNode.querySelector('.ro');
        svg.classList.toggle('yr', i >= 0);
        if (cr) cr.setAttribute('width', i >= 0 ? d.x[i] + 5 : vb.width);
        if (yl) { if (i >= 0) { yl.setAttribute('x1', d.x[i]); yl.setAttribute('x2', d.x[i]); } yl.setAttribute('visibility', i >= 0 ? 'visible' : 'hidden'); }
        if (dots) dots.innerHTML = i < 0 ? '' : d.s.map(function (s) { var py = s.py && s.py[i]; return py == null ? '' : '<circle cx="' + d.x[i] + '" cy="' + py + '" r="4.8" fill="' + s.c + '" stroke="#fff" stroke-width="2" data-s="' + s.k + '"/>'; }).join('');
        all('.bar[data-x]', svg).forEach(function (b) { b.classList.toggle('later', y != null && +b.getAttribute('data-x') > y); });
        var bars = !!svg.querySelector('.bar'), maxEnd = d.yr[d.yr.length - 1];
        if (ro && i < 0) ro.innerHTML = bars ? '' : '<b>at the end</b>' + d.s.map(function (s) {      // the end: each scenario's last value
          var end = -1; s.v.forEach(function (w, k) { if (w !== '\u2013') end = k; }); if (end < 0) return '';
          return '<span data-s="' + s.k + '"><i style="background:' + s.c + '"></i>' + safe(s.n) + ' <em>' + safe(s.v[end] + ' ' + d.u + (d.yr[end] < maxEnd ? ' (' + when(d.yr[end]) + ')' : '')) + '</em></span>'; }).join('');
        if (ro && i >= 0) ro.innerHTML = '<b>' + safe(when(y)) + '</b>' + d.s.map(function (s) {
          var v = s.v[i], end = -1; s.v.forEach(function (w, k) { if (w !== '\u2013') end = k; });
          var said = v !== '\u2013' ? v + ' ' + d.u : end >= 0 && d.yr[end] < y ? 'ended at ' + when(d.yr[end]) : 'none';
          return '<span data-s="' + s.k + '"><i style="background:' + s.c + '"></i>' + safe(s.n) + ' <em>' + safe(said) + '</em></span>'; }).join('');
      });
    }
    /* the stand structure at the year: each scenario's panel of the last period up to it */
    function drawStructure() {
      all('.mov').forEach(function (mv) {
        var fr = all('figure.frame', mv), xs = fr.map(function (f) { return +f.getAttribute('data-x'); }), i = Math.max(0, upTo(xs, st.y));
        fr.forEach(function (f, k) { f.hidden = k !== i; });
        fr[i].querySelector('.stop').textContent = st.y != null && st.y > xs[xs.length - 1] ? ' · its run ends here' : '';
      });
    }
    /* the figures at the year, in the view (the same rules as the report's own: 2 % reads "about the same") */
    function drawFigures() {
      var plain = st.y == null && st.k === 'val-tot', dif = st.k.indexOf('dif') === 0, pa = /pa$/.test(st.k), F = D.scen[0];
      body.classList.toggle('livefigs', !plain);
      all('.figsay').forEach(function (e) { e.textContent = (st.y == null ? 'At the end of the run' : 'At ' + when(st.y)) + (pa ? ', per acre' : '') + (dif ? ', against \u201c' + F.name + '\u201d' : ''); });
      all('.toend').forEach(function (b) { b.hidden = st.y == null; });
      all('tr.figrow').forEach(function (tr) {
        var s = +tr.getAttribute('data-s'), S = D.scen[s], i = upTo(S.xs, st.y), i0 = upTo(F.xs, st.y);
        tr.classList.toggle('ended', st.y != null && st.y > S.xs[S.xs.length - 1]);
        if (plain) return;
        D.figs.forEach(function (f) {
          var k = f[0], u = f[1], cell = tr.querySelector('[data-fig="' + k + '"] .live'), v = S.v[k][i], ref = F.v[k][i0], ac = S.acres, ac0 = F.acres, area = k !== 'ba';
          var of = function (x, a) { return area && pa ? (a > 0 ? x / a : 0) : x; };
          var unit = k === 'ba' ? 'ft²/ac' : pa ? u + '/ac' : u, digits = k === 'ba' || pa ? 1 : null;
          var V, said = '', per = '';
          if (k === 'removed' && !(v > 0) && !(dif && s > 0)) V = '<span class="none">none</span>';
          else if (dif && s > 0) V = signed(of(v, ac) - of(ref, ac0), digits) + ' <small>' + unit + '</small>';
          else V = (digits == null ? big(v) : fmt(of(v, ac), digits)) + ' <small>' + unit + '</small>';
          if (dif && s > 0) { var c = change(of(v, ac), of(ref, ac0)); said = c === 'about the same' ? 'about the same as \u201c' + F.name + '\u201d' : c ? c + ' vs \u201c' + F.name + '\u201d' : ''; }
          else if (dif) said = 'the first: the others are read against it';
          else if (k === 'removed') said = v > 0 ? (st.y == null || st.y >= S.xs[S.xs.length - 1] ? 'in all' : 'by ' + when(S.xs[i])) : '';
          else { var c2 = change(v, S.v[k][0]); said = c2 === 'about the same' ? 'about the same as today' : c2 ? c2 + ' from today' : ''; }
          if (area && (v > 0 || k !== 'removed')) per = pa ? big(v) + ' ' + u + ' over ' + fmt(ac) + ' ac' : fmt(ac > 0 ? v / ac : 0, 1) + ' ' + u + '/ac';
          cell.innerHTML = '<div class="v">' + V + '</div><div class="d">' + safe(said) + '</div>' + (per ? '<div class="per">' + safe(per) + '</div>' : '');
        });
      });
    }
    /* the map at the year: the scenario chosen, its last frame up to the year */
    function drawMap() {
      if (!D.frames.length) return;
      var p = D.frames[st.cur], k = Math.max(0, upTo(p.frames.map(function (f) { return f.x; }), st.y)), f = p.frames[k];
      var img = $('plFrame'); if (img && img.getAttribute('src') !== f.src) img.setAttribute('src', f.src);
      var mini = $('barMap'); if (mini && mini.getAttribute('src') !== f.src) mini.setAttribute('src', f.src);
      var w = $('stageWhen'); if (w) w.textContent = p.name + ' · ' + f.when + (st.y != null && st.y > f.x ? ' (its run has ended)' : '');
      all('.tabs button').forEach(function (b, i) { b.setAttribute('aria-pressed', String(i === st.cur)); });
    }
    function setYear(y) {
      st.y = y;
      all('input.yearpos').forEach(function (r) { r.max = years.length - 1; r.value = y == null ? years.length - 1 : years.indexOf(y); });
      all('.yearsay').forEach(function (o) { o.textContent = y == null ? 'at the end' : when(y); });
      drawMap(); drawCharts(); drawStructure(); drawFigures(); light(st.hl);
    }
    function stop() { clearInterval(st.timer); st.timer = null; all('.playbtn').forEach(function (b) { b.textContent = b.classList.contains('icon') ? '\u25b6' : '\u25b6 Play'; b.setAttribute('aria-label', 'Play'); }); }
    function play() {
      var i = st.y == null ? years.length - 1 : years.indexOf(st.y); if (i >= years.length - 1) i = -1;
      all('.playbtn').forEach(function (b) { b.textContent = b.classList.contains('icon') ? '\u275a\u275a' : '\u275a\u275a Pause'; b.setAttribute('aria-label', 'Pause'); });
      var step = function () { i++; setYear(years[i]); if (i >= years.length - 1) stop(); };
      step(); if (st.timer === null && i < years.length - 1) st.timer = setInterval(step, +(($('plSpeed') || {}).value || 850));
    }
    all('.playbtn').forEach(function (b) { b.onclick = function () { if (st.timer) stop(); else play(); }; });
    all('input.yearpos').forEach(function (r) { r.oninput = function () { stop(); setYear(years[+r.value]); }; });
    all('.toend').forEach(function (b) { b.onclick = function () { stop(); setYear(null); }; });
    var sp = $('plSpeed'); if (sp) sp.onchange = function () { if (st.timer) { stop(); play(); } };
    all('.tabs button').forEach(function (b) { b.onclick = function () { st.cur = +b.getAttribute('data-i'); drawMap(); }; });

    /* the views: values or the difference from the first; totals or per acre */
    all('[data-view]').forEach(function (b) {
      b.onclick = function () {
        var v = b.getAttribute('data-view'), part = st.k.split('-');
        if (v === 'val' || v === 'dif') part[0] = v; else part[1] = v;
        st.k = part.join('-'); body.setAttribute('data-k', st.k);
        all('[data-view]').forEach(function (x) { x.setAttribute('aria-pressed', String(part.indexOf(x.getAttribute('data-view')) >= 0)); });
        drawFigures();
      };
    });

    /* the scenario highlight */
    function light(s) {
      st.hl = s; body.classList.toggle('hl', s != null); body.classList.toggle('pinned', st.pin != null);
      all('[data-s]').forEach(function (e) { e.classList.toggle('on', s != null && e.getAttribute('data-s') === String(s)); });
      all('.chip').forEach(function (c) { c.setAttribute('aria-pressed', String(st.pin != null && c.getAttribute('data-chip') === String(st.pin))); });
    }
    all('.chip').forEach(function (c) {
      var s = c.getAttribute('data-chip');
      c.onmouseenter = c.onfocus = function () { light(s); };
      c.onmouseleave = c.onblur = function () { light(st.pin); };
      c.onclick = function () { st.pin = st.pin === s ? null : s; light(st.pin); };
    });
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && (st.pin != null || st.hl != null)) { st.pin = null; light(null); } });

    /* the section in view, marked in the bar */
    var links = all('#bar .toc a');
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (!e.isIntersecting) return;
        links.forEach(function (a) { if (a.getAttribute('href') === '#' + e.target.id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }); }); }, { rootMargin: '-30% 0px -65% 0px' });
      all('body > section').forEach(function (s) { io.observe(s); });
    }

    /* how the runs were made: folded on screen, open on paper */
    var method = $('method'), fold = method && method.querySelector('.fold');
    function folded(on) { if (!method) return; method.classList.toggle('folded', on); if (fold) { fold.setAttribute('aria-expanded', String(!on)); fold.textContent = on ? 'Show' : 'Hide'; } }
    if (fold) fold.onclick = function () { folded(!method.classList.contains('folded')); };
    links.forEach(function (a) { if (a.getAttribute('href') === '#method') a.addEventListener('click', function () { folded(false); }); });
    var wasFolded = false;
    window.addEventListener('beforeprint', function () { wasFolded = !!method && method.classList.contains('folded'); folded(false); });
    window.addEventListener('afterprint', function () { if (wasFolded) folded(true); });
    folded(true);
    var pb = $('printBtn'); if (pb) pb.onclick = function () { window.print(); };

    setYear(null);
  }

  /* on paper, a texture on the bars of all but the first scenario, so a grey print still tells them apart (the screen has hover and colour) */
  function textures() {
    const kinds = [null, [45, 6, 2], [135, 6, 2], [45, 4, 1.6], [135, 4, 1.6], [45, 8, 3], [135, 8, 3], [90, 5, 2]];
    const defs = T.COLORS.map((c, k) => !kinds[k] ? '' : `<pattern id="tx${k}" width="${kinds[k][1]}" height="${kinds[k][1]}" patternUnits="userSpaceOnUse" patternTransform="rotate(${kinds[k][0]})"><rect width="${kinds[k][1]}" height="${kinds[k][1]}" fill="${c}"/><line x1="0" y1="0" x2="0" y2="${kinds[k][1]}" stroke="#fff" stroke-width="${kinds[k][2]}"/></pattern>`).join('');
    return { defs: `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${defs}</defs></svg>`,
             css: T.COLORS.map((c, k) => kinds[k] ? `.bar.s${k}{fill:url(#tx${k})}` : '').join('') };
  }

  /* the report's style: first what screen and paper share (the printed report), then the screen (a light look, wide, cards, the bar
     at the top), then paper */
  const SANS = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Ubuntu,Cantarell,"Noto Sans","Liberation Sans",Arial,sans-serif';
  const STYLE = `:root{--ink:#191919;--ink2:#5f6368;--line:#e3e3e3;--warn:#a65b00}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact} body{font:15px/1.5 ${SANS};color:var(--ink);background:#fff;max-width:880px;margin:28px auto 40px;padding:0 20px}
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
    .figs td.fig{padding:8px 10px} .figs .v{font-size:18px;font-weight:600;white-space:nowrap} .figs .v .none,.figs .v.none{font-weight:400;color:var(--ink2);font-size:15px} .figs .v small{font-size:12px}
    .figs .d{font-size:13px} .figs .per{font-size:12px;color:var(--ink2)} .figs th[scope=row]{padding-top:10px;max-width:220px}
    .figs .k,.figs .live,.spark,.m,.mov,.ro,.cap,.ev,#bar,.figwhen,.lede,.tabs,.ctl,.stagewhen{display:none}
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
    .engines{padding-left:20px;font-size:14px} .engines li{margin:4px 0} .bautab{font-size:12.5px}
    .stage img{width:100%;display:block;border-radius:6px;background:#dde3de;aspect-ratio:${FRAME_W}/${FRAME_H}}
    .stills{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px} .stills figure{break-inside:avoid;page-break-inside:avoid} .stills img{width:100%;display:block;border-radius:3px} .stills figcaption{font-size:10.5px;color:var(--ink2)}
    .tip{position:fixed;display:none;z-index:50;background:#fff;border:1px solid #c9c9c9;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.14);padding:7px 10px;font-size:12.5px;pointer-events:none;min-width:150px}
    .tip b{display:block;margin-bottom:2px} .tip div{display:flex;align-items:center;gap:6px} .tip i{width:9px;height:9px;border-radius:2px;display:inline-block} .tip span{margin-left:auto;padding-left:12px;font-variant-numeric:tabular-nums}
    footer{margin-top:28px;border-top:1px solid #ccc;padding-top:6px;break-before:avoid;page-break-before:avoid}
    html:not(.js) .jo{display:none !important}
    a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #1c7ed6;outline-offset:2px}
    @media screen{
      html{scroll-padding-top:128px}
      body{max-width:none;margin:0;padding:0 0 72px;background:#f3f4f1;font-size:16px;line-height:1.55}
      body>section,body>footer,.solo{max-width:1280px;margin-left:auto;margin-right:auto;padding-left:32px;padding-right:32px}
      h2{font-size:28px;line-height:1.2;letter-spacing:-.015em;border-top:none;margin:64px 0 16px;padding-top:0} h3{font-size:17px}
      .muted{font-size:14px} .screen{display:inline}
      .btn{font:inherit;font-size:14px;font-weight:600;padding:7px 14px;border-radius:10px;border:1px solid var(--ink);background:var(--ink);color:#fff;cursor:pointer;white-space:nowrap}
      .btn.ghost{background:#fff;color:var(--ink);border-color:#cfd3cc} .btn:hover{filter:brightness(1.15)} .btn.ghost:hover{background:#f4f5f2;filter:none}
      /* the opening */
      .hero{display:grid;grid-template-columns:minmax(300px,1fr) minmax(0,2.25fr);grid-template-areas:"head stage" "ctl stage" "note note";gap:18px 40px;padding-top:44px;align-items:start}
      .hero header{grid-area:head} .hero .ctlbox{grid-area:ctl} .hero .stage{grid-area:stage;position:relative} .hero #plNote{grid-area:note}
      header h1{font-size:40px;line-height:1.08;letter-spacing:-.025em;margin:0 0 16px;font-weight:750} header h1 .kick{display:block;font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:#2f7d1e;font-weight:700;margin-bottom:10px}
      header h1 .dash{display:none} header h1 .t{display:inline-block} header h1 .t::first-letter{text-transform:uppercase} header .area{font-size:16.5px;line-height:1.5} header .when{font-size:14px;margin-top:10px}
      .hero h2{font-size:13px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink2);margin:6px 0 6px}
      .lede{display:block;font-size:14.5px;color:var(--ink2);margin:0 0 14px}
      .stage img{border-radius:18px;box-shadow:0 1px 2px rgba(16,24,20,.08),0 16px 40px rgba(16,24,20,.16)}
      .stagewhen{display:block;position:absolute;right:14px;top:14px;background:rgba(255,255,255,.94);border-radius:999px;padding:5px 13px;font-size:13.5px;font-weight:650;box-shadow:0 2px 8px rgba(0,0,0,.12)}
      html.js .stills{display:none} html:not(.js) .stills{margin-top:6px}
      .tabs{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
      .tabs button,.chip{font:inherit;font-size:14px;padding:6px 13px;border-radius:999px;border:1px solid #d3d7d0;background:#fff;color:var(--ink);display:inline-flex;align-items:center;gap:8px;cursor:pointer;white-space:nowrap}
      .tabs button[aria-pressed=true],.chip[aria-pressed=true]{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink);font-weight:650}
      .ctl{display:flex;flex-wrap:wrap;align-items:center;gap:10px 12px} .ctl input[type=range]{flex:1;min-width:100px}
      input[type=range]{accent-color:#191919} output{font-variant-numeric:tabular-nums;font-weight:650;min-width:78px}
      .speed{font-size:13px;color:var(--ink2)} .speed select{font:inherit;padding:3px 6px;border-radius:8px;border:1px solid #d3d7d0;background:#fff}
      /* the bar */
      #bar{display:block;position:sticky;top:0;z-index:30;background:rgba(255,255,255,.95);-webkit-backdrop-filter:saturate(1.4) blur(10px);backdrop-filter:saturate(1.4) blur(10px);border-bottom:1px solid #e1e4de;box-shadow:0 4px 18px rgba(16,24,20,.06);margin-top:36px}
      #bar .inner{max-width:1280px;margin:0 auto;padding:8px 32px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 16px;align-items:center}
      .toc{display:flex;gap:2px;list-style:none;margin:0;padding:0;overflow-x:auto;scrollbar-width:none} .toc::-webkit-scrollbar{display:none}
      .toc a{display:block;padding:6px 11px;border-radius:9px;color:var(--ink2);text-decoration:none;font-size:14px;font-weight:550;white-space:nowrap}
      .toc a:hover{background:#eff1ed;color:var(--ink)} .toc a[aria-current]{background:var(--ink);color:#fff}
      .tools{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;min-width:0}
      .chips{display:flex;flex-wrap:wrap;gap:6px} .chip{font-size:13.5px;padding:4px 11px}
      .views{display:flex;gap:8px;flex-wrap:wrap}
      .seg{display:inline-flex;border:1px solid #d3d7d0;border-radius:10px;overflow:hidden;background:#fff}
      .seg button{font:inherit;font-size:13px;padding:5px 11px;border:0;background:transparent;cursor:pointer;color:var(--ink2);white-space:nowrap} .seg button+button{border-left:1px solid #d3d7d0}
      .seg button[aria-pressed=true]{background:var(--ink);color:#fff}
      .yearctl{display:flex;align-items:center;gap:8px;margin-left:auto} .yearctl img{width:64px;height:38px;object-fit:cover;border-radius:6px;box-shadow:0 0 0 1px rgba(0,0,0,.08)}
      .yearctl input{width:140px} .playbtn.icon{font:inherit;font-size:13px;width:32px;height:32px;border-radius:50%;border:1px solid var(--ink);background:var(--ink);color:#fff;cursor:pointer}
      /* at a glance: the sentences as a lead, a card per scenario */
      .said{font-size:22px;line-height:1.5;margin:0 0 24px;padding:0;list-style:none;max-width:70ch;letter-spacing:-.006em} .said li{display:inline;margin:0} .said li::after{content:" "}
      .figwhen{display:flex;align-items:center;gap:12px;font-weight:650;font-size:15px;margin:0 0 10px;min-height:34px}
      table.figs{display:block;margin:0} .figs thead{display:none} .figs tbody{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr));gap:16px}
      .figs tr.figrow{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 20px;background:#fff;border:1px solid #e4e7e1;border-top:5px solid var(--c);border-radius:16px;padding:16px 20px 18px;box-shadow:0 1px 2px rgba(16,24,20,.05)}
      .figs th,.figs td,.figs td.fig{border:0;padding:0} .figs tr.figrow th{grid-column:1/-1;font-size:17px;max-width:none}
      .figs .k{display:block;font-size:11.5px;font-weight:650;letter-spacing:.07em;text-transform:uppercase;color:var(--ink2);margin-bottom:2px}
      .figs .v{font-size:24px;font-weight:700;letter-spacing:-.012em;line-height:1.25} .figs .v small{font-size:13px;color:var(--ink2);font-weight:500}
      .figs .d{font-size:13.5px} .figs .per{font-size:12.5px} .spark{display:block;margin-top:8px;width:100%;max-width:132px;height:auto}
      body.livefigs .figs .static{display:none} body.livefigs .figs .live{display:block}
      tr.ended th .who::after{content:"· its run has ended";font-weight:400;color:var(--ink2);font-size:13px}
      body>section.note{max-width:1216px;width:calc(100% - 64px);background:#fff;border:1px solid #ecd9bf;border-left:5px solid var(--warn);border-radius:16px;padding:6px 22px 14px;margin-top:40px} .note h2{font-size:22px;margin:12px 0 6px}
      /* the plans */
      .cards{grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:16px}
      .card{background:#fff;border:1px solid #e4e7e1;border-top:5px solid var(--c,#e4e7e1);border-radius:16px;padding:14px 18px}
      /* over time */
      .charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(470px,100%),1fr));gap:18px} .m svg{max-width:100% !important}
      .chart{background:#fff;border:1px solid #e4e7e1;border-radius:16px;padding:14px 16px 8px;margin:0}
      html.js .chart figcaption,html.js .chart .pkey{display:none} .chart .legend.small{margin:2px 0 0}
      body[data-k="val-tot"] .m[data-k~="val-tot"],body[data-k="val-pa"] .m[data-k~="val-pa"],body[data-k="dif-tot"] .m[data-k~="dif-tot"],body[data-k="dif-pa"] .m[data-k~="dif-pa"]{display:block}
      .cap{display:block;font-size:15.5px;font-weight:650} html:not(.js) .cap{display:none} .difnote{display:none} body[data-k^="dif"] .difnote{display:inline;font-weight:400;color:var(--ink2);font-size:13px}
      .ro{display:flex;flex-wrap:wrap;gap:2px 14px;align-items:center;min-height:24px;font-size:13px;margin:2px 0} .ro b{font-weight:700} .ro span{display:inline-flex;align-items:center;gap:5px}
      .ro i{width:9px;height:9px;border-radius:2px;display:inline-block} .ro em{font-style:normal;font-variant-numeric:tabular-nums;font-weight:650}
      .paper{display:none} .ev{display:inline} svg .ghost{display:none} svg.yr .ghost{display:inline;opacity:.22} .bar.later{opacity:.2}
      /* where each ends, structure, how the runs were made */
      .tw{overflow-x:auto} #ends .tw,.run .tw{background:#fff;border:1px solid #e4e7e1;border-radius:16px;padding:6px 14px 10px}
      .rows{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(400px,100%),1fr));gap:16px}
      .srow{background:#fff;border:1px solid #e4e7e1;border-top:5px solid var(--c);border-radius:16px;padding:14px 18px;margin:0}
      html.js .structure{display:none} html.js .mov{display:block} .mov svg{max-width:100% !important} .mov figcaption{font-size:14px;margin:4px 0 2px} .mov .stop{color:var(--ink2);font-weight:400}
      #structure .legend{background:#fff;border:1px solid #e4e7e1;border-radius:12px;padding:8px 14px}
      #method h2{display:flex;align-items:center;gap:16px;flex-wrap:wrap} #method .fold{font-size:14px;letter-spacing:0}
      #method.folded .foldbody{display:none} .run{background:#fff;border:1px solid #e4e7e1;border-radius:16px;padding:12px 18px;margin-top:14px} .run .tw{border:0;padding:0}
      #harvest .block{background:#fff;border:1px solid #e4e7e1;border-radius:16px;padding:12px 18px;margin-top:14px;overflow-x:auto}
      footer{border-top:none;text-align:center;margin-top:56px}
      /* a scenario that stands out */
      body.hl [data-s]:not(.on){opacity:.18} body.hl tr[data-s]:not(.on),body.hl .card[data-s]:not(.on),body.hl .srow[data-s]:not(.on),body.hl .run[data-s]:not(.on){opacity:.35}
      body.pinned .ser.on .upto>path:first-child{stroke-width:3.4}
    }
    @media screen and (prefers-reduced-motion:no-preference){
      [data-s]{transition:opacity .18s ease} .stage img,.figs tr.figrow,.chart{animation:rise .5s ease both} .figs tr.figrow:nth-child(2){animation-delay:.05s} .figs tr.figrow:nth-child(3){animation-delay:.1s}
      @keyframes rise{from{opacity:0;transform:translateY(6px)}}
    }
    @media screen and (max-width:760px){
      html{scroll-padding-top:104px} body>section,body>footer,.solo{padding-left:16px;padding-right:16px}
      .hero{grid-template-columns:minmax(0,1fr);grid-template-areas:"head" "stage" "ctl" "note";padding-top:24px} header h1{font-size:29px}
      h2{font-size:23px;margin-top:44px} .said{font-size:18.5px}
      #bar .inner{padding:6px 12px;gap:4px 10px} .tools{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding-bottom:2px} .tools::-webkit-scrollbar{display:none}
      .chips,.views{flex-wrap:nowrap} .yearctl{margin-left:0;order:-1} .yearctl img{display:none} .yearctl input{width:120px} body>section.note{width:calc(100% - 32px);padding:4px 16px 12px}
      .figs tr.figrow{padding:14px 16px} .figs .v{font-size:21px}
    }
    @page{size:letter portrait;margin:0.55in 0.6in}
    @media print{body{max-width:none;margin:0;padding:0;font-size:12.5px} h2{margin-top:22px;font-size:17px} .said{font-size:14.5px}
      .tip,.xh,.screen,.stage,.yl,.yd,.fold,#bar,#printBtn,.jo{display:none !important} .ghost{display:none} .upto{clip-path:none !important}
      #map h2{font-size:12px;font-weight:600;color:var(--ink2);border:0;margin:10px 0 4px;padding:0}
      thead{display:table-header-group}
      .TEXTURES}`;

  async function download() {
    const scenarios = cmpS();
    if (!scenarios.length) { setStatus('run a scenario first'); return; }
    const { players: drawn, basemapOk } = await allFrames(scenarios);
    const players = drawn.map((p, i) => ({ ...p, color: colorOf(i) }));
    const harvest = harvestHTML(scenarios), one = scenarios.length === 1, title = `Forest Growth Explorer — ${one ? 'scenario report' : 'scenario comparison'}`, tx = textures();
    const now = new Date(), area = areaLine(scenarios);
    const header = `<header><h1><span class="kick">Forest Growth Explorer<span class="dash"> — </span></span><span class="t">${one ? 'scenario report' : 'scenario comparison'}</span></h1>${area ? `<p class="area">${esc(area)}</p>` : ''}
        <p class="when">Made ${esc(now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }))}, ${esc(now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))} · ${scenarios.length} scenario${one ? '' : 's'}</p></header>`;
    const parts = [['map', heroHTML(players, basemapOk, header)], ['glance', glanceHTML(scenarios)], ['notdone', notDoneHTML(scenarios)], ['plans', plansHTML(scenarios)],
      ['overtime', overTimeHTML(scenarios)], ['ends', endsHTML(scenarios)], ['structure', structureHTML(scenarios)],
      ['harvest', harvest ? `<section id="harvest"><h2>Harvest scheduling</h2>${harvest}</section>` : ''], ['method', methodsHTML(scenarios)]];
    const ids = parts.filter(([id, h]) => h.includes(`<section id="${id}"`)).map(([id]) => id);
    // the report's data for its script: the years, each scenario's measures per period (removed: in all up to then), the map frames and their years
    const data = { years: [...new Set(scenarios.flatMap(s => (s.result.cycles || []).map(c => c.elapsed)))].sort((a, b) => a - b),
      figs: FIG.map(([k, , , unit]) => [k, unit]),
      scen: scenarios.map(s => { const c = s.result.cycles || []; let run = 0;
        return { name: s.name, acres: acresOf(s.result) || 0, xs: c.map(x => x.elapsed), v: { ba: c.map(x => +x.ba_ac || 0), carbon: c.map(x => +x.carbon_total || 0), volume: c.map(x => +x.volume || 0), removed: c.map(x => (run += +x.removed_volume || 0)) } }; }),
      frames: players.filter(p => p.frames.length).map((p, i) => { const per = scenarios[i].result.period || scenarios[i].plan.period; return { name: p.name, frames: p.frames.map((f, k) => ({ when: f.when, src: f.src, x: k * per })) }; }) };
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${title}</title><script>document.documentElement.className += ' js';<\/script><style>${STYLE.replace('.TEXTURES', tx.css)}</style></head><body data-k="val-tot">${tx.defs}
      ${parts[0][1]}
      ${barHTML(scenarios, ids, players.some(p => p.frames.length))}
      ${parts.slice(1).map(p => p[1]).join('\n')}
      <footer class="muted">Forest Explorer ${esc((window.FE_VERSION || {}).version || 'unknown')}${(window.FE_VERSION || {}).build ? ' · build ' + esc(window.FE_VERSION.build) : ''}</footer>
      <script>(${reportScript.toString()})(${JSON.stringify(data).replace(/</g, '\\u003c')});<\/script></body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' })), a = document.createElement('a');
    a.href = url; a.download = `scenario-${one ? 'report' : 'comparison'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.html`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
    setStatus(`report downloaded: ${players.reduce((n, p) => n + p.frames.length, 0)} map frames in ${players.length} scenario${players.length === 1 ? '' : 's'}` + (basemapOk ? '' : ' (basemap not available: plain ground)'));
  }
  return { download, viewOf, METRIC_ORDER };
})();
