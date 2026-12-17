"""A stand-in for the public bucket, to develop and test against: files of a folder by GET and HEAD, whole or by ONE byte range (a-b, a-, or the
last n: -n), and the list of them (/?list-type=2&prefix=...), open to pages of every origin, as the bucket of Data to Science answers. Not for the network: 127.0.0.1 only.
  python -I scripts/stream/range_server.py FOLDER [PORT=9009]"""
import http.server, mimetypes, os, re, sys, urllib.parse


class H(http.server.BaseHTTPRequestHandler):
    root = "."; protocol_version = "HTTP/1.1"; log = []
    def _head(s, code, extra):
        s.send_response(code); [s.send_header(k, v) for k, v in {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "range", "Accept-Ranges": "bytes", **extra}.items()]; s.end_headers()
    def do_OPTIONS(s): s._head(200, {"Content-Length": "0"})
    def do_HEAD(s): s.do_GET(False)
    def do_GET(s, body=True):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(s.path).query)
        if "list-type" in q:
            names = sorted(n for n in os.listdir(s.root) if n.startswith(q.get("prefix", [""])[0]) and os.path.isfile(os.path.join(s.root, n)))
            b = ('<?xml version="1.0"?><ListBucketResult>' + "".join(f"<Contents><Key>{n}</Key><Size>{os.path.getsize(os.path.join(s.root, n))}</Size></Contents>" for n in names) + "</ListBucketResult>").encode()
            s._head(200, {"Content-Type": "application/xml", "Content-Length": str(len(b))}); return body and s.wfile.write(b)
        p = os.path.realpath(os.path.join(s.root, s.path.split("?")[0].lstrip("/")))
        if not p.startswith(os.path.realpath(s.root) + os.sep) or not os.path.isfile(p): return s._head(404, {"Content-Length": "0"})
        n = os.path.getsize(p); a, b, code = 0, n - 1, 200; r = s.headers.get("Range"); extra = {"Content-Type": mimetypes.guess_type(p)[0] or "binary/octet-stream"}
        if r:
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", r)
            if not m or m.groups() == ("", ""): return s._head(416, {"Content-Length": "0"})
            a, b = (max(n - int(m[2]), 0), n - 1) if not m[1] else (int(m[1]), min(int(m[2]), n - 1) if m[2] else n - 1)
            if a >= n or b < a: return s._head(416, {"Content-Length": "0", "Content-Range": f"bytes */{n}"})
            code = 206; extra["Content-Range"] = f"bytes {a}-{b}/{n}"
        s._head(code, {**extra, "Content-Length": str(b - a + 1)})
        if body:
            with open(p, "rb") as f: f.seek(a); s.wfile.write(f.read(b - a + 1))
    def log_message(s, *a): pass


def serve(folder, port): H.root = folder; return http.server.ThreadingHTTPServer(("127.0.0.1", port), H)


if __name__ == "__main__":
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 9009; print(f"{sys.argv[1]} on http://127.0.0.1:{port}", flush=True); serve(sys.argv[1], port).serve_forever()
