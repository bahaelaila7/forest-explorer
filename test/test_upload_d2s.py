"""The upload script against a stand-in for d2spy: nothing leaves the machine. python -I test/test_upload_d2s.py"""
import builtins, contextlib, io, os, sys, tempfile, types
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts", "stream")); import upload_d2s as U
N = types.SimpleNamespace; log = []; projects = []; break_at = []


class Flight:
    def __init__(s, **k): s.name = k["name"]; s.raw, s.products = [], []
    get_raw_data = lambda s: s.raw; get_data_products = lambda s: s.products
    def add_data_product(s, p, t): s.products.append(p); log.append(("product", os.path.basename(p)))
    def add_raw_data(s, p, progress_callback=None):
        n = os.path.basename(p); progress_callback(50.0)
        if n in break_at: break_at.remove(n); raise ConnectionError("the line broke")
        s.raw.append(N(original_filename=n)); log.append(("raw", n))


class Project:
    def __init__(s, title, description, location): s.title = title; s.flights = []
    get_flights = lambda s: s.flights
    def add_flight(s, **k): s.flights.append(Flight(**k)); return s.flights[-1]


class Space:
    get_projects = lambda s: projects
    def add_project(s, **k): projects.append(Project(**k)); return projects[-1]
    def logout(s): log.append(("logout",))


builtins.input = lambda *_: "someone@example.org"; bad = 0
def check(n, ok):
    global bad; print("PASS " if ok else "FAIL ", n); bad += not ok
with tempfile.TemporaryDirectory() as d:
    for n, k in (("b.zip", 50), ("a.zip", 90), ("preview.tif", 5), ("notes.txt", 5)): open(os.path.join(d, n), "wb").write(b"x" * k)
    joined = []; connect = lambda url, email: (joined.append(url), Space())[1]
    quiet = lambda project: "<Size>50</Size>"
    U.main([d], connect); check("without --go: no sign-in, nothing sent", not joined and not log)
    break_at.append("a.zip")
    try: U.main([d, "--go"], connect, quiet); check("a broken line is told", False)
    except ConnectionError: check("a broken line is told, and the session is closed", log[-1] == ("logout",))
    check("the preview first, then the smallest bundle", log[:2] == [("product", "preview.tif"), ("raw", "b.zip")]); log.clear()
    out = io.StringIO()
    with contextlib.redirect_stdout(out): U.main([d, "--go"], connect, quiet)
    said = out.getvalue(); check("a file on the platform and not public is named, with what to do", "NOT PUBLIC YET  a.zip" in said and "public          b.zip" in said and "Update Catalog" in said and "b.zip: on the platform already" in said)
    n = len(joined); check("--check: no sign-in, says what is missing and what is not", U.main([d, "--check", "x"], connect, quiet) == 1 and U.main([d, "--check", "x"], connect, lambda p: "<Size>50</Size><Size>90</Size>") == 0 and len(joined) == n)
    check("started again: only what is missing is sent, in the same project", log == [("raw", "a.zip"), ("logout",)] and len(projects) == 1 and len(projects[0].flights) == 1)
print("ALL PASS" if not bad else f"{bad} FAILED"); sys.exit(bad > 0)
