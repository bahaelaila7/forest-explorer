#!/usr/bin/env python3
"""Offline UI check: the real page in headless Chromium with the real map library; NO server is started. Every request is answered here:
public/ files from disk, the API by public/mock_pan.js (?mock=1), basemap tiles by a generated image (with CORS, as the tile hosts send).

  LD_LIBRARY_PATH=<chromium libs> PLAYWRIGHT_BROWSERS_PATH=<pw> FONTCONFIG_FILE=<fonts.conf> .uivenv/bin/python test/ui_offline.py [out_dir]
  (this machine: LD_LIBRARY_PATH=.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=.uitools/pw FONTCONFIG_FILE=.uitools/env/etc/fonts/fonts.conf, from the repo root)

Checks (PASS / FAIL lines, exit code 1 on any FAIL):
  several stands selected with shift-click and ctrl-click (real mouse events), and removed again
  species x diameter chart: tick labels do not touch each other or the axis title; the class axis is evenly stepped
  two scenarios -> compare -> report: a playable map (one frame per cycle and scenario, imagery under the stands), play / slider / tabs work,
  print shows stills; metric charts in order with one legend; stand structure as scenario rows with time left to right on one scale
  a pixel (TreeMap) result: the server's image of each cycle drawn on the AOI
  one scenario alone gives a report
  no console errors"""
import sys, os, io, json, time, re, struct, zlib, mimetypes
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public')
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/fe_offline'; os.makedirs(OUT, exist_ok=True)
BASE = 'http://fe.test'
ok = True


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True); ok &= bool(cond)


def png(width, height, pixel):
    """a PNG from pixel(x, y) -> (r, g, b)"""
    raw = b''.join(b'\x00' + bytes(c for x in range(width) for c in pixel(x, y)) for y in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, lambda x, y: ((40 + (x * 3 + y) % 60, 90 + (x + y * 2) % 70, 50 + (x * y) % 40) if (x // 32 + y // 32) % 2 else (70, 110 + (x + y) % 50, 60)))   # "forest" texture


def serve(route):
    url = route.request.url
    if not url.startswith(BASE):                                   # a basemap tile (or anything else outside): the generated tile, with CORS
        return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]
    if path.startswith('/simimage/'):                              # the server's projected pixel image: a plain colour that changes with the cycle
        cycle = int(path.rsplit('/', 1)[1].split('.')[0]); return route.fulfill(status=200, content_type='image/png', body=png(8, 8, lambda x, y: (250, 20 + 20 * cycle, 20)))
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/'): return route.abort()   # no server: mock_pan.js falls back
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


def overlaps(boxes, pad=1.0):
    """pairs of rectangles (x, y, w, h) that touch"""
    hit = []
    for i, a in enumerate(boxes):
        for b in boxes[i + 1:]:
            if a[0] < b[0] + b[2] + pad and b[0] < a[0] + a[2] + pad and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]: hit.append((a, b))
    return hit


TEXT_BOXES = """sel => [...document.querySelectorAll(sel)].map(svg => [...svg.querySelectorAll('text')].filter(t => t.getAttribute('text-anchor') === 'middle')
  .map(t => { const r = t.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, t.textContent]; }))"""

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}, accept_downloads=True)
    ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function("typeof map !== 'undefined' && map.loaded && map.loaded()", timeout=60000); time.sleep(1)

    # ---- 1. several stands by shift-click and ctrl-click
    check('the box zoom is off (it swallows shift-clicks)', pg.evaluate('!map.boxZoom.isEnabled()'))
    pg.evaluate("document.getElementById('accLayers').open = true; document.getElementById('stGrp').open = true")
    pg.evaluate("(() => { const e = document.getElementById('stOn'); e.checked = true; e.dispatchEvent(new Event('change')); })()")
    pg.wait_for_function("/\\d stands ·/.test(document.getElementById('stStatus').textContent)", timeout=180000)
    pg.evaluate("map.jumpTo({center:[-82.286, 30.464], zoom:12.6})"); pg.wait_for_function('map.loaded() && !map.isMoving()', timeout=60000); time.sleep(3)
    view0 = pg.evaluate('[map.getZoom(), ...map.getCenter().toArray()]')
    PICK = """want => { const c = map.getCanvas().getBoundingClientRect(), taken = new Set(aoiStandIds);
      for (let y = 120; y < c.height - 120; y += 14) for (let x = Math.round(c.width * 0.3); x < c.width * 0.7; x += 14) {
        const f = map.queryRenderedFeatures([x, y], { layers: ['stands-fill'] })[0]; if (!f || f.properties.area_ha < 4) continue;
        const id = f.properties.stand_id;
        if ((want == null ? !taken.has(id) : id === want) && document.elementFromPoint(c.x + x, c.y + y) === map.getCanvas()) return [c.x + x, c.y + y, id]; }
      return null; }"""                                             # a visible point of a stand: a not yet selected one, or the one wanted
    count = lambda: pg.inner_text('#stSelCount')
    def click(key=None, want=None):                                # a real mouse click on a stand, with a key held -> the stand's id
        at = pg.evaluate(PICK, want); assert at, 'no visible stand to click'
        if key: pg.keyboard.down(key)
        pg.mouse.click(at[0], at[1])
        if key: pg.keyboard.up(key)
        time.sleep(1.5); return at[2]
    check('stands are rendered', pg.evaluate(PICK, None) is not None)
    s1 = click('Shift')
    check('shift-click adds a stand to the area of interest: it is simulated stand by stand', pg.evaluate('vegSource') == 'stands' and count().startswith('1 stand') and pg.evaluate('aoiStandIds') == [s1], count())
    s2 = click('Shift')
    check('a second shift-click adds a second stand', count().startswith('2 stands'), count())
    s3 = click('Control')
    check('ctrl-click adds a third', count().startswith('3 stands'), count())
    click(None, s3)
    check('a plain click on a stand shows its attributes and leaves the selection', count().startswith('3 stands') and pg.evaluate("!!document.querySelector('.stpop #stAdd')")
          and pg.inner_text('.stpop #stAdd') == 'Remove from the area of interest', count())
    pg.evaluate("InfoUI.close(); document.getElementById('accAoi').open = true; null"); pg.check('#stClickSel'); click(None, s3); pg.uncheck('#stClickSel')
    check('with "Click adds stands" a plain click removes it again', count().startswith('2 stands'), count())
    click('Shift', s3)
    check('shift-click on it adds it back', count().startswith('3 stands'), count())
    view1 = pg.evaluate('[map.getZoom(), ...map.getCenter().toArray()]')
    check('the map stays where it was while stands are picked', all(abs(a - b) < 1e-6 for a, b in zip(view0, view1)), f'{view0} -> {view1}')
    pg.wait_for_function('aoiStandIds.length === 3 && !document.getElementById("runSim").disabled', timeout=30000)
    check('the selection is the AOI', sorted(pg.evaluate('aoiStandIds')) == sorted([s1, s2, s3]), str(pg.evaluate('aoiStandIds')))
    pg.screenshot(path=f'{OUT}/1_selection.png')

    # ---- 2. two scenarios on the stands
    def run(name, actions='[]'):
        pg.click('#newScenario'); pg.fill('#scenName', name); pg.select_option('#engine', 'pan-hbad2'); pg.wait_for_timeout(600)
        pg.evaluate(f"plan.actions = {actions}; renderActions(); document.getElementById('pCycles').value = 10; document.getElementById('pPeriod').value = 10;")
        pg.click('#runSim')
        pg.wait_for_function(f"scenarios.some(s => s.name === {json.dumps(name)} && s.result)", timeout=60000); time.sleep(0.5)
    run('Grow only')
    # one scenario is enough for a report (no comparison)
    check('one scenario: Report is available, Compare is not', pg.evaluate("[document.getElementById('reportBtn').disabled, document.getElementById('compareBtn').disabled]") == [False, True])
    with pg.expect_download(timeout=120000) as dl: pg.click('#reportBtn')
    single = os.path.join(OUT, 'report_single.html'); dl.value.save_as(single); one = open(single, encoding='utf-8').read()
    r1 = ctx.new_page(); r1.set_content(one, wait_until='load'); r1.wait_for_timeout(300)
    got = r1.evaluate("[document.querySelector('h1').textContent, document.querySelectorAll('#player .tab').length, +document.getElementById('plPos').max + 1, document.getElementById('plFrame').naturalWidth, [...document.querySelectorAll('h2')].map(h => h.textContent)]")
    check('one scenario: a report with the playable map and no comparison wording', got[0].endswith('scenario report') and got[1] == 0 and got[2] == 11 and got[3] == 880
          and got[4] == ['The area through time', 'Scenario', 'Metrics over time', 'Stand structure through time', 'Where the scenario ends', 'Engines'] and 'Deltas in parentheses' not in one, str(got))
    r1.close()
    run('Thin at +20', json.dumps([{'kind': 'harvest', 'cycle': 2, 'label': 'thin', 'repeat_every': 0, 'selection': {'species': 'all', 'age_lo': 0, 'age_hi': 999, 'dbh_lo': 0, 'dbh_hi': 999},
                                    'removal': {'type': 'percent_biomass', 'value': 40, 'direction': 'below'}, 'stands': {'rank': 'all', 'area_pct': 100}}]))
    check('both scenarios have per-stand results', pg.evaluate('scenarios.filter(s => s.result && s.result.stands && s.result.stands.length === 3).length') == 2)

    # ---- 3. the live species x diameter chart
    pg.evaluate("document.getElementById('chartGrp').open = true; document.getElementById('chartGrp').scrollIntoView()"); time.sleep(0.5)
    live = pg.evaluate(TEXT_BOXES, '#chart')[0]
    check('live chart: tick labels and the axis title do not touch', len(live) >= 4 and not overlaps([t[:4] for t in live]), f'{len(live)} labels: {[t[4] for t in live]}')
    bars = pg.evaluate("[...new Set([...document.querySelectorAll('#chart rect')].map(r => +(+r.getAttribute('x')).toFixed(1)))].sort((a, b) => a - b)")
    gaps = sorted({round(bars[i + 1] - bars[i], 0) for i in range(len(bars) - 1)}) if len(bars) > 1 else []
    check('live chart: classes on an even axis (bar spacing is a multiple of one step)', len(bars) > 3 and all(abs(g / gaps[0] - round(g / gaps[0])) < 0.05 for g in gaps), f'bar spacings {gaps}')
    pg.locator('#chartGrp').screenshot(path=f'{OUT}/2_live_chart.png')

    # ---- 4. compare and the report
    pg.click('#compareBtn'); pg.wait_for_timeout(800)
    cmp_titles = pg.evaluate("[...document.querySelectorAll('#cmpBody > div:nth-child(2) > div > div:first-child')].map(e => e.textContent)")
    check('compare: the stand first, then what was removed', cmp_titles[:1] == ['Basal area (ft²/ac)'] and cmp_titles[-1].startswith('Removed'), str(cmp_titles))
    pg.screenshot(path=f'{OUT}/3_compare.png')
    with pg.expect_download(timeout=120000) as dl: pg.click('#cmpDownload')
    report = os.path.join(OUT, 'report.html'); dl.value.save_as(report)
    html = open(report, encoding='utf-8').read()
    check('report downloaded', len(html) > 50000, f'{len(html) / 1e6:.2f} MB; status: {pg.inner_text("#status")}')
    check('report status says how many frames', 'map frames' in pg.inner_text('#status'), pg.inner_text('#status'))

    rp = ctx.new_page(); rerr = []; rp.on('pageerror', lambda e: rerr.append(str(e)))
    rp.set_content(html, wait_until='load'); rp.wait_for_timeout(500)
    frames = rp.evaluate("""async () => { const out = [];
      for (const tab of document.querySelectorAll('#player .tab')) { tab.click(); const n = +document.getElementById('plPos').max + 1, seen = new Set();
        for (let i = 0; i < n; i++) { const s = document.getElementById('plPos'); s.value = i; s.dispatchEvent(new Event('input')); seen.add(document.getElementById('plFrame').src.length + ':' + document.getElementById('plFrame').src.slice(-40)); }
        out.push([tab.textContent, n, seen.size, document.getElementById('plWhen').textContent]); }
      return out; }""")
    check('player: one tab per scenario, one frame per cycle, every frame different', len(frames) == 2 and all(n == 11 and distinct == 11 for _, n, distinct, _ in frames), str(frames))
    check('player: the last frame is labelled with its year', frames and frames[-1][3].startswith('+100 yr'), frames[-1][3] if frames else '')
    stat = rp.evaluate("""async () => { const im = document.getElementById('plFrame'); await im.decode();
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      const px = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3), d = g.getImageData(0, 0, c.width, c.height).data; let n = 0, s = 0, s2 = 0;
      for (let i = 0; i < d.length; i += 4 * 17) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; n++; s += v; s2 += v * v; }
      return { w: c.width, h: c.height, variance: s2 / n - (s / n) ** 2, corner: px(c.width - 30, 30) }; }""")
    check('frame: full size, with imagery under the stands (not plain ground)', stat['w'] == 880 and stat['variance'] > 150 and stat['corner'] != [221, 227, 222], str(stat))
    rp.evaluate("document.querySelector('#player .tab').click(); const s = document.getElementById('plPos'); s.value = 0; s.dispatchEvent(new Event('input'));")
    rp.select_option('#plSpeed', '400'); rp.click('#plPlay'); rp.wait_for_timeout(1500)
    playing = rp.evaluate("[+document.getElementById('plPos').value, document.getElementById('plPlay').textContent]")
    check('player: Play advances through the cycles', playing[0] >= 2 and 'Pause' in playing[1], str(playing))
    rp.click('#plPlay'); at = rp.evaluate("+document.getElementById('plPos').value"); rp.wait_for_timeout(900)
    check('player: Pause stops', rp.evaluate("+document.getElementById('plPos').value") == at)
    rp.screenshot(path=f'{OUT}/4_report_top.png')
    order = rp.evaluate("[...document.querySelectorAll('h2')].map(h => h.textContent)")
    check('report sections in reading order', order == ['The area through time', 'Scenarios', 'Metrics over time', 'Stand structure through time', 'Where each scenario ends', 'Engines'], str(order))
    metrics = rp.evaluate("[...document.querySelectorAll('.grid.two figcaption')].map(e => e.textContent)")
    check('metrics: the stand first, removals last, two to a row', metrics[0].startswith('Basal area') and metrics[-1].startswith('Removed')
          and rp.evaluate("getComputedStyle(document.querySelector('.grid.two')).gridTemplateColumns.split(' ').length") == 2, str(metrics))
    check('metrics: one legend with both scenarios', rp.evaluate("document.querySelectorAll('.legend')[0].innerText").replace('\n', ' ').count('Grow only') == 1)
    rows = rp.evaluate("""() => { const out = []; let row = null;
      for (const e of document.querySelector('.structure').children) { if (e.classList.contains('rowhead')) { row = [e.textContent, []]; out.push(row); }
        else if (row && e.querySelector('figcaption')) row[1].push([e.querySelector('figcaption').textContent, Math.round(e.getBoundingClientRect().x), Math.round(e.getBoundingClientRect().y)]); }
      return out; }""")
    in_order = all([w for w, _, _ in panels] == ['today', '+50 yr', '+100 yr'] and panels[0][1] < panels[1][1] < panels[2][1] and len({y for _, _, y in panels}) == 1 for _, panels in rows)
    check('structure: one row per scenario, time left to right', [r[0] for r in rows] == ['Grow only', 'Thin at +20'] and in_order, str(rows))
    ymax = rp.evaluate("[...document.querySelectorAll('.structure svg')].map(s => [...s.querySelectorAll('text[text-anchor=end]')].pop().textContent)")
    check('structure: every panel on the same scale', len(set(ymax)) == 1 and len(ymax) == 6, str(ymax))
    boxes = rp.evaluate(TEXT_BOXES, '.structure svg, .grid.two svg')
    touching = [o for chart in boxes for o in overlaps([t[:4] for t in chart])]
    check('report charts: no tick label touches another or the axis title', len(boxes) >= 8 and not touching, f'{len(boxes)} charts; touching: {touching[:2]}')
    rp.locator('.structure').screenshot(path=f'{OUT}/5_structure.png'); rp.locator('.grid.two').screenshot(path=f'{OUT}/6_metrics.png')
    rp.emulate_media(media='print')
    stills = rp.evaluate("[getComputedStyle(document.getElementById('plFrame')).display, getComputedStyle(document.querySelector('.player .ctl')).display, getComputedStyle(document.getElementById('plStills')).display, document.querySelectorAll('#plStills img').length]")
    check('print: stills (first and last frame of each scenario) instead of the player', stills == ['none', 'none', 'grid', 4], str(stills))
    rp.pdf(path=f'{OUT}/report.pdf'); rp.emulate_media(media='screen')
    check('report page: no script errors', not rerr, '; '.join(rerr[:3]))
    
    # ---- 5. a pixel (TreeMap) result: the server's image of each cycle is drawn between its corners
    pg.keyboard.press('Escape'); pg.evaluate("document.getElementById('compareModal').style.display = 'none'")
    made = pg.evaluate("""async () => { const s = scenarios[0], r = s.result; delete r.stands; r.domains = { carbon: [0, 100] };
      r.image = { token: 7, corners: [[-82.30, 30.48], [-82.27, 30.48], [-82.27, 30.45], [-82.30, 30.45]] };
      aoiParts = [{ type: 'Polygon', coordinates: [[[-82.30, 30.45], [-82.27, 30.45], [-82.27, 30.48], [-82.30, 30.48], [-82.30, 30.45]]] }]; aoiStandIds = [];
      scenarios.length = 1; let html = null; const make = URL.createObjectURL; URL.createObjectURL = blob => { html = blob; return make(blob); };
      await ReportUI.download(); URL.createObjectURL = make; return await html.text(); }""")
    rq = ctx.new_page(); rq.set_content(made, wait_until='load'); rq.wait_for_timeout(300)
    centre = rq.evaluate("""async () => { const out = [];
      for (const i of [0, 5]) { const s = document.getElementById('plPos'); s.value = i; s.dispatchEvent(new Event('input')); const im = document.getElementById('plFrame'); await im.decode();
        const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
        out.push([...g.getImageData(c.width / 2, c.height / 2, 1, 1).data].slice(0, 3), [...g.getImageData(40, c.height / 2, 1, 1).data].slice(0, 3)); }
      return out; }""")
    red = lambda c: c[0] > 180 and c[2] < 90
    check('pixel result: the cycle image sits on the AOI, imagery around it, and changes with the cycle',
          red(centre[0]) and red(centre[2]) and not red(centre[1]) and centre[2][1] - centre[0][1] > 40, str(centre))
    rq.screenshot(path=f'{OUT}/7_pixel_report.png')

    # ---- 6. the data source: a raster source beside TreeMap (the AlphaEarth-anchored vegetation map)
    asked = []; pg.on('request', lambda r: asked.append((r.url, r.post_data or '')) if ('/tiles/' in r.url or '/landtiles/' in r.url or r.url.endswith('/api/aoi')) else None)
    bare = pg.evaluate("[document.getElementById('bareRow').hidden, document.getElementById('bareHint').textContent, !!map.getLayer('bareland')]")
    check('bare former forest land: the layer is offered where a source holds the classes, with its area; off at first', bare[0] is False and '80 ha' in bare[1] and bare[2] is False, str(bare))
    pg.evaluate("document.getElementById('dispSub').open = true"); pg.check('#showBare'); time.sleep(1.0); on = pg.evaluate("[!!map.getLayer('bareland'), (map.getSource('bareland') || {tiles: ['']}).tiles[0]]")
    check('bare former forest land: switched on -> its tiles are asked of that source', on[0] and 'source=aes-mock' in on[1] and any('/landtiles/bare/' in u and 'source=aes-mock' in u for u, _ in asked), str(on))   # (TreeMap holds no classes: a statistics source's, app.js landSource)
    pg.uncheck('#showBare'); time.sleep(0.3); check('bare former forest land: switched off -> the layer is gone', pg.evaluate("!map.getLayer('bareland') && !map.getSource('bareland')"))
    # converted ground (was forest, now farm or developed): a layer of its own, off at first, with the explanations as its legend
    conv = pg.evaluate("[document.getElementById('convRow').hidden, document.getElementById('convHint').textContent, document.getElementById('showConv').checked, !!map.getLayer('convland')]")
    check('converted ground: offered where a source holds the classes, with its area and its explanations; off at first',
          conv[0] is False and '300 ha' in conv[1] and 'farm type, no clearing on record · 200 ha' in conv[1] and 'cleared, now pasture · 60 ha' in conv[1] and conv[2] is False and conv[3] is False, str(conv))
    check('converted ground: an explanation carries its text', pg.evaluate("!!document.querySelector('#convHint span[title=\"an earlier year reads trees here\"]')"))
    pg.check('#showConv'); time.sleep(1.0); on = pg.evaluate("[!!map.getLayer('convland'), (map.getSource('convland') || {tiles: ['']}).tiles[0]]")
    check('converted ground: ticked -> its tiles are asked of that source', on[0] and '/landtiles/converted/' in on[1] and 'source=aes-mock' in on[1] and any('/landtiles/converted/' in u for u, _ in asked), str(on))
    pg.check('#showBare'); time.sleep(0.5); order = pg.evaluate("map.getStyle().layers.map(l => l.id).filter(i => i === 'convland' || i === 'bareland')"); pg.uncheck('#showBare')
    check('converted ground: under the bare layer', order == ['convland', 'bareland'], str(order))
    pg.uncheck('#showConv'); time.sleep(0.3); check('converted ground: unticked -> the layer is gone', pg.evaluate("!map.getLayer('convland') && !map.getSource('convland')")); pg.check('#showConv'); time.sleep(0.3)
    check('converted ground: ticked again -> back', pg.evaluate("!!map.getLayer('convland')"))
    opts = pg.evaluate("[...document.getElementById('source').options].map(o => [o.value, o.textContent])")
    check('data source: the raster sources are listed and tagged as new', len(opts) == 3 and [o[0] for o in opts[1:]] == ['ae-mock', 'aes-mock'] and all('new' in o[1] for o in opts[1:]) and 'new' not in opts[0][1], str(opts))
    pg.evaluate("vegSource = 'treemap'; currentAoiGeom = aoiGeometry(); PanUI.setEngine('fvs', true)"); pg.select_option('#source', 'ae-mock'); time.sleep(1.5)
    state = pg.evaluate("[dataSource, document.getElementById('showAttr').checked, PanUI.isPan(), simRequest().source, map.getSource('treemap-src') ? map.getSource('treemap-src').tiles[0] : (map.getStyle().sources[Object.keys(map.getStyle().sources).find(k => /tree|raster/i.test(k) && k !== 'base')] || {tiles: ['']}).tiles[0]]")
    check('data source: chosen -> the layer is shown, the engine is a Pan engine, the simulation names the source', state[:4] == ['ae-mock', True, True, 'ae-mock'], str(state))
    check('data source: the tiles are asked of the source', 'source=ae-mock' in state[4] and any('/tiles/' in u and 'source=ae-mock' in u for u, _ in asked), state[4])
    check('data source: the AOI is read again from the source', any(u.endswith('/api/aoi') and '"source":"ae-mock"' in d for u, d in asked), str([d[-60:] for u, d in asked if u.endswith('/api/aoi')]))
    time.sleep(1.0); asked.clear(); pg.select_option('#attr', 'carbon_l'); pg.select_option('#source', 'aes-mock')       # a source of stand statistics (no tree list)
    try: pg.wait_for_function("document.getElementById('cards').textContent.includes('Stems')", timeout=20000)       # the area is read again (the mock answers once the real server is found absent)
    except Exception: pass
    st = pg.evaluate("[dataSource, curAttr, document.getElementById('attr').value, [...document.getElementById('attr').options].filter(o => !o.disabled).map(o => o.value).sort().join(), map.getStyle().sources['treemap'].tiles[0], document.getElementById('cards').textContent]")
    check('statistics source: chosen -> an attribute it holds is shown, the others are greyed out', st[:4] == ['aes-mock', 'balive', 'balive', 'balive,qmd,standht,tpa_live'] and '/tiles/balive/' in st[4] and 'source=aes-mock' in st[4], str(st[:5]))
    check('statistics source: the area summary is of micro-stands (basal area and stems; no carbon, biomass or volume; no count of plots: 2026-12-21)', 'Plots' not in st[5] and 'Stems' in st[5] and 'carbon' not in st[5] and 'volume' not in st[5] and any(u.endswith('/api/aoi') and '"source":"aes-mock"' in d for u, d in asked), st[5][:160] + ' | AOI asked: ' + str([d[-40:] for u, d in asked if u.endswith('/api/aoi')]) + ' | ' + str(pg.evaluate("[sourceInfo().kind, sourceInfo().id, document.getElementById('status') ? document.getElementById('status').textContent : '']")))
    time.sleep(0.5); pg.select_option('#source', 'mock')
    try: pg.wait_for_function("document.getElementById('cards').textContent.includes('Live carbon')", timeout=20000)
    except Exception: pass
    check('statistics source: left -> every attribute can be chosen again; the summary has carbon again (no count of plots: 2026-12-21)', pg.evaluate("[...document.getElementById('attr').options].every(o => !o.disabled)") and 'Live carbon' in pg.evaluate("document.getElementById('cards').textContent"))
    asked.clear(); pg.evaluate("map.panBy([400, 0], {duration: 0})"); time.sleep(1.5)
    back = pg.evaluate("[dataSource, simRequest().source === undefined, map.getStyle().sources['treemap'].tiles[0]]"); tiles = [u for u, _ in asked if '/tiles/' in u]
    check('data source: back to the first source -> no source named, tiles without it', back[:2] == ['', True] and 'source=' not in back[2] and tiles and not any('source=' in u for u in tiles), f'{back}; {len(tiles)} tiles, {sum("source=" in u for u in tiles)} with a source')
    b.close()
print('OFFLINE UI CHECK:', 'PASS' if ok else 'FAIL')
sys.exit(0 if ok else 1)
