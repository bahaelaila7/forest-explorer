#!/usr/bin/env python3
"""Offline UI check of the area of interest's list (public/app.js): the real page in headless Chromium, NO server started. public/ files come from disk,
the API from public/mock_pan.js (?mock=1).

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_aoi.py [shots dir]
  (from the repo root; the paths absolute)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the row of the list under the pointer is the polygon highlighted on the map, and only that one;
leaving the row takes the highlight away; removing a polygon removes the one that was highlighted and leaves no highlight; no console errors."""
import sys, os, json, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public')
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
    if path.startswith('/countystands/'): return route.fulfill(status=404, body='{}')
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/') or path.startswith('/proto/'): return route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


sq = lambda x, y, d=0.02: dict(type='Polygon', coordinates=[[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]])
PARTS = [sq(-82.40, 30.20), sq(-82.36, 30.20), sq(-82.32, 30.20)]
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function("typeof map !== 'undefined' && !!document.getElementById('stArea')", timeout=60000); pg.wait_for_function("!map.isMoving()", timeout=30000); time.sleep(1.0)
    check('with no area of interest the zoom button is off', pg.evaluate("document.getElementById('zoomAoi').disabled"))
    pg.evaluate("map.__fit = map.fitBounds; map.fitBounds = function () { return this; }; null")
    away = lambda: pg.mouse.move(900, 300)                         # the pointer over the map, off the list
    pg.evaluate(f"aoiParts = {json.dumps(PARTS)}; submitAoiUnion(); null"); pg.wait_for_function("document.querySelectorAll('#patchList [data-row]').length === 3", timeout=20000)
    for _ in range(12):
        pg.evaluate("map.stop(); map.jumpTo({center:[-82.35, 30.21], zoom:11})"); time.sleep(0.9)
        if pg.evaluate("Math.abs(map.getZoom() - 11) < 1e-6 && !map.isMoving()"): break
    pg.evaluate("document.getElementById('accAoi').open = true; null")
    hl = lambda: pg.evaluate("(() => { if (!map.getLayer('aoi-hover-line')) return null; return [JSON.stringify(map.getFilter('aoi-hover-line')), map.queryRenderedFeatures({layers: ['aoi-hover-fill']}).map(f => f.properties.i)]; })()")
    check('before any row is under the pointer nothing is highlighted', hl() is None or hl()[1] == [], hl())
    pg.hover('#patchList [data-row="1"]'); time.sleep(0.6); h = hl()
    top = pg.evaluate("map.getStyle().layers.slice(-2).map(l => l.id)")
    check('the row under the pointer: its polygon alone is highlighted on the map, above every other layer', h and h[0] == '["==",["get","i"],1]' and set(h[1]) == {1} and top == ['aoi-hover-fill', 'aoi-hover-line'], f'{h} {top}')
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, 'aoi_hover.png'))
    pg.hover('#patchList [data-row="2"]'); time.sleep(0.6); h = hl(); check('another row: the highlight moves to its polygon', h and set(h[1]) == {2}, h)
    away(); time.sleep(0.6); h = hl(); check('the pointer off the list: no highlight', h and h[1] == [], h)
    pg.hover('#patchList [data-row="0"] .rm'); time.sleep(0.5); h = hl(); check('on a row\'s × the polygon it removes is the one highlighted', h and set(h[1]) == {0}, h)
    pg.click('#patchList [data-row="0"] .rm'); pg.wait_for_function("document.querySelectorAll('#patchList [data-row]').length === 2", timeout=20000); time.sleep(0.6)
    left = pg.evaluate("aoiParts.map(g => g.coordinates[0][0][0])"); h = hl()
    check('× removed that polygon; the others stay', left == [-82.36, -82.32], left)
    away(); time.sleep(0.5); h = hl(); check('… and nothing is highlighted after it', h and h[1] == [], h)
    # zoom to the polygons
    pg.evaluate("map.fitBounds = map.__fit; null"); pg.evaluate("map.jumpTo({center:[-90, 35], zoom:5}); null"); time.sleep(0.5)
    view = lambda: pg.evaluate("(() => { const b = map.getBounds(), c = map.getCenter(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth(), c.lng, c.lat, map.getZoom()]; })()")
    pg.click('#zoomAoi'); pg.wait_for_function("map.getZoom() > 9 && !map.isMoving()", timeout=30000); v = view()
    check('"Zoom to": every polygon of the area of interest is in view, centred', not pg.evaluate("document.getElementById('zoomAoi').disabled") and v[0] < -82.36 and v[2] > -82.30 and v[1] < 30.20 and v[3] > 30.22
          and abs(v[4] - (-82.33)) < 0.002 and abs(v[5] - 30.21) < 0.002 and (v[2] - v[0]) < 0.3, v)
    pg.click('#patchList [data-row="1"] span'); time.sleep(0.2); pg.wait_for_function("!map.isMoving()", timeout=30000); time.sleep(0.3); v2 = view()
    check('a click on a row of the list: the map goes to that polygon alone', abs(v2[4] - (-82.31)) < 0.002 and abs(v2[5] - 30.21) < 0.002 and v2[6] > v[6] and len(pg.evaluate("aoiParts")) == 2, v2)
    pg.click('#clear'); time.sleep(0.5)
    check('"Clear all": the list is empty and the zoom button is off again', pg.evaluate("document.querySelectorAll('#patchList [data-row]').length === 0 && document.getElementById('zoomAoi').disabled"))
    check('no console errors', not errors, errors[:3])
    b.close()
print('UI_AOI_DONE' if ok else 'UI_AOI_FAILED'); sys.exit(0 if ok else 1)
