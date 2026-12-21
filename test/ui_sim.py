#!/usr/bin/env python3
"""Simulations in the browser alone: the site as it is published (scripts/stream/make_site.sh, in a subfolder as on GitHub Pages), the bundles from a stand-in
for the public bucket, the engine in WebAssembly, no server of ours. Needs public/engine (scripts/stream/bring_engine.py) and the bundles.
  ... .uivenv/bin/python apps/forest-explorer/test/ui_sim.py BUNDLES SHOTS      PASS / FAIL lines, exit code 1 on any FAIL."""
import gzip, json, os, shutil, struct, sys, tempfile, threading, time, zlib
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE); sys.path.insert(0, os.path.join(APP, 'scripts', 'stream')); import range_server as R
BUNDLES, SHOTS = sys.argv[1:3]; ok = True; os.makedirs(SHOTS, exist_ok=True)


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def host(folder, port): s = R.http.server.ThreadingHTTPServer(('127.0.0.1', port), type('H', (R.H,), {'root': folder})); threading.Thread(target=s.serve_forever, daemon=True).start()


root = tempfile.mkdtemp(); shutil.copytree(os.path.join(APP, 'public'), os.path.join(root, 'FVSjl'), ignore=shutil.ignore_patterns('stands', 'proto', 'data.local.json'))
json.dump({'mode': 'stream', 'list': 'http://127.0.0.1:9109/?list-type=2'}, open(os.path.join(root, 'FVSjl', 'data.json'), 'w')); host(BUNDLES, 9109); host(root, 9110)
raw = b''.join(b'\x00' + bytes((205, 208, 203)) * 256 for _ in range(256)); chunk = lambda k, d: struct.pack('>I', len(d)) + k + d + struct.pack('>I', zlib.crc32(k + d) & 0xffffffff)
PNG = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 256, 256, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')      # the background maps of other sites, plain grey here
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']); ctx = b.new_context(viewport={'width': 1600, 'height': 1250}, accept_downloads=True); errors = []
    ctx.route(lambda u: '127.0.0.1' not in u, lambda r: r.fulfill(body=PNG, content_type='image/png', headers={'Access-Control-Allow-Origin': '*'})); pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('console', lambda m: m.type == 'error' and not any(t in m.text for t in ('Failed to load resource', 'net::ERR', 'map error')) and errors.append(m.text))
    shot = lambda n: pg.screenshot(path=os.path.join(SHOTS, n + '.png')); get = lambda u: pg.evaluate("u => fetch(u).then(async r => [r.status, await r.json()])", u)
    pg.goto('http://127.0.0.1:9110/FVSjl/index.html'); pg.wait_for_function("typeof map !== 'undefined' && !!map && !!document.getElementById('stArea') && PAN.engines.length > 0", timeout=90000)
    e = pg.evaluate("PAN.engines.map(x => [x.id, x.enabled])"); check('the page offers the engines the site carries, and no other', e and all(x[1] for x in e) and not any(x[0] == 'fvs' for x in e), e); check('the run panel is there', pg.evaluate("document.getElementById('planpanel').offsetParent !== null"))
    pg.evaluate("PAN.engine === 'pan-hbad4p' || PanUI.setEngine('pan-hbad4p', true)"); pg.wait_for_timeout(500)      # the page opens on the first engine of the site's list (Biomass Succession since the site carries three); what follows is HBAD4P's
    n, d = get('/api/pan/default_params?plugin=hbad4p'); check('the parameter set in use', n == 200 and d['plugin'] == 'hbad4p' and d['n_species'] > 5, d.get('name') or d)
    pg.wait_for_function("!/loading/.test(document.getElementById('panParams').textContent)", timeout=30000); check('the page names the set in use', 'H33' in pg.text_content('#panParams'), ' '.join(pg.text_content('#panParams').split())[:110])
    pg.set_input_files('#panFile', os.path.join(APP, 'public', 'engine', 'params', 'gafl_hbad4p.yaml')); pg.wait_for_function("PAN.paramsByPlugin.hbad4p && !PAN.paramsByPlugin.hbad4p.isDefault", timeout=30000); check('a parameter set of one\u2019s own', pg.evaluate("!!PAN.paramsByPlugin.hbad4p.params_id"))
    n, r = get('/api/rx_rules'); check('the harvest rules', n == 200 and len(r.get('classes', r)) > 3)

    def run(name, plan, source=None):
        if source: pg.select_option('#source', source); time.sleep(0.8)
        pg.evaluate("([p, n]) => { Object.assign(plan, p); el('pCycles').value = p.cycles; el('pPeriod').value = p.period; el('scenName').value = n; activeIdx = -1; renderActions(); lastSim = null; document.getElementById('planDet').open = true; }", [plan, name])
        t0 = time.time(); pg.wait_for_function("!document.getElementById('runSim').disabled", timeout=60000); pg.evaluate("async () => { await runSim(); }")
        return pg.evaluate("lastSim ? JSON.parse(JSON.stringify(lastSim)) : { error: document.getElementById('status').textContent }"), time.time() - t0

    def said(r, t): return r.get('error') or f"{t:.1f} s; {r['nplots_sim']} units, {r['acres']} acres; basal area {r['cycles'][0]['ba_ac']} -> {r['cycles'][-1]['ba_ac']} ft2/ac; removed {sum(c['removed_volume'] for c in r['cycles']):,.0f} ft3"
    # stands of the stand map, the first of it being those on the generated vegetation
    pick = pg.evaluate("""async () => { const maps = await (await fetch('/countystands/maps.json')).json(), f = (await (await fetch('/countystands/' + maps[0].id + '/12003.geojson')).json()).features, g = f.filter(x => x.properties.area_ha > 5 && x.properties.AE_BA > 30).slice(0, 400).filter((_, i) => i % 40 === 0);
      aoiParts = g.map(x => x.geometry); aoiStandIds = g.map(x => x.properties.stand_id ?? x.id); await submitAoiUnion(); return aoiStandIds; }"""); check('ten stands of Baker County are the area', len(pick) == 10 and all(pick), pick[:3])
    grow = {'name': 'grow', 'cycles': 5, 'period': 5, 'actions': []}; r, t = run('grow', grow); check('growth alone, stand by stand', 'error' not in r and len(r['stands']) == 10 and len(r['cycles']) == 6 and r['cycles'][-1]['ba_ac'] > r['cycles'][0]['ba_ac'], said(r, t)); shot('sim_grow')
    if 'error' not in r: print('     notes:', *[w[:160] for w in r['warnings']], sep='\n       ')
    # the page's commands (docs/COMMANDS.md) on the real stand map and a real engine: a plan run in one call, then the same ten stands chosen by their numbers
    c = pg.evaluate("FECommands.call('what_if', { template: { template: 'thin', leave_basal_area: 40, periods: 5, years_per_period: 5 }, name: 'by command', measures: ['ba_ac', 'removed_volume'] })")
    check('a command runs a plan in one call: a thinning, its short result', c.get('ok') and c['stands'] == 10 and c['years'] == 25 and c['measures']['removed_volume']['total'] > 0 and 'values' not in c['measures']['ba_ac'], c.get('error') or [c['plan'], c['measures']])
    c = pg.evaluate("ids => FECommands.call('do', { commands: [{ name: 'delete_scenario', args: { scenario: 'by command' } }, { name: 'set_area', args: { stand_numbers: ids, show: false } }, { name: 'describe_ground' }] })", pick)
    check('commands on the real stand map: the same ten stands by their numbers', c.get('ok') and len(c.get('done', [])) == 3 and c['done'][1]['area']['stands'] == 10 and pg.evaluate('aoiStandIds.slice()') == pick, c.get('error') or (c.get('done') or [c])[-1])
    c = pg.evaluate("async () => { const r = await FECommands.call('find_stands', { where: 'near', within_miles: 30, limit: 5 }); r.known = []; for (const s of r.stands || []) { const f = await StandsUI.feature(s.number); r.known.push(!!f && f.properties.stand_id === s.number); } return r; }")
    check('find_stands round the map centre finds stands of the real stand map, each one the stand map knows by its number', c.get('ok') and c['found'] >= 1 and c['listed'] == len(c['stands']) >= 1 and c['known'] and all(c['known']) and pg.evaluate('aoiStandIds.slice()') == pick, c.get('error') or [c.get('found'), c.get('stands', [])[:2], c.get('note')])
    r2, t = run('thin', {**grow, 'name': 'thin', 'actions': [{'kind': 'thin', 'cycle': 1, 'metric': 'BA', 'target': 40, 'direction': 'below', 'species': 'all', 'dbh_lo': 0, 'dbh_hi': 999, 'mode': 'rule'}]}); check('a thinning to a basal area', 'error' not in r2 and r2['cycles'][1]['removed_volume'] > 0 and r2['cycles'][2]['ba_ac'] < r['cycles'][2]['ba_ac'], said(r2, t))
    for kind, word in (('rx_harvest', 'the harvest prescriptions'), ('bau_harvest', 'the survival model')):
        q, t = run(kind, {**grow, 'name': kind, 'cycles': 6, 'actions': [{'kind': kind, 'label': kind, 'cycle': 0, 'owner': 'map', 'private_class': 'family', 'federal_class': 'national forest', 'reserved': False, 'multiplier': 1, 'replicates': 3, **({'level': 'recent'} if kind == 'bau_harvest' else {})}]}); check(word + ', three runs, owners from the map', 'error' not in q and q['bau'] and q['bau']['replicates'] == 3 and len(q['bau']['cycles']) >= 6, said(q, t) + (f"; cut {sum(sum(c['acres'].values()) for c in q['bau']['cycles']):.1f} acres" if 'error' not in q and q['bau'] else ''))
    t0 = time.time()
    try:
        with pg.expect_download(timeout=400000) as dl: pg.evaluate("document.getElementById('reportBtn').click()")
    except Exception: print(pg.evaluate("[document.getElementById('status').textContent, scenarios.length]"), errors[:3]); raise
    f = os.path.join(SHOTS, 'report.html'); dl.value.save_as(f); h = open(f, encoding='utf-8').read(); check('the report of all scenarios', len(h) > 20000 and all(w in h for w in ('grow', 'thin', 'rx_harvest', 'bau_harvest')), f'{len(h):,} characters, {dl.value.suggested_filename}, {time.time() - t0:.0f} s')
    u, t = run('statistics', grow, 'aes-gafl-2022'); check('the same stands under the source of stand statistics: each with its own tree table', 'error' not in u and u['nplots_sim'] == 10, said(u, t)); pg.select_option('#source', 'ae-gafl-2022'); time.sleep(0.8)
    n, c = pg.evaluate("g => fetch('/api/pan/climate_preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ geometry: g, climate: null, start_year: 2025, years: 40 }) }).then(async r => [r.status, await r.json()])", pg.evaluate('aoiParts[0]')); check('the climate of an area', n == 200 and not c.get('error') and [v['name'] for v in c['vars']][:4] == ['tmin', 'tmax', 'tmean', 'ppt'], c.get('error') or c['l4s'])
    # a drawn area as a whole, with its picture on the map
    pg.evaluate("""async () => { aoiParts = [{ type: 'Polygon', coordinates: [[[-82.30, 30.30], [-82.27, 30.30], [-82.27, 30.33], [-82.30, 30.33], [-82.30, 30.30]]] }]; aoiStandIds = [null]; await submitAoiUnion(); }"""); a, t = run('area', grow); im = a.get('image') or {}
    check('a drawn area as a whole', 'error' not in a and a['nplots_sim'] > 50 and im.get('width', 0) > 50, said(a, t)); s = pg.evaluate("t => fetch(`/simimage/${t}/ba/5.png`).then(async r => [r.status, r.headers.get('Content-Type'), (await r.arrayBuffer()).byteLength])", im.get('token')); check('its picture at the last cycle', s[0] == 200 and s[1] == 'image/png' and s[2] > 500, s)
    pg.evaluate("document.getElementById('zoomAoi').click()"); time.sleep(3); pg.evaluate("onSlider(5)"); time.sleep(2); shot('sim_area'); n, x = pg.evaluate("g => fetch('/api/simulate', { method: 'POST', body: JSON.stringify({ engine: 'fvs', geometry: g, plan: { cycles: 1, period: 5, actions: [] } }) }).then(async r => [r.status, await r.json()])", pg.evaluate('aoiParts[0]')); check('an engine that is not here is refused in words', n == 400 and 'does not run in the browser' in x['error'], x)
    # every engine from every kind of start: stand tables, stand statistics, TreeMap's inventory plots
    for eng, what in (('pan-biomass', 'Biomass Succession'), ('pan-pnet', 'PnET'), ('pan-hbad4p', 'HBAD4P+S')):
        pg.select_option('#engine', eng); time.sleep(1.0)
        for src in ('ae-gafl-2022', 'aes-gafl-2022', 'treemap2022'):
            g, t = run(f'{eng} {src}', {**grow, 'actions': [{'kind': 'thin', 'cycle': 2, 'metric': 'BA', 'target': 40, 'direction': 'below', 'species': 'all', 'dbh_lo': 0, 'dbh_hi': 999, 'mode': 'rule'}]}, src); ok = 'error' not in g and g['nplots_sim'] > 5 and g['cycles'][1]['ba_ac'] > 5 and g['cycles'][2]['removed_volume'] > 0
            own = [w for w in g.get('warnings', []) if w.startswith('initial vegetation')]; check(f'{what} on a drawn area from {src}, with a thinning', ok and (src != 'treemap2022' or not any('TreeMap-independent' in w for w in own)), said(g, t) + (f' | {own[0][:110]}' if own else ''))
        g, t = run(f'{eng} rules', {**grow, 'actions': [{'kind': 'rx_harvest', 'label': 'rx', 'cycle': 0, 'owner': 'map', 'private_class': 'family', 'federal_class': 'national forest', 'reserved': False, 'multiplier': 1, 'replicates': 2}]}); check(f'{what} with the harvest prescriptions on TreeMap', 'error' not in g and bool(g['bau']), said(g, t))
    pg.select_option('#source', 'ae-gafl-2022'); time.sleep(0.8)
    # an uploaded forest (test/data/osceola.geojson.gz: the Osceola National Forest, USFS) as a selection: the stands inside it, over three counties
    forest = gzip.decompress(open(os.path.join(HERE, 'data', 'osceola.geojson.gz'), 'rb').read()); pg.evaluate('clearAoi()'); pg.select_option('#uploadAs', 'stands'); t0 = time.time(); pg.set_input_files('#file', {'name': 'osceola.geojson', 'mimeType': 'application/json', 'buffer': forest})
    pg.wait_for_function('aoiParts.length > 0', timeout=180000); t1 = time.time() - t0; pg.wait_for_function("/centre inside/.test(document.getElementById('status').textContent)", timeout=120000); s = pg.evaluate("[aoiStandIds.filter(x => x != null).length, aoiParts.length, document.getElementById('status').textContent]")
    check('an uploaded forest as a selection: as many of its stands as a run takes', s[0] == s[1] == 1000 and 'stands have their centre inside' in s[2], f'{t1:.1f} s; {s[2]}'); time.sleep(3); shot('sim_forest')
    pg.evaluate("async () => { const k = aoiParts.map((_, i) => i).filter(i => i % 7 === 0); aoiParts = k.map(i => aoiParts[i]); aoiStandIds = k.map(i => aoiStandIds[i]); await submitAoiUnion(); }"); g, t = run('forest', {**grow, 'cycles': 2}); check('more than a hundred stands in one run', 'error' not in g and len(g['stands']) == 143 and g['cycles'][0]['ba_ac'] > 5, said(g, t)); pg.evaluate('clearAoi()'); pg.select_option('#uploadAs', 'patches')
    # an uploaded shapefile, the app's own description, a second visit with the site out of reach, and a project without the run's files
    Z = os.path.join(SHOTS, 'area.zip')
    if os.path.exists(Z):
        n0 = pg.evaluate('aoiParts.length'); pg.set_input_files('#file', Z); pg.wait_for_function(f'aoiParts.length > {n0}', timeout=30000); check('a zipped shapefile joins the area of interest', True, pg.evaluate('aoiParts.length') - n0)
    m = pg.evaluate("async () => { const l = document.querySelector('link[rel=manifest]'), m = await (await fetch(l.href)).json(); return [m.name, m.display, (await fetch(new URL(m.icons[1].src, l.href))).status, new URL(m.start_url, l.href).pathname]; }"); check('the page can be installed as an app', m[1:] == ['standalone', 200, '/FVSjl/'], m)
    lone = b.new_context(); first = lone.new_page(); first.goto('http://127.0.0.1:9110/FVSjl/index.html'); first.wait_for_function("typeof PAN !== 'undefined' && PAN.engines.length > 0", timeout=90000)
    t1 = time.time()                                     # the page's own files are kept by its service worker a while after the first visit: wait for them (a fixed wait fell short on a busy machine), at most a minute
    while time.time() - t1 < 60 and not first.evaluate("async () => { const n = (await caches.keys()).find(k => k.includes('fe-page')); if (!n) return false; const ks = (await (await caches.open(n)).keys()).map(r => new URL(r.url).pathname); const need = ['index.html', ...[...document.scripts].filter(x => x.src).map(x => new URL(x.src).pathname.split('/').pop())]; return need.every(f => ks.some(k => k.endsWith('/' + f))); }"): time.sleep(0.5)
    time.sleep(2); first.close(); lone.set_offline(True); off = lone.new_page()
    off.goto('http://127.0.0.1:9110/FVSjl/index.html', wait_until='commit'); time.sleep(4); t = off.evaluate("[typeof StandsUI, document.body.innerText.length, (document.getElementById('status') || {}).textContent]"); check('with the network gone the page itself still opens, and says why there is no map', t[0] == 'object' and 'reached' in str(t[2]), t); lone.close()
    json.dump({'mode': 'stream', 'base': 'http://127.0.0.1:9109', 'files': [f for f in os.listdir(BUNDLES) if f.startswith(('stands-genveg', 'ae-gafl'))]}, open(os.path.join(root, 'FVSjl', 'few.json'), 'w'))
    few = b.new_context().new_page(); few.goto('http://127.0.0.1:9110/FVSjl/index.html?data=few.json'); few.wait_for_function("!!document.getElementById('noSim')", timeout=90000); t = few.inner_text('#noSim'); check('without the ground and the trees the page says what is missing', 'place-' in t and 'trees-' in t and not few.evaluate("document.getElementById('planpanel').offsetParent !== null"), t); few.screenshot(path=os.path.join(SHOTS, 'nosim.png'))
    check('no errors on the page', not errors, errors[:4]); b.close()
shutil.rmtree(root); sys.exit(0 if ok else 1)
