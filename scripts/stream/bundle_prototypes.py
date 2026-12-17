"""The prototype layers of Forest Explorer (public/proto, those its manifest names, and the first prototype area of the stands) as a bundle for the
streamed version. A layer with a property that is not a number, a status or a name of ours is refused: no owner's name may leave with a parcel layer.
  python -I scripts/stream/bundle_prototypes.py PUBLIC_FOLDER FOLDER"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack_zip import pack


PARCEL_FIELDS = {"cnty", "n_parcels", "acres", "grp_id"}     # a county's code, counts, areas, a running number: nothing of the owner


def main(public, out):
    f = lambda u: os.path.join(public, u.lstrip("/")); man = json.load(open(f("proto/manifest.json"))); members = [("proto/manifest.json", f("proto/manifest.json"), True)]
    for u in [L["url"] for L in man["layers"]] + ["/stands/baker_fl.geojson"]:
        assert os.path.isfile(f(u)), f"{u} is named and not there"
        if u.endswith(".geojson"):
            feats = json.load(open(f(u)))["features"]; words = sorted({k for x in feats for k, v in x["properties"].items() if isinstance(v, str)}); fields = sorted({k for x in feats for k in x["properties"]})
            print(f"  {u}: words in {words}" + (f"; fields {fields}" if "parcels" in u else "")); bad = [k for k in words if "own" in k.lower() or "name" in k.lower()]
            assert not bad and ("parcels" not in u or set(fields) <= PARCEL_FIELDS), f"{u} holds {fields}"
        members.append((u.lstrip("/"), f(u), u.endswith(".geojson")))
    pack(out, dict(id="prototypes", type="prototypes", title="Prototype layers (research)", order=10), members)


if __name__ == "__main__": main(*sys.argv[1:])
