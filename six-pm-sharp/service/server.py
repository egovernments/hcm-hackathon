"""HTTP server: health, the rules, and the supervisor screen. Standard library only."""
import json
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import rules as rules_mod
from .settings import Settings


def make_handler(settings: Settings, rules: dict):
    mock_dir = settings.mock_dir.resolve()

    class Handler(BaseHTTPRequestHandler):
        def _json(self, body, status=200):
            data = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _file(self, rel):
            target = (mock_dir / rel).resolve()
            # Serve only files inside the screen folder.
            if mock_dir not in target.parents or not target.is_file():
                return self._json({"error": "not found"}, 404)
            data = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path == "/health":
                return self._json({
                    "status": "ok",
                    "data_source": settings.data_source,
                    "rules_version": rules["version"],
                    "rules": len(rules["rules"]),
                })
            if path == "/api/rules":
                return self._json(rules)
            if path.startswith("/api/"):
                return self._json({"error": "not found"}, 404)
            return self._file("index.html" if path == "/" else path.lstrip("/"))

        def log_message(self, fmt, *args):  # keep request logs short; never log headers
            print("%s %s" % (self.address_string(), fmt % args))

    return Handler


def build(settings: Settings) -> ThreadingHTTPServer:
    rules = rules_mod.load(settings.rules_path)
    return ThreadingHTTPServer((settings.host, settings.port), make_handler(settings, rules))
