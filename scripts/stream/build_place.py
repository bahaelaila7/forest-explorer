"""What a simulation asks of the GROUND, for a whole region, as one bundle (type "place"): the browser reads it where the local Explorer's server and
the engine read rasters, a shapefile and a database.
  python -I scripts/stream/build_place.py LIKE.tif FOLDER        LIKE.tif: the region's own grid (a vegetation source's ids.tif)
  (INFO='{"id": ...}' other words than the Georgia and Florida ones; WORKSPACE, ORDER, VERSION, THREADS as build_source.py; needs rasterio, geopandas, duckdb)
In the zip, on the region's grid (30 m): l4.tif (EPA level IV ecoregion, a number of place.json's list), owner.tif (the Forest Service's ownership classes,
Server.jl `_map_owner`), site_class.tif (the site productivity class, `_map_site`). On SOLUS's own grid (100 m), by the rule of Pan's `soil_at`
(scenario_site.jl: the mean of the profile over the rooting depth): soil_por, soil_fc, soil_wp (volumetric x 10000) and soil_rd (mm); 0: not known there.
climate.f64: for every ecoregion of the list [tmin, tmax, ppt][year 1895 to 2150][month], 64-bit little endian (observed to 2024, then the forecast);
co2.csv: the observed yearly CO2."""
import json, os, shutil, sys, tempfile
import numpy as np, rasterio, rasterio.features, rasterio.windows
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_source import cog, plain
from pack_zip import pack

HERE = os.path.dirname(os.path.abspath(__file__)); WS = os.environ.get("WORKSPACE") or os.path.normpath(os.path.join(HERE, *[".."] * 5))
DEPTHS = np.array([0, 5, 15, 30, 60, 100, 150.0]); SCALE = 10000; Y0, YOBS, Y1 = 1895, 2024, 2150
OWNERS = {0: "unknown forest", 3: "family", 4: "corporate", 5: "tribal", 6: "federal", 7: "state and local", 8: "state and local", 9: "timber investment"}     # (OWNER_CLASS of Server.jl)


def ecoregions(like, tmp):
    import geopandas as gpd
    g = gpd.read_file(os.path.join(WS, "EPA_ECOREGIONS", "us_eco_l4", "us_eco_l4_no_st.shp"), bbox=tuple(like.bounds)).to_crs(like.crs); g["id"] = g.NA_L3CODE.astype(str) + "." + g.US_L4CODE.astype(str)
    names = sorted(g.id.unique()); code = {n: i + 1 for i, n in enumerate(names)}; assert len(names) < 255; p = os.path.join(tmp, "l4_0.tif"); seen = np.zeros(256, bool)
    with plain(p, like, "uint8", 0) as d:
        for r in range(0, like.height, 4096):
            w = rasterio.windows.Window(0, r, like.width, min(4096, like.height - r)); t = like.window_transform(w); b = rasterio.windows.bounds(w, like.transform); s = g.cx[b[0]:b[2], b[1]:b[3]]
            a = rasterio.features.rasterize(((q, code[i]) for q, i in zip(s.geometry, s.id)), out_shape=(int(w.height), like.width), transform=t, fill=0, dtype="uint8") if len(s) else np.zeros((int(w.height), like.width), "u1")
            seen |= np.bincount(a.ravel(), minlength=256) > 0; d.write(a, 1, window=w)
    cog(p, os.path.join(tmp, "l4.tif"), False); os.remove(p); return names, [n for n in names if seen[code[n]]]


def zone_mean(v, D):
    """v[depth, pixel], D cm: the mean over [0, D] of the line through the valid depths, held flat outside them (`_zone_mean`)"""
    ok = np.isfinite(v); some = ok.any(0); v = v.copy()
    for k in np.flatnonzero(some & ~ok.all(0)): v[:, k] = np.interp(DEPTHS, DEPTHS[ok[:, k]], v[ok[:, k], k])
    dz = np.diff(DEPTHS)[:, None]; cum = np.vstack([np.zeros((1, v.shape[1])), np.cumsum(0.5 * (v[1:] + v[:-1]) * dz, 0)]); j = np.clip(np.searchsorted(DEPTHS, D, "right") - 1, 0, len(DEPTHS) - 2); k = np.arange(len(D))
    x = D - DEPTHS[j]; s = (v[j + 1, k] - v[j, k]) / dz[j, 0]; out = (cum[j, k] + v[j, k] * x + 0.5 * s * x * x) / D; out[~some] = np.nan; return out


def soils(like, tmp):
    root = os.path.join(WS, "SOLUS", "SOLUS100"); f = lambda v, d: os.path.join(root, "hydro", "derived", f"{v}_{d}_cm.tif")
    with rasterio.open(f("theta_33", 30)) as s:
        w = s.window(*like.bounds); c, r = int(w.col_off // 1), int(w.row_off // 1); w = rasterio.windows.Window(c, r, int(w.width) + 2, int(w.height) + 2); t = s.window_transform(w); crs = s.crs
    def band(path):
        with rasterio.open(path) as s: a = s.read(1, window=w).astype("f8"); a[a == s.nodata] = np.nan; return a
    rd = np.fmin(band(os.path.join(root, "resdept_all_cm_p.tif")), band(os.path.join(root, "anylithicdpt_cm_p.tif"))); D = np.where(np.isnan(rd), 1000.0, np.clip(rd * 10, 100, 1500)); out = {}
    for n, v in (("por", "theta_s"), ("fc", "theta_33"), ("wp", "theta_1500")): P = np.stack([band(f(v, int(d))).ravel() for d in DEPTHS]); out[n] = zone_mean(P, D.ravel() / 10).reshape(D.shape); del P
    ok = np.all([np.isfinite(a) & (a > 0) for a in out.values()], 0); out = {n: np.where(ok, np.rint(np.where(ok, a, 0) * SCALE), 0).astype("u2") for n, a in out.items()}; out["rd"] = np.where(ok, D, 0).astype("u2"); names = []
    for n, a in out.items():
        p = os.path.join(tmp, "s0.tif")
        with rasterio.open(p, "w", driver="GTiff", width=a.shape[1], height=a.shape[0], count=1, dtype="uint16", nodata=0, crs=crs, transform=t, tiled=True, blockxsize=512, blockysize=512, compress="deflate") as d: d.write(a, 1)
        cog(p, os.path.join(tmp, f"soil_{n}.tif"), True); os.remove(p); names.append(f"soil_{n}.tif")
    return names


def climate(l4s, tmp):
    import duckdb
    c = duckdb.connect(os.path.join(WS, "pan_climate", "pan_climate.duckdb"), read_only=True); have = []; blocks = []
    for l in l4s:
        A = np.full((3, Y1 - Y0 + 1, 12), np.nan)
        for t, a, b in (("observed_monthly", Y0, YOBS), ("forecast_monthly", YOBS + 1, Y1)):
            for v, y, m, x in c.execute(f"SELECT var, year, month, value FROM {t} WHERE l4 = ? AND var IN ('tmin', 'tmax', 'ppt') AND year BETWEEN ? AND ? ORDER BY var, year, month", [l, a, b]).fetchall(): A[("tmin", "tmax", "ppt").index(v), y - Y0, m - 1] = x
        if np.isnan(A[:, : YOBS - Y0 + 1]).any(): print("  no climate:", l); continue
        have.append(l); blocks.append(A.astype("<f8").tobytes())
    p = os.path.join(tmp, "climate.f64"); open(p, "wb").write(b"".join(blocks)); return have


def main(argv):
    like_path, out = argv; info = json.loads(os.environ.get("INFO") or '{"id": "place-gafl", "title": "The ground of Georgia and Florida: ecoregion, owner, site class, soil, climate"}'); os.makedirs(out, exist_ok=True); tmp = tempfile.mkdtemp(prefix="place_", dir=out)
    d = os.path.join(WS, "standmap", "data", "derived")
    try:
        with rasterio.Env(GDAL_CACHEMAX=256), rasterio.open(like_path) as like:
            names, seen = ecoregions(like, tmp); print("ecoregions:", len(seen), flush=True)
            for n, p, b in (("owner", os.path.join(d, "owner_class.tif"), 1), ("site_class", os.path.join(d, "site_class_2022.tif"), 1)):
                with rasterio.open(p) as s:
                    assert (s.shape, s.transform) == (like.shape, like.transform), n; q = os.path.join(tmp, n + "0.tif")
                    with plain(q, like, "uint8", s.nodata) as o:
                        for r in range(0, s.height, 512): w = rasterio.windows.Window(0, r, s.width, min(512, s.height - r)); o.write(s.read(b, window=w), b, window=w)
                cog(q, os.path.join(tmp, n + ".tif"), False); os.remove(q)
            print("owner, site class", flush=True); tifs = ["l4.tif", "owner.tif", "site_class.tif"] + soils(like, tmp); print("soils", flush=True)
        have = climate(seen, tmp); p = os.path.join(tmp, "place.json")
        json.dump({"l4": names, "owners": OWNERS, "soil": {"scale": SCALE, "unknown": 0}, "climate": {"l4": have, "years": [Y0, Y1], "observed_to": YOBS, "vars": ["tmin", "tmax", "ppt"]}}, open(p, "w"))
        members = [("place.json", p, True), ("co2.csv", os.path.join(WS, "landis_region4", "data_r4", "co2_annual.csv"), True), ("climate.f64", os.path.join(tmp, "climate.f64"), False)] + [(n, os.path.join(tmp, n), False) for n in tifs]
        for n, q, _ in members: print(f"  {n}  {os.path.getsize(q):,}")
        pack(out, {"type": "place", "order": int(os.environ.get("ORDER", 100)), **info}, members)
    finally: shutil.rmtree(tmp)


if __name__ == "__main__": main(sys.argv[1:])
