/* Tiles of a cloud-optimised GeoTIFF read by byte range: one band, uint8, uint16 or uint32, deflate with or without horizontal differencing, its overviews
   inside the file. read(a, b) -> bytes a to b of the file. What scripts/stream/build_source.py writes; another kind of TIFF is refused, by name. */
class Tiff {
  constructor(read, keep = 48) { this.read = read; this.keep = keep; this.tiles = new Map(); this.ready = null; this.head = null; }
  open() { if (!this.ready) this.ready = this._open().catch(e => { this.ready = null; throw e; }); return this.ready; }
  async _bytes(a, n) {                                             // of the head kept in memory where it reaches, else asked for
    if (a + n > this.head.length) return this.read(a, a + n - 1);
    return this.head.subarray(a, a + n);
  }
  async _open() {
    this.head = await this.read(0, 262143); const v = new DataView(this.head.buffer, this.head.byteOffset, this.head.byteLength);
    if (v.getUint16(0, true) !== 0x4949) throw new Error('a TIFF of the other byte order'); const big = v.getUint16(2, true) === 43; if (!big && v.getUint16(2, true) !== 42) throw new Error('not a TIFF');
    let at = big ? Number(v.getBigUint64(8, true)) : v.getUint32(4, true); const levels = [], SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8, 16: 8 };
    while (at) {
      const n = big ? Number(new DataView((await this._bytes(at, 8)).slice().buffer).getBigUint64(0, true)) : new DataView((await this._bytes(at, 2)).slice().buffer).getUint16(0, true);
      const w = big ? 20 : 12, b = (await this._bytes(at + (big ? 8 : 2), n * w + (big ? 8 : 4))).slice(), d = new DataView(b.buffer), tag = {};
      for (let i = 0; i < n; i++) {
        const p = i * w, id = d.getUint16(p, true), type = d.getUint16(p + 2, true), count = big ? Number(d.getBigUint64(p + 4, true)) : d.getUint32(p + 4, true), s = SIZE[type]; if (!s) continue;
        if (![256, 257, 258, 259, 317, 322, 323, 324, 325, 33550, 33922, 254, 277, 42113].includes(id)) continue;
        const inl = count * s <= (big ? 8 : 4), q = p + (big ? 12 : 8), where = big ? Number(d.getBigUint64(q, true)) : d.getUint32(q, true);
        const raw = inl ? b.slice(q, q + count * s) : (await this._bytes(where, count * s)).slice(), r = new DataView(raw.buffer);
        tag[id] = type === 2 ? new TextDecoder().decode(raw).replace(/\0.*$/s, '') : Array.from({ length: count }, (_, k) => type === 1 ? raw[k] : type === 3 ? r.getUint16(2 * k, true) : type === 4 ? r.getUint32(4 * k, true) : type === 12 ? r.getFloat64(8 * k, true) : Number(r.getBigUint64(8 * k, true)));
      }
      const nx = big ? Number(d.getBigUint64(n * w, true)) : d.getUint32(n * w, true), bits = tag[258][0];
      if (!tag[324] || ![8, 32946].includes(tag[259][0]) || ![8, 16, 32].includes(bits) || (tag[277] || [1])[0] !== 1) throw new Error('a TIFF of another layout (tiles, deflate, one band of 8, 16 or 32 bits are read)');
      levels.push({ width: tag[256][0], height: tag[257][0], tw: tag[322][0], th: tag[323][0], bits, predictor: (tag[317] || [1])[0], at: tag[324], bytes: tag[325], tag });
      at = nx;
    }
    const t = levels[0].tag, g = t[33922], s = t[33550]; if (!g || !s) throw new Error('a TIFF without its place on the ground');
    this.x0 = g[3] - g[0] * s[0]; this.y0 = g[4] + g[1] * s[1]; this.res = s[0]; this.nodata = t[42113] == null ? null : +t[42113];
    levels.sort((a, b) => b.width - a.width); for (const l of levels) { l.factor = levels[0].width / l.width; l.across = Math.ceil(l.width / l.tw); delete l.tag; }
    this.levels = levels; this.head = null; return this;
  }
  tile(level, tx, ty) {                                            // its pixels, kept for the next asker
    const k = `${level}/${tx}/${ty}`; let p = this.tiles.get(k);
    if (p) { this.tiles.delete(k); this.tiles.set(k, p); return p; }
    p = this._tile(this.levels[level], tx, ty); p.catch(() => this.tiles.delete(k)); this.tiles.set(k, p);
    if (this.tiles.size > this.keep) this.tiles.delete(this.tiles.keys().next().value);
    return p;
  }
  async _tile(l, tx, ty) {
    const i = ty * l.across + tx, size = l.tw * l.th, n = l.bytes[i];
    if (!n) return (l.bits === 8 ? new Uint8Array(size) : l.bits === 16 ? new Uint16Array(size) : new Uint32Array(size)).fill(this.nodata || 0);
    const raw = await this.read(l.at[i], l.at[i] + n - 1);
    const b = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const out = l.bits === 8 ? b : l.bits === 16 ? new Uint16Array(b.buffer) : new Uint32Array(b.buffer); if (out.length !== size) throw new Error(`a tile of ${out.length} pixels, ${size} expected`);
    if (l.predictor === 2) for (let r = 0; r < l.th; r++) for (let c = 1, o = r * l.tw + 1; c < l.tw; c++, o++) out[o] += out[o - 1]; else if (l.predictor !== 1) throw new Error('a TIFF with another predictor');
    return out;
  }
}
if (typeof module !== 'undefined') module.exports = { Tiff };
