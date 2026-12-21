/* One instance of the engine (WebAssembly; source: the Pan repository, wasm/): a JSON request in, its answer out. It keeps the tables and the
   parameter sets it was given. Used by engine_worker.js and by the tests (node). */
class WasmEngine {
  constructor(bytes) { this.ready = WebAssembly.instantiate(bytes, {}).then(r => { this.x = r.instance.exports; }); this.tables = new Set(); this.sets = new Set(); }
  put(b) { const p = this.x.pan_alloc(b.length); new Uint8Array(this.x.memory.buffer, p, b.length).set(b); return [p, b.length]; }
  answer(at) { const r = JSON.parse(new TextDecoder().decode(new Uint8Array(this.x.memory.buffer, at, this.x.pan_len()))); if (!r.ok) throw new Error(r.error); return r.result; }
  load(name, bytes) { if (this.tables.has(name)) return; const a = this.put(new TextEncoder().encode(name)), b = this.put(bytes); try { this.answer(this.x.pan_load(...a, ...b)); } finally { this.x.pan_free(...a); this.x.pan_free(...b); } this.tables.add(name); }
  call(req) { const a = this.put(new TextEncoder().encode(JSON.stringify(req))); try { return this.answer(this.x.pan_call(...a)); } finally { this.x.pan_free(...a); } }
  /* req with the tables it needs (name -> bytes) and its parameter set ({ id, yaml }) */
  async run(req, tables, params) {
    await this.ready; for (const [k, v] of tables || []) this.load(k, v);
    if (params) { if (!this.sets.has(params.id)) { this.call({ op: 'load_params', yaml: params.yaml }); this.sets.add(params.id); } req = { ...req, params_id: params.id }; }
    return this.call(req);
  }
}
if (typeof module !== 'undefined') module.exports = { WasmEngine };
