"""HTTP layer: JSON API plus the static web app. No proxying of caller-supplied URLs."""
import base64
import gzip
import hmac
import json
import mimetypes
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

from . import config
from .service import BadRequest

CSP = ("default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; "
       "img-src 'self' data: https://tile.openstreetmap.org https://tiles.openseamap.org; connect-src 'self' https://unpkg.com https://tile.openstreetmap.org; "
       "object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
TYPES = {".webmanifest": "application/manifest+json", ".js": "text/javascript", ".svg": "image/svg+xml"}
GETS = ("clubs", "state", "series", "forecast", "session", "strategy", "briefing", "history", "similar")


def make_handler(service):
    static = {"/" + p.relative_to(config.WEB).as_posix(): p for p in config.WEB.rglob("*") if p.is_file() and not p.name.startswith(".")}
    static["/"] = config.WEB / "index.html"

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "hrw"

        def log_message(self, *a):
            pass

        def allowed(self):
            if not config.PASSWORD:
                return True
            try:
                given = base64.b64decode(self.headers.get("Authorization", "").split(" ", 1)[1]).split(b":", 1)[1]
            except (IndexError, ValueError):
                given = b""
            return hmac.compare_digest(given, config.PASSWORD.encode())

        def send(self, code, body, ctype, cache="no-store", extra=()):
            if len(body) > 1000 and "gzip" in self.headers.get("Accept-Encoding", "") and not ctype.startswith("image/png"):
                body = gzip.compress(body, 5)
                extra = list(extra) + [("Content-Encoding", "gzip")]
            self.send_response(code)
            for k, v in [("Content-Type", ctype), ("Content-Length", str(len(body))), ("Cache-Control", cache), ("Vary", "Accept-Encoding"),
                         ("X-Content-Type-Options", "nosniff"), ("Content-Security-Policy", CSP),
                         ("Referrer-Policy", "strict-origin-when-cross-origin")] + list(extra):
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def json(self, code, obj):
            self.send(code, json.dumps(obj, separators=(",", ":")).encode(), "application/json")

        def handle_any(self):
            u = urlsplit(self.path)
            if u.path == "/healthz":
                return self.json(200, dict(ok=True, now=int(time.time())))
            if not self.allowed():
                return self.send(401, b"Password required", "text/plain", extra=[("WWW-Authenticate", 'Basic realm="Harbour Race Weather"')])
            if u.path.startswith("/api/"):
                name = u.path[5:]
                try:
                    if self.command == "POST":
                        if name != "refresh":
                            return self.json(404, dict(error="not found"))
                        return self.json(200, dict(asked=service.collector.refresh(service.venue(dict(parse_qsl(u.query)))["state"]) if service.collector else []))
                    if name not in GETS:
                        return self.json(404, dict(error="not found"))
                    return self.json(200, getattr(service, name)(dict(parse_qsl(u.query))))
                except BadRequest as e:
                    return self.json(400, dict(error=str(e)))
                except OSError:
                    return self.json(502, dict(error="upstream source unavailable"))
                except Exception as e:
                    print("api error", name, repr(e))
                    return self.json(500, dict(error="internal error"))
            f = static.get(u.path)
            if not f or self.command == "POST":
                return self.send(404, b"Not found", "text/plain")
            ctype = TYPES.get(f.suffix) or mimetypes.guess_type(f.name)[0] or "application/octet-stream"
            self.send(200, f.read_bytes(), ctype + ("; charset=utf-8" if "text" in ctype else ""), "no-cache")

        def do_GET(self):
            self.handle_any()

        do_HEAD = do_GET

        def do_POST(self):
            n = self.headers.get("Content-Length", "0")
            if not n.isdigit() or int(n) > 10000:
                self.close_connection = True
                return self.json(413, dict(error="too large"))
            self.rfile.read(int(n))
            self.handle_any()

    return Handler


def serve(service, host, port):
    srv = ThreadingHTTPServer((host, port), make_handler(service))
    srv.daemon_threads = True
    return srv
