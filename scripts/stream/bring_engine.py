"""The engine's own files into the page (public/engine/): the WebAssembly module, the tables it is given, the parameter sets and samples of the engines it holds.
  python -I scripts/stream/bring_engine.py [PAN_REPO=<workspace>/landis_wasm] [HBAD4P_SET.yaml]      (build the module first: PAN_REPO/wasm/build.sh)
engines.json names the engines for the page; their words are those of src/PanEngine.jl, so both versions of the page say the same."""
import gzip, json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.normpath(os.path.join(HERE, "..", "..")); WS = os.environ.get("WORKSPACE") or os.path.normpath(os.path.join(APP, "..", "..", ".."))
repo = sys.argv[1] if len(sys.argv) > 1 else os.path.join(WS, "landis_wasm"); roster = sys.argv[2] if len(sys.argv) > 2 else os.path.join(WS, "landis_hbad4", "results", "hbad4p", "roster", "gafl_hbad4p_h33s2_k02.yaml")
HAS = [p for p in os.environ.get("PLUGINS", "hbad4p,biomass,pnet").split(",") if p]; OUT = os.path.join(APP, "public", "engine")      # the engines the module holds
PARAMS = {"hbad4p": roster, "biomass": os.path.join(repo, "results", "params_yaml", "r4_biomass_v1.yaml"), "pnet": os.path.join(repo, "results", "params_yaml", "r4_pnet_v1.yaml")}
NAMES = {"hbad4p": "gafl_hbad4p.yaml", "biomass": "r4_biomass_v1.yaml", "pnet": "r4_pnet_v1.yaml"}


def put(src, *to): p = os.path.join(OUT, *to); os.makedirs(os.path.dirname(p), exist_ok=True); shutil.copyfile(src, p)


shutil.rmtree(OUT, ignore_errors=True)
put(os.path.join(repo, "wasm", "target", "wasm32-unknown-unknown", "release", "pan_engine.wasm"), "pan_engine.wasm")
for a, b in (("data/volume_eqs_r4.csv", "volume_eqs.csv"), ("data/harvest_rx_gafl.json", "harvest_rx.json"), ("data/bau_harvest_gafl.json", "bau_gafl.json"), ("data/bau_harvest_r4.json", "bau_r4.json"), ("results/bau_verify.json", "bau_verify.json"), ("data/gafl_outline.json", "outline.json")): put(os.path.join(repo, a), "tables", b)
for t in ("species.json", "hbad_translation.json"): open(os.path.join(OUT, "tables", t), "wb").write(gzip.open(os.path.join(repo, "wasm", "golden", "tables", t + ".gz")).read())      # made by wasm/golden/make.jl
for p in HAS: put(PARAMS[p], "params", NAMES[p])
src = open(os.path.join(APP, "src", "PanEngine.jl"), encoding="utf-8").read(); entries = re.findall(r'\(; id = "([^"]+)", label = "([^"]+)", plugin = "([^"]+)", climate = (\w+), coming = \w+,\s*detail = "((?:[^"\\]|\\.)*)"\)', src)
engines = [dict(id=i, label=l, plugin=p, climate=c == "true", coming=False, detail=json.loads(f'"{d}"')) for i, l, p, c, d in entries if p in HAS]; assert len(engines) == len(HAS), (HAS, [e[2] for e in entries])
engines.sort(key=lambda e: HAS.index(e["plugin"]))      # the first is the one the page starts with
json.dump(engines, open(os.path.join(OUT, "engines.json"), "w"), ensure_ascii=False, indent=1)
S = os.path.join(APP, "samples"); ix = json.load(open(os.path.join(S, "index.json"), encoding="utf-8")); ids = {e["id"] for e in engines}


def inside(f):                                                        # only areas of the ground the streamed data cover (Georgia and Florida)
    t = json.dumps(json.load(open(os.path.join(S, f)))); xy = [tuple(map(float, m)) for m in re.findall(r"\[(-\d+\.?\d*), (\d+\.?\d*)", t)]; return xy and all(-87.7 < x < -79.9 and 24.4 < y < 35.0 for x, y in xy)


keep = dict(params=[p for p in ix.get("params", []) if p["plugin"] in HAS], aois=[a for a in ix.get("aois", []) if inside(a["file"])], climates=ix.get("climates", []),
            bundles=[b for b in ix.get("bundles", []) if {s.get("engine", "fvs") for s in json.load(open(os.path.join(S, b["file"])))["scenarios"]} <= ids])
for k in keep:
    for x in keep[k]: put(os.path.join(S, x["file"]), "samples", x["file"])
json.dump(keep, open(os.path.join(OUT, "samples", "index.json"), "w"), ensure_ascii=False, indent=1)
at = subprocess.run(["git", "-C", repo, "log", "-1", "--format=%h %cs"], capture_output=True, text=True).stdout.strip(); open(os.path.join(OUT, "made_from.txt"), "w").write(f"the Pan repository at {at}; parameter set {os.path.basename(roster)}\n")
print(OUT, sum(len(f) for _, _, f in os.walk(OUT)), "files;", {k: len(v) for k, v in keep.items()}, "; made from", at)
