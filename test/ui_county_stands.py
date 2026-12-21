#!/usr/bin/env python3
"""Offline UI check of the stands by county (public/stands.js): the real page in headless Chromium, NO server started. public/ files come from disk,
the API from public/mock_pan.js (?mock=1), and /countystands/* from made data (two counties of two stands each).

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_county_stands.py
  (from the repo root; the paths absolute)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the counties of the index are offered under their State beside the other areas; "County at the
map centre" shows the county the map is on and says so where there is none; choosing another county shows that county alone; a stand's id is its
region id; without an index the page is as before; no console errors."""
import sys, os, json, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public')
BASE = 'http://fe.test'; ok = True; INDEX = True


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def png(width, height, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, (70, 120, 60))
COUNTIES = [dict(geoid='12003', name='Baker', state='FL', bounds=[-82.46, 30.14, -82.05, 30.58], stands=2), dict(geoid='13001', name='Appling', state='GA', bounds=[-82.52, 31.47, -82.05, 31.96], stands=2),
            dict(geoid='12999', name='Wide', state='FL', bounds=[-83.0, 30.0, -82.0, 31.0], stands=0)]          # a larger box over Baker's: the smaller one is the county at a point


def layer(c):
    w, s, e, n = c['bounds']; mx, my = (w + e) / 2, (s + n) / 2; sq = lambda x0, y0, x1, y1: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]
    feat = lambda k, ring: dict(type='Feature', geometry=dict(type='Polygon', coordinates=ring), properties=dict(stand_id=int(c['geoid']) * 1_000_000 + k, county=c['geoid'], status=1, area_ha=12.5 * k, AE_BA=80.0, AE_TPA=300.0, AE_QMD=7.0, AE_SOFT=0.6, AE_DOM='PITA', AE_AGE=31.5, AE_AGE_FROM=('cleared' if k == 2 else 'bank'), AE_PLANTED=0.42, AE_TYPE='Loblolly / shortleaf pine group', lon=mx, lat=my))
    return dict(type='FeatureCollection', features=[feat(1, sq(mx - 0.05, my - 0.05, mx, my)), feat(2, sq(mx, my, mx + 0.05, my + 0.05))])


def serve(route):
    url = route.request.url
    if not url.startswith(BASE): return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]
    if path == '/countystands/index.json': return route.fulfill(status=200, content_type='application/json', body=json.dumps(dict(id_step=1_000_000, counties=COUNTIES if INDEX else [])))
    if path.startswith('/countystands/'):
        c = [c for c in COUNTIES if path == f'/countystands/{c["geoid"]}.geojson' and c['stands']]
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(layer(c[0]))) if c else route.fulfill(status=404, body='{"error":"no stands layer for this county"}')
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/') or path.startswith('/proto/'): return route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', serve)
    ctx.add_init_script("try { if (!localStorage.getItem('feUI')) localStorage.setItem('feUI', JSON.stringify({ stands: false })); } catch (e) {}")      # these checks begin with the stands off: since 2026-12-21 a page with a county stand map starts with them on (docs/USABILITY.md C5) unless they were turned off
    pg = ctx.new_page(); errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    ready = "typeof map !== 'undefined' && !!document.getElementById('stArea')"
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function(ready, timeout=60000); pg.wait_for_function("!document.getElementById('stHere').hidden", timeout=20000)
    pg.evaluate("document.getElementById('accLayers').open = true; document.getElementById('stGrp').open = true")
    groups = pg.evaluate("[...document.querySelectorAll('#stArea optgroup')].map(g => [g.label, [...g.children].map(o => o.textContent)])")
    first = pg.evaluate("[...document.getElementById('stArea').children].filter(e => e.tagName === 'OPTION').map(o => o.value)")
    check('the counties are offered under their State, after the other areas', [g[0][:2] for g in groups] == ['FL', 'GA'] and groups[0][1] == ['Baker County, FL', 'Wide County, FL'] and groups[1][1] == ['Appling County, GA']
          and 'baker_fl' in first and pg.input_value('#stArea') == 'baker_fl' and not pg.evaluate("document.getElementById('stOn').checked"), groups)
    status = lambda: pg.inner_text('#stStatus')
    ids = lambda: pg.evaluate("(() => { const s = map.getSource('stands'); return s ? s.serialize().data.features.map(f => f.properties.stand_id) : null; })()")
    pg.wait_for_function("!map.isMoving()", timeout=30000)          # (the page's own first move of the map is over: it would undo the jump)
    for _ in range(12):                                             # (the page fits the map on its own while it starts, late: jump until the jump holds)
        pg.evaluate("map.stop(); map.jumpTo({center:[-82.25, 30.36], zoom:10}); null"); time.sleep(0.9)
        if pg.evaluate("Math.abs(map.getZoom() - 10) < 1e-6 && !map.isMoving()"): break
    pg.click('#stHere'); pg.wait_for_function("document.getElementById('stStatus').textContent.includes('stands')", timeout=30000); time.sleep(1)
    check('county at the map centre: the smaller of two boxes there; the layer is switched on and holds that county\'s stands by their region ids',
          pg.input_value('#stArea') == 'county:12003' and pg.evaluate("document.getElementById('stOn').checked") and ids() == [12003000001, 12003000002] and status().startswith('2 stands'), f'{pg.input_value("#stArea")} {ids()} {status()}')
    zoom = pg.evaluate("map.getZoom()"); check('that button does not move the map', abs(zoom - 10) < 1e-6, zoom)
    pg.select_option('#stArea', 'county:13001'); pg.wait_for_function("(() => { const s = map.getSource('stands'); return !!s && s.serialize().data.features[0].properties.stand_id > 13e9; })()", timeout=30000); time.sleep(1.5)
    c = pg.evaluate("map.getCenter().toArray()")
    check('another county from the list: that county alone, and the map goes to it', ids() == [13001000001, 13001000002] and 31.4 < c[1] < 32.0, f'{ids()} {c}')
    pg.evaluate("map.jumpTo({center:[-90.0, 35.0], zoom:10})"); pg.click('#stHere'); time.sleep(0.5)
    check('no county at the map centre: said so, the layer stays', 'no county with a stands layer' in status() and pg.input_value('#stArea') == 'county:13001' and ids() == [13001000001, 13001000002], status())
    pg.evaluate("map.jumpTo({center:[-82.25, 30.36], zoom:11})"); pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = false; e.dispatchEvent(new Event('change')); })()"); time.sleep(0.5)
    pg.select_option('#stArea', 'county:12003'); time.sleep(1.0)
    check('the list alone does not switch the layer on', ids() is None and not pg.evaluate("document.getElementById('stOn').checked"))
    pg.click('#stHere'); pg.wait_for_function("!!map.getSource('stands')", timeout=30000); time.sleep(1.5)
    pt = pg.evaluate("""() => { const p = map.project([-82.28, 30.335]); return [p.x, p.y]; }"""); r = pg.evaluate(f"map.queryRenderedFeatures([{pt[0]}, {pt[1]}], {{ layers: ['stands-fill'] }}).map(f => f.properties.stand_id)")
    check('the stands are drawn and found on the map by their region ids', r == [12003000001], r)
    pg.mouse.click(pt[0] + pg.evaluate("map.getCanvas().getBoundingClientRect().left"), pt[1] + pg.evaluate("map.getCanvas().getBoundingClientRect().top")); time.sleep(1.0)
    pop = pg.inner_text('.stpop') if pg.query_selector('.stpop') else ''
    check('a stand\'s popup shows its age, its chance of being planted and, to look at, its forest type', 'Stand 12003000001' in pop and '31.5 yr' in pop and 'bank-weighted' in pop and '42 %' in pop and 'a harvest run draws the origin' in pop and 'Loblolly' in pop and 'not given to the engines' in pop, pop[-330:].replace('\n', ' | '))
    pg.select_option('#stArea', 'county:12999'); pg.wait_for_function("document.getElementById('stStatus').textContent.includes('error')", timeout=30000)
    check('a county of the index without a layer: an error is shown, the page goes on', 'error' in status() and not pg.evaluate("document.getElementById('stOn').checked"), status())
    INDEX = False
    pg2 = ctx.new_page(); pg2.goto(BASE + '/?mock=1'); pg2.wait_for_function(ready, timeout=60000); time.sleep(2)
    check('without an index the page is as before: no county, no button', pg2.evaluate("document.querySelectorAll('#stArea optgroup').length") == 0 and pg2.evaluate("document.getElementById('stHere').hidden"))
    check('no console errors', not errors, ' || '.join(e[:200] for e in errors[:4]))
    b.close()
print('UI_COUNTY_STANDS_DONE', 'all passed' if ok else 'FAILED'); sys.exit(0 if ok else 1)
