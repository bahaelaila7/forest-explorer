"""Pack files into ONE zip whose members are stored as they are, so that a web page can read any part of any of them by byte range
(the zip's own table of contents, at its end, says where each begins: public/sw.js reads that). Made for a host that takes zips and nothing else
(Purdue's Data to Science: raw data of a flight, copied unchanged into its public bucket), and good for any static host.
  python -I scripts/stream/pack_zip.py FOLDER INFO.json NAME=PATH [NAME=PATH ...] [--gzip NAME=PATH ...]
Every bundle says itself what it is: its last member, bundle.json = {"format": 1, "id", "version", "type", "title", "order"} and, by type,
"attributes" (raster: the numbers it can be coloured by) or "colors" (stands: numbers the page does not know of itself). The page reads that file and
nothing about a bundle is written in the page (docs/STREAMING.md section 2). The file is called <id>_v<version>.zip; the version is the day
(VERSION=... for another: a second one of a day 2026-12-17b), and of one id the page shows the newest.
A member given after --gzip is compressed on its own and named NAME.gz (a whole file read at once: a county's outlines); one before it is stored
raw (a file that is itself read in pieces: .pmtiles, .tif). The same inputs give the same bytes. Written beside the target and moved into place."""
import datetime, gzip, io, json, os, re, shutil, sys, zipfile

WHEN = (2026, 1, 1, 0, 0, 0); TYPES = ("stands", "raster", "fia", "prototypes", "place", "trees")


def add(z, name, path, squeeze):
    info = zipfile.ZipInfo(name + (".gz" if squeeze else ""), WHEN); info.compress_type = zipfile.ZIP_STORED; info.external_attr = 0o644 << 16
    if squeeze:
        b = io.BytesIO()
        with open(path, "rb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=b, compresslevel=9, mtime=0) as g: shutil.copyfileobj(f, g, 1 << 22)
        z.writestr(info, b.getvalue()); return
    info.file_size = os.path.getsize(path)
    with open(path, "rb") as f, z.open(info, "w") as out: shutil.copyfileobj(f, out, 1 << 22)


def described(info):
    """the bundle.json of a bundle, checked; its version is today's unless VERSION says another"""
    d = {"format": 1, "id": info["id"], "version": info.get("version") or os.environ.get("VERSION") or datetime.date.today().isoformat(), **{k: v for k, v in info.items() if k not in ("id", "version")}}
    assert re.fullmatch(r"[a-z0-9-]+", d["id"]) and re.fullmatch(r"\d{4}-\d\d-\d\d[a-z]?", d["version"]) and d["type"] in TYPES and d["title"] and isinstance(d["order"], int), d
    return d


def declare(z, info): z.writestr(zipfile.ZipInfo("bundle.json", WHEN), json.dumps(info, ensure_ascii=False, indent=1))


def pack(folder, info, members):
    """members: (name, path, squeeze) in order -> the bundle's path"""
    info = described(info); os.makedirs(folder, exist_ok=True); target = os.path.join(folder, f"{info['id']}_v{info['version']}.zip"); names = [n + (".gz" if q else "") for n, _, q in members]; assert len(set(names)) == len(names), "a name given twice"
    tmp = target + ".part"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:
        for n, p, q in members: add(z, n, p, q)
        declare(z, info)
    os.replace(tmp, target); print(f"{target}: {len(members) + 1} members, {os.path.getsize(target):,} bytes"); return target


def main(argv):
    folder, info, rest, squeeze, members = argv[0], json.loads(argv[1]), argv[2:], False, []
    for a in rest:
        if a == "--gzip": squeeze = True; continue
        name, path = a.split("=", 1); members.append((name, path, squeeze))
    pack(folder, info, members)


if __name__ == "__main__": main(sys.argv[1:])
