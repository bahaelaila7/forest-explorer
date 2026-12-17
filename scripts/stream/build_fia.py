"""The FIA plots of Forest Explorer (src/FiaTrajectories.jl) as a bundle for the streamed version. For every source (name=database, the first is the
reference of the fixed colours): <name>.summary.json.gz, one entry a plot (its published, FIA-shifted coordinates, its counts, the values its trees
take for every filter) and where its trees stand in <name>.trees: one gzip piece a plot, its tree records in columns, in the server's order
(subplot, tree, selected age, date). Read-only on the databases; one thread.
  python -I scripts/stream/build_fia.py FOLDER curated=<fia_truth_r4.duckdb> [nimiwae=<nimiwae_ga.duckdb> ...]      (needs duckdb, numpy)"""
import datetime, gzip, json, math, os, shutil, sys, tempfile
import duckdb
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack_zip import pack

COLS = ("subp", "tree", "age_calc", "age_totage", "age_stdage", "age_estage", "age_model", "dia", "ht", "age_source", "drybio_g", "species_symbol", "spcd_changed", "intro_type", "is_terminal", "terminal_fate",
        "land_use", "cut_event_type", "owngrpcd", "sftwd_hrdwd", "cycle")
COLOR_BY = ("species_symbol", "land_use", "terminal_fate", "cut_event_type", "owngrpcd", "sftwd_hrdwd", "cycle", "age_source", "spcd_changed")
SETS = dict(lu="land_use", ce="cut_event_type", tf="terminal_fate", og="owngrpcd", sh="sftwd_hrdwd", cy="cycle")


def val(v):
    if v is None or isinstance(v, (bool, int, str)): return v
    v = float(v); return None if math.isnan(v) else int(v) if v.is_integer() else float(f"{v:.9g}")


def levelstr(v): return None if v is None else str(v).lower() if isinstance(v, bool) else str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)


def levels(con):
    """the levels of every colour column, as _global_levels lists them: species by their rows, the others sorted"""
    out = {}
    for c in COLOR_BY:
        lv = [(levelstr(v), n) for v, n in con.execute(f"SELECT {c}, count(*) FROM tree_trajectories WHERE {c} IS NOT NULL GROUP BY 1").fetchall()]
        out[c] = [x for x, _ in sorted(lv, key=lambda x: (-x[1], x[0]))] if c == "species_symbol" else sorted(x for x, _ in lv)
    return out


def summary(con):
    """_build_summary of the server, the same query"""
    rows = con.execute("""
    WITH sp AS (SELECT plt_cn, species_symbol, count(DISTINCT (subp, tree)) AS n FROM tree_trajectories GROUP BY 1, 2),
    spl AS (SELECT plt_cn, list(species_symbol ORDER BY n DESC, species_symbol) AS sps FROM sp GROUP BY 1),
    pl AS (SELECT plt_cn, any_value(statecd) AS statecd, any_value(unitcd) AS unitcd, any_value(countycd) AS countycd, any_value(plot) AS plot,
                  count(DISTINCT (subp, tree)) AS n_trees, count(DISTINCT measdate) AS n_visits, min(year(measdate)) AS y0, max(year(measdate)) AS y1,
                  list(DISTINCT land_use) AS lu, list(DISTINCT cut_event_type) AS ce, list(DISTINCT terminal_fate) AS tf, list(DISTINCT owngrpcd) AS og,
                  list(DISTINCT sftwd_hrdwd) AS sh, list(DISTINCT cycle) AS cy, any_value(epa_l3) AS e3, any_value(epa_l4) AS e4, any_value(ecosubcd) AS es
           FROM tree_trajectories GROUP BY plt_cn),
    xy AS (SELECT statecd, unitcd, countycd, plot, avg(lat) AS lat, avg(lon) AS lon FROM PLOT WHERE lat IS NOT NULL AND lon IS NOT NULL GROUP BY ALL)
    SELECT pl.plt_cn, xy.lat, xy.lon, n_trees, n_visits, y0, y1, sps, lu, ce, tf, og, sh, cy, e3, e4, es
    FROM pl JOIN spl USING (plt_cn) JOIN xy USING (statecd, unitcd, countycd, plot) ORDER BY pl.plt_cn""").fetchall()
    clean = lambda v, f=str: sorted({f(x) for x in (v or []) if x is not None}); num = lambda x: int(round(float(x)))
    P = [dict(key=r[0], lat=r[1], lon=r[2], nt=r[3], nv=r[4], y0=r[5], y1=r[6], sps=[x for x in r[7] if x is not None], lu=clean(r[8]), ce=clean(r[9]), tf=clean(r[10]), og=clean(r[11], num), sh=clean(r[12]), cy=clean(r[13], num),
              e3=r[14] or "", e4=r[15] or "", es=r[16] or "") for r in rows]
    opts = {k: sorted({x for p in P for x in p[k]}) for k in ("sps", "lu", "ce", "tf", "og", "sh", "cy")}; eco = {k: sorted({p[k] for p in P} - {""}) for k in ("e3", "e4", "es")}
    at = {k: {x: i for i, x in enumerate(v)} for k, v in {**opts, **eco}.items()}
    out = {"options": {**opts, **eco}, **{k: [p[k] for p in P] for k in ("key", "nt", "nv", "y0", "y1")}, "lat": [p["lat"] for p in P], "lon": [p["lon"] for p in P]}
    for k in opts: out[k] = [[at[k][x] for x in p[k]] for p in P]
    for k in eco: out[k] = [at[k].get(p[k], -1) for p in P]
    return out


def trees(con, keys, path):
    """one piece a plot, in the order of `keys` -> where each begins and ends"""
    cur = con.execute(f"SELECT plt_cn, {', '.join(COLS)} FROM tree_trajectories ORDER BY plt_cn, subp, tree, age_calc, measdate"); ends, n, i, last = [], 0, 0, None; buf = []; rows = 0
    with open(path, "wb") as f:
        def flush():
            nonlocal n, i
            if last is None: return
            if i < len(keys) and last == keys[i]:                  # (a plot without coordinates is not in the summary, so not here)
                b = gzip.compress(json.dumps([[val(r[c + 1]) for r in buf] for c in range(len(COLS))], separators=(",", ":"), ensure_ascii=False).encode(), 9, mtime=0); f.write(b); n += len(b); ends.append(n); i += 1
        while True:
            part = cur.fetchmany(20000)
            if not part: break
            for r in part:
                if r[0] != last: flush(); last = r[0]; buf = []
                buf.append(r); rows += 1
        flush()
    assert len(ends) == len(keys), (len(ends), len(keys)); return ends, rows


def main(argv):
    out, sources = argv[0], [a.split("=", 1) for a in argv[1:]]; os.makedirs(out, exist_ok=True); tmp = tempfile.mkdtemp(prefix="fia_", dir=out); members = []
    try:
        index = dict(sources=[s for s, _ in sources], cols=COLS)
        for s, db in sources:
            con = duckdb.connect(db, read_only=True); con.execute("SET threads=1; SET memory_limit='3GB'"); con.execute(f"SET temp_directory='{tmp}/spill'")
            if "levels" not in index: index["levels"] = levels(con)
            S = summary(con); S["ends"], n = trees(con, S["key"], os.path.join(tmp, s + ".trees")); con.close()
            p = os.path.join(tmp, s + ".summary.json"); json.dump(S, open(p, "w"), separators=(",", ":"), ensure_ascii=False); members += [(s + ".summary.json", p, True), (s + ".trees", os.path.join(tmp, s + ".trees"), False)]
            print(f"{s}: {len(S['key']):,} plots, {n:,} tree records, {S['ends'][-1]:,} bytes", flush=True)
        p = os.path.join(tmp, "index.json"); json.dump(index, open(p, "w"), separators=(",", ":")); members = [("index.json", p, True)] + members
        pack(out, dict(id="fia-plots", type="fia", title="FIA plots and the trajectories of their trees", order=10), members)
    finally: shutil.rmtree(tmp)


if __name__ == "__main__": main(sys.argv[1:])
