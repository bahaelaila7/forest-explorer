#!/usr/bin/env python3
"""The page's commands (public/commands.js, docs/COMMANDS.md) called in headless Chromium: public/ from disk, the API from public/mock_pan.js (?mock=1;
every /api/ request of the page is refused here, so the mock answers), /countystands/* from the made counties of test/data/stand_tiles (some stands
given an age and the riparian mark here), every address outside this page answered with a grey tile. NO server is started.

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_commands.py
  (from the repo root; the paths absolute)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the list and its record; what is refused and in which words; the area chosen four ways; source and
engine; the plan whole, by pattern and field by field; a run waited for and one not waited for; results short and long; the composites; the map's display;
what the page itself shows after a command (the commands act on the page, not beside it)."""
import sys, os, json, re, time, math, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); PUBLIC = os.path.join(ROOT, 'public'); DATA = os.path.join(HERE, 'data', 'stand_tiles')
BASE = 'http://fe.test'; ok = True; OUTSIDE = []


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
    if not url.startswith(BASE):
        OUTSIDE.append(url.split('?')[0][:80]); return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
    path = url[len(BASE):].split('?')[0]
    if path.startswith('/countystands/'):
        name = path[len('/countystands/'):]
        if re.fullmatch(r'\d{5}\.geojson', name): return route.fulfill(status=200, content_type='application/json', body=county(name[:5]))
        file = os.path.join(DATA, name)
        if name not in ('index.json', 'counties_outline.geojson') or not os.path.isfile(file): return route.fulfill(status=404, body='{}')
        return route.fulfill(status=200, content_type='application/json', body=open(file, 'rb').read())
    if path.startswith('/tiles/') or path.startswith('/landtiles/'): return route.fulfill(status=200, content_type='image/png', body=TILE)
    if path.startswith('/api/') or path.startswith('/proto/') or path == '/landat': return route.abort()
    file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
    if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())


A1, A2, A3 = 12001000001, 12001000002, 12001000003                # stands of the first made county: 1 and 2 carry an age, 2 is riparian, 3 has no age
P1, P2 = dict(lat=30.002, lng=-82.498), dict(lat=30.006, lng=-82.498)      # a point inside stand 1, one inside stand 2

# ---- what find_stands should find, worked out here from the made counties (each stand a square: its centre the middle of the square)
RAD, MI, DIRS = math.pi / 180, 3958.8, ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
jsround = lambda v, d=1: math.floor(v * 10 ** d + 0.5) / 10 ** d
def miles(a, b): h = math.sin((b[1] - a[1]) * RAD / 2) ** 2 + math.cos(a[1] * RAD) * math.cos(b[1] * RAD) * math.sin((b[0] - a[0]) * RAD / 2) ** 2; return 2 * MI * math.asin(min(1, math.sqrt(h)))
def bearing(a, b):
    d = (b[0] - a[0]) * RAD; y = math.sin(d) * math.cos(b[1] * RAD); x = math.cos(a[1] * RAD) * math.sin(b[1] * RAD) - math.sin(a[1] * RAD) * math.cos(b[1] * RAD) * math.cos(d)
    return DIRS[math.floor((math.atan2(y, x) / RAD + 360) / 45 + 0.5) % 8]
MADE = []
for g in ('12001', '12003'):
    for f in json.loads(county(g))['features']:
        q = f['properties']; ring = f['geometry']['coordinates'][0][:-1]; xs = [c[0] for c in ring]; ys = [c[1] for c in ring]
        MADE.append(dict(number=q['stand_id'], ha=q['area_ha'], acres=jsround(q['area_ha'] * 2.47105), age=q.get('AE_AGE'), rip=q.get('riparian') == 1, c=((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2), county=g))
def want(at, keep=lambda s, d: d <= 3, sort='nearest', by_age=False):
    """-> (the stands that fit, sorted as the command sorts them, each with d and dir; how many left out for having no age)"""
    out, no_age = [], 0
    for s in MADE:
        d = miles(at, s['c'])
        if not keep(s, d): continue
        if by_age and s['age'] is None: no_age += 1; continue
        out.append(dict(s, d=d, dir=bearing(at, s['c'])))
    out.sort(key={'nearest': lambda s: (s['d'], s['number']), 'largest': lambda s: (-s['ha'], s['number']), 'oldest': lambda s: (-s['age'], s['number']), 'youngest': lambda s: (s['age'], s['number'])}[sort])
    return out, no_age
def same(listed, expected):                                         # the stands listed are those expected, in order, with their centre, miles and direction
    return [x['number'] for x in listed] == [s['number'] for s in expected] and all(
        x['lat'] == jsround(s['c'][1], 5) and x['lng'] == jsround(s['c'][0], 5) and x['miles'] == jsround(s['d']) and x['direction'] == s['dir'] and x['acres'] == s['acres']
        and x.get('age_years') == s['age'] and x.get('riparian', False) == s['rip'] for x, s in zip(listed, expected))
Q = (-82.4871, 30.0213)                                             # a point inside the first made county, off the grid of the stands (no two at the same distance)
N0 = (-82.477, 30.05)                                               # just north of the first made county: no stand there
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []; pg.set_default_timeout(180000)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    call = lambda name, args=None: pg.evaluate("([n, a]) => FECommands.call(n, a)", [name, args or {}])
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function("typeof FECommands !== 'undefined'", timeout=180000)
    check('the page says when it has started', pg.evaluate("FECommands.ready()") is True)
    pg.wait_for_function("map.getLayer('stands-fill')", timeout=60000); time.sleep(1.0)
    # what the page asks a run for, kept as it is sent (the stand-in server answers inside the page, so no request leaves it)
    pg.evaluate("() => { window.__sims = []; const f = window.fetch; window.fetch = function (u, o) { if (String(u).split('?')[0].endsWith('/api/simulate') && o && o.body) window.__sims.push(JSON.parse(o.body)); return f.apply(this, arguments); }; }")
    sims = lambda: pg.evaluate('window.__sims')

    # ---- the list, and its record
    L = pg.evaluate("FECommands.list()"); names = [c['name'] for c in L]; doc = open(os.path.join(ROOT, 'docs', 'COMMANDS.md')).read()
    check('the list: every command has a name of its own, a tier, a description and a typed input', len(names) == len(set(names)) >= 27 and all(c['tier'] in ('granular', 'composite') and len(c['description']) > 20 and c['inputSchema']['type'] == 'object' and c['inputSchema']['additionalProperties'] is False for c in L), len(names))
    check('the list: granular commands and composites', {'set_area', 'set_plan', 'run_scenario', 'get_results', 'set_action_field'} <= {c['name'] for c in L if c['tier'] == 'granular'} and {'what_if', 'compare_plans', 'set_up', 'look_at', 'snapshot', 'do', 'plan_from_template'} <= {c['name'] for c in L if c['tier'] == 'composite'})
    check('the list: the commands that only read are marked', {c['name'] for c in L if c['readOnly']} == {'get_state', 'list_options', 'describe_ground', 'find_stands', 'summarize_area', 'get_plan', 'check_plan', 'run_status', 'get_results', 'snapshot'}, sorted(c['name'] for c in L if c['readOnly']))
    sch = {c['name']: c['inputSchema'] for c in L}
    check('what_if, set_up and compare_plans take "find" in their area; look_at takes go_to\'s new inputs', all('find' in sch[n]['properties']['area']['properties'] for n in ('what_if', 'set_up', 'compare_plans')) and {'stand', 'area', 'bbox', 'move', 'zoom_by'} <= set(sch['look_at']['properties']), sorted(sch['look_at']['properties']))
    check('docs/COMMANDS.md names every command, and no other', sorted(re.findall(r'^\| `([a-z_]+)` \|', doc, re.M)) == sorted(names), sorted(set(names) ^ set(re.findall(r'^\| `([a-z_]+)` \|', doc, re.M))))

    # ---- refused, in plain words; a call never throws
    r = call('fly_away'); check('an unknown command is refused and the commands are named', r['ok'] is False and 'There is no command "fly_away"' in r['error'] and 'set_area' in r['error'], r)
    r = call('set_area', dict(circle=1)); check('an unknown input is refused and the inputs are named', r['ok'] is False and 'there is no "circle"' in r['error'] and 'bbox' in r['error'], r)
    r = call('go_to', dict(lat='north')); check('an input of the wrong kind is refused', r == dict(ok=False, error='"lat" must be a number.'), r)
    r = call('set_plan'); check('a missing input is refused', r['ok'] is False and '"plan" is missing' in r['error'], r)

    # ---- the start
    s = call('get_state'); check('get_state at the start: no area, the plan cannot run and why, an engine, a source', s['ok'] and s['area'] == dict(chosen=False) and s['plan']['ready_to_run'] is False and 'Choose stands' in s['plan']['stops_a_run'] and s['engine']['id'] == 'fvs' and s['source']['id'] == 'mock' and s['running'] is False and s['scenarios'] == [], s)
    check('get_state: the map and what it shows', s['map']['county'] and s['display']['layers']['stands'] is True and s['display']['background']['id'] == 'satellite' and s['display']['stands_shown'] == 'Made 12001 County, FL', [s['map'], s['display']])
    o = call('list_options'); check('list_options: sources, engines, backgrounds, layers, measures, templates', o['ok'] and [x['id'] for x in o['sources']][:2] == ['mock', 'ae-mock'] and any(e['id'] == 'pan-hbad4p' and e['takes_climate'] for e in o['engines']) and any(x['id'] == 's2_2022' for x in o['backgrounds']) and 'stands' in o['layers'] and len(o['measures']) == 5 and 'thin' in o['templates'] and 'counties' not in o, list(o))
    o = call('list_options', dict(what=['counties'])); check('list_options: the counties on request', o['counties'] == ['Made 12001 County, FL', 'Made 12003 County, FL'], o)
    o = call('list_options', dict(what=['counties'], filter='12003')); check('list_options: the counties narrowed by a text', o['counties'] == ['Made 12003 County, FL'], o)

    # ---- places
    r = call('go_to', dict(county='Made')); check('go_to: a name that fits two counties is refused with both', r['ok'] is False and r['error'] == '"Made" fits 2: Made 12001 County, FL; Made 12003 County, FL. Say which county.', r)
    r = call('go_to', dict(county='12003')); check('go_to a county: its stands are shown and the map is there', r['ok'] and r['shown'] == dict(county='Made 12003 County, FL', stands=48) and pg.evaluate("document.getElementById('stArea').value") == 'county:12003' and -82.41 < r['map']['lng'] < -82.37, r)
    r = call('go_to', dict(lat=30.002, lng=-82.498, zoom=14)); check('go_to a point', r['ok'] and abs(r['map']['lat'] - 30.002) < 1e-4 and abs(r['map']['lng'] + 82.498) < 1e-4 and r['map']['zoom'] == 14, r)
    g = call('describe_ground'); check('describe_ground at the map centre: the county, the ground in the page\'s words, the stand', g['ok'] and g['county'] == 'Made 12001 County, FL' and g['ground'].startswith('converted: road (trees to 2016)') and g['stand']['number'] == A1 and g['stand']['acres'] > 40 and g['stand']['age_years'] == 10, g)
    g = call('describe_ground', dict(lat=30.006, lng=-82.498)); check('describe_ground at a point: a riparian stand is said', g['stand']['number'] == A2 and g['stand'].get('riparian') is True, g)
    g = call('describe_ground', dict(lat=31.5, lng=-82.0)); check('describe_ground where no stand is', g['ok'] and g['stand'] is None and 'no stand' in g['stand_note'] and g['nearest_stand'] is None and 'none lies within 30 miles' in g['stand_note'], g)

    # ---- finding one's way: find_stands, go_to a stand, the area, a box, a move, a zoom step; the nearest stand where there is none
    at = dict(lat=Q[1], lng=Q[0]); e, _ = want(Q); r = call('find_stands', at)
    check('find_stands round a point: how many fit, the 10 nearest with their centre, acres, age, miles and direction', r['ok'] and r['found'] == len(e) == 120 and r['listed'] == 10 and r['from'] == at and same(r['stands'], e[:10]) and 'note' not in r, r)
    e, _ = want(Q, lambda s, d: d <= 1); r = call('find_stands', dict(at, within_miles=1, limit=50))
    check('find_stands: "within_miles" and "limit"', r['ok'] and r['found'] == len(e) == 44 and r['listed'] == 44 and same(r['stands'], e), [r.get('found'), len(e)])
    e, k = want(Q, lambda s, d: d <= 3 and not s['rip'] and (s['age'] is None or s['age'] >= 30), 'oldest', True); r = call('find_stands', dict(at, min_age=30, riparian=False, sort='oldest', limit=5))
    check('find_stands: at least an age, no riparian, oldest first; the stands with no age left out and said', r['ok'] and r['found'] == len(e) and same(r['stands'], e[:5]) and r['note'] == f'{k} stands with no age left out.' and all(x['age_years'] >= 30 and 'riparian' not in x for x in r['stands']), r)
    e, k = want(Q, lambda s, d: d <= 3 and s['rip'] and (s['age'] is None or s['age'] <= 20), 'youngest', True); r = call('find_stands', dict(at, max_age=20, riparian=True, sort='youngest'))
    check('find_stands: riparian only, at most an age, youngest first', r['ok'] and r['found'] == len(e) > 0 and same(r['stands'], e) and all(x['riparian'] is True for x in r['stands']) and f'{k} stands with no age' in r['note'], r)
    r = call('find_stands', dict(at, min_acres=42.3, max_acres=42.3)); r2 = call('find_stands', dict(at, min_acres=42.4)); r3 = call('find_stands', dict(at, max_acres=42.2))
    check('find_stands: by acres (every made stand is 42.3 acres); none that fits says how to find more', r['found'] == 120 and r2['ok'] and r2['found'] == 0 and r2['stands'] == [] and 'fewer filters' in r2['note'] and r3['found'] == 0, [r['found'], r2, r3['found']])
    e, _ = want(Q, lambda s, d: s['county'] == '12003', 'largest'); r = call('find_stands', dict(at, county='12003'))
    check('find_stands in a county by name: the largest first, the county said', r['ok'] and r['found'] == 48 and r['county'] == 'Made 12003 County, FL' and same(r['stands'], e[:10]), r)
    e, _ = want(Q, lambda s, d: s['county'] == '12003'); r = call('find_stands', dict(at, where='county', sort='nearest', limit=3))
    check('find_stands in the county shown, nearest first', r['ok'] and r['county'] == 'Made 12003 County, FL' and r['found'] == 48 and same(r['stands'], e[:3]), r)
    r = call('find_stands', dict(lat=30.5, lng=-82.3))
    check('find_stands where there is none: not refused, found 0, how to find more', r['ok'] and r['found'] == 0 and r['listed'] == 0 and r['stands'] == [] and '"within_miles"' in r['note'] and 'No county of the stand map lies within 3 miles' in r['note'], r)
    rs = [call('find_stands', x) for x in (dict(lat=30.0), dict(where='view', within_miles=2), dict(where='near', county='12001'), dict(within_miles=31), dict(limit=51), dict(county='Nowhere'))]
    check('find_stands refuses in plain words: half a point, inputs that do not go together, too far, too many, a county not there', [x['ok'] for x in rs] == [False] * 6 and 'Give both "lat" and "lng"' in rs[0]['error'] and 'goes with where "near"' in rs[1]['error'] and 'goes with where "county"' in rs[2]['error'] and 'at most 30' in rs[3]['error'] and '1 to 50' in rs[4]['error'] and 'There is no county "Nowhere"' in rs[5]['error'], rs)
    r = call('go_to', dict(stand=A2)); c = r.get('map', {})
    check('go_to a stand: the map fits it, the stand said', r['ok'] and r['stand']['number'] == A2 and -82.5 < c['lng'] < -82.496 and 30.004 < c['lat'] < 30.008 and c['zoom'] <= 17 and pg.evaluate("map.getBounds().contains([-82.5, 30.004]) && map.getBounds().contains([-82.496, 30.008])"), r)
    r = call('go_to', dict(stand=12001999999)); check('go_to a stand that is not there is refused', r['ok'] is False and 'There is no stand 12001999999' in r['error'], r)
    r = call('go_to', dict(area=True)); check('go_to the area when none is chosen is refused', r['ok'] is False and 'No area is chosen' in r['error'], r)
    r = call('go_to', dict(bbox=dict(west=-82.491, south=30.012, east=-82.471, north=30.03))); c = r.get('map', {})
    check('go_to a box: the map fits it, the stand at its centre said', r['ok'] and abs(c['lng'] + 82.481) < 1e-3 and abs(c['lat'] - 30.021) < 1e-3 and pg.evaluate("map.getBounds().contains([-82.491, 30.012]) && map.getBounds().contains([-82.471, 30.03])") and r['stand']['number'] == 12001000046, r)
    vb = pg.evaluate("(b => [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])(map.getBounds())"); mc = tuple(pg.evaluate("(c => [c.lng, c.lat])(map.getCenter())"))
    e, _ = want(mc, lambda s, d: vb[0] <= s['c'][0] <= vb[2] and vb[1] <= s['c'][1] <= vb[3]); r = call('find_stands', dict(where='view', limit=50))
    check("find_stands in the map's view: the stands whose centre is in it, nearest the map centre first", r['ok'] and r['found'] == len(e) >= 20 and same(r['stands'], e[:50]), [r.get('found'), len(e), vb])
    r = call('go_to', dict(lat=30.02, lng=-82.48, zoom=14, move=dict(direction='N', miles=1))); c = r.get('map', {})
    check('go_to a point, then "move" a mile north', r['ok'] and abs(miles((-82.48, 30.02), (c['lng'], c['lat'])) - 1) < 0.01 and abs(c['lng'] + 82.48) < 1e-5 and c['zoom'] == 14, r)
    vb = pg.evaluate("(b => [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])(map.getBounds())"); c0 = tuple(pg.evaluate("(c => [c.lng, c.lat])(map.getCenter())")); half = miles((vb[0], c0[1]), (vb[2], c0[1])) / 2
    r = call('go_to', dict(move=dict(direction='E'))); c = r.get('map', {})
    check("go_to with \"move\" and no miles: half the view's width", r['ok'] and abs(miles(c0, (c['lng'], c['lat'])) - half) < 0.01 * half and abs(c['lat'] - c0[1]) < 1e-4 and c['lng'] > c0[0], [half, c0, c])
    z0 = pg.evaluate("map.getZoom()"); r = call('go_to', dict(zoom_by=-1)); check('go_to with "zoom_by": one step further', r['ok'] and abs(r['map']['zoom'] - (z0 - 1)) < 0.06, [z0, r])
    rs = [call('go_to', x) for x in (dict(county='12001', stand=A1), dict(lat=30.0, lng=-82.5, bbox=dict(west=-82.5, south=30.0, east=-82.49, north=30.01)), dict(zoom=12, zoom_by=1), dict(), dict(lat=30.0), dict(bbox=dict(west=-82.4, south=30.0, east=-82.5, north=30.01)))]
    check('go_to refuses: two places at once, "zoom" with "zoom_by", nothing, half a point, a box the wrong way round', all(x['ok'] is False for x in rs) and 'one place at a time' in rs[0]['error'] and 'one place at a time' in rs[1]['error'] and 'not both' in rs[2]['error'] and 'Give a place' in rs[3]['error'] and 'both "lat" and "lng"' in rs[4]['error'] and 'west below east' in rs[5]['error'] and pg.evaluate("document.getElementById('stArea').value") == 'county:12003', rs)
    e, _ = want(N0, lambda s, d: d <= 30); near = dict(number=e[0]['number'], acres=e[0]['acres'], miles=jsround(e[0]['d']), direction=e[0]['dir'])
    g = call('describe_ground', dict(lat=N0[1], lng=N0[0])); check('describe_ground where no stand is: the nearest stand, how far and which way', g['ok'] and g['stand'] is None and g['nearest_stand'] == near and near['number'] == 12001000060 and near['direction'] == 'S' and near['miles'] == 0.8, [g, near])
    r = call('go_to', dict(lat=N0[1], lng=N0[0])); check('go_to a point off the stands: the nearest stand said', r['ok'] and r['nearest_stand'] == near and 'stand' not in r and 'no stand' in r['stand_note'], r)
    r = call('go_to', dict(lat=P1['lat'], lng=P1['lng'])); check('go_to a point on a stand: the stand said', r['ok'] and r['stand']['number'] == A1 and 'nearest_stand' not in r, r)

    # ---- the area, four ways
    r = call('set_area', dict(stands_at=[P1, P2])); a = r.get('area', {})
    check('set_area by points: two stands, one riparian, the acres and the age, read before the answer', r['ok'] and a['stands'] == 2 and a['drawn_areas'] == 0 and a['riparian_stands'] == 1 and a['acres_of_forest'] == 480 and a['stand_age_years']['least'] == 10 and a['stand_age_years']['most'] == 17 and a['stand_age_years']['mean'] in (13, 14) and 'on its own' in a['simulated'], r)
    check('set_area: the page shows the same area', pg.evaluate("[aoiStandIds.slice(), aoiOk, document.getElementById('patchBadge').textContent]") == [[A1, A2], True, '2 stands'] and 'will not be scheduled for cutting' in pg.text_content('#ripWarn'))
    r = call('set_area', dict(stand_numbers=[A3], add=True)); check('set_area by number, added', r['ok'] and r['area']['stands'] == 3, r)
    r = call('set_area', dict(stand_numbers=[12001999999])); check('set_area: a stand that is not there is refused, the area stays', r['ok'] is False and 'There is no stand 12001999999 in the stand map' in r['error'] and pg.evaluate("aoiStandIds.length") == 3, r)
    r = call('set_area', dict(stands_at=[dict(lat=31.5, lng=-82.0)])); check('set_area: a point without a stand is refused with the ground there, the area stays', r['ok'] is False and 'No stand of the stand map shown covers the point 31.5, -82' in r['error'] and 'The ground there: converted: road' in r['error'] and pg.evaluate("aoiStandIds.length") == 3, r)
    r = call('set_area', dict(bbox=dict(west=-82.4, south=30.0, east=-82.376, north=30.032), **{'as': 'stands'})); check('set_area: the stands inside a box (a whole made county)', r['ok'] and r['area']['stands'] == 48 and '48 stands added' in r['note'], r)
    r = call('set_area', dict(bbox=dict(west=-82.3, south=30.5, east=-82.2, north=30.6), **{'as': 'stands'})); check('set_area: a box without stands is refused, the area stays', r['ok'] is False and 'No stand of this stand map has its centre inside the shape given' in r['error'] and pg.evaluate("aoiStandIds.length") == 48, r)
    r = call('set_area', dict(polygon=dict(type='Polygon', coordinates=[[[-82.49, 30.0], [-82.48, 30.0], [-82.48, 30.01], [-82.49, 30.01]]]))); check('set_area: a shape as a drawn area (its ring closed here)', r['ok'] and r['area']['stands'] == 0 and r['area']['drawn_areas'] == 1 and r['area']['simulated'] == 'as one area' and pg.evaluate("aoiParts[0].coordinates[0].length") == 5, r)
    r = call('set_area', dict(polygon=dict(type='Polygon', coordinates=[[[30.0, -82.49], [30.0, -82.48], [30.01, -82.48]]]))); check('set_area: latitude and longitude the wrong way round is refused, saying the order', r['ok'] is False and 'longitude first, then latitude' in r['error'] and pg.evaluate("aoiParts.length") == 1, r)
    r = call('set_area', dict(bbox=dict(west=1, south=1, east=2, north=2), stand_numbers=[A1])); check('set_area: two ways at once is refused', r['ok'] is False and 'Give one of' in r['error'], r)
    v = call('summarize_area'); check('summarize_area: acres, basal area per acre, the leading species with names', v['ok'] and v['acres_of_forest'] == 480 and v['basal_area_ft2_ac'] == 83.3 and v['species'][0] == dict(code='PITA', name='Loblolly pine', basal_area_ft2_ac=0.08, share_pct=67), v)
    v = call('summarize_area', dict(detail=True)); check('summarize_area in detail: by species and diameter class', v['basal_area_by_species_and_diameter'] == [dict(code='PITA', diameter_from_in=6, ft2_ac=0.08), dict(code='QUAL', diameter_from_in=10, ft2_ac=0.04)], v)
    r = call('clear_area'); check('clear_area', r == dict(ok=True, area=dict(chosen=False)) and pg.evaluate("aoiParts.length") == 0, r)
    v = call('summarize_area'); check('summarize_area without an area is refused', v['ok'] is False and 'No area is chosen' in v['error'], v)
    e, _ = want(Q, lambda s, d: d <= 2 and s['rip']); fnd = dict(lat=Q[1], lng=Q[0], within_miles=2, riparian=True, limit=3); r = call('set_area', dict(find=fnd))
    check('set_area with "find": the stands found are the area, how many fitted said', r['ok'] and r['area']['stands'] == 3 and r['area']['riparian_stands'] == 3 and pg.evaluate("aoiStandIds.slice()") == [s['number'] for s in e[:3]] and r['note'] == f'{len(e)} stands fit; the 3 nearest were taken.', r)
    r = call('set_area', dict(find=fnd, add=True)); check('set_area with "find", added: the next ones, not those in the area already', r['ok'] and pg.evaluate("aoiStandIds.slice()") == [s['number'] for s in e[:6]], r)
    r = call('go_to', dict(area=True)); check('go_to the area: the map fits it', r['ok'] and pg.evaluate("(b => aoiParts.every(g => g.coordinates[0].every(p => b.contains(p))))(map.getBounds())"), r)
    r = call('set_area', dict(find=dict(lat=30.5, lng=-82.3))); check('set_area with "find" and nothing found is refused, saying how to find more; the area stays', r['ok'] is False and '"within_miles"' in r['error'] and pg.evaluate("aoiStandIds.length") == 6, r)
    call('clear_area')

    # ---- source and engine
    call('set_area', dict(stands_at=[P1, P2]))
    r = call('set_engine', dict(engine='Pan')); check('set_engine: a name that fits several is refused', r['ok'] is False and '"Pan" fits 6: ' in r['error'] and r['error'].endswith('Say which engine.'), r)
    r = call('set_engine', dict(engine='HBAD4P')); check('set_engine by a part of its name: the engine, its parameter set, its climate', r['ok'] and r['engine']['id'] == 'pan-hbad4p' and r['engine']['parameter_set'] and r['engine']['climate'].startswith('default') and pg.evaluate("document.getElementById('engine').value") == 'pan-hbad4p', r)
    r = call('set_engine', dict(climate=dict(co2=dict(mode='ssp245'), changes=[dict(var='tmean', kind='add', value=2, shape='ramp', start_year=2030, end_year=2080)]))); check('set_engine: a climate scenario', r['ok'] and 'SSP245' in r['engine']['climate'] and 'tmean +2 ramp 2030–2080' in r['engine']['climate'] and 'tmean +2' in pg.text_content('#climateSummary'), r)
    r = call('set_engine', dict(climate=dict(changes=[dict(var='tmean', kind='add', value=2, shape='ramp', start_year=2030, end_year=2020)]))); check('set_engine: a climate scenario that cannot be is refused in the page\'s words', r['ok'] is False and 'end year must be ≥ start' in r['error'], r)
    r = call('set_engine', dict(climate='default')); check('set_engine: the default climate again', r['ok'] and r['engine']['climate'].startswith('default'), r)
    r = call('set_engine', dict(engine='pan-biomass', climate='default')); check('set_engine: a climate for an engine that takes none is refused, naming those that do', r['ok'] is False and 'takes no climate scenario' in r['error'] and 'PnET' in r['error'], r)
    r = call('set_source', dict(source='stand statistics')); check('set_source by a part of its name: the area is read again', r['ok'] and r['source']['id'] == 'aes-mock' and r['area']['acres_of_forest'] == 480 and pg.evaluate("[dataSource, aoiOk]") == ['aes-mock', True], r)
    r = call('set_source', dict(source='nowhere')); check('set_source: a source that is not there is refused with those there are', r['ok'] is False and 'There is no vegetation source "nowhere"' in r['error'] and 'mock source' in r['error'], r)
    call('set_source', dict(source='mock'))

    # ---- the plan
    r = call('plan_from_template', dict(template='thin', at=2, leave_basal_area=60, periods=6)); check('plan_from_template: a thinning', r['ok'] and r['periods'] == 6 and r['actions'] == ['1. Cut at +20 yr: leave 60 ft²/ac of basal area, from below'] and r['ready_to_run'] is True and pg.evaluate("[plan.actions.length, document.getElementById('pCycles').value, document.querySelectorAll('#actions .act').length]") == [1, '6', 1], r)
    gp = call('get_plan'); check('get_plan: the plan whole', gp['plan']['periods'] == 6 and gp['plan']['years_per_period'] == 10 and gp['plan']['actions'][0]['removal'] == dict(type='residual_ba', value=60, direction='below'), gp)
    r = call('set_action_field', dict(number=1, field='removal.value', value=70)); check('set_action_field', r == dict(ok=True, action='1. Cut at +20 yr: leave 70 ft²/ac of basal area, from below', ready_to_run=True), r)
    r = call('set_action_field', dict(number=1, field='selection.species', value='PITA, QUAL')); check('set_action_field: the species as the page keeps them', r['ok'] and '(PITA,QUAL)' in r['action'] and pg.evaluate("document.querySelector('#actions .act details.spdd').dataset.v") == 'PITA,QUAL', r)
    r = call('set_action_field', dict(number=1, field='removal.amount', value=1)); check('set_action_field: a field that is not there is refused with the fields there are', r['ok'] is False and 'has no "removal.amount"' in r['error'] and 'removal.value' in r['error'] and 'stands.area_pct' in r['error'], r)
    r = call('set_action_field', dict(number=1, field='cycle', value='soon')); check('set_action_field: a value of the wrong kind is refused', r == dict(ok=False, error='"cycle" takes a number.'), r)
    r = call('set_action_field', dict(number=1, field='plant_after.tpa', value=500)); check('set_action_field: planting after a cut that plants nothing is refused, saying how', r['ok'] is False and 'set the field "plant_after" first' in r['error'], r)
    r = call('set_action_field', dict(number=1, field='plant_after', value=dict(species='PITA'))); check('set_action_field: planting after, its missing parts filled', r['ok'] and 'then plant 600/ac of PITA' in r['action'], r)
    r = call('set_action_field', dict(number=1, field='plant_after', value=None)); check('set_action_field: planting after taken away again', r['ok'] and 'then plant' not in r['action'], r)
    r = call('set_action_field', dict(number=1, field='cycle', value=9)); check('set_action_field: a value the plan cannot run with is set and said', r['ok'] and r['ready_to_run'] is False and '"at" must be a whole period from 0 to 5' in r['stops_a_run'], r)
    r = call('set_action_field', dict(number=0, field='periods', value=12)); check('set_action_field on the plan itself: the periods', r['ok'] and r['periods'] == 12 and r['ready_to_run'] is True, r)
    r = call('add_action', dict(preset='clearcut', fields={'cycle': 3, 'plant_after.tpa': 450})); check('add_action: a preset with fields set', r['ok'] and r['number'] == 2 and r['action'].startswith('2. Clearcut at +30 yr: all trees') and 'then plant 450/ac' in r['action'], r)
    r = call('add_action', dict(preset='plant', fields={'nothing': 1})); check('add_action: a wrong field leaves the plan as it was', r['ok'] is False and pg.evaluate("plan.actions.length") == 2, r)
    r = call('add_action', dict(preset='cut_as_usual')); r2 = call('add_action', dict(preset='cut_as_usual')); check('add_action: Cut as usual once', r['ok'] and r['number'] == 3 and r2['ok'] is False and 'one Cut as usual' in r2['error'], [r, r2])
    r = call('remove_action', dict(number=3)); check('remove_action', r['ok'] and len(r['actions']) == 2, r)
    r = call('remove_action', dict(number=7)); check('remove_action: a number that is not there', r['ok'] is False and 'There is no action 7: the plan holds 2' in r['error'], r)
    r = call('set_plan', dict(plan=dict(name='share', periods=5, actions=[dict(kind='harvest', cycle=1, removal=dict(type='percent_biomass', value=40))]))); check('set_plan: an action with parts left out takes the page\'s starting values', r['ok'] and r['actions'] == ['1. Cut at +10 yr: take 40 % of the biomass, from below'] and r['ready_to_run'] is True and pg.evaluate("plan.actions[0].selection.species") == 'all', r)
    r = call('set_plan', dict(plan=dict(actions=[dict(kind='burn')]))); check('set_plan: a kind that is not there is refused, the plan stays', r['ok'] is False and 'Action 1: "kind" must be' in r['error'] and pg.evaluate("plan.name") == 'share', r)
    r = call('set_plan', dict(plan=dict(periods=99, actions=[]))); check('set_plan: too many periods is refused', r['ok'] is False and '"periods" must be a whole number from 1 to 40' in r['error'], r)
    call('set_engine', dict(engine='fvs')); r = call('check_plan'); check('check_plan: what the engine chosen cannot do, in the page\'s words', r['ok'] and r['ready_to_run'] is False and 'FVSjl cannot take a share of the biomass' in r['stops_a_run'], r)
    r = call('run_scenario'); check('run_scenario: a plan that cannot run is refused with the same words', r['ok'] is False and 'FVSjl cannot take a share of the biomass' in r['error'] and len(sims()) == 0, r)
    o = call('list_options', dict(what=['plan', 'species', 'climate'])); check('list_options: the form of a plan, the species with names, the form of a climate', o['ok'] and o['plan']['actions']['cut']['kind'] == 'harvest' and 'residual_ba' in o['plan']['fields']['removal.type'] and o['climate']['form']['baseline']['mode'] == 'forecast' and 'species' in o, list(o))

    # ---- a run, waited for
    call('set_engine', dict(engine='pan-hbad4p')); o = call('list_options', dict(what=['species'], filter='pine'))
    check('list_options: the species of the engine chosen, narrowed by a name', [x['code'] for x in o['species']] and all('pine' in x['name'] for x in o['species']) and dict(code='PITA', name='loblolly pine') in o['species'], o)
    t0 = time.time(); r = call('run_scenario', dict(name='Share 40')); dt = time.time() - t0; m = r.get('measures', {})
    check('run_scenario: answers when the run is done, with the short result', r['ok'] and dt > 2 and r['scenario'] == 'Share 40' and r['engine'].startswith('Pan · HBAD4P') and r['plan'] == 'Cut at +10 yr: take 40 % of the biomass, from below' and r['stands'] == 2 and r['years'] == 50 and set(m) == {'ba_ac', 'carbon_total', 'carbon_live_ag', 'volume', 'removed_volume'}, [round(dt, 1), r])
    check('run_scenario: start, end, change and peak; removed volume as a total; no series unless asked', m['ba_ac']['start'] > 0 and round(m['ba_ac']['end'] - m['ba_ac']['start'], 1) == m['ba_ac']['change'] and m['ba_ac']['peak']['value'] >= m['ba_ac']['end'] and m['removed_volume']['total'] > 0 and m['removed_volume']['most']['at_year'] == 10 and 'values' not in m['ba_ac'] and 'species' not in r and r['more_notes'] >= 1, m)
    check('run_scenario: the request the page sent holds the plan and the riparian stand', len(sims()) == 1 and sims()[0]['engine'] == 'pan-hbad4p' and sims()[0]['plan']['actions'][0]['removal']['value'] == 40 and [st.get('riparian') for st in sims()[0]['stands']] == [None, True], sims()[-1:] and sims()[-1]['plan'])
    check('run_scenario: the page shows the scenario', pg.evaluate("[scenarios.length, activeIdx, document.querySelector('#scenarioChips .chip.on').textContent.includes('Share 40'), !!lastSim]") == [1, 0, True, True])
    r = call('run_scenario', dict(name='Share 40')); check('run_scenario: a name taken is refused', r['ok'] is False and 'is called "Share 40" already' in r['error'], r)
    g = call('get_results', dict(measures=['ba_ac'], include=['series', 'species', 'notes']))
    check('get_results on request: the series, the species at the start and the end, the notes', g['ok'] and list(g['measures']) == ['ba_ac'] and len(g['measures']['ba_ac']['values']) == 6 and g['at_years'] == [0, 10, 20, 30, 40, 50] and g['species']['at_start'][0]['code'] == 'PITA' and g['species']['at_end'][0]['share_pct'] > 40 and len(g['notes']['how_this_run_was_made']) >= 1 and 'more_notes' not in g, g)
    g = call('get_results', dict(scenario='nothing')); check('get_results: a scenario that is not there', g['ok'] is False and 'There is no scenario "nothing"' in g['error'] and 'Share 40' in g['error'], g)

    # ---- a run not waited for
    call('plan_from_template', dict(template='grow_only', periods=5)); r = call('run_scenario', dict(name='Grow', wait=False)); st = call('run_status'); blocked = call('set_plan', dict(plan=dict(actions=[]))); look = call('reset_view')
    check('run_scenario without waiting: started at once; run_status says it is running', r['ok'] and r['started'] is True and st['running'] is True and 'now' in st, [r, st])
    check('while a run is under way: a change is refused, the map still answers', blocked == dict(ok=False, error='A run is under way: wait for it (run_status says how far it is).') and look['ok'], [blocked, look])
    pg.wait_for_function("!running", timeout=60000); time.sleep(0.3); st = call('run_status')
    check('run_status after the run: how it ended and the scenarios', st['running'] is False and st['last_run'] == dict(ok=True, name='Grow') and [x['name'] for x in st['scenarios']] == ['Share 40', 'Grow'] and st['scenarios'][1].get('active') is True, st)
    c = call('compare_scenarios'); cs = c.get('scenarios', [])
    check('compare_scenarios: side by side at the last year, the differences from the first', c['ok'] and [x['name'] for x in cs] == ['Share 40', 'Grow'] and 'vs_first_ba_ac' not in cs[0] and cs[1]['vs_first_ba_ac'] == round(cs[1]['basal_area_ft2_ac'] - cs[0]['basal_area_ft2_ac'], 1) and cs[1]['removed_volume_ft3'] == 0 and cs[0]['removed_volume_ft3'] > 0, c)
    r = call('select_scenario', dict(scenario=1)); check('select_scenario: its plan is the plan again', r['ok'] and r['scenarios'][0].get('active') is True and r['plan']['actions'] == ['1. Cut at +10 yr: take 40 % of the biomass, from below'], r)
    r = call('run_scenario', dict(replace=True, measures=['volume'])); check('run_scenario with replace: the active scenario again, in its place', r['ok'] and r['scenario'] == 'Share 40' and list(r['measures']) == ['volume'] and pg.evaluate("scenarios.length") == 2, r)
    r = call('delete_scenario', dict(scenario='Grow')); check('delete_scenario', r['ok'] and [x['name'] for x in r['scenarios']] == ['Share 40'], r)

    # ---- the composites
    n0 = len(sims()); r = call('what_if', dict(area=dict(stand_numbers=[A1, A3]), engine='Biomass', template=dict(template='clearcut_replant', at=2, plant_species='PITA', periods=6), name='Clearcut', measures=['carbon_total', 'removed_volume']))
    check('what_if: the area, the engine, the plan and the run in one call', r['ok'] and r['scenario'] == 'Clearcut' and r['engine'] == 'Pan · Biomass Succession' and r['stands'] == 2 and r['plan'].startswith('Clearcut at +20 yr: all trees; then plant 600/ac of PITA') and set(r['measures']) == {'carbon_total', 'removed_volume'} and len(sims()) == n0 + 1 and [st['id'] for st in sims()[-1]['stands']] == [A1, A3] and sims()[-1]['engine'] == 'pan-biomass', r)
    r = call('what_if', dict(area=dict(stand_numbers=[12001999999]), template=dict(template='grow_only'))); check('what_if: refused at a step, the step named, nothing run', r['ok'] is False and r['step'] == 'set_area' and 'no stand 12001999999' in r['error'] and len(sims()) == n0 + 1, r)
    r = call('compare_plans', dict(plans=[dict(name='Leave it', template=dict(template='grow_only', periods=4)), dict(name='Thin', template=dict(template='thin', leave_basal_area=50)), dict(name='Take half', plan=dict(actions=[dict(kind='harvest', removal=dict(type='percent_biomass', value=50))]))]))
    cs = r.get('scenarios', []); check('compare_plans: three plans run one after the other, side by side', r['ok'] and r['ran'] == ['Leave it', 'Thin', 'Take half'] and [x['name'] for x in cs] == ['Clearcut', 'Leave it', 'Thin', 'Take half'] and len(sims()) == n0 + 4 and cs[3]['plan'].startswith('Cut at +10 yr: take 50 %') and all(x['at_year'] == 40 for x in cs[1:]), r)
    r = call('compare_plans', dict(plans=[dict(name='One', template=dict(template='grow_only')), dict(name='Two', plan=dict(actions=[dict(kind='harvest', cycle=77)]))]))
    check('compare_plans: a plan that cannot run stops it, saying which plan and which were run', r['ok'] is False and r['error'].startswith('Plan "Two": ') and '"at" must be a whole period' in r['error'] and r['plans_run'] == ['One'], r)
    r = call('set_up', dict(source='ae-mock', engine='PnET', area=dict(stands_at=[P1]))); check('set_up: the source, the engine and the area in one call', r['ok'] and r['source']['id'] == 'ae-mock' and r['engine']['id'] == 'pan-pnet' and r['area']['stands'] == 1 and pg.evaluate("scenarios.length") == 0, r)
    r = call('do', dict(commands=[dict(name='plan_from_template', args=dict(template='partial_cut', take_percent=25)), dict(name='check_plan'), dict(name='set_action_field', args=dict(number=4, field='cycle', value=1)), dict(name='run_scenario')]))
    check('do: commands in order, stopped at the first one refused, the rest not run', r['ok'] and [d['command'] for d in r['done']] == ['plan_from_template', 'check_plan'] and r['done'][1]['ready_to_run'] is True and r['stopped_at'] == 3 and r['command'] == 'set_action_field' and 'There is no action 4' in r['error'] and r['not_run'] == 1 and pg.evaluate("scenarios.length") == 0, r)
    r = call('do', dict(commands=[dict(name='do', args=dict(commands=[]))])); check('do: not inside another', r['ok'] and r['stopped_at'] == 1 and 'does not hold another' in r['error'], r)
    call('run_scenario', dict(name='Quarter')); sn = call('snapshot')
    check('snapshot: the state, the plan whole, the area\'s vegetation and the active result', sn['ok'] and sn['plan_whole']['actions'][0]['removal']['value'] == 25 and sn['area_vegetation']['basal_area_ft2_ac'] > 0 and sn['active_result']['scenario'] == 'Quarter' and sn['engine']['id'] == 'pan-pnet', list(sn))

    # ---- the map's display
    r = call('set_map_display', dict(background='s2_2022', layers=dict(stands=False, vegetation=True, converted_ground=True), result_period=2)); d = r.get('display', {})
    check('set_map_display: the background, layers, the period of the result', r['ok'] and d['background']['id'] == 's2_2022' and d['layers']['stands'] is False and d['layers']['vegetation'] is True and d['layers']['converted_ground'] is True and d['result_period'] == 2, r)
    check('set_map_display: the page shows it', pg.evaluate("[document.getElementById('basemap').value, document.getElementById('stOn').checked, !!map.getLayer('stands-fill'), !!map.getLayer('treemap'), !!map.getLayer('convland'), +document.getElementById('simSlider').value]") == ['s2_2022', False, False, True, True, 2], pg.evaluate("[document.getElementById('basemap').value, document.getElementById('stOn').checked, !!map.getLayer('stands-fill'), map.getLayoutProperty('treemap', 'visibility'), map.getStyle().layers.map(l => l.id)]"))
    r = call('set_map_display', dict(background='the moon')); check('set_map_display: a background that is not there', r['ok'] is False and 'There is no background "the moon"' in r['error'], r)
    r = call('set_map_display', dict(result_period=40)); check('set_map_display: a period the result does not hold', r['ok'] is False and 'periods 0 (now) to' in r['error'], r)
    pg.evaluate("map.jumpTo({ bearing: 40, pitch: 50 })"); r = call('reset_view'); check('reset_view: north up, straight down', r['ok'] and r['bearing'] == 0 and r['pitch'] == 0, r)
    r = call('look_at', dict(county='12001', background='satellite', layers=dict(stands=True))); check('look_at: a place and what the map shows in one call', r['ok'] and r['shown']['county'] == 'Made 12001 County, FL' and r['display']['background']['id'] == 'satellite' and r['display']['layers']['stands'] is True, r)
    r = call('look_at', dict(stand=A3, zoom_by=-1, background='satellite')); check("look_at: a stand and a zoom step go to go_to, the background to the display", r['ok'] and r['display']['background']['id'] == 'satellite' and r['map']['zoom'] <= 16.05 and r['stand']['number'] == A3, r)

    # ---- many at once: one after the other, none lost
    rs = pg.evaluate("Promise.all([FECommands.call('plan_from_template', { template: 'thin', leave_basal_area: 55 }), FECommands.call('set_action_field', { number: 1, field: 'removal.value', value: 45 }), FECommands.call('get_plan')])")
    check('commands sent together run one after the other', rs[0]['ok'] and rs[1]['ok'] and 'leave 45' in rs[1]['action'] and pg.evaluate("plan.actions[0].removal.value") == 45, rs[1])
    e, _ = want(Q, lambda s, d: d <= 0.5); n0 = len(sims()); r = call('what_if', dict(area=dict(find=dict(lat=Q[1], lng=Q[0], within_miles=0.5, limit=4)), template=dict(template='grow_only', periods=2), name='Found'))
    check('what_if with the area found: the stands found are run', r['ok'] and r['stands'] == 4 and len(sims()) == n0 + 1 and [st['id'] for st in sims()[-1]['stands']] == [s['number'] for s in e[:4]], r)
    check('no error on the page', not errors, errors[:3])
    check('nothing of the page went outside but map pictures', all(re.search(r'arcgisonline|eox\.at|arcgis\.com|nationalmap|openstreetmap', u) for u in OUTSIDE), sorted(set(OUTSIDE))[:5])
    b.close()
sys.exit(0 if ok else 1)
