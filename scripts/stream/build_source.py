"""One raster vegetation source of Forest Explorer as a bundle for the streamed version: the files the browser reads by byte range, then one zip.
  python -I scripts/stream/build_source.py treemap TREEMAP_FOLDER LIKE.tif FOLDER    TreeMap 2022, cut to the grid of LIKE.tif (the region's own)
  python -I scripts/stream/build_source.py source  SOURCE_FOLDER FOLDER [RASTERS]    a source of standmap (fe_raster/<run>, fe_units/<run>)
  python -I scripts/stream/build_source.py rasters SOURCE_FOLDER RASTERS             only the source's GeoTIFFs, made elsewhere for the line above
  (ORDER=n its place in the page's list, default 50: the least is the page's first; VERSION: pack_zip.py; THREADS=n for the compression, default 1; needs rasterio, numpy, dbfread)
In the zip: meta.json (the source's entry of /api/meta); ids.tif; for a source of plots or stand tables plots.json.gz (its display attributes, its
totals an acre, and its live trees by species and 2-inch class an acre, as Aggregate.jl tallies them); for a source of micro-stand statistics
attr_<name>.tif (each display attribute as a colour step, 0 to 253 over the range of ATTRS, 255 none) and what its area summary needs
(unit_means.f32, head_*, bank_stems, bank_ba); land.tif and land_reason.tif where the source has them. The rasters are cloud-optimised GeoTIFFs on the
source's own grid with its own overviews: no pixel is resampled."""
import csv, gzip, io, json, math, os, shutil, sys, tempfile
import numpy as np, rasterio, rasterio.warp
from rasterio.enums import Resampling
from rasterio.shutil import copy as rcopy
from rasterio.windows import Window
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack_zip import pack

NODATA = 4294967295; THREADS = os.environ.get("THREADS", "1")
# the display attributes: name -> (column, lo, hi), as ATTRS of src/ForestExplorer.jl
ATTRS = dict(carbon_l=("CARBON_L", 0, 60), drybio_l=("DRYBIO_L", 0, 120), volcfnet_l=("VOLCFNET_L", 0, 8000), balive=("BALIVE", 0, 250), qmd=("QMD", 0, 24),
             tpa_live=("TPA_LIVE", 0, 1500), standht=("STANDHT", 0, 150), canopypct=("CANOPYPCT", 0, 100))
TOTALS = ("CARBON_L", "CARBON_D", "CARBON_DWN", "DRYBIO_L", "VOLCFNET_L")
COG = dict(driver="COG", COMPRESS="DEFLATE", LEVEL="9", BLOCKSIZE="512", OVERVIEW_RESAMPLING="NEAREST", BIGTIFF="IF_SAFER", NUM_THREADS=THREADS)


def cog(src, dst, predictor): rcopy(src, dst, **COG, PREDICTOR="YES" if predictor else "NO")


def plain(path, like, dtype, nodata):
    p = dict(driver="GTiff", width=like.width, height=like.height, count=1, dtype=dtype, nodata=nodata, crs=like.crs, transform=like.transform, tiled=True, blockxsize=512, blockysize=512,
             compress="deflate", zlevel=1, predictor=2 if dtype == "uint32" else 1, num_threads=THREADS, bigtiff="if_safer")
    return rasterio.open(path, "w", **p)


def overviews(path):
    with rasterio.Env(GDAL_NUM_THREADS=THREADS), rasterio.open(path, "r+") as d: d.build_overviews([2, 4, 8, 16, 32, 64, 128], Resampling.nearest)


def num(v): return None if v is None or (isinstance(v, float) and math.isnan(v)) else float(v)


def tables(vat_path, tree_csv, keep=None):
    """-> plots.json: the display attributes and totals of every id, and its live trees an acre by species and 2-inch class (Aggregate.jl)"""
    from dbfread import DBF
    attrs = {}; totals = {}
    for r in DBF(vat_path, encoding="utf-8", char_decode_errors="replace"):
        tm = int(round(r["TM_ID"]))
        if keep is not None and tm not in keep: continue
        attrs[tm] = [num(r[c]) for c, _, _ in ATTRS.values()]; totals[tm] = [num(r[c]) for c in TOTALS]
    cells, species = {}, {}
    with open(tree_csv, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            tm = int(r["TM_ID"])
            if (keep is not None and tm not in keep) or r["STATUSCD"] != "1" or r["DIA"] in ("NA", ""): continue
            d = float(r["DIA"]); w = float(r["TPA_UNADJ"]) if r["TPA_UNADJ"] not in ("NA", "") else math.nan; sp = int(r["SPCD"]) if r["SPCD"] not in ("NA", "") else -1
            if not d > 0: continue
            species.setdefault(sp, (r["SPECIES_SYMBOL"], r["COMMON_NAME"])); k = (sp, min(2 * int(d // 2), 40)); c = cells.setdefault(tm, {}).setdefault(k, [0.0, 0.0]); c[0] += w; c[1] += 0.005454154 * d * d * w
    return dict(attrs=list(ATTRS), by_id=attrs, totals=[c.lower() for c in TOTALS], totals_by_id=totals, species=species,
                cells={tm: [x for (sp, lo), (n, b) in sorted(c.items()) for x in (sp, lo, float(f"{n:.9g}"), float(f"{b:.9g}"))] for tm, c in cells.items()})


def treemap(folder, like_path, tmp):
    data = os.path.join(folder, "Data"); ids = os.path.join(tmp, "ids0.tif"); seen = set()
    with rasterio.open(os.path.join(data, "TreeMap2022_CONUS.tif")) as s, rasterio.open(like_path) as like:
        c0, r0 = (like.transform.c - s.transform.c) / 30, (s.transform.f - like.transform.f) / 30; assert abs(c0 - round(c0)) < 1e-6 and abs(r0 - round(r0)) < 1e-6 and s.res == like.res, "the two grids do not line up"
        c0, r0 = round(c0), round(r0); assert c0 >= 0 and r0 >= 0 and c0 + like.width <= s.width and r0 + like.height <= s.height
        with rasterio.Env(GDAL_CACHEMAX=256), plain(ids, like, "uint32", NODATA) as d:
            for r in range(0, like.height, 512):
                h = min(512, like.height - r); a = s.read(1, window=Window(c0, r0 + r, like.width, h)); seen.update(np.unique(a).tolist()); d.write(a, 1, window=Window(0, r, like.width, h))
        bounds = rasterio.warp.transform_bounds(like.crs, "EPSG:4326", *like.bounds)
    overviews(ids); cog(ids, os.path.join(tmp, "ids.tif"), True); os.remove(ids); seen.discard(NODATA)
    t = tables(os.path.join(data, "TreeMap2022_CONUS.tif.vat.dbf"), os.path.join(data, "TreeMap2022_CONUS_Tree_Table.csv"), seen)
    meta = dict(id="treemap2022", name="TreeMap 2022 CONUS", detail="USFS \u00b7 30 m \u00b7 circa 2022 \u00b7 cut to Georgia and Florida", active=True, plots=len(t["by_id"]), range=dict(zip(("west", "south", "east", "north"), bounds)))
    return meta, t, [("ids.tif", os.path.join(tmp, "ids.tif"), False)]


def rasters(folder, tmp):
    """the source's GeoTIFFs into tmp -> their names"""
    f = lambda n: os.path.join(folder, n); info = json.load(open(f("source.json"))); names = []
    cog(f("ids.tif"), os.path.join(tmp, "ids.tif"), True); names.append("ids.tif")
    for n in ("land.tif", "land_reason.tif"):
        if os.path.exists(f(n)): cog(f(n), os.path.join(tmp, n), False); names.append(n)
    if info.get("kind") == "units":
        cols = [a.upper() for a in info["attrs"]]; A = np.memmap(f("unit_attrs.f32"), "<f4", "r").reshape(-1, len(cols)); 
        for k in shown(info):                                           # (by row of tiles; a colour step an id, the bare ground's number 0 as attr_valfn has it)
            c, lo, hi = ATTRS[k]; v = np.array(A[:, cols.index(c)], "f8"); q = np.where(np.isnan(v), 255, np.clip(np.rint((v - lo) / (hi - lo) * 253), 0, 253)).astype("u1")
            lut = np.concatenate([[np.uint8(0 if c in ("BALIVE", "TPA_LIVE") else 255)], q]); p = os.path.join(tmp, k + "0.tif")
            with rasterio.open(f("ids.tif")) as s, plain(p, s, "uint8", 255) as d:
                for r in range(0, s.height, 512):
                    w = Window(0, r, s.width, min(512, s.height - r)); a = s.read(1, window=w); ok = a < len(lut); d.write(np.where(ok, lut[np.where(ok, a, 0)], 255).astype("u1"), 1, window=w)
            overviews(p); cog(p, os.path.join(tmp, f"attr_{k}.tif"), False); os.remove(p); names.append(f"attr_{k}.tif")
    return names


def shown(info): return sorted(k for k, (c, _, _) in ATTRS.items() if c in [a.upper() for a in info["attrs"]])


def source(folder, made, tmp):
    f = lambda n: os.path.join(folder, n); info = json.load(open(f("source.json"))); units = info.get("kind") == "units"; t = None
    members = [(n, os.path.join(made or tmp, n), False) for n in (sorted(x for x in os.listdir(made) if x.endswith(".tif")) if made else rasters(folder, tmp))]
    want = ["ids.tif"] + [n for n in ("land.tif", "land_reason.tif") if os.path.exists(f(n))] + [f"attr_{k}.tif" for k in (shown(info) if units else [])]
    assert sorted(n for n, _, _ in members) == sorted(want), (members, want)
    for n, p, _ in members:
        if n.startswith("attr_"): continue
        with rasterio.open(p) as a, rasterio.open(f(n)) as b: assert (a.shape, a.transform, a.dtypes) == (b.shape, b.transform, b.dtypes) and all(np.array_equal(a.read(1, window=w), b.read(1, window=w)) for w in (Window(a.width // 4 * i, a.height // 4 * j, 1024, 1024) for i in range(4) for j in range(4))), n
    if units:
        members += [("unit_means.f32", f("unit_means.f32"), False)] + [(n, f(n), True) for n in ("head_centre.f32", "head_G.f32", "head_c.f32", "bank_stems.f32", "bank_ba.f32")]
        j = os.path.join(tmp, "units.json"); json.dump({k: info[k] for k in ("units", "k", "bank", "slots", "classes", "slot_sym")}, open(j, "w")); members.append(("units.json", j, True))
    else: t = tables(f("ids.tif.vat.dbf"), f("tree_table.csv"))
    meta = dict(id=info["id"], name=info["name"], detail=info["detail"], active=True, raster=True, pan_only=True, kind=info.get("kind", "plots"), attrs=shown(info) if units else None, bounds=info["bounds"], year=info["year"], land=info.get("land"))
    return meta, t, members


def main(argv):
    if argv[0] == "rasters": os.makedirs(argv[2], exist_ok=True); print(rasters(argv[1], argv[2])); return
    out = argv[3] if argv[0] == "treemap" else argv[2]; os.makedirs(out, exist_ok=True); tmp = tempfile.mkdtemp(prefix="build_", dir=out)
    try:
        meta, t, members = treemap(argv[1], argv[2], tmp) if argv[0] == "treemap" else source(argv[1], argv[3] if len(argv) > 3 else None, tmp)
        p = os.path.join(tmp, "meta.json"); json.dump(meta, open(p, "w"), ensure_ascii=False); members = [("meta.json", p, False)] + members
        if t is not None: p = os.path.join(tmp, "plots.json"); json.dump(t, open(p, "w"), ensure_ascii=False, separators=(",", ":")); members.append(("plots.json", p, True))
        every = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "attributes.json")))
        pack(out, dict(id=meta["id"], type="raster", title=meta["name"], order=int(os.environ.get("ORDER", 50)), attributes=[a for a in every if meta.get("attrs") is None or a["name"] in meta["attrs"]]), members)
        for n, p, q in members: print(f"  {n}{'.gz' if q else ''}  {os.path.getsize(p):,}{' before gzip' if q else ''}")
    finally: shutil.rmtree(tmp)


if __name__ == "__main__": main(sys.argv[1:])
