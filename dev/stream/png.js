/* A picture as a PNG file, written here byte by byte. Not through a canvas: browsers that guard against fingerprinting (Firefox with that protection,
   Zen, Tor) scramble what is read back from a canvas, and in a service worker there is no page to ask for the permission.
   words: the pixels as RGBA in memory order (Uint32Array, n x m; m = n where it is not given). */
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
function chunk(type, data) {
  const b = new Uint8Array(12 + data.length), v = new DataView(b.buffer); v.setUint32(0, data.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i); b.set(data, 8);
  let c = 0xffffffff; for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); v.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0); return b;
}
async function encodePng(words, n, m = n) {
  const px = new Uint8Array(words.buffer, words.byteOffset, words.byteLength), rows = new Uint8Array(m * (4 * n + 1));      // each row: filter 0 (none), then its pixels
  for (let y = 0; y < m; y++) rows.set(px.subarray(4 * n * y, 4 * n * (y + 1)), y * (4 * n + 1) + 1);
  const z = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const h = new Uint8Array(13), v = new DataView(h.buffer); v.setUint32(0, n); v.setUint32(4, m); h.set([8, 6, 0, 0, 0], 8);      // 8 bits, RGBA
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}
if (typeof module !== 'undefined') module.exports = { encodePng };
