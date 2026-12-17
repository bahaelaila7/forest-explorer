/* The zip reader against files on disk, through the stand-in host. node test/stream_zipstore.js ZIP_URL FOLDER NAME[,NAME...]   exit 0 only when every check passes */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { ZipStore } = require('../public/stream/zipstore.js');
(async () => {
  const [url, dir, names] = process.argv.slice(2); let bad = 0, asked = 0, bytes = 0; const check = (n, ok, d = '') => { console.log((ok ? 'PASS  ' : 'FAIL  ') + n, ok ? '' : d); if (!ok) bad++; };
  const z = new ZipStore(url, async (u, o) => { const r = await fetch(u, o); asked++; bytes += +r.headers.get('content-length'); return r; });
  const d = await z.dir(); check(`the table of contents is read (${d.size} members) in ${asked} request${asked > 1 ? 's' : ''}, ${bytes} bytes`, d.size > 0 && asked <= 2);
  for (const n of names.split(',')) {
    const f = path.join(dir, n), size = fs.statSync(f).size;
    if (d.has(n)) { const fd = fs.openSync(f, 'r'); let ok = (await z.size(n)) === size;
      for (const [a, b] of [[0, 126], [1, 1], [size - 10, size - 1], [size - 10, size + 99], ...Array.from({ length: 20 }, () => { const a = Math.floor(Math.random() * (size - 70000)); return [a, a + Math.floor(Math.random() * 65536)]; })]) {
        const want = Buffer.alloc(Math.min(b, size - 1) - a + 1); fs.readSync(fd, want, 0, want.length, a); ok = ok && want.equals(Buffer.from(await z.read(n, a, b))); }
      check(`${n}: 24 ranges are the file's bytes`, ok);
      check(`${n}: a range past the end is refused`, await z.read(n, size, size + 5).then(() => false, () => true)); }
    else check(`${n}: unpacked, the file's text`, (await z.text(n)) === fs.readFileSync(f, 'utf8'));
  }
  check('a member that is not there is named', await z.whole('nope').then(() => false, e => /no nope/.test(e.message)));
  check('a file that is not a zip is refused', await new ZipStore(url.replace(/[^/]+$/, 'notzip.bin')).dir().then(() => false, e => /not a zip/.test(e.message)));
  console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
})();
