"""  .venv/bin/python -m unittest tests.test_who_asks      a second; the data service is a stand-in."""
import dataclasses, json, os, threading, unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from tests import test_writer as whole  # sets where runs and records go
from writer.data import LensSource


class Asked(BaseHTTPRequestHandler):
    seen = []

    def do_GET(self):
        self.seen.append(dict(self.headers))
        got = json.dumps({"catalogue": {"measures": [], "dimensions": []}}).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(got))); self.end_headers(); self.wfile.write(got)

    def log_message(self, *a):
        pass


class WhoAsks(unittest.TestCase):
    """The audit page counts a question by its program. Without this name the writer's questions counted as a test program's."""
    def test_every_question_names_the_writer(self):
        s = ThreadingHTTPServer(("127.0.0.1", 0), Asked); threading.Thread(target=s.serve_forever, daemon=True).start()
        try:
            for who in (whole.demo("national"), whole.demo("partner"), dataclasses.replace(whole.demo("state"), token="made-up")):
                Asked.seen.clear()
                at = f"http://127.0.0.1:{s.server_port}"
                with mock.patch.dict(os.environ, WRITER_REHEARSAL_LENS=at, WRITER_MODEL=""):     # the writer asks no address it doesn't know
                    LensSource(who, base=at).may_ask()
                self.assertEqual([h.get("X-App") for h in Asked.seen], ["writer"])
                self.assertEqual("Authorization" in Asked.seen[0], bool(who.token))     # the name comes beside who is asking, never in its place
                self.assertEqual("X-Demo-Role" in Asked.seen[0], not who.token)
        finally:
            s.shutdown(); s.server_close()


if __name__ == "__main__":
    unittest.main()
