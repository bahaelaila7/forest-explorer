'use strict';
/* Optional layer "Stands (delineated)": stand polygons from the standmap pipeline (standmap project: TreeMap + SOLUS + AlphaEarth
   2022/2025 segmentation, cut by roads / water / parcels, recent clear-cuts kept as their own stands). Static GeoJSON per prototype area
   (public/stands/<area>.geojson, EPSG:4326), a county's stands at a time, or every county as tiles. Click a stand → its attributes.
   The stands SELECTED are the stands among the polygons of the area of interest (app.js aoiParts / aoiStandIds, beside drawn and uploaded patches):
   "Simulate this stand" makes the stand alone the AOI; a Shift-click (a plain click with "Click adds stands"), the popup's "Add to the area of
   interest" and "Select stands in polygon" add stands to it, with their whole outlines, across counties. The data source gives every polygon its
   vegetation (app.js partVeg); with a stand among them every polygon is simulated on its own (POST /api/simulate with `stands`) and showSim()
   colours the polygons per cycle (instead of the pixel raster). */
/* Shared "info on click" display (stands + prototype layers): popup at the click | a draggable info box | off. Remembered per browser. */
const InfoUI = (() => {
  const KEY = window.feName ? feName('feInfoMode') : 'feInfoMode'; let mode = 'popup', box = null, popup = null;
  try { mode = localStorage.getItem(KEY) || 'popup'; } catch (e) { /* storage unavailable: default */ }
  function ensureBox() {
    if (box) return box;
    box = document.createElement('div'); box.className = 'infobox'; box.hidden = true;
    box.innerHTML = '<div class="infobox-h" title="Drag to move"><span class="infobox-t"></span><button type="button" class="infobox-x" aria-label="Close">×</button></div><div class="infobox-b"></div>';
    map.getContainer().appendChild(box);
    box.querySelector('.infobox-x').onclick = () => { box.hidden = true; };
    const h = box.querySelector('.infobox-h'); let sx = 0, sy = 0, ox = 0, oy = 0, drag = false;
    h.addEventListener('mousedown', ev => { if (ev.target.classList.contains('infobox-x')) return; drag = true; sx = ev.clientX; sy = ev.clientY; ox = box.offsetLeft; oy = box.offsetTop; ev.preventDefault(); });
    window.addEventListener('mousemove', ev => { if (drag) { box.style.left = (ox + ev.clientX - sx) + 'px'; box.style.top = (oy + ev.clientY - sy) + 'px'; } });
    window.addEventListener('mouseup', () => { drag = false; });
    return box;
  }
  /* show the info; returns the element holding the html (to wire buttons) or null when off */
  function show(lngLat, title, html) {
    if (mode === 'off') return null;
    if (popup) { popup.remove(); popup = null; }
    if (mode === 'box') { const b = ensureBox(); b.querySelector('.infobox-t').textContent = title; b.querySelector('.infobox-b').innerHTML = html; b.hidden = false; return b; }
    popup = new maplibregl.Popup({ maxWidth: '340px' }).setLngLat(lngLat).setHTML(html).addTo(map); return popup.getElement();
  }
  function close() { if (popup) { popup.remove(); popup = null; } if (box) box.hidden = true; }
  function setMode(m) { mode = m; try { localStorage.setItem(KEY, m); } catch (e) { /* not persisted */ } close(); document.querySelectorAll('.infoModeSel').forEach(s => { s.value = m; }); }
  const selectHtml = () => `<label class="field">Info on click</label><select class="infoModeSel" title="Where the attributes of a clicked stand / feature appear">
    <option value="popup"${mode === 'popup' ? ' selected' : ''}>popup at the click</option><option value="box"${mode === 'box' ? ' selected' : ''}>info box (drag to move)</option>
    <option value="off"${mode === 'off' ? ' selected' : ''}>off</option></select>`;
  function wire(root) { root.querySelectorAll('.infoModeSel').forEach(s => { s.onchange = e => setMode(e.target.value); }); }
  return { show, close, setMode, selectHtml, wire };
})();
const StandsUI = (() => {
  const SRC = 'stands', L_FILL = 'stands-fill', L_LINE = 'stands-line', L_SEL = 'stands-sel';
  const AREAS = [{ id: 'baker_fl', label: 'Baker County, FL (prototype)', url: '/stands/baker_fl.geojson' }];   // + every stand run of /proto/manifest.json (init)
  const STATUS = { 1: ['forest', '#2e7d32'], 2: ['harvested (loss since 2017)', '#e65100'], 3: ['regenerating', '#f9a825'], 4: ['forest (not in TreeMap)', '#6a1b9a'],
                   5: ['open in LANDFIRE 2022, was forest, not converted (stand added)', '#1565c0'],
                   6: ['riparian (stream, shore or floodplain forest)', '#00838f'] };   // 6: standmap G78, forest land in the riparian zone: stands of its own (`riparian` 1 in the layer)   // 5: standmap g32, on ground open in LANDFIRE's 2022 heights that no stand covered (mostly regrown: G55 am. 18)
  const S = { on: false, data: null, area: AREAS[0], popup: null, color: 'status', byId: new Map(), simOn: false, simPopup: null, ready: false };
  const L_RIP = 'stands-rip';                                     // riparian stands: a teal dashed outline under every colouring
  const MAX_SEL = () => maxUnits();                                           // polygons of the AOI simulated one by one (server limit MAX_STANDS; app.js MAX_UNITS)
  /* the stands selected are the stands among the AOI's polygons (app.js aoiStandIds): the AOI keeps their outlines, so stands of several counties
     and drawn patches go together, and the selection outlives a change of the area shown */
  const sel = () => new Set(aoiStandIds.filter(id => id != null));
  const L_PICK = 'stands-pick', L_PICKL = 'stands-pickline', SIM_SRC = 'simstands', L_SIMF = 'simstands-fill', L_SIML = 'simstands-line';
  /* the stands of every county as ONE tiled layer (standmap g41_stand_tiles.py, G59): the area 'tiles'. The browser reads only the tiles in view,
     by byte range, from /countystands/stands.pmtiles; below the tiles' least zoom a small file of county outlines with their means is drawn. A
     tile holds a stand's numbers and its outline cut at the tile's edges: to simulate a stand, its outline is read from its county's file (whole); the layer shown stays. */
  const OV_SRC = 'stands-ov', L_OVF = 'stands-ov-fill', L_OVL = 'stands-ov-line', TILES_ID = 'tiles';
  const isTiles = () => !!S.area.tiles;
  let maps = [{ id: '', title: '', colors: [] }];                  // the stand maps there are: with a server its one; streamed, those of the bundles (/countystands/maps.json)
  const declared = () => maps.flatMap(m => m.colors || []);        // numbers of the stands a map brings with it ({ name, label, units, lo, hi }), beside those known here
  const RAMPS = { greens: ['#f7fcf5', '#c7e9c0', '#74c476', '#238b45', '#00441b'], viridis: ['#440154', '#414487', '#2a788e', '#22a884', '#7ad151', '#fde725'],
                  magma: ['#000004', '#3b0f70', '#8c2981', '#de4968', '#fe9f6d', '#fcfdbf'] };
  const isStandsMode = () => { const e = document.getElementById('stClickSel'); return !!(e && e.checked); };   // a plain click on a stand adds / removes it (else: Shift-click)
  const $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const f1 = v => (v == null || Number.isNaN(+v)) ? '–' : (+v).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const say = t => { const e = $('stStatus'); if (e) e.textContent = t; };

  function colorExpr(overview = false) {
    if (overview && (S.color === 'status' || !(S.area.rec.means || []).includes(S.color))) return '#5d7f68';     // a county has no status and no mean of this number
    if (S.color === 'status') return ['match', ['get', 'status'], 1, STATUS[1][1], 2, STATUS[2][1], 3, STATUS[3][1], 4, STATUS[4][1], 5, STATUS[5][1], 6, STATUS[6][1], '#888'];
    const ramps = { BALIVE: [0, 150], STANDHT: [0, 100], QMD: [0, 16], CANOPYPCT: [0, 100], GEN_BA: [0, 150], GEN_TPA: [0, 600], GEN_QMD: [0, 16], GEN_BA_SD: [0, 100], AE_BA: [0, 150], AE_TPA: [0, 600], AE_QMD: [0, 16], AE_SOFT: [0, 1], BARE: [0, 1], OPEN22: [0, 1] };
    const own = declared().find(c => c.name === S.color); if (own) ramps[S.color] = [own.lo, own.hi];
    const [lo, hi] = ramps[S.color] || [0, 1], pal = (S.color === 'BARE' || S.color === 'OPEN22') ? BARE_RAMP : ['#f7fcb9', '#41ab5d', '#004529'];
    return ['case', ['==', ['typeof', ['get', S.color]], 'number'],
      ['interpolate', ['linear'], ['get', S.color], lo, pal[0], (lo + hi) / 2, pal[1], hi, pal[2]], '#bbbbbb'];
  }
  const BARE_RAMP = ['#f2f0eb', '#f4a259', '#9c3a06'];          // share of a stand that is bare former forest: pale to burnt orange
  function legend() { legendOnly(); line(); }
  function legendOnly() {
    const el = $('stLegend'); if (!el) return;
    if (S.color === 'status') { el.innerHTML = Object.values(STATUS).map(([l, c]) => `<span class="stkey"><i style="background:${c}"></i>${esc(l)}</span>`).join(''); return; }
    if (S.color === 'BARE') { el.innerHTML = `<span class="stramp" style="background:linear-gradient(90deg,${BARE_RAMP.join(',')})"></span> share of the stand that is bare forest land (cleared in the last years, not converted): 0 to 1; grey = not read`; return; }
    if (S.color === 'OPEN22') { el.innerHTML = `<span class="stramp" style="background:linear-gradient(90deg,${BARE_RAMP.join(',')})"></span> share of the stand that is open in LANDFIRE's 2022 heights (2016's carried forward: mostly regrown since): 0 to 1; grey = not read`; return; }
    const u = { BALIVE: 'ft²/ac', STANDHT: 'ft', QMD: 'in', CANOPYPCT: '%', GEN_BA: 'ft²/ac', GEN_TPA: 'trees/ac', GEN_QMD: 'in', GEN_BA_SD: 'ft²/ac', AE_BA: 'ft²/ac', AE_TPA: 'trees/ac', AE_QMD: 'in', AE_SOFT: 'share' }[S.color] || (declared().find(c => c.name === S.color) || {}).units || '';
    el.innerHTML = `<span class="stramp"></span> ${esc($('stColor').selectedOptions[0] ? $('stColor').selectedOptions[0].textContent.trim() : S.color)} (${u}); grey = ${/^AE_/.test(S.color) ? 'no value' : 'no TreeMap pixels (e.g. harvested)'}`;
  }
  async function load() {
    if (isTiles()) { S.data = null; S.byId = new Map(); return null; }       // nothing is loaded whole: the map asks for the tiles in view
    say('loading stands…');
    const a = S.area, r = await fetch(a.url); if (!r.ok) throw new Error('stands file not found: ' + a.url);
    const got = await r.json(); if (S.area !== a) return load();               // another area was chosen meanwhile: its stands, not these
    S.data = got; S.byId = new Map(S.data.features.map(f => [f.properties.stand_id, f])); return S.data;
  }
  function addLayers() {
    const before = map.getLayer('aoi-fill') ? 'aoi-fill' : undefined;          // below the AOI so a selected stand-AOI stays visible
    const rec = S.area.rec, sl = isTiles() ? { 'source-layer': rec.layer, minzoom: rec.minzoom } : {};
    if (isTiles()) {
      if (!S.protocol) { S.protocol = new pmtiles.Protocol(); maplibregl.addProtocol('pmtiles', S.protocol.tile); }
      if (!map.getSource(OV_SRC)) map.addSource(OV_SRC, { type: 'geojson', data: S.area.base + rec.overview });
      if (!map.getLayer(L_OVF)) map.addLayer({ id: L_OVF, type: 'fill', source: OV_SRC, maxzoom: rec.minzoom, paint: { 'fill-color': colorExpr(true), 'fill-opacity': 0.45 } }, before);
      if (!map.getLayer(L_OVL)) map.addLayer({ id: L_OVL, type: 'line', source: OV_SRC, paint: { 'line-color': '#1b1b1b', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.4, 12, 1.6] } }, before);
      if (!map.getSource(SRC)) map.addSource(SRC, { type: 'vector', url: `pmtiles://${location.origin}${S.area.base}${rec.file}`, promoteId: 'stand_id' });
    } else if (!map.getSource(SRC)) map.addSource(SRC, { type: 'geojson', data: S.data, promoteId: 'stand_id' });
    const add = (o) => map.addLayer({ ...o, ...sl }, before);
    if (!map.getLayer(L_FILL)) add({ id: L_FILL, type: 'fill', source: SRC, paint: { 'fill-color': colorExpr(), 'fill-opacity': 0.45 } });
    if (!map.getLayer(L_LINE)) add({ id: L_LINE, type: 'line', source: SRC, paint: { 'line-color': '#1b1b1b', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.2, 14, 1.2] } });
    if (!map.getLayer(L_RIP)) add({ id: L_RIP, type: 'line', source: SRC, filter: ['any', ['==', ['get', 'riparian'], 1], ['==', ['get', 'status'], 6]],
                                     paint: { 'line-color': '#26c6da', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 14, 2.4], 'line-dasharray': [2, 1.5] } });
    if (!map.getLayer(L_PICK)) add({ id: L_PICK, type: 'fill', source: SRC, filter: pickFilter(), paint: { 'fill-color': '#00e5ff', 'fill-opacity': 0.25 } });
    if (!map.getLayer(L_PICKL)) add({ id: L_PICKL, type: 'line', source: SRC, filter: pickFilter(), paint: { 'line-color': '#00e5ff', 'line-width': 2.5 } });
    if (!map.getLayer(L_SEL)) add({ id: L_SEL, type: 'line', source: SRC, filter: ['==', ['get', 'stand_id'], -1], paint: { 'line-color': '#00e5ff', 'line-width': 3 } });
  }
  function removeLayers() {
    for (const l of [L_SEL, L_PICKL, L_PICK, L_RIP, L_LINE, L_FILL, L_OVL, L_OVF]) if (map.getLayer(l)) map.removeLayer(l);
    for (const src of [SRC, OV_SRC]) if (map.getSource(src)) map.removeSource(src);
    InfoUI.close();
  }
  function bbox(fc) {
    let w = 180, s = 90, e = -180, n = -90;
    const walk = c => { if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk); };
    fc.features.forEach(f => walk(f.geometry.coordinates)); return [[w, s], [e, n]];
  }
  /* TreeMap's numbers of a stand. A stand map made without TreeMap (the one cut on the generated vegetation) holds none of them: its popup shows
     none and its colour menu offers none (the record of its tiles says what its stands hold) */
  const TM_FIELDS = ['BALIVE', 'STANDHT', 'QMD', 'TPA_LIVE', 'CANOPYPCT', 'SOFTWOOD_FRAC', 'tm_frac', 'tm_main', 'tm_share', 'tm_n'];
  function fitColors(a) {
    const og = $('stColorTM'); if (!og || !a) return;
    const t = a.tiles ? a : AREAS.find(x => x.tiles && (x.pre || '') === (a.pre || '') && (x.nth || 0) === (a.nth || 0)), keep = t && t.rec && t.rec.keep;
    const none = Array.isArray(keep) && !TM_FIELDS.some(k => keep.includes(k)); og.hidden = og.disabled = none;
    if (none && TM_FIELDS.includes(S.color)) { S.color = keep.includes('AE_BA') ? 'AE_BA' : 'status'; $('stColor').value = S.color; legend(); }
  }
  function popupHtml(p) {
    const st = STATUS[p.status] ? STATUS[p.status][0] : p.status;
    const tm = TM_FIELDS.some(k => p[k] !== undefined);          // a stand map made without TreeMap holds none of TreeMap's numbers: nothing of TreeMap is shown for it
    const rows = [['status', st], p.riparian === 1 ? ['zone', 'Riparian'] : null, ['area', f1(p.area_ha) + ' ha'], p.loss_year ? ['harvest (loss) year', p.loss_year] : null,
      ...(tm ? [['basal area (TreeMap 2022)', f1(p.BALIVE) + ' ft²/ac'], ['stand height (TreeMap 2022)', f1(p.STANDHT) + ' ft'], ['QMD (TreeMap 2022)', f1(p.QMD) + ' in'], ['live TPA (TreeMap 2022)', f1(p.TPA_LIVE)],
        ['canopy cover (TreeMap 2022)', f1(p.CANOPYPCT) + ' %'], ['softwood share (BA; TreeMap 2022)', f1(100 * (p.SOFTWOOD_FRAC ?? NaN)) + ' %'],
        ['TreeMap pixels', f1(100 * (p.tm_frac ?? 0)) + ' % of the stand']] : []),
      p.BARE != null ? [`bare forest land (cleared ${p.BARE_YEARS || 'in the last years'}, not converted)`, f1(100 * p.BARE) + ' % of the stand'] : null,
      p.OPEN22 != null ? ['open in LANDFIRE 2022 (mostly regrown)', f1(100 * p.OPEN22) + ' % of the stand'] : null,
      p.AE_BA != null ? ['AlphaEarth-anchored map', `BA ${f1(p.AE_BA)} ft²/ac · ${f1(p.AE_TPA)} TPA · QMD ${f1(p.AE_QMD)} in · softwood ${f1(100 * p.AE_SOFT)} % · most basal area: ${p.AE_DOM}`] : null,
      p.AE_AGE != null ? [`stand age (${p.AE_AGE_FROM === 'cleared' ? 'years since the clearing on record' : 'bank-weighted'}; given to the harvest generators)`, f1(p.AE_AGE) + ' yr'] : null,
      p.AE_PLANTED != null ? ['chance of being planted (a harvest run draws the origin from it)', f1(100 * p.AE_PLANTED) + ' %'] : null,
      p.AE_TYPE != null ? ['largest forest type (to look at; not given to the engines)', p.AE_TYPE] : null,
      p.GEN_BA != null ? ['generative (prototype)', `BA ${f1(p.GEN_BA)} ± ${f1(p.GEN_BA_SD)} ft²/ac · ${f1(p.GEN_TPA)} TPA · QMD ${f1(p.GEN_QMD)} in`] : null, tm ? ['TreeMap plots', `${p.tm_n ?? 0} (main ${f1(100 * (p.tm_share ?? 0))} %)`] : null,
      ['available water 0–30 cm', p.awc030 == null ? '–' : `${f1(300 * p.awc030)} mm (${(+p.awc030).toFixed(3)} cm/cm)`], ['clay / sand 0–30 cm', `${f1(p.clay030)} / ${f1(p.sand030)} %`]].filter(Boolean);
    for (const c of declared()) if (p[c.name] != null) rows.push([c.label, `${f1(p[c.name])} ${c.units || ''}`]);
    return `<div class="stpop"><b>Stand ${p.stand_id}</b><table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
      <button type="button" class="btn" id="stSim" title="This stand alone becomes the area of interest${tm && p.status === 2 && !(p.tm_frac > 0) ? ' (harvested stand: no TreeMap pixels; on the TreeMap source there is no vegetation for it)' : ''}">Simulate this stand</button>
      <button type="button" class="btn sec" id="stAdd" style="margin-top:6px" title="Add this stand to the polygons of the area of interest, or take it out (the same as a Shift-click on it)">${sel().has(p.stand_id) ? 'Remove from the area of interest' : 'Add to the area of interest'}</button></div>`;
  }
  const pickFilter = () => ['in', ['get', 'stand_id'], ['literal', [...sel()]]];
  function refreshPick() {                                         // (app.js calls it whenever the AOI's polygons change)
    for (const l of [L_PICK, L_PICKL]) if (map.getLayer(l)) map.setFilter(l, pickFilter());
    const n = sel().size, c = $('stSelCount'); if (c) c.textContent = `${n} stand${n === 1 ? '' : 's'} selected`;
  }
  const full = () => { if (aoiParts.length < MAX_SEL()) return false; setStatus(`at most ${MAX_SEL()} polygons are simulated one by one — remove one first`); return true; };
  function toggleStand(id, f) {                                    // a stand joins the AOI's polygons with its whole outline, or leaves them (app.js)
    if (sel().has(id)) { removeStandPart(id); return; }
    if (full()) return;
    noteStandRiparian(f); addStandParts([[id, f.geometry]]);
  }
  function centroid(f) {                                          // area-weighted centroid of the largest polygon's outer ring
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    let best = null, ba = -1;
    for (const pl of polys) { const r = pl[0]; let a = 0, cx = 0, cy = 0;
      for (let i = 0, n = r.length - 1; i < n; i++) { const k = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; a += k; cx += (r[i][0] + r[i + 1][0]) * k; cy += (r[i][1] + r[i + 1][1]) * k; }
      if (Math.abs(a) > ba) { ba = Math.abs(a); best = a ? [cx / (3 * a), cy / (3 * a)] : r[0]; } }
    return best;
  }
  function inRing(pt, ring) { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; } return c; }
  /* is a point inside a polygon or multipolygon (its holes left out)? The edges are sorted into bands of latitude once, so that an outline of many
     thousand points (a national forest) answers for many thousand stands */
  function insideOf(geom) {
    const rings = (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).flat(), b = [Infinity, Infinity, -Infinity, -Infinity], N = 1024;
    const boxes = (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).map(p => { const q = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of p[0]) { q[0] = Math.min(q[0], x); q[1] = Math.min(q[1], y); q[2] = Math.max(q[2], x); q[3] = Math.max(q[3], y); } return q; });
    for (const q of boxes) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); }
    const h = (b[3] - b[1]) / N || 1, band = y => Math.min(N - 1, Math.max(0, Math.floor((y - b[1]) / h))), bands = Array.from({ length: N }, () => []);
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const e = [r[i][0], r[i][1], r[j][0], r[j][1]]; if (e[1] === e[3]) continue; for (let k = band(Math.min(e[1], e[3])), t = band(Math.max(e[1], e[3])); k <= t; k++) bands[k].push(e); }
    const has = pt => { if (pt[0] < b[0] || pt[0] > b[2] || pt[1] < b[1] || pt[1] > b[3]) return false; let c = false; for (const [xi, yi, xj, yj] of bands[band(pt[1])]) if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; return c; };
    /* may it reach into a box? (one of its polygons' bounds meets the box, and it has an edge there, or the box lies inside it) */
    const meets = q => { if (!boxes.some(p => p[0] <= q[2] && p[2] >= q[0] && p[1] <= q[3] && p[3] >= q[1])) return false; if (has([q[0], q[1]]) || has([(q[0] + q[2]) / 2, (q[1] + q[3]) / 2])) return true;
      for (let k = band(q[1]), t = band(q[3]); k <= t; k++) for (const e of bands[k]) if (Math.min(e[0], e[2]) <= q[2] && Math.max(e[0], e[2]) >= q[0] && Math.min(e[1], e[3]) <= q[3] && Math.max(e[1], e[3]) >= q[1]) return true; return false; };
    return { has, meets };
  }
  /* the stands whose centre lies inside the polygons (drawn, or of an uploaded file) join the AOI. `what`: how the status line calls them. A county's
     layer, or the tiles: every county of that stand map the polygons reach into is read, one after the other. More stands than one run takes: as many as it
     takes, spread evenly over the stands' numbers, and the status line says how many and what share of the area. -> the number added */
  async function selectInPolygon(geom, what = 'the polygon') {
    const at = insideOf(geom), have = sel(), list = [], start = S.area, pre = start.pre || ''; let had = 0;
    const take = fs => { for (const f of fs) { const c = centroid(f); if (!c || !at.has(c)) continue; if (have.has(f.properties.stand_id)) had++; else { noteStandRiparian(f); list.push([f.properties.stand_id, f.geometry, f.properties.area_ha || 0]); } } };
    try {
      if (isTiles() || start.id.startsWith(pre + 'county:')) {
        const under = AREAS.filter(a => a.id.startsWith(pre + 'county:') && a.bounds && at.meets(a.bounds)); let k = 0;
        for (const a of under) { setStatus(`reading the stands inside ${what}… county ${++k} of ${under.length} (${a.label})`); take((await wholeCounty(a)).values()); if (S.area !== start) { setStatus('another stand map was chosen meanwhile: no stand was added'); return 0; } }
      } else { if (!S.data) await load(); if (!S.data || S.area !== start) return 0; take(S.data.features); }
    } catch (err) { setError('error', err); return 0; }
    const room = Math.max(0, MAX_SEL() - aoiParts.length), n = list.length, ha = v => v.reduce((a, x) => a + x[2], 0); let got = list;
    if (n > room) { list.sort((a, b) => a[0] - b[0]); got = Array.from({ length: room }, (_, i) => list[Math.floor((i + 0.5) * n / room)]); }
    if (got.length) addStandParts(got.map(([id, g]) => [id, g]));
    const s = k => `${k.toLocaleString()} stand${k === 1 ? '' : 's'}`;
    const msg = !n ? (had ? `the ${s(had)} inside ${what} are already in the area of interest` : `no stand of this stand map has its centre inside ${what}`)
      : n > room ? `${s(n)} have their centre inside ${what}; one run takes ${MAX_SEL().toLocaleString()} polygons, so ${got.length.toLocaleString()} were added, spread evenly over them (${Math.round(100 * ha(got) / Math.max(ha(list), 1e-9))} % of their area)`
      : `${s(n)} added: those with their centre inside ${what}`;
    say(msg); setStatus(msg); S.said = got.length ? msg : null; return got.length;
  }
  /* what the last selection did, once: the AOI's own message would otherwise write over it (app.js submitAoiUnion) */
  const said = () => { const m = S.said; S.said = null; return m; };
  function clearSelection() { clearStandParts(); }                // the stands leave the AOI; drawn and uploaded patches stay
  /* the click that adds a stand to the selection: with Shift, Ctrl or ⌘ held (app.js switches the map's shift-drag box zoom off, which
     would otherwise swallow a shift-click) */
  const addKey = e => { const o = e.originalEvent || {}; return !!(o.shiftKey || o.ctrlKey || o.metaKey); };
  /* Stands with their whole outlines. A county's layer holds them; the tiles of all counties hold them cut at the tiles' edges, so there they are read
     from the county's file, beside the map: the layer shown stays as it is. The last files read are kept. */
  const countyFiles = new Map();
  async function wholeCounty(a) {                                  // -> Map(stand id -> its feature)
    let got = countyFiles.get(a.id);
    if (!got) {
      got = (async () => { const r = await fetch(a.url); if (!r.ok) throw new Error('stands file not found: ' + a.url); return new Map((await r.json()).features.map(f => [f.properties.stand_id, f])); })();
      got.catch(() => countyFiles.delete(a.id)); if (countyFiles.size >= 4) countyFiles.delete(countyFiles.keys().next().value);
    }
    countyFiles.delete(a.id); countyFiles.set(a.id, got); return got;      // (the one used last stands last)
  }
  async function whole(id) {                                       // a stand's feature, or null with the reason in the status line
    if (!isTiles()) { const f = S.byId.get(id); if (!f) setStatus(`stand ${id} is not in the stands layer shown`); return f || null; }
    const from = S.area.pre || '', a = AREAS.find(x => x.id === from + 'county:' + String(Math.floor(id / S.area.rec.id_step)).padStart(5, '0'));
    if (!a) { setStatus(`stand ${id}: its county's layer is not in the list`); return null; }
    try {
      setStatus(`reading the outline of stand ${id}…`); const f = (await wholeCounty(a)).get(id); if ((S.area.pre || '') !== from) return null;      // (another stand map was chosen meanwhile)
      setStatus(f ? `stand ${id} (${a.label})` : `stand ${id} is not in the layer of ${a.label}`); return f || null;
    } catch (err) { setError('error', err); return null; }
  }
  async function shiftAdd(id) {                                  // shift-click: add / remove a stand to the simulation selection (switches to stands mode)
    const f = sel().has(id) ? null : await whole(id); if (!f && !sel().has(id)) return;      // the AOI holds whole outlines
    $('accAoi').open = true; toggleStand(id, f);
  }
  function onClick(e) {
    const f = e.features && e.features[0]; if (!f) return;
    if (S.simOn) return;                                          // projected stands: the sim popup answers the click
    if (addKey(e) || isStandsMode()) { shiftAdd(f.properties.stand_id); return; }
    map.setFilter(L_SEL, ['==', ['get', 'stand_id'], f.properties.stand_id]);
    const id = f.properties.stand_id, props = isTiles() ? { ...f.properties, BARE_YEARS: S.area.rec.BARE_YEARS } : f.properties;   // (the tiles hold what is the same for every stand once, in their record)
    const root = InfoUI.show(e.lngLat, `Stand ${id}`, popupHtml(props));
    const b = root && root.querySelector('#stSim');
    if (b) b.onclick = async () => {
      const g = await whole(id); if (!g) return;                                                  // full-resolution geometry (not the tile-clipped one)
      noteStandRiparian(g); setAoiToStand(id, g.geometry);                                                              // the stand alone becomes the AOI (app.js)
      InfoUI.close();
      setStatus(`stand ${id} (${f1(f.properties.area_ha)} ha) is now the area to simulate: build a plan and Run`);
    };
    const add = root && root.querySelector('#stAdd');
    if (add) add.onclick = async () => { InfoUI.close(); await shiftAdd(id); };
  }
  /* fit: true, zoom to all the stands (not when a click on the map brought us here); 'unseen' (the switch): only when none of them is in the map's view,
     so that switching the layer off and on to compare it with the background leaves the map where it is */
  const unseen = (w, s, e, n) => { const v = map.getBounds(); return e < v.getWest() || w > v.getEast() || n < v.getSouth() || s > v.getNorth(); };
  async function toggle(on, fit = true) {
    S.on = on; FEUI.set({ stands: on });
    if (!on) { removeLayers(); say(''); line(); return; }
    try {
      if (isTiles()) {
        const rec = S.area.rec, b = rec.bounds; await load(); addLayers();
        if (fit === true || (fit === 'unseen' && unseen(b[0], b[1], b[2], b[3]))) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 30, duration: 600 });
        say(`${rec.stands.toLocaleString()} stands of ${rec.counties} counties, as tiles · the stands show from zoom ${rec.minzoom}; further out, the counties with their means (click one to go to it)`);
        legend(); return;
      }
      if (!S.data) await load();
      addLayers(); const bb = bbox(S.data); if (!sel().size && (fit === true || (fit === 'unseen' && unseen(bb[0][0], bb[0][1], bb[1][0], bb[1][1])))) map.fitBounds(bb, { padding: 30, duration: 600 });
      const n = S.data.features.length, ha = S.data.features.reduce((a, f) => a + (f.properties.area_ha || 0), 0);
      say(`${n.toLocaleString()} stands · ${Math.round(ha).toLocaleString()} ha forest land`);
      legend();
    } catch (err) {
      // the built-in prototype area is not on every server: the switch then shows the first stand map or county that is there
      const next = AREAS.find(x => x !== S.area && (x.tiles || x.state));
      if (S.area === AREAS[0] && !S.area.tiles && !S.area.state && next) { setArea(next, fit, true); return; }
      say('error: ' + err.message); $('stOn').checked = false; S.on = false; line();
    }
  }
  /* ---------------- projected stands (simulation result) ---------------- */
  function simFeatures(sim, metric, cycle) {
    const by = new Map((sim.stands || []).map(s => [s.id, s]));
    return { type: 'FeatureCollection', features: aoiParts.map((_, i) => {
      const id = unitId(i), s = by.get(id), arr = s && s.map && s.map[metric], v = arr ? arr[cycle] : null;
      return { type: 'Feature', properties: { stand_id: id, v: v == null ? null : v }, geometry: aoiParts[i] }; }) };
  }
  function showSim(sim, metric, cycle, opacity, cmap, dom) {
    const stops = RAMPS[cmap] || RAMPS.viridis, lo = dom[0], hi = dom[1] > dom[0] ? dom[1] : dom[0] + 1;
    const ramp = ['interpolate', ['linear'], ['coalesce', ['get', 'v'], lo]];
    stops.forEach((c, i) => ramp.push(lo + (hi - lo) * i / (stops.length - 1), c));
    const color = ['case', ['==', ['get', 'v'], null], '#7a7a7a', ramp];
    const fc = simFeatures(sim, metric, cycle);
    if (map.getSource(SIM_SRC)) map.getSource(SIM_SRC).setData(fc);
    else map.addSource(SIM_SRC, { type: 'geojson', data: fc });
    const before = map.getLayer('aoi-line') ? 'aoi-line' : undefined;
    if (!map.getLayer(L_SIMF)) map.addLayer({ id: L_SIMF, type: 'fill', source: SIM_SRC, paint: { 'fill-color': color, 'fill-opacity': opacity } }, before);
    else { map.setPaintProperty(L_SIMF, 'fill-color', color); map.setPaintProperty(L_SIMF, 'fill-opacity', opacity); }
    if (!map.getLayer(L_SIML)) map.addLayer({ id: L_SIML, type: 'line', source: SIM_SRC, paint: { 'line-color': '#111', 'line-width': 1 } }, before);
    S.simOn = true; S.sim = sim; S.simCycle = cycle;
  }
  function clearSim() {
    for (const l of [L_SIML, L_SIMF]) if (map && map.getLayer(l)) map.removeLayer(l);
    if (map && map.getSource(SIM_SRC)) map.removeSource(SIM_SRC);
    if (S.simPopup) S.simPopup.remove();
    S.simOn = false; S.sim = null;
  }
  function onSimClick(e) {
    const f = e.features && e.features[0]; if (!f || !S.sim) return;
    const s = (S.sim.stands || []).find(x => x.id === f.properties.stand_id); if (!s) return;
    const c = S.simCycle || 0, cy = s.cycles[c] || {}, m = k => (s.map[k] || [])[c];
    if (S.simPopup) S.simPopup.remove();
    S.simPopup = new maplibregl.Popup({ maxWidth: '300px' }).setLngLat(e.lngLat).setHTML(
      `<div class="stpop"><b>${esc(unitLabel(s.id))}</b> · cycle ${c}<table>
       <tr><td>area</td><td>${f1(s.area_ac)} ac</td></tr><tr><td>plots / stand tables</td><td>${s.nplots_sim} simulated of ${s.nplots}</td></tr>
       <tr><td>basal area</td><td>${f1(m('ba'))} ft²/ac</td></tr><tr><td>live carbon</td><td>${f1(m('carbon'))} t C/ha</td></tr>
       <tr><td>volume</td><td>${f1(m('volume'))} ft³/ac</td></tr><tr><td>removed volume</td><td>${f1(cy.removed_volume)} ft³ (stand total)</td></tr></table></div>`).addTo(map);
  }

  /* the areas' options: the stand maps with all their counties first, then the prototype areas, then the counties by State */
  function areaOptions() {
    const opt = a => `<option value="${esc(a.id)}"${a.id === S.area.id ? ' selected' : ''}>${esc(a.label)}</option>`;
    const groups = [...new Map(AREAS.filter(a => a.state).map(a => [a.pre + a.state, a])).values()].sort((a, b) => a.nth - b.nth || (a.state < b.state ? -1 : 1));
    const all = AREAS.filter(a => a.tiles).sort((a, b) => a.nth - b.nth);
    return (all.length ? `<optgroup label="All counties">${all.map(opt).join('')}</optgroup>` : '') + AREAS.filter(a => !a.state && !a.tiles).map(opt).join('') + groups.map(g => `<optgroup label="${esc(g.state)} — stands by county${g.map ? ': ' + esc(g.map) : ''}">${AREAS.filter(a => a.state === g.state && a.pre === g.pre).map(opt).join('')}</optgroup>`).join('');
  }
  /* the county whose bounds hold a point (the smallest such bounds: counties' boxes overlap), or nothing */
  function countyAt(lng, lat) {
    let best = null, size = Infinity;
    for (const a of AREAS) {
      const b = a.bounds; if (!b || a.pre !== (S.area.pre || '') || lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
      const s = (b[2] - b[0]) * (b[3] - b[1]); if (s < size) { size = s; best = a; }
    }
    return best;
  }
  /* a stand map shows what it is made of: its basal area by the source that its record names (sw.js), and, where that source can be simulated, that source as the data source */
  function ownNumbers(a) {
    const m = maps[a.nth || 0]; if (!streamed() || !m || !m.source) return; const c = m.source.startsWith('treemap') ? 'BALIVE' : 'AE_BA';
    S.color = c; $('stColor').value = c; legend();
    const s = SOURCES.find(x => x.id === m.source); if (s && s.runs && sourceInfo().id !== s.id) { const on = $('showAttr').checked; $('source').value = s.id; setDataSource(s.id); if ($('showAttr').checked !== on) { $('showAttr').checked = on; $('showAttr').dispatchEvent(new Event('change')); } }
  }
  function setArea(a, fit, show = false) {                       // show: turn the layer on when it is off (the select alone does not)
    if (!a) return;
    const other = (a.pre || '') !== (S.area.pre || ''); if (other) standPartsToPatches();
    S.area = a; if (other) ownNumbers(a); fitColors(a); S.data = null; $('stArea').value = a.id; about(); if (a.tiles || a.state) FEUI.set({ area: a.id }); line();   // (the stands already among the AOI's polygons stay: the AOI holds their outlines)
    if (S.on) { removeLayers(); toggle(true, fit); } else if (show) { $('stOn').checked = true; toggle(true, fit); }
  }
  /* every stand map's areas: all its counties as one tiled layer, then county by county. The first map's ids are plain, a further one's begin with its own */
  const ABOUT = 'Stand polygons segmented from TreeMap 2022, SOLUS soils and AlphaEarth 2022/2025 embeddings, split by roads, water and parcel lines; recent clear-cuts (Hansen loss since 2017) form their own stands.';
  const about = () => { const m = maps[S.area.nth || 0]; $('stAbout').textContent = (m && m.about) || ABOUT; };
  async function standMaps() {
    const get = u => fetch(u, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (streamed()) maps = await get('/countystands/maps.json') || [];
    for (const c of declared()) if (![...$('stColor').options].some(o => o.value === c.name)) $('stColor').add(new Option(c.label, c.name));
    const several = maps.length > 1;
    await Promise.all(maps.map(async (m, nth) => {
      const of = { nth, pre: nth ? m.id + ':' : '', base: m.id ? `/countystands/${m.id}/` : '/countystands/', map: several ? m.title : '' }, [ix, rec] = await Promise.all([get(of.base + 'index.json'), typeof pmtiles !== 'undefined' ? get(of.base + 'stand_tiles.json') : null]);
      if (rec && rec.file && rec.layer && Array.isArray(rec.bounds)) AREAS.splice(1 + AREAS.filter(a => a.tiles && a.nth < nth).length, 0, { ...of, id: of.pre + TILES_ID, label: m.title ? `${m.title} — ${rec.stands.toLocaleString()} stands` : `All counties — ${rec.stands.toLocaleString()} stands (tiles)`, tiles: true, rec });
      for (const c of (ix && ix.counties) || []) AREAS.push({ ...of, id: of.pre + 'county:' + c.geoid, label: `${c.name} County, ${c.state}`, url: `${of.base}${c.geoid}.geojson`, bounds: c.bounds, state: c.state, stands: c.stands });
      if (ix && (ix.counties || []).length) $('stHere').hidden = false; $('stArea').innerHTML = areaOptions();
    }));
    const first = AREAS.find(a => a.tiles && a.nth === 0), ui = FEUI.get(), counties = AREAS.filter(a => a.state || a.tiles);
    fitColors(S.area); S.ready = true; line();
    /* start where there is data (docs/USABILITY.md C5): with a county stand map, the stands on at the county last seen (else the first), its last
       colouring; the map's view is app.js's. A streamed page seen before does the same; its first visit stays as it was (below). */
    const last = counties.find(a => a.id === ui.area), start = last || (!streamed() && counties.find(a => a.state));
    if (start && ui.stands !== false && !S.on && (!streamed() || last)) {
      if (ui.color && [...$('stColor').options].some(o => o.value === ui.color && !o.disabled && !(o.parentNode.disabled))) { S.color = ui.color; $('stColor').value = ui.color; }
      const go = () => setArea(start, !ui.view, true); if (map.isStyleLoaded()) go(); else map.once('idle', go);
    } else if (streamed() && first && !S.on) {                              // the streamed page starts with the first stand map, coloured by its vegetation
      ownNumbers(first); fitColors(first);
      const go = () => setArea(first, false, true); if (map.isStyleLoaded()) go(); else map.once('idle', go);
    }
  }
  /* the stands line (docs/USABILITY.md C1): which stand map, which county, how many stands and how many riparian; or that there is none and what
     to set. Shown at the top of the stands group and in the map's legend (app.js updateMapLegend). */
  function lineText() {
    const counties = AREAS.filter(a => a.state || a.tiles);
    if (!counties.length) return !S.ready ? 'Looking for a stand map…' : streamed() ? 'This site carries no stand map.'
      : 'This server has no stand map: set FE_COUNTY_STANDS to the folder of one (the folder with its index.json) and start the server again.';
    const m = maps[S.area.nth || 0] || {}, meta = window.FE_META || {};
    const name = m.title || m.id || meta.stand_map || '';
    if (!(S.area.state || S.area.tiles)) return `Stand map${name ? ': ' + name : ''} (${counties.filter(a => a.state).length} counties) · shown: ${S.area.label}`;
    const where = S.area.tiles ? `all ${S.area.rec.counties} counties` : S.area.label;
    let n = S.area.tiles ? S.area.rec.stands : S.area.stands, rip = null;
    if (S.data && !S.area.tiles) { n = S.data.features.length; rip = S.data.features.filter(f => f.properties.riparian === 1 || f.properties.status === 6).length; }
    return [name ? `Stand map: ${name}` : 'Stands', where, n != null ? `${(+n).toLocaleString()} stands` : '', rip != null ? `${rip.toLocaleString()} riparian` : '', S.on ? '' : 'the layer is off'].filter(Boolean).join(' · ');
  }
  function line() { const e = $('stLine'); if (e) e.textContent = lineText(); if (typeof updateMapLegend === 'function') updateMapLegend(); }
  /* find a county by its name, or go to a point (C6): local only */
  function find(q, go) {
    const m = String(q).match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
    const n = $('stFindN');
    if (m) {
      const lat = +m[1], lng = +m[2];
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) { n.textContent = 'not a point: latitude first (−90 to 90), then longitude (−180 to 180)'; return; }
      n.textContent = go ? `the map is at ${lat}, ${lng}` : 'Enter: go to this point (latitude, longitude)';
      if (go) map.jumpTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 12) });
      return;
    }
    const t = String(q).trim().toLowerCase(), sel = $('stArea'); let first = null, k = 0;
    for (const o of sel.options) { const hit = !t || o.textContent.toLowerCase().includes(t); o.hidden = !hit; if (hit) { k++; if (!first) first = o; } }
    for (const g of sel.querySelectorAll('optgroup')) g.hidden = ![...g.children].some(o => !o.hidden);
    n.textContent = !t ? '' : k ? `${k} match${k === 1 ? '' : 'es'}${go ? '' : ': Enter takes the first, ' + first.textContent}` : 'no county of the stand map by that name';
    if (go && first) { const a = AREAS.find(x => x.id === first.value); if (a) { setArea(a, true, true); n.textContent = 'shown: ' + a.label; } }
  }
  /* a click beside the stands says why there is no stand there (C4): the ground at the point, from the request the map tools make (/landat) */
  const PASSIVE = /^(aoi-|draft-|stands-line|stands-rip|stands-pick|stands-sel|stands-ov-line)/;
  function onEmptyClick(e) {
    if (!S.on || (typeof drawing !== 'undefined' && drawing)) return;
    if (map.queryRenderedFeatures(e.point).some(f => !PASSIVE.test(f.layer.id))) return;      // a stand, a county, a plot: their own click answers
    if (isTiles() && map.getZoom() < S.area.rec.minzoom) return;
    const c = typeof MapTools !== 'undefined' ? MapTools.countyAt(e.lngLat.lng, e.lngLat.lat) : undefined;
    const where = c === null ? 'This point lies outside the counties of the stand map.' : '';
    const root = InfoUI.show(e.lngLat, 'No stand here', `<div class="stpop"><b>No stand here</b><div id="stWhy">${esc(where || 'No stand of this map covers this point.')} The ground here: <i>reading…</i></div></div>`);
    if (!root || typeof MapTools === 'undefined' || !MapTools.groundAt) return;
    MapTools.groundAt(e.lngLat.lng, e.lngLat.lat).then(d => {
      const w = root.querySelector('#stWhy'); if (!w) return;
      const g = d ? MapTools.groundText(d) : null, why = d && d.reason && d.reason.why ? ` (${d.reason.why})` : '';
      const said = !d ? 'this server cannot say what the ground is here.' : d.class === 1 ? `${g}, but no stand of this map covers it (a stand map leaves out patches smaller than its least stand).`
        : d.class === 2 ? `${g}: no trees yet; it can be planted (draw it as a patch).` : `${g}${why}: not forest land, so no stand.`;
      w.textContent = (where ? where + ' ' : '') + 'The ground here: ' + said;
    });
  }
  function init() {
    const host = document.getElementById('layersBody'); if (!host) return;      // the group "Stands" of the left panel (docs/USABILITY.md D9)
    const g = document.createElement('details'); g.className = 'grp fia'; g.id = 'stGrp'; g.open = true;
    g.innerHTML = `<summary><h2>Stands — delineated (prototype)</h2>
      <label class="fswitch" title="Show delineated stand polygons"><input type="checkbox" id="stOn" role="switch" aria-label="Show stands layer"><span></span></label></summary>
      <div class="fbody"><div class="stline" id="stLine" role="status" aria-live="polite"></div><div class="hint"><span id="stAbout">${esc(ABOUT)}</span> Click a stand for its attributes; <b>Simulate this
      stand</b> makes it the area to simulate. Where a region's stands are there county by county (a stand never crosses a county line), choose the county under <b>Area</b>, or move the map and press <b>County at the map centre</b>; one county is shown at a time. <b>All counties (tiles)</b>, where it is offered, shows every county at once: only the tiles in view are read; to simulate or select a stand, its county is loaded.</div>
      <div class="hint"><b>Several stands:</b> <b>Shift-click</b> (or Ctrl / ⌘-click) each stand to add it to the area of interest, and again to remove it — up to ${MAX_SEL()} polygons,
      stands of several counties and drawn patches together; each is simulated on its own. Under <b>Area of interest</b>, <b>Click adds stands</b> makes a plain click do the same, and <b>Select stands in polygon</b> adds every stand inside a drawn polygon.</div>
      ${InfoUI.selectHtml()}
      <label class="field" for="stFind">Find a county, or a point (latitude, longitude)</label>
      <input id="stFind" type="search" autocomplete="off" placeholder="a county's name, or 33.9, -83.1" title="Typing narrows the counties below; Enter takes the first. A latitude and a longitude move the map there. Nothing leaves this page.">
      <div class="hint" id="stFindN" aria-live="polite"></div>
      <label class="field" for="stArea">Area / stand run</label><select id="stArea">${areaOptions()}</select>
      <button type="button" id="stHere" class="mini" hidden title="Show the stands of the county at the centre of the map">County at the map centre</button>
      <label class="field" for="stColor">Color by</label><select id="stColor"><option value="status">status</option>
      <optgroup id="stColorTM" label="TreeMap 2022 (stand maps that hold it)"><option value="BALIVE">basal area — TreeMap</option>
      <option value="STANDHT">stand height — TreeMap</option><option value="QMD">QMD — TreeMap</option><option value="CANOPYPCT">canopy cover — TreeMap</option></optgroup>
      <optgroup label="Generative vegetation (prototype, TreeMap-independent)"><option value="GEN_BA">basal area — generative</option><option value="GEN_TPA">trees per acre — generative</option>
      <option value="GEN_QMD">QMD — generative</option><option value="GEN_BA_SD">basal area — sample spread</option></optgroup>
      <optgroup label="AlphaEarth-anchored vegetation map (TreeMap-independent) — new"><option value="AE_BA">basal area — AlphaEarth map</option><option value="AE_TPA">trees per acre — AlphaEarth map</option>
      <option value="AE_QMD">QMD — AlphaEarth map</option><option value="AE_SOFT">softwood share — AlphaEarth map</option></optgroup>
      <optgroup label="Bare forest land, not converted"><option value="BARE">bare (cleared in the last years) — share of the stand</option><option value="OPEN22">open in LANDFIRE 2022 (mostly regrown) — share of the stand</option></optgroup></select>
      <div id="stLegend" class="hint" style="margin-top:6px"></div><div class="hint" id="stStatus" role="status" aria-live="polite"></div></div>`;
    host.prepend(g);
    $('stOn').addEventListener('change', e => toggle(e.target.checked, 'unseen'));
    $('stColor').addEventListener('change', e => {
      S.color = e.target.value; FEUI.set({ color: S.color }); if (map.getLayer(L_FILL)) map.setPaintProperty(L_FILL, 'fill-color', colorExpr());
      if (map.getLayer(L_OVF)) map.setPaintProperty(L_OVF, 'fill-color', colorExpr(true)); legend();
    });
    $('stArea').addEventListener('change', e => { const a = AREAS.find(x => x.id === e.target.value); setArea(a, true, !!(a && a.tiles)); });      // (a map of all counties is chosen to be seen)
    $('stHere').addEventListener('click', () => {
      const c = map.getCenter(), a = countyAt(c.lng, c.lat);
      if (!a) { say('no county with a stands layer at the centre of the map'); return; }
      if (a.id !== S.area.id || !S.on) setArea(a, false, true);
    });
    standMaps().catch(() => {}).finally(() => { S.ready = true; line(); });
    $('stFind').addEventListener('input', e => find(e.target.value, false));
    $('stFind').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(e.target.value, true); } });
    map.on('click', onEmptyClick);
    map.on('click', L_OVF, e => {                                // a county of the overview: go to it (its stands show from the tiles' least zoom)
      const f = e.features && e.features[0], b = f && (typeof f.properties.bounds === 'string' ? JSON.parse(f.properties.bounds) : f.properties.bounds);
      if (b) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 30, duration: 600 });
    });
    map.on('mouseenter', L_OVF, () => map.getCanvas().style.cursor = 'pointer'); map.on('mouseleave', L_OVF, () => map.getCanvas().style.cursor = '');
    InfoUI.wire(g);
    fetch('/proto/manifest.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(man => {   // prototype stand runs as further areas
      if (!man) return;
      for (const L of man.layers) if (L.type === 'fill' && (L.props || []).some(p => p.name === 'status') && !AREAS.some(a => a.id === 'proto:' + L.id))
        AREAS.push({ id: 'proto:' + L.id, label: 'Prototype — ' + L.label, url: L.url });
      $('stArea').innerHTML = areaOptions();
    }).catch(() => {});
    map.on('click', L_FILL, onClick);
    map.on('click', L_SIMF, onSimClick);
    $('standVeg').addEventListener('change', e => setStandVeg(e.target.value));
    $('stSelPoly').addEventListener('click', () => startDraw(g => selectInPolygon(g)));
    $('stSelClear').addEventListener('click', clearSelection);
    map.on('mouseenter', L_FILL, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', L_FILL, () => map.getCanvas().style.cursor = '');
  }
  /* shift-click on a prototype stand layer (proto.js): show that stand run in this panel and add the stand to the simulation selection */
  async function addFromProto(layerId, standId) {
    const a = AREAS.find(x => x.id === 'proto:' + layerId); if (!a) return;
    if (S.area.id !== a.id) {
      S.area = a; S.data = null; $('stArea').value = a.id;
      if (S.on) removeLayers();
      $('stOn').checked = true; await toggle(true, false);
    }
    await shiftAdd(standId);
  }
  /* ---- for the page's commands (commands.js): the areas of the stand maps, a stand by its number, the stand at a point ---- */
  const countyOf = id => { const pre = S.area.pre || '', step = (S.area.rec && S.area.rec.id_step) || COUNTY_STAND_STEP; return AREAS.find(x => x.id === pre + 'county:' + String(Math.floor(id / step)).padStart(5, '0')) || null; };
  /* a stand's whole feature by its number, of the stand map shown: from its county's file, else from the area shown. null: there is none */
  async function feature(id) {
    const a = countyOf(id); if (a) { const f = (await wholeCounty(a)).get(id); if (f) return f; }
    if (!isTiles() && !S.data) { try { await load(); } catch (_) { return null; } }
    return S.byId.get(id) || null;
  }
  /* the stand of the stand map shown that covers a point (its whole feature), or null: the counties whose bounds hold the point are read, the smallest first */
  async function standAt(lng, lat) {
    const pre = S.area.pre || '', pt = [lng, lat], size = b => (b[2] - b[0]) * (b[3] - b[1]);
    const covers = g => g && (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).some(p => inRing(pt, p[0]) && !p.slice(1).some(h => inRing(pt, h)));
    const under = AREAS.filter(a => a.state && (a.pre || '') === pre && a.bounds && lng >= a.bounds[0] && lng <= a.bounds[2] && lat >= a.bounds[1] && lat <= a.bounds[3]).sort((x, y) => size(x.bounds) - size(y.bounds));
    for (const a of under) for (const f of (await wholeCounty(a)).values()) if (covers(f.geometry)) return f;
    if (!under.length && S.data) for (const f of S.data.features) if (covers(f.geometry)) return f;
    return null;
  }
  const areas = () => AREAS.map(a => ({ id: a.id, label: a.label, kind: a.tiles ? 'all counties' : a.state ? 'county' : 'other', state: a.state || '', stands: a.tiles ? a.rec.stands : a.stands, map: a.map || '', same_map: (a.pre || '') === (S.area.pre || ''), bounds: a.bounds || null }));
  /* the stands of a county (its id), or with no id those of the area shown when it is not cut by county (a prototype's file), each with its centre as
     selectInPolygon takes it: [{ f, c: [lng, lat] }]. null: there are none to read. The centres are kept with the features read. */
  const centres = new WeakMap();
  async function standsOf(id) {
    let fs;
    if (id != null) { const a = AREAS.find(x => x.id === id); if (!a || !a.url) return null; fs = (await wholeCounty(a)).values(); }
    else { if (isTiles() || S.area.state) return null; if (!S.data) { try { await load(); } catch (_) { return null; } } if (!S.data) return null; fs = S.data.features; }
    const out = []; for (const f of fs) { let c = centres.get(f); if (c === undefined) { c = f.geometry ? centroid(f) : null; centres.set(f, c); } if (c) out.push({ f, c }); }
    return out;
  }
  const showArea = (id, fit = true) => { const a = AREAS.find(x => x.id === id); if (a) setArea(a, fit, true); return !!a; };
  return { init, add: shiftAdd, selectInPolygon, said, refreshPick, showSim, clearSim, isSim: () => S.simOn, on: () => S.on, lineText, legendHTML: () => ($('stLegend') || {}).innerHTML || '',
           colorLabel: () => S.color === 'status' ? 'status' : ($('stColor').selectedOptions[0] || {}).textContent || S.color, map: () => (maps[S.area.nth || 0] || {}).id || null, addFromProto, addKey,
           feature, standAt, areas, standsOf, showArea, area: () => ({ id: S.area.id, label: S.area.label }), ready: () => S.ready };
})();
