'use strict';
/* Map tools (bottom right of the map): a scale bar (metric and imperial), the coordinates under the cursor and at the map centre (latitude,
   longitude in decimal degrees, WGS 84) with the zoom, the county and State at the map centre (a small cross marks the centre), and a list of
   PINNED points: right-click the map to pin a point; the list (number, latitude, longitude, county, the stand under the point when the stands
   layer is on, zoom) can be copied as text, to hand a set of places to someone else.
   The county comes from the outlines of the counties that have stands (/countystands/counties_outline.geojson, standmap g41_stand_tiles.py
   outlines); without that file, from the boxes of /countystands/index.json, marked "about" (boxes overlap). Outside those counties: none. */
const MapTools = (() => {
  const S = { counties: null, boxes: null, pins: [], open: true };
  const KEY = window.feName ? feName('feMapTools') : 'feMapTools';      // (the page's folder in the name: stream/register.js)
  const $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ll = p => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;       // latitude, longitude
  const CSS = `
    .mtbox{background:rgba(10,16,13,.86);border:1px solid var(--line);border-radius:8px;color:var(--ink);font:12px/1.45 var(--mono);padding:6px 9px;min-width:250px;max-width:330px}
    .mtbox .mt-h{display:flex;justify-content:space-between;align-items:center;cursor:pointer;color:var(--muted);font-family:var(--sans);font-size:11px;user-select:none}
    .mtbox .mt-r{display:flex;gap:8px}.mtbox .mt-k{color:var(--muted);width:46px;flex:none;font-family:var(--sans)}
    .mtbox .mt-hint{color:var(--muted);font-family:var(--sans);font-size:11px;margin-top:3px}
    .mtbox textarea{width:100%;margin-top:5px;background:var(--panel2);color:var(--ink);border:1px solid var(--line);border-radius:6px;font:11px/1.4 var(--mono);resize:vertical;white-space:pre}
    .mtbox .mt-b{display:flex;gap:6px;align-items:center;margin-top:4px;font-family:var(--sans)}.mtbox .mini{padding:3px 8px;font-size:11px}
    #mtCross{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;pointer-events:none;z-index:2;opacity:.9}
    #mtCross:before,#mtCross:after{content:"";position:absolute;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.75)}
    #mtCross:before{left:10px;top:0;width:2px;height:22px}#mtCross:after{left:0;top:10px;width:22px;height:2px}
    .mtpin{width:20px;height:20px;border-radius:50%;background:#00e5ff;color:#06221f;border:2px solid #06221f;font:700 11px/16px var(--sans);text-align:center;box-shadow:0 0 0 1px #fff}`;

  function inRing(x, y, r) {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function inGeom(x, y, g) {                                       // inside a polygon's outer ring and in none of its holes
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    return polys.some(p => inRing(x, y, p[0]) && !p.slice(1).some(h => inRing(x, y, h)));
  }
  function bboxOf(g) {
    let w = 180, s = 90, e = -180, n = -90;
    const walk = c => { if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk); };
    walk(g.coordinates); return [w, s, e, n];
  }
  /* the county at a point: {label, exact} | null (no county with stands there) | undefined (nothing to look it up in) */
  function countyAt(lng, lat) {
    const inBox = b => lng >= b[0] && lng <= b[2] && lat >= b[1] && lat <= b[3];
    if (S.counties) { const c = S.counties.find(c => inBox(c.bbox) && inGeom(lng, lat, c.geometry)); return c ? { label: c.label, exact: true } : null; }
    if (S.boxes) {
      let best = null, size = Infinity;
      for (const c of S.boxes) { if (!inBox(c.bbox)) continue; const a = (c.bbox[2] - c.bbox[0]) * (c.bbox[3] - c.bbox[1]); if (a < size) { size = a; best = c; } }
      return best ? { label: best.label, exact: false } : null;
    }
    return undefined;
  }
  const countyText = c => c === undefined ? '–' : c === null ? 'none of the counties with stands' : (c.exact ? '' : 'about ') + c.label;
  function standAt(point) {
    if (!map.getLayer('stands-fill')) return null;
    const f = map.queryRenderedFeatures(point, { layers: ['stands-fill'] })[0]; return f ? f.properties.stand_id : null;
  }
  /* the ground at a point by the forest-land classes of a source (the server's /landat): forest land with trees, bare forest land, converted with
     the explanation of why (standmap g23c `reasons`) and when it last stood with trees, or not forest land. null: no source holds the classes. */
  const GROUND = { 0: 'not forest land (never forest on record)', 1: 'forest land with trees', 2: 'bare forest land (cleared, not converted)' };
  function groundText(d) {
    if (!d) return '–';
    if (d.class == null) return 'outside the ground of the land classes on this server';
    if (d.class !== 3) return GROUND[d.class] || 'class ' + d.class;
    const r = d.reason; if (!r) return 'converted (developed, farm land or a road)';
    return 'converted: ' + r.name + (/^\d{4}$/.test(r.last_seen || '') ? ` (trees to ${r.last_seen})` : '') + (typeof POSSIBLE !== 'undefined' && POSSIBLE.includes(String(r.code)) ? ' · possible forest land' : '');
  }
  function groundAt(lng, lat) {
    const src = typeof landSource === 'function' ? landSource(lng, lat) : null; if (!src) return Promise.resolve(null);      // a source that covers the point
    return fetch(`/landat?lon=${lng.toFixed(6)}&lat=${lat.toFixed(6)}&source=${encodeURIComponent(src.id)}`).then(r => r.ok ? r.json() : null).catch(() => null);
  }
  let groundTimer = null, groundSeq = 0;
  function refreshGround() {                                       // asked when the map has come to rest, not while it moves
    clearTimeout(groundTimer);
    groundTimer = setTimeout(() => {
      const c = map.getCenter(), seq = ++groundSeq;
      groundAt(c.lng, c.lat).then(d => { if (seq !== groundSeq) return; const e = $('mtGround'); e.textContent = groundText(d); e.title = d && d.reason && d.reason.why ? d.reason.why : ''; });
    }, 250);
  }
  /* when the background's picture at the centre was taken: asked only while an Esri archive release is shown (app.js esriPictureAt) */
  let pictureTimer = null, pictureSeq = 0;
  function refreshPicture() {
    clearTimeout(pictureTimer); const row = $('mtPictureRow'); if (!row) return;
    const on = typeof BASEMAPS !== 'undefined' && typeof curBasemap !== 'undefined' && BASEMAPS[curBasemap] && BASEMAPS[curBasemap].meta; row.hidden = !on; if (!on) { ++pictureSeq; return; }
    pictureTimer = setTimeout(() => {
      const c = map.getCenter(), seq = ++pictureSeq;
      esriPictureAt(curBasemap, c.lng, c.lat, map.getZoom()).then(p => { if (seq === pictureSeq) $('mtPicture').textContent = pictureText(p); });
    }, 400);
  }
  function refreshCentre() {
    const c = map.getCenter(); $('mtCentre').textContent = ll(c); $('mtZoom').textContent = 'zoom ' + map.getZoom().toFixed(1);
    $('mtCounty').textContent = countyText(countyAt(c.lng, c.lat));
  }
  const pinLine = p => [p.n, p.lat.toFixed(5), p.lng.toFixed(5), p.county, p.stand == null ? 'no stand' : 'stand ' + p.stand, p.ground, 'zoom ' + p.zoom.toFixed(1)].join('\t');
  function listText() { return ['#\tlatitude\tlongitude\tcounty\tstand\tground\tzoom'].concat(S.pins.map(pinLine)).join('\n'); }
  function refreshPins() {
    $('mtPins').hidden = !S.pins.length; $('mtList').value = S.pins.length ? listText() : ''; $('mtList').rows = Math.min(8, S.pins.length + 1); $('mtNote').textContent = '';
  }
  function pin(e) {
    e.preventDefault();
    const n = S.pins.length ? S.pins[S.pins.length - 1].n + 1 : 1, c = countyAt(e.lngLat.lng, e.lngLat.lat);
    const el = document.createElement('div'); el.className = 'mtpin'; el.textContent = n; el.title = `pin ${n}: ${ll(e.lngLat)}`;
    const marker = new maplibregl.Marker({ element: el }).setLngLat(e.lngLat).addTo(map);
    const p = { n, lat: e.lngLat.lat, lng: e.lngLat.lng, zoom: map.getZoom(), county: c ? (c.exact ? '' : 'about ') + c.label : 'no county', stand: standAt(e.point), ground: '–', marker };
    S.pins.push(p); refreshPins();
    groundAt(p.lng, p.lat).then(d => { if (!d || !S.pins.includes(p)) return; p.ground = groundText(d); refreshPins(); });      // the ground comes a moment later
  }
  function clearPins() { for (const p of S.pins) p.marker.remove(); S.pins = []; refreshPins(); }
  async function copyList() {
    const t = listText(); let ok = false;
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(t); ok = true; } } catch (err) { /* fall through to the selection */ }
    if (!ok) { const a = $('mtList'); a.focus(); a.select(); try { ok = document.execCommand('copy'); } catch (err) { ok = false; } if (ok) { a.setSelectionRange(0, 0); a.blur(); } a.scrollLeft = 0; }
    $('mtNote').textContent = ok ? `copied ${S.pins.length} point${S.pins.length === 1 ? '' : 's'}` : 'select the text above and copy it';
  }
  function setOpen(o) { S.open = o; $('mtBody').hidden = !o; $('mtTog').textContent = o ? '–' : '+'; try { localStorage.setItem(KEY, o ? '1' : '0'); } catch (err) { /* not remembered */ } }
  function init() {
    if (typeof map === 'undefined' || !map || $('mtBox')) return;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    try { S.open = localStorage.getItem(KEY) !== '0'; } catch (err) { /* default: open */ }
    const box = document.createElement('div'); box.className = 'maplibregl-ctrl mtbox'; box.id = 'mtBox';
    box.innerHTML = `<div class="mt-h" id="mtHead" title="Show or hide the map tools"><span>Map tools</span><span id="mtTog">–</span></div>
      <div id="mtBody"><div class="mt-r"><span class="mt-k">cursor</span><span id="mtCursor">–</span></div>
      <div class="mt-r"><span class="mt-k">centre</span><span id="mtCentre"></span><span id="mtZoom" style="color:var(--muted)"></span></div>
      <div class="mt-r"><span class="mt-k">county</span><span id="mtCounty" style="font-family:var(--sans)">–</span></div>
      <div class="mt-r"><span class="mt-k">ground</span><span id="mtGround" style="font-family:var(--sans);white-space:normal">–</span></div>
      <div class="mt-r" id="mtPictureRow" hidden><span class="mt-k">picture</span><span id="mtPicture" style="font-family:var(--sans);white-space:normal" title="When Esri's picture at the map's centre was taken, by Esri's record of the release shown">–</span></div>
      <div class="mt-hint">latitude, longitude (WGS 84) · the cross is the map centre · right-click the map to pin a point</div>
      <div id="mtPins" hidden><textarea id="mtList" readonly rows="2" wrap="off" aria-label="Pinned points"></textarea>
      <div class="mt-b"><button type="button" class="mini" id="mtCopy">Copy list</button><button type="button" class="mini" id="mtClear">Clear</button><span id="mtNote" role="status" style="color:var(--muted)"></span></div></div></div>`;
    map.addControl({ onAdd: () => box, onRemove: () => box.remove() }, 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 140, unit: 'metric' }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 140, unit: 'imperial' }), 'bottom-right');
    const cross = document.createElement('div'); cross.id = 'mtCross'; cross.setAttribute('aria-hidden', 'true'); map.getContainer().appendChild(cross);
    $('mtHead').onclick = () => setOpen(!S.open); setOpen(S.open);
    $('mtCopy').onclick = copyList; $('mtClear').onclick = clearPins;
    map.on('mousemove', e => { $('mtCursor').textContent = ll(e.lngLat); });
    map.getCanvas().addEventListener('mouseleave', () => { $('mtCursor').textContent = '–'; });
    map.on('move', refreshCentre); map.on('moveend', refreshGround); map.on('moveend', refreshPicture); refreshPicture(); map.on('contextmenu', pin); refreshCentre(); refreshGround();
    const get = u => fetch(u, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null);
    get('/countystands/counties_outline.geojson').then(fc => {
      if (fc && (fc.features || []).length) {
        S.counties = fc.features.filter(f => f.geometry).map(f => ({ label: `${f.properties.name} County, ${f.properties.state}`, bbox: bboxOf(f.geometry), geometry: f.geometry })); refreshCentre(); return;
      }
      return get('/countystands/index.json').then(ix => {
        if (ix && (ix.counties || []).length) { S.boxes = ix.counties.filter(c => c.bounds).map(c => ({ label: `${c.name} County, ${c.state}`, bbox: c.bounds })); refreshCentre(); }
      });
    });
  }
  return { init, countyAt, groundText, groundAt, refreshPicture, pins: () => S.pins.map(({ marker, ...p }) => p) };
})();
