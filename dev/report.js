'use strict';
/* The downloadable report of a scenario comparison: one self-contained HTML file.

   The map in it is drawn here, not copied from the screen: for every scenario and every cycle one frame = the basemap tiles of the AOI's
   extent, the projected state on top (the stand polygons coloured by value, or the server's pixel image), the AOI outline, the time and the
   colour scale. The frames are embedded as JPEGs and played by a small script in the report (play / pause, a slider, one tab per scenario);
   on paper the first and the last frame of each scenario are printed instead. So the picture does not depend on what the map on screen
   happened to show, on the side panels covering it, or on reading the WebGL canvas.

   Reads the app's state (app.js): aoiParts, aoiStandIds, cmpS(), scenColor, planSummary, activeMetrics, cmpLabel, compareTableHTML, BASEMAPS,
   curBasemap, SIM_MAP_META, PanUI. */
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

  /* ---- the report's parts ---- */
  /* the player: tabs (scenarios), the frame, play / slider / speed; for print, the first and last frame of every scenario */
  function playerHTML(players, basemapOk) {
    if (!players.length || !players.some(p => p.frames.length)) return '';
    const tabs = players.length < 2 ? '' : players.map((p, i) => `<button type="button" class="tab" data-i="${i}" style="--c:${p.color}">${esc(p.name)}</button>`).join('');   // one scenario: nothing to switch
    return `<h2>The area through time</h2>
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
          [].forEach.call(document.querySelectorAll('#player .tab'), function (b, i) { b.classList.toggle('on', i === cur); });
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
      })();<\/script>`;
  }
  /* the metrics over time: one legend, then the charts two to a row in a fixed order */
  function metricsHTML(scenarios) {
    const series = m => scenarios.map((s, i) => ({ name: s.name, color: scenColor(i), pts: (s.result.cycles || []).map(c => ({ x: c.elapsed, y: +c[m] || 0 })) }));
    const shown = METRIC_ORDER.filter(m => activeMetrics().includes(m));
    if (!shown.length) return '';
    return `<h2>Metrics over time</h2><div class="legend">${Charts.linesLegend(series(shown[0]))}</div>
      <div class="grid two">${shown.map(m => `<figure class="chart"><figcaption>${esc(cmpLabel(m))}</figcaption>${Charts.lines(series(m), { W: 440, H: 230, theme: 'light' })}</figure>`).join('')}</div>`;
  }
  /* stand structure: one row per scenario, time running left to right (today, halfway, the end), every panel on the same species colours,
     diameter axis and basal-area scale, so rows and columns can be compared by eye */
  function structureHTML(scenarios) {
    const rows = scenarios.map((s, i) => {
      const dist = s.result.dist; if (!dist || !dist.length) return null;
      const last = dist.length - 1, cycles = [...new Set([0, Math.round(last / 2), last])], period = s.result.period || s.plan.period;
      return { name: s.name, color: scenColor(i), panels: cycles.map(c => ({ when: c === 0 ? 'today' : `+${c * period} yr`, cells: Charts.perAcre(dist[c], s.result.sim_acres != null ? s.result.sim_acres : s.result.acres) })) };      // (the run's cells are totals over its acres)
    }).filter(Boolean);
    if (!rows.length) return '';
    const lists = rows.flatMap(r => r.panels.map(p => p.cells)), species = Charts.speciesColors(lists), axis = Charts.dbhClasses(lists);
    const ymax = Math.max(1e-9, ...lists.map(cells => Charts.dbhMax(cells, species.order)));
    const columns = Math.max(...rows.map(r => r.panels.length));
    const body = rows.map(r => `<div class="rowhead" style="color:${r.color}">${esc(r.name)}</div>`
      + r.panels.map(p => `<figure class="chart"><figcaption>${esc(p.when)}</figcaption>${Charts.speciesDbh(p.cells, { W: 300, H: 210, theme: 'light', species, axis, ymax })}</figure>`).join('')
      + '<div></div>'.repeat(columns - r.panels.length)).join('');
    return `<h2>Stand structure through time</h2>
      <div class="muted">Basal area (ft²/ac) by diameter class and species. Each row is a scenario; time runs left to right. All panels share one scale.</div>
      <div class="legend">${Charts.speciesLegend(species, 'light')}</div>
      <div class="structure" style="--cols:${columns}">${body}</div>`;
  }
  function harvestHTML(scenarios) {
    return scenarios.map((s, i) => {
      const b = s.result && s.result.bau;
      const bau = b ? `<h3 style="color:${scenColor(i)}">${esc(s.name)} — business as usual</h3><div>${PanUI.bauHTML(b)}</div>` : '';
      const p = s.result && s.result.ppe; if (!p) return bau;
      const rows = (p.cycles || []).map(c => `<tr><td>+${c.elapsed} yr</td><td>${c.ncut}/${c.nstands}</td><td>${fmt(c.resource, 0)}</td><td>${fmt(c.target, 0)}</td><td>${Math.round(c.pct_of_target)}%</td></tr>`).join('');
      const c = (Plan.fromAny(s.plan).actions || []).find(x => x.kind === 'harvest' && x.stands.rank === 'budget'), a = c ? c.stands.budget : {};
      return bau + `<h3 style="color:${scenColor(i)}">${esc(s.name)} — harvest budget across stands (FVSjl)</h3>
        <div class="muted">${esc(p.variant)} · ${p.nplots} stands${p.nexcluded ? ` · ${p.nexcluded} excluded (other variant)` : ''} · target <code>${esc(a.target_expr || '')}</code> · priority <code>${esc(a.priority_expr || '')}</code> · credit <code>${esc(a.credit_expr || '')}</code></div>
        <table><tr><th>when</th><th>stands cut</th><th>resource</th><th>target</th><th>% of target</th></tr>${rows}</table>`;
    }).filter(Boolean).join('');
  }
  function scenariosHTML(scenarios) {
    const vegetation = s => (s.veg === 'stands-ae') ? 'vegetation: delineated stands, stand tables of the AlphaEarth-anchored vegetation map, simulated per stand'
      : (s.veg === 'stands-gen') ? 'vegetation: delineated stands, generated vegetation, simulated per stand'
      : (s.veg === 'stands-mixed') ? `vegetation: ${s.vegName || 'the data source'}; stands and drawn patches together, each polygon simulated on its own (a stand of that source with its own stand table, any other polygon read from the source)`
      : (s.veg === 'stands' || (s.result && s.result.stands)) ? `vegetation: delineated stands read from ${s.vegName || 'the data source'}, simulated per stand` : `vegetation: ${s.vegName || 'TreeMap 2022 pixels'}`;
    return `<h2>${scenarios.length === 1 ? 'Scenario' : 'Scenarios'}</h2><ol class="scenarios">` + scenarios.map((s, i) => {
      const g = Messages.group((s.result && s.result.warnings) || []), say = (h, l) => l.length ? `<div class="muted">${h}: ${l.map(r => esc(r.text)).join(' ')}</div>` : '';     // the run's messages in plain words (messages.js)
      const warnings = say('Not done as asked', g.problem) + say('Data filled in', g.data) + say('How this run was made', g.method);
      return `<li><b style="color:${scenColor(i)}">${esc(s.name)}</b> — ${esc(planSummary(s.plan))} · ${s.plan.cycles} × ${s.plan.period} yr
        <div class="muted">${esc(vegetation(s))} · ${esc(PanUI.scenMeta(s))}</div>${warnings}</li>`; }).join('') + '</ol>';
  }

  const STYLE = `:root{--muted:#6b7280} body{font:14px system-ui,sans-serif;color:#0f1a14;background:#fff;max-width:980px;margin:24px auto;padding:0 16px}
    h1{font-size:21px;margin-bottom:2px} h2{font-size:16px;margin:30px 0 8px;padding-top:10px;border-top:1px solid #e5e7eb} h3{font-size:14px;margin:18px 0 4px}
    table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px} th,td{text-align:left;padding:4px 8px;border-bottom:1px solid #e5e7eb}
    .muted{color:#6b7280;font-size:12px} code{background:#f3f4f6;padding:1px 4px;border-radius:3px} figure{margin:0}
    .legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:#374151;margin:6px 0 10px}
    .legend span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap} .sw{width:10px;height:10px;border-radius:2px;display:inline-block}
    .grid.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 18px}
    .chart figcaption{font-size:12px;font-weight:600;color:#374151;margin-bottom:2px}
    .structure{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));gap:6px 14px;margin-top:6px}
    .structure .rowhead{grid-column:1/-1;font-weight:600;font-size:13px;margin-top:10px;padding-top:6px;border-top:1px dashed #e5e7eb}
    .scenarios{padding-left:20px} .scenarios li{margin:6px 0}
    .player{border:1px solid #e5e7eb;border-radius:8px;padding:10px;background:#f9fafb}
    .player .tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
    .player .tab{font:inherit;font-size:13px;padding:4px 10px;border-radius:14px;border:1px solid #d1d5db;background:#fff;cursor:pointer;border-left:6px solid var(--c)}
    .player .tab.on{background:#0f1a14;color:#fff;border-color:#0f1a14;border-left-color:var(--c)}
    .player #plFrame{width:100%;display:block;border-radius:4px;background:#dde3de;aspect-ratio:${FRAME_W}/${FRAME_H}}
    .player .ctl{display:flex;align-items:center;gap:10px;margin-top:8px;font-size:13px;flex-wrap:wrap}
    .player .ctl button{font:inherit;padding:5px 12px;border-radius:6px;border:1px solid #0f1a14;background:#0f1a14;color:#fff;cursor:pointer;min-width:92px}
    .player .ctl input[type=range]{flex:1;min-width:140px} .player output{min-width:150px;font-variant-numeric:tabular-nums}
    .player .stills{display:none}
    button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
    @media (max-width:640px){.grid.two{grid-template-columns:1fr} .structure{grid-template-columns:1fr}}
    @media print{body{margin:0;max-width:none} h2{break-after:avoid} .chart,.player figure,tr{break-inside:avoid}
      .player{border:none;padding:0;background:none} .player .tabs,.player .ctl,.player #plFrame{display:none}
      .player .stills{display:grid;grid-template-columns:repeat(2,1fr);gap:8px} .player .stills img{width:100%} .player .stills figcaption{font-size:11px;color:#374151}}`;

  async function download() {
    const scenarios = cmpS();
    if (!scenarios.length) { setStatus('run a scenario first'); return; }
    const { players, basemapOk } = await allFrames(scenarios);
    const engines = [...new Set(scenarios.map(s => s.engine || 'fvs'))];
    const unit = isStandSrc() ? 'polygon' : 'patch', summary = el('cards') ? el('cards').innerText.replace(/\n+/g, ' · ') : '';
    const harvest = harvestHTML(scenarios), one = scenarios.length === 1, title = `Forest Growth Explorer — ${one ? 'scenario report' : 'scenario comparison'}`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${title}</title><style>${STYLE}</style></head><body>
      <h1>${title}</h1>
      <div class="muted">Generated ${new Date().toLocaleString()} · ${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'} · ${aoiParts.length} ${unit}${aoiParts.length === 1 ? '' : unit === 'patch' ? 'es' : 's'}</div>
      ${playerHTML(players, basemapOk)}
      ${scenariosHTML(scenarios)}
      ${metricsHTML(scenarios)}
      ${structureHTML(scenarios)}
      <h2>${one ? 'Where the scenario ends' : 'Where each scenario ends'}</h2>${compareTableHTML()}
      ${harvest ? '<h2>Harvest scheduling</h2>' + harvest : ''}
      <h2>Engines</h2><ul>${engines.map(id => `<li><b>${esc(PanUI.engineLabel(id))}</b> — ${esc(PanUI.engineDetail(id))}</li>`).join('')}</ul>
      ${summary ? `<div class="muted" style="margin-top:18px">Area of interest as shown when the report was made: ${esc(summary)}</div>` : ''}
      <div class="muted" style="margin-top:18px;border-top:1px solid #ccc;padding-top:6px">Forest Explorer ${esc((window.FE_VERSION || {}).version || 'unknown')}${(window.FE_VERSION || {}).build ? ' · build ' + esc(window.FE_VERSION.build) : ''}</div>
      </body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' })), a = document.createElement('a');
    a.href = url; a.download = `scenario-${one ? 'report' : 'comparison'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.html`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
    setStatus(`report downloaded: ${players.reduce((n, p) => n + p.frames.length, 0)} map frames in ${players.length} scenario${players.length === 1 ? '' : 's'}` + (basemapOk ? '' : ' (basemap not available: plain ground)'));
  }
  return { download, viewOf, METRIC_ORDER };
})();
