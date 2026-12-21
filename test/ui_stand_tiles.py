#!/usr/bin/env python3
"""Offline UI check of the stands of every county as ONE tiled layer (public/stands.js, area "All counties (tiles)"; standmap G59, bar K6): the real
page in headless Chromium, NO server started. public/ files come from disk, the API from public/mock_pan.js (?mock=1), /countystands/* from the made
layers of test/data/stand_tiles (built and checked by standmap scripts/test_g41_stand_tiles.py with KEEP_DIR: two counties, 168 square stands); the
tile file is served by byte range, as the server does.

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_stand_tiles.py [shots dir]
  (from the repo root; the paths absolute)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the tiled area is offered when its record is there, and not without it; switched on, nothing
is loaded whole, the map goes to the layer's bounds and the tiles are asked for by byte range only; further out than the tiles' least zoom the
counties show with their means and a click on one goes to it; a click on a stand of the tiles opens the same popup as the county layer's stand of that
id; "Simulate this stand" loads the stand's county and hands on the same id with its whole outline; a shift-click selects the stand the same way;
no console errors."""
import sys, os, json, re, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public'); DATA = os.path.join(HERE, 'data', 'stand_tiles')
BASE = 'http://fe.test'; ok = True; TILES = True; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
ranges, whole, county_files = [], [], []


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def png(width, height, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, (70, 120, 60)); PM = open(os.path.join(DATA, 'stands.pmtiles'), 'rb').read()


def serve(route):
    url = route.request.url
    if not url.startswith(BASE): return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]
    if path == '/countystands/stands.pmtiles':                    # as Server.jl's _county_tiles_range: a byte range or nothing
        if not TILES: return route.fulfill(status=404, body='{}')
        m = re.match(r'^bytes=(\d+)-(\d*)$', route.request.headers.get('range', ''))
        if not m: whole.append(url); return route.fulfill(status=400, body='{"error":"a byte range is needed"}')
        a = int(m.group(1)); b = min(int(m.group(2)) if m.group(2) else len(PM) - 1, len(PM) - 1)
        if a >= len(PM) or b < a: return route.fulfill(status=416, headers={'Content-Range': f'bytes */{len(PM)}'}, body='')
        ranges.append((a, b))
        return route.fulfill(status=206, content_type='application/octet-stream', body=PM[a:b + 1], headers={'Content-Range': f'bytes {a}-{b}/{len(PM)}', 'Accept-Ranges': 'bytes', 'ETag': '"made"', 'Cache-Control': 'no-cache'})
    if path.startswith('/countystands/'):
        name = path[len('/countystands/'):]; file = os.path.join(DATA, name)
        if not re.fullmatch(r'[A-Za-z0-9_]+\.(geojson|json)', name) or not os.path.isfile(file) or (not TILES and name in ('stand_tiles.json', 'counties_overview.geojson')): return route.fulfill(status=404, body='{}')
        if re.fullmatch(r'\d{5}\.geojson', name): county_files.append(name)
        return route.fulfill(status=200, content_type='application/json', body=open(file, 'rb').read())
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/') or path.startswith('/proto/'): return route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


REC = json.load(open(os.path.join(DATA, 'stand_tiles.json'))); ID = 12001000056; AT = (-82.478, 30.022)      # stand 56 of the first county: column 5, row 5
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', serve)
    ctx.add_init_script("try { if (!localStorage.getItem('feUI')) localStorage.setItem('feUI', JSON.stringify({ stands: false })); } catch (e) {}")      # these checks begin with the stands off: since 2026-12-21 a page with a county stand map starts with them on (docs/USABILITY.md C5) unless they were turned off
    pg = ctx.new_page(); errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    ready = "typeof map !== 'undefined' && !!document.getElementById('stArea')"

    def start(tiles=True):
        pg.goto(BASE + '/?mock=1'); pg.wait_for_function(ready, timeout=60000); pg.wait_for_function("!document.getElementById('stHere').hidden", timeout=20000)
        if tiles: pg.wait_for_function("[...document.getElementById('stArea').options].some(o => o.value === 'tiles')", timeout=20000)
        pg.wait_for_function("!map.isMoving()", timeout=30000); time.sleep(1.0)
        pg.evaluate("document.getElementById('accLayers').open = true; document.getElementById('stGrp').open = true; map.__fit = map.fitBounds; null")

    def go(lng, lat, zoom):                                       # (the page fits the map on its own while it starts: jump until the jump holds)
        for _ in range(12):
            pg.evaluate(f"map.stop(); map.jumpTo({{center:[{lng}, {lat}], zoom:{zoom}}})"); time.sleep(0.9)
            c = pg.evaluate("[map.getCenter().lng, map.getCenter().lat, map.getZoom(), map.isMoving()]")
            if abs(c[0] - lng) < 1e-6 and abs(c[1] - lat) < 1e-6 and abs(c[2] - zoom) < 1e-6 and not c[3]: return
        raise SystemExit(f'the map does not stay at {lng}, {lat}: {c}')

    def drawn(layer, lng, lat):
        return pg.evaluate(f"(() => {{ if (!map.getLayer('{layer}')) return null; const p = map.project([{lng}, {lat}]); return map.queryRenderedFeatures([p.x, p.y], {{layers: ['{layer}']}}).map(f => f.properties); }})()")

    def click(lng, lat, modifiers=None):
        q = pg.evaluate(f"(() => {{ const p = map.project([{lng}, {lat}]), m = document.getElementById('map').getBoundingClientRect(); return [p.x + m.left, p.y + m.top]; }})()")
        if modifiers: pg.keyboard.down('Shift')
        pg.mouse.click(q[0], q[1])
        if modifiers: pg.keyboard.up('Shift')

    popup = lambda: pg.evaluate("(() => { const e = document.querySelector('.stpop'); return e ? [e.querySelector('b').textContent, [...e.querySelectorAll('tr')].map(r => [...r.children].map(c => c.textContent))] : null; })()")
    start()
    opts = pg.evaluate("[...document.getElementById('stArea').querySelectorAll('option')].map(o => [o.value, o.textContent])")
    check('the tiled layer is offered beside the counties, before every other area', opts[0] == ['tiles', 'All counties — 168 stands (tiles)'] and ['county:12001', 'Made 12001 County, FL'] in opts, opts[:4])
    pg.select_option('#stArea', 'tiles'); pg.evaluate("(() => { const e = document.getElementById('stOn'); if (!e.checked) { e.checked = true; e.dispatchEvent(new Event('change')); } })()")
    pg.wait_for_function("!!map.getSource('stands') && !!map.getLayer('stands-fill') && !!map.getLayer('stands-ov-fill')", timeout=30000); pg.wait_for_function("!map.isMoving()", timeout=30000); time.sleep(1.0)
    src = pg.evaluate("[map.getSource('stands').type, map.getLayer('stands-fill').sourceLayer, map.getLayer('stands-fill').minzoom, map.getLayer('stands-ov-fill').maxzoom]")
    bnd = pg.evaluate("(() => { const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; })()"); rb = REC['bounds']
    check('switched on: a vector source read by tile, the stands from the tiles\' least zoom and the counties\' overview below it; no county file is loaded', src == ['vector', 'stands', 10, 10] and not county_files, f'{src} {county_files}')
    check('the map goes to the layer\'s bounds', bnd[0] <= rb[0] and bnd[1] <= rb[1] and bnd[2] >= rb[2] and bnd[3] >= rb[3] and (bnd[2] - bnd[0]) < 6 * (rb[2] - rb[0]), bnd)
    check('the status line says what is shown', pg.inner_text('#stStatus').startswith('168 stands of 2 counties, as tiles') and 'zoom 10' in pg.inner_text('#stStatus'), pg.inner_text('#stStatus'))
    pg.evaluate("map.fitBounds = function () { return this; }; null")       # from here on the map stays where the test puts it (the county clicked below is checked with the real one)

    go(AT[0], AT[1], 8); pg.wait_for_function("map.areTilesLoaded()", timeout=30000); time.sleep(1.0); ov = drawn('stands-ov-fill', *AT); st = drawn('stands-fill', *AT)
    check('further out than the tiles\' least zoom: the county is drawn with its means, no stand is', ov and ov[0]['geoid'] == '12001' and ov[0]['stands'] == 120 and abs(ov[0]['BALIVE'] - 110.5) < 0.01 and st == [], f'{ov} {st}')
    pg.select_option('#stColor', 'BALIVE'); paint = pg.evaluate("[JSON.stringify(map.getPaintProperty('stands-ov-fill', 'fill-color')), JSON.stringify(map.getPaintProperty('stands-fill', 'fill-color'))]")
    pg.select_option('#stColor', 'status'); flat = pg.evaluate("map.getPaintProperty('stands-ov-fill', 'fill-color')")
    check('coloured by a number, the counties take the colour of their mean; by status (a county has none), one colour', paint[0] == paint[1] and 'interpolate' in paint[0] and isinstance(flat, str), f'{paint[0][:60]} {flat}')
    pg.evaluate("map.fitBounds = map.__fit; null"); click(*AT); pg.wait_for_function("map.getZoom() > 9.5 && !map.isMoving()", timeout=30000); c = pg.evaluate("[map.getCenter().lng, map.getCenter().lat, map.getZoom()]")
    check('a click on a county of the overview goes to it', abs(c[0] - (-82.476)) < 0.01 and abs(c[1] - 30.02) < 0.01 and c[2] > 10, c)
    pg.evaluate("map.fitBounds = function () { return this; }; null")

    n0 = len(ranges); go(AT[0], AT[1], 11); pg.wait_for_function("map.areTilesLoaded()", timeout=30000)
    pg.wait_for_function(f"(() => {{ const p = map.project([{AT[0]}, {AT[1]}]); return map.queryRenderedFeatures([p.x, p.y], {{layers: ['stands-fill']}}).length > 0; }})()", timeout=30000); time.sleep(0.5)
    st = drawn('stands-fill', *AT); n_drawn = pg.evaluate("new Set(map.queryRenderedFeatures({layers: ['stands-fill']}).map(f => f.properties.stand_id)).size")
    check('at zoom 11 the stands are drawn from the tiles: the stand at the point, and all 168 in view', st and st[0]['stand_id'] == ID and n_drawn == 168, f'{st[:1]} {n_drawn}')
    check('the tile file is read by byte range only, in pieces (never whole)', len(ranges) > 0 and not whole and all(0 <= a <= e < len(PM) for a, e in ranges) and max(e - a + 1 for a, e in ranges) <= len(PM), f'{len(ranges)} ranges, {len(ranges) - n0} for this view; whole: {whole}')
    click(*AT); pg.wait_for_selector('.stpop', timeout=10000); tile_pop = popup()
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, 'stand_tiles.png'))
    check('a click on a stand of the tiles opens its popup', tile_pop and tile_pop[0] == f'Stand {ID}' and ['basal area', '106 ft²/ac'] in tile_pop[1] and any('2019 to 2022' in r[0] for r in tile_pop[1]), tile_pop)
    check('still no county file loaded', not county_files, county_files)
    shown = lambda: pg.evaluate("[document.getElementById('stArea').value, map.getSource('stands').type, !!map.getSource('stands-ov'), !!map.getLayer('stands-fill')]"); ALL = ['tiles', 'vector', True, True]
    full = {f['properties']['stand_id']: f['geometry'] for c in ('12001', '12003') for f in json.load(open(os.path.join(DATA, c + '.geojson')))['features']}
    lum = pg.evaluate('''() => { const L = c => { const v = c.match(/[\\d.]+/g).slice(0, 3).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
      const bg = L(getComputedStyle(document.querySelector('.maplibregl-popup-content')).backgroundColor); return ['.maplibregl-popup-close-button', '.stpop td'].map(q => { const f = L(getComputedStyle(document.querySelector(q)).color); return (Math.max(f, bg) + 0.05) / (Math.min(f, bg) + 0.05); }); }''')
    check('the popup\'s × and its labels can be read on its background (contrast at least 4.5)', min(lum) >= 4.5, [round(x, 1) for x in lum]); pg.screenshot(path=os.environ.get('POPUP_SHOT', '/tmp/popup.png'))
    pg.click('#stSim'); pg.wait_for_function(f"aoiStandIds.length === 1 && aoiStandIds[0] === {ID}", timeout=30000); time.sleep(1.0)
    aoi = pg.evaluate("[aoiParts.length, JSON.stringify(aoiParts[0])]")
    check('"Simulate this stand": its county\'s file alone is read, the stand is handed on with its whole outline, and the stands of all counties stay on the map', county_files == ['12001.geojson'] and aoi[0] == 1 and json.loads(aoi[1]) == full[ID] and shown() == ALL, f'{county_files} {aoi[0]} {shown()}')
    pg.evaluate("clearAoi()"); go(AT[0], AT[1], 11); pg.wait_for_function("map.areTilesLoaded()", timeout=30000); time.sleep(0.5); other = [f['stand_id'] for f in pg.evaluate("map.queryRenderedFeatures({layers: ['stands-fill']}).map(f => f.properties)") if f['stand_id'] != ID][0]
    click(*AT, modifiers=['Shift']); pg.wait_for_function("document.getElementById('stSelCount').textContent.startsWith('1 stand')", timeout=30000); time.sleep(0.8); one = shown()
    s1 = pg.evaluate("[vegSource, aoiStandIds, map.getZoom(), JSON.stringify(map.getFilter('stands-pick'))]")
    check('a shift-click on a stand of the tiles: the stand is the selection and marked on the map, the layer and the view stay, its county is not read twice', s1[0] == 'stands' and s1[1] == [ID] and abs(s1[2] - 11) < 1e-6 and str(ID) in s1[3] and one == ALL and county_files == ['12001.geojson'], f'{s1} {one} {county_files}')
    box = lambda g: [f(q[k] for r in (g['coordinates'] if g['type'] == 'Polygon' else [x for p_ in g['coordinates'] for x in p_]) for q in r) for f, k in ((min, 0), (min, 1), (max, 0), (max, 1))]
    b4 = box(full[ID]); d = 0.004; ring = [[b4[0] - d, b4[1] - d], [b4[2] + d, b4[1] - d], [b4[2] + d, b4[3] + d], [b4[0] - d, b4[3] + d], [b4[0] - d, b4[1] - d]]
    pg.evaluate("g => StandsUI.selectInPolygon(g)", {'type': 'Polygon', 'coordinates': [ring]}); time.sleep(1.0); s2 = pg.evaluate("[aoiStandIds, aoiParts.map(g => JSON.stringify(g))]")
    check('stands selected inside a polygon, over the tiles: several, each with its whole outline; the layer stays', len(s2[0]) > 2 and s2[0][0] == ID and len(set(s2[0])) == len(s2[0]) and all(json.loads(g) == full[i] for i, g in zip(*s2)) and shown() == ALL, f'{len(s2[0])} stands')
    pg.route('**/countystands/*.geojson', lambda r: r.fulfill(status=404, body='gone')); pg.evaluate("map.stop(); null"); n2 = len(s2[0]); far_id = ID - ID % 1000000 + 2000000 + 1; pg.evaluate("i => StandsUI.add(i)", far_id); time.sleep(0.6)
    check('a county that cannot be read: said, nothing added, the layer stays', len(pg.evaluate('aoiStandIds')) == n2 and shown() == ALL, pg.evaluate("document.getElementById('status').textContent")); pg.unroute('**/countystands/*.geojson')
    # an uploaded file: its own polygons, or only the stands inside them (the server's part, reading the file, is answered here with what it is given)
    pg.evaluate("""() => { window._g = window.fetch; window._only = []; window.fetch = async (u, o) => { const h = (o && o.headers) || {}; if (String(u) !== '/api/aoi' || !h['X-Filename']) return window._g(u, o);
      window._only.push(h['X-Geometry-Only'] || ''); const g = JSON.parse(new TextDecoder().decode(o.body)); return new Response(JSON.stringify({ geometry: g }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }; null; }""")
    def mean(i): r = full[i]['coordinates'][0] if full[i]['type'] == 'Polygon' else full[i]['coordinates'][0][0]; return [(min(q[k] for q in r) + max(q[k] for q in r)) / 2 for k in (0, 1)]
    two = [i for i in full if i // 1000000 == 12003]; B = [f(box(full[i])[k] for i in list(full)) for f, k in ((min, 0), (min, 1), (max, 0), (max, 1))]; frame = lambda w, s_, e, n_: [[w, s_], [e, s_], [e, n_], [w, n_], [w, s_]]
    h4 = [b4[0] - d / 8, b4[1] - d / 8, b4[2] + d / 8, b4[3] + d / 8]; big = {'type': 'MultiPolygon', 'coordinates': [[frame(b4[0] - 3 * d, b4[1] - 3 * d, b4[2] + 3 * d, b4[3] + 3 * d), frame(*h4)], [frame(*(lambda q: (q[0] - d / 8, q[1] - d / 8, q[2] + d / 8, q[3] + d / 8))(box(full[two[0]])))]]}
    within = lambda c, w: w[0] < c[0] < w[2] and w[1] < c[1] < w[3]; o4 = [b4[0] - 3 * d, b4[1] - 3 * d, b4[2] + 3 * d, b4[3] + 3 * d]; o2 = box(big['coordinates'] and {'type': 'Polygon', 'coordinates': big['coordinates'][1]})
    expect = sorted(i for i in full if (within(mean(i), o4) and not within(mean(i), h4)) or within(mean(i), o2)); up = lambda g, as_: (pg.evaluate("clearAoi()"), pg.select_option('#uploadAs', as_), pg.set_input_files('#file', {'name': 'mine.geojson', 'mimeType': 'application/json', 'buffer': json.dumps(g).encode()}), time.sleep(1.0), pg.wait_for_function("!/^(reading|resolving)/.test(document.getElementById('status').textContent)", timeout=30000), time.sleep(1.0), pg.wait_for_function("!/^(reading|resolving)/.test(document.getElementById('status').textContent)", timeout=30000))
    up(big, 'stands'); s3 = pg.evaluate("[aoiStandIds, aoiParts.map(g => JSON.stringify(g)), window._only, document.getElementById('status').textContent]")
    check('an uploaded file as a selection: the stands inside its polygons in two counties, whole, not those in its hole, and none of its own polygons', sorted(s3[0]) == expect and ID not in s3[0] and len(expect) > 3 and {i // 1000000 for i in expect} == {12001, 12003} and all(json.loads(g) == full[i] for i, g in zip(*s3[:2])) and s3[2] == ['1'], f'{len(s3[0])} of {len(expect)}')
    check('what was selected stays in the status line', f'{len(expect)} stands added' in s3[3] and 'mine.geojson' in s3[3], s3[3])
    up(big, 'patches'); s4 = pg.evaluate("[aoiStandIds, aoiParts.map(g => JSON.stringify(g)), window._only]"); check('an uploaded file as its own polygons: they join as patches, as before', s4[0] == [None, None] and [json.loads(g)['coordinates'] for g in s4[1]] == big['coordinates'] and s4[2] == ['1', ''], str(s4[0]))
    all_ = {'type': 'Polygon', 'coordinates': [frame(B[0] - d, B[1] - d, B[2] + d, B[3] + d)]}; up(all_, 'stands'); s5 = pg.evaluate("[aoiStandIds, document.getElementById('status').textContent]")
    check('more stands than one run takes: as many as it takes, from both counties, and the status line says so', len(s5[0]) == 100 and len(set(s5[0])) == 100 and {i // 1000000 for i in s5[0]} == {12001, 12003} and f'{len(full)} stands have their centre' in s5[1] and '100 were added' in s5[1], s5[1])
    up({'type': 'Polygon', 'coordinates': [frame(-80, 25, -79.9, 25.1)]}, 'stands'); s6 = pg.evaluate("[aoiStandIds, document.getElementById('status').textContent]"); check('no stand inside the file: said, nothing added', s6[0] == [] and 'no stand of this stand map' in s6[1], s6[1])
    if SHOTS: up(big, 'stands'); pg.screenshot(path=os.path.join(SHOTS, 'upload_as_stands.png'))
    pg.evaluate("window.fetch = window._g; null");
    pg.evaluate("clearAoi()"); pg.select_option('#stArea', 'county:12001'); pg.wait_for_function("map.getSource('stands') && map.getSource('stands').type === 'geojson'", timeout=30000)
    # the same stand in the county layer: the same popup
    go(AT[0], AT[1], 11); pg.wait_for_function(f"(() => {{ const p = map.project([{AT[0]}, {AT[1]}]); return map.queryRenderedFeatures([p.x, p.y], {{layers: ['stands-fill']}}).length > 0; }})()", timeout=30000)
    click(*AT); pg.wait_for_selector('.stpop', timeout=10000); county_pop = popup()
    check('the popup of the tiles\' stand is the popup of the county layer\'s stand of that id, row for row', county_pop == tile_pop and len(tile_pop[1]) >= 8, f'{county_pop}\n{tile_pop}')

    # a slow county and a quick change of mind: the first file comes last and must not be used
    pg.evaluate("clearAoi()")
    pg.evaluate("() => { window._f = window.fetch; let n = 0; window.fetch = async (u, o) => { const r = await window._f(u, o); if (String(u).includes('12001.geojson') && !n++) await new Promise(k => setTimeout(k, 2500)); return r; }; }")
    pg.select_option('#stArea', 'county:12003'); pg.wait_for_function("map.getSource('stands') && map.getSource('stands').type === 'geojson'", timeout=30000); pg.select_option('#stArea', 'county:12001'); time.sleep(0.2); pg.select_option('#stArea', 'county:12003'); time.sleep(4.0)
    pg.evaluate("i => StandsUI.add(i)", 12001000001); time.sleep(0.5); n1 = len(pg.evaluate('aoiStandIds')); third = json.load(open(os.path.join(DATA, '12003.geojson')))['features'][0]; pg.evaluate("i => StandsUI.add(i)", third['properties']['stand_id']); time.sleep(0.8); got = pg.evaluate("[aoiStandIds, aoiParts.map(g => JSON.stringify(g))]")
    check('a county file that arrives after another county was chosen is not used', n1 == 0 and got[0] == [third['properties']['stand_id']] and json.loads(got[1][0]) == third['geometry'], f'{n1} {got[0]}'); pg.evaluate("window.fetch = window._f; null")
    check('no console errors', not errors, errors[:3])

    TILES = False; start(tiles=False); time.sleep(1.5)
    opts = pg.evaluate("[...document.getElementById('stArea').querySelectorAll('option')].map(o => o.value)")
    check('without the tiles\' record the page is as before: the counties one at a time, no tiled area', 'tiles' not in opts and 'county:12001' in opts and not errors, f'{opts[:4]} {errors[:2]}')
    b.close()
print('UI_STAND_TILES_DONE' if ok else 'UI_STAND_TILES_FAILED'); sys.exit(0 if ok else 1)
