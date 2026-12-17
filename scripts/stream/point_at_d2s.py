"""After Publish: find the bundles in the public bucket of Data to Science and write the page's settings file for them. No sign-in: the bucket is open.
The site gives every file a new name there, so a bundle is known again by its exact size, then by its table of contents.
  python3 scripts/stream/point_at_d2s.py PROJECT FOLDER      PROJECT: the project's page address or its id; FOLDER: the one that was uploaded
Writes public/data.d2s.json (open the page with ?data=data.d2s.json) and says what is not there yet."""
import json, os, re, sys, urllib.parse, urllib.request, xml.etree.ElementTree as ET, zipfile
BUCKET = "https://data-to-science-opendata-bucket.s3.us-east-2.amazonaws.com/"; PREFIX = "d2s/ps2.d2s.org/projects/"; HERE = os.path.dirname(os.path.abspath(__file__))
ORDER = ["treemap2022", "ae-gafl-2022", "aes-gafl-2022", "aes-baker-2025"]; BUNDLE = {"stands_gafl_2022.zip": "stands", "fia_plots.zip": "fia"}


def get(url, headers=None):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=60) as r: return r.read()


def listing(project):
    """(key, size) of every zip of the project in the bucket"""
    out, token = [], None
    while True:
        q = {"list-type": "2", "prefix": f"{PREFIX}{project}/", **({"continuation-token": token} if token else {})}; t = ET.fromstring(get(BUCKET + "?" + urllib.parse.urlencode(q))); ns = t.tag[:t.tag.index("}") + 1] if "}" in t.tag else ""
        out += [(c.find(ns + "Key").text, int(c.find(ns + "Size").text)) for c in t.findall(ns + "Contents")]; token = t.findtext(ns + "NextContinuationToken")
        if not token: return [x for x in out if x[0].endswith(".zip")]


def same(path, key):
    """the far file ends with the same 64 kB (the zip's table of contents, its members' checksums among them)"""
    n = min(65536, os.path.getsize(path))
    with open(path, "rb") as f: f.seek(-n, 2); return f.read() == get(BUCKET + key, {"Range": f"bytes=-{n}"})


def main(project, folder, out=os.path.join(HERE, "..", "..", "public", "data.d2s.json")):
    m = re.findall(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", project); assert m, "no project id in " + project
    far = listing(m[0]); bundles, missing = {}, []
    for z in sorted(f for f in os.listdir(folder) if f.endswith(".zip")):
        p = os.path.join(folder, z); hit = [k for k, s in far if s == os.path.getsize(p) and same(p, k)]
        if hit: bundles[BUNDLE.get(z, z[:-4])] = sorted(hit)[-1]; print(f"  {z}: there")
        else: missing.append(z); print(f"  {z}: NOT there")
    if not bundles: sys.exit(f"no bundle found among the {len(far)} zips of that project in the public bucket: is it published, with its raw data linked?")
    json.dump(dict(mode="stream", base=BUCKET, bundles=bundles, sources=[s for s in ORDER if s in bundles]), open(out, "w"), indent=1); print(f"{os.path.normpath(out)} written, {len(bundles)} bundles" + (f"; {len(missing)} missing" if missing else "")); return missing


if __name__ == "__main__": main(*sys.argv[1:3])
