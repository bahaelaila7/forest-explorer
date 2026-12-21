#!/usr/bin/env python3
"""The downloadable report (public/report.js, report_text.js) made in headless Chromium from three scenarios and from one: public/ from disk, the
API from public/mock_pan.js (?mock=1; every /api/ request of the page is refused here, so the mock answers), /countystands/* from the made counties
of test/data/stand_tiles, every address outside this page answered with a grey tile. NO server is started.

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_report.py OUT
  (from the repo root; the paths absolute; OUT: the folder for the pictures and PDFs, made if missing)

Checks (PASS / FAIL lines, exit code 1 on any FAIL): the sections in their order; the sentences and the figures against the scenarios' results
(worked out here); every scenario named; the notes not done as asked, in the report's words (no "details"); a pooled species key named; the
species colours on white; the plans' time lines; the charts; no error and no request of the report's own. Then, for review, a picture of the report on screen (1100 px wide) and its PDF on Letter and on A4, with a check that under print no chart,
card or table row is taller than a page or free to be cut, that no heading is left at a page's foot, that the ends table is on one page,
and that a numbers table of up to 16 rows is whole. The same for a one-scenario report."""
import sys, os, json, re, time, math, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); PUBLIC = os.path.join(ROOT, 'public'); DATA = os.path.join(HERE, 'data', 'stand_tiles')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.getcwd(), 'report_out'); os.makedirs(OUT, exist_ok=True)
BASE = 'http://fe.test'; ok = True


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
    if not url.startswith(BASE): return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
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


# ---- the report's words, worked out here from the results (the rules of report_text.js, written again)
num = lambda x, d=0: f'{math.floor(abs(x) * 10 ** d + 0.5) / 10 ** d * (1 if x >= 0 else -1):,.{d}f}'
rel = lambda v, b: (v - b) / abs(b) if b else None
pct = lambda r: math.floor(abs(r) * 100 + 0.5)
change = lambda r: '' if r is None else 'about the same' if abs(r) < 0.02 else ('+' if r > 0 else '−') + f'{pct(r)} %'
than = lambda r: 'about the same as' if abs(r) < 0.02 else f'{pct(r)} % ' + ('more' if r > 0 else 'less') + ' than'
M = dict(carbon=('carbon_total', 't', 0, 'carbon'), volume=('volume', 'ft³', 0, 'standing volume'), ba=('ba_ac', 'ft²/ac', 1, 'basal area'))


def figures(sc):
    out = []
    for s in sc:
        c = s['result']['cycles']; r = s['result']; x = dict(name=s['name'], years=c[-1]['elapsed'], acres=r['sim_acres'] if r.get('sim_acres') is not None else r['acres'], removed=sum(y['removed_volume'] or 0 for y in c))
        for k, (key, *_rest) in M.items(): x[k] = dict(today=c[0][key], end=c[-1][key], change=rel(c[-1][key], c[0][key]))
        out.append(x)
    return out


def glance(sc):
    f = figures(sc); q = lambda n: f'“{n}”'; said = []
    if len(f) == 1:
        x = f[0]; key, unit, d, word = M['carbon']; r = x['carbon']['change']
        said.append(f"Over {x['years']} years under {q(x['name'])}, " + (f"{word} stays about the same: {num(x['carbon']['today'], d)} {unit} today, {num(x['carbon']['end'], d)} {unit} at the end." if abs(r) < 0.02 else f"{word} goes from {num(x['carbon']['today'])} to {num(x['carbon']['end'])} {unit} ({change(r)})."))
        key, unit, d, word = M['volume']; r = x['volume']['change']
        said.append(f"Standing volume stays about the same: {num(x['volume']['today'])} {unit} today, {num(x['volume']['end'])} {unit} at the end." if abs(r) < 0.02 else f"Standing volume goes from {num(x['volume']['today'])} to {num(x['volume']['end'])} {unit} ({change(r)}).")
        said.append(f"It removes {num(x['removed'])} ft³ of wood in all." if x['removed'] > 0 else f"{q(x['name'])} removes no wood.")
    else:
        for k in ('carbon', 'volume'):
            key, unit, d, word = M[k]; v = [x[k]['end'] for x in f]; W = word[0].upper() + word[1:]
            H = max(range(len(v)), key=lambda i: (v[i], -i)); L = min(range(len(v)), key=lambda i: (v[i], i))
            low = f"lowest under {q(f[L]['name'])}, {than(rel(v[L], v[0]))} {q(f[0]['name'])}"
            said.append(f"{W} ends highest under {q(f[0]['name'])}: {num(v[0], d)} {unit}; {low}." if H == 0 else f"{W} ends highest under {q(f[H]['name'])}: {num(v[H], d)} {unit}, {than(rel(v[H], v[0]))} {q(f[0]['name'])}" + (f'; {low}' if L not in (0, H) else ', the lowest' if L == 0 and len(f) > 2 else '') + '.')
        years = sorted({x['years'] for x in f})
        if len(years) > 1: said.append(f"The runs end in different years ({', '.join('+' + num(y) + ' yr' for y in years)}): each is read at its own end.")
        by = sorted([i for i, x in enumerate(f) if x['removed'] > 0], key=lambda i: -f[i]['removed']); none = [x['name'] for x in f if not x['removed'] > 0]
        rest = '' if not none else f"; {' and '.join(q(n) for n in none)} {'removes' if len(none) == 1 else 'remove'} none" if len(none) <= 2 else f'; {len(none)} others remove none'
        said.append('None of the scenarios removes any wood.' if not by else f"Only {q(f[by[0]]['name'])} removes wood: {num(f[by[0]]['removed'])} ft³ in all{rest}." if len(by) == 1
                    else f"{q(f[by[0]]['name'])} removes the most wood: {num(f[by[0]]['removed'])} ft³ in all; next {q(f[by[1]]['name'])} with {num(f[by[1]]['removed'])} ft³{rest}.")
    p = [len(s['problems']) for s in sc]; total = sum(p); runs = sum(1 for x in p if x)
    if total: said.append(f"The run has {total} note{'s' if total != 1 else ''} on what was not done as asked: see “Not done as asked” below." if len(f) == 1
                          else f"{q(f[[i for i, x in enumerate(p) if x][0]]['name'])} has {total} note{'s' if total != 1 else ''} on what was not done as asked: see “Not done as asked” below." if runs == 1
                          else f"{'All ' + str(runs) if runs == len(f) else str(runs) + ' of the ' + str(len(f))} runs have notes on what was not done as asked ({total} in all): see “Not done as asked” below.")
    return said


def said_note(t, nstands):                                          # the page's "(the first of them shown; all in the details)": the report has no details
    m = re.fullmatch(r'In ([\d,]+) stands \(the first of them shown; all in the details\): (.+)', t, re.S)
    return t if not m else (m[2][0].upper() + m[2][1:]) if int(m[1].replace(',', '')) == nstands else f'In {m[1]} stands: {m[2]}'


# ---- under print: the report laid out in columns of the page's printable size (Chromium breaks columns as it breaks pages: break-inside and
# break-after are kept), then every chart, card, figure row and table row looked at: in one piece, on one page; no heading apart from what follows it
PRINT_CHECK = """([W, H]) => {
  const box = document.createElement('div'); box.style.cssText = `column-width:${W}px;column-gap:0;column-fill:auto;height:${H}px;width:${W}px`;
  while (document.body.firstChild) box.appendChild(document.body.firstChild); document.body.appendChild(box);
  const x0 = box.getBoundingClientRect().left, pageOf = r => Math.floor((r.left - x0 + 1) / W), name = e => (e.id || e.className || e.tagName) + ' «' + e.textContent.trim().slice(0, 40) + '»';
  const atoms = [...box.querySelectorAll('figure.chart:not(.small), .card, .srow, tr, #map .stills figure, .note li, #harvest .block, #harvest table')].filter(e => e.getClientRects().length);
  const cut = atoms.filter(e => { const r = [...e.getClientRects()]; return r.length > 1 && new Set(r.map(pageOf)).size > 1; }).map(name);
  const heads = [...box.querySelectorAll('h2, h3')].filter(h => h.nextElementSibling && h.nextElementSibling.getClientRects().length)
    .filter(h => pageOf(h.getClientRects()[0]) !== pageOf(h.nextElementSibling.getClientRects()[0])).map(name);
  const dark = [...box.querySelectorAll('*')].filter(e => { const m = getComputedStyle(e).backgroundColor.match(/[\\d.]+/g); if (!m || (m.length > 3 && +m[3] === 0)) return false;
    const [r, g, b] = m.map(Number), rc = e.getBoundingClientRect(); return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 140 && rc.width * rc.height > 400; }).map(name);
  const pagesOf = e => new Set([...e.getClientRects()].map(pageOf));
  const ends = document.getElementById('ends') ? pagesOf(document.getElementById('ends')).size : 0;
  const tables = [...box.querySelectorAll('#method table.numbers')].map(t => { const per = {}; [...t.querySelectorAll('tbody tr')].forEach(r => { const k = pageOf(r.getClientRects()[0]); per[k] = (per[k] || 0) + 1; });
    return { rows: t.querySelectorAll('tbody tr').length, pages: Object.values(per) }; });
  const foot = document.querySelector('footer'), footPage = foot ? pageOf(foot.getClientRects()[0]) : -1;
  const rowsWithFoot = [...box.querySelectorAll('#method table.numbers tbody tr')].filter(r => pageOf(r.getClientRects()[0]) === footPage).length;
  const glance = document.querySelector('#glance h2'), stills = [...box.querySelectorAll('#map .stills figure')];
  return { atoms: atoms.length, cut, heads, dark, pages: Math.round(box.scrollWidth / W), ends, tables, rowsWithFoot, glancePage: glance ? pageOf(glance.getClientRects()[0]) : -1,
           stills: stills.map(f => f.querySelector('figcaption').textContent), stillRows: new Set(stills.map(f => Math.round(f.getBoundingClientRect().top))).size, stillPages: [...new Set(stills.map(f => pageOf(f.getClientRects()[0])))],
           shown: ['#bar', '#printBtn', '.figs .live', '.m', '.mov', '#methodBody', '.paper', '.figs .static'].map(q => { const e = document.querySelector(q); return [q, e ? getComputedStyle(e).display : null]; }) };
}"""
PAPER = {'Letter': (8.5, 11.0), 'A4': (8.27, 11.69)}; MARGIN = (0.6, 0.55)        # the report's @page margins: 0.55 in top and bottom, 0.6 in left and right
pdf_pages = lambda path: len(re.findall(rb'/Type\s*/Page[^s]', open(path, 'rb').read()))


def at_year(s, y):                                                  # the index of the last period of a run up to year y (None: the end)
    xs = [c['elapsed'] for c in s['result']['cycles']]
    return len(xs) - 1 if y is None else max(i for i, x in enumerate(xs) if x <= y)


def screen(pg, stem, scen):
    """the screen view: the bar, the scenario highlight, the year the map shows (charts, structure, figures), the views, the folded methods"""
    one = len(scen) == 1; f0 = scen[0]
    bar = pg.evaluate("(() => { const b = document.getElementById('bar'), p = document.getElementById('printBtn'); return { pos: getComputedStyle(b).position, links: [...b.querySelectorAll('.toc a')].map(a => a.getAttribute('href')), ids: [...document.querySelectorAll('body > section')].map(s => '#' + s.id), print: p && p.offsetParent !== null ? [p.textContent, p.title] : null }; })()")
    pg.evaluate("document.getElementById('overtime').scrollIntoView()"); time.sleep(0.4)
    top = pg.evaluate("Math.round(document.getElementById('bar').getBoundingClientRect().top)")
    pg.evaluate("document.getElementById('ends').scrollIntoView()"); time.sleep(0.5)
    cur = pg.evaluate("(document.querySelector('#bar .toc a[aria-current]') || {}).hash || ''")
    check(f'{stem}: a bar that stays at the top: a link to every section (the one in view marked), and a Print button', bar['pos'] == 'sticky' and top == 0 and bar['links'] == bar['ids'] and cur == '#ends' and bar['print'] == ['Print', 'Print, or save as PDF'], [bar, top, cur])
    if not one:
        pg.hover('.chip[data-chip="1"]'); time.sleep(0.3)
        lit = pg.evaluate("[...document.querySelectorAll('#ends tbody tr')].map(r => [r.classList.contains('on'), +getComputedStyle(r).opacity])")
        lines = pg.evaluate("[...document.querySelectorAll('#overtime .m[data-k~=\"val-tot\"] svg .ser')].slice(0, " + str(len(scen)) + ").map(g => [g.dataset.s, +getComputedStyle(g).opacity])")
        pg.click('.chip[data-chip="1"]'); pg.mouse.move(5, 600); time.sleep(0.3)
        pinned = pg.evaluate("[document.body.classList.contains('pinned'), document.querySelector('.chip[data-chip=\"1\"]').getAttribute('aria-pressed'), [...document.querySelectorAll('#glance .figrow')].map(r => r.classList.contains('on'))]")
        pg.keyboard.press('Escape'); time.sleep(0.2)
        free = pg.evaluate("[document.body.classList.contains('hl'), document.querySelectorAll('[data-s].on').length]")
        check(f'{stem}: pointing at a scenario\'s chip lights it in every chart and table and dims the others; a click keeps it; Escape lets go',
              [x[0] for x in lit] == [i == 1 for i in range(len(scen))] and all((o > 0.9) == (i == 1) for i, (_, o) in enumerate(lit)) and [o > 0.9 for _, o in lines] == [i == 1 for i in range(len(scen))]
              and pinned == [True, 'true', [i == 1 for i in range(len(scen))]] and free == [False, 0], [lit, lines, pinned, free])
    # the year: the map's slider set to a period in the middle
    years = sorted({c['elapsed'] for s in scen for c in s['result']['cycles']}); Y = years[len(years) // 2]
    pg.evaluate("i => { const r = document.getElementById('plPos'); r.value = i; r.dispatchEvent(new Event('input')); }", years.index(Y)); time.sleep(0.3)
    got = pg.evaluate("""() => [...document.querySelectorAll('#overtime .m')].filter(m => m.offsetParent !== null).map(m => { const svg = m.querySelector('svg.live'), d = JSON.parse(svg.getAttribute('data-hover'));
      return { cap: m.querySelector('.cap').textContent, yr: d.yr, x: d.x, w: svg.querySelector('.cr') ? +svg.querySelector('.cr').getAttribute('width') : null, vbw: svg.viewBox.baseVal.width, dots: svg.querySelectorAll('.yd circle').length,
               yl: svg.querySelector('.yl').getAttribute('visibility'), later: svg.querySelectorAll('.bar.later').length, bars: svg.querySelectorAll('.bar[data-x]').length, ro: m.querySelector('.ro').textContent, v: d.s.map(s => s.v) }; })""")
    ok = len(got) == 5
    for c in got:
        if c['bars']: ok &= c['later'] == sum(1 for s in scen for y in s['result']['cycles'] if y['removed_volume'] > 0 and y['elapsed'] > Y) and c['yl'] == 'visible'
        else:
            i = c['yr'].index(Y); ok &= abs(c['w'] - (c['x'][i] + 5)) < 0.01 and c['yl'] == 'visible' and c['dots'] == len(scen) and ('+%d yr' % Y if Y else 'today') in c['ro']
    carbon = next(c for c in got if c['cap'].startswith('Total carbon'))
    ok &= [float(v[carbon['yr'].index(Y)].replace(',', '')) for v in carbon['v']] == [round(s['result']['cycles'][at_year(s, Y)]['carbon_total']) for s in scen]
    check(f'{stem}: the map\'s slider at +{Y} yr: every chart drawn up to that year, a dot and the value of each scenario there, later bars faint', ok, [(c['cap'], c['w'], c['dots'], c['ro'][:80]) for c in got])
    mov = pg.evaluate("[...document.querySelectorAll('#structure .mov')].map(m => [...m.querySelectorAll('figure.frame')].filter(f => !f.hidden).map(f => [+f.dataset.x, f.querySelector('figcaption').textContent]))")
    check(f'{stem}: the stand structure at +{Y} yr: one panel per scenario, that period', mov == [[[Y, '+%d yr' % Y]] for _ in scen], mov)
    live = pg.evaluate("[...document.querySelectorAll('#glance .figrow')].map(r => Object.fromEntries([...r.querySelectorAll('[data-fig]')].map(c => [c.dataset.fig, [...c.querySelector('.live').children].map(x => x.innerText.trim())])))")
    say = pg.evaluate("document.querySelector('#glance .figsay').textContent")
    good = say == 'At +%d yr' % Y and len(live) == len(scen)
    for s, g in zip(scen, live):
        c = s['result']['cycles']; i = at_year(s, Y); ac = s['result']['sim_acres'] if s['result'].get('sim_acres') is not None else s['result']['acres']; big = lambda n: f'{num(n / 1e6, 1)} million' if abs(n) >= 1e6 else num(n)
        good &= g['ba'][0] == f"{num(c[i]['ba_ac'], 1)} ft²/ac" and g['carbon'][0] == f"{big(c[i]['carbon_total'])} t" and g['volume'][0] == f"{big(c[i]['volume'])} ft³"
        ch = change(rel(c[i]['carbon_total'], c[0]['carbon_total'])); good &= g['carbon'][1] == (ch + ' from today' if ch != 'about the same' else 'about the same as today') and g['carbon'][2] == f"{num(c[i]['carbon_total'] / ac, 1)} t/ac"
        rem = sum(y['removed_volume'] for y in c[:i + 1]); good &= g['removed'][0] == (f"{big(rem)} ft³" if rem > 0 else 'none')
    check(f'{stem}: the figures at +{Y} yr: each scenario\'s value then, its change from today, per acre (from the results)', good, [say, live])
    # the views (at the end): per acre, then the difference from the first
    pg.click('.figwhen .toend'); time.sleep(0.2)
    back = pg.evaluate("[document.body.classList.contains('livefigs'), [...document.querySelectorAll('#overtime .m')].filter(m => m.offsetParent !== null).every(m => { const svg = m.querySelector('svg.live'); return svg.querySelector('.cr') ? +svg.querySelector('.cr').getAttribute('width') === svg.viewBox.baseVal.width : svg.querySelectorAll('.bar.later').length === 0; }), [...document.querySelectorAll('#structure .mov')].map(m => { const f = [...m.querySelectorAll('figure.frame')]; return !f[f.length - 1].hidden; }), document.querySelector('#plPos').value === document.querySelector('#plPos').max]")
    check(f'{stem}: back to the end: the figures as worked out for the report, the charts whole, the structure at the last period, the slider at its end', back == [False, True, [True] * len(scen), True], back)
    pg.click('[data-view="pa"]'); time.sleep(0.2)
    pa = pg.evaluate("[document.body.dataset.k, [...document.querySelectorAll('#overtime .m')].filter(m => m.offsetParent !== null).map(m => m.querySelector('.cap').textContent), [...document.querySelectorAll('#glance .figrow [data-fig=\"carbon\"] .live .v')].map(v => v.innerText.trim())]")
    acs = [s['result']['sim_acres'] if s['result'].get('sim_acres') is not None else s['result']['acres'] for s in scen]
    check(f'{stem}: "Per acre": every chart per acre, the figures per acre (from the results)', pa[0] == 'val-pa' and len(pa[1]) == 5 and all('/ac)' in c for c in pa[1])
          and pa[2] == [f"{num(s['result']['cycles'][-1]['carbon_total'] / a, 1)} t/ac" for s, a in zip(scen, acs)], pa)
    if not one:
        pg.click('[data-view="dif"]'); time.sleep(0.2)
        dif = pg.evaluate("[document.body.dataset.k, [...document.querySelectorAll('#overtime .m')].filter(m => m.offsetParent !== null).map(m => m.querySelector('.cap').textContent), [...document.querySelectorAll('#glance .figrow [data-fig=\"carbon\"] .live')].map(v => [v.querySelector('.v').innerText.trim(), v.querySelector('.d').innerText.trim()])]")
        e0 = f0['result']['cycles'][-1]['carbon_total'] / acs[0]; want = [[f"{num(e0, 1)} t/ac", 'the first: the others are read against it']]
        for s, a in zip(scen[1:], acs[1:]):
            e = s['result']['cycles'][-1]['carbon_total'] / a; d = e - e0; ch = change(rel(e, e0))
            want.append([('+' if d > 0 else '−' if d < 0 else '') + num(abs(d), 1) + ' t/ac', ch + f" vs “{f0['name']}”" if ch != 'about the same' else f"about the same as “{f0['name']}”"])
        check(f'{stem}: "Difference from the first": the charts read against “{f0["name"]}”, the figures the difference per acre (from the results)', dif[0] == 'dif-pa' and sum('difference from' in c for c in dif[1]) == 4 and dif[2] == want, dif)
        pg.click('[data-view="val"]')
    pg.click('[data-view="tot"]'); time.sleep(0.2)
    meth = pg.evaluate("[getComputedStyle(document.getElementById('methodBody')).display, document.querySelector('#method .fold').getAttribute('aria-expanded')]")
    check(f'{stem}: "How the runs were made" folded on screen', meth == ['none', 'false'], meth)


def review(ctx, html, stem, scen):
    """open the report in a page of its own: the checks on what it says, then the picture and the PDFs"""
    pg = ctx.new_page(); errors, asked = [], []
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    pg.on('request', lambda r: not r.url.startswith('file:') and not r.url.startswith('data:') and asked.append(r.url[:80]))
    pg.set_viewport_size({'width': 1100, 'height': 900}); pg.goto('file://' + html); pg.wait_for_load_state('load'); time.sleep(0.5)
    one = len(scen) == 1
    ids = pg.evaluate("[...document.querySelectorAll('body > section')].map(s => s.id)")
    want = ['map', 'glance', 'notdone', 'plans', 'overtime', 'ends', 'structure', 'method']
    check(f'{stem}: the sections in their order', ids == want, ids)
    head = pg.evaluate("[document.querySelector('header h1').textContent, document.querySelector('header .area').textContent, document.querySelector('header .when').textContent]")
    check(f'{stem}: the header names the area in one line: county, acres, stands, stand age, species, source', all(w in head[1] for w in ('Made 12001 County, FL', 'acres', '3 stands', 'stand age', 'mostly loblolly pine', 'vegetation from')) and 'Made ' in head[2], head)
    said = pg.evaluate("[...document.querySelectorAll('#glance .said li')].map(l => l.textContent)"); exp = glance(scen)
    check(f'{stem}: the sentences at a glance, as worked out here from the results', said == exp and 3 <= len(said) <= 5, json.dumps([said, exp], ensure_ascii=False))
    figs = pg.evaluate("[...document.querySelectorAll('#glance .figrow')].map(r => ({ name: r.querySelector('th').textContent.trim(), f: Object.fromEntries([...r.querySelectorAll('[data-fig]')].map(c => [c.dataset.fig, [...c.querySelector('.static').children].map(x => x.textContent.trim())])) }))")
    big = lambda n: f'{num(n / 1e6, 1)} million' if abs(n) >= 1e6 else num(n)
    good = len(figs) == len(scen)
    for x, g in zip(figures(scen), figs):
        good &= g['name'] == x['name'] and g['f']['ba'][0] == f"{num(x['ba']['end'], 1)} ft²/ac" and g['f']['carbon'][0] == f"{big(x['carbon']['end'])} t" and g['f']['volume'][0] == f"{big(x['volume']['end'])} ft³"
        good &= g['f']['carbon'][1] == (change(x['carbon']['change']) + ' from today' if change(x['carbon']['change']) != 'about the same' else 'about the same as today') and g['f']['carbon'][2] == f"{num(x['carbon']['end'] / x['acres'], 1)} t/ac"
        good &= g['f']['ba'][1].startswith(change(x['ba']['change'])) and g['f']['removed'] == ([f"{big(x['removed'])} ft³", 'in all', f"{num(x['removed'] / x['acres'], 1)} ft³/ac"] if x['removed'] > 0 else ['none'])
    check(f'{stem}: the figures per scenario: the end, the change from today, per acre, removed', good, json.dumps(figs, ensure_ascii=False)[:900])
    text = pg.evaluate('document.body.innerText')
    check(f'{stem}: every scenario is named', all(s['name'] in text for s in scen))
    notes = pg.evaluate("[...document.querySelectorAll('#notdone li')].map(l => [[...l.querySelectorAll('.runs .who')].map(w => w.textContent), l.querySelector('.text').textContent])")
    want = []
    for s in scen:
        for t in [said_note(x, s['nstands']) for x in s['problems']]:
            g = next((w for w in want if w[1] == t), None)
            if g is None: want.append([[s['name']], t])
            elif s['name'] not in g[0]: g[0].append(s['name'])
    check(f'{stem}: the notes not done as asked in a marked box, a note several runs share said once with their names', notes == want and len(notes) > 0, notes)
    src = open(html, encoding='utf-8').read()
    check(f'{stem}: a note of some of the stands says how many ("In 2 stands: …"), of all of them it is said alone; nothing points to "the details"',
          'In 2 stands: mock: a stand has no site index' in text and 'Mock: a stand table could not be read' in text and 'all in the details' not in src and 'see details' not in src, [l[1] for l in notes])
    method = pg.evaluate("document.getElementById('method').innerText")
    check(f'{stem}: "How the runs were made" said once (the section title, not again inside it)', method.count('How the runs were made') == 1, method[:300])
    legend = pg.evaluate("document.querySelector('#structure .legend').textContent"); sent = pg.evaluate("[...document.querySelectorAll('#structure .said1')].map(p => p.textContent).join(' ')")
    check(f'{stem}: a pooled species key is named (the page\'s name), in the legend and the sentences', '_H · other hardwoods, pooled' in legend and ('(_H)' not in sent or 'other hardwoods, pooled (_H)' in sent), [legend, sent])
    fills = pg.evaluate("[...new Set([...document.querySelectorAll('#structure svg rect')].map(r => r.getAttribute('fill')))]")
    lum = lambda h: (lambda c: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])([((v / 255) / 12.92 if v / 255 <= 0.04045 else ((v / 255 + 0.055) / 1.055) ** 2.4) for v in bytes.fromhex(h[1:])])
    sp = [f for f in fills if f and f.startswith('#') and f.lower() not in ('#94a3b8',)]
    check(f'{stem}: the species colours of the stand structure clear 3:1 on white ("other species" grey aside)', sp and all(1.05 / (lum(f) + 0.05) >= 3 for f in sp), sp)
    cards = pg.evaluate("[...document.querySelectorAll('#plans .card')].map(c => ({ what: c.querySelector('.what').textContent, cuts: c.querySelectorAll('svg.tl path').length, clear: c.querySelectorAll('svg.tl rect').length, plant: c.querySelectorAll('svg.tl circle').length }))")
    wcard = {'Grow': (0, 0, 0), 'Thin': (2, 0, 0), 'Clearcut': (0, 1, 1)}
    check(f'{stem}: a card per plan with its time line: thinned at periods 1 and 3, clearcut and planted at 2; "only grow" said', len(cards) == len(scen) and all((c['cuts'], c['clear'], c['plant']) == wcard[s['name']] for c, s in zip(cards, scen))
          and all(('the stands only grow' in c['what']) == (s['name'] == 'Grow') for c, s in zip(cards, scen)), cards)
    ch = pg.evaluate("[...document.querySelectorAll('#overtime figure.chart')].map(f => ({ cap: f.querySelector('figcaption').textContent, names: [...f.querySelectorAll('svg > text')].map(t => t.textContent), bars: f.querySelectorAll('.paper path.bar').length, hover: !!f.querySelector('svg.hov[data-hover]') }))")
    lines = [c for c in ch if c['bars'] == 0 and 'Removed' not in c['cap']]; removed = sum(sum(1 for y in s['result']['cycles'] if y['removed_volume'] > 0) for s in scen)
    check(f'{stem}: the charts over time: every line named at its end, removed volume as bars (one per period with wood removed), values on hover', len(ch) == 5 and all(all(s['name'] in c['names'] for s in scen) for c in lines)
          and [c['bars'] for c in ch if 'Removed' in c['cap']] == [removed] and all(c['hover'] for c in ch) and (one or pg.evaluate("document.querySelectorAll('#overtime > .legend svg.key').length") == len(scen)), [(c['cap'], c['bars']) for c in ch])
    pg.evaluate("document.querySelector('#overtime svg.hov').scrollIntoView({ block: 'center' })"); time.sleep(0.2)
    pg.mouse.move(*pg.evaluate("(() => { const r = document.querySelector('#overtime svg.hov').getBoundingClientRect(); return [r.left + r.width * 0.5, r.top + r.height * 0.4]; })()")); time.sleep(0.2)
    tip = pg.evaluate("(() => { const t = document.querySelector('.tip'); return t && getComputedStyle(t).display !== 'none' ? t.innerText : ''; })()")
    check(f'{stem}: on screen, pointing at a chart shows its values', all(s['name'] in tip for s in scen) and re.search(r'\+\d+ yr|today', tip), tip)
    ends = pg.evaluate("[...document.querySelectorAll('#ends tbody tr')].map(r => [...r.children].map(c => c.textContent.trim()))")
    f0 = figures(scen)[0]; good = len(ends) == len(scen)
    for i, (x, r) in enumerate(zip(figures(scen), ends)):
        cols = [r[0], r[1], r[3], r[5], r[7]] if not one else [r[0], r[1], r[2], r[3], r[4]]
        good &= cols == [x['name'], num(x['ba']['end'], 1), num(x['carbon']['end']), num(x['volume']['end']), num(x['removed'])]
        if not one: good &= [r[2], r[4], r[6]] == (['first'] * 3 if i == 0 else [change(rel(x[k]['end'], f0[k]['end'])) for k in ('ba', 'carbon', 'volume')])
    check(f'{stem}: where each scenario ends: the numbers, and the differences from the first in columns of their own', good, ends)
    check(f'{stem}: stand structure: a sentence per scenario on the species that gained and lost most', pg.evaluate("[...document.querySelectorAll('#structure .srow .said1')].map(p => p.textContent)") and all(re.match(r'From today to \+\d+ yr, ', t) for t in pg.evaluate("[...document.querySelectorAll('#structure .srow .said1')].map(p => p.textContent)")) and pg.evaluate("document.querySelectorAll('#structure .srow').length") == len(scen))
    nums = pg.evaluate("[...document.querySelectorAll('#method table.numbers')].map(t => t.querySelectorAll('tbody tr').length)")
    check(f'{stem}: how the runs were made: the numbers behind the charts, a row per period, per scenario', nums == [len(s['result']['cycles']) for s in scen], nums)
    check(f'{stem}: no error in the report', not errors, errors[:3])
    check(f'{stem}: the report asks for nothing outside itself', not asked, asked[:5])
    screen(pg, stem, scen)
    pg.goto('file://' + html); pg.wait_for_load_state('load'); time.sleep(0.8)
    pg.screenshot(path=os.path.join(OUT, stem + '_screen.png'), full_page=True)
    narrow = ctx.new_page(); narrow.set_viewport_size({'width': 390, 'height': 844}); narrow.goto('file://' + html); narrow.wait_for_load_state('load'); time.sleep(0.6)
    wide = narrow.evaluate("(() => { const a = document.documentElement.scrollWidth; document.querySelector('#method .fold').click(); const b = document.documentElement.scrollWidth; return [a, b]; })()")
    check(f'{stem}: 390 px wide (a phone): nothing overflows sideways, the methods folded or open', max(wide) <= 390, wide)
    narrow.close()
    pg.emulate_media(media='print')
    for paper, (w, h) in PAPER.items():
        path = os.path.join(OUT, f"{stem}_{paper.lower()}.pdf"); pg.pdf(path=path, format=paper); n = pdf_pages(path)
        pg.set_viewport_size({'width': round((w - 2 * MARGIN[0]) * 96), 'height': 900}); pg.reload(); pg.wait_for_load_state('load'); time.sleep(0.4)
        r = pg.evaluate(PRINT_CHECK, [(w - 2 * MARGIN[0]) * 96, (h - 2 * MARGIN[1]) * 96]); pg.reload(); pg.wait_for_load_state('load')
        check(f'{stem}, {paper}: no chart, card, figure row or table row cut by a page; no heading apart from what follows it; no dark fill', not r['cut'] and not r['heads'] and not r['dark'] and r['atoms'] > 10 and abs(r['pages'] - n) <= 1,
              f"{r['atoms']} looked at; {n} pages in the PDF, {r['pages']} laid out here; cut {r['cut'][:3]} headings {r['heads'][:3]} dark {r['dark'][:3]}")
        check(f'{stem}, {paper}: where each scenario ends on one page; every numbers table of up to 16 rows whole; no page with a single row of a table, the footer not beside one',
              r['ends'] == 1 and len(r['tables']) == len(scen) and all(len(t['pages']) == 1 for t in r['tables'] if t['rows'] <= 16) and all(min(t['pages']) >= 2 for t in r['tables']) and r['rowsWithFoot'] != 1,
              f"ends on {r['ends']} page(s); tables {r['tables']}; rows on the footer's page {r['rowsWithFoot']}")
        wantStills = ['today'] + [f"{s['name']} · +{s['result']['cycles'][-1]['elapsed']} yr" for s in scen]
        check(f'{stem}, {paper}: the map as one row of small pictures under the header ("today" once, then each scenario\'s last), "At a glance" starting on page 1',
              r['stills'] == wantStills and r['stillRows'] == 1 and r['stillPages'] == [0] and r['glancePage'] == 0, f"{r['stills']} in {r['stillRows']} row(s) on page(s) {r['stillPages']}; At a glance on page {r['glancePage'] + 1}")
        shown = dict(r['shown'])
        check(f'{stem}, {paper}: on paper the plain report: no bar, no Print button, no screen views or moving panels; the methods open; the printed charts and figures',
              shown['#bar'] == 'none' and shown['#printBtn'] == 'none' and shown['.figs .live'] == 'none' and shown['.m'] == 'none' and shown['.mov'] == 'none' and shown['#methodBody'] not in ('none', None) and shown['.paper'] not in ('none', None) and shown['.figs .static'] not in ('none', None), shown)
    pg.close()


A1, A2, A3 = 12001000001, 12001000002, 12001000003                # stands of the first made county: 1 and 2 carry an age, 2 is riparian, 3 has no age
PLANS = [dict(name='Grow', template=dict(template='grow_only', periods=5)), dict(name='Thin', template=dict(template='thin', leave_basal_area=60, every=2, periods=5)),
         dict(name='Clearcut', template=dict(template='clearcut_replant', at=2, plant_species='PITA', periods=5))]
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}, accept_downloads=True); ctx.route('**/*', serve)
    pg = ctx.new_page(); errors = []; pg.set_default_timeout(180000)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text))
    call = lambda name, args=None: pg.evaluate("([n, a]) => FECommands.call(n, a)", [name, args or {}])
    pg.goto(BASE + '/?mock=1'); pg.wait_for_function("typeof FECommands !== 'undefined'", timeout=180000)
    pg.wait_for_function("map.getLayer('stands-fill')", timeout=60000); time.sleep(1.0)
    r = call('compare_plans', dict(area=dict(stand_numbers=[A1, A2, A3]), plans=PLANS))
    check('three plans run on three stands, one of them riparian', r.get('ok') and r['ran'] == ['Grow', 'Thin', 'Clearcut'], r.get('error') or r.get('ran'))
    # a note the server folds over several stands, of all the run's stands and of 2 of them, and a pooled species key (as the Pan engines give it) in "Thin";
    # then a Pan engine on the page, so the page names the pooled key (pan.js spName)
    pg.evaluate("""() => { const t = cmpS().find(s => s.name === 'Thin');
      t.result.warnings = (t.result.warnings || []).concat([`${t.result.nstands} stands: mock: a stand table could not be read (see details)`, '2 stands: mock: a stand has no site index (see details)']);
      t.result.dist.forEach((cells, k) => cells.push({ symbol: '_H', common: '', dbh_lo: 8, ba: 4 * k })); }""")
    call('set_engine', dict(engine='pan-hbad'))
    grab = "cmpS().map(s => ({ name: s.name, result: { cycles: s.result.cycles, sim_acres: s.result.sim_acres, acres: s.result.acres }, nstands: s.result.nstands, problems: Messages.group(s.result.warnings || []).problem.map(r => r.text) }))"
    view = b.new_context(accept_downloads=False)

    def report(stem):
        pg.wait_for_function("!document.getElementById('reportBtn').disabled", timeout=30000)
        with pg.expect_download(timeout=300000) as dl: pg.click('#reportBtn')
        f = os.path.join(OUT, stem + '.html'); dl.value.save_as(f); st = pg.evaluate("document.getElementById('status').textContent")
        check(f'{stem}: downloaded under its name, the status line says what is in it', re.fullmatch(r'scenario-(report|comparison)-\d{4}-\d\d-\d\d-\d\d-\d\d\.html', dl.value.suggested_filename) and st.startswith('report downloaded:'), [dl.value.suggested_filename, st])
        return f

    scen = pg.evaluate(grab); review(view, report('report'), 'report', scen)
    call('delete_scenario', dict(scenario='Grow')); call('delete_scenario', dict(scenario='Clearcut'))
    scen = pg.evaluate(grab); check('one scenario left', [s['name'] for s in scen] == ['Thin'], [s['name'] for s in scen])
    review(view, report('report_one'), 'report_one', scen)
    check('no error on the page', not errors, errors[:3])
    b.close()
print('UI_REPORT_DONE' if ok else 'UI_REPORT_FAILED')
sys.exit(0 if ok else 1)
