/* The list of layers (public/stream/catalogue.js) over made bundles: node test/stream_catalogue.js */
const { catalogue } = require('../public/stream/catalogue.js'); let bad = 0; const check = (n, ok) => { console.log((ok ? 'PASS  ' : 'FAIL  ') + n); if (!ok) bad++; };
const B = (id, version, more = {}) => ({ format: 1, id, version, type: 'raster', title: id, order: 10, ...more });
const far = { 'a.zip': B('one', '2026-12-17'), 'b.zip': B('one', '2026-12-17b'), 'c.zip': B('one', '2025-01-01'), 'p/d&e.zip': B('two', '2026-01-01', { order: 5 }), 'x.zip': null, 'y.zip': B('new', '2026-01-01', { type: 'hologram' }), 'z.zip': 'broken' }, keys = Object.keys(far);
const get = async u => { const two = new URL(u).searchParams.get('continuation-token'), part = two ? keys.slice(3) : keys.slice(0, 3); return { ok: true, text: async () => '<R>' + part.map(k => `<Key>${k.replace('&', '&amp;')}</Key>`).join('') + '<Key>p.tif</Key>' + (two ? '' : '<NextContinuationToken>n+/=</NextContinuationToken>') + '</R>' }; };
const storeOf = url => { const k = decodeURIComponent(new URL(url).pathname.slice(1)), v = far[k]; return { has: async () => { if (v === 'broken' || v === undefined) throw new Error('unreadable'); return !!v; }, text: async () => JSON.stringify(v) }; };
(async () => {
  console.warn = console.error = () => {}; const c = await catalogue({ list: 'http://h/?list-type=2&prefix=q' }, storeOf, get);
  check('the newest version of an id, over two pages of the list', c.length === 2 && c[1].id === 'one' && c[1].version === '2026-12-17b'); check('in the declared order', c[0].id === 'two');
  check('a zip of others, an unknown type and an unreadable file are passed over', !c.some(b => ['new'].includes(b.id)));
  far['a.zip'] = B('map', '2026-12-17', { type: 'stands', order: 1, source: 'one' }); const l = await catalogue({ files: ['a.zip', 'b.zip', 'p/d&e.zip'], base: 'http://h/' }, storeOf, get); check('the source that the first stand map names leads the sources', l.filter(b => b.type === 'raster').map(b => b.id).join() === 'one,two'); far['a.zip'] = B('one', '2026-12-17');
  check('a list of files in place of a listing', (await catalogue({ files: ['a.zip'], base: 'http://h/' }, storeOf, get))[0].version === '2026-12-17'); process.exit(bad ? 1 : 0);
})();
