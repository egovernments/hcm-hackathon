"""A stand-in for the report service's internal endpoints, for tests.

Each path answers from a script of (status, body[, delay seconds]); the last entry repeats.
Every request is recorded as (path, headers, body). Listens on 127.0.0.1 only.
"""
from __future__ import annotations

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class StubService:
    def __init__(self) -> None:
        self.scripts: dict[str, list[tuple]] = {}
        self.requests: list[tuple[str, dict, dict]] = []
        self._lock = threading.Lock()
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if length else b""
                try:
                    body = json.loads(raw or b"{}")
                except ValueError:
                    body = {"_raw": raw.decode(errors="replace")}
                with stub._lock:
                    stub.requests.append((self.path, dict(self.headers), body))
                    script = stub.scripts.get(self.path)
                    entry = (script.pop(0) if len(script) > 1 else script[0]) if script else (404, {})
                status, payload, *rest = entry
                if rest:
                    time.sleep(rest[0])
                data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def log_message(self, *args) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self.port = self._server.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def script(self, path: str, *responses: tuple) -> None:
        with self._lock:
            self.scripts[path] = list(responses)

    def calls(self, path: str) -> list[dict]:
        with self._lock:
            return [body for p, _, body in self.requests if p == path]

    def __enter__(self) -> StubService:
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self._server.shutdown()
        self._server.server_close()


def run(run_id: str, status: str, stage: str | None = None, attempt: int | None = 1,
        failure_code: str | None = None, retryable: bool = False) -> dict:
    """A status answer in the proposed shape."""
    body = {"runId": run_id, "status": status, "attempt": attempt, "retryable": retryable}
    if stage:
        body["stage"] = stage
    if failure_code:
        body["failureCode"] = failure_code
    return {"ResponseInfo": {"status": "successful"}, "run": body}
