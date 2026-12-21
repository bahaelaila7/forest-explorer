#!/usr/bin/env python3
"""Offline UI check of the map tools (public/maptools.js): the real page in headless Chromium, NO server started. public/ files come from disk, the API
from public/mock_pan.js (?mock=1), /countystands/* from made data (two counties; the outline of the first is a triangle inside its box).

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_maptools.py [shots dir]
  (from the repo root; the paths absolute)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the box, both scale bars and the centre cross are there; the centre's coordinates and zoom follow
the map; the county named is the one whose OUTLINE holds the centre (not its box), none outside; the cursor's coordinates are those of the point under
it; a right-click pins the point with its county and the stand under it; the list is copied or selected; Clear removes the pins; the box folds;
without the outlines file the county comes from the index's boxes and is marked "about"; with neither, no county is named; no console errors."""
import sys, os, json, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public')
BASE = 'http://fe.test'; ok = True; OUTLINE = True; INDEX = True; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def png(width, height, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, (70, 120, 60))
COUNTIES = [dict(geoid='12003', name='Baker', state='FL', bounds=[-82.46, 30.14, -82.06, 30.54], stands=2), dict(geoid='13001', name='Appling', state='GA', bounds=[-82.52, 31.47, -82.05, 31.96], stands=0)]
box = lambda b: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]]
# Baker's outline: the lower left half of its box (a triangle), so a point of the upper right half is in the box and not in the county
OUTLINES = dict(type='FeatureCollection', features=[
    dict(type='Feature', properties=dict(geoid='12003', name='Baker', state='FL'), geometry=dict(type='Polygon', coordinates=[[[-82.46, 30.14], [-82.06, 30.14], [-82.46, 30.54], [-82.46, 30.14]]])),
    dict(type='Feature', properties=dict(geoid='13001', name='Appling', state='GA'), geometry=dict(type='MultiPolygon', coordinates=[box(COUNTIES[1]['bounds'])]))])
STANDS = dict(type='FeatureCollection', features=[dict(type='Feature', geometry=dict(type='Polygon', coordinates=box([-82.44, 30.16, -82.30, 30.30])),
                                                        properties=dict(stand_id=12003000001 + k, county='12003', status=1, area_ha=12.5, AE_BA=80.0, AE_TPA=300.0, AE_QMD=7.0, AE_SOFT=0.6, AE_FOREST=1)) for k in range(1)])


LANDAT = []
def serve(route):
    url = route.request.url
    if not url.startswith(BASE): return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]; js = lambda o: route.fulfill(status=200, content_type='application/json', body=json.dumps(o))
    if path == '/countystands/index.json': return js(dict(id_step=1_000_000, counties=COUNTIES)) if INDEX else route.fulfill(status=404, body='{}')
    if path == '/countystands/counties_outline.geojson': return js(OUTLINES) if OUTLINE else route.fulfill(status=404, body='{"error":"no tiled stands layer"}')
    if path == '/countystands/12003.geojson': return js(STANDS)
    if path == '/landat':                                                     # west of -82.36: converted with its explanation; east of it: forest land with trees
        q = dict(kv.split('=') for kv in url.split('?')[1].split('&')); LANDAT.append(q)
        return js(dict(source=q['source'], **({'class': 3, 'name': 'converted', 'reason': dict(code=7, name='farm type, no clearing on record', why='an earlier year reads trees here', last_seen='2014')} if float(q['lon']) < -82.36
                                            else {'class': 1, 'name': 'forest land with trees', 'reason': None})))
    if path.startswith('/countystands/') or path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/') or path.startswith('/proto/'): return route.fulfill(status=404, body='{}') if path.startswith('/countystands/') else route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    ready = "typeof map !== 'undefined' && !!document.getElementById('mtBox') && !!document.getElementById('stArea')"
    txt = lambda i: pg.inner_text('#' + i)

    def start():
        pg.goto(BASE + '/?mock=1'); pg.wait_for_function(ready, timeout=60000); pg.wait_for_function("!map.isMoving()", timeout=30000); time.sleep(1.0)

    def go(lng, lat, zoom=10):
        # the page fits the map to its layers' bounds on its own while it starts (app.js, late and animated): jump until the jump holds
        for _ in range(12):
            pg.evaluate(f"map.stop(); map.jumpTo({{center:[{lng}, {lat}], zoom:{zoom}}})"); time.sleep(0.9)
            c = pg.evaluate("[map.getCenter().lng, map.getCenter().lat, map.getZoom(), map.isMoving()]")
            if abs(c[0] - lng) < 1e-6 and abs(c[1] - lat) < 1e-6 and abs(c[2] - zoom) < 1e-6 and not c[3]: return
        raise SystemExit(f'the map does not stay at {lng}, {lat}: {c}')

    def county(lng, lat, zoom=10):
        """the county named with the map centred there: the centre shown and the county are read in one go, and the jump is made again if the page
        moved the map in between (its own late fit)"""
        want = f'{lat:.5f}, {lng:.5f}'
        for _ in range(6):
            go(lng, lat, zoom); c = pg.evaluate("[document.getElementById('mtCentre').textContent, document.getElementById('mtCounty').textContent, document.getElementById('mtZoom').textContent]")
            if c[0] == want: return c[1], c[0], c[2]
        raise SystemExit(f'the centre shown is {c[0]}, not {want}')

    start()
    n_scale = pg.evaluate("document.querySelectorAll('.maplibregl-ctrl-bottom-right .maplibregl-ctrl-scale').length"); scales = pg.evaluate("[...document.querySelectorAll('.maplibregl-ctrl-scale')].map(e => e.textContent)")
    check('the tools box, a metric and an imperial scale bar (bottom right) and the centre cross are on the map',
          pg.evaluate("!!document.querySelector('.maplibregl-ctrl-bottom-right #mtBox') && !!document.querySelector('#map #mtCross')") and n_scale == 2 and any('km' in s or s.strip().endswith('m') for s in scales) and any('mi' in s or 'ft' in s for s in scales), scales)
    c = county(-82.40, 30.20, 11)
    check('the centre: latitude, longitude and the zoom follow the map', c[1] == '30.20000, -82.40000' and c[2] == 'zoom 11.0', c)
    check('the county and State at the map centre, from the outlines', c[0] == 'Baker County, FL', c)
    cross = pg.evaluate("(() => { const m = document.getElementById('map').getBoundingClientRect(), c = document.getElementById('mtCross').getBoundingClientRect(); return [c.left + c.width / 2 - m.left - m.width / 2, c.top + c.height / 2 - m.top - m.height / 2]; })()")
    check('the cross sits on the map centre', abs(cross[0]) <= 1 and abs(cross[1]) <= 1, cross)
    c = county(-82.10, 30.50, 11); check('inside the county\'s box but outside its outline: no county is named', c[0] == 'none of the counties with stands', c)
    c = county(-82.30, 31.70, 9); check('another county (a multi-part outline)', c[0] == 'Appling County, GA', c)
    c = county(-80.00, 27.00, 9); check('far from every county: none', c[0] == 'none of the counties with stands', c)

    # from here on the map must stay where the test puts it: the page's own fits (late at the start, and to a chosen county) are switched off
    pg.evaluate("map.fitBounds = function () { return this; }; null")
    go(-82.40, 30.20, 11); r = pg.evaluate("(() => { const m = document.getElementById('map').getBoundingClientRect(); return [m.left, m.top, m.width, m.height]; })()")
    px, py = round(r[0] + r[2] * 0.35), round(r[1] + r[3] * 0.40); pg.mouse.move(px, py); time.sleep(0.3)
    at = pg.evaluate(f"(() => {{ const p = map.unproject([{px - r[0]}, {py - r[1]}]); return p.lat.toFixed(5) + ', ' + p.lng.toFixed(5); }})()")
    check('the cursor: the coordinates of the point under it', txt('mtCursor') == at and at != txt('mtCentre'), f"{txt('mtCursor')} | {at}")

    check('no pin yet: the list is hidden', pg.evaluate("document.getElementById('mtPins').hidden"))
    ground = lambda x: 'converted: farm type, no clearing on record (trees to 2014)' if x < -82.36 else 'forest land with trees'
    cen = pg.evaluate("[map.getCenter().lng, document.getElementById('mtGround').textContent, document.getElementById('mtGround').title]")
    check('the ground at the centre: the class of the source with forest-land classes, converted ground with its explanation and when it last stood with trees',
          cen[1] == ground(cen[0]) and any(q['source'] == 'aes-mock' for q in LANDAT) and (cen[2] == 'an earlier year reads trees here') == (cen[0] < -82.36), str(cen))
    check('the ground in words: every class, and converted ground without an explanation on file',
          pg.evaluate("[MapTools.groundText(null), MapTools.groundText({class: null}), MapTools.groundText({class: 0}), MapTools.groundText({class: 2}), MapTools.groundText({class: 3, reason: null}), MapTools.groundText({class: 3, reason: {name: 'road', last_seen: 'now'}})]")
          == ['–', 'outside the ground of the land classes on this server', 'not forest land (never forest on record)', 'bare forest land (cleared, not converted)', 'converted (developed, farm land or a road)', 'converted: road'])
    pg.mouse.click(px, py, button='right'); pg.wait_for_function("document.getElementById('mtList').value.split('\\n').length === 2 && !document.getElementById('mtList').value.includes('\\t–\\t')", timeout=10000)
    lines = pg.input_value('#mtList').split('\n'); lat, lng = at.split(', ')
    check('a right-click pins the point: a numbered marker, and a line with its latitude, longitude, county, "no stand" (the stands layer is off), the ground and the zoom',
          pg.evaluate("document.querySelectorAll('.mtpin').length") == 1 and pg.inner_text('.mtpin') == '1' and lines[0].split('\t') == ['#', 'latitude', 'longitude', 'county', 'stand', 'ground', 'zoom']
          and lines[1].split('\t') == ['1', lat, lng, 'Baker County, FL', 'no stand', ground(float(lng)), 'zoom 11.0'] and not pg.evaluate("document.getElementById('mtPins').hidden"), lines)
    # the stands layer on: a pin on a stand carries the stand's id
    pg.evaluate("document.getElementById('accLayers').open = true; document.getElementById('stGrp').open = true"); pg.select_option('#stArea', 'county:12003')
    if not pg.evaluate("document.getElementById('stOn').checked"): pg.click('#stOn')
    pg.wait_for_function("!!map.getLayer('stands-fill') && !!map.getSource('stands')", timeout=30000); pg.wait_for_function("!map.isMoving() && map.areTilesLoaded()", timeout=30000); time.sleep(1.5)
    q = pg.evaluate("(() => { const p = map.project([-82.37, 30.23]); const m = document.getElementById('map').getBoundingClientRect(); return [p.x + m.left, p.y + m.top, map.queryRenderedFeatures([p.x, p.y], {layers: ['stands-fill']}).length]; })()")
    pg.mouse.click(q[0], q[1], button='right'); time.sleep(0.3); lines = pg.input_value('#mtList').split('\n')
    check('with the stands layer on, a pin on a stand carries that stand\'s id; the pins are numbered on', q[2] >= 1 and len(lines) == 3 and lines[2].split('\t')[0] == '2' and lines[2].split('\t')[4] == 'stand 12003000001'
          and lines[2].split('\t')[3] == 'Baker County, FL' and pg.evaluate("document.querySelectorAll('.mtpin').length") == 2, lines)
    check('the pins can be read by other scripts of the page', pg.evaluate("MapTools.pins().map(p => [p.n, p.stand])") == [[1, None], [2, 12003000001]])
    pg.click('#mtCopy'); time.sleep(0.4); note = txt('mtNote')
    check('"Copy list" copies the two points, or selects the text and says so', note in ('copied 2 points', 'select the text above and copy it'), note)
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, 'maptools.png'))
    pg.click('#mtClear'); time.sleep(0.2)
    check('"Clear" removes the pins and their list', pg.evaluate("document.querySelectorAll('.mtpin').length") == 0 and pg.evaluate("document.getElementById('mtPins').hidden") and pg.input_value('#mtList') == '')
    pg.mouse.click(px, py, button='right'); time.sleep(0.2); check('numbering starts again at 1 after Clear', pg.input_value('#mtList').split('\n')[1].split('\t')[0] == '1')
    pg.click('#mtHead'); folded = pg.evaluate("document.getElementById('mtBody').hidden"); pg.click('#mtHead')
    check('the box folds and unfolds', folded and not pg.evaluate("document.getElementById('mtBody').hidden"))
    over = pg.evaluate("(() => { const a = document.getElementById('mtBox').getBoundingClientRect(), s = document.getElementById('status').getBoundingClientRect(), m = document.getElementById('map').getBoundingClientRect(); return [a.right <= m.right + 1 && a.bottom <= m.bottom + 1 && a.left >= m.left, !(a.left < s.right && s.left < a.right && a.top < s.bottom && s.top < a.bottom)]; })()")
    check('the box is inside the map and does not cover the status line', over == [True, True], over)

    OUTLINE = False; start(); c = county(-82.10, 30.50, 11)
    check('without the outlines file: the county from the index\'s boxes, marked "about"', c[0] == 'about Baker County, FL', c)
    c = county(-80.00, 27.00, 9); check('… and none outside every box', c[0] == 'none of the counties with stands', c)
    INDEX = False; start(); c = county(-82.40, 30.20, 11)
    check('with neither file: no county is named, the coordinates still show', c[0] == '–' and c[1] == '30.20000, -82.40000', c)
    check('no console errors', not errors, errors[:3])
    b.close()
print('UI_MAPTOOLS_DONE' if ok else 'UI_MAPTOOLS_FAILED'); sys.exit(0 if ok else 1)
