/* The tiles' PNG writer (public/stream/png.js), read back by another program: node test/stream_png.js OUT.png writes a known picture and its pixels */
const fs = require('fs'), { encodePng } = require('../public/stream/png.js'), out = process.argv[2], n = 256, w = new Uint32Array(n * n); let s = 7;
for (let i = 0; i < w.length; i++) { s = Math.imul(s, 1103515245) + 12345 >>> 0; w[i] = i % 5 ? (0xff000000 | (s >>> 8)) >>> 0 : 0; }
encodePng(w, n).then(async b => { fs.writeFileSync(out, Buffer.from(await b.arrayBuffer())); fs.writeFileSync(out + '.rgba', Buffer.from(w.buffer)); });
