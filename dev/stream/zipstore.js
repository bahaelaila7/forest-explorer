/* Reads the members of a remote zip by byte range. The zip's members are stored as they are (scripts/stream/pack_zip.py), so a part of a member is a
   part of the zip. The table of contents (the zip's central directory) is read once, from the end of the file. Used by the service worker (/sw.js)
   and by the tests (node). Nothing here needs the size of the zip: a host that hides Content-Range from other origins is served too. */
class ZipStore {
  constructor(url, get = (u, o) => fetch(u, o)) { this.url = url; this.get = get; this.ready = null; this.starts = new Map(); }
  /* A read that does not end in its time (headers and body: 30 s and 1 s more a 100 kB), a cut line, a busy host (5xx, 429) or a short answer is asked
     for again, up to 4 times, with growing pauses; an answer that cannot change (the host does not serve ranges, the file is not there) is not. */
  async range(spec, want = null) {
    const m = /^(\d+)-(\d+)$/.exec(spec), n = m ? +m[2] - +m[1] + 1 : 65536, ms = Math.round(30000 + n / 100); let why = '';
    for (let k = 0; k < 4; k++) {
      if (k) await new Promise(ok => setTimeout(ok, 500 * 2 ** k * (0.5 + Math.random())));
      let r;
      try { r = await this.get(this.url, { headers: { Range: 'bytes=' + spec }, signal: AbortSignal.timeout(ms) }); }
      catch (e) { why = e && e.name === 'TimeoutError' ? `no answer in ${Math.round(ms / 1000)} s` : String(e && e.message || e); continue; }
      if (r.status !== 206) {
        if (r.status >= 500 || r.status === 429 || r.status === 408) { why = `the host answered ${r.status}`; continue; }
        throw new Error(`${this.url}: the host answered ${r.status} to a byte range` + (r.status === 200 ? ' (the whole file: it does not serve ranges)' : ''));
      }
      try { const b = new Uint8Array(await r.arrayBuffer()); if (want == null || b.length === want) return b; why = `${b.length} bytes came of ${want}`; }
      catch (e) { why = e && e.name === 'TimeoutError' ? `the answer did not end in ${Math.round(ms / 1000)} s` : 'the answer broke off (' + String(e && e.message || e) + ')'; }
    }
    throw new Error(`${this.url}: bytes ${spec} could not be read in 4 tries: ${why}`);
  }
  /* name -> { size, at: the place of its local header } */
  dir() { if (!this.ready) this.ready = this._dir().catch(e => { this.ready = null; throw e; }); return this.ready; }
  async _dir() {
    const tail = await this.range('-65536'), v = new DataView(tail.buffer), big = o => { const n = v.getBigUint64(o, true); return Number(n); };
    let e = tail.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error(`${this.url}: not a zip`);
    let count = v.getUint16(e + 10, true), size = v.getUint32(e + 12, true), at = v.getUint32(e + 16, true), end = e;      // end: where the table ends, in the tail
    const l = e - 20, large = l >= 0 && v.getUint32(l, true) === 0x07064b50;                                              // zip64: its record stands between the table and the end, also where the short numbers would do (Python writes it from 2 GB)
    if (!large && (count === 0xffff || size === 0xffffffff || at === 0xffffffff)) throw new Error(`${this.url}: a large zip without its zip64 record`);
    if (large) {
      end = l - 56; if (end < 0 || v.getUint32(end, true) !== 0x06064b50) throw new Error(`${this.url}: its zip64 record was not found`);
      count = big(end + 32); size = big(end + 40); at = big(end + 48);
    }
    const t = size <= end ? tail.subarray(end - size, end) : await this.range(`${at}-${at + size - 1}`, size);
    const d = new DataView(t.buffer, t.byteOffset, t.byteLength), text = new TextDecoder(), out = new Map(); let p = 0;
    for (let i = 0; i < count; i++) {
      if (d.getUint32(p, true) !== 0x02014b50) throw new Error(`${this.url}: its table of contents is damaged`);
      const method = d.getUint16(p + 10, true), n = d.getUint16(p + 28, true), x = d.getUint16(p + 30, true), c = d.getUint16(p + 32, true);
      let packed = d.getUint32(p + 20, true), whole = d.getUint32(p + 24, true), head = d.getUint32(p + 42, true); const name = text.decode(t.subarray(p + 46, p + 46 + n));
      for (let q = p + 46 + n; q + 4 <= p + 46 + n + x;) {                                                                 // the zip64 extra: only the numbers that did not fit, in this order
        const id = d.getUint16(q, true), len = d.getUint16(q + 2, true); let w = q + 4;
        if (id === 1) { if (whole === 0xffffffff) { whole = Number(d.getBigUint64(w, true)); w += 8; } if (packed === 0xffffffff) { packed = Number(d.getBigUint64(w, true)); w += 8; } if (head === 0xffffffff) head = Number(d.getBigUint64(w, true)); }
        q += 4 + len;
      }
      if (method !== 0 || packed !== whole) throw new Error(`${this.url}: ${name} is compressed inside the zip and cannot be read in pieces`);
      out.set(name, { size: whole, at: head }); p += 46 + n + x + c;
    }
    return out;
  }
  async has(name) { return (await this.dir()).has(name); }
  async size(name) { const m = (await this.dir()).get(name); if (!m) throw new Error(`${this.url}: no ${name} in it`); return m.size; }
  start(name) {                                                    // the place of a member's first byte: after its local header, whose length only the header says
    if (!this.starts.has(name)) this.starts.set(name, (async () => {
      const m = (await this.dir()).get(name); if (!m) throw new Error(`${this.url}: no ${name} in it`);
      const h = await this.range(`${m.at}-${m.at + 29}`, 30), v = new DataView(h.buffer); if (v.getUint32(0, true) !== 0x04034b50) throw new Error(`${this.url}: ${name} is not where the table says`);
      return m.at + 30 + v.getUint16(26, true) + v.getUint16(28, true);
    })().catch(e => { this.starts.delete(name); throw e; }));
    return this.starts.get(name);
  }
  /* bytes a to b (b included) of a member */
  async read(name, a, b) {
    const n = await this.size(name); b = Math.min(b, n - 1); if (a < 0 || a > b) throw new RangeError(`${name}: no bytes ${a} to ${b} of ${n}`);
    const s = await this.start(name); return this.range(`${s + a}-${s + b}`, b - a + 1);
  }
  async whole(name) { const n = await this.size(name); return n ? this.read(name, 0, n - 1) : new Uint8Array(0); }
  /* a member kept as <name>.gz (or as it is), unpacked */
  async unpacked(name) {
    if (await this.has(name)) return this.whole(name);
    return new Uint8Array(await new Response(new Blob([await this.whole(name + '.gz')]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  async text(name) { return new TextDecoder().decode(await this.unpacked(name)); }
}
if (typeof module !== 'undefined') module.exports = { ZipStore };
