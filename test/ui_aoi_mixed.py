#!/usr/bin/env python3
"""Offline UI check of the MIXED area of interest (public/app.js, public/stands.js): drawn patches and delineated stands together, whatever the data
source; the data source gives every polygon its vegetation. The real page in headless Chromium, NO server started. public/ files come from disk, the
API from public/mock_pan.js (?mock=1: the sources 'mock' (as TreeMap), 'ae-mock' and 'aes-mock' (kind units: the AlphaEarth-anchored map's
micro-stands)), /countystands/* from the made layers of test/data/stand_tiles (two counties; their stands are county stands: ids of county x 1e6).

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_aoi_mixed.py [shots dir]
  (from the repo root; the paths absolute)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the tools to draw and to select stands are there together; a patch and stands of two counties sit
in one list; patches alone are asked as one area, with a stand among them every polygon is asked on its own with its vegetation; changing the data
source keeps the polygons, asks the AOI again of the new source, and a county's stand takes its own stand table under the map's statistics source
while the patch and, under any other source, the stand are read from the source; the choice of the stands' generative cohorts; removing a stand, all
stands; a run colours every polygon; the bundle keeps the stands' ids; no console errors."""
import sys, os, json, re, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public'); DATA = os.path.join(HERE, 'data', 'stand_tiles')
BASE = 'http://fe.test'; ok = True; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def png(width, height, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, (70, 120, 60))


def serve(route):
    url = route.request.url
    if not url.startswith(BASE): return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]
    if path.startswith('/countystands/'):
        name = path[len('/countystands/'):]; file = os.path.join(DATA, name)
        if not re.fullmatch(r'(index|\d{5})\.(geojson|json)', name) or not os.path.isfile(file): return route.fulfill(status=404, body='{}')      # the counties one at a time (no tiles here)
        return route.fulfill(status=200, content_type='application/json', body=open(file, 'rb').read())
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/') or path.startswith('/proto/'): return route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


A1, A2, B1 = 12001000056, 12001000057, 12003000010                # two stands of the first county, one of the second
at = lambda sid: (lambda k, x0: (x0 + ((k - 1) // (10 if x0 < -82.45 else 8)) * 0.004 + 0.002, 30.0 + ((k - 1) % (10 if x0 < -82.45 else 8)) * 0.004 + 0.002))(sid % 1_000_000, -82.50 if sid // 1_000_000 == 12001 else -82.40)
PATCH = dict(type='Polygon', coordinates=[[[-82.44, 30.05], [-82.42, 30.05], [-82.42, 30.07], [-82.44, 30.07], [-82.44, 30.05]]])
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}, accept_downloads=True); ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []; aoi_asked = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and not (m.text.startswith('map error') and 'Failed to fetch' in m.text) and errors.append(m.text))   # (the raster tiles of a mock source are not served here)
    pg.on('request', lambda r: aoi_asked.append(json.loads(r.post_data or '{}')) if r.url.endswith('/api/aoi') and r.method == 'POST' else None)
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function("typeof map !== 'undefined' && !!document.getElementById('stArea') && !document.getElementById('stHere').hidden", timeout=60000)
    pg.wait_for_function("!map.isMoving()", timeout=30000); time.sleep(1.0)
    pg.evaluate("map.fitBounds = function () { return this; }; document.getElementById('accLayers').open = true; document.getElementById('stGrp').open = true; document.getElementById('accAoi').open = true; null")

    def go(lng, lat, zoom):
        for _ in range(12):
            pg.evaluate(f"map.stop(); map.jumpTo({{center:[{lng}, {lat}], zoom:{zoom}}})"); time.sleep(0.9)
            if pg.evaluate(f"Math.abs(map.getCenter().lng - ({lng})) < 1e-6 && Math.abs(map.getZoom() - {zoom}) < 1e-6 && !map.isMoving()"): return
        raise SystemExit('the map does not stay')

    def county(geoid):
        pg.select_option('#stArea', f'county:{geoid}')
        pg.evaluate("(() => { const e = document.getElementById('stOn'); if (!e.checked) { e.checked = true; e.dispatchEvent(new Event('change')); } })()")
        pg.wait_for_function(f"(() => {{ const s = map.getSource('stands'); return !!s && s.type === 'geojson' && s.serialize().data.features[0].properties.stand_id >= {geoid}000000 && s.serialize().data.features[0].properties.stand_id < {geoid + 1}000000; }})()", timeout=30000)

    def click(sid, shift=True):
        x, y = at(sid); go(x, y, 12)
        pg.wait_for_function(f"(() => {{ const p = map.project([{x}, {y}]); return map.queryRenderedFeatures([p.x, p.y], {{layers: ['stands-fill']}}).some(f => f.properties.stand_id === {sid}); }})()", timeout=30000)
        q = pg.evaluate(f"(() => {{ const p = map.project([{x}, {y}]), m = document.getElementById('map').getBoundingClientRect(); return [p.x + m.left, p.y + m.top]; }})()")
        if shift: pg.keyboard.down('Shift')
        pg.mouse.click(q[0], q[1])
        if shift: pg.keyboard.up('Shift')
        time.sleep(0.3)

    settled = lambda n: pg.wait_for_function(f"aoiParts.length === {n} && !!currentAoiGeom && currentAoiGeom.coordinates.length >= {n} && !document.getElementById('runSim').disabled", timeout=30000)
    rows = lambda: pg.evaluate("[...document.querySelectorAll('#patchList [data-row] span')].map(e => e.textContent.replace('▪', '').trim())")
    req = lambda: pg.evaluate("(() => { const b = simRequest(); return {stands: b.stands ? b.stands.map(s => [s.id, s.vegetation, s.geometry.type]) : null, vegetation: b.vegetation || null, source: b.source || null, geometry: b.geometry ? b.geometry.type : null}; })()")
    state = lambda: pg.evaluate("[vegSource, aoiStandIds, document.getElementById('patchBadge').textContent, document.getElementById('stSelCount').textContent]")

    check('the tools to draw, to upload and to select stands are there together, with no mode to switch',
          pg.evaluate("['draw', 'upload', 'stSelPoly', 'stSelClear', 'stClickSel', 'zoomAoi'].every(i => { const e = document.getElementById(i); return !!e && e.offsetParent !== null; }) && !document.getElementById('vegSource')")
          and pg.evaluate("[...document.getElementById('standVeg').options].map(o => o.value)") == ['auto', 'stands-gen'])
    # a patch alone: one area
    pg.evaluate(f"aoiParts.push({json.dumps(PATCH)}); submitAoiUnion(); null"); settled(1); r = req()
    check('a drawn patch alone: asked as one area (no polygon list), the vegetation of the data source', rows() == ['Patch 1'] and r['stands'] is None and r['geometry'] == 'MultiPolygon' and state()[0] == 'treemap' and state()[2] == '1 patch', f'{rows()} {r} {state()}')
    # stands of two counties beside it
    county(12001); click(A1); click(A2); county(12003); click(B1); settled(4); st = state(); r = req()
    check('stands of two counties join the patch in one list; the stands layer may show another county meanwhile', rows() == ['Patch 1', f'Stand {A1}', f'Stand {A2}', f'Stand {B1}'] and st[1] == [None, A1, A2, B1]
          and st[2] == '3 stands + 1 patch' and st[3].startswith('3 stands') and pg.input_value('#stArea') == 'county:12003', f'{rows()} {st}')
    check('with a stand among them every polygon is asked on its own: the patch numbered below zero; under a source that is not the stands\' own, all read from the source',
          r['stands'] == [[-1, 'treemap', 'Polygon'], [A1, 'treemap', 'Polygon'], [A2, 'treemap', 'Polygon'], [B1, 'treemap', 'Polygon']] and r['vegetation'] == 'treemap' and r['source'] is None and st[0] == 'stands-mixed', f'{r} {st[0]}')
    whole = [f for f in json.load(open(os.path.join(DATA, '12001.geojson')))['features'] if f['properties']['stand_id'] == A1][0]['geometry']
    check('a stand is in the area of interest with its whole outline', pg.evaluate("JSON.stringify(aoiParts[1])") and json.loads(pg.evaluate("JSON.stringify(aoiParts[1])")) == whole)
    pick = pg.evaluate("JSON.stringify(map.getFilter('stands-pick'))"); check('the stands of the area of interest are the stands marked on the stands layer', all(str(i) in pick for i in (A1, A2, B1)), pick)
    # the data source changes: the polygons stay, the vegetation follows
    n0 = len(aoi_asked); parts0 = pg.evaluate("JSON.stringify(aoiParts)"); pg.select_option('#source', 'aes-mock'); pg.wait_for_function("dataSource === 'aes-mock'", timeout=10000); time.sleep(1.2); r = req(); st = state()
    check('another data source: the same polygons, the area asked again of that source', pg.evaluate("JSON.stringify(aoiParts)") == parts0 and rows() == ['Patch 1', f'Stand {A1}', f'Stand {A2}', f'Stand {B1}']
          and len(aoi_asked) > n0 and aoi_asked[-1].get('source') == 'aes-mock' and len(aoi_asked[-1]['geometry']['coordinates']) == 4, f'{rows()} {len(aoi_asked) - n0} {aoi_asked[-1].get("source")}')
    check('under the map\'s statistics source a county\'s stand takes its own stand table; the patch is read from the source where it lies on it',
          r['stands'] == [[-1, 'treemap', 'Polygon'], [A1, 'generative-ae', 'Polygon'], [A2, 'generative-ae', 'Polygon'], [B1, 'generative-ae', 'Polygon']] and r['source'] == 'aes-mock' and r['vegetation'] == 'treemap' and st[0] == 'stands-mixed', f'{r} {st[0]}')
    pg.select_option('#source', 'ae-mock'); pg.wait_for_function("dataSource === 'ae-mock'", timeout=10000); time.sleep(1.2); r = req()
    check('under a source that is not the stands\' own (the map as a raster): the stands too are read from it', [s[1] for s in r['stands']] == ['treemap'] * 4 and r['source'] == 'ae-mock' and pg.evaluate("JSON.stringify(aoiParts)") == parts0, r)
    pg.select_option('#standVeg', 'stands-gen'); time.sleep(1.0); r = req()
    check('the choice "generative prototype cohorts": every stand its own generative cohorts, the patch still from the source', [s[1] for s in r['stands']] == ['treemap', 'generative', 'generative', 'generative'], r)
    pg.select_option('#standVeg', 'auto'); pg.select_option('#source', 'mock'); pg.wait_for_function("dataSource === ''", timeout=10000); time.sleep(1.2)
    # a run: every polygon coloured
    pg.select_option('#engine', 'pan-hbad2'); pg.wait_for_timeout(600); pg.evaluate("document.getElementById('pCycles').value = 3; document.getElementById('pPeriod').value = 10; null"); pg.click('#runSim')
    pg.wait_for_function("scenarios.some(s => s.result && s.result.stands)", timeout=60000); time.sleep(0.8)
    sim = pg.evaluate("(() => { const s = map.getSource('simstands'); return s ? s.serialize().data.features.map(f => [f.properties.stand_id, f.properties.v != null]) : null; })()")
    check('a run: the result holds every polygon and colours each, the patch among the stands', sim == [[-1, True], [A1, True], [A2, True], [B1, True]] and pg.evaluate("scenarios[scenarios.length - 1].veg") == 'stands-mixed', sim)
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, 'aoi_mixed.png'))
    bundle = pg.evaluate("(async () => { try { const b = await BundleUI.buildBundle(); return b.aoi.patches.map(f => [f.properties.name, f.properties.stand_id ?? null]); } catch (e) { return String(e); } })()")
    check('the bundle keeps which polygons are stands', bundle == [['Patch 1', None], [f'Stand {A1}', A1], [f'Stand {A2}', A2], [f'Stand {B1}', B1]], bundle)
    # removing
    pg.click('#patchList [data-row="2"] .rm'); settled(3); st = state()
    check('× on a stand\'s row takes that stand out, on the map\'s marks too', st[1] == [None, A1, B1] and st[3].startswith('2 stands') and str(A2) not in pg.evaluate("JSON.stringify(map.getFilter('stands-pick'))"), st)
    click(B1); settled(2); check('a shift-click on a stand of the area of interest takes it out', state()[1] == [None, A1], state())
    pg.check('#stClickSel'); click(B1, shift=False); settled(3); pg.uncheck('#stClickSel'); check('"Click adds stands": a plain click adds a stand', state()[1] == [None, A1, B1], state())
    pg.click('#stSelClear'); settled(1); st = state(); r = req()
    check('"Remove stands": the stands leave, the patch stays and is one area again', st[1] == [None] and rows() == ['Patch 1'] and r['stands'] is None and st[0] == 'treemap', f'{st} {r}')
    # the popup's buttons
    county(12001); click(A1, shift=False); pg.wait_for_selector('.stpop #stAdd', timeout=10000); label = pg.inner_text('.stpop #stAdd'); pg.click('.stpop #stAdd'); settled(2)
    check('the popup\'s "Add to the area of interest" adds the stand beside the patch', label == 'Add to the area of interest' and state()[1] == [None, A1], f'{label} {state()}')
    click(A2, shift=False); pg.wait_for_selector('.stpop #stSim', timeout=10000); pg.click('.stpop #stSim'); settled(1); r = req()
    check('"Simulate this stand": that stand alone is the area of interest, as a stand', state()[1] == [A2] and r['stands'] == [[A2, 'treemap', 'Polygon']] and state()[0] == 'stands', f'{state()} {r}')
    check('no console errors', not errors, errors[:3])
    b.close()
print('UI_AOI_MIXED_DONE' if ok else 'UI_AOI_MIXED_FAILED'); sys.exit(0 if ok else 1)
