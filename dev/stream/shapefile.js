/* An uploaded area of interest as polygons in longitude and latitude: a GeoJSON file, or a zipped shapefile (.shp with its .prj), as the server reads them
   with GDAL (src/Aoi.jl geom_from_upload). The coordinate systems read: longitude and latitude, Transverse Mercator (UTM, State Plane), Lambert conformal
   conic (State Plane), Albers, Web Mercator, in any unit of length, on NAD 83 or WGS 84 (taken as one, as everywhere on this page). Any other is refused by name. */
const RAD = Math.PI / 180;
/* ---- the zip: its members by name (stored or deflated) ---- */
async function unzip(buf) {
  const u = new Uint8Array(buf), d = new DataView(buf), out = new Map(); let e = u.length - 22; while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('this is not a zip file');
  for (let i = 0, p = d.getUint32(e + 16, true); i < d.getUint16(e + 10, true); i++) {
    if (d.getUint32(p, true) !== 0x02014b50) throw new Error('the zip file is damaged'); const how = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), n = d.getUint16(p + 28, true), at = d.getUint32(p + 42, true), name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + n));
    out.set(name, async () => { const a = at + 30 + d.getUint16(at + 26, true) + d.getUint16(at + 28, true), raw = u.subarray(a, a + size); if (how === 0) return raw.slice().buffer; if (how !== 8) throw new Error(`${name}: packed in a way that is not read here`);
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(); });
    p += 46 + n + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
  }
  return out;
}
/* ---- the .prj (WKT): NAME["...", ...] as nested lists ---- */
function wkt(text) {
  let i = 0; const skip = () => { while (/\s|,/.test(text[i] || '')) i++; };
  const value = () => { skip(); if (text[i] === '"') { const j = text.indexOf('"', i + 1), v = text.slice(i + 1, j); i = j + 1; return v; } const m = /^[^\[\](),"\s]+/.exec(text.slice(i)); if (!m) throw new Error('the .prj cannot be read'); i += m[0].length; skip();
    if (text[i] !== '[' && text[i] !== '(') return isNaN(m[0]) ? m[0] : +m[0]; i++; const of = [m[0].toUpperCase()]; for (skip(); i < text.length && text[i] !== ']' && text[i] !== ')'; skip()) of.push(value()); i++; return of; };
  return value();
}
/* ---- from the file's coordinates to longitude and latitude ---- */
function toLonLat(prj) {
  if (!prj) return null; const w = wkt(prj), kids = (n, k) => n.filter(x => Array.isArray(x) && x[0] === k), find = (n, k) => { for (const x of n) if (Array.isArray(x)) { if (x[0] === k) return x; const y = find(x, k); if (y) return y; } return null; };
  const name = w[1], geo = w[0] === 'GEOGCS' ? w : find(w, 'GEOGCS'); if (!geo || !['GEOGCS', 'PROJCS'].includes(w[0])) throw new Error(`the coordinate system "${name}" is not read here: save the file in longitude and latitude`);
  const datum = find(geo, 'DATUM')[1]; if (!/north_american_1983|nad_?83|nad83|wgs_?(19)?84|geodetic_reference_system_1980|grs_?(19)?80|gda|csrs/i.test(datum)) throw new Error(`the datum "${datum}" of the file is not read here: save it on NAD 83 or WGS 84`);
  const sph = find(geo, 'SPHEROID'), a = sph[2], f = sph[3] ? 1 / sph[3] : 0, unitOf = n => (kids(n, 'UNIT')[0] || [, , 1])[2], deg = unitOf(geo) / RAD;
  if (w[0] === 'GEOGCS') return (x, y) => [x * deg, y * deg];
  const P = {}; for (const p of kids(w, 'PARAMETER')) P[p[1].toLowerCase()] = p[2]; const u = unitOf(w), how = String((find(w, 'PROJECTION') || [])[1]).toLowerCase(), FE = (P.false_easting || 0) * u, FN = (P.false_northing || 0) * u, e2 = f * (2 - f), e = Math.sqrt(e2);
  const lon0 = P.central_meridian ?? P.longitude_of_center ?? P.longitude_of_origin ?? 0, lat0 = (P.latitude_of_origin ?? P.latitude_of_center ?? 0) * RAD, k0 = P.scale_factor ?? 1;
  const conf = p => Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2), unconf = t => { let p = Math.PI / 2 - 2 * Math.atan(t); for (let i = 0; i < 12; i++) p = Math.PI / 2 - 2 * Math.atan(t * ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2)); return p; }, m = p => Math.cos(p) / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  if (/mercator_auxiliary_sphere|popular_visualisation/.test(how) || (/^mercator/.test(how) && /pseudo|web_mercator/i.test(name))) return (x, y) => [lon0 + (x * u - FE) / a / RAD, Math.atan(Math.sinh((y * u - FN) / a)) / RAD];
  if (/^lambert_conformal_conic/.test(how)) {
    const one = P.standard_parallel_1 === undefined, p1 = one ? lat0 : P.standard_parallel_1 * RAD, p2 = P.standard_parallel_2 === undefined ? p1 : P.standard_parallel_2 * RAD, n = Math.abs(p1 - p2) < 1e-12 ? Math.sin(p1) : Math.log(m(p1) / m(p2)) / Math.log(conf(p1) / conf(p2)), F = m(p1) / (n * conf(p1) ** n), r0 = a * k0 * F * conf(lat0) ** n;
    return (x, y) => { const X = x * u - FE, Y = r0 - (y * u - FN), r = Math.sign(n) * Math.hypot(X, Y); return [lon0 + Math.atan2(Math.sign(n) * X, Math.sign(n) * Y) / n / RAD, unconf((r / (a * k0 * F)) ** (1 / n)) / RAD]; };
  }
  if (/^albers/.test(how)) {
    const q = p => { const s = Math.sin(p); return (1 - e2) * (s / (1 - e2 * s * s) - (e ? Math.log((1 - e * s) / (1 + e * s)) / (2 * e) : -s)); }, p1 = P.standard_parallel_1 * RAD, p2 = P.standard_parallel_2 * RAD, n = Math.abs(p1 - p2) < 1e-12 ? Math.sin(p1) : (m(p1) ** 2 - m(p2) ** 2) / (q(p2) - q(p1)), C = m(p1) ** 2 + n * q(p1), r0 = a * Math.sqrt(C - n * q(lat0)) / n;
    return (x, y) => { const X = x * u - FE, Y = r0 - (y * u - FN), r = Math.hypot(X, Y), Q = (C - (r * n / a) ** 2) / n; let p = Math.asin(Math.max(-1, Math.min(1, Q / 2))); for (let i = 0; i < 12; i++) { const s = Math.sin(p); p += (1 - e2 * s * s) ** 2 / (2 * Math.cos(p)) * (Q - q(p)) / (1 - e2); } return [lon0 + Math.atan2(Math.sign(n) * X, Math.sign(n) * Y) / n / RAD, p / RAD]; };
  }
  if (/^transverse_mercator|^gauss_kruger/.test(how)) {                                                                             // Krueger's series to the fourth order of the third flattening
    const n = f / (2 - f), A = a / (1 + n) * (1 + n ** 2 / 4 + n ** 4 / 64), al = [n / 2 - 2 * n ** 2 / 3 + 5 * n ** 3 / 16 + 41 * n ** 4 / 180, 13 * n ** 2 / 48 - 3 * n ** 3 / 5 + 557 * n ** 4 / 1440, 61 * n ** 3 / 240 - 103 * n ** 4 / 140, 49561 * n ** 4 / 161280], be = [n / 2 - 2 * n ** 2 / 3 + 37 * n ** 3 / 96 - n ** 4 / 360, n ** 2 / 48 + n ** 3 / 15 - 437 * n ** 4 / 1440, 17 * n ** 3 / 480 - 37 * n ** 4 / 840, 4397 * n ** 4 / 161280];
    const chi0 = Math.atan(Math.sinh(Math.asinh(Math.tan(lat0)) - e * Math.atanh(e * Math.sin(lat0)))), xi0 = chi0 + al.reduce((s, c, i) => s + c * Math.sin(2 * (i + 1) * chi0), 0);
    return (x, y) => { const xi = (y * u - FN) / (k0 * A) + xi0, et = (x * u - FE) / (k0 * A); let X = xi, E = et; be.forEach((c, i) => { const j = 2 * (i + 1); X -= c * Math.sin(j * xi) * Math.cosh(j * et); E -= c * Math.cos(j * xi) * Math.sinh(j * et); });
      const chi = Math.asin(Math.sin(X) / Math.cosh(E)); return [lon0 + Math.atan2(Math.sinh(E), Math.cos(X)) / RAD, unconf(Math.tan(Math.PI / 4 - chi / 2)) / RAD]; };
  }
  throw new Error(`the projection of the file (${(find(w, 'PROJECTION') || [, name])[1]}) is not read here: save it in longitude and latitude`);
}
/* ---- the .shp: polygons; its rings are clockwise outside, the other way round for holes, which lie in the ring that holds them ---- */
const ringArea = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]); return s / 2; };      // above 0: against the clock
const holds = (r, [x, y]) => { let in_ = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) in_ = !in_; return in_; };
function shpPolygons(buf) {
  const d = new DataView(buf), out = []; if (buf.byteLength < 100 || d.getInt32(0) !== 9994) throw new Error('the .shp cannot be read'); const kind = d.getInt32(32, true); if (![5, 15, 25].includes(kind)) throw new Error('the shapefile holds no polygons');
  for (let p = 100; p + 12 <= buf.byteLength;) {
    const end = p + 8 + 2 * d.getInt32(p + 4), q = p + 8; p = end; if (!d.getInt32(q, true)) continue; const parts = d.getInt32(q + 36, true), n = d.getInt32(q + 40, true), at = q + 44 + 4 * parts, rings = [];
    for (let i = 0; i < parts; i++) { const a = d.getInt32(q + 44 + 4 * i, true), b = i + 1 < parts ? d.getInt32(q + 48 + 4 * i, true) : n, r = []; for (let k = a; k < b; k++) r.push([d.getFloat64(at + 16 * k, true), d.getFloat64(at + 16 * k + 8, true)]); if (r.length > 3) rings.push(r); }
    const outer = rings.filter(r => ringArea(r) < 0).map(r => [r]); if (!outer.length && rings.length) outer.push(...rings.splice(0, 1).map(r => [r]));
    for (const h of rings.filter(r => ringArea(r) > 0)) { const to = outer.filter(o => holds(o[0], h[0])).sort((a, b) => Math.abs(ringArea(a[0])) - Math.abs(ringArea(b[0])))[0]; if (to) to.push(h); else outer.push([h]); } out.push(...outer);
  }
  return out;
}
async function uploadPolygons(buf, name) {
  let polys, to = null;
  if (/\.zip$/i.test(name)) {
    const z = await unzip(buf), of = [...z.keys()].filter(k => !/(^|\/)(__MACOSX|\.)/.test(k)), shp = of.filter(k => /\.shp$/i.test(k)).sort()[0];
    if (!shp) { const j = of.filter(k => /\.(geo)?json$/i.test(k)).sort()[0]; if (!j) throw new Error('there is no shapefile (.shp) in the zip'); return uploadPolygons(await z.get(j)(), j); }
    const prj = of.find(k => k.toLowerCase() === shp.toLowerCase().replace(/shp$/, 'prj')); polys = shpPolygons(await z.get(shp)()); to = prj ? toLonLat(new TextDecoder().decode(await z.get(prj)()).replace(/^﻿/, '').trim()) : null; if (!prj && polys.flat(2).some(p => Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90)) throw new Error('the shapefile has no .prj: its coordinate system is not known');
  } else {
    const j = JSON.parse(new TextDecoder().decode(buf).replace(/^﻿/, '')), all = (j.type === 'FeatureCollection' ? j.features.map(f => f.geometry) : j.type === 'Feature' ? [j.geometry] : [j]).filter(Boolean).flatMap(q => q.type === 'GeometryCollection' ? q.geometries : [q]);
    polys = all.flatMap(q => q.type === 'Polygon' ? [q.coordinates] : q.type === 'MultiPolygon' ? q.coordinates : []);
  }
  if (!polys.length) throw new Error('no polygon found in the file'); if (to) polys = polys.map(p => p.map(r => r.map(([x, y]) => to(x, y))));
  if (polys.flat(2).some(p => !(Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90))) throw new Error('the file is not in longitude and latitude'); return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
}
if (typeof module !== 'undefined') module.exports = { uploadPolygons, toLonLat, unzip, shpPolygons };
