#!/usr/bin/env python3
"""The usability pass (docs/USABILITY.md) walked in headless Chromium: public/ from disk as a plain static server would give it, the API from
public/mock_pan.js (?mock=1; every /api/ request of the page is refused here, so the mock answers), /countystands/* from the made counties of
test/data/stand_tiles (some stands given an age and the streamside mark here), every address outside this page answered with a grey tile: no place of
ours leaves the machine. NO server is started.

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_usability.py [shots dir]
  (from the repo root; the paths absolute)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the start state; stands chosen -> the age card and the status line in acres; the run line; a run with a
Pan engine and one with FVSjl: the progress ring at the top of the map, the Run button and the tab title with the percentage, "About this run" with what
was not done first; each action of "+ Add action"; a plan FVSjl cannot run is blocked with a way out; the legend and the background on the map; a click
beside the stands; the search; phone width; no console errors."""
import sys, os, json, re, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public'); DATA = os.path.join(HERE, 'data', 'stand_tiles')
BASE = 'http://fe.test'; ok = True; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
if SHOTS: os.makedirs(SHOTS, exist_ok=True)
OUTSIDE = []


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def png(width, height, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, (128, 128, 128))


def county(geoid):                                                 # the made county, some stands with an age and the streamside mark (as the stand maps carry them)
    fc = json.load(open(os.path.join(DATA, geoid + '.geojson')))
    for k, f in enumerate(fc['features']):
        p = f['properties']
        if k % 3 != 2: p['AE_AGE'] = 10 + (k * 7) % 40
        if k % 10 == 1: p['riparian'] = 1
    return json.dumps(fc).encode()


def serve(route):
    url = route.request.url
    if not url.startswith(BASE):
        OUTSIDE.append(url.split('?')[0][:80]); return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]
    if path.startswith('/countystands/'):
        name = path[len('/countystands/'):]
        if re.fullmatch(r'\d{5}\.geojson', name): return route.fulfill(status=200, content_type='application/json', body=county(name[:5]))
        file = os.path.join(DATA, name)
        if name not in ('index.json', 'counties_outline.geojson') or not os.path.isfile(file): return route.fulfill(status=404, body='{}')      # the counties one at a time (no tiles here)
        return route.fulfill(status=200, content_type='application/json', body=open(file, 'rb').read())
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/') or path.startswith('/proto/') or path == '/landat': return route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


def shot(pg, name):
    if SHOTS: pg.screenshot(path=os.path.join(SHOTS, name + '.png'))


A1, A2, A3 = 12001000001, 12001000002, 12001000003                # stands of the first made county: 1 and 2 carry an age, 2 is streamside, 3 has no age
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []; pg.set_default_timeout(120000)      # (a shared, busy machine: a screenshot may wait long)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function("typeof map !== 'undefined' && !!document.getElementById('stArea') && document.getElementById('engine').options.length > 1", timeout=180000)
    pg.wait_for_function("!map.isMoving()", timeout=30000); time.sleep(1.5)
    shot(pg, '01_start')
    check('start: the run line says what to do first, Run is off', pg.evaluate("document.getElementById('runSim').disabled") and 'Choose stands' in pg.text_content('#runLine'), [pg.text_content('#runLine'), pg.evaluate("document.getElementById('runSim').disabled")])
    check('start: no progress pill, no bar under the plan', pg.evaluate("document.getElementById('runPill').hidden && !document.getElementById('simprog')"))

    # ---- stands chosen: the age card, the status line, the run line ----
    pg.evaluate("document.getElementById('accLayers').open = true; null")
    pg.evaluate("(() => { const s = document.getElementById('stArea'); s.value = 'county:12001'; s.dispatchEvent(new Event('change')); const o = document.getElementById('stOn'); if (!o.checked) { o.checked = true; o.dispatchEvent(new Event('change')); } })()")
    pg.wait_for_function("map.getLayer('stands-fill') && map.getSource('stands')", timeout=20000); time.sleep(0.5)
    for i in (A1, A2, A3): pg.evaluate(f"StandsUI.add({i})"); time.sleep(0.2)
    pg.wait_for_function("document.getElementById('cards').textContent.includes('Stand age')", timeout=20000); time.sleep(0.5)
    cards = pg.evaluate("document.getElementById('cards').textContent"); st = pg.inner_text('#status')
    check('A3: the first card is the stands\' age (area-weighted, least and most), no "Plots"', 'Stand age' in cards and 'Plots' not in cards and '2 of 3 carry an age' in cards, cards.replace('\n', ' | '))
    check('A3: the status line says the acres of forest and what was chosen', re.search(r'acres of forest in 3 stands', st) is not None and 'plots' not in st, st)
    rl = pg.inner_text('#runLine')
    check('A4: the run line: stands, the streamside one, acres, engine, periods to a year, the actions', '3 stands' in rl and 'streamside' in rl and 'acres' in rl and re.search(r'10 periods of 10 years, to \d{4}', rl) and 'grow only' in rl, rl)

    # ---- a run with a Pan engine: the ring ----
    pg.select_option('#engine', 'pan-hbad4p'); time.sleep(0.8)
    check('A4: the run line names the engine', 'HBAD4P' in pg.inner_text('#runLine'), pg.inner_text('#runLine'))
    pg.click('#runSim'); pg.wait_for_function("!document.getElementById('runPill').hidden", timeout=5000)
    pg.wait_for_function("/\\d+%/.test(document.getElementById('ringPct').textContent)", timeout=5000); time.sleep(0.3)
    seen = pg.evaluate("[document.getElementById('runPill').getBoundingClientRect().top, document.getElementById('ringPct').textContent, document.getElementById('runSim').textContent, document.title, document.getElementById('pillLine').textContent, document.getElementById('pillTime').textContent]")
    shot(pg, '02_ring_running')
    check('A2: the pill is at the top of the map, the ring with a percentage, what is done of what, the seconds', seen[0] < 40 and re.match(r'\d+%', seen[1]) and re.search(r'of 3 stands', seen[4]) and re.search(r'\d+ s', seen[5]), seen)
    check('A2: the Run button and the tab title carry the percentage', re.match(r'Running… \d+ %', seen[2]) and re.match(r'\d+ % · ', seen[3]), seen[2:4])
    pg.wait_for_function("document.getElementById('runPill').className === 'done'", timeout=20000)
    check('A2: at the end it says done, then goes', 'Done' in pg.inner_text('#pillLine')); time.sleep(2.4)
    check('A2: gone after two seconds, title and button as before', pg.evaluate("document.getElementById('runPill').hidden && !/%/.test(document.title) && document.getElementById('runSim').textContent === '▶ Run scenario'"))
    w = pg.inner_text('#simWarn'); shot(pg, '03_about_run')
    check('A1: "About this run": the data filled in and the method folded, with counts, in plain words', 'About this run' in w and 'Data filled in (2)' in w and 'How this run was made (1)' in w and 'donor' not in w.lower() and 'cohort' not in w.lower(), w.replace('\n', ' | '))
    pg.evaluate("document.querySelectorAll('#simWarn details').forEach(d => d.open = true)"); time.sleep(0.2); shot(pg, '04_about_run_open')
    check('A1: the original text is kept in the tooltip', pg.evaluate("[...document.querySelectorAll('#simWarn li')].some(l => l.title.startsWith('Pan volumes'))"))
    cards = pg.evaluate("document.getElementById('cards').textContent"); check('A3: the projected cards show the area simulated', 'Area simulated' in cards and 'Plots' not in cards, cards.replace('\n', ' | '))
    st = pg.inner_text('#status'); check('A1: the status line counts what was not done (nothing here) and says acres', 'acres simulated' in st and 'not done' not in st, st)

    # ---- an error of the run: plain words in the pill, which stays with a × ----
    pg.evaluate("window.__f = window.fetch; window.fetch = (u, o) => String(u).startsWith('/api/simulate') ? Promise.resolve(new Response(JSON.stringify({error: 'ErrorException(\"no plots resolved in the AOI\")'}), {status: 400})) : window.__f(u, o); null")
    pg.click('#runSim'); pg.wait_for_function("document.getElementById('runPill').className === 'err'", timeout=10000); time.sleep(0.3); shot(pg, '05_ring_error')
    check('A1/A2: an error stays in the pill in plain words, the original in the tooltip, with a ×', 'No forest inventory plots' in pg.inner_text('#pillLine') and 'ErrorException' in pg.get_attribute('#pillLine', 'title') and pg.is_visible('#pillX'), pg.inner_text('#pillLine'))
    pg.click('#pillX'); check('A2: the × closes it', pg.evaluate("document.getElementById('runPill').hidden"))
    pg.evaluate("window.fetch = window.__f; null")

    #@@STAGES@@

    check('no console errors', not errors, errors[:5])
    check('no request left this page but for background tiles (answered here with a grey tile)', all(('arcgis' in u or 'openstreetmap' in u or 'eox.at' in u or 'nationalmap' in u) for u in OUTSIDE), sorted(set(OUTSIDE))[:5])
    b.close()
print('UI_USABILITY_DONE' if ok else 'UI_USABILITY_FAILED'); sys.exit(0 if ok else 1)
