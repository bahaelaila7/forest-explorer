"""point_at_d2s.py against a made bucket (two pages of a listing, a file of the same size and other contents). python3 -I test/test_point_at_d2s.py"""
import json, os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts", "stream")); import point_at_d2s as D
ID = "11111111-2222-3333-4444-555555555555"; far = {f"{D.PREFIX}{ID}/a.zip": b"x" * 70000 + b"end", f"{D.PREFIX}{ID}/b.zip": b"y" * 70000 + b"END", f"{D.PREFIX}{ID}/c.zip": b"f" * 300, f"{D.PREFIX}{ID}/p.tif": b"t"}; keys = sorted(far); bad = 0
def get(url, headers=None):
    if "list-type" not in url: return far[url[len(D.BUCKET):]][-int(headers["Range"].split("-")[1]):]
    two = "continuation" in url; part = keys[2:] if two else keys[:2]
    return ('<R xmlns="http://s3/">' + "".join(f"<Contents><Key>{k}</Key><Size>{len(far[k])}</Size></Contents>" for k in part) + ("" if two else "<NextContinuationToken>n</NextContinuationToken>") + "</R>").encode()
def check(n, ok):
    global bad; print("PASS " if ok else "FAIL ", n); bad += not ok
D.get = get
with tempfile.TemporaryDirectory() as d:
    for n, v in (("treemap2022.zip", far[keys[1]]), ("fia_plots.zip", far[keys[2]]), ("stands_gafl_2022.zip", b"s" * 9)): open(os.path.join(d, n), "wb").write(v)
    out = os.path.join(d, "o.json"); miss = D.main(f"https://ps2.d2s.org/projects/{ID}", d, out); c = json.load(open(out))
check("found by size and contents, over two pages", c["bundles"] == {"treemap2022": keys[1], "fia": keys[2]} and c["sources"] == ["treemap2022"]); check("what is missing is named", miss == ["stands_gafl_2022.zip"])
sys.exit(bad > 0)
