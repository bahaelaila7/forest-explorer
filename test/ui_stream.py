#!/usr/bin/env python3
"""The page in its STREAMED form, in headless Chromium: public/ from a plain static server, every datum by byte range from a stand-in for the public
bucket (scripts/stream/range_server.py), no Forest Explorer server anywhere. Needs the bundles (scripts/stream/*) in a folder.
  (from the repo root, the paths absolute, as test/ui_stand_tiles.py)  ... .uivenv/bin/python apps/forest-explorer/test/ui_stream.py BUNDLES [shots dir]
PASS / FAIL lines, exit code 1 on any FAIL."""
import atexit, gzip, json, os, shutil, struct, sys, tempfile, threading, time, zipfile, zlib
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE); sys.path.insert(0, os.path.join(APP, 'scripts', 'stream')); import pack_zip as P, range_server as R
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None; ok = True; hits = []


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' \u2014 {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def host(folder, port, note=False):
    H = type('H', (R.H,), {'root': folder})
    if note: H._head = lambda s, code, extra: (hits.append((s.path, s.headers.get('Range'), code, int(extra.get('Content-Length', 0)))), R.H._head(s, code, extra))[1]
    s = R.http.server.ThreadingHTTPServer(('127.0.0.1', port), H); threading.Thread(target=s.serve_forever, daemon=True).start()


raw = b''.join(b'\x00' + bytes((205, 208, 203)) * 256 for _ in range(256)); chunk = lambda k, d: struct.pack('>I', len(d)) + k + d + struct.pack('>I', zlib.crc32(k + d) & 0xffffffff)
GREY = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 256, 256, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')      # the background maps of other sites, plain grey here
# the bundles, and beside them what a page not changed must take: a further stand map with a number of its own, an older version, a stranger's zip
far = tempfile.mkdtemp(dir=sys.argv[1]); atexit.register(shutil.rmtree, far); [os.link(os.path.join(sys.argv[1], f), os.path.join(far, f)) for f in os.listdir(sys.argv[1]) if f.endswith('.zip')]
with zipfile.ZipFile(next(os.path.join(far, f) for f in os.listdir(far) if f.startswith('stands-gafl-2022_v'))) as z: fc = json.loads(gzip.decompress(z.read('12003.geojson.gz'))); ix = json.loads(gzip.decompress(z.read('index.json.gz')))
fc['features'] = fc['features'][:400]; [f['properties'].update(SITE=i % 7) for i, f in enumerate(fc['features'])]; ix['counties'] = [c for c in ix['counties'] if c['geoid'] == '12003']
for n, v in (('12003.geojson', fc), ('index.json', ix)): json.dump(v, open(os.path.join(far, n), 'w'))
P.pack(far, dict(id='stands-test', version='2026-12-18', type='stands', title='Another stand map', order=20, colors=[dict(name='SITE', label='site class', units='', lo=0, hi=6)]), [(n, os.path.join(far, n), True) for n in ('12003.geojson', 'index.json')])
P.pack(far, dict(id='treemap2022', version='2020-01-01', type='raster', title='old', order=1, attributes=[]), []); zipfile.ZipFile(os.path.join(far, 'stranger.zip'), 'w').writestr('photo.txt', 'x')
host(far, 9109, True); host(os.path.join(APP, 'public'), 9110); cfg = {'mode': 'stream', 'list': 'http://127.0.0.1:9109/?list-type=2'}
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']); ctx = b.new_context(viewport={'width': 1500, 'height': 950}); errors, asked = [], []
    ctx.route(lambda u: '127.0.0.1' not in u, lambda r: r.fulfill(body=GREY, content_type='image/png', headers={'Access-Control-Allow-Origin': '*'})); ctx.route('**/data.local.json', lambda r: r.fulfill(json=cfg)); pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('console', lambda m: m.type == 'error' and not any(t in m.text for t in ('Failed to load resource', 'net::ERR', 'map error', 'ERR_FAILED')) and errors.append(m.text)); pg.on('response', lambda r: asked.append((r.url, r.status)))
    get = lambda u: pg.evaluate("u => fetch(u).then(async r => [r.status, await r.json()])", u)
    shot = lambda n: SHOTS and (os.makedirs(SHOTS, exist_ok=True), pg.screenshot(path=os.path.join(SHOTS, n + '.png')))
    def go(lng, lat, zoom):
        for _ in range(12):
            pg.evaluate(f"map.stop(); map.jumpTo({{center:[{lng}, {lat}], zoom:{zoom}}})"); time.sleep(0.8)
            c = pg.evaluate("[map.getCenter().lng, map.getCenter().lat, map.getZoom()]")
            if abs(c[0] - lng) < 1e-6 and abs(c[2] - zoom) < 1e-6: return
    t0 = time.time(); pg.goto('http://127.0.0.1:9110/index.html?data=data.local.json'); pg.wait_for_function("typeof map !== 'undefined' && !!map && !!document.getElementById('stArea')", timeout=60000); pg.wait_for_function("!document.getElementById('stHere').hidden", timeout=30000); time.sleep(2)
    n, m = get('/api/meta'); check('the page starts with no server: its sources come from the bundles', n == 200 and [s['id'] for s in m['sources']] == ['ae-gafl-2022', 'treemap2022', 'aes-gafl-2022', 'aes-baker-2025'], f'{time.time() - t0:.1f} s; {[s["id"] for s in m["sources"]]}')
    print('     status line:', pg.inner_text('#status')); shot('start')
    pg.wait_for_function("map.getLayer('stands-ov-fill') && map.queryRenderedFeatures({layers: ['stands-ov-fill']}).length > 100", timeout=60000); d = pg.evaluate("[document.getElementById('stArea').selectedOptions[0].textContent, document.getElementById('stColor').value, document.getElementById('source').value, document.getElementById('stAbout').textContent, document.getElementById('showAttr').checked, document.getElementById('attr').value, document.getElementById('stOn').checked]")
    check('it opens on the first stand map, coloured by its vegetation, with the source that goes with it', 'generated vegetation' in d[0] and d[1] == 'AE_BA' and d[2] == 'ae-gafl-2022' and 'no TreeMap' in d[3] and not d[4] and d[5] == 'carbon_l' and d[6], d); time.sleep(1); shot('opening')
    # the stands
    pg.evaluate("document.getElementById('accLayers').open = true; document.getElementById('stGrp').open = true; null"); pg.select_option('#stArea', 'tiles'); pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = true; e.dispatchEvent(new Event('change')); })()")
    pg.wait_for_function("!!map.getLayer('stands-fill')", timeout=30000); time.sleep(1); go(-82.38, 30.26, 12); pg.wait_for_function("map.queryRenderedFeatures({layers: ['stands-fill']}).length > 50", timeout=60000)
    check('the stands of every county are drawn from the far file', True, f"{pg.evaluate('map.queryRenderedFeatures({layers: [`stands-fill`]}).length')} in view"); shot('stands')
    pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = false; e.dispatchEvent(new Event('change')); })()"); pg.select_option('#stArea', 'county:12003'); pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = true; e.dispatchEvent(new Event('change')); })()")
    pg.wait_for_function("map.getSource('stands') && map.getSource('stands').type === 'geojson'", timeout=60000); time.sleep(2); check("one county's stands load", 'ha forest land' in pg.inner_text('#stStatus'), pg.inner_text('#stStatus')); pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = false; e.dispatchEvent(new Event('change')); })()")
    pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = false; e.dispatchEvent(new Event('change')); })()"); pg.select_option('#stArea', 'stands-test:county:12003'); pg.select_option('#stColor', 'SITE'); pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = true; e.dispatchEvent(new Event('change')); })()")
    pg.wait_for_function("map.getSource('stands') && map.querySourceFeatures('stands').some(f => f.properties.SITE != null)", timeout=60000); check('a further stand map, with a number the page did not know, needs no change of the page', '400' in pg.inner_text('#stStatus') and 'Another stand map' in pg.inner_html('#stArea'), pg.inner_text('#stStatus')); pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = false; e.dispatchEvent(new Event('change')); })()")
    # the maps
    for src in ('treemap2022', 'ae-gafl-2022', 'aes-gafl-2022'):
        pg.evaluate("s => { document.getElementById('source').value = s; document.getElementById('source').dispatchEvent(new Event('change')); const e = document.getElementById('showAttr'); if (!e.checked) { e.checked = true; e.dispatchEvent(new Event('change')); } }", src); time.sleep(0.5); k = len(asked); go(-82.38, 30.26, 11); pg.wait_for_function("map.areTilesLoaded()", timeout=60000)
        for _ in range(60):                                        # (a map counts as loaded before its first tile is asked for: wait for answers of this source)
            if sum('/tiles/' in u and s == 200 and (src in u or src == 'ae-gafl-2022') for u, s in asked) > 4: break
            pg.wait_for_timeout(500)
        st = [s for u, s in asked if '/tiles/' in u and (src in u or src == 'ae-gafl-2022')]; check(f'the map of {src} is drawn', len(st) > 4 and set(st) <= {200, 204} and 200 in st and not pg.evaluate("document.getElementById('status').textContent.includes('error')"), f'{len(st)} tiles'); asked.clear(); shot('map_' + src)
    pg.evaluate("(() => { const e = document.getElementById('showBare'); e.checked = true; e.dispatchEvent(new Event('change')); })()"); time.sleep(1); pg.wait_for_function("map.areTilesLoaded()", timeout=60000); time.sleep(1); shot('bare'); st = [s for u, s in asked if '/landtiles/' in u]; check('the bare forest land is drawn', st and set(st) <= {200, 204} and 200 in st, f'{len(st)} tiles')
    # an area
    for src in ('aes-gafl-2022', 'treemap2022'):
        pg.evaluate("s => { document.getElementById('source').value = s; document.getElementById('source').dispatchEvent(new Event('change')); }", src); t0 = time.time()
        pg.evaluate("aoiParts = [{type:'Polygon',coordinates:[[[-82.41,30.21],[-82.352,30.223],[-82.333,30.262],[-82.371,30.301],[-82.41,30.21]]]}]; aoiStandIds = [null]; document.getElementById('cards').innerHTML = ''; submitAoiUnion()"); pg.wait_for_function("document.getElementById('cards').innerText.includes('ft\u00b2/ac')", timeout=60000)
        check(f'the summary of a drawn area, {src}', True, f"{time.time() - t0:.1f} s: " + pg.inner_text('#cards').replace('\n', ' ')[:150]); time.sleep(1); shot('area_' + src)
    r = pg.evaluate("g => fetch('/api/aoi', {method: 'POST', body: g, headers: {'Content-Type': 'application/octet-stream', 'X-Filename': 'a.geojson'}}).then(r => r.json())", json.dumps({'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': [[[-82.41, 30.21], [-82.35, 30.22], [-82.33, 30.26], [-82.41, 30.21]]]}}]})); check('an uploaded GeoJSON is read', r.get('npixels', 0) > 1000, r.get('error', r.get('npixels')))
    # the FIA plots
    pg.evaluate("(() => { const g = document.getElementById('fiaGrp'); g.open = true; document.getElementById('accLayers').open = true; document.getElementById('showAttr').checked = false; document.getElementById('showAttr').dispatchEvent(new Event('change')); document.getElementById('fiaOn').click(); })()"); go(-83.5, 32.5, 9); time.sleep(1)
    try: pg.wait_for_function("map.getLayer('fia-dots') && map.queryRenderedFeatures({layers: ['fia-dots']}).length > 50", timeout=40000)
    except Exception: pass
    dots = pg.evaluate("map.queryRenderedFeatures({layers: ['fia-dots']}).length"); check('the FIA plots are on the map', dots > 50, dots); n, o = get('/api/fiaplots/options?source=nimiwae'); check('the FIA plots answer', n == 200 and o['n_plots'] == 7550, o.get('error', o.get('n_plots'))); shot('fia')
    key = pg.evaluate("fetch('/api/fiaplots/points', {method:'POST', body: JSON.stringify({west:-84, south:32, east:-83, north:33})}).then(r => r.json()).then(r => r.points.sort((a, b) => b.n_trees - a.n_trees)[0].key)"); r = pg.evaluate("k => fetch('/api/fiaplots/trajectories', {method:'POST', body: JSON.stringify({plot:k, options:{}})}).then(r => r.json())", key); check("a plot's trajectories are drawn from its own piece", r.get('n_plotted', 0) > 10, r.get('error', r.get('n_plotted')))
    q = pg.evaluate("k => { const f = map.queryRenderedFeatures({layers: ['fia-dots']}).find(f => f.properties.key === k) || map.queryRenderedFeatures({layers: ['fia-dots']})[0], p = map.project(f.geometry.coordinates), m = document.getElementById('map').getBoundingClientRect(); return [p.x + m.left, p.y + m.top]; }", key); t0 = time.time(); pg.mouse.click(*q); pg.wait_for_selector('#fiaPanel', state='visible', timeout=10000)
    try: pg.wait_for_function("!document.getElementById('fiaPanel').innerText.includes('loading')", timeout=40000)
    except Exception: pass
    paths = pg.evaluate("[...document.getElementById('fiaCharts').children].map(c => c.querySelectorAll('path, polyline, circle, line').length)"); check("a click on a plot draws its trees' charts, one a source", len(paths) == 4 and paths[0] > 10 and 'loading' not in pg.inner_text('#fiaPanel'), f'{time.time() - t0:.1f} s, marks {paths}'); shot('fia_plot')
    n, j = get('/proto/manifest.json'); check('the prototype layers are listed', n == 200 and len(j['layers']) > 20, len(j.get('layers', []))); n, j = get('/stands/baker_fl.geojson'); check('the first prototype area is read', n == 200 and len(j['features']) > 1000, len(j.get('features', [])))
    o = pg.evaluate("(() => { const s = document.getElementById('stArea'), g = s.firstElementChild; return [g.label, [...g.children].map(x => [x.value, x.textContent])]; })()")
    check('the list of stand areas begins with the maps of all counties: the one on the generated vegetation, then the one on TreeMap', o[0] == 'All counties' and 'generated vegetation' in o[1][0][1] and 'TreeMap' in o[1][1][1], o)
    pg.select_option('#stArea', o[1][1][0]); time.sleep(2.5); t = pg.evaluate("[document.getElementById('stColor').value, map.getSource('stands').type, document.getElementById('stAbout').textContent.includes('TreeMap'), sourceInfo().id]"); check('choosing the map on TreeMap shows it whole, coloured by TreeMap\u2019s basal area', t[:3] == ['BALIVE', 'vector', True], t); shot('stands_treemap')
    pg.select_option('#stArea', o[1][0][0]); time.sleep(2.5); t = pg.evaluate("[document.getElementById('stColor').value, sourceInfo().id]"); check('and back: the map on the generated vegetation by its own, which is also the data source again', t == ['AE_BA', 'ae-gafl-2022'], t)
    check('the run panel is there, with the engines of the site (test/ui_sim.py runs them)', pg.is_visible('#planpanel') and 'Biomass Succession' in pg.inner_text('#subline'), pg.inner_text('#subline'))
    n, j = get('/api/landscape'); check('what no engine here does is refused in words', n >= 400 and bool(j.get('error')), j)
    check('everything was read in pieces, never a whole file', hits and all(c == 206 or c == 200 and not q for _, q, c, _ in hits) and all(q for _, q, c, _ in hits if c != 200), f'{len(hits)} requests, {sum(h[3] for h in hits) / 1e6:.0f} MB, largest {max(h[3] for h in hits) / 1e6:.1f} MB')
    check('no errors on the page', not errors, errors[:6]); b.close()
sys.exit(0 if ok else 1)
