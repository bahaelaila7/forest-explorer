#!/usr/bin/env python3
"""Offline UI check of the harvest prescriptions (public/rx.js): the real page in headless Chromium, NO server started. public/ files come from
disk, the API from public/mock_pan.js (?mock=1), and /api/rx_rules from the Pan checkout's rules file (RX_RULES, default
<workspace>/landis_fe/data/harvest_rx_gafl.json).

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_rx.py [out_dir]
  (from the repo root; the paths absolute: with a relative font configuration the browser stops at the first new text)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the generator's method is switched between the survival model and the prescriptions; the rules
of an owner class show as a table in the file's order; a changed number marks the rule and travels with the plan, and "fitted" takes it back; the
order can be changed; conditions can be changed and read back as text; a rule can be added and removed; another owner class shows its own rules;
a plan with a wrong number is refused with a reason; a result of the prescriptions shows by kind and by rule; no console errors."""
import sys, os, json, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); PUBLIC = os.path.join(os.path.dirname(HERE), 'public')
RULES = os.environ.get('RX_RULES', os.path.normpath(os.path.join(HERE, '..', '..', '..', '..', 'landis_fe', 'data', 'harvest_rx_gafl.json')))
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/fe_rx'; os.makedirs(OUT, exist_ok=True)
BASE = 'http://fe.test'; FILE = json.load(open(RULES)); ok = True; NOMAP = False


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
    if not url.startswith(BASE): return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})   # a basemap tile: one plain image
    path = url[len(BASE):].split('?')[0]
    if path == '/api/rx_rules': return route.fulfill(status=200, content_type='application/json', body=open(RULES, 'rb').read(), headers={'X-Owner-Map': 'no' if NOMAP else 'yes'})
    if path.startswith('/api/') or path.startswith('/tiles/') or path.startswith('/landtiles/'): return route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1700, 'height': 1000}); ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function("typeof plan !== 'undefined' && typeof PanUI !== 'undefined' && typeof RxUI !== 'undefined' && document.getElementById('engine').options.length > 1", timeout=60000); time.sleep(1)
    pan = pg.evaluate("[...document.getElementById('engine').options].filter(o => o.value.startsWith('pan-') && !o.disabled).map(o => o.value)")
    check('a Pan engine is offered', len(pan) > 0, pan)
    pg.evaluate("document.getElementById('planDet').open = true"); pg.select_option('#engine', pan[0]); time.sleep(1.5)
    pg.evaluate("plan.actions = []; renderActions(); document.getElementById('addBau').click()"); time.sleep(0.3)      # (the button is hidden since the one "+ Add action" menu, 2026-12-21)
    A = lambda: pg.evaluate('JSON.parse(JSON.stringify(plan.actions[0]))')
    check('the survival model is the first method', A()['kind'] == 'bau_harvest' and pg.evaluate("!!document.querySelector('[data-b=method]')"))
    pg.select_option('[data-b=method]', 'rx_harvest'); time.sleep(0.3)
    a = A(); check('switched to the prescriptions: the shared settings are kept, private land takes its class from the ownership map', a['kind'] == 'rx_harvest' and a['owner'] == 'map' and a['replicates'] == 5 and a['multiplier'] == 1 and 'rules' not in a
          and pg.evaluate("!!document.querySelector('[data-b=federal_class]')") and 'owners from the map' in pg.evaluate('PanUI.bauSummary(plan.actions[0])'), a)
    pg.select_option('[data-b=owner]', 'family'); time.sleep(0.3)
    check('one generator a plan: the button adds no second one', pg.evaluate("(() => { document.getElementById('addBau').click(); return plan.actions.length; })()") == 1)
    pg.click('[data-rx=toggle]'); pg.wait_for_selector('.rxtab', timeout=20000)
    rows = lambda: pg.evaluate("[...document.querySelectorAll('.rxtab tr')].slice(1).map(tr => ({name: tr.children[1].querySelector('b').textContent, text: tr.children[2].childNodes[0].textContent.trim(), ed: tr.classList.contains('rxed'), rates: [...tr.querySelectorAll('[data-rx=rate]')].map(i => +i.value)}))")
    SETS = FILE['owner_classes']['family']['sets']; fam = SETS['harvest']['rules']; thin = SETS['thinning']['rules']; r = rows()
    mine = lambda q='thinning': A()['rules']['family']['sets'][q]
    tabs = pg.evaluate("[...document.querySelectorAll('[data-rx=set]')].map(b => [b.dataset.s, b.textContent, b.classList.contains('on')])")
    check('two lists a class: harvest (shown first) and thinning, each with its number of rules', tabs == [['harvest', 'harvest (%d)' % len(fam), True], ['thinning', 'thinning (%d)' % len(thin), False]], tabs)
    check('the harvest list has the clearcut alone', pg.evaluate("[...new Set([...document.querySelectorAll('[data-rx=rate]')].map(i => i.dataset.k))]") == ['clearcut'] and 'clears the stand' in pg.inner_text('.rxtab'))
    check('the family rules in the file\'s order, with the file\'s rates and conditions as text', [x['name'] for x in r] == [x['name'] for x in fam] and all(abs(x['rates'][0] - y['cut_a_year_pct']['clearcut']) < 1e-9 for x, y in zip(r, fam))
          and r[0]['text'] == fam[0]['text'].replace(' ft2/ac', ' ft²/ac').replace('softwood share of the basal area', 'softwood share') and r[-1]['text'] == 'any other stand' and not any(x['ed'] for x in r), r[0])
    check('the last rule says what stands are left; the planting step shows', 'the stands left' in pg.inner_text('.rxtab') and 'After a clearcut, planted' in pg.inner_text('.rxplant') and abs(float(pg.input_value('[data-rx=plant][data-f="softwood before"]')) - 100 * FILE['owner_classes']['family']['planting']['softwood before']['share_planted']) < 0.01)
    # a changed number
    pg.fill('[data-rx=rate][data-r="0"][data-k=clearcut]', '9.5'); pg.dispatch_event('[data-rx=rate][data-r="0"][data-k=clearcut]', 'change'); time.sleep(0.3)
    a = A(); r = rows()
    check('a changed rate marks the rule and travels with the plan (the class only)', r[0]['ed'] and not r[1]['ed'] and list(a['rules']) == ['family'] and mine('harvest')['rules'][0]['cut_a_year_pct']['clearcut'] == 9.5
          and mine('harvest')['rules'][0]['source'] == 'edited' and mine('harvest')['rules'][0]['fitted']['cut_a_year_pct']['clearcut'] == fam[0]['cut_a_year_pct']['clearcut'] and 'changed for this run' in pg.inner_text('.rxhead'))
    check('the summary says a rule was changed', '1 change to the rules' in pg.evaluate('PanUI.bauSummary(plan.actions[0])'), pg.evaluate('PanUI.bauSummary(plan.actions[0])'))
    pg.click('[data-rx=undo][data-r="0"]'); time.sleep(0.3)
    check('"fitted" takes the change back', not rows()[0]['ed'] and mine('harvest')['rules'][0]['cut_a_year_pct']['clearcut'] == fam[0]['cut_a_year_pct']['clearcut'])
    # the thinning list; what a cutting takes
    pg.click('[data-rx=set][data-s=thinning]'); time.sleep(0.3); r = rows()
    check('the thinning list: its own rules in the file\'s order, three kinds, no clearcut', [x['name'] for x in r] == [x['name'] for x in thin] and all(abs(x['rates'][0] - y['cut_a_year_pct']['thinning']) < 1e-9 for x, y in zip(r, thin))
          and pg.evaluate("[...new Set([...document.querySelectorAll('[data-rx=rate]')].map(i => i.dataset.k))]") == ['thinning', 'partial', 'other cut'], [x['name'] for x in r])
    pg.fill('[data-rx=share][data-r="1"][data-k=thinning]', '35'); pg.dispatch_event('[data-rx=share][data-r="1"][data-k=thinning]', 'change'); time.sleep(0.2)
    pg.select_option('[data-rx=from][data-r="1"][data-k=thinning]', 'above'); time.sleep(0.3)
    m = mine()['rules'][1]['removal']['thinning']; check('the share a cutting takes and from where', abs(m['share_of_basal_area'] - 0.35) < 1e-12 and m['from'] == 'above' and rows()[1]['ed'], m)
    if FILE['format'].endswith('/4'):                       # which trees a cutting takes: a table by the tree's part in the stand and its size (CONV C39)
        cells = lambda r_: pg.evaluate("(r) => document.querySelectorAll(`[data-rx=tk][data-r=\"${r}\"][data-k=thinning]`).length", r_)
        check('a rule with a table of which trees shows it (three parts by five sizes); one set to a direction shows none and carries none', cells(0) == 15 and cells(1) == 0 and 'take' not in m, (cells(0), cells(1)))
        pg.select_option('[data-rx=from][data-r="1"][data-k=thinning]', 'table'); time.sleep(0.3); m = mine()['rules'][1]['removal']['thinning']
        check('"by species and size" brings the fitted table back, and the rule is as fitted again but for its share', m.get('take') == thin[1]['removal']['thinning']['take'] and cells(1) == 15 and m['from'] == thin[1]['removal']['thinning']['from'], m.get('take'))
        cell = '[data-rx=tk][data-r="1"][data-k=thinning][data-p="other hardwoods"][data-s="0"]'
        pg.evaluate("(s) => { const d = document.querySelector(s).closest('details'); d.open = true; }", cell); pg.fill(cell, '2.5'); pg.dispatch_event(cell, 'change'); time.sleep(0.3); m = mine()['rules'][1]['removal']['thinning']
        check('a changed cell travels with the plan, marks the rule, and the table stays open after the redraw', abs(m['take']['other hardwoods'][0] - 2.5) < 1e-12 and m['take']['leading species'] == thin[1]['removal']['thinning']['take']['leading species'] and rows()[1]['ed']
              and pg.evaluate("(s) => document.querySelector(s).closest('details').open", cell), m['take'])
        pg.select_option('[data-rx=from][data-r="1"][data-k=thinning]', 'above'); time.sleep(0.3); m = mine()['rules'][1]['removal']['thinning']
        check('back to a direction: the table is gone from the plan', 'take' not in m and m['from'] == 'above' and cells(1) == 0, m)
    check('no clearcut in the thinning list; its kinds have a share to set', pg.evaluate("document.querySelectorAll('[data-rx=share][data-k=clearcut]').length") == 0 and 'clears the stand' not in pg.inner_text('.rxtab')
          and pg.evaluate("document.querySelectorAll('[data-rx=share][data-k=thinning]').length") == len(thin))
    pg.fill('[data-rx=rate][data-r="4"][data-k=partial]', '0'); pg.dispatch_event('[data-rx=rate][data-r="4"][data-k=partial]', 'change'); time.sleep(0.2)
    pg.fill('[data-rx=share][data-r="4"][data-k=partial]', '150'); pg.dispatch_event('[data-rx=share][data-r="4"][data-k=partial]', 'change'); time.sleep(0.3)
    check('a share over 100 % is refused even where the kind\'s rate is 0 (the engine refuses it too)', 'must be from 0 to 100' in pg.evaluate('PanUI.preflight(plan)'), pg.evaluate('PanUI.preflight(plan)'))
    pg.click('[data-rx=undo][data-r="4"]'); time.sleep(0.3)
    # the order
    before = pg.evaluate('RxUI.changes(plan.actions[0], "family")')
    pg.click('[data-rx=down][data-r="0"]'); time.sleep(0.3); r = rows()
    check('a changed order is a change, though no rule\'s own number changed', before == [] and pg.evaluate('RxUI.changes(plan.actions[0], "family")') == ['the order or the number of the rules']
          and '2 changes to the rules' in pg.evaluate('PanUI.bauSummary(plan.actions[0])'), pg.evaluate('PanUI.bauSummary(plan.actions[0])'))
    check('a rule moved later: the order is the plan\'s', [x['name'] for x in r[:2]] == [thin[1]['name'], thin[0]['name']] and [x['name'] for x in mine()['rules'][:2]] == [thin[1]['name'], thin[0]['name']]
          and [x['name'] for x in mine('harvest')['rules']] == [x['name'] for x in fam])
    # the conditions
    pg.click('[data-rx=cond][data-r="2"]'); pg.wait_for_selector('.rxcond'); pg.fill('[data-rx=co][data-f=stand_age][data-r="2"]', '12'); pg.dispatch_event('[data-rx=co][data-f=stand_age][data-r="2"]', 'change'); time.sleep(0.3)
    pg.select_option('[data-rx=cm][data-f=forest_type][data-r="2"]', 'in'); time.sleep(0.3)
    for nm in pg.evaluate("[...document.querySelectorAll('[data-rx=ct]:checked')].map(x => x.dataset.n)"): pg.uncheck('[data-rx=ct][data-n="%s"]' % nm); time.sleep(0.2)      # (the fitted rule may name some already)
    check('forest types: the file\'s groups to tick; a condition that names none is refused', pg.evaluate("document.querySelectorAll('[data-rx=ct]').length") == len(FILE['forest_types']) and 'names nothing' in pg.evaluate('PanUI.preflight(plan)'), pg.evaluate('PanUI.preflight(plan)'))
    for name in ('Loblolly / shortleaf pine group', 'Longleaf / slash pine group'): pg.check('[data-rx=ct][data-n="%s"]' % name); time.sleep(0.3)
    c = mine()['rules'][2]['if']; r = rows()
    check('a changed bound and a forest-type list: in the plan and in the rule\'s text', c['stand_age']['over'] == 12 and c['forest_type'] == {'in': ['Loblolly / shortleaf pine group', 'Longleaf / slash pine group']}
          and 'stand age over 12 yr' in r[2]['text'] and 'forest type is Loblolly / shortleaf pine group or Longleaf / slash pine group' in r[2]['text'] and r[2]['ed'], r[2]['text'])
    pg.fill('[data-rx=cu][data-f=stand_age][data-r="2"]', '5'); pg.dispatch_event('[data-rx=cu][data-f=stand_age][data-r="2"]', 'change'); time.sleep(0.3)
    check('bounds that leave no stand: the plan is refused with the reason', 'leave no stand' in pg.evaluate('PanUI.preflight(plan)'), pg.evaluate('PanUI.preflight(plan)'))
    pg.fill('[data-rx=cu][data-f=stand_age][data-r="2"]', ''); pg.dispatch_event('[data-rx=cu][data-f=stand_age][data-r="2"]', 'change'); time.sleep(0.3)
    pg.fill('[data-rx=rate][data-r="3"][data-k=partial]', '150'); pg.dispatch_event('[data-rx=rate][data-r="3"][data-k=partial]', 'change'); time.sleep(0.3)
    check('a rate over 100 %: refused', 'from 0 to 100' in pg.evaluate('PanUI.preflight(plan)'), pg.evaluate('PanUI.preflight(plan)'))
    pg.fill('[data-rx=rate][data-r="3"][data-k=partial]', '1'); pg.dispatch_event('[data-rx=rate][data-r="3"][data-k=partial]', 'change'); time.sleep(0.3)
    check('a plan in order passes', pg.evaluate('PanUI.preflight(plan)') == '', pg.evaluate('PanUI.preflight(plan)'))
    # a rule added and removed; the planting step
    n0 = len(rows()); pg.click('[data-rx=add]'); time.sleep(0.3); r = rows()
    check('a new rule goes before the last and is marked new', len(r) == n0 + 1 and r[-1]['text'] == 'any other stand' and r[-2]['name'].startswith('new') and 'new' in pg.inner_text('.rxtab tr:nth-child(%d)' % (n0 + 1)))
    pg.click('[data-rx=del][data-r="%d"]' % (n0 - 1)); time.sleep(0.3); check('a rule removed', len(rows()) == n0)
    pg.fill('[data-rx=plant][data-f="hardwood before"]', '50'); pg.dispatch_event('[data-rx=plant][data-f="hardwood before"]', 'change'); time.sleep(0.3)
    check('the planting step changed, and counted as a change', A()['rules']['family']['planting']['hardwood before']['share_planted'] == 0.5 and len(A()['rules']['family']['planting']['hardwood before']['species']) >= 2
          and 'the planting step' in pg.evaluate('RxUI.changes(plan.actions[0], "family")'))
    # the factors by place
    fs = pg.evaluate("[...document.querySelectorAll('.rxfac[data-area=site_class] [data-rx=fac]')].map(i => [i.dataset.c, +i.value])")
    check('the list\'s factors by site class show with the file\'s numbers; the ecoregions\' are folded away', dict(fs) == {k: v for k, v in SETS['thinning']['areas']['site_class'].items()} and len(fs) >= 6
          and pg.evaluate("document.querySelectorAll('.rxfac[data-area=l4] [data-rx=fac]').length") == 0, fs)
    pg.click('[data-rx=facshow]'); time.sleep(0.3)
    check('the ecoregions\' factors unfold, one for each ecoregion of the file', pg.evaluate("[...document.querySelectorAll('.rxfac[data-area=l4] [data-rx=fac]')].map(i => i.dataset.c)") == sorted(SETS['thinning']['areas']['l4']))
    before = pg.evaluate('RxUI.changes(plan.actions[0], "family")')
    sel = '.rxfac[data-area=site_class] [data-rx=fac][data-c="3"]'; pg.fill(sel, '2'); pg.dispatch_event(sel, 'change'); time.sleep(0.3)
    check('a changed factor travels with the plan (its list only), is marked and counted as a change', mine()['areas']['site_class']['3'] == 2 and mine('harvest')['areas'] == SETS['harvest']['areas']
          and mine()['fitted']['areas']['site_class']['3'] == SETS['thinning']['areas']['site_class']['3'] and pg.evaluate("document.querySelector('%s').parentElement.classList.contains('rxed')" % sel.replace('"', '\\"'))
          and 'the factors by place' not in before and 'the factors by place' in pg.evaluate('RxUI.changes(plan.actions[0], "family")') and '1 changed' in pg.inner_text('.rxfac[data-area=site_class]'), pg.evaluate('RxUI.changes(plan.actions[0], "family")'))
    pg.fill(sel, '11'); pg.dispatch_event(sel, 'change'); time.sleep(0.3)
    check('a factor over 10 is refused', 'must be from 0 to 10' in pg.evaluate('PanUI.preflight(plan)'), pg.evaluate('PanUI.preflight(plan)'))
    pg.click('[data-rx=facundo]'); time.sleep(0.3)
    check('"fitted factors" takes the factors back', mine()['areas'] == SETS['thinning']['areas'] and 'the factors by place' not in pg.evaluate('RxUI.changes(plan.actions[0], "family")') and pg.evaluate('PanUI.preflight(plan)') == '')
    key = pg.evaluate("(() => { const r = JSON.parse(JSON.stringify(RxUI._state().FILE.owner_classes.family.sets.harvest.rules[0])); const k = Object.keys(r.if).reverse(); r.if = Object.fromEntries(k.map(q => [q, r.if[q]])); return [k.length, RxUI.edited(r)]; })()")
    check('the change test is blind to the order of a rule\'s conditions', key[0] >= 2 and key[1] == '', key)
    pg.screenshot(path=os.path.join(OUT, 'rx_rules.png'), full_page=True)
    # another owner class; back to the fitted rules
    pg.click('[data-rx=set][data-s=harvest]'); time.sleep(0.3)
    pg.select_option('[data-b=owner]', 'corporate'); time.sleep(0.4); r = rows(); cor = FILE['owner_classes']['corporate']['sets']['harvest']['rules']
    check('another owner class shows its own rules, as fitted; the family changes stay with the plan', [x['name'] for x in r] == [x['name'] for x in cor] and not any(x['ed'] for x in r) and list(A()['rules']) == ['family'])
    pg.select_option('[data-b=owner]', 'timber investment'); time.sleep(0.4); r = rows(); tim = FILE['owner_classes']['timber investment']['sets']['harvest']['rules']
    check('timber investment is an owner class with its own rules', [x['name'] for x in r] == [x['name'] for x in tim] and len(tim) > 0 and A()['owner'] == 'timber investment')
    pg.select_option('[data-b=owner]', 'recorded'); time.sleep(0.4)
    check('recorded owners: what private land is (three private classes), and a class to look at (the six owner classes and the one of an owner not known)', pg.evaluate("!!document.querySelector('[data-b=private_class]') && !!document.querySelector('[data-rx=view]') && document.querySelectorAll('[data-b=private_class] option').length === 3 && document.querySelectorAll('[data-rx=view] option').length === 7 && !!document.querySelector('[data-rx=view] option[value=unknown]')"))
    pg.select_option('[data-rx=view]', 'family'); time.sleep(0.3); pg.click('[data-rx=reset]'); time.sleep(0.3)
    check('back to the fitted rules: the plan carries none', 'rules' not in A() and not any(x['ed'] for x in rows()) and len(rows()) == len(fam))
    pg.select_option('[data-b=method]', 'bau_harvest'); time.sleep(0.3)
    check('back to the survival model: recorded owners kept', A()['kind'] == 'bau_harvest' and A()['owner'] == 'recorded')
    # the survival model with the owner from the ownership map
    pg.select_option('[data-b=owner]', 'map'); time.sleep(0.3); a = A()
    check('the survival model takes the owner from the ownership map: federal land is named, the summary says so, the plan is sound',
          a['owner'] == 'map' and a['federal_class'] == 'national forest' and pg.evaluate("!!document.querySelector('[data-b=federal_class]')") and 'owners from the map' in pg.evaluate('PanUI.bauSummary(plan.actions[0])')
          and pg.evaluate('PanUI.bauProblem(plan.actions[0])') == '' and pg.evaluate("PanUI.bauProblem(Object.assign({}, plan.actions[0], {owner: 'nobody'}))") == 'choose an owner', a)
    pg.select_option('[data-b=federal_class]', 'other federal'); time.sleep(0.2); pg.select_option('[data-b=method]', 'rx_harvest'); time.sleep(0.3); a = A()
    check('to the prescriptions: the map stays the owner, and the federal class chosen', a['kind'] == 'rx_harvest' and a['owner'] == 'map' and a['federal_class'] == 'other federal', a)
    pg.select_option('[data-b=method]', 'bau_harvest'); time.sleep(0.3); a = A()
    check('back again: the survival model keeps the map and the federal class', a['kind'] == 'bau_harvest' and a['owner'] == 'map' and a.get('federal_class') == 'other federal', a)
    pg.select_option('[data-b=owner]', 'recorded'); time.sleep(0.3)
    check('another owner: no federal class travels with the plan', 'federal_class' not in A() and not pg.evaluate("!!document.querySelector('[data-b=federal_class]')"))
    # a result
    log = {'generator': 'prescriptions', 'kinds': ['clearcut', 'thinning', 'partial', 'other cut'], 'replicates': 2, 'period': 5, 'area_acres': 1000.0, 'units': 40,
           'cycles': [{'cycle': 0, 'acres': {'clearcut': 50, 'thinning': 30, 'partial': 5, 'other cut': 0}, 'acres_min': {'clearcut': 40, 'thinning': 20, 'partial': 0, 'other cut': 0}, 'acres_max': {'clearcut': 60, 'thinning': 40, 'partial': 10, 'other cut': 0}}],
           'cut_by_rule': {'F1': {'acres': 60, 'units': 3}, 'F5': {'acres': 25, 'units': 1}}, 'acres_by_rule_at_start': {'F1': 300.0, 'F5': 500.0, 'F9': 200.0},
           'settings': {'owner': 'map', 'private_class': 'family', 'reserved': False, 'multiplier': 1.0}, 'acres_by_owner': {'family': 600.0, 'corporate': 400.0}, 'model': {'region': 'GAFL', 'edited': {'family': ['F1']}, 'edited_factors': {'family': ['thinning']}, 'changed': {'family': ['the order or the number of the rules'], 'corporate': ['the planting step']}}}
    html = pg.evaluate('b => PanUI.bauHTML(b)', log)
    check('a result: by kind (four), by rule (acres in it at the start, acres it cut), every change named', '4.00 %' not in html and all(k in html for k in ('partial', 'other cut', 'Harvest prescriptions', 'acres in it at the start', 'acres it cut over 5 yr', 'F9', 'changed for this run', 'family: F1, the order or the number of the rules', 'corporate: the planting step', '1.70 %', 'from the ownership map (family 600 ac, corporate 400 ac)', 'Georgia and Florida')), html[:300])
    check('a result names the lists whose factors were changed', 'the factors of thinning' in html)
    check('a result of the survival model still shows its own table', 'Business-as-usual harvest' in pg.evaluate('b => PanUI.bauHTML(b)', {'replicates': 1, 'period': 5, 'area_acres': 10, 'cycles': [{'cycle': 0, 'acres': {'clearcut': 1, 'thinning': 0, 'other cutting': 0}}], 'settings': {'owner': 'private'}, 'model': {}}))
    four = pg.evaluate('b => PanUI.bauHTML(b)', {'replicates': 1, 'period': 5, 'area_acres': 10, 'kinds': ['clearcut', 'thinning', 'partial', 'other cut'], 'cycles': [{'cycle': 0, 'acres': {'clearcut': 1, 'thinning': 1, 'partial': 0.5, 'other cut': 0}}], 'settings': {'owner': 'private'}, 'model': {}})
    check('the survival model with four kinds: a column for each, their sum a year', all(f'<th>{k}</th>' in four for k in ('clearcut', 'thinning', 'partial', 'other cut')) and 'other cutting' not in four and '5.00 %' in four, four[:400])
    hostile = pg.evaluate("(() => { const a = RxUI.fresh(); a.multiplier = '1\"><b id=x1>'; a.replicates = '5\"><b id=x2>'; const d = document.createElement('div'); d.innerHTML = RxUI.row(a, 0); return [!!d.querySelector('#x1'), !!d.querySelector('#x2'), d.querySelector('[data-b=multiplier]').value]; })()")
    check('numbers of a loaded plan are written as text, not as page code', hostile[0] is False and hostile[1] is False, hostile)
    check('no console errors', not errors, errors[:3])
    # a server without the ownership map
    NOMAP = True; pg2 = ctx.new_page(); pg2.goto(BASE + '/?mock=1'); pg2.wait_for_function("typeof plan !== 'undefined' && typeof PanUI !== 'undefined' && typeof RxUI !== 'undefined' && document.getElementById('engine').options.length > 1", timeout=60000); time.sleep(1)
    pg2.evaluate("document.getElementById('planDet').open = true"); pg2.select_option('#engine', pan[0]); time.sleep(1.5)
    pg2.evaluate("plan.actions = [RxUI.fresh()]; renderActions()"); pg2.wait_for_function("!!RxUI._state().FILE", timeout=20000); time.sleep(0.5)
    pg3 = ctx.new_page(); pg3.goto(BASE + '/?mock=1'); pg3.wait_for_function("typeof plan !== 'undefined' && typeof PanUI !== 'undefined' && typeof RxUI !== 'undefined' && document.getElementById('engine').options.length > 1", timeout=60000); time.sleep(1.0)
    pg3.evaluate("document.getElementById('planDet').open = true"); pg3.select_option('#engine', pan[0]); time.sleep(1.5)
    pg3.evaluate("plan.actions = [{kind: 'bau_harvest', label: 'Business as usual', owner: 'map', federal_class: 'national forest', reserved: false, level: 'recent', multiplier: 1, replicates: 5}]; renderActions()")
    pg3.wait_for_function("RxUI._state().OWNER_MAP === false", timeout=20000); time.sleep(0.5)
    check('no ownership map, the survival model alone (no prescriptions row ever drawn): the page asks the server, says so in the row and refuses the plan',
          'ownership map is not on this server' in pg3.inner_text('#actions') and 'ownership map is not on this server' in pg3.evaluate('PanUI.bauProblem(plan.actions[0])') and 'ownership map is not on this server' in pg3.evaluate('PanUI.preflight(plan)'), pg3.evaluate('PanUI.preflight(plan)'))
    check('no ownership map on the server: said in the row, and the plan is refused until an owner class is chosen', pg2.evaluate('RxUI._state().OWNER_MAP') is False and 'ownership map is not on this server' in pg2.inner_text('#actions') and 'ownership map is not on this server' in pg2.evaluate('PanUI.preflight(plan)'),
          pg2.evaluate('PanUI.preflight(plan)'))
    pg2.select_option('[data-b=owner]', 'corporate'); time.sleep(0.3)
    check('with an owner class chosen the plan passes', pg2.evaluate('PanUI.preflight(plan)') == '', pg2.evaluate('PanUI.preflight(plan)'))
    b.close()
print('UI_RX_DONE', 'all passed' if ok else 'FAILED'); sys.exit(0 if ok else 1)
