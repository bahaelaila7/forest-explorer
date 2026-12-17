"""Pack files into ONE zip whose members are stored as they are, so that a web page can read any part of any of them by byte range
(the zip's own table of contents, at its end, says where each begins: public/sw.js reads that). Made for a host that takes zips and nothing else
(Purdue's Data to Science: raw data of a flight, copied unchanged into its public bucket), and good for any static host.
  python -I scripts/stream/pack_zip.py OUT.zip NAME=PATH [NAME=PATH ...] [--gzip NAME=PATH ...]
A member given after --gzip is compressed on its own and named NAME.gz (a whole file read at once: a county's outlines); one before it is stored
raw (a file that is itself read in pieces: .pmtiles, .tif). The same inputs give the same bytes. Written beside the target and moved into place."""
import gzip, io, json, os, shutil, sys, zipfile

WHEN = (2026, 1, 1, 0, 0, 0)


def add(z, name, path, squeeze):
    info = zipfile.ZipInfo(name + (".gz" if squeeze else ""), WHEN); info.compress_type = zipfile.ZIP_STORED; info.external_attr = 0o644 << 16
    if squeeze:
        b = io.BytesIO()
        with open(path, "rb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=b, compresslevel=9, mtime=0) as g: shutil.copyfileobj(f, g, 1 << 22)
        z.writestr(info, b.getvalue()); return
    info.file_size = os.path.getsize(path)
    with open(path, "rb") as f, z.open(info, "w") as out: shutil.copyfileobj(f, out, 1 << 22)


def pack(target, members):
    """members: (name, path, squeeze) in order -> the packed bytes' count"""
    names = [n + (".gz" if q else "") for n, _, q in members]; assert len(set(names)) == len(names), "a name given twice"
    tmp = target + ".part"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:
        for n, p, q in members: add(z, n, p, q)
    os.replace(tmp, target); return os.path.getsize(target)


def main(argv):
    target, rest, squeeze, members = argv[0], argv[1:], False, []
    for a in rest:
        if a == "--gzip": squeeze = True; continue
        name, path = a.split("=", 1); members.append((name, path, squeeze))
    print(f"{target}: {len(members)} members, {pack(target, members):,} bytes")


if __name__ == "__main__": main(sys.argv[1:])
