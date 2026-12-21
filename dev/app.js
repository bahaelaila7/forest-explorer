'use strict';

const CMAP_CSS = {
  greens:  'linear-gradient(90deg,#f7fcf5,#c7e9c0,#74c476,#238b45,#00441b)',
  viridis: 'linear-gradient(90deg,#440154,#414487,#2a788e,#22a884,#7ad151,#fde725)',
  magma:   'linear-gradient(90deg,#000004,#3b0f70,#8c2981,#de4968,#fe9f6d,#fcfdbf)',
};

// Esri's archive: the last release of each year [year, release number, day, name of the release's record of its pictures]
const WAYBACK = [[2014, 5844, '30 Dec 2014', '2014_r21'], [2015, 28163, '16 Dec 2015', '2015_r23'], [2016, 18966, '20 Dec 2016', '2016_r22'], [2017, 25521, '16 Nov 2017', '2017_r19'],
  [2018, 23448, '14 Dec 2018', '2018_r17'], [2019, 4756, '12 Dec 2019', '2019_r16'], [2020, 29260, '16 Dec 2020', '2020_r16'], [2021, 26120, '21 Dec 2021', '2021_r17'],
  [2022, 45134, '14 Dec 2022', '2022_r15'], [2023, 56102, '7 Dec 2023', '2023_r11'], [2024, 16453, '12 Dec 2024', '2024_r13'], [2025, 13192, '18 Dec 2025', '2025_r12']];
const WB_TILES = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery', WB_META = 'https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_';
const WB_LIST = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';
const wbBase = (release, what, meta, maxzoom = 19) => ({ tiles: [`${WB_TILES}/WMTS/1.0.0/default028mm/MapServer/tile/${release}/{z}/{y}/{x}`], maxzoom, release, meta,
  attribution: `Esri World Imagery ${what} (Wayback) · USFS TreeMap 2022` });
// key-free raster basemaps (Esri/USGS ArcGIS use z/y/x order; OSM uses z/x/y)
const BASEMAPS = {
  satellite: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
               maxzoom: 19, attribution: 'Esri World Imagery · USFS TreeMap 2022' },
  // Esri's archive of World Imagery (Wayback): the mosaic as it was published on a day, by release number. A release holds the pictures Esri had then:
  // at one place the picture may be years older than the release, and several releases may hold the same picture (seen 2026-12-21: 2021 and
  // 2022 show the same picture in Alachua). So the page also asks Esri when the picture was taken (esriPictureAt) and which releases hold a
  // different picture at a place (esriPicturesHere). Releases: https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json
  ...Object.fromEntries(WAYBACK.map(([y, release, day, meta]) => ['wayback' + y, wbBase(release, 'as published ' + day, meta)])),
  // the backgrounds of a known year: a cloud-free mosaic of the year's Sentinel-2 pictures, 10 m (EOX; licence CC BY-NC-SA 4.0: not for commercial use).
  // One a year from 2018: a clearing and what grew after it are seen by stepping through the years (for example at pins in Alachua, 2026-12-21).
  ...Object.fromEntries([2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025].map(y => ['s2_' + y, {
    tiles: [`https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-${y}_3857/default/g/{z}/{y}/{x}.jpg`],
    maxzoom: 14, attribution: `Sentinel-2 cloudless ${y} by EOX (s2maps.eu), contains modified Copernicus Sentinel data ${y} · USFS TreeMap 2022` }])),
  topo:      { tiles: ['https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}'],
               maxzoom: 16, attribution: 'USGS The National Map · USFS TreeMap 2022' },
  terrain:   { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}'],
               maxzoom: 13, attribution: 'Esri World Shaded Relief · USFS TreeMap 2022' },
  osm:       { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
               maxzoom: 19, attribution: '© OpenStreetMap contributors · USFS TreeMap 2022' },
};
let curBasemap = 'satellite';

/* What the page keeps of a visit, to start the next one where the user was (docs/USABILITY.md C5): the stands' county and colouring (stands.js),
   the background, the data source and the map's view. One key; a page that cannot store simply starts as new. */
const FEUI = {
  KEY: window.feName ? feName('feUI') : 'feUI',      // (the page's folder in the name: stream/register.js)
  get(){ try { return JSON.parse(localStorage.getItem(this.KEY)) || {}; } catch(_) { return {}; } },
  set(o){ try { localStorage.setItem(this.KEY, JSON.stringify({ ...this.get(), ...o })); } catch(_) { /* not kept */ } },
};

const el = id => document.getElementById(id);
const status = el('status');
const fmt = (n, d=0) => Number(n).toLocaleString(undefined,{maximumFractionDigits:d});

// never fail silently — surface any uncaught error to the status bar + console
window.addEventListener('error', e => { try { setError('JS error', e.message); } catch(_){} });
window.addEventListener('unhandledrejection', e => { try { setError('error', e.reason && e.reason.message || e.reason); } catch(_){} });

let map, attrs = {}, curAttr = 'carbon_l';
const RASTER_SRC = 'treemap';

/* the streamed version (data.json, stream/register.js): maps and summaries from a static host, answered by the service worker (sw.js) */
const streamed = () => (window.FE_DATA || {}).mode === 'stream', NO_ENGINE = 'maps and summaries only: no simulation here'; let RUNS = true;
/* The Explorer's version (docs/USABILITY.md F): public/version.json, the one place; read anew at every start (no-cache: a page kept by the browser
   still learns the site's number). Shown under the title and in "About"; a server of another version is said, never passed over. */
window.FE_VERSION = { version: 'unknown' };
const semver = v => String(v || '').split('.').map(Number), older = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };
async function showVersion(meta){
  try { const r = await fetch('version.json', { cache: 'no-cache' }); if (r.ok) window.FE_VERSION = await r.json(); } catch(_) { /* stays unknown */ }
  const v = window.FE_VERSION;
  if (v.channel === 'dev') {                          // the staging page (docs/USABILITY.md G): a mark that cannot be missed, and the tab says it too
    document.documentElement.classList.add('fe-staging'); el('feStaging').hidden = false;
    if (!/^\[staging\]/.test(document.title)) document.title = '[staging] ' + document.title;
  }
  el('feVersion').textContent = [v.version, v.channel && v.channel !== 'release' && v.channel !== 'source' ? v.channel : '', v.build || ''].filter(Boolean).join(' · ');
  if (meta.version && v.version !== 'unknown' && meta.version !== v.version) {
    const m = el('feVersionMis'); m.hidden = false;
    m.textContent = older(v.version, meta.version) ? `This page (${v.version}) is older than the server (${meta.version}): reload the page.`
                                                    : `This page (${v.version}) is newer than the server (${meta.version}): the server runs older code; restart it.`;
  }
  const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])), pan = meta.pan || {}, info = pan.info || {};
  const maps = streamed() && meta.stand_maps ? await fetch('/countystands/maps.json').then(r => r.ok ? r.json() : []).catch(() => []) : [], srcs = (meta.sources || []).filter(s => s.version);      // streamed: the stand maps and data bundles by their own versions (DD21)
  el('aboutVersion').innerHTML = `<p><b>Forest Explorer ${esc(v.version)}</b>${v.date ? ' (' + esc(v.date) + ')' : ''}${v.channel === 'dev' ? ' · staging' : ''}${v.build ? ' · build ' + esc(v.build) : ''}${meta.version ? ' · server ' + esc(meta.version) : ''}. Its changes: CHANGELOG.md.</p>` +
    `<ul>${[pan.available ? `Pan engines: ${info.version ? esc(info.version) : 'the worker has not started yet'}${pan.build ? ', checkout ' + esc(pan.build) : ''}` : '',
            meta.stand_map ? `stand map: ${esc(meta.stand_map)}` : '', ...maps.map(m => `stand map: ${esc(m.title || m.id)}${m.version ? ' ' + esc(m.version) : ''}`),
            ...srcs.map(s => `data: ${esc(s.name)} ${esc(s.version)}`)].filter(Boolean).map(x => `<li>${x}</li>`).join('')}</ul>`;
}
async function boot() {
  const meta = await fetch('/api/meta').then(r=>r.json()); if (meta.error) throw new Error(meta.error); window.FE_META = meta; showVersion(meta);
  const ui = FEUI.get(); if (BASEMAPS[ui.basemap]) { curBasemap = ui.basemap; el('basemap').value = ui.basemap; } if(meta.max_stands > 0) MAX_UNITS = meta.max_stands;
  const list = await fetch('/api/attrs').then(r=>r.json());
  list.forEach(a => attrs[a.name] = a);
  curAttr = meta.default_attr;
  RUNS = !streamed() || !!(meta.pan && meta.pan.available); if (streamed() && RUNS) document.documentElement.classList.add('fe-engine');
  if (!RUNS) { const n = document.createElement('div'); n.id = 'noSim'; n.className = 'hint'; n.style.cssText = 'margin:8px 0;padding:8px 10px;border:1px solid #d9972b;border-radius:6px'; n.textContent = (meta.pan && meta.pan.message) || 'Simulations are off: this site carries no simulation engine.'; el('draw').closest('details, section, div').before(n); }
  if (streamed() && !meta.stand_maps) el('showAttr').checked = true;      // streamed, the page starts with something on the map: the stands (stands.js standMaps), or without any the source's own map

  const sel = el('attr');
  list.forEach(a => {
    const o = document.createElement('option');
    o.value = a.name; o.textContent = `${a.label}${a.units?` (${a.units})`:''}`;
    if (a.name === curAttr) o.selected = true;
    sel.appendChild(o);
  });

  // source & engine selectors (extension points; one option each for now)
  const fill=(id,items)=>{ const s=el(id); (items||[]).forEach(it=>{ const o=document.createElement('option'); o.value=it.id; o.textContent=it.name; o.title=it.detail||''; s.appendChild(o); }); };
  fill('source', meta.sources);
  SOURCES = meta.sources||[];
  [...el('source').options].forEach((o,i)=>{ if(SOURCES[i]&&SOURCES[i].raster) o.textContent += ' — wall to wall (new)'; });
  el('source').addEventListener('change', e => setDataSource(e.target.value)); offerAttrs(sourceInfo());
  if (SOURCES.some(s => s.land)) {
    el('bareRow').hidden = false; el('bareHint').hidden = false; el('showBare').onchange = () => updateBare();
    el('convRow').hidden = false; el('convHint').hidden = false; el('showConv').onchange = () => updateBare();
    el('showPossible').onchange = () => updateBare();
    updateBare(false);
  }
  if (SOURCES.some(s => s.land_change)) {                        // a source with the proposed rule changes on file (land_change.tif)
    el('changeRow').hidden = false; el('showChange').onchange = () => { el('changeHint').hidden = !el('showChange').checked; setChangeVisible(el('showChange').checked); };
  }
  const src0=(meta.sources||[])[0], eng0=(meta.engines||[])[0];
  el('subline').textContent = [src0&&src0.detail, !RUNS ? NO_ENGINE : eng0&&('engine: '+eng0.name)].filter(Boolean).join(' · ');

  const EMPTY = {type:'FeatureCollection',features:[]};
  map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {
        base: { type:'raster', tileSize:256, tiles:BASEMAPS[curBasemap].tiles,
                maxzoom:BASEMAPS[curBasemap].maxzoom, attribution:BASEMAPS[curBasemap].attribution },
        [RASTER_SRC]: { type:'raster', tileSize:256, tiles:[tileUrl(curAttr)] },
        aoi:   { type:'geojson', data:EMPTY },
        draft: { type:'geojson', data:EMPTY }
      },
      // declared here (not via addLayer) so the draw layers can never be missing
      layers: [
        { id:'base', type:'raster', source:'base' },
        { id:'treemap', type:'raster', source:RASTER_SRC, layout:{visibility:'none'}, paint:{'raster-opacity':0.85} },
        { id:'aoi-fill', type:'fill', source:'aoi',
          paint:{'fill-color':'#4ade80','fill-opacity':0.12} },
        { id:'aoi-line', type:'line', source:'aoi',
          paint:{'line-color':'#4ade80','line-width':2} },
        { id:'draft-fill', type:'fill', source:'draft',
          paint:{'fill-color':'#facc15','fill-opacity':0.10} },
        { id:'draft-line', type:'line', source:'draft',
          paint:{'line-color':'#facc15','line-width':2,'line-dasharray':[2,1]} },
        { id:'draft-pt', type:'circle', source:'draft',
          filter:['==',['geometry-type'],'Point'],
          paint:{
            'circle-radius':['case',['boolean',['get','first'],false],7,5],
            'circle-color':['case',['boolean',['get','first'],false],'#22c55e','#facc15'],
            'circle-stroke-width':2,'circle-stroke-color':'#fff'} }
      ]
    },
    center: [(meta.bounds.west+meta.bounds.east)/2, (meta.bounds.south+meta.bounds.north)/2],
    zoom: 3.4
  });
  map.addControl(new maplibregl.NavigationControl({showCompass:true, visualizePitch:true}), 'top-right');      // the compass: a click turns the map north up and looks straight down again
  const north = document.querySelector('.maplibregl-ctrl-compass'); if (north) { north.title = 'North up, seen from straight above'; north.setAttribute('aria-label', north.title); }
  map.boxZoom.disable();      // shift-drag box zoom swallows every shift-click (the library suppresses the click): shift-click selects stands instead
  map.on('error', e => { console.error('map error', e && e.error); setError('map error', (e&&e.error&&e.error.message)||'see the console'); });
  map.on('load', () => {
    if (ui.view && isFinite(ui.view.lng) && isFinite(ui.view.lat) && isFinite(ui.view.zoom)) map.jumpTo({ center: [ui.view.lng, ui.view.lat], zoom: ui.view.zoom });      // where the user was (C5)
    else map.fitBounds([[meta.bounds.west,meta.bounds.south],[meta.bounds.east,meta.bounds.north]],
                  {padding:20, duration:0});
    if (ui.source && SOURCES.some(s => s.id === ui.source) && !streamed()) { el('source').value = ui.source; setDataSource(ui.source, true); }
    let viewT = null; map.on('moveend', () => { clearTimeout(viewT); viewT = setTimeout(() => { const c = map.getCenter(); FEUI.set({ view: { lng: +c.lng.toFixed(5), lat: +c.lat.toFixed(5), zoom: +map.getZoom().toFixed(2) } }); }, 400); });
    mapControls(); showHealth();
    setAttrVisible(attrVisible());     // sync: off by default -> no whole-map tiles fetched
    updateLegend();
    setStatus((meta.nplots_total ? `${fmt(meta.nplots_total)} plots · ` : '') + 'choose stands or draw an area to see its summary');
  });

  sel.onchange = e => { curAttr = e.target.value; swapTiles(); updateLegend();
                        setStatus(attrs[curAttr].label); };
  el('op').oninput = e => {
    const v = +e.target.value; el('opv').textContent = v+'%';
    if (map.getLayer('treemap')) map.setPaintProperty('treemap','raster-opacity', v/100);
  };
  el('showAttr').onchange = e => setAttrVisible(e.target.checked);
  el('basemap').onchange = e => setBasemap(e.target.value); if (el('bgHereBtn')) el('bgHereBtn').onclick = showPicturesHere;
  el('addThin').onclick = addThin;
  el('addPlant').onclick = addPlant;
  el('addAction').onchange = e => { const k = e.target.value; e.target.value = ''; if(k) addAction(k); };
  el('savePlan').onclick = savePlan;
  el('loadPlan').onclick = () => el('planFile').click();
  el('planFile').onchange = loadPlan;
  el('runSim').onclick = runSim;
  el('newScenario').onclick = newScenario;
  el('compareBtn').onclick = openCompare;
  // the report: from the compare dialog, or straight from the scenario bar (one run scenario is enough)
  const report = btn => () => { btn.disabled = true;
    ReportUI.download().catch(err => setError('report error', err)).finally(() => { btn.disabled = !cmpS().length; }); };
  el('cmpDownload').onclick = report(el('cmpDownload')); el('reportBtn').onclick = report(el('reportBtn'));
  el('cmpClose').onclick = closeCompare;
  el('compareModal').onclick = e => { if(e.target===el('compareModal')) closeCompare(); };
  document.addEventListener('keydown', e => { if(e.key==='Escape' && el('compareModal').style.display==='flex') closeCompare(); });
  el('runLandscape').onclick = runLandscape;
  el('lsAddThin').onclick = () => {          // the budget as part of the plan: a cut whose stands the budget chooses
    const a = Plan.cut('thinning'); a.stands = { rank: 'budget', area_pct: 100, budget: { target_expr: el('lsTarget').value.trim() || '1000', priority_expr: el('lsPriority').value, credit_expr: el('lsCredit').value } };
    plan.actions.push(a); renderActions(); setStatus('a cut whose stands the harvest budget chooses was added to the plan');
  };
  for (const f of [() => PanUI.init(meta), () => ClimateUI.init(), () => BundleUI.init(), () => FiaUI.init(), () => StandsUI.init(), () => ProtoUI.init(), () => MapTools.init()]) {
    try { f(); } catch (err) { console.error(err); setError('UI init error', err); }
  }
  el('simMetric').onchange = () => { drawSimChart(); if(lastSim) setSimLayer(); };
  el('simSlider').oninput = e => onSlider(e.target.value);
  el('simPlay').onclick = toggleSimPlay;
  el('showSim').onchange = setSimLayer;
  el('simMapMetric').onchange = () => { renderSimLegend(); setSimLayer(); };
  el('simOp').oninput = e => { el('simOpv').textContent=e.target.value+'%';
    if(map.getLayer('simlayer')) map.setPaintProperty('simlayer','raster-opacity',(+e.target.value)/100);
    if(map.getLayer('simstands-fill')) map.setPaintProperty('simstands-fill','fill-opacity',(+e.target.value)/100); };
  el('pCycles').onchange = e => { plan.cycles = +e.target.value; updateRunLine(); };
  el('pPeriod').onchange = e => { plan.period = +e.target.value; updateRunLine(); };
  el('pCycles').oninput = el('pPeriod').oninput = () => updateRunLine();
  Progress.init();
  el('steps').querySelectorAll('[data-go]').forEach(b => b.onclick = () => { const g = el(b.dataset.go === 'accAoi' && el('stOn') && el('stOn').checked ? 'accLayers' : b.dataset.go); if(!g) return; g.open = true; g.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
  renderActions();
  el('draw').onclick = () => startDraw();
  el('clear').onclick = clearAoi;
  el('download').onclick = downloadAoi;
  el('zoomAoi').onclick = () => zoomToAoi();
  el('upload').onclick = () => el('file').click();
  el('file').onchange = onUpload;
  window.addEventListener('keydown', e => {
    if (!drawing) return;
    if (e.key === 'Escape') cancelDraw();
    else if (e.key === 'Enter') finishDraw();
    else if (e.key === 'Backspace') { e.preventDefault(); verts.pop(); renderDraft(); updateDrawHint(); }
  });
}

/* Esri's archive at a place. Both are asked by the browser of Esri, which already serves the tiles of the same place; the first only while an Esri
   release is the background, the second only on the user's click.
   esriPictureAt: when the picture of a release was taken at a point, by the release's own record -> {date, source} or null.
   esriPicturesHere: the releases that hold a different picture at a point, newest first: a release's tile map names the release its tile comes
   from; the walk goes on from the release before that one. Where an older release holds no tile at the level, the walk goes down a level. */
const wbLevel = zoom => Math.max(10, Math.min(19, Math.floor(zoom) + 1));                 // the tile level a 256-pixel raster source shows at a map zoom
const wbDay = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
function wbTaken(meta, lng, lat, level){
  const q = new URLSearchParams({ f: 'json', where: '1=1', outFields: 'SRC_DATE2,NICE_NAME,SRC_DESC', returnGeometry: 'false', geometryType: 'esriGeometryPoint', spatialRel: 'esriSpatialRelIntersects',
    geometry: JSON.stringify({ spatialReference: { wkid: 4326 }, x: +lng.toFixed(5), y: +lat.toFixed(5) }) });
  return fetch(`${WB_META}${meta}/MapServer/${Math.max(0, Math.min(13, 23 - level))}/query?${q}`).then(r => r.ok ? r.json() : null).then(j => {
    const a = j && j.features && j.features[0] && j.features[0].attributes;
    return a && a.SRC_DATE2 ? { date: new Date(a.SRC_DATE2), source: [a.NICE_NAME, a.SRC_DESC].filter(Boolean).join(' ') } : null; }).catch(() => null);
}
function esriPictureAt(key, lng, lat, zoom){ const b = BASEMAPS[key]; return b && b.meta ? wbTaken(b.meta, lng, lat, Math.min(wbLevel(zoom), b.maxzoom)) : Promise.resolve(undefined); }
const pictureText = p => p === undefined ? '' : p ? `taken ${wbDay(p.date)}${p.source ? ' (' + p.source + ')' : ''}` : 'no date on record here';
let wbReleases = null;
function waybackList(){                                             // every release, newest first: {num, iso, meta}
  return wbReleases || (wbReleases = fetch(WB_LIST).then(r => r.json()).then(j => Object.entries(j).map(([num, v]) => {
    const m = /\d{4}-\d{2}-\d{2}/.exec(v.itemTitle || ''), meta = /World_Imagery_Metadata_([^/]+)\//.exec(v.metadataLayerUrl || '');
    return m && meta ? { num: +num, iso: m[0], meta: meta[1] } : null; }).filter(Boolean).sort((a, b) => a.iso < b.iso ? 1 : -1)).catch(e => { wbReleases = null; throw e; }));
}
function wbWalk(list, ask, level, least = 12, most = 80){            // ask(num, level) -> the tile map's answer. -> [{...release, level}]
  const found = []; let i = 0;
  const step = () => (i >= list.length || found.length >= most) ? Promise.resolve(found) : ask(list[i].num, level).then(t => {
    if (!(t && t.valid && t.data && t.data[0])) { if (level <= least) return found; level -= 1; return step(); }
    const k = t.select && t.select[0] ? list.findIndex(r => r.num === +t.select[0]) : i; if (k < i) return found;
    found.push({ ...list[k], level }); i = k + 1; return step(); });
  return step();
}
function esriPicturesHere(lng, lat, zoom){
  const tile = z => { const n = 2 ** z, s = Math.sin(lat * Math.PI / 180); return [Math.floor((lng + 180) / 360 * n), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)]; };
  const ask = (num, z) => { const [x, y] = tile(z); return fetch(`${WB_TILES}/MapServer/tilemap/${num}/${z}/${y}/${x}`).then(r => r.ok ? r.json() : null); };
  return waybackList().then(list => wbWalk(list, ask, wbLevel(zoom))).then(found => Promise.all(found.map(r => wbTaken(r.meta, lng, lat, r.level).then(p => ({ ...r, taken: p })))))
    .then(wbDistinct);
}
// one entry a picture: releases whose picture has the same day and source are the same picture (the newest release of them is kept)
function wbDistinct(found){ const seen = new Set(); return found.filter(r => { if (!r.taken) return true; const k = r.taken.date.getTime() + '|' + r.taken.source; if (seen.has(k)) return false; seen.add(k); return true; }); }
function showPicturesHere(){
  const c = map.getCenter(), note = el('bgHereNote'), btn = el('bgHereBtn'); btn.disabled = true; note.textContent = 'asking Esri…';
  esriPicturesHere(c.lng, c.lat, map.getZoom()).then(found => {
    Object.keys(BASEMAPS).filter(k => /^wb\d+$/.test(k) && k !== curBasemap).forEach(k => delete BASEMAPS[k]);
    const opts = found.map(r => { const key = 'wb' + r.num; BASEMAPS[key] = wbBase(r.num, 'as published ' + r.iso, r.meta, r.level);
      return `<option value="${key}">${r.taken ? 'Picture of ' + wbDay(r.taken.date) : 'No date on record'} (published ${r.iso})</option>`; });
    let g = el('bgHere'); if (!g) { g = document.createElement('optgroup'); g.id = 'bgHere'; el('basemap').insertBefore(g, el('basemap').children[1] || null); }
    g.label = `Esri pictures at ${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}`; g.innerHTML = opts.join('');
    if (/^wb\d+$/.test(curBasemap) && !found.some(r => 'wb' + r.num === curBasemap)) g.insertAdjacentHTML('beforeend', `<option value="${curBasemap}">The picture shown now</option>`);
    el('basemap').value = curBasemap; if (el('mapBg')) { el('mapBg').innerHTML = el('basemap').innerHTML; el('mapBg').value = curBasemap; }
    note.textContent = found.length ? `${found.length} different picture${found.length === 1 ? '' : 's'} here: listed first in the backgrounds` : 'Esri holds no archive picture here';
  }).catch(() => { note.textContent = 'Esri did not answer'; }).finally(() => { btn.disabled = false; });
}
function setBasemap(key){
  curBasemap = key; FEUI.set({ basemap: key }); if (el('mapBg')) el('mapBg').value = key;
  if (typeof MapTools !== 'undefined' && MapTools.refreshPicture) MapTools.refreshPicture();
  const b = BASEMAPS[key];
  if (map.getLayer('base')) map.removeLayer('base');
  if (map.getSource('base')) map.removeSource('base');
  map.addSource('base',{type:'raster',tileSize:256,tiles:b.tiles,maxzoom:b.maxzoom,attribution:b.attribution});
  // keep base at the very bottom — insert before the lowest non-base layer (a bare
  // `undefined` beforeId would stack it on TOP, hiding the AOI, sim raster and overlays).
  const first = map.getStyle().layers.find(l => l.id !== 'base');
  map.addLayer({id:'base',type:'raster',source:'base'}, first ? first.id : undefined);
}

/* The raster vegetation source of the tiles, the AOI summary and the simulation: '' = the first one (TreeMap); else the id of a source of
   /api/meta `sources` with raster:true (the AlphaEarth-anchored vegetation map: micro-stands that each hold a stand table; Pan engines only). */
let dataSource = '', SOURCES = [];
const sourceInfo = () => SOURCES.find(s => s.id === dataSource) || SOURCES[0] || {};
const tileUrl = a => `/tiles/${a}/{z}/{x}/{y}.png` + (dataSource ? '?source=' + encodeURIComponent(dataSource) : '');
// The bare layer is the SELECTED source's forest-land classes (its own year and rule); a source without them shows a statistics source's, else any source's.
/* With a point (the map tools' "ground", the answer to "no stand here"): a source that COVERS the point. Without a selected source of its own the classes
   came from the first statistics source by id, a county's (Baker 2025): every point outside that county read "outside the map's ground" (seen at
   pins in Alachua, 2026-12-21). Now: the selected source where it has the classes (and covers the point), else the one of the widest ground. */
const srcCovers = (s, lng, lat) => !s.bounds || (lng >= s.bounds.west && lng <= s.bounds.east && lat >= s.bounds.south && lat <= s.bounds.north);
const srcSpan = s => s.bounds ? (s.bounds.east - s.bounds.west) * (s.bounds.north - s.bounds.south) : Infinity;
function landSource(lng, lat){
  const cur = sourceInfo(), at = lng != null && lat != null, land = SOURCES.filter(s => s.land), here = at ? land.filter(s => srcCovers(s, lng, lat)) : land;
  if (cur && cur.land && (!at || srcCovers(cur, lng, lat))) return cur;
  const widest = l => l.slice().sort((x, y) => srcSpan(y) - srcSpan(x) || (y.kind === 'units') - (x.kind === 'units'))[0];
  return widest(here) || widest(land);
}
function updateBare(layer = true){                              // layer false: the caption alone (before the map is there)
  const landSrc = landSource(); if (!landSrc) return; const ha = landSrc.land.hectares || {};
  el('bareHint').textContent = `Forest land cleared in the last four years on record and not turned into developed or farm land: no trees yet, eligible for planting. ${landSrc.name}: ${Math.round(ha['2'] || 0).toLocaleString()} ha (forest land with trees: ${Math.round(ha['1'] || 0).toLocaleString()} ha). Zoom in to see small patches.` + (landSrc.land.rule ? ' Rule: ' + landSrc.land.rule + '.' : '');
  const rs = landSrc.land.reasons, esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  el('convKey').style.background = rs ? 'linear-gradient(90deg,#c2185b 0 33%,#fdd835 33% 66%,#bdbdbd 66%)' : '#9e9e9e';
  el('convHint').innerHTML = `Ground that was forest (or holds trees) and is developed or farm land, or a road, by the layers of ${esc(landSrc.year || 'the source’s year')}: not forest land, so it holds no stand and no vegetation, and it is not open ground to plant. ${esc(landSrc.name)}: ${Math.round(ha['3'] || 0).toLocaleString()} ha.` +
    (rs ? ' Why, by colour:<br>' + Object.keys(rs.names).map(k => `<span title="${esc((rs.why || {})[k] || '')}"><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${REASON_COLORS[k] || '#9e9e9e'}"></i> ${esc(rs.names[k])} · ${Math.round((rs.hectares || {})[k] || 0).toLocaleString()} ha</span>`).join('<br>') + '<br>The map tools name the ground at the map centre.' : '');
  /* Possible forest land (2026-12-21): the converted ground that could be forest land, as a layer of its own, where the source holds the
     explanations. It marks what the sources leave unsettled; it does not mark a tree farm on ground that never read as forest (no layer names that). */
  const poss = rs ? POSSIBLE.filter(k => rs.names[k]) : []; el('possibleRow').hidden = el('possibleHint').hidden = !poss.length; if (!poss.length) el('showPossible').checked = false;
  if (poss.length) el('possibleHint').innerHTML = `Ground that is not counted as forest land but may be forest. It has no stand and no vegetation here. ${esc(landSrc.name)}: ${Math.round(poss.reduce((t, k) => t + ((rs.hectares || {})[k] || 0), 0)).toLocaleString()} ha.<br>` +
    poss.map(k => `<span title="${esc((rs.why || {})[k] || '')}"><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${REASON_COLORS[k]}"></i> ${esc(POSSIBLE_NAMES[k] || rs.names[k])} · ${Math.round((rs.hectares || {})[k] || 0).toLocaleString()} ha</span>`).join('<br>') +
    '<br>Not shown: tree farms and orchards planted on open ground.';
  if (layer) { setBareVisible(el('showBare').checked, landSrc.id); setConvVisible(el('showConv').checked, landSrc.id); setPossibleVisible(el('showPossible').checked && poss.length > 0, landSrc.id); }
}
const POSSIBLE = ['9', '10', '4'], POSSIBLE_NAMES = {9: 'cleared recently, not regrown yet', 10: 'cleared long ago, no trees since', 4: 'trees on farm land (orchard, tree farm, trees in pasture)'};    // as the server's POSSIBLE_REASONS
const REASON_COLORS = {1:'#4d4d4d', 2:'#f48fb1', 3:'#c2185b', 4:'#dce775', 5:'#fdd835', 6:'#8d6e63', 7:'#bdbdbd', 8:'#7e57c2', 9:'#00bcd4', 10:'#ff7043'};    // as the server's REASON_RGBA
const offerAttrs = info => { [...el('attr').options].forEach(o => { o.disabled = !!info.attrs && !info.attrs.includes(o.value); }); };   // a statistics source holds some attributes only
function setDataSource(id, quiet){                               // quiet: the start (C5), the map's view kept
  const next = (SOURCES[0] && id === SOURCES[0].id) ? '' : id;
  if (next === dataSource) return;
  dataSource = next; const info = sourceInfo(); FEUI.set({ source: id });
  if (typeof clearScenarios === 'function') clearScenarios();
  offerAttrs(info);
  if (info.attrs && !info.attrs.includes(curAttr)) { curAttr = info.attrs.includes('balive') ? 'balive' : info.attrs[0]; el('attr').value = curAttr; if (attrs[curAttr]) updateLegend(); }
  if (info.raster && !el('showAttr').checked) el('showAttr').checked = true;       // a new layer is chosen to be seen
  swapTiles(); if (!el('bareRow').hidden) updateBare();
  if (info.pan_only && typeof PanUI !== 'undefined' && !PanUI.isPan()) {                            // stand tables, not FIA plots: the Pan engines
    const o = [...el('engine').options].find(x => x.value.startsWith('pan-') && !x.disabled); if (o) PanUI.setEngine(o.value, true);
  }
  el('subline').textContent = [info.detail, !RUNS ? NO_ENGINE : 'engine: ' + (el('engine').selectedOptions[0] ? el('engine').selectedOptions[0].textContent : '')].filter(Boolean).join(' · ');
  if (info.bounds && !currentAoiGeom && !quiet) map.fitBounds([[info.bounds.west,info.bounds.south],[info.bounds.east,info.bounds.north]], {padding:30, duration:600});
  setStatus('data source: ' + (info.name || id) + (info.pan_only ? ' (Pan engines only)' : ''));
  if (currentAoiGeom) submitAoiUnion();                                              // the polygons stay; their summary and their vegetation are of the new source
}
function setBareVisible(on, id){                               // the layer of bare former forest land, above the attribute layer
  if (map.getLayer('bareland')) map.removeLayer('bareland');
  if (map.getSource('bareland')) map.removeSource('bareland');
  if (!on) return;
  map.addSource('bareland', {type:'raster', tileSize:256, tiles:[`/landtiles/bare/{z}/{x}/{y}.png?source=${encodeURIComponent(id)}`]});
  map.addLayer({id:'bareland', type:'raster', source:'bareland', paint:{'raster-opacity':0.85}}, aoiBeforeId());
}
function setChangeVisible(on){                                  // the proposed forest-land rule changes, on top of the land layers
  if (map.getLayer('landchange')) map.removeLayer('landchange');
  if (map.getSource('landchange')) map.removeSource('landchange');
  const src = SOURCES.find(s => s.land_change && s.id === (sourceInfo() || {}).id) || SOURCES.find(s => s.land_change);
  if (!on || !src) return;
  map.addSource('landchange', {type:'raster', tileSize:256, tiles:[`/landtiles/change/{z}/{x}/{y}.png?source=${encodeURIComponent(src.id)}`]});
  map.addLayer({id:'landchange', type:'raster', source:'landchange', paint:{'raster-opacity':0.9, 'raster-resampling':'nearest'}}, aoiBeforeId());
}
function setPossibleVisible(on, id){                              // possible forest land, above the other land layers
  const src = map.getSource('possibleland'), url = `/landtiles/possible/{z}/{x}/{y}.png?source=${encodeURIComponent(id)}`;
  if (on && src && src.tiles && src.tiles[0] === url && map.getLayer('possibleland')) return;
  if (map.getLayer('possibleland')) map.removeLayer('possibleland');
  if (src) map.removeSource('possibleland');
  if (!on) return;
  map.addSource('possibleland', {type:'raster', tileSize:256, tiles:[url]});
  map.addLayer({id:'possibleland', type:'raster', source:'possibleland', paint:{'raster-opacity':0.9, 'raster-resampling':'nearest'}}, aoiBeforeId());
}
function setConvVisible(on, id){                               // converted ground in grey, under the bare layer
  const src = map.getSource('convland'), url = `/landtiles/converted/{z}/{x}/{y}.png?source=${encodeURIComponent(id)}`;
  if (on && src && src.tiles && src.tiles[0] === url && map.getLayer('convland')) return;       // as it is: nothing to ask again
  if (map.getLayer('convland')) map.removeLayer('convland');
  if (src) map.removeSource('convland');
  if (!on) return;
  map.addSource('convland', {type:'raster', tileSize:256, tiles:[url]});
  map.addLayer({id:'convland', type:'raster', source:'convland', paint:{'raster-opacity':0.7}}, map.getLayer('bareland') ? 'bareland' : aoiBeforeId());
}
const attrVisible = () => el('showAttr').checked;
function swapTiles(){
  if (map.getLayer('treemap')) map.removeLayer('treemap');
  if (map.getSource(RASTER_SRC)) map.removeSource(RASTER_SRC);
  if (!attrVisible()) return;                 // don't fetch whole-map tiles when off
  map.addSource(RASTER_SRC,{type:'raster',tileSize:256,tiles:[tileUrl(curAttr)]});
  map.addLayer({id:'treemap',type:'raster',source:RASTER_SRC,
    paint:{'raster-opacity':(+el('op').value)/100}}, aoiBeforeId());
}
function setAttrVisible(on){
  if(on){ if(!map.getLayer('treemap')) swapTiles();
          else map.setLayoutProperty('treemap','visibility','visible'); }
  else if(map.getLayer('treemap')){ map.removeLayer('treemap'); if(map.getSource(RASTER_SRC)) map.removeSource(RASTER_SRC); }
}
/* What the server found (docs/USABILITY.md E12): /api/health, shown in "About", what is missing first in plain words. The streamed page has no
   server: nothing is shown. */
async function showHealth(){
  const host = el('aboutData'); if(!host || streamed()) return;
  let h; try { const r = await fetch('/api/health'); if(!r.ok) return; h = await r.json(); } catch(_) { return; }
  const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])), rows = h.data || [];
  const miss = rows.filter(r => r.found === false), ok = rows.filter(r => r.found === true);
  host.innerHTML = `<p><b>What this server found:</b> ${ok.length} of ${rows.length} data folders and files${miss.length ? `; missing, and what is off without it:` : '.'}</p>` +
    (miss.length ? `<ul class="miss">${miss.map(r => `<li title="${esc(r.path)}"><b>${esc(r.what)}</b>: ${esc(r.without)}</li>`).join('')}</ul>` : '') +
    `<details><summary>every folder and file (${rows.length})</summary><ul>${rows.map(r => `<li>${r.found === true ? '✓' : r.found === false ? '✗' : '?'} ${esc(r.what)}<br><code>${esc(r.path)}</code></li>`).join('')}</ul></details>`;
}
/* The map's own controls (docs/USABILITY.md C2, C3): the background at the map's edge (#basemap of the panel stays the one element behind it), and
   ONE legend of what is coloured now: the source's attribute, the stands' colouring with the riparian outline, a run's result, the land layers. */
function mapControls(){
  const bg = document.createElement('div'); bg.className = 'maplibregl-ctrl mapctl';
  bg.innerHTML = `<select id="mapBg" aria-label="Background of the map" title="Background of the map">${el('basemap').innerHTML}</select>`;
  map.addControl({ onAdd: () => bg, onRemove: () => bg.remove() }, 'top-right');
  el('mapBg').value = curBasemap;
  el('mapBg').onchange = e => { el('basemap').value = e.target.value; el('basemap').dispatchEvent(new Event('change')); };
  const lg = document.createElement('div'); lg.className = 'maplibregl-ctrl mapctl maplegend'; lg.id = 'mapLegend';
  lg.innerHTML = '<div class="lg-t" id="lgHead" title="Show or hide the legend"><span>Legend</span><span id="lgTog">–</span></div><div id="lgBody"></div>';
  map.addControl({ onAdd: () => lg, onRemove: () => lg.remove() }, 'top-left');
  const ui = FEUI.get(), open = ui.legend != null ? ui.legend : window.innerWidth > 760;
  const setOpen = o => { el('lgBody').hidden = !o; el('lgTog').textContent = o ? '–' : '+'; };
  setOpen(open); el('lgHead').onclick = () => { const o = el('lgBody').hidden; setOpen(o); FEUI.set({ legend: o }); };
  let t = null; map.on('styledata', () => { clearTimeout(t); t = setTimeout(updateMapLegend, 120); });
  document.addEventListener('change', e => { if (/^(showAttr|attr|showSim|simMapMetric|showBare|showConv|showPossible|showChange|stOn|stColor)$/.test(e.target.id)) setTimeout(updateMapLegend, 50); });
  updateMapLegend();
}
function updateMapLegend(){
  const host = el('lgBody'); if (!host) return;
  const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])), parts = [];
  const ramp = (title, bg, lo, hi) => `<div class="lg-s"><div class="lg-h">${esc(title)}</div><div class="lg-ramp" style="background:${bg}"></div><div class="lg-lh"><span>${esc(lo)}</span><span>${esc(hi)}</span></div></div>`;
  if (attrVisible() && map.getLayer('treemap') && attrs[curAttr]) { const a = attrs[curAttr]; parts.push(ramp(`${a.label}${a.units ? ' (' + a.units + ')' : ''} · ${sourceInfo().name || ''}`, CMAP_CSS[a.cmap] || CMAP_CSS.viridis, fmt(a.lo), fmt(a.hi))); }
  if (map.getLayer('bareland')) parts.push(`<div class="lg-s"><span class="stkey"><i style="background:${el('bareKey').style.background}"></i>bare forest land (cleared, not converted)</span></div>`);
  if (map.getLayer('convland')) parts.push(`<div class="lg-s"><span class="stkey"><i style="background:${el('convKey').style.background}"></i>converted ground (not forest land)</span></div>`);
  if (map.getLayer('possibleland')) parts.push(`<div class="lg-s"><div class="lg-h">Possible forest land</div>${POSSIBLE.map(k => `<span class="stkey"><i style="background:${REASON_COLORS[k]}"></i>${esc(POSSIBLE_NAMES[k])}</span>`).join(' ')}</div>`);
  if (map.getLayer('landchange')) parts.push(`<div class="lg-s"><span class="stkey"><i style="background:#00e676"></i>would become forest land</span> <span class="stkey"><i style="background:#ff1744"></i>would leave it</span></div>`);
  const sim = lastSim && el('showSim').checked && (map.getLayer('simlayer') || map.getLayer('simstands-fill'));
  if (sim) parts.push(ramp(`Run result: ${(el('simMapMetric').selectedOptions[0] || {}).textContent || ''} · ${el('simTime').textContent}`, el('simLegbar').style.background, el('simLegLo').textContent, el('simLegHi').textContent));
  if (typeof StandsUI !== 'undefined' && StandsUI.on && StandsUI.on() && !sim) parts.push(`<div class="lg-s"><div class="lg-h">Stands: ${esc(StandsUI.colorLabel())}</div><div class="lg-keys">${StandsUI.legendHTML()}</div>
      <span class="stkey"><i class="rip"></i>riparian stand (not cut): dashed outline</span></div>`);
  if (typeof StandsUI !== 'undefined' && StandsUI.lineText) parts.push(`<div class="lg-s lg-line">${esc(StandsUI.lineText())}</div>`);
  host.innerHTML = parts.length > (typeof StandsUI !== 'undefined' ? 1 : 0) ? parts.join('') : '<div class="lg-s">Nothing is coloured on the map: turn on a layer under the map display.</div>' + parts.join('');
}
function updateLegend(){
  const a = attrs[curAttr];
  el('legbar').style.background = CMAP_CSS[a.cmap] || CMAP_CSS.viridis;
  el('legLo').textContent = fmt(a.lo);
  el('legHi').textContent = fmt(a.hi);
  el('legLabel').textContent = a.units || '';
}
function setStatus(t){ status.textContent = t; status.title = ''; status.classList.remove('err'); }
/* an error in plain words (messages.js); its own words stay in the tooltip */
function setError(what, err){ const r = Messages.error(err, what); status.textContent = r.text; status.title = r.original; status.classList.add('err'); console.info('[status]', r.original); return r; }

/* AOI + draft layers are declared in the initial style (see boot). */
const aoiBeforeId = () => (map && map.getLayer('aoi-fill')) ? 'aoi-fill' : undefined;
const emptyFC = () => ({type:'FeatureCollection',features:[]});

/* ---------------- polygon draw ---------------- */
let drawing=false, verts=[], lastClick=0, drawHook=null;
// startDraw(hook): with a hook the finished polygon is handed to it instead of becoming a patch (stand selection by polygon)
function startDraw(hook){
  cancelDraw();               // cancel any in-progress draft; KEEP existing patches (additive)
  drawHook = typeof hook === 'function' ? hook : null;
  drawing=true; verts=[];
  map.getCanvas().style.cursor='crosshair';
  map.doubleClickZoom.disable();
  map.on('click', onDrawClick);
  map.on('dblclick', onDrawDblClick);
  map.on('mousemove', onDrawMove);
  updateDrawHint();
  setStatus('draw mode — click on the map to place points');
  console.log('[draw] mode on; draft layer present:', !!(map.getLayer && map.getLayer('draft-pt')));
}
function onDrawClick(e){
  if (!drawing) return;
  const now = Date.now();
  // swallow the 2nd click of a double-click (dblclick handler finishes instead)
  if (now - lastClick < 300){ lastClick = now; return; }
  lastClick = now;
  const p = [e.lngLat.lng, e.lngLat.lat];
  // click near the first vertex closes the polygon
  if (verts.length >= 3){
    const f = map.project(verts[0]), c = map.project(p);
    if (Math.hypot(f.x-c.x, f.y-c.y) < 12){ finishDraw(); return; }
  }
  verts.push(p); renderDraft(); updateDrawHint();
  setStatus(`drawing — ${verts.length} point${verts.length===1?'':'s'} placed`);
}
function onDrawDblClick(e){ if (e) e.preventDefault(); finishDraw(); }
function onDrawMove(e){ if (drawing && verts.length) renderDraft([e.lngLat.lng,e.lngLat.lat]); }

function renderDraft(hover){
  if (!map.getSource('draft')) return;
  // fold the moving cursor into the preview so the rubber-band stays live at every
  // vertex count (>=3 verts + hover -> the closing polygon tracks the cursor too)
  const chain = hover ? verts.concat([hover]) : verts;
  const feats = verts.map((v,i)=>({type:'Feature',properties:{first:i===0},
                                    geometry:{type:'Point',coordinates:v}}));
  if (chain.length >= 3) feats.push({type:'Feature',geometry:
    {type:'Polygon',coordinates:[chain.concat([chain[0]])]}});
  else if (chain.length >= 2) feats.push({type:'Feature',geometry:
    {type:'LineString',coordinates:chain}});
  map.getSource('draft').setData({type:'FeatureCollection',features:feats});
}
function updateDrawHint(){
  const h = el('drawhint');
  h.style.display = 'block';
  h.textContent = verts.length < 3
    ? `Click to add points — ${verts.length} placed (need 3+). Esc to cancel.`
    : `${verts.length} points · double-click, Enter, or click the first point to finish · Backspace to undo · Esc to cancel`;
}
function finishDraw(){
  if (verts.length < 3){ return; }         // keep drawing until a valid ring
  const geometry = {type:'Polygon',coordinates:[verts.concat([verts[0]])]};
  const hook = drawHook;
  cancelDraw();
  if(hook){ hook(geometry); return; }
  aoiParts.push(geometry);                 // ADD a patch to the holding (multi-polygon AOI)
  submitAoiUnion();
}

/* --- the AOI: a list of polygons `aoiParts`, drawn or uploaded PATCHES and delineated STANDS together, whatever the data source -------------------
   aoiStandIds[i]: the id of the stand that polygon i is, or null for a patch. The DATA SOURCE (the first list) gives every polygon its vegetation:
   a patch, and a stand that is not of that source, are read from the source where they lie on it (TreeMap pixels, or the micro-stands of the
   AlphaEarth-anchored map); a stand that carries vegetation of that same source uses its own (partVeg). With patches only the union is simulated as
   one area (a pixel map, as before); as soon as one polygon is a stand, every polygon is simulated on its own and the polygons are coloured. */
let aoiParts = [];                         // array of GeoJSON Polygon / MultiPolygon geometries
let aoiStandIds = [];                      // parallel to aoiParts: a stand's id, or null (a patch)
let standVeg = 'auto';                     // 'auto' (from the data source, see above) | 'stands-gen' (every stand: its generative prototype cohorts)
let vegSource = 'treemap';                 // DERIVED from the polygons (syncVeg), for the report and the scenarios: 'treemap' (patches only) | 'stands' (stands read from the source) | 'stands-ae' | 'stands-gen' (stands with their own cohorts) | 'stands-mixed'
let MAX_UNITS = 100;                       // polygons simulated one by one in a request: as many as the engines' side says (/api/meta max_stands)
const maxUnits = () => MAX_UNITS;
const COUNTY_STAND_STEP = 1000000;         // a stand of the counties' layers (they carry the AlphaEarth-anchored map's stand tables): its id is county x this + number
const isStandSrc = () => aoiStandIds.some(id => id != null);   // polygon by polygon (a stand is among them)
const unitId = i => aoiStandIds[i] != null ? aoiStandIds[i] : -(i + 1);          // a patch is numbered below zero, by its place in the list
const unitLabel = id => id < 0 ? 'Patch ' + (-id) : 'Stand ' + id;
/* the vegetation of polygon i in a polygon-by-polygon request (Server.jl _unit_vegetation) */
function partVeg(i){
  const id = aoiStandIds[i]; if(id == null) return 'treemap';                    // a patch: read from the data source
  if(standVeg === 'stands-gen') return 'generative';
  return (sourceInfo().kind === 'units' && id >= COUNTY_STAND_STEP) ? 'generative-ae' : 'treemap';   // of the same source: its own stand table; else read from the source
}
function syncVeg(){
  while(aoiStandIds.length < aoiParts.length) aoiStandIds.push(null);
  aoiStandIds.length = aoiParts.length;
  if(!isStandSrc()){ vegSource = 'treemap'; return; }
  const kinds = new Set(aoiParts.map((_, i) => aoiStandIds[i] == null ? 'patch' : partVeg(i)));
  vegSource = kinds.size > 1 ? 'stands-mixed' : kinds.has('generative') ? 'stands-gen' : kinds.has('generative-ae') ? 'stands-ae' : 'stands';
}
/* StandsUI -> AOI: stands added to and taken from the polygons; the list and the map follow at once, the AOI is resolved a moment later
   (every change asks the server again and clears the scenarios) */
let aoiTimer = null;
function scheduleAoi(){
  syncVeg(); renderPatchList(); if(map.getSource('aoi')) map.getSource('aoi').setData(aoiFeatureCollection());
  clearTimeout(aoiTimer); aoiTimer = setTimeout(() => { aoiParts.length ? submitAoiUnion() : clearAoi(); }, 500);
}
/* the chosen outlines that are riparian stands (`riparian` 1 in the stands layer, standmap G78); their run leaves the plan's cutting out.
   Kept by the outline itself, not by the stand's number: the mark stays when another stand map is chosen and the stand becomes a plain patch, and a number
   that another map uses for another stand cannot inherit it */
const aoiRiparian = new WeakSet();
/* what a chosen stand's own record says that the area's summary shows: its age (AE_AGE of the stand maps) and its area, kept by the outline as above */
const standInfo = new WeakMap();
function noteStandRiparian(f){
  if(!f || !f.geometry || !f.properties) return; const p = f.properties;
  if(p.riparian === 1 || p.riparian === '1') aoiRiparian.add(f.geometry);
  standInfo.set(f.geometry, { age: p.AE_AGE == null || p.AE_AGE === '' ? null : +p.AE_AGE, ha: +p.area_ha || 0 });
}
const plural = (k, one, many = one + 's') => `${fmt(k)} ${k === 1 ? one : many}`;
/* "3 stands + 1 patch": what the area of interest is made of */
function aoiCountText(){ const ns = aoiStandIds.filter(id => id != null).length, np = aoiParts.length - ns;
  return [ns ? plural(ns, 'stand') : '', np ? plural(np, 'patch', 'patches') : ''].filter(Boolean).join(' + ') || 'nothing chosen'; }
/* the area-weighted mean age of the chosen stands that carry one, with the least and the most; null when none does (a drawn patch has no age) */
function aoiStandAge(){
  const xs = aoiParts.map(g => standInfo.get(g)).filter(x => x && x.age != null && isFinite(x.age)); if(!xs.length) return null;
  const w = xs.reduce((a, x) => a + (x.ha || 0), 0), mean = w > 0 ? xs.reduce((a, x) => a + x.age * (x.ha || 0), 0) / w : xs.reduce((a, x) => a + x.age, 0) / xs.length;
  return { mean, lo: Math.min(...xs.map(x => x.age)), hi: Math.max(...xs.map(x => x.age)), n: xs.length };
}
function addStandParts(list){               // [[id, geometry], ...]
  for(const [id, g] of list){ if(aoiStandIds.includes(id)) continue; aoiParts.push(g); aoiStandIds[aoiParts.length - 1] = id; }
  scheduleAoi();
}
/* another stand map numbers its stands anew: the stands chosen on the one before stay as plain patches */
function standPartsToPatches(){ if(aoiStandIds.some(id => id != null)){ aoiStandIds = aoiParts.map(() => null); scheduleAoi(); } }
function removeStandPart(id){ const k = aoiStandIds.indexOf(id); if(k < 0) return; aoiParts.splice(k, 1); aoiStandIds.splice(k, 1); scheduleAoi(); }
function clearStandParts(){                 // the stands leave, the patches stay
  aoiParts = aoiParts.filter((_, i) => aoiStandIds[i] == null); aoiStandIds = aoiParts.map(() => null); scheduleAoi();
}
function setAoiToStand(id, geom){ clearTimeout(aoiTimer); aoiParts = [geom]; aoiStandIds = [id]; submitAoiUnion(); }   // "Simulate this stand"
function setStandVeg(v){ standVeg = v; if(aoiParts.length) submitAoiUnion(); }
let currentAoiGeom = null;                 // the union MultiPolygon actually sent to the API
let aoiOk = false;                         // the server has read the area (its summary is shown): a run can start
// flatten any Polygon/MultiPolygon into a list of Polygon coordinate-arrays
function polysOf(geom){
  if(!geom) return [];
  if(geom.type==='Polygon') return [geom.coordinates];
  if(geom.type==='MultiPolygon') return geom.coordinates.slice();
  return [];
}
// the AOI geometry = MultiPolygon union of every patch (each patch may itself be multi)
function aoiGeometry(){
  const all = aoiParts.flatMap(polysOf);
  if(!all.length) return null;
  return {type:'MultiPolygon', coordinates:all};
}
function aoiFeatureCollection(){
  return {type:'FeatureCollection', features:aoiParts.map((g,i)=>
    ({type:'Feature', properties:{i}, geometry:g}))};
}
function renderPatchList(){
  const host=el('patchList'); if(!host) return;
  el('patchBadge').hidden = aoiParts.length===0;
  const ns = aoiStandIds.filter(id => id != null).length, np = aoiParts.length - ns;
  el('patchBadge').textContent = [ns ? `${ns} stand${ns===1?'':'s'}` : '', np ? `${np} patch${np===1?'':'es'}` : ''].filter(Boolean).join(' + ');
  host.innerHTML = aoiParts.map((g,i)=>
    `<div class="row patchrow" data-row="${i}" tabindex="0" title="hover: highlighted on the map · click: the map goes to it" style="justify-content:space-between;align-items:center;font-size:12px;padding:2px 4px;border-radius:5px">
       <span style="color:var(--muted);cursor:pointer">▪ ${aoiStandIds[i]!=null ? 'Stand '+aoiStandIds[i] : 'Patch '+(i+1)}${aoiRiparian.has(g) ? ' <span style="color:#00838f" title="a riparian stand: a plan\'s cutting is not scheduled on it">· riparian</span>' : ''}</span>
       <button class="rm" data-patch="${i}" title="remove this ${aoiStandIds[i]!=null ? 'stand' : 'patch'} (highlighted on the map)">×</button></div>`).join('');
  const nr = aoiParts.filter(g => aoiRiparian.has(g)).length, rw = el('ripWarn');     // said before a run, not only after it (2026-12-21)
  if(rw){ rw.hidden = nr === 0; rw.textContent = nr === 0 ? '' : (nr === aoiParts.length
      ? (nr === 1 ? 'This stand is riparian: it will not be scheduled for cutting. A plan runs on it without its harvests.' : `All ${nr} chosen stands are riparian: none will be scheduled for cutting. A plan runs on them without its harvests.`)
      : `${nr} of the ${aoiParts.length} chosen stands ${nr === 1 ? 'is' : 'are'} riparian and will not be scheduled for cutting; a plan's harvests apply to the other ${aoiParts.length - nr}.`); }
  if(typeof StandsUI !== 'undefined' && StandsUI.refreshPick) StandsUI.refreshPick();     // the stands among the polygons are the stands marked on the stands layer
  el('zoomAoi').disabled = aoiParts.length===0; updateRunLine();
  highlightPatch(-1);                                              // the list is new: nothing is under the pointer yet
  host.querySelectorAll('[data-row]').forEach(r=>{                 // the row under the pointer (or in focus) is the polygon highlighted on the map
    const k=+r.dataset.row, on=()=>{ highlightPatch(k); r.style.background='rgba(255,213,79,.16)'; }, off=()=>{ highlightPatch(-1); r.style.background=''; };
    r.addEventListener('mouseenter',on); r.addEventListener('mouseleave',off); r.addEventListener('focusin',on); r.addEventListener('focusout',off);
    r.addEventListener('click', e => { if(!e.target.closest('.rm')) zoomToAoi(k); });           // a click on the row (not its ×): the map goes to that polygon
    r.addEventListener('keydown', e => { if(e.key === 'Enter' && !e.target.closest('.rm')) zoomToAoi(k); });
  });
  host.querySelectorAll('[data-patch]').forEach(b=>b.onclick=e=>{
    const k=+e.currentTarget.dataset.patch;
    aoiParts.splice(k,1); aoiStandIds.splice(k,1); clearTimeout(aoiTimer);
    aoiParts.length ? submitAoiUnion() : clearAoi();
  });
}
/* the polygon of the AOI list's row k drawn over the others (k = -1: none), so that it is clear which one a × removes */
function highlightPatch(k){
  try {
    if(!map || !map.getSource('aoi')) return;
    const f = ['==', ['get','i'], k], have = !!map.getLayer('aoi-hover-fill');
    if(!have && k < 0) return;                                     // nothing to take away
    if(!have){
      map.addLayer({id:'aoi-hover-fill', type:'fill', source:'aoi', filter:f, paint:{'fill-color':'#ffd54f','fill-opacity':0.45}});
      map.addLayer({id:'aoi-hover-line', type:'line', source:'aoi', filter:f, paint:{'line-color':'#ffd54f','line-width':4}});
    } else { map.setFilter('aoi-hover-fill', f); map.setFilter('aoi-hover-line', f); }
    if(k >= 0){ map.moveLayer('aoi-hover-fill'); map.moveLayer('aoi-hover-line'); }      // above whatever was added since (stand layers, results)
  } catch(err){ /* the map is not ready: nothing to highlight */ }
}
/* the map moved and zoomed so that the polygons of the AOI (k: that one alone) are in view, centred */
function zoomToAoi(k){
  const parts = k == null ? aoiParts : aoiParts.slice(k, k + 1); if(!parts.length) return;
  let w = 180, s = 90, e = -180, n = -90;
  const walk = c => { if(typeof c[0] === 'number'){ w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk); };
  parts.forEach(g => walk(g.coordinates));
  map.fitBounds([[w, s], [e, n]], {padding:80, maxZoom:16, duration:600});
}
function downloadAoi(){
  if (!aoiParts.length) return;
  const fc = {type:'FeatureCollection', features:aoiParts.map((g,i)=>({type:'Feature',
              properties:{name:aoiStandIds[i]!=null ? `Stand ${aoiStandIds[i]}` : `Patch ${i+1}`, ...(aoiStandIds[i]!=null ? {stand_id:aoiStandIds[i]} : {}), source:'Forest Growth Explorer',
                          created:new Date().toISOString()},
              geometry:g}))};
  const blob = new Blob([JSON.stringify(fc, null, 2)], {type:'application/geo+json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `aoi-${new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')}.geojson`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
function cancelDraw(){
  drawing=false; verts=[]; lastClick=0; drawHook=null;
  map.getCanvas().style.cursor='';
  el('drawhint').style.display='none';
  map.off('click',onDrawClick); map.off('dblclick',onDrawDblClick); map.off('mousemove',onDrawMove);
  map.doubleClickZoom.enable();
  if (map.getSource('draft')) map.getSource('draft').setData(emptyFC());
}
function clearAoi(){
  cancelDraw(); clearTimeout(aoiTimer);
  aoiParts = []; currentAoiGeom = null; aoiStandIds = []; syncVeg();
  if (map.getSource('aoi')) map.getSource('aoi').setData(emptyFC());
  el('download').disabled = true; aoiOk = false; lastAoi = null;
  renderPatchList();
  clearScenarios();
  lastSim = null; clearSimLayer(); drawSimChart();
  el('statsGrp').hidden = true; el('chartGrp').hidden = true; el('landscapeGrp').hidden = true;
  el('planDet').open = false; el('planSub').textContent = 'select an area of interest to start';
}

/* ---------------- upload (adds patch(es)) ---------------- */
async function onUpload(e){
  const f = e.target.files[0]; if(!f) return;
  const name = f.name.toLowerCase();
  if (name.endsWith('.shp') || name.endsWith('.shx') || name.endsWith('.dbf') || name.endsWith('.prj')){
    setStatus('Upload a .zip of the whole shapefile (.shp+.shx+.dbf+.prj), or a GeoJSON — a single .shp can’t be read.');
    e.target.value=''; return;
  }
  const asStands = el('uploadAs').value === 'stands';            // the file only says which stands: its own polygons do not join the area of interest
  setStatus('reading upload…');
  try {
    const buf = await f.arrayBuffer();
    // parse the file server-side into a geometry, then add its polygons as patches
    const res = await fetch('/api/aoi',{method:'POST',
      body:buf, headers:{'Content-Type':'application/octet-stream','X-Filename':f.name, ...(asStands ? {'X-Geometry-Only':'1'} : {}), ...(dataSource ? {'X-Source':dataSource} : {})}});
    const d = await res.json();
    if(!res.ok||d.error){ setError('upload error', d.error||res.status); e.target.value=''; return; }
    if(asStands){ e.target.value=''; await StandsUI.selectInPolygon(d.geometry, `the polygons of ${f.name}`) && zoomToAoi(); return; }
    polysOf(d.geometry).forEach(coords => aoiParts.push({type:'Polygon', coordinates:coords}));
    submitAoiUnion();
  } catch(err){ setError('upload error', err); }
  e.target.value='';
}

/* ---------------- submit the union of all patches + render ---------------- */
async function submitAoiUnion(){
  syncVeg();
  currentAoiGeom = aoiGeometry();
  renderPatchList();
  if(map.getSource('aoi')) map.getSource('aoi').setData(aoiFeatureCollection());
  if(!currentAoiGeom){ clearAoi(); return; }
  const hadScenarios = scenarios.length;
  if(hadScenarios) clearScenarios();          // AOI changed → prior scenarios are stale
  el('download').disabled = false; aoiOk = false; updateRunLine();
  setStatus('reading the area…');
  try {
    const res = await fetch('/api/aoi',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({geometry:currentAoiGeom, ...(dataSource ? {source:dataSource} : {})})});
    const data = await res.json();
    if (!res.ok || data.error){ setError('area error', data.error||res.status); return; }
    renderResult(data); const said = StandsUI.said(); if(said) setStatus(said);
    if(hadScenarios) setStatus(`The area changed (${aoiCountText()}): ${hadScenarios} scenario${hadScenarios===1?'':'s'} of the area before cleared. Run again to compare.`);
  } catch(err){ setError('area error', err); }
}

let lastAoi = null;                         // the last answer of /api/aoi (acres of forest), for the run line
function renderResult(d){
  if (map.getSource('aoi')) map.getSource('aoi').setData(aoiFeatureCollection());
  if (d.bbox && !isStandSrc()) map.fitBounds([[d.bbox.west,d.bbox.south],[d.bbox.east,d.bbox.north]],
                            {padding:60,maxZoom:13,duration:600});
  const stats = sourceInfo().kind === 'units';                 // micro-stands with stand statistics: no tree list, so no carbon, biomass or volume
  const age = aoiStandAge(), first = age      // the number of inventory plots says nothing of the stands (2026-12-21): the stands' age, else what was chosen
    ? ['Stand age', fmt(age.mean), `years (area-weighted) · ${fmt(age.lo)} to ${fmt(age.hi)}${age.n < aoiParts.length ? ` · ${age.n} of ${aoiParts.length} carry an age` : ''}`]
    : ['Stands', aoiCountText(), 'chosen'];
  const cards = stats ? [
    first,
    ['Area', fmt(d.acres), 'acres'],
    ...(d.bare_acres > 0 ? [['Bare forest land', fmt(d.bare_acres), 'acres']] : []),
    ['Basal area', fmt(d.ba_total/Math.max(d.acres,1),1), 'ft²/ac'],
    ['Stems', fmt(d.tpa_expanded/Math.max(d.acres,1)), '/ac'],
  ] : [
    first,
    ['Area', fmt(d.acres), 'acres'],
    ['Live carbon', fmt(d.carbon_l), 'tons, above ground'],
    ['Live biomass', fmt(d.drybio_l), 'tons, above ground'],
    ['Live volume', fmt(d.volcfnet_l), 'ft³ net'],
    ['Basal area', fmt(d.ba_total/Math.max(d.acres,1),1), 'ft²/ac'],
  ];
  el('cards').innerHTML = cards.map(([k,v,u])=>
    `<div class="card"><div class="k">${k}</div><div class="v">${v}</div><div class="u">${u}</div></div>`).join('');
  el('statsGrp').hidden = false;
  if(el('cycleBadge')) el('cycleBadge').textContent = 'now';
  drawChart(d.cells, d.acres); lastAoi = d;
  onAoiReady(d.cells);
  setStatus(`${fmt(d.acres)} acres of forest in ${aoiCountText()}`);
}


/* species × DBH stacked bar of basal area (charts.js draws it; the report uses the same function) */
function drawChart(cells, acres){                                // cells: totals over `acres`; drawn per acre (a large area's totals ran off the axis)
  cells = Charts.perAcre(cells, acres); const svg = el('chart');
  if(!cells || !cells.length){ svg.innerHTML=''; el('chartGrp').hidden=true; return; }
  el('chartGrp').hidden=false;
  const species = Charts.speciesColors([cells]), W = Math.max(280, svg.parentNode.clientWidth || 300);
  svg.parentNode.innerHTML = Charts.speciesDbh(cells, {W, H:230, theme:'dark', species}).replace('<svg ', '<svg id="chart" ');
  el('swatches').innerHTML = Charts.speciesLegend(species, 'dark');
}

/* ---------------- simulation plan builder ---------------- */
let plan = { name:'plan', cycles:10, period:10, actions:[] };
let lastSim = null;                        // = the ACTIVE scenario's result (drives all displays)

// --- scenarios: each = { name, plan (snapshot), result } ; one is ACTIVE -----------------
let scenarios = [];
let activeIdx = -1;
let scenSeq = 0;
const MAX_SCENARIOS = 8;                    // DD9: soft cap (also = SCEN_COLORS length)
const planSummary = p => Plan.planSummary(p);      // (plan.js: the one text of an action)
function clearScenarios(){
  scenarios = []; activeIdx = -1; lastSim = null;
  renderScenarioChips(); clearSimLayer(); drawSimChart(); PanUI.showWarnings(null); PanUI.refreshLabels();
}
function renderScenarioChips(){
  const host = el('scenarioChips'); if(!host) return;
  host.innerHTML = scenarios.map((s,i)=>
    `<span class="chip${i===activeIdx?' on':''}${s.result?'':' unrun'}" data-scen="${i}" title="${PanUI.esc(PanUI.scenMeta(s)+' · '+planSummary(s.plan)+(s.result?'':' · not simulated — Run to compute'))}"
       style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:12px;cursor:pointer;
       border:1px solid ${i===activeIdx?'var(--accent)':'var(--line)'};color:${i===activeIdx?'var(--accent)':'var(--muted)'};font-size:12px">
       ${PanUI.esc(s.name)}${PanUI.chipTag(s)}<span class="rm" data-del="${i}" style="margin-left:2px" title="delete scenario">×</span></span>`).join('');
  host.querySelectorAll('[data-scen]').forEach(c=>c.onclick=e=>{
    if(e.target.dataset.del!==undefined) return;   // handled below
    activateScenario(+c.dataset.scen);
  });
  host.querySelectorAll('[data-del]').forEach(b=>b.onclick=e=>{
    e.stopPropagation(); deleteScenario(+b.dataset.del);
  });
  el('compareBtn').disabled = cmpS().length < 2; updateSteps();
  el('reportBtn').disabled = !cmpS().length;
}
function deleteScenario(i){
  scenarios.splice(i,1);
  if(!scenarios.length){ clearScenarios(); return; }
  activateScenario(Math.min(activeIdx, scenarios.length-1));
}
function activateScenario(i){
  if(i<0||i>=scenarios.length) return;
  activeIdx = i;
  const s = scenarios[i];
  plan = Plan.fromAny(s.plan);                         // load its plan into the builder (a scenario of before may hold thins)
  el('pCycles').value=plan.cycles; el('pPeriod').value=plan.period; el('scenName').value=s.name;
  PanUI.restore(s);                                    // engine / params / climate of this scenario
  renderActions();
  if(!s.result){                                       // imported, not simulated yet
    lastSim = null; clearSimLayer(); drawSimChart(); PanUI.showWarnings(null); PanUI.refreshLabels();
    renderScenarioChips();
    setStatus(`scenario “${s.name}” — not simulated — Run to compute`);
    return;
  }
  lastSim = s.result; drawSimChart(); setupSlider(s.result);
  PanUI.refreshLabels(); PanUI.showWarnings(s.result);
  renderScenarioChips();
  setStatus(`scenario “${s.name}” (${PanUI.engineLabel(s.engine||'fvs')}) · ${fmt(s.result.sim_acres != null ? s.result.sim_acres : s.result.acres)} acres · ${s.plan.cycles} periods`);
}
function newScenario(){
  // fork a fresh draft FROM the current builder plan (DD6): keep its actions/cycles so the
  // user can tweak one knob and Run to compare; detach from the active scenario so Run appends.
  activeIdx = -1;
  plan = JSON.parse(JSON.stringify(plan));
  plan.cycles = +el('pCycles').value||plan.cycles||10; plan.period = +el('pPeriod').value||plan.period||10;
  el('scenName').value = '';
  renderActions();
  lastSim = null; clearSimLayer(); drawSimChart(); PanUI.showWarnings(null); PanUI.refreshLabels();
  el('statsGrp') && (el('cycleBadge').textContent='now');
  renderScenarioChips();
  setStatus('new scenario forked from the current plan — tweak it and Run (or clear actions for grow-only)');
}

const _opt = (items, sel) => items.map(it => { const [v,t]=Array.isArray(it)?it:[it,it];
  return `<option value="${v}"${v===sel?' selected':''}>${t}</option>`; }).join('');
const _planYear = () => (new Date().getFullYear()) + (plan.period||10);

/* The plan: the same rows for every engine (docs/USABILITY.md B, plan.js). A field the chosen engine cannot honour is marked on the row (PanUI.markEngine)
   and stays editable; the run line names the first such problem and offers a way out. */
function renderActions(){
  const host = el('actions'); if(!host) return; host.innerHTML='';
  plan.actions = plan.actions.map(Plan.fromAction);                     // (a thin of an older plan: the one cutting action)
  if(!plan.actions.length){
    host.innerHTML = '<div class="act"><span class="tag">grow</span>&nbsp;No action: the stands only grow.</div>';
    updateRunLine(); return;
  }
  plan.actions.forEach((a,i)=>{
    const d=document.createElement('div'); d.className='act '+a.kind;
    const cy = a=>`<label>at</label><input type="number" class="num" min="0" max="${plan.cycles-1}" value="${a.cycle}" data-i="${i}" data-f="cycle" title="the period (0 = now)"><span class="dim">${a.cycle===0?'now':'+'+a.cycle*plan.period+' yr'}</span>`;
    if(a.kind==='bau_harvest'||a.kind==='rx_harvest') d.innerHTML = PanUI.bauRow(a,i);
    else if(a.kind==='harvest') d.innerHTML = PanUI.harvestRow(a,i,plan);
    else {
      d.innerHTML = `<span class="tag plant">Plant</span>${cy(a)}
        <label>species</label>${PanUI.speciesPick(a.species, `data-i="${i}" data-f="species"`, 'the species to plant', false)}
        <input type="number" class="num" value="${a.tpa}" data-i="${i}" data-f="tpa" title="trees per acre (of each species)">trees/ac
        <label>survive</label><input type="number" class="num" value="${a.survival}" data-i="${i}" data-f="survival" title="the share of the planted trees that survive">%
        <button class="rm" data-rm="${i}" title="remove the action">×</button>`;
    }
    host.appendChild(d);
  });
  host.querySelectorAll('[data-f]').forEach(inp => inp.onchange = () => {      // (inp, not the event's target: a species checklist's change comes from one of its boxes)
    const i=+inp.dataset.i, f=inp.dataset.f; let v = inp.tagName === 'DETAILS' ? inp.dataset.v : inp.value;
    if(f!=='species') v = +v;
    plan.actions[i][f] = v;
    if(f==='cycle') renderActions(); else { PanUI.markEngine(host); updateRunLine(); }
  });
  host.querySelectorAll('[data-rm]').forEach(b => b.onclick = e => {
    plan.actions.splice(+e.currentTarget.dataset.rm,1); renderActions(); });
  PanUI.bindActions(host); updateRunLine();
}
/* "+ Add action": the three cuts are one action with other starting values (plan.js Plan.cut) */
function addAction(k){
  const sp = PanUI.isPan() ? ((PanUI.curParams() && (PanUI.curParams().species || [])[0]) || 'PITA') : 'LP';
  if(k === 'bau'){ if(plan.actions.some(a => a.kind === 'bau_harvest' || a.kind === 'rx_harvest')){ setStatus('A plan holds one Cut as usual: it is in the plan already.'); return; }
    plan.actions.push({ kind: 'bau_harvest', label: 'Business as usual', owner: 'private', reserved: false, level: 'recent', multiplier: 1, replicates: 5 }); }
  else if(k === 'plant') plan.actions.push(Plan.plant(sp));
  else plan.actions.push(Plan.cut(k, sp));
  renderActions();
}
function addThin(){ addAction('thinning'); }            // (the old buttons, kept hidden: the tests of before press them)
function addPlant(){ plan.actions.push(Plan.plant('DF')); renderActions(); }

function savePlan(){
  plan.cycles=+el('pCycles').value; plan.period=+el('pPeriod').value;
  const blob=new Blob([JSON.stringify({ ...Plan.fromAny(plan), explorer_version: (window.FE_VERSION || {}).version },null,2)],{type:'application/json'});      // engine-neutral: the one cutting action, format 2, and the Explorer that saved it
  const url=URL.createObjectURL(blob), a=document.createElement('a');
  a.href=url; a.download=`plan-${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),0);
}
async function loadPlan(e){
  const f=e.target.files[0]; if(!f) return;
  try{
    const p=JSON.parse(await f.text());
    plan=Plan.fromAny(p);                                  // a plan of before (thins, no format) is read into the one cutting action
    el('pCycles').value=plan.cycles; el('pPeriod').value=plan.period; renderActions();
    setStatus('plan loaded: '+(plan.name||'')+' ('+plan.actions.length+' actions)');
  }catch(err){ setError('plan load error', err); }
  e.target.value='';
}

function simRequest(){
  const b = PanUI.simBody(currentAoiGeom, plan);
  if(isStandSrc()){                                                        // a stand among the polygons: every polygon is a unit, with its own vegetation
    b.stands = aoiParts.map((g,i)=>({id:unitId(i), geometry:g, vegetation:partVeg(i), ...(aoiRiparian.has(g) ? {riparian:true} : {})}));
    const kinds = new Set(b.stands.map(st => st.vegetation)); b.vegetation = kinds.size===1 ? [...kinds][0] : 'treemap';   // (the request's own: what a polygon without one would take)
  }
  if(b.stands && StandsUI.map) b.stand_map = StandsUI.map();                // which stand map the stands' numbers are of (the streamed page has several)
  if(dataSource) b.source = dataSource;                                    // the source the polygons are read from
  return b;
}
/* The progress of a run (2026-12-21; the bar under the plan was out of sight): a pill fixed at the top centre of the map with a ring, what is done
   of what, and the seconds; the Run button and the tab's title carry the percentage. Before the first count the ring turns without a number. */
const Progress = (() => {
  const TITLE = document.title, C = 2 * Math.PI * 15; let t0 = 0, tick = null, hideT = null, pct = null;
  const runLabel = '▶ Run scenario';
  function show(cls){ const p = el('runPill'); clearTimeout(hideT); p.hidden = false; p.className = cls; el('pillX').hidden = cls !== 'err'; }
  function elapsed(){ const s = Math.round((Date.now() - t0) / 1000); el('pillTime').textContent = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; }
  function start(){
    t0 = Date.now(); pct = null; show('spin'); el('ringPct').textContent = ''; el('ringArc').style.strokeDashoffset = C * 0.75;
    el('pillLine').textContent = 'Starting the run…'; el('pillSub').textContent = ''; elapsed();
    clearInterval(tick); tick = setInterval(elapsed, 1000);
    el('runSim').textContent = 'Running…'; document.title = '… ' + TITLE;
  }
  function set(p, line, sub){                              // p: 0..100, or null (no count yet)
    if(p == null){ el('pillLine').textContent = line; el('pillSub').textContent = sub || ''; return; }
    pct = Math.max(0, Math.min(100, Math.round(p)));
    show('run'); el('ringArc').style.strokeDashoffset = C * (1 - pct / 100); el('ringPct').textContent = pct + '%';
    el('pillLine').textContent = line; el('pillSub').textContent = sub || '';
    el('runSim').textContent = `Running… ${pct} %`; document.title = `${pct} % · ${TITLE}`;
  }
  function stop(){ clearInterval(tick); el('runSim').textContent = runLabel; document.title = TITLE; }
  function done(line){
    stop(); show('done'); el('ringArc').style.strokeDashoffset = 0; el('ringPct').textContent = '✓';
    el('pillLine').textContent = line || 'Done'; el('pillSub').textContent = '';
    hideT = setTimeout(() => { el('runPill').hidden = true; }, 2000);
  }
  function fail(r){                                       // r: Messages.error(): stays, with a ×
    stop(); show('err'); el('ringPct').textContent = '!'; el('pillLine').textContent = r.text; el('pillLine').title = r.original; el('pillSub').textContent = '';
  }
  function init(){ el('pillX').onclick = () => { el('runPill').hidden = true; }; el('ringArc').style.strokeDasharray = C; }
  return { start, set, done, fail, init, running: () => !!(tick && !el('runPill').hidden && el('runPill').className !== 'done' && el('runPill').className !== 'err') };
})();
let running = false;
async function runSim(){
  if(!currentAoiGeom){ setStatus('Choose stands or draw an area first'); return; }
  plan.cycles=+el('pCycles').value; plan.period=+el('pPeriod').value;
  const block = runBlock(); if(block){ setStatus(block.text); updateRunLine(); return; }
  setStatus(`running ${PanUI.engineLabel()}…`);
  PanUI.showWarnings(null);
  running = true; el('runSim').disabled=true; Progress.start();
  const units = isStandSrc() ? (aoiStandIds.every(id => id != null) ? 'stands' : 'stands and areas') : 'areas';
  let asking=false, heard=Date.now();                         // one question at a time; a run that stops answering is said
  const poll=setInterval(async()=>{
    if(asking){ if(Date.now()-heard>20000) Progress.set(null, 'The run has not answered for '+Math.round((Date.now()-heard)/1000)+' s', 'if this stays, reload the page'); return; }
    asking=true;
    try{
      const p=await fetch('/api/simprogress').then(r=>r.json()); heard=Date.now();
      const w = p && p.wait, waits = w ? `waiting ${w.s} s ${w.what==='engine' ? 'for the engine on' : 'for the data of'} ${w.stand<0 ? 'area '+(-w.stand) : 'stand '+w.stand}` : '';
      if(p && p.units_total>0){                               // the server, stand by stand: the stands done, and the steps of the one under way
        const f = p.total>0 ? Math.min(1, p.done/p.total) : 0;
        Progress.set(100*(p.units_done+f)/p.units_total, `${fmt(Math.min(p.units_done+1, p.units_total))} of ${fmt(p.units_total)} ${units}`, waits);
      } else if(p && p.total>1){
        Progress.set(100*p.done/p.total, streamed() ? `${fmt(p.done)} of ${fmt(p.total)} ${units} done` : (p.done===0 && PanUI.engineLabel()==='FVSjl' ? 'Preparing FVSjl (the first run compiles it)…' : `${fmt(p.done)} of ${fmt(p.total)} steps`), waits);
      } else if(p && p.total===1 && streamed()) Progress.set(null, 'Reading the trees and running the engine in this browser…', waits);
    }catch(_){} finally { asking=false; }
  }, 400);
  try{
    let res, d;
    for(let attempt=0; attempt<2; attempt++){
      res=await fetch('/api/simulate',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(simRequest())});
      d=await res.json();
      if((!res.ok||d.error) && attempt===0 && await PanUI.recoverFromError(d.error)) continue;   // stale params_id -> re-upload once
      break;
    }
    if(!res.ok||d.error){ Progress.fail(setError('simulate error', d.error||res.status)); return; }
    plan.period=d.period||plan.period;
    // store as a scenario (update the active one if re-running it, else append)
    const updating = activeIdx>=0 && activeIdx<scenarios.length;
    if(!updating && scenarios.length>=MAX_SCENARIOS){          // DD9 soft cap
      const m = `At most ${MAX_SCENARIOS} scenarios: delete one to add another (or run the active one again to replace it)`;
      setStatus(m); Progress.fail({text: m, original: m});
      return;
    }
    const nm = el('scenName').value.trim() || `Scenario ${++scenSeq}`;
    d.plan_had_bau = plan.actions.some(a => a.kind === 'bau_harvest' || a.kind === 'rx_harvest');      // so that a missing business-as-usual result can be told (an older server ignores the action)
    const scen = { name:nm, plan:JSON.parse(JSON.stringify(plan)), result:d, veg:vegSource, vegName:(sourceInfo().name || ''), ...PanUI.snapshot() };
    if(updating){ scenarios[activeIdx]=scen; }
    else { scenarios.push(scen); activeIdx=scenarios.length-1; }
    el('scenName').value = nm;
    lastSim=d; drawSimChart(); setupSlider(d); renderScenarioChips(); PanUI.refreshLabels();
    const ac = d.sim_acres != null ? d.sim_acres : d.acres;
    PanUI.statusWithWarnings(`“${nm}” (${PanUI.engineLabel(scen.engine)}): ${d.stands?plural(d.nstands, 'stand')+' · ':''}${fmt(ac)}${d.acres > ac ? ' of '+fmt(d.acres) : ''} acres simulated · ${plan.cycles} periods${d.capped?' (the largest part of the area only)':''}`, d);
    Progress.done(`Done: “${nm}”`);
  }catch(err){ Progress.fail(setError('simulate error', err)); }
  finally{ clearInterval(poll); running = false; updateRunLine(); }
}

/* The run line (A4): beside Run, what a run will do, or why it cannot start. runBlock -> null | { text, fix: [{ label, act }] } */
function runBlock(){
  if(!currentAoiGeom) return { text: 'Choose stands or draw an area first (step 1).', fix: [] };
  if(!aoiOk) return { text: 'Reading the area…', fix: [] };
  const pe = PanUI.preflightAt(plan); if(pe) return { text: pe.text, fix: pe.i >= 0 ? [{ label: 'change the action', act: () => focusField(pe.i, pe.path) }] : [] };
  const pr = Plan.problemsFor(plan, PanUI.isPan() ? el('engine').value : 'fvs');
  if(pr.length){                                                 // the engine cannot do it: change the action, or take an engine that can
    const q = pr[0], fix = [{ label: 'change the action', act: () => focusField(q.i, q.path) }];
    const other = engineWithout(); if(other) fix.push({ label: 'use ' + other.label, act: () => PanUI.setEngine(other.id) });
    return { text: `Action ${q.i + 1} (${Plan.tagOf(plan.actions[q.i])}): ${q.text}` + (pr.length > 1 ? ` (and ${plural(pr.length - 1, 'more thing')} marked on the plan)` : ''), fix };
  }
  return null;
}
/* an engine of this server that can run the plan as it is: HBAD4P first (the newest), then the others in their order */
function engineWithout(){
  const opts = [...el('engine').options].filter(o => !o.disabled && o.value !== el('engine').value).map(o => ({ id: o.value, label: PanUI.shortLabel(o.value) }));
  opts.sort((a, b) => (b.id === 'pan-hbad4p') - (a.id === 'pan-hbad4p'));
  return opts.find(o => !Plan.problemsFor(plan, o.id).length) || null;
}
function focusField(i, path){
  const row = el('actions').children[i]; if(!row) return;
  const f = (path && row.querySelector(`[data-h="${path}"]`)) || row.querySelector('.nw') || row.querySelector('input,select');
  row.scrollIntoView({ block: 'nearest' }); if(f){ f.focus(); f.classList.add('flash'); setTimeout(() => f.classList.remove('flash'), 1500); }
}
/* The three steps at the top of the left panel (docs/USABILITY.md D8): the current one marked, with the one sentence of what to do now; the empty
   plan panel says the same */
function updateSteps(){
  const host = el('steps'); if(!host) return;
  const ran = scenarios.some(s => s.result), now = !currentAoiGeom ? 1 : !ran ? 2 : 3;
  host.querySelectorAll('li').forEach(li => { const k = +li.dataset.step; li.classList.toggle('now', k === now); li.classList.toggle('done', k < now); });
  const said = { 1: 'Choose stands on the map (Shift-click them, or under Stands) or draw an area: its summary shows below.',
                 2: 'Build a plan in the panel under the map: add actions, or none (the stands only grow). Then Run.',
                 3: 'Change the plan and run again to compare scenarios; Compare and Report are above the plan.' }[now];
  el('stepNow').textContent = said; if(el('planHint')) el('planHint').textContent = said;
}
function updateRunLine(){
  updateSteps();
  const host = el('runLine'); if(!host) return;
  const block = runBlock();
  el('runSim').disabled = running || !!block;
  if(block){ host.className = 'runline bad'; host.innerHTML = `<span>⚠ ${PanUI.esc(block.text)}</span>` + (block.fix || []).map((f, k) => ` <button class="mini" data-fix="${k}">${PanUI.esc(f.label)}</button>`).join('');
    host.querySelectorAll('[data-fix]').forEach(b => b.onclick = () => block.fix[+b.dataset.fix].act()); return; }
  const nr = aoiParts.filter(g => aoiRiparian.has(g)).length, cy = +el('pCycles').value || plan.cycles, pr = +el('pPeriod').value || plan.period;
  const acts = plan.actions.length ? plural(plan.actions.length, 'action') : 'grow only';
  host.className = 'runline';
  host.textContent = [aoiCountText() + (nr ? ` (${nr} riparian: not cut)` : ''), lastAoi ? `${fmt(lastAoi.acres)} acres` : '', PanUI.engineLabel(),
    `${plural(cy, 'period')} of ${plural(pr, 'year')}, to ${new Date().getFullYear() + cy * pr}`, acts].filter(Boolean).join(' · ');
}

/* time slider — recolor the AOI's pixels to the projected state at each cycle */
let simCycle=0, simTimer=null;
const SIM_MAP_META = { carbon:{cmap:'greens',units:'t C/ha'}, ba:{cmap:'viridis',units:'ft²/ac'}, volume:{cmap:'viridis',units:'ft³/ac'} };
// the metric to actually draw: the chosen one if the sim produced data for it, else the
// first metric that DID get a domain (e.g. carbon is empty for unported-FFE variants, so a
// carbon-default raster would be silently all-transparent — fall back to ba/volume).
function effSimMetric(){
  const sel = el('simMapMetric').value, doms = (lastSim && lastSim.domains) || {};
  if(doms[sel]) return sel;
  const first = Object.keys(doms)[0];
  return first || sel;
}
// URL of the pre-rendered, cached AOI image for (metric, cycle); token-versioned so the
// browser caches each immutably and the slider just swaps a ready image.
function simImgUrl(metric, cycle){
  const im = lastSim && lastSim.image; if(!im) return null;
  return `/simimage/${im.token}/${metric}/${cycle}.png`;
}
function renderSimLegend(){
  if(!lastSim || !lastSim.domains) return;
  const m=effSimMetric(), meta=SIM_MAP_META[m]||SIM_MAP_META.carbon, dom=lastSim.domains[m]||[0,1];
  el('simLegbar').style.background = CMAP_CSS[meta.cmap] || CMAP_CSS.viridis;
  el('simLegLo').textContent=fmt(dom[0]); el('simLegHi').textContent=fmt(dom[1]);
  el('simLegLabel').textContent = meta.units + (m!==el('simMapMetric').value ? ' •' : '');
}
function setupSlider(d){
  const sl=el('simSlider'); sl.max=Math.max(0,(d.ncycles||1)-1); sl.value=0; simCycle=0;
  el('timerow').style.display = (d.ncycles>1) ? 'flex' : 'none';
  el('simLayerGrp').hidden = !(d.image || d.stands); el('showSim').checked = true;
  renderSimLegend();
  updateSimTime(); setSimLayer(); drawSimChart(); updateLeftForCycle();
}
// drive the LEFT panel (species×DBH distribution + summary cards) to the projected cycle
function updateLeftForCycle(){
  if(!lastSim || !lastSim.dist) return;
  const c=lastSim.cycles[simCycle]||{}, cells=lastSim.dist[simCycle]||[];
  drawChart(cells, lastSim.sim_acres != null ? lastSim.sim_acres : lastSim.acres);
  const when = simCycle===0 ? 'now' : '+'+simCycle*(lastSim.period||plan.period)+'yr';
  if(el('cycleBadge')) el('cycleBadge').textContent = 'projected · '+when;
  const cards=[
    ['When', when, 'period '+simCycle],
    ['Basal area', fmt(c.ba_ac,1), 'ft²/ac'],
    ['Live carbon', fmt(c.carbon_total), 'tons, above ground'],
    ['Live volume'+PanUI.approx(lastSim.engine), fmt(c.volume), 'ft³'],
    ['Removed vol'+PanUI.approx(lastSim.engine), fmt(c.removed_volume), 'ft³'],
    ['Area simulated', fmt(lastSim.sim_acres != null ? lastSim.sim_acres : lastSim.acres), 'acres'],
  ];
  el('cards').innerHTML = cards.map(([k,v,u])=>
    `<div class="card"><div class="k">${k}</div><div class="v">${v}</div><div class="u">${u}</div></div>`).join('');
  el('statsGrp').hidden=false; el('chartGrp').hidden=false;
}
function updateSimTime(){
  const t = simCycle===0 ? 'now' : `+${simCycle*(plan.period||10)} yr`;
  el('simTime').textContent = simCycle===0 ? 'now' : `+${simCycle*(plan.period||10)} yr · period ${simCycle}`;
  if(el('simLayerWhen')) el('simLayerWhen').textContent = t;
}
function setSimLayer(){
  if(!map || !lastSim) return;
  if(lastSim.stands){                                // delineated stands: color the stand polygons
    if(map.getLayer('simlayer')) map.removeLayer('simlayer'); if(map.getSource('simlayer')) map.removeSource('simlayer');
    if(!el('showSim').checked){ StandsUI.clearSim(); return; }
    const m = effSimMetric(), meta = SIM_MAP_META[m]||SIM_MAP_META.carbon;
    StandsUI.showSim(lastSim, m, simCycle, (+el('simOp').value)/100||0.92, meta.cmap, (lastSim.domains||{})[m]||[0,1]);
    return;
  }
  StandsUI.clearSim();
  if(!lastSim.image) return;
  const im = lastSim.image;
  if(!el('showSim').checked){                        // dedicated toggle, independent of the whole-map layer
    if(map.getLayer('simlayer')) map.removeLayer('simlayer');
    if(map.getSource('simlayer')) map.removeSource('simlayer');
    return;
  }
  const metric = effSimMetric();                     // fall back off an empty metric so it's never blank
  const op = (+el('simOp').value)/100 || 0.92;
  const url = simImgUrl(metric, simCycle);
  const src = map.getSource('simlayer');
  if(src && src.updateImage){
    // cycle/metric changed → point the SAME image source at the cached image for this cycle
    src.updateImage({url, coordinates: im.corners});
    map.setPaintProperty('simlayer','raster-opacity',op);
  } else {
    if(map.getLayer('simlayer')) map.removeLayer('simlayer');
    if(map.getSource('simlayer')) map.removeSource('simlayer');
    // a single georeferenced image over the AOI (pre-rendered + cached server-side) —
    // ABOVE the translucent AOI fill (clearly visible), BELOW the AOI outline
    map.addSource('simlayer', {type:'image', url, coordinates: im.corners});
    const before = map.getLayer('aoi-line') ? 'aoi-line' : undefined;
    map.addLayer({id:'simlayer', type:'raster', source:'simlayer',
      paint:{'raster-opacity':op, 'raster-resampling':'nearest'}}, before);
  }
}
function clearSimLayer(){
  if(simTimer){ clearInterval(simTimer); simTimer=null; el('simPlay').textContent='▶'; }
  el('timerow').style.display='none'; el('simLayerGrp').hidden=true;
  if(map){ if(map.getLayer('simlayer')) map.removeLayer('simlayer'); if(map.getSource('simlayer')) map.removeSource('simlayer'); StandsUI.clearSim(); }
}
function onSlider(v){ simCycle=+v; el('simSlider').value=simCycle; updateSimTime(); setSimLayer(); drawSimChart(); updateLeftForCycle(); }
function toggleSimPlay(){
  if(simTimer){ clearInterval(simTimer); simTimer=null; el('simPlay').textContent='▶'; return; }
  el('simPlay').textContent='❚❚';
  const mx=+el('simSlider').max;
  simTimer=setInterval(()=>{ onSlider(simCycle>=mx ? 0 : simCycle+1); }, 850);
}

function drawSimChart(){
  const svg=el('simChart'); if(!svg) return; svg.innerHTML='';
  const has = !!(lastSim && lastSim.cycles && lastSim.cycles.length);
  el('simEmpty').style.display = has ? 'none' : 'block';
  el('planR').hidden = !has; el('planBody').classList.toggle('solo', !has);      // projection column only when there is something to show
  if(!lastSim || !lastSim.cycles || !lastSim.cycles.length) return;
  const metric=el('simMetric').value;
  const pts=lastSim.cycles.map(c=>({x:c.elapsed, y:+c[metric]||0}));
  const W=svg.clientWidth||360, H=150, mL=52, mB=22, mT=8, mR=10, pw=W-mL-mR, ph=H-mT-mB;
  const xmax=Math.max(...pts.map(p=>p.x),1), ymax=Math.max(...pts.map(p=>p.y),1)*1.08;
  const X=x=>mL+pw*x/xmax, Y=y=>mT+ph-ph*y/ymax;
  const ns='http://www.w3.org/2000/svg', add=(t,a)=>{const e=document.createElementNS(ns,t);for(const k in a)e.setAttribute(k,a[k]);svg.appendChild(e);return e;};
  for(let i=0;i<=3;i++){ const y=mT+ph-ph*i/3;
    add('line',{x1:mL,y1:y,x2:W-mR,y2:y,stroke:'#26332b','stroke-width':1});
    add('text',{x:mL-5,y:y+3,'text-anchor':'end',fill:'#8ba393','font-size':9}).textContent=fmt(ymax*i/3); }
  const isRem = metric==='removed_volume';
  const path='M'+pts.map(p=>X(p.x)+','+Y(p.y)).join(' L');
  if(isRem){ pts.forEach(p=>{ if(p.y>0) add('rect',{x:X(p.x)-4,y:Y(p.y),width:8,height:mT+ph-Y(p.y),fill:'#f59e0b',rx:1}); }); }
  else { add('path',{d:path,fill:'none',stroke:'#4ade80','stroke-width':2});
         pts.forEach(p=>add('circle',{cx:X(p.x),cy:Y(p.y),r:2.5,fill:'#4ade80'})); }
  const step=Math.ceil(pts.length/6);
  pts.forEach((p,i)=>{ if(i%step===0||i===pts.length-1) add('text',{x:X(p.x),y:H-7,'text-anchor':'middle',fill:'#8ba393','font-size':9}).textContent='+'+p.x; });
  // current-cycle marker (tracks the time slider)
  if(el('timerow').style.display!=='none'){ const mx=X(simCycle*(lastSim.period||plan.period));
    add('line',{x1:mx,y1:mT,x2:mx,y2:mT+ph,stroke:'#facc15','stroke-width':1.5,'stroke-dasharray':'3 2'}); }
}

function onAoiReady(cells){
  aoiOk = true; updateRunLine();
  el('landscapeGrp').hidden = PanUI.isPan();      // PPE budget is FVS-only
  el('planDet').open = true;
  el('planSub').textContent = isStandSrc() ? `${aoiParts.length} polygon${aoiParts.length===1?'':'s'}, each simulated on its own` : 'ready — add actions and run';
  // seed the plant species picker with the AOI's own species + common western codes
  const dl=el('splist'); if(!dl) return;
  const seen=new Set(), out=[];
  ['DF','PP','LP','ES','AF','WL','GF','WP','WH','RC','WF','JU','PI','AS','LM'].forEach(s=>{seen.add(s);out.push(s);});
  (cells||[]).forEach(c=>{ const s=(c.symbol||'').slice(0,2).toUpperCase(); if(s&&!seen.has(s)){seen.add(s);out.push(s);} });
  PanUI.setFvsSpecies(out);
}

// PPE cross-stand harvest budget — pick which plots to cut each cycle to meet a target flow
async function runLandscape(){
  if(!currentAoiGeom){ setStatus('Choose stands or draw an area first'); return; }
  const policy = {
    common_year:+el('lsYear').value, target_expr:el('lsTarget').value.trim()||'1000',
    priority_expr:el('lsPriority').value, credit_expr:el('lsCredit').value,
    cycles:+el('lsCycles').value, period:+el('lsPeriod').value };
  el('runLandscape').disabled=true; el('lsInfo').textContent='running the harvest budget across the stands (FVSjl)…';
  el('lsResult').innerHTML='';
  try{
    const res=await fetch('/api/landscape',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({geometry:currentAoiGeom, policy})});
    const d=await res.json();
    if(!res.ok||d.error){ el('lsInfo').textContent='error: '+(d.error||res.status); return; }
    el('lsInfo').textContent = `${d.variant} · ${d.nplots} plots`
      + (d.nexcluded?` · ${d.nexcluded} excluded (other variant)`:'')
      + (d.capped?' · capped to largest':'');
    const rows = (d.cycles||[]).map(c=>{
      const bar = Math.max(0, Math.min(100, c.pct_of_target));
      return `<tr><td>+${c.elapsed}yr</td><td>${c.ncut}/${c.nstands}</td>`
        + `<td style="font-family:var(--mono)">${fmt(c.resource,0)} / ${fmt(c.target,0)}</td>`
        + `<td style="width:70px"><div style="height:8px;background:var(--panel2);border-radius:3px;overflow:hidden">`
        + `<div style="height:100%;width:${bar}%;background:var(--accent2)"></div></div></td>`
        + `<td style="color:var(--muted)">${Math.round(c.pct_of_target)}%${c.hvpart>0?` · part ${c.hvpart}`:''}</td></tr>`;
    }).join('');
    el('lsResult').innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:12px">`
      + `<tr style="color:var(--muted);text-align:left"><th>when</th><th>cut</th><th>resource</th><th></th><th>%target</th></tr>`
      + rows + `</table>`;
  }catch(err){ el('lsInfo').textContent='error: '+err.message; }
  finally{ el('runLandscape').disabled=false; }
}

// ---------------- scenario comparison ----------------
const CMP_LABEL = { carbon_total:'Total carbon (t)', carbon_live_ag:'Live carbon (t)',
  volume:'Standing volume (ft³)', ba_ac:'Basal area (ft²/ac)', removed_volume:'Removed volume (ft³)' };
const CMP_ORDER = ['carbon_total','carbon_live_ag','volume','ba_ac','removed_volume'];
const cmpS = () => scenarios.filter(s=>s.result);
const cmpLabel = m => CMP_LABEL[m];
const SCEN_COLORS = ['#4ade80','#facc15','#38bdf8','#f472b6','#fb923c','#a78bfa','#34d399','#f87171'];
const scenColor = i => SCEN_COLORS[i % SCEN_COLORS.length];

function openCompare(){
  if(cmpS().length<2){ return; }
  el('compareModal').style.display='flex';   // toggle display (inline style beats [hidden])
  renderCompare();
}
function closeCompare(){ el('compareModal').style.display='none'; }

function compareTableHTML(){
  const base = cmpS()[0].result.cycles;
  const last = r => (r.cycles && r.cycles.length) ? r.cycles[r.cycles.length-1] : {};
  const totRem = r => (r.cycles||[]).reduce((a,c)=>a+(+c.removed_volume||0),0);
  const rows = cmpS().map((s,i)=>{
    const L=last(s.result), b=last({cycles:base});
    const d=(k)=> i===0 ? '' : `<span style="color:var(--muted)">(${(L[k]-b[k])>=0?'+':''}${fmt(L[k]-b[k])})</span>`;
    return `<tr>
      <td><span style="color:${scenColor(i)}">■</span> ${PanUI.esc(s.name)}<div style="color:var(--muted);font-size:11px">${PanUI.esc(PanUI.scenMeta(s))}</div><div style="color:var(--muted);font-size:11px">${PanUI.esc(planSummary(s.plan))}</div></td>
      <td>${fmt(L.ba_ac,1)}</td>
      <td>${fmt(L.carbon_total)} ${d('carbon_total')}</td>
      <td>${fmt(L.volume)} ${d('volume')}</td>
      <td>${fmt(totRem(s.result))}</td>
      <td>${fmt(s.result.sim_acres != null ? s.result.sim_acres : s.result.acres)}</td></tr>`;
  }).join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:12px">
    <tr style="color:var(--muted);text-align:left"><th>Scenario</th><th>Final BA</th><th>Final carbon (t)</th>
      <th>Final volume (ft³)</th><th>Σ removed (ft³)</th><th>Area simulated (acres)</th></tr>${rows}</table>
    ${cmpS().length > 1 ? '<div class="hint" style="margin-top:6px">Deltas in parentheses are vs the first scenario (baseline), at the final projected cycle.</div>' : ''}`;
}
// which metrics have any non-zero data across scenarios (skip all-zero charts, e.g.
// "removed volume" when every scenario is grow-only)
function activeMetrics(){
  return CMP_ORDER.filter(m => cmpS().some(s =>
    (s.result.cycles||[]).some(c => Math.abs(+c[m]||0) > 0)));
}
function renderCompare(){
  const sub = el('cmpSub'); if(sub) sub.textContent = `${cmpS().length} scenarios · all metrics vs. time`;
  const series = m => cmpS().map((s,i)=>({name:s.name, color:scenColor(i), pts:(s.result.cycles||[]).map(c=>({x:c.elapsed, y:+c[m]||0}))}));
  const shown = ReportUI.METRIC_ORDER.filter(m => activeMetrics().includes(m));       // the stand first, then what was taken from it
  const charts = shown.map(m =>
    `<div style="background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:10px">
       <div style="color:var(--muted);font-size:12px;margin-bottom:4px">${cmpLabel(m)}</div>
       ${Charts.lines(series(m), {W:440, H:230, theme:'dark'})}</div>`).join('');
  el('cmpBody').innerHTML =
    `<div class="swatches" style="margin:0 0 10px">${shown.length ? Charts.linesLegend(series(shown[0])) : ''}</div>
     <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:12px">${charts}</div>
     <div style="margin-top:14px">${compareTableHTML()}</div>`;
}

(window.FE_READY || Promise.resolve()).then(boot).catch(err => { console.error(err); try { setError('startup error', err); } catch(_){} });
