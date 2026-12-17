/* One thread of the engine (sim_worker.js starts several). */
importScripts('wasm_engine.js');
let engine = null;
self.onmessage = async e => {
  const { id, wasm, req, tables, params } = e.data; if (wasm) { engine = new WasmEngine(wasm); return; }
  try { self.postMessage({ id, ok: await engine.run(req, tables, params) }); }
  catch (err) { self.postMessage({ id, error: String(err && err.message || err), dead: err instanceof WebAssembly.RuntimeError }); }      // (a trap leaves the instance unusable: the thread is replaced)
};
