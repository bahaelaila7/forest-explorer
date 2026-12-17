"""The trees a simulation starts from, as a bundle (type "trees"): the tree table of every stand of a stand map, or of every record of a raster source.
  python -I scripts/stream/build_trees.py stands STANDS_FOLDER FOR TITLE FOLDER      <GEOID>_cohorts.ae.json of STANDS_FOLDER; FOR: the stand map's id
  python -I scripts/stream/build_trees.py source SOURCE_FOLDER FOLDER                a source of stand tables (cohorts.json): one member, cohorts.json.gz; of statistics: what its cohorts need
  python -I scripts/stream/build_trees.py plots TABLE.json VAT.dbf SOURCE.zip FOLDER [STANDS.json]      a source of inventory plots (TreeMap): TABLE.json[,FURTHER.json] of the Pan repository's tools/wasm_plot_tables.jl;
                                                                           STANDS.json (standmap g69): the same plots' stand tables, for the engines that start from those
  python -I scripts/stream/build_trees.py cns VAT.dbf SOURCE.zip CNS.txt                   the plot numbers (PLOT.CN) that table is made for, one a line
  (ORDER, VERSION: build_source.py; needs numpy)
A county is one member <GEOID>.trees: blocks of 256 stands, each deflated (zlib) on its own, so that a page reads only those it wants; trees.json says where
each county's blocks lie and which stands they hold. A block, little endian: u32 stands S, u32 rows R; u32 id[S] (the number within the county), u32 end[S]
(the stand's rows end before this one), u16 age[S] (0.1 year; 65535: none), u16 planted[S] (the chance, 0.001; 65535: none); then by row u32 tph[R]
(0.001 trees a forested hectare), u16 age[R] (0.1 year), u16 qmd[R] (0.01 cm), u16 height[R] (0.01 m), u16 crown[R] (0.001), u8 species[R]. Every number
is kept as the stand map's file has it: what does not fit is an error."""
import json, os, re, shutil, sys, tempfile, zlib
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack_zip import pack

STEP, BLOCK = 1_000_000, 256


def whole(v, scale, kind, what):
    a = np.asarray(v, "f8") * scale; q = np.rint(a); top = np.iinfo(kind).max
    assert a.size == 0 or (np.abs(a - q).max() < 1e-3 and q.min() >= 0 and q.max() < top), (what, float(np.abs(a - q).max()), float(q.max())); return q.astype(kind)


def county(path, geoid, species):
    j = json.load(open(path)); assert j["fields"] == ["sym", "age", "tph", "qmd_cm", "ht_m", "cr"], j["fields"]; rec = j.get("records", {}); ids = sorted(int(k) for k in j["stands"]); out, index = b"", []
    for b in range(0, len(ids), BLOCK):
        part = ids[b:b + BLOCK]; rows = [r for i in part for r in j["stands"][str(i)]]; end = np.cumsum([len(j["stands"][str(i)]) for i in part]).astype("<u4"); R = [rec.get(str(i), {}) for i in part]; assert all(i // STEP == geoid for i in part)
        opt = lambda k, scale: np.array([65535 if r.get(k) is None else int(whole([r[k]], scale, "<u2", k)[0]) for r in R], "<u2"); col = lambda c, scale, kind: whole([r[c] for r in rows], scale, kind, j["fields"][c]).tobytes()
        raw = np.array([len(part), len(rows)], "<u4").tobytes() + np.array([i % STEP for i in part], "<u4").tobytes() + end.tobytes() + opt("age", 10).tobytes() + opt("planted_chance", 1000).tobytes()
        raw += col(2, 1000, "<u4") + col(1, 10, "<u2") + col(3, 100, "<u2") + col(4, 100, "<u2") + col(5, 1000, "<u2") + np.array([species.setdefault(r[0], len(species)) for r in rows], "u1").tobytes()
        z = zlib.compress(raw, 9); index.append([part[0] % STEP, part[-1] % STEP, len(out), len(z)]); out += z
    return out, index, {k: j[k] for k in ("year", "source")}


def cns_of(vat, source):
    """raster id -> PLOT.CN of the ids that the source's bundle holds"""
    import gzip, zipfile
    from dbfread import DBF
    z = zipfile.ZipFile(source); ids = json.loads(gzip.decompress(z.read("plots.json.gz")))["by_id"]; of = {str(int(round(r["TM_ID"]))): str(int(round(r["PLT_CN"]))) for r in DBF(vat, encoding="utf-8", char_decode_errors="replace")}
    return {i: of[i] for i in ids}, json.loads(z.read("bundle.json"))


def main(argv):
    if argv[0] == "cns": open(argv[3], "w").write("\n".join(sorted(set(cns_of(*argv[1:3])[0].values()))) + "\n"); return
    if argv[0] == "plots":
        T, *more = [json.load(open(f)) for f in argv[1].split(",")]; ok = lambda t, c: (t["plots"].get(c) or {}).get("status") == "ok"; starts = lambda t, c: ok(t, c) or ok(t, t["donors"].get(c)); filled = 0      # a plot that the first table cannot start is taken from the next, with its donor
        for t in more:
            for c in list(t["plots"]):
                if starts(T, c) or not starts(t, c): continue
                T["plots"][c] = t["plots"][c]; filled += 1; d = None if ok(t, c) else t["donors"][c]; T["donors"].pop(c, None)
                if d: T["donors"][c] = d; T["plots"][d] = T["plots"][d] if ok(T, d) else t["plots"][d]
        print(filled, "plots filled from a further table"); by, b = cns_of(*argv[2:4]); lost = [c for c in by.values() if not starts(T, c)]; assert not lost, (len(lost), "plots of the source have no trees in the table", lost[:3]); used = set(by.values()) | {T["donors"][c] for c in by.values() if c in T["donors"]}
        tmp = tempfile.mkdtemp(prefix="trees_"); more = []
        if len(argv) > 5:
            G = json.load(open(argv[5])); T["visit"] = {c: [G["records"][c]["year"], int(T["plots"][c]["measdate"][:4])] for c in sorted(set(by.values())) if ok(T, c) and int(T["plots"][c]["measdate"][:4]) != G["records"][c]["year"]}; print(len(T["visit"]), "plots start from another visit"); assert G["fields"] == ["sym", "age", "tph", "qmd_cm", "ht_m", "cr"], G["fields"]; assert set(by.values()) <= set(G["stands"]), "a plot without a stand table"; q = os.path.join(tmp, "tables.json")
            json.dump({k: {c: G[k].get(c) for c in sorted(set(by.values()))} for k in ("stands", "records")}, open(q, "w"), separators=(",", ":")); more = [("tables.json", q, True)]
        p = os.path.join(tmp, "inventory.json"); json.dump(dict(by_id=by, visit=T.get("visit", {}), plots={c: T["plots"][c] for c in sorted(used) if c in T["plots"]}, donors={c: d for c, d in T["donors"].items() if c in used}), open(p, "w"), separators=(",", ":"))
        pack(argv[4], dict(id="trees-" + b["id"], type="trees", **{"for": b["id"]}, title="Inventory plots of: " + b["title"], order=int(os.environ.get("ORDER", 100))), [("inventory.json", p, True)] + more); shutil.rmtree(tmp); return
    order = int(os.environ.get("ORDER", 100))
    if argv[0] == "source":
        folder, out = argv[1:]; info = json.load(open(os.path.join(folder, "source.json")))
        f = lambda n: os.path.join(folder, n); members = [("cohorts.json", f("cohorts.json"), True)]; tmp = tempfile.mkdtemp(prefix="trees_")
        if info.get("kind") == "units":                                      # a source of statistics: what its tables lack in the source's own bundle (heights, crowns, the age by diameter)
            p = os.path.join(tmp, "units_trees.json"); json.dump(dict(slot_group=info["slot_group"], age={g: [v["a"], v["b"]] for g, v in info["age_relation"].items()}, to_bh=info["to_breast_height_years"], keep=info["keep"], ac_ha=info.get("ac_ha", 2.47105), minor=info.get("minor", 0.0)), open(p, "w"))
            members = [("units_trees.json", p, True), ("bank_sh.f32", f("bank_sh.f32"), True), ("bank_sc.f32", f("bank_sc.f32"), True)]
        pack(out, dict(id="trees-" + info["id"], type="trees", **{"for": info["id"]}, title="Tree tables of: " + info["name"], order=order), members); shutil.rmtree(tmp); return
    folder, of, title, out = argv[1:]; os.makedirs(out, exist_ok=True); tmp = tempfile.mkdtemp(prefix="trees_", dir=out); species, counties, members, said = {}, {}, [], None
    try:
        for f in sorted(os.listdir(folder)):
            m = re.fullmatch(r"(\d{5})_cohorts\.ae\.json", f)
            if not m: continue
            b, counties[m[1]], said = county(os.path.join(folder, f), int(m[1]), species); p = os.path.join(tmp, m[1] + ".trees"); open(p, "wb").write(b); members.append((m[1] + ".trees", p, False)); print(f"  {m[1]}  {len(b):,}", flush=True)
        p = os.path.join(tmp, "trees.json"); json.dump({**said, "id_step": STEP, "species": list(species), "counties": counties}, open(p, "w"), separators=(",", ":"))
        pack(out, dict(id="trees-" + of, type="trees", **{"for": of}, title=title, order=order), [("trees.json", p, True)] + members)
    finally: shutil.rmtree(tmp)


if __name__ == "__main__": main(sys.argv[1:])
