#!/usr/bin/env python3
"""The usability pass (docs/USABILITY.md) walked in headless Chromium: public/ from disk as a plain static server would give it, the API from
public/mock_pan.js (?mock=1; every /api/ request of the page is refused here, so the mock answers), /countystands/* from the made counties of
test/data/stand_tiles (some stands given an age and the riparian mark here), every address outside this page answered with a grey tile: no place of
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
OUTSIDE = []; ESRI = []; SIMS = []                                            # the bodies of /api/simulate the page sent (refused here: the mock answers)


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def png(width, height, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, (128, 128, 128))


def county(geoid):                                                 # the made county, some stands with an age and the riparian mark (as the stand maps carry them)
    fc = json.load(open(os.path.join(DATA, geoid + '.geojson')))
    for k, f in enumerate(fc['features']):
        p = f['properties']
        if k % 3 != 2: p['AE_AGE'] = 10 + (k * 7) % 40
        if k % 10 == 1: p['riparian'] = 1
    return json.dumps(fc).encode()


def serve(route):
    url = route.request.url
    # Esri's archive, answered here (no place of the map leaves the test): two releases with a different picture, r2 (2022, shows its own) and r1 (2020)
    js = lambda o: route.fulfill(status=200, content_type='application/json', body=json.dumps(o), headers={'Access-Control-Allow-Origin': '*'})
    if 'waybackconfig.json' in url:
        ESRI.append('list'); return js({str(n): dict(itemTitle=f'World Imagery (Wayback {d})', metadataLayerUrl=f'https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_{m}/MapServer') for n, d, m in ((3, '2023-05-01', 'r3'), (2, '2022-05-01', 'r2'), (1, '2020-05-01', 'r1'))})
    if '/MapServer/tilemap/' in url:
        n = int(url.split('/tilemap/')[1].split('/')[0]); ESRI.append(f'tilemap {n}'); return js(dict(valid=True, data=[1], **({'select': [2]} if n == 3 else {})))
    if 'World_Imagery_Metadata_' in url:
        m = url.split('World_Imagery_Metadata_')[1].split('/')[0]; ESRI.append(f'taken {m}'); day = {'r2': 1628035200000, 'r1': 1571000000000}.get(m, 1628035200000)
        return js(dict(features=[dict(attributes=dict(SRC_DATE2=day, NICE_NAME='Vivid', SRC_DESC='WV03'))]))
    if not url.startswith(BASE):
        OUTSIDE.append(url.split('?')[0][:80]); return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]
    if path.startswith('/countystands/'):
        name = path[len('/countystands/'):]
        if re.fullmatch(r'\d{5}\.geojson', name): return route.fulfill(status=200, content_type='application/json', body=county(name[:5]))
        file = os.path.join(DATA, name)
        if name not in ('index.json', 'counties_outline.geojson') or not os.path.isfile(file): return route.fulfill(status=404, body='{}')      # the counties one at a time (no tiles here)
        return route.fulfill(status=200, content_type='application/json', body=open(file, 'rb').read())
    if path == '/api/simulate': SIMS.append(json.loads(route.request.post_data or '{}'))
    if path.startswith('/tiles/') or path.startswith('/landtiles/'): return route.fulfill(status=200, content_type='image/png', body=TILE)      # the source's layer: a grey tile
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/') or path.startswith('/proto/') or path == '/landat': return route.abort()
    if path.startswith('/dev/'):                                    # the staging page (G): the same files in the folder dev/, its version.json says so
        path = path[len('/dev'):]
        if path == '/version.json': return route.fulfill(status=200, content_type='application/json', body=json.dumps({**json.load(open(os.path.join(PUBLIC, 'version.json'))), 'channel': 'dev', 'build': 'abc1234'}))
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


def shot(pg, name):
    if SHOTS: pg.screenshot(path=os.path.join(SHOTS, name + '.png'))


A1, A2, A3 = 12001000001, 12001000002, 12001000003                # stands of the first made county: 1 and 2 carry an age, 2 is riparian, 3 has no age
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
    pg.wait_for_function("map.getLayer('stands-fill')", timeout=30000); time.sleep(1.0)
    st0 = pg.evaluate("[document.getElementById('stOn').checked, document.getElementById('stArea').value, document.getElementById('stLine').textContent]")
    check('C5: a server with a county stand map starts with the stands on, at the first county', st0[0] and st0[1] == 'county:12001', st0)
    check('C1: the stands line: the stand map, the county, the stands, the riparian ones', re.search(r'^(Stand map: .+|Stands) · Made 12001 County, FL · 120 stands · 12 riparian$', st0[2]) is not None, st0[2])
    lg = pg.text_content('#mapLegend')
    check('C3: one legend on the map: the stands\' colouring, the riparian outline, the stands line', 'Stands: status' in lg and 'riparian stand (not cut): dashed outline' in lg and '120 stands' in lg, lg)
    check('C3: the riparian stands carry a dashed outline layer', pg.evaluate("!!map.getLayer('stands-rip') && JSON.stringify(map.getPaintProperty('stands-rip', 'line-dasharray'))") == '[2,1.5]')
    shot(pg, '08_start_stands_legend')
    # ---- D: the panels ----
    d = pg.evaluate("[document.querySelector('#steps li.now').dataset.step, document.getElementById('stepNow').textContent, document.querySelector('#accSource h2').textContent, document.querySelector('#dispSub h2').textContent, !!document.querySelector('#layersBody #stGrp'), !document.querySelector('#layersBody #fiaGrp'), document.getElementById('fiaGrp').open, document.querySelector('#fiaGrp h2').textContent]")
    check('D8: three steps at the top, the first marked, with what to do now', d[0] == '1' and 'Choose stands' in d[1], d[:2])
    check('D7: "Vegetation data" apart from "Map display"', d[2] == 'Vegetation data' and d[3] == 'Map display', d[2:4])
    check('D9: the stands in the layers group; the FIA plots in their own closed group', d[4] and d[5] and d[6] is False and d[7].startswith('Explore FIA plots'), d[4:])

    # ---- stands chosen: the age card, the status line, the run line ----
    pg.evaluate("document.getElementById('accLayers').open = true; null")
    pg.evaluate("(() => { const s = document.getElementById('stArea'); s.value = 'county:12001'; s.dispatchEvent(new Event('change')); const o = document.getElementById('stOn'); if (!o.checked) { o.checked = true; o.dispatchEvent(new Event('change')); } })()")
    pg.wait_for_function("map.getLayer('stands-fill') && map.getSource('stands')", timeout=20000); time.sleep(0.5)
    for i in (A1, A2, A3): pg.evaluate(f"StandsUI.add({i})"); time.sleep(0.2)
    pg.wait_for_function("document.getElementById('cards').textContent.includes('Stand age')", timeout=20000); time.sleep(0.5)
    cards = pg.evaluate("document.getElementById('cards').textContent"); st = pg.inner_text('#status')
    check('A3: the first card is the stands\' age (area-weighted, least and most), no "Plots"', 'Stand age' in cards and 'Plots' not in cards and '2 of 3 carry an age' in cards, cards.replace('\n', ' | '))
    check('A3: the status line says the acres of forest and what was chosen', re.search(r'acres of forest in 3 stands', st) is not None and 'plots' not in st, st)
    check('D8: with stands chosen, step 2 is marked', pg.evaluate("document.querySelector('#steps li.now').dataset.step") == '2')
    rl = pg.inner_text('#runLine')
    check('A4: the run line: stands, the riparian one, acres, engine, periods to a year, the actions', '3 stands' in rl and 'riparian' in rl and 'acres' in rl and re.search(r'10 periods of 10 years, to \d{4}', rl) and 'grow only' in rl, rl)

    # ---- a run with a Pan engine: the ring ----
    pg.select_option('#engine', 'pan-hbad4p'); time.sleep(0.8)
    check('A4: the run line names the engine', 'HBAD4P' in pg.inner_text('#runLine'), pg.inner_text('#runLine'))
    pg.click('#runSim'); pg.wait_for_function("!document.getElementById('runPill').hidden", timeout=5000)
    pg.wait_for_function("/\\d+%/.test(document.getElementById('ringPct').textContent)", timeout=5000); time.sleep(0.3)
    seen = pg.evaluate("[document.getElementById('runPill').getBoundingClientRect().top, document.getElementById('ringPct').textContent, document.getElementById('runSim').textContent, document.title, document.getElementById('pillLine').textContent, document.getElementById('pillTime').textContent]")
    pos = pg.evaluate("(() => { const a = document.querySelector('aside'); a.scrollTop = a.scrollHeight; window.scrollTo(0, 9999); const p = document.getElementById('runPill'), r = p.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [getComputedStyle(p).position, Math.round(r.top), r.left > 340, r.right <= innerWidth, p.contains(at)]; })()")
    check('the ring is fixed to the window and on top of everything: in sight however the page is scrolled, over the map', pos[0] == 'fixed' and 0 <= pos[1] < 40 and pos[2] and pos[3] and pos[4], pos)
    shot(pg, '02_ring_running')
    check('A2: the pill is at the top of the map, the ring with a percentage, what is done of what, the seconds', seen[0] < 40 and re.match(r'\d+%', seen[1]) and re.search(r'of 3 stands', seen[4]) and re.search(r'\d+ s', seen[5]), seen)
    check('A2: the Run button and the tab title carry the percentage', re.match(r'Running… \d+ %', seen[2]) and re.match(r'\d+ % · ', seen[3]), seen[2:4])
    pg.wait_for_function("document.getElementById('runPill').className === 'done'", timeout=20000)
    check('A2: at the end it says done, then goes', 'Done' in pg.inner_text('#pillLine')); time.sleep(2.4)
    check('A2: gone after two seconds, title and button as before', pg.evaluate("document.getElementById('runPill').hidden && !/%/.test(document.title) && document.getElementById('runSim').textContent === '▶ Run scenario'"))
    check('D8: after a run, step 3 is marked', pg.evaluate("document.querySelector('#steps li.now').dataset.step") == '3')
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

    # ---- B: one "+ Add action" menu, one cutting action for every engine ----
    pg.evaluate("plan.actions = []; renderActions(); null"); pg.select_option('#engine', 'fvs'); time.sleep(0.5)
    for k in ('thinning', 'clearcut', 'partial', 'plant', 'bau'): pg.select_option('#addAction', k); time.sleep(0.2)
    tags = pg.evaluate("[...document.querySelectorAll('#actions .act > .tag, #actions .act .hl > .tag')].map(t => t.textContent)")
    kinds = pg.evaluate("plan.actions.map(a => a.kind + (a.removal ? ':' + a.removal.type : '') + (a.plant_after ? '+plant' : ''))")
    check('B1: "+ Add action" gives Thinning, Clearcut and plant, Partial cut (one cutting action), Plant, Cut as usual', kinds == ['harvest:residual_ba', 'harvest:clearcut+plant', 'harvest:percent_biomass', 'plant', 'bau_harvest'] and tags[:3] == ['Cut', 'Clearcut', 'Cut'], [kinds, tags])
    check('B1: the menu is back on its first line', pg.evaluate("document.getElementById('addAction').value") == '')
    marks = pg.evaluate("[...document.querySelectorAll('#actions .nwtag')].map(t => [t.textContent, t.title])")
    shot(pg, '06_plan_fvsjl_marks')
    check('B3: with FVSjl the partial cut and Cut as usual are marked "not with FVSjl", the reason in the tooltip', len(marks) == 2 and all(m[0] == 'not with FVSjl' and m[1] for m in marks), marks)
    rl = pg.text_content('#runLine')
    check('B3: the run line names the first problem, Run is off, two ways out', 'Action 3 (Cut)' in rl and 'share of the biomass' in rl and pg.evaluate("document.getElementById('runSim').disabled")
          and pg.evaluate("[...document.querySelectorAll('#runLine button')].map(b => b.textContent)") == ['change the action', 'use HBAD4P'], rl)
    pg.click('#runLine button:first-of-type'); time.sleep(0.3)
    check('B3: "change the action" focuses the field', pg.evaluate("document.activeElement && document.activeElement.dataset.h") == 'removal.type')
    pg.evaluate("plan.actions.splice(4, 1); renderActions(); null"); time.sleep(0.2)
    pg.click('#runLine button:nth-of-type(2)'); time.sleep(0.8)
    check('B3: "use HBAD4P" takes the engine that can run it; nothing is marked then', pg.evaluate("document.getElementById('engine').value") == 'pan-hbad4p' and pg.evaluate("document.querySelectorAll('#actions .nwtag').length") == 0 and not pg.evaluate("document.getElementById('runSim').disabled"))
    # an FVSjl run: what the server is sent is FVSjl's own plan (thins and plants)
    pg.select_option('#engine', 'fvs'); time.sleep(0.5)
    pg.evaluate("plan.actions.splice(2, 1); renderActions(); null"); time.sleep(0.3)
    SIMS.clear(); pg.click('#runSim'); pg.wait_for_function("document.getElementById('runPill').className === 'done' || document.getElementById('runPill').className === 'err'", timeout=30000)
    sent = SIMS[-1]['plan']['actions'] if SIMS else None
    check('B2: an FVSjl run sends thins and plants (the clearcut: a thin to 0 and its planting)', sent and [a['kind'] for a in sent] == ['thin', 'thin', 'plant', 'plant'] and sent[1]['target'] == 0 and sent[0]['target'] == 80, sent)
    check('B2: the FVSjl run is done, its scenario keeps the one plan', pg.evaluate("document.getElementById('runPill').className") == 'done' and pg.evaluate("scenarios[activeIdx].plan.actions.map(a => a.kind).join()") == 'harvest,harvest,plant', pg.inner_text('#status'))
    # the budget: a stand choice of the cut, FVSjl only; its own run reachable from the row
    pg.evaluate("plan.actions = [Plan.cut('thinning')]; renderActions(); null"); time.sleep(0.2)
    pg.select_option('#actions select[data-h="stands.rank"]', 'budget'); time.sleep(0.3)
    check('B3: "stands chosen by a harvest budget" shows its three expressions', pg.evaluate("[...document.querySelectorAll('#actions .budget input')].map(i => i.value)") == ['1000', 'BBA', 'BBA'])
    pg.click('#actions [data-budget]'); time.sleep(0.5)
    check('B3: "Try the budget…" opens the budget\'s own run with these expressions', pg.evaluate("document.getElementById('landscapeGrp').open && !document.getElementById('landscapeGrp').hidden && document.getElementById('lsTarget').value === '1000'"))
    shot(pg, '07_budget_row')
    pg.select_option('#engine', 'pan-pnet'); time.sleep(0.6)
    rl = pg.text_content('#runLine'); check('B3: the budget with a Pan engine: marked, the run line offers FVSjl', 'harvest budget' in rl and 'use FVSjl' in rl, rl)
    # plans of before, saved plans
    old = {"name": "old", "cycles": 4, "period": 5, "actions": [{"kind": "thin", "cycle": 1, "metric": "BA", "target": 0, "direction": "below", "species": "all", "dbh_lo": 0, "dbh_hi": 999, "mode": "ppe", "target_expr": "700", "priority_expr": "AGE", "credit_expr": "BBA"}]}
    pg.set_input_files('#planFile', files=[{'name': 'old.json', 'mimeType': 'application/json', 'buffer': json.dumps(old).encode()}]); time.sleep(0.6)
    got = pg.evaluate("[plan.format, plan.actions[0].kind, plan.actions[0].removal.type, plan.actions[0].stands.rank, plan.actions[0].stands.budget.target_expr, document.querySelector('#actions .tag').textContent]")
    check('B1: a plan of before (a PPE thin to 0) is read as a clearcut whose stands the budget chooses', got == [2, 'harvest', 'clearcut', 'budget', '700', 'Clearcut'], got)
    with pg.expect_download() as dl: pg.click('#savePlan')
    saved = json.load(open(dl.value.path()))
    check('B3: a saved plan is engine-neutral: the one cutting action, format 2', saved.get('format') == 2 and saved['actions'][0]['kind'] == 'harvest' and 'engine' not in saved, saved)
    pg.select_option('#engine', 'pan-hbad4p'); time.sleep(0.4)

    # ---- the species fields: a dropdown checklist; the plan keeps its text ("all", or codes with commas between) ----
    pg.evaluate("plan.actions = []; renderActions(); null")
    for k in ('thinning', 'clearcut', 'plant'): pg.select_option('#addAction', k); time.sleep(0.2)
    pg.evaluate("document.getElementById('planDet').open = true; null"); sp = pg.evaluate("[...document.querySelectorAll('#actions details.spdd')].map(d => [d.dataset.h || d.dataset.f, d.querySelector('summary').textContent, d.dataset.all, d.querySelectorAll('.spdd-list input[value]').length])")
    check('species: the cut, the planting after it and the Plant action each have a checklist of the engine\'s species; only "which trees" offers all species',
          [x[0] for x in sp] == ['selection.species', 'selection.species', 'plant_after.species', 'species'] and sp[0][1] == 'all species' and [x[2] for x in sp] == ['1', '1', '0', '0'] and all(x[3] >= 5 for x in sp) and pg.evaluate("document.querySelectorAll('#actions input[list=splist]').length") == 0, sp)
    pg.click('#actions .act:nth-child(1) details.spdd > summary'); pg.wait_for_timeout(200); codes = pg.evaluate("[...document.querySelectorAll('#actions .act:nth-child(1) .spdd-list input[value]')].slice(0, 3).map(b => b.value)")
    box = pg.evaluate("(() => { const l = document.querySelector('#actions .act:nth-child(1) .spdd-list').getBoundingClientRect(); return [l.width > 100, l.height > 60, l.top >= 0, l.bottom <= innerHeight + 1, l.left >= 0, l.right <= innerWidth + 1]; })()")
    check('species: the list opens whole inside the window', all(box), box)
    nm = pg.evaluate("[...document.querySelectorAll('#actions .act:nth-child(1) .spdd-list label.spdd-i')].map(l => [(l.querySelector('.spdd-c') || {}).textContent || '', (l.querySelector('.spdd-n') || {}).textContent || ''])")
    check('species: each code has its name beside it (FIA\'s common name), "all species" has none', dict(map(tuple, nm)).get('PITA') == 'loblolly pine' and dict(map(tuple, nm)).get('PIEL') == 'slash pine' and nm[0] == ['', ''] and sum(1 for c, n in nm[1:] if n) >= 5, nm[:6])
    for c in codes[:2]: pg.check(f'#actions .act:nth-child(1) .spdd-list input[value="{c}"]')
    pg.wait_for_timeout(200); got = pg.evaluate("[plan.actions[0].selection.species, document.querySelector('#actions .act:nth-child(1) details.spdd > summary').textContent, document.querySelector('#actions .act:nth-child(1) [data-spall]').checked, document.querySelector('#actions .act:nth-child(1) details.spdd').open, document.querySelector('#actions .act:nth-child(1) .hsum').textContent]")
    check('species: two ticked -> the plan holds their codes, the field and the summary name them, the list stays open', got[:4] == [','.join(codes[:2]), ', '.join(codes[:2]), False, True] and codes[0] in got[4], got)
    shot(pg, '15_species_checklist')
    pg.check('#actions .act:nth-child(1) [data-spall]'); pg.wait_for_timeout(200); got = pg.evaluate("[plan.actions[0].selection.species, document.querySelector('#actions .act:nth-child(1) details.spdd > summary').textContent, document.querySelectorAll('#actions .act:nth-child(1) .spdd-list input[value]:checked').length]")
    check('species: "all species" ticked -> the plan says all and the others are cleared', got == ['all', 'all species', 0], got)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(150); check('species: Escape closes the list', pg.evaluate("document.querySelectorAll('details.spdd[open]').length") == 0)
    pg.click('#actions .act:nth-child(3) details.spdd > summary'); pg.wait_for_timeout(200); first = pg.evaluate("plan.actions[2].species"); other = [c for c in codes if c != first][0]
    pg.check(f'#actions .act:nth-child(3) .spdd-list input[value="{other}"]'); pg.wait_for_timeout(200); got = pg.evaluate("plan.actions[2].species")
    check('species: the Plant action takes a second species beside its first', sorted(got.split(',')) == sorted([first, other]), [first, other, got])
    pg.evaluate("plan.actions[0].selection.species = 'ZZZZ'; renderActions(); null"); z = pg.evaluate("[document.querySelector('#actions .act:nth-child(1) details.spdd > summary').textContent, !!document.querySelector('#actions .act:nth-child(1) .spdd-list input[value=\"ZZZZ\"]:checked')]")
    check('species: a code of the plan that the list does not hold is kept, ticked', z == ['ZZZZ', True], z)
    pg.select_option('#engine', 'fvs'); pg.wait_for_timeout(400); fv = pg.evaluate("[...document.querySelectorAll('#actions .act:nth-child(1) .spdd-list label.spdd-i')].map(l => [(l.querySelector('.spdd-c') || {}).textContent || '', (l.querySelector('.spdd-n') || {}).textContent || ''])")
    check('species: with FVSjl the list holds its codes with their names', dict(map(tuple, fv)).get('DF') == 'Douglas-fir' and dict(map(tuple, fv)).get('PP') == 'ponderosa pine', fv[:5])
    pg.evaluate("plan.actions = []; renderActions(); null")
    # ---- C: the map ----
    check('C2: the picture\'s date is not asked while the background is not an Esri archive release', pg.evaluate("document.getElementById('mtPictureRow').hidden") and not ESRI, ESRI)
    pg.select_option('#mapBg', 'wayback2021'); pg.wait_for_timeout(1500)      # not time.sleep: the answers to the page's requests are given while Playwright waits
    check('C2: with an Esri release as the background the map tools say when its picture at the centre was taken', pg.evaluate("!document.getElementById('mtPictureRow').hidden") and pg.text_content('#mtPicture') == 'taken 4 Aug 2021 (Vivid WV03)'
          and ESRI == ['taken 2021_r17'], [pg.text_content('#mtPicture'), ESRI])
    pg.evaluate("document.getElementById('bgHereBtn').click()"); pg.wait_for_timeout(1500)
    here = pg.evaluate("[...document.querySelectorAll('#mapBg #bgHere option')].map(o => o.value + ': ' + o.textContent)")
    check('C2: "Esri pictures at this place" lists the releases that hold a different picture here, with the day each was taken, in both pickers',
          here == ['wb2: Picture of 4 Aug 2021 (published 2022-05-01)', 'wb1: Picture of 13 Oct 2019 (published 2020-05-01)'] and 'tilemap 3' in ESRI and 'tilemap 1' in ESRI and 'tilemap 2' not in ESRI
          and '2 different pictures here' in pg.text_content('#bgHereNote') and pg.evaluate("document.getElementById('mapBg').value") == 'wayback2021', [here, ESRI, pg.text_content('#bgHereNote')])
    pg.select_option('#mapBg', 'wb1'); pg.wait_for_timeout(1500)
    check('C2: a picture of the place chosen is the background, and its date is shown', pg.evaluate("map.getSource('base').tiles[0]").endswith('/tile/1/{z}/{y}/{x}') and pg.text_content('#mtPicture') == 'taken 13 Oct 2019 (Vivid WV03)', pg.text_content('#mtPicture'))
    pg.select_option('#mapBg', 'osm'); time.sleep(0.6)
    check('C2: the background on the map sets the panel\'s #basemap', pg.evaluate("[document.getElementById('basemap').value, curBasemap]") == ['osm', 'osm'] and pg.evaluate("document.getElementById('mtPictureRow').hidden"))
    pg.evaluate("document.getElementById('showAttr').checked = true; document.getElementById('showAttr').dispatchEvent(new Event('change', {bubbles: true}))"); time.sleep(0.8)
    lg = pg.text_content('#mapLegend'); check('C3: the attribute shown is in the legend with its units', 'Live carbon (t/ha) · mock source' in lg, lg[:200])
    pg.evaluate("document.getElementById('showAttr').checked = false; document.getElementById('showAttr').dispatchEvent(new Event('change', {bubbles: true}))"); time.sleep(0.5)
    # a click beside the stands
    pg.evaluate("window.scrollTo(0, 0); document.getElementById('map').scrollIntoView({block: 'start'}); InfoUI.setMode('popup'); map.jumpTo({center: [-82.40, 30.07], zoom: 13}); null"); time.sleep(1.5)
    pt = pg.evaluate("(() => { const r = map.getCanvas().getBoundingClientRect(); for (let y = 60; y < r.height - 60; y += 25) for (let x = 300; x < r.width - 300; x += 25) { if (!map.queryRenderedFeatures([x, y]).some(f => !/^(aoi-|draft-)/.test(f.layer.id))) return [x + r.left, y + r.top]; } return null; })()")
    if pt:
        pg.mouse.click(pt[0], pt[1])
        try: pg.wait_for_function("document.querySelector('.maplibregl-popup') && /The ground here: (?!reading)/.test(document.querySelector('.maplibregl-popup').textContent)", timeout=20000)
        except Exception: pass
        txt = pg.text_content('.maplibregl-popup'); shot(pg, '09_no_stand_here')
        check('C4: a click on no stand says why, with the ground at the point', 'No stand here' in txt and 'The ground here:' in txt, txt)
    else: check('C4: a point beside the stands was found to click', False)
    pg.evaluate("InfoUI.close()")
    # the search
    pg.evaluate("document.getElementById('accLayers').open = true; document.getElementById('stGrp').open = true; document.getElementById('stFind').scrollIntoView({block: 'center'}); null")
    pg.fill('#stFind', 'made 12003'); time.sleep(0.3)
    vis = pg.evaluate("[...document.getElementById('stArea').options].filter(o => !o.hidden).map(o => o.value)")
    check('C6: typing narrows the counties', vis == ['county:12003'], vis)
    pg.press('#stFind', 'Enter'); pg.wait_for_function("document.getElementById('stArea').value === 'county:12003' && /Made 12003/.test(document.getElementById('stLine').textContent)", timeout=20000)
    check('C6: Enter takes the first; the stands line follows', True)
    pg.fill('#stFind', '33.9, -83.1'); pg.press('#stFind', 'Enter'); time.sleep(0.8)
    c = pg.evaluate("[map.getCenter().lat, map.getCenter().lng]"); check('C6: "33.9, -83.1" moves the map there', abs(c[0] - 33.9) < 1e-3 and abs(c[1] + 83.1) < 1e-3, c)
    shot(pg, '10_find_point')
    ui = pg.evaluate("JSON.parse(localStorage.getItem('feUI'))")
    check('C5: what is kept for the next visit: county, background, view', ui.get('area') == 'county:12003' and ui.get('basemap') == 'osm' and abs(ui['view']['lat'] - 33.9) < 1e-3, ui)
    pg2 = ctx.new_page(); pg2.on('pageerror', lambda e: errors.append('2: ' + str(e)))
    pg2.goto(BASE + '/?mock=1'); pg2.wait_for_function("typeof map !== 'undefined' && map.getLayer && map.getLayer('stands-fill')", timeout=180000); time.sleep(2.0)
    again = pg2.evaluate("[document.getElementById('stArea').value, curBasemap, +map.getCenter().lat.toFixed(3), document.getElementById('stOn').checked]")
    check('C5: the next visit starts at the county, background and view last seen', again == ['county:12003', 'osm', 33.9, True], again)
    pg2.close()
    pg.set_viewport_size({'width': 390, 'height': 844}); time.sleep(1.2); shot(pg, '11_phone')
    ph = pg.evaluate("(() => { const p = document.getElementById('runPill').getBoundingClientRect(), l = document.getElementById('mapLegend').getBoundingClientRect(); return [l.width <= 200, document.documentElement.scrollWidth <= 400]; })()")
    check('phone width: the legend stays small, nothing wider than the screen', ph == [True, True], ph)
    pg.set_viewport_size({'width': 1500, 'height': 950}); time.sleep(0.5)

    # ---- the compass: north up and seen from straight above again ----
    pg.evaluate("map.jumpTo({bearing: 40, pitch: 50})"); pg.wait_for_timeout(300); turned = pg.evaluate("[Math.round(map.getBearing()), Math.round(map.getPitch())]")
    pg.click('.maplibregl-ctrl-compass'); pg.wait_for_function("Math.abs(map.getBearing()) < 0.01 && map.getPitch() < 0.01 && !map.isMoving()", timeout=8000)
    check('the compass turns a turned and tilted map north up, seen from straight above, and says so', turned == [40, 50] and pg.evaluate("[map.getBearing(), map.getPitch()]") == [0, 0] and pg.get_attribute('.maplibregl-ctrl-compass', 'title') == 'North up, seen from straight above', turned)
    # ---- possible forest land (converted ground that could be forest land), a layer of its own ----
    pg.evaluate("document.getElementById('accLayers').open = true; const d = document.getElementById('dispSub'); if (d) d.open = true; null"); fasked = []; pg.on('request', lambda r: fasked.append(r.url) if '/landtiles/' in r.url else None)
    f = pg.evaluate("[document.getElementById('possibleRow').hidden, document.getElementById('possibleHint').innerText, document.getElementById('showPossible').checked, !!map.getLayer('possibleland')]")
    check('possible forest land: the layer is offered where the source explains its converted ground, with its areas, and says what it does not mark; off at first',
          f[0] is False and '10 ha' in f[1] and 'cleared recently, not regrown yet · 4 ha' in f[1] and 'rule' not in f[1] and 'sources' not in f[1] and 'cleared long ago, no trees since · 6 ha' in f[1] and 'trees on farm land' not in f[1] and 'tree farms' in f[1] and f[2] is False and f[3] is False, f)
    pg.evaluate("(() => { const e = document.getElementById('showPossible'); e.checked = true; e.dispatchEvent(new Event('change', {bubbles: true})); })()"); pg.wait_for_timeout(1200)
    on = pg.evaluate("[!!map.getLayer('possibleland'), (map.getSource('possibleland') || {tiles: ['']}).tiles[0], document.getElementById('lgBody').innerText]")
    check('possible forest land: ticked -> its tiles are asked of that source and the map legend names the kinds', on[0] and '/landtiles/possible/' in on[1] and 'source=aes-mock' in on[1] and any('/landtiles/possible/' in u for u in fasked) and 'Possible forest land' in on[2] and 'cleared recently, not regrown yet' in on[2] and 'kept out' not in on[2], on)
    check('possible forest land: the ground readout marks such ground', pg.evaluate("MapTools.groundText({class: 3, reason: {code: 9, name: 'recent forest loss', last_seen: '2016'}})").endswith('(trees to 2016) · possible forest land')
          and 'possible' not in pg.evaluate("MapTools.groundText({class: 3, reason: {code: 7, name: 'farm type, no clearing on record', last_seen: '2016'}})"))
    pg.select_option('#source', 'ae-mock'); pg.wait_for_timeout(600)
    check('possible forest land: a source without such explanations: the row is hidden and the layer is gone', pg.evaluate("document.getElementById('possibleRow').hidden && !document.getElementById('showPossible').checked && !map.getLayer('possibleland')"))
    pg.select_option('#source', 'mock'); pg.wait_for_timeout(600)
    # ---- E: what the server found, in "About" ----
    pg.evaluate("document.getElementById('accAbout').open = true; document.getElementById('accAbout').scrollIntoView(); null"); time.sleep(0.4)
    ab = pg.text_content('#aboutData')
    check('E12: "About" shows what the server found, what is missing first in plain words', 'What this server found: 1 of 2' in ab and 'ownership map' in ab and 'an owner class is chosen instead' in ab, ab[:200])
    shot(pg, '12_about_data')

    # ---- F: the version ----
    vj = json.load(open(os.path.join(PUBLIC, 'version.json')))
    fv = pg.evaluate("[document.getElementById('feVersion').textContent, document.getElementById('aboutVersion').textContent, document.getElementById('feVersionMis').hidden]")
    check('F: the version under the title and in About; no mismatch line when the server names none', fv[0] == vj['version'] and f"Forest Explorer {vj['version']}" in fv[1] and fv[2], fv)
    with pg.expect_download() as dl: pg.evaluate("document.getElementById('savePlan').click()")
    saved = json.load(open(dl.value.path()))
    check('F: a saved plan carries the Explorer\'s version and format 2', saved.get('explorer_version') == vj['version'] and saved.get('format') == 2, {k: saved.get(k) for k in ('explorer_version', 'format')})
    pg.evaluate("showVersion({version: '9.0.0'})"); time.sleep(0.5)
    mis = pg.text_content('#feVersionMis'); check('F: a server of a newer version: "this page is older than the server: reload"', 'older than the server' in mis and 'reload' in mis and pg.is_visible('#feVersionMis'), mis)
    shot(pg, '13_version_mismatch')

    # ---- G: the staging page in dev/: marked, and its settings apart from the released page's ----
    top_ui = pg.evaluate("localStorage.getItem('feUI')")
    pg3 = ctx.new_page(); pg3.on('pageerror', lambda e: errors.append('3: ' + str(e))); pg3.set_default_timeout(120000)
    pg3.goto(BASE + '/dev/?mock=1'); pg3.wait_for_function("typeof map !== 'undefined' && document.getElementById('feVersion').textContent.includes('dev') && !!document.getElementById('stArea') && document.getElementById('engine').options.length > 1", timeout=180000); time.sleep(2.0)
    g = pg3.evaluate("[document.getElementById('feVersion').textContent, document.title, !document.getElementById('feStaging').hidden, document.getElementById('feStaging').getBoundingClientRect().height, FEUI.KEY]")
    check('G: the staging page says "0.2.0 · dev · abc1234", a staging mark that shows, and the tab title says it', g[0] == f"{vj['version']} · dev · abc1234" and g[1].startswith('[staging]') and g[2] and g[3] > 10, g)
    check("G: its settings carry its folder (not the released page's feUI)", g[4] == 'feUI /dev/', g[4])
    pg3.evaluate("map.jumpTo({center: [-80.5, 28.1], zoom: 9})")
    try: pg3.wait_for_function("!!localStorage.getItem('feUI /dev/')", timeout=20000)
    except Exception: pass
    check("G: moving the staging page's map leaves the released page's settings as they were", pg3.evaluate("localStorage.getItem('feUI')") == top_ui and pg3.evaluate("!!localStorage.getItem('feUI /dev/')"), [top_ui and top_ui[:80], pg3.evaluate("localStorage.getItem('feUI /dev/')")])
    shot(pg3, '14_staging'); pg3.close()

    #@@STAGES@@

    seen = pg.evaluate("[...document.querySelectorAll('aside, #planpanel')].map(e => e.innerText).join(' ')")
    jargon = sorted(set(re.findall(r'\b(AOI|PPE|cyc|tpa|L4|AGB|donor|cohorts?|STDORGCD)\b', seen)))
    check('D10: no AOI / PPE / cyc / tpa / L4 / AGB / donor / cohort / STDORGCD in what the panels show', not jargon, jargon)
    check('no console errors', not errors, errors[:5])
    check('no request left this page but for background tiles (answered here with a grey tile)', all(('arcgis' in u or 'openstreetmap' in u or 'eox.at' in u or 'nationalmap' in u) for u in OUTSIDE), sorted(set(OUTSIDE))[:5])
    # the stands switch: off and on again to compare the stands with the background leaves the map where it is; only where no stand is in view does it go to them
    sw = ctx.new_page(); sw.on('pageerror', lambda e: errors.append('switch: ' + str(e))); sw.goto(BASE + '/?mock=1'); sw.wait_for_function("typeof map !== 'undefined' && map.getLayer && map.getLayer('stands-fill')", timeout=180000); time.sleep(1.5)
    where = "[+map.getCenter().lng.toFixed(4), +map.getCenter().lat.toFixed(4), +map.getZoom().toFixed(2)]"
    flip = "on => { const o = document.getElementById('stOn'); o.checked = on; o.dispatchEvent(new Event('change')); }"
    sw.evaluate("(() => { const s = document.getElementById('stArea'); s.value = 'county:12001'; s.dispatchEvent(new Event('change')); })()"); sw.wait_for_function("map.getLayer('stands-fill')", timeout=30000); time.sleep(1.5)
    sw.evaluate("map.jumpTo({ center: [-82.498, 30.002], zoom: 15.5 })"); time.sleep(0.5); w0 = sw.evaluate(where)
    sw.evaluate(flip, False); time.sleep(0.4); off = sw.evaluate("!map.getLayer('stands-fill')"); sw.evaluate(flip, True); sw.wait_for_function("map.getLayer('stands-fill')", timeout=30000); time.sleep(1.5)
    check('the stands switched off and on again: the map stays where it is', off and sw.evaluate(where) == w0 == [-82.498, 30.002, 15.5], [w0, sw.evaluate(where)])
    sw.evaluate(flip, False); sw.evaluate("map.jumpTo({ center: [-84.0, 33.0], zoom: 12 })"); time.sleep(0.5); sw.evaluate(flip, True); sw.wait_for_function("map.getLayer('stands-fill')", timeout=30000); time.sleep(1.8); w2 = sw.evaluate(where)
    check('the stands switched on where none is in view: the map goes to them', -82.51 < w2[0] < -82.44 and 29.99 < w2[1] < 30.05, w2)
    b.close()
print('UI_USABILITY_DONE' if ok else 'UI_USABILITY_FAILED'); sys.exit(0 if ok else 1)
