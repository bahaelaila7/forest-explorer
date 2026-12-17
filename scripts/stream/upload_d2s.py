"""Send the bundles to Data to Science (Purdue). Run it by hand, in a terminal: it asks for the account's email and d2spy asks for the password
(hidden; it goes to the site and nowhere else, nothing is written down). Without --go it only says what it would do, and signs in to nothing.
  python scripts/stream/upload_d2s.py FOLDER                                 the plan
  python scripts/stream/upload_d2s.py FOLDER --go [--only NAME.zip ...]      create the project if it is not there, send what is not there yet
  python scripts/stream/upload_d2s.py FOLDER --check PROJECT_ID              which files the page can read now (no sign-in): a file sent is public only after Update Catalog
What is sent: every .zip of FOLDER as raw data of one "flight", and preview.tif as its data product (the site publishes a project only when it has one).
Every bundle has its version in its name (<id>_v<day>.zip), so a new version is a new file beside the old, and the page takes the newest. A file already there under its name is left alone, so a broken-off run is started again with the same line. Nothing is published by this script: that
is the Publish button of the project's page, where the licence is chosen too. Needs: pip install d2spy==0.4.5"""
import argparse, datetime, os, re, sys, time, urllib.request
TITLE = "Forest Explorer: Georgia and Florida"; FLIGHT = "Forest Explorer data 2022"
ABOUT = "Data of the Forest Explorer web page: forest stands of every county of Georgia and Florida, vegetation maps at 30 m, FIA plots at their published (FIA-shifted) coordinates. The zip files are read in pieces by the page."
PLACE = {"type": "Feature", "properties": {}, "geometry": {"type": "Polygon", "coordinates": [[[-87.7, 24.4], [-79.9, 24.4], [-79.9, 35.1], [-87.7, 35.1], [-87.7, 24.4]]]}}


def names(items): return {os.path.basename(str(getattr(x, "original_filename", "") or "")) for x in items}


BUCKET = "https://data-to-science-opendata-bucket.s3.us-east-2.amazonaws.com/?list-type=2&prefix=d2s/ps2.d2s.org/projects/"
STEP = "On the project's page: Manage STAC, tick \"Include raw data\" on the item, press Update Catalog, wait some minutes."


def listing(project): return urllib.request.urlopen(BUCKET + project + "/", timeout=60).read().decode()


def public(folder, zips, project, read=listing):                   # the platform names its copies anew: a file is known by its size, to the byte
    try: text = read(project)
    except OSError as e: print(f"what is public could not be read: {e}"); return None
    if "<IsTruncated>true" in text: print("(the public list is longer than one page: files named below as not public may be there)")
    sizes = {int(x) for x in re.findall(r"<Size>(\d+)</Size>", text)}; away = [z for z in zips if os.path.getsize(os.path.join(folder, z)) not in sizes]
    for z in zips: print(f"  {'NOT PUBLIC YET' if z in away else 'public        '}  {z}")
    print(f"{len(away)} of {len(zips)} files are not public, so the page cannot show them. {STEP}\nA file that stays away after that: delete it on the platform and send it again." if away else "the page can read every file"); return away


def main(argv=None, connect=None, read=listing):
    a = argparse.ArgumentParser(); a.add_argument("folder"); a.add_argument("--go", action="store_true"); a.add_argument("--only", nargs="*"); a.add_argument("--check", metavar="PROJECT_ID"); a.add_argument("--url", default="https://ps2.d2s.org"); a = a.parse_args(argv)
    zips = sorted((f for f in os.listdir(a.folder) if f.endswith(".zip") and (not a.only or f in a.only)), key=lambda f: os.path.getsize(os.path.join(a.folder, f))); pre = os.path.join(a.folder, "preview.tif")
    if not zips or not os.path.isfile(pre): sys.exit(f"{a.folder}: the bundles (.zip) and preview.tif are needed")
    print(f"to {a.url}, project \"{TITLE}\", smallest first:"); [print(f"  {f}  {os.path.getsize(os.path.join(a.folder, f)) / 1e9:.2f} GB") for f in ["preview.tif"] + zips]
    if a.check: return 1 if public(a.folder, zips, a.check, read) else 0
    if not a.go: print("nothing was sent: add --go to send them"); return 0
    if connect is None: from d2spy.workspace import Workspace; connect = Workspace.connect
    ws = connect(a.url, input("your email at Data to Science: ").strip())
    try:
        mine = [p for p in ws.get_projects() if p.title == TITLE]
        if len(mine) > 1: sys.exit(f"{len(mine)} projects are called \"{TITLE}\": keep one")
        p = mine[0] if mine else ws.add_project(title=TITLE, description=ABOUT, location=PLACE); fl = [f for f in p.get_flights() if f.name == FLIGHT]
        if len(fl) > 1: sys.exit(f"{len(fl)} flights are called \"{FLIGHT}\": keep one")
        f = fl[0] if fl else p.add_flight(name=FLIGHT, acquisition_date=datetime.date(2022, 7, 1), altitude=0, side_overlap=0, forward_overlap=0, sensor="Other", platform="Other")
        if not f.get_data_products(): print("preview.tif"); f.add_data_product(pre, "basal_area")
        there = names(f.get_raw_data())
        for z in zips:
            if z in there: print(f"{z}: on the platform already"); continue
            t = time.time(); print(z, flush=True); f.add_raw_data(os.path.join(a.folder, z), progress_callback=lambda q: print(f"  {q:5.1f} %", end="\r", flush=True)); print(f"  sent in {(time.time() - t) / 60:.1f} min")
        print("all on the platform. What the page can read:"); public(a.folder, zips, str(getattr(p, "id", "")), read); return 0
    finally: ws.logout()


if __name__ == "__main__": sys.exit(main())
