#!/usr/bin/env python3
"""The page's commands offered to the browser's own agent (public/webmcp.js, docs/COMMANDS.md "Reaching the commands") and the notice the person sees,
in headless Chromium: public/ from disk, the API from public/mock_pan.js (?mock=1), the made counties of test/data/stand_tiles, every address outside
the page answered with a grey tile (as test/ui_commands.py). NO server is started.

  LD_LIBRARY_PATH=$PWD/.uitools/env/lib PLAYWRIGHT_BROWSERS_PATH=$PWD/.uitools/pw FONTCONFIG_FILE=$PWD/.uitools/env/etc/fonts/fonts.conf .uivenv/bin/python apps/forest-explorer/test/ui_webmcp.py [folder for the pictures]
  (from the repo root; the paths absolute)

Three pages:
  1. a stand-in for the browser's interface (document.modelContext, shaped as the Chrome documentation describes it: registerTool(tool, { signal }) ->
     a promise, a name only once, aborting the signal takes the tool away; executeTool(tool, input, { signal }); getTools(); waitForToolsUntil), put in
     before the page's scripts: every command registered once as it is listed; a call does what the command does; a refused one is an answer the
     agent reads; the notice at the first call and not before, OK, Stop, Allow again, kept over a reload of the same tab and not in a new one; an
     aborted call does nothing; the console's own calls neither show the notice nor are stopped.
  2. no interface: nothing registered, no notice, no error, not a word in the console.
  3. Chromium's own interface, behind its testing switch (chrome://flags/#enable-webmcp-testing; on the command line the feature WebMCPTesting), on a
     secure address (http://localhost, answered here): the tools registered and called through the browser.
PASS / FAIL lines, exit code 1 on any FAIL; the pictures notice_bar.png and notice_mark.png go to the folder given (default: the current one)."""
import sys, os, json, re, time, mimetypes, struct, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); PUBLIC = os.path.join(ROOT, 'public'); DATA = os.path.join(HERE, 'data', 'stand_tiles')
SHOTS = sys.argv[1] if len(sys.argv) > 1 else '.'; os.makedirs(SHOTS, exist_ok=True)
ok = True; OUTSIDE = []
STOPPED = 'The person using this page has stopped agents.'


def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail != '' else ''), flush=True); ok &= bool(cond)


def png(width, height, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')


TILE = png(256, 256, (128, 128, 128))


def server(base):
    def serve(route):
        url = route.request.url
        if not url.startswith(base):
            OUTSIDE.append(url.split('?')[0][:80]); return route.fulfill(status=200, content_type='image/png', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
        path = url[len(base):].split('?')[0]
        if path.startswith('/countystands/'):
            file = os.path.join(DATA, path[len('/countystands/'):])
            if not re.fullmatch(r'\d{5}\.geojson|index\.json|counties_outline\.geojson', os.path.basename(file)) or not os.path.isfile(file): return route.fulfill(status=404, body='{}')
            return route.fulfill(status=200, content_type='application/json', body=open(file, 'rb').read())
        if path.startswith('/tiles/') or path.startswith('/landtiles/'): return route.fulfill(status=200, content_type='image/png', body=TILE)
        if path.startswith('/api/') or path.startswith('/proto/') or path == '/landat': return route.abort()
        file = os.path.join(PUBLIC, 'index.html' if path in ('', '/') else path.lstrip('/'))
        if not os.path.isfile(file): return route.fulfill(status=404, body='not found')
        route.fulfill(status=200, content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream', body=open(file, 'rb').read())
    return serve


# the browser's interface as the Chrome documentation describes it (Imperative API, Updates; read 2026-12-21), kept so that the test can look and call
STAND_IN = """(() => {
  const tools = new Map(), log = { registered: [], waited: 0 };
  const mc = {
    registerTool(tool, opts) {
      for (const k of ['name', 'description', 'inputSchema', 'execute']) if (tool[k] == null) return Promise.reject(new TypeError('a tool needs ' + k));
      if (tools.has(tool.name)) return Promise.reject(new DOMException('Duplicate tool name', 'InvalidStateError'));
      const signal = opts && opts.signal; if (signal && signal.aborted) return Promise.resolve();
      tools.set(tool.name, tool); log.registered.push(tool.name);
      if (signal) signal.addEventListener('abort', () => tools.delete(tool.name), { once: true });
      return Promise.resolve();
    },
    getTools() { return Promise.resolve([...tools.values()].sort((a, b) => a.name < b.name ? -1 : 1).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations || null }))); },
    async executeTool(t, input, opts) {
      const tool = tools.get(t.name || t), signal = (opts && opts.signal) || new AbortController().signal;
      if (!tool) throw new DOMException('no such tool', 'NotFoundError'); if (signal.aborted) throw new DOMException('aborted', 'AbortError');
      return tool.execute(input || {}, { signal });
    },
    waitForToolsUntil(p) { log.waited++; },
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(document, 'modelContext', { value: mc, configurable: true });
  window.__mc = { tools, log };
})();"""

LAUNCH = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']


def open_page(ctx, base, errors, console):
    pg = ctx.new_page(); pg.set_default_timeout(180000)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: (console.append(m.type + ': ' + m.text), m.type == 'error' and 'Failed to load resource' not in m.text and 'net::ERR' not in m.text and errors.append(m.text)))
    pg.goto(base + '/?mock=1'); pg.wait_for_function("typeof FECommands !== 'undefined' && typeof FEAgent !== 'undefined'", timeout=180000)
    pg.evaluate("FECommands.ready()")
    return pg


def note(pg):                                                       # what the person sees of the notice
    return pg.evaluate("""(() => { const n = document.getElementById('agentNote'), v = id => { const e = document.getElementById(id); return !!e && e.offsetParent !== null; };
      return { shown: !n.hidden && n.offsetHeight > 0, full: v('agentFull'), mark: v('agentMark'), text: n.innerText.replace(/\\s+/g, ' ').trim(), height: n.offsetHeight,
               said: document.getElementById('agentSay').textContent, row: document.getElementById('app').classList.contains('agent') }; })()""")


def tool_call(pg, name, args=None):                                 # a call through the browser's interface (the stand-in)
    return pg.evaluate("([n, a]) => document.modelContext.executeTool({ name: n }, a)", [name, args or {}])


def fe_call(pg, name, args=None):                                   # a call typed in the console
    return pg.evaluate("([n, a]) => FECommands.call(n, a)", [name, args or {}])


with sync_playwright() as p:
    # ---------------- 1. the stand-in interface
    BASE = 'http://fe.test'
    b = p.chromium.launch(args=LAUNCH)
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', server(BASE)); ctx.add_init_script(STAND_IN)
    errors, console = [], []
    pg = open_page(ctx, BASE, errors, console)
    pg.wait_for_function("FEAgent.registered === FECommands.list().length", timeout=60000)
    L = pg.evaluate("FECommands.list()"); reg = pg.evaluate("window.__mc.log.registered")
    tools = pg.evaluate("document.modelContext.getTools()"); by = {t['name']: t for t in tools}
    check('the interface is found', pg.evaluate("FEAgent.supported") is True and pg.evaluate("FEAgent.stopped") is False)
    check('every command registered, each once', len(L) == 31 and len(reg) == 31 and sorted(reg) == sorted(c['name'] for c in L) and pg.evaluate("FEAgent.registered") == 31, [len(L), len(reg)])
    check('each tool: the name, description and input schema of its command', all(c['name'] in by and by[c['name']]['description'] == c['description'] and by[c['name']]['inputSchema'] == c['inputSchema'] for c in L))
    check('the commands that only read are marked read-only (annotations.readOnlyHint), the others not', all((by[c['name']]['annotations'] or {}).get('readOnlyHint') is bool(c['readOnly']) for c in L) and sum(c['readOnly'] for c in L) == 10)
    check('agents are told to wait for the tools while the page starts (waitForToolsUntil)', pg.evaluate("window.__mc.log.waited") == 1)
    n0 = note(pg); check('no notice before an agent calls', not n0['shown'] and not n0['row'] and n0['said'] == '', n0)
    r = fe_call(pg, 'get_state'); time.sleep(0.2); n1 = note(pg)
    check('a call typed in the console shows no notice', r['ok'] and not n1['shown'] and pg.evaluate("FEAgent.calls") == 0, n1)

    # the first call through the interface: it is answered at once (not held), and the notice shows
    r = tool_call(pg, 'get_state'); time.sleep(0.3); n2 = note(pg); s = fe_call(pg, 'get_state')
    check('get_state through the interface: the answer of the command, as an object', isinstance(r, dict) and r['ok'] is True and r.keys() == s.keys() and r['area'] == s['area'] and r['plan'] == s['plan'], list(r)[:6])
    check('the answer goes as JSON (what the browser hands the agent)', json.loads(json.dumps(r)) == r)
    check('the first call shows the bar, in plain words, with OK and Stop the agent', n2['shown'] and n2['full'] and not n2['mark'] and n2['text'].startswith('An AI agent is using this page. What the area, the plan and the results say goes to whoever runs that agent.') and n2['text'].endswith('OK Stop the agent'), n2)
    check('no jargon in what the person reads', not re.search(r'webmcp|\btools?\b|\bmcp\b', n2['text'], re.I), n2['text'])
    check('a screen reader hears it (role="status", aria-live)', 'An AI agent is using this page' in n2['said'] and pg.evaluate("[document.getElementById('agentSay').getAttribute('role'), document.getElementById('agentSay').getAttribute('aria-live')]") == ['status', 'polite'], n2['said'])
    geo = pg.evaluate("""(() => { const r = s => document.querySelector(s).getBoundingClientRect(), bar = r('#agentNote'), ctl = [...document.querySelectorAll('.maplibregl-ctrl button, .maplibregl-ctrl select, aside button, aside select, #planpanel summary')]
        .filter(e => e.offsetParent !== null).map(e => { const q = e.getBoundingClientRect(); return [q, document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)]; })
        .filter(([q]) => q.top >= 0 && q.bottom <= innerHeight && q.width > 0);
      return { bar: bar.bottom, aside: r('aside').top, main: r('main').top, plan: r('#planpanel').bottom, h: innerHeight, controls: ctl.length, covered: ctl.filter(([q, at]) => at && at.closest('#agentNote')).length }; })()""")
    check('the bar has a row of its own: the side panel and the map start below it, the page still fits the window', geo['aside'] >= geo['bar'] - 0.5 and geo['main'] >= geo['bar'] - 0.5 and geo['plan'] <= geo['h'] + 0.5, geo)
    check('the bar covers no control', geo['controls'] >= 8 and geo['covered'] == 0, geo)
    pg.screenshot(path=os.path.join(SHOTS, 'notice_bar.png'))
    rp = pg.evaluate("(() => { const p = document.getElementById('runPill'), was = p.hidden; p.hidden = false; const r = p.getBoundingClientRect(), b = document.getElementById('agentNote').getBoundingClientRect(); p.hidden = was; return [Math.round(r.top), Math.round(b.bottom)]; })()"); check('the progress ring would sit below the bar, not on it', rp[0] >= rp[1], rp)

    # what a call does, and what is refused
    r = tool_call(pg, 'plan_from_template', dict(template='thin', at=2, leave_basal_area=60, periods=6))
    check("plan_from_template through the interface: the page's plan changed", r['ok'] and r['actions'] == ['1. Cut at +20 yr: leave 60 ft²/ac of basal area, from below'] and pg.evaluate("[plan.actions.length, document.getElementById('pCycles').value, document.querySelectorAll('#actions .act').length]") == [1, '6', 1], r)
    r = tool_call(pg, 'remove_action', dict(number=9)); check('a refused command comes back as an answer the agent reads', r['ok'] is False and isinstance(r['error'], str) and 'There is no action 9' in r['error'], r)
    r = tool_call(pg, 'set_area', dict(circle=1)); check('an input that is not there: refused, readable', r['ok'] is False and 'there is no "circle"' in r['error'], r)
    check('the calls are counted', pg.evaluate("FEAgent.calls") == 4, pg.evaluate("FEAgent.calls"))

    # a call aborted before it starts does nothing
    out = pg.evaluate("""async () => { const t = window.__mc.tools.get('plan_from_template'), c = new AbortController(); c.abort(); const before = [FEAgent.calls, plan.actions.length, JSON.stringify(plan)];
        let how; try { await t.execute({ template: 'grow_only', periods: 3 }, { signal: c.signal }); how = 'answered'; } catch (e) { how = e.name; }
        let how2; try { await document.modelContext.executeTool({ name: 'plan_from_template' }, { template: 'grow_only' }, { signal: c.signal }); how2 = 'answered'; } catch (e) { how2 = e.name; }
        return { how, how2, same: JSON.stringify([FEAgent.calls, plan.actions.length, JSON.stringify(plan)]) === JSON.stringify(before) }; }""")
    check('an aborted call does nothing (refused as aborted, the plan as it was, not counted)', out == dict(how='AbortError', how2='AbortError', same=True), out)
    check('a call aborted while it runs is still answered (the command runs to its end)', pg.evaluate("""async () => { const t = window.__mc.tools.get('get_plan'), c = new AbortController(); const p = t.execute({}, { signal: c.signal }); c.abort(); return (await p).ok; }""") is True)

    # OK, by the keyboard
    pg.focus('#agentOk'); pg.keyboard.press('Enter'); time.sleep(0.3); n3 = note(pg)
    check('OK (Enter on the focused button) shrinks the bar to a small mark that stays', n3['shown'] and n3['mark'] and not n3['full'] and n3['text'] == 'Agent in use · Stop' and n3['height'] < 34, n3)
    check('the focus stays in the notice (on Stop)', pg.evaluate("document.activeElement.id") == 'agentToggle')
    pg.screenshot(path=os.path.join(SHOTS, 'notice_mark.png'))
    rp = pg.evaluate("(() => { const p = document.getElementById('runPill'), was = p.hidden; p.hidden = false; const r = p.getBoundingClientRect(), b = document.getElementById('agentNote').getBoundingClientRect(); p.hidden = was; return [Math.round(r.top), Math.round(b.bottom)]; })()"); check('the progress ring would sit below the small mark, not on it', rp[0] >= rp[1], rp)
    r = tool_call(pg, 'get_plan'); check('after OK the agent goes on', r['ok'] and r['actions'] == ['1. Cut at +20 yr: leave 60 ft²/ac of basal area, from below'] and note(pg)['mark'], r)

    # Stop: refused in plain words; the console's calls still work
    pg.keyboard.press('Enter'); time.sleep(0.3); n4 = note(pg)
    check('Stop: the mark reads "Agents stopped · Allow again"', n4['mark'] and n4['text'] == 'Agents stopped · Allow again' and pg.evaluate("FEAgent.stopped") is True and 'stopped' in n4['said'], n4)
    before = pg.evaluate("JSON.stringify(plan)"); r = tool_call(pg, 'plan_from_template', dict(template='grow_only', periods=3))
    check('after Stop a call is refused in a sentence the agent reads, and the page is not changed', r == dict(ok=False, error=STOPPED) and pg.evaluate("JSON.stringify(plan)") == before, r)
    r = tool_call(pg, 'get_state'); check('after Stop a command that only reads is refused too', r == dict(ok=False, error=STOPPED), r)
    r = fe_call(pg, 'get_plan'); check('after Stop FECommands.call from the page still works', r['ok'] and len(r['actions']) == 1, r)

    # the same tab reloaded: kept; a new tab: a new session
    pg.reload(); pg.wait_for_function("typeof FEAgent !== 'undefined'"); pg.evaluate("FECommands.ready()"); pg.wait_for_function("FEAgent.registered === 31", timeout=60000); time.sleep(0.2); n5 = note(pg)
    check('reloaded in the same tab: still stopped, the mark as it was, the tools registered again', n5['mark'] and n5['text'] == 'Agents stopped · Allow again' and pg.evaluate("FEAgent.stopped") is True and len(pg.evaluate("window.__mc.log.registered")) == 31, n5)
    r = tool_call(pg, 'get_state'); check('reloaded: calls still refused', r == dict(ok=False, error=STOPPED), r)
    pg.click('#agentToggle'); time.sleep(0.3); n6 = note(pg); r = tool_call(pg, 'get_state')
    check('Allow again: the mark reads "Agent in use · Stop" and calls are answered', n6['text'] == 'Agent in use · Stop' and pg.evaluate("FEAgent.stopped") is False and r['ok'] is True, [n6, r.get('ok')])
    pg.reload(); pg.wait_for_function("typeof FEAgent !== 'undefined'"); pg.evaluate("FECommands.ready()"); time.sleep(0.2); n7 = note(pg)
    check('reloaded after OK: the small mark, not the bar', n7['mark'] and not n7['full'] and n7['text'] == 'Agent in use · Stop', n7)

    pg2 = open_page(ctx, BASE, errors, console); pg2.wait_for_function("FEAgent.registered === 31", timeout=60000); n8 = note(pg2)
    check('a new tab is a new session: no notice until an agent calls', not n8['shown'] and pg2.evaluate("FEAgent.stopped") is False, n8)
    tool_call(pg2, 'get_state'); time.sleep(0.2); pg2.click('#agentStop'); time.sleep(0.3); n9 = note(pg2)
    check('"Stop the agent" on the bar: the mark reads "Agents stopped · Allow again" and calls are refused', n9['text'] == 'Agents stopped · Allow again' and tool_call(pg2, 'get_plan') == dict(ok=False, error=STOPPED), n9)
    pg2.set_viewport_size({'width': 420, 'height': 860}); pg2.click('#agentToggle'); time.sleep(0.3)
    g2 = pg2.evaluate("(() => { const r = s => document.querySelector(s).getBoundingClientRect(); return [r('#agentNote').bottom, r('aside').top, r('#agentNote').height]; })()")
    check('on a phone the mark has a row of its own above the side panel', g2[1] >= g2[0] - 0.5 and g2[2] < 40, g2)
    pg2.close()
    check('page 1: no error on the page', not errors, errors[:3])
    b.close()

    # ---------------- 2. no interface: nothing happens
    b = p.chromium.launch(args=LAUNCH)
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', server(BASE))
    errors, console = [], []
    pg = open_page(ctx, BASE, errors, console); time.sleep(1.0)
    check('without the interface: not supported, nothing registered, never stopped', pg.evaluate("[FEAgent.supported, FEAgent.registered, FEAgent.stopped, FEAgent.calls, 'modelContext' in document]") == [False, 0, False, 0, False])
    r = fe_call(pg, 'get_state'); n = note(pg)
    check('without the interface: no notice, the commands work', r['ok'] and not n['shown'] and not n['row'], n)
    check('without the interface: no error, and not a word of it in the console', not errors and not [m for m in console if re.search(r'agent|modelContext|webmcp', m, re.I)], [errors[:3], console[:5]])
    b.close()

    # ---------------- 3. Chromium's own interface behind its testing switch (a secure address: http://localhost, answered here)
    BASE3 = 'http://localhost:8765'
    b = p.chromium.launch(args=LAUNCH + ['--enable-features=WebMCPTesting'])
    ctx = b.new_context(viewport={'width': 1500, 'height': 950}); ctx.route('**/*', server(BASE3))
    errors, console = [], []
    pg = open_page(ctx, BASE3, errors, console)
    has = pg.evaluate("[isSecureContext, !!document.modelContext, FEAgent.supported, navigator.userAgent.match(/Chrome\\/[\\d.]+/)[0]]")
    print('INFO the browser:', has[3], flush=True)
    check("Chromium's interface is there behind the switch", has[:3] == [True, True, True], has)
    if has[1]:
        pg.wait_for_function("FEAgent.registered === 31", timeout=60000)
        got = pg.evaluate("""async () => { const L = FECommands.list(), ts = await document.modelContext.getTools(), by = new Map(ts.map(t => [t.name, t]));
            return { n: ts.length, same: L.every(c => by.has(c.name) && by.get(c.name).description === c.description && JSON.stringify(by.get(c.name).inputSchema) === JSON.stringify(c.inputSchema)
                                                     && !!(by.get(c.name).annotations && by.get(c.name).annotations.readOnlyHint) === !!c.readOnly) }; }""")
        check("Chromium's interface: the 31 tools as listed, read-only marked", got == dict(n=31, same=True), got)
        run = lambda name, args: pg.evaluate("""async ([n, a]) => { const t = (await document.modelContext.getTools()).find(t => t.name === n); const out = await document.modelContext.executeTool(t, a); return out; }""", [name, args])
        out = run('plan_from_template', dict(template='thin', at=2, leave_basal_area=60, periods=6)); a = json.loads(out) if isinstance(out, str) else out
        check("Chromium's interface: a call through the browser changes the page's plan; the agent gets the answer as JSON text", isinstance(out, str) and a['ok'] is True and pg.evaluate("plan.actions.length") == 1, out)
        out = run('remove_action', dict(number=9)); a = json.loads(out)
        check("Chromium's interface: a refused command reaches the agent readable", a['ok'] is False and 'There is no action 9' in a['error'], out)
        time.sleep(0.3); n = note(pg); check("Chromium's interface: the notice shows", n['shown'] and n['full'], n)
        pg.click('#agentStop'); time.sleep(0.2); out = run('get_state', {})
        check("Chromium's interface: after Stop the agent reads why", json.loads(out) == dict(ok=False, error=STOPPED), out)
    check('page 3: no error on the page', not errors, errors[:3])
    b.close()
    check('nothing of the page went outside but map pictures', all(re.search(r'arcgisonline|eox\.at|arcgis\.com|nationalmap|openstreetmap', u) for u in OUTSIDE), sorted(set(OUTSIDE))[:5])
sys.exit(0 if ok else 1)
