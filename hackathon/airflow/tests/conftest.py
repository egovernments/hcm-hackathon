import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

DAGS = Path(__file__).resolve().parent.parent / "dags"
sys.path.insert(0, str(DAGS))
os.environ.setdefault("AIRFLOW__CORE__LOAD_EXAMPLES", "False")

TOKEN = "unit-test-credential"


class Stub:
    def __init__(self):
        self.replies = []
        self.calls = []
        self.server = HTTPServer(("127.0.0.1", 0), self._handler())
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def _handler(self):
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                stub.calls.append((self.path, self.headers.get("Authorization"), body))
                if self.headers.get("Authorization") != f"Bearer {TOKEN}":
                    code, payload = 404, {"code": "NOT_FOUND"}
                else:
                    code, payload = stub.replies.pop(0) if len(stub.replies) > 1 else stub.replies[0]
                data = json.dumps(payload).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        return Handler

    def reply(self, *replies):
        self.replies = list(replies)
        self.calls.clear()


@pytest.fixture
def stub(monkeypatch):
    s = Stub()
    port = s.server.server_address[1]

    def connection(password=TOKEN):
        monkeypatch.setenv(
            "AIRFLOW_CONN_REPORT_SERVICE_INTERNAL",
            json.dumps({
                "conn_type": "http", "host": "127.0.0.1", "schema": "http", "port": port,
                "password": password, "extra": {"base_path": "/base"},
            }),
        )

    connection()
    s.connection = connection
    yield s
    s.server.shutdown()
