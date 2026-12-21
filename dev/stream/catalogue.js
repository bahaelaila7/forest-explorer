/* What there is to show: the zips of a place, each of which says itself what it is (its member bundle.json; scripts/stream/pack_zip.py writes it).
   {"format": 1, "id", "version", "type": "stands" | "raster" | "fia" | "prototypes", "title", "order", ...}. Of one id the newest version counts.
   A zip without that member is not ours and is passed over, as is one of a type or a format this page does not know (said on the console).
   cfg.list: the address of an S3 listing (the public bucket of Data to Science, or the stand-in range_server.py); or cfg.files: the zips' addresses. */
const KNOWN = ['stands', 'raster', 'fia', 'prototypes', 'place', 'trees'];
async function zipsOf(cfg, get) {
  if (cfg.files) return cfg.files.map(f => new URL(f, cfg.base).href);
  const out = []; let next = null;
  do {
    const u = new URL(cfg.list); if (next) u.searchParams.set('continuation-token', next);
    const r = await get(u.href, { cache: 'no-cache' }); if (!r.ok) throw new Error(`the list of layers could not be read (${r.status})`);
    const x = await r.text(), plain = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    for (const m of x.matchAll(/<Key>([^<]+\.zip)<\/Key>/g)) out.push(new URL('/' + plain(m[1]).split('/').map(encodeURIComponent).join('/'), u.origin).href);
    const t = /<NextContinuationToken>([^<]+)</.exec(x); next = t && plain(t[1]);
  } while (next);
  return out;
}
/* -> [{ id, version, type, title, order, ..., store }] by order, then id */
async function catalogue(cfg, storeOf, get = (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(60000) })) {
  const all = await Promise.all((await zipsOf(cfg, get)).map(async url => {
    try {
      const store = storeOf(url); if (!(await store.has('bundle.json'))) return null; const b = JSON.parse(await store.text('bundle.json'));
      if (b.format !== 1 || !KNOWN.includes(b.type)) { console.warn(`${url}: a bundle of type ${b.type}, format ${b.format}: this page does not know it`); return null; }
      return { ...b, url, store };
    } catch (e) { console.error(`${url} could not be read and is left out:`, e); return null; }
  }));
  const best = new Map(); for (const b of all) if (b) { const o = best.get(b.id); if (!o || b.version > o.version || (b.version === o.version && b.url > o.url)) best.set(b.id, b); }
  const out = [...best.values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  const lead = out.find(b => b.type === 'stands'), k = lead && lead.source ? out.findIndex(b => b.type === 'raster' && b.id === lead.source) : -1;      // the first stand map names the source of its stands' vegetation: that source leads the others
  if (k > 0) out.unshift(...out.splice(k, 1)); return out;
}
if (typeof module !== 'undefined') module.exports = { catalogue };
