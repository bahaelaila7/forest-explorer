'use strict';
/* The page's commands offered to the browser's own agent (2026-12-21), where the browser has the interface for it (WebMCP:
   document.modelContext, Chrome docs "Imperative API", read 2026-12-21). Where it has not, nothing happens here.

   Every command of FECommands.list() is registered as a tool once the page has started: the same name, description and input schema;
   the commands that only read carry annotations.readOnlyHint. A tool's execute(input, { signal }) calls FECommands.call and returns its answer as it is
   (a JSON-serialisable value, as the documentation asks): { ok: true, ... } or { ok: false, error }. A refused command is an answer, not a throw: the
   browser turns a throw into a bare "the invocation failed", and the agent would not read why. A call whose signal is aborted before it starts does nothing.

   The notice: the first call through this route in a browser session shows a bar (#agentNote in index.html): an AI agent is using the page, and what
   the area, the plan and the results say goes to whoever runs it. OK shrinks it to a small mark that stays; Stop refuses further calls through this
   route, in a sentence the agent reads, until Allow again. The call is not held for an answer: the notice informs, it does not ask.
   Kept for the browser session (sessionStorage). Calls typed in the console (FECommands.call) do not pass here: no notice, never stopped.

     FEAgent   { supported, registered (how many tools), stopped, calls (calls through this route on this page) }
   Loaded after commands.js. */
const FEAgent = (() => {
  const KEY = 'fe.agent', STOPPED = 'The person using this page has stopped agents.';
  const mc = typeof document !== 'undefined' && document.modelContext && typeof document.modelContext.registerTool === 'function' ? document.modelContext : null;
  const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (_) { return {}; } };
  let st = load();                                                 // { seen: the notice has been shown, ok: OK pressed, stopped }
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch (_) { /* kept for this page only */ } };
  const me = { supported: !!mc, registered: 0, calls: 0, get stopped() { return !!st.stopped; } };

  /* ---- the notice: a bar, then a small mark ---- */
  const $ = id => document.getElementById(id);
  function say(text) { const s = $('agentSay'); if (s) { s.textContent = ''; setTimeout(() => { s.textContent = text; }, 50); } }      // read out by a screen reader
  function show() {
    const box = $('agentNote'); if (!box) return;
    const on = !!st.seen; box.hidden = !on; $('app').classList.toggle('agent', on); if (!on) return;
    const full = !st.ok && !st.stopped; box.className = full ? 'full' : 'mark' + (st.stopped ? ' stopped' : '');
    $('agentFull').hidden = !full; $('agentMark').hidden = full;
    $('agentMarkText').textContent = st.stopped ? 'Agents stopped' : 'Agent in use';
    $('agentToggle').textContent = st.stopped ? 'Allow again' : 'Stop';
    $('agentToggle').title = st.stopped ? 'Let the AI agent use this page again' : 'Stop the AI agent: what it asks of this page from now on is refused';
  }
  function set(o, words) { const had = document.activeElement && $('agentNote') && $('agentNote').contains(document.activeElement); st = { ...st, ...o }; save(); show(); if (words) say(words);
    if (had) { const b = st.ok || st.stopped ? $('agentToggle') : $('agentOk'); if (b) b.focus(); } }       // the focus stays in the notice
  function init() {
    const box = $('agentNote'); if (!box) return;
    $('agentOk').onclick = () => set({ ok: true }, 'The AI agent can go on using this page.');
    $('agentStop').onclick = () => set({ ok: true, stopped: true }, 'Agents are stopped. What an AI agent asks of this page is refused.');
    $('agentToggle').onclick = () => st.stopped ? set({ stopped: false }, 'An AI agent can use this page again.') : set({ stopped: true }, 'Agents are stopped. What an AI agent asks of this page is refused.');
    show();
  }
  function used() {                                                // a call came through: the notice, the first time in this session
    if (st.seen) return; set({ seen: true });
    say('An AI agent is using this page. What the area, the plan and the results say goes to whoever runs that agent.');
  }

  /* ---- the tools ---- */
  function tool(c) {
    return {
      name: c.name, description: c.description, inputSchema: c.inputSchema, annotations: { readOnlyHint: !!c.readOnly },
      execute: async (input, opts) => {
        const signal = opts && opts.signal;
        if (signal && signal.aborted) throw signal.reason || new DOMException('The call was cancelled.', 'AbortError');
        me.calls++;
        if (st.stopped) return { ok: false, error: STOPPED };
        used();
        return FECommands.call(c.name, input == null ? {} : input);
      },
    };
  }
  async function register() {
    if (!(await FECommands.ready().catch(() => false))) return;
    const ctl = new AbortController(), failed = [];                // (aborting ctl would take the tools away again; the page keeps them)
    await Promise.all(FECommands.list().map(c => Promise.resolve().then(() => mc.registerTool(tool(c), { signal: ctl.signal })).then(() => { me.registered++; }, err => { failed.push(c.name + ': ' + (err && err.message)); })));
    if (failed.length) console.warn('[agent] not offered to the browser’s agent:', failed.join('; '));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  if (mc) { const p = register(); if (typeof mc.waitForToolsUntil === 'function') try { mc.waitForToolsUntil(p); } catch (_) { /* agents look without waiting */ } }
  return me;
})();
window.FEAgent = FEAgent;
