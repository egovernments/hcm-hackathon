import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path

from service import settings
from service.server import build


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.TemporaryDirectory()
        cls.server = build(replace(settings.load({}), host="127.0.0.1", port=0, store_path=Path(cls.dir.name) / "s.sqlite"))
        cls.base = "http://127.0.0.1:%d" % cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.dir.cleanup()

    def get(self, path):
        with urllib.request.urlopen(self.base + path) as r:
            return r.status, r.headers.get("Content-Type"), r.read()

    def test_health(self):
        status, ctype, body = self.get("/health")
        data = json.loads(body)
        self.assertEqual(status, 200)
        self.assertIn("application/json", ctype)
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["data_source"], "sample")
        self.assertEqual((data["today"], data["days"]), (2, [1, 2]))  # the screen asks which day is today
        self.assertEqual(data["rules"], 9)

    def test_rules_endpoint(self):
        data = json.loads(self.get("/api/rules")[2])
        self.assertEqual(len(data["rules"]), 9)

    def test_screen_is_served(self):
        status, ctype, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn("text/html", ctype)
        self.assertIn(b"Close the day", body)

    def test_unknown_api_path_is_404(self):
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.get("/api/nope")
        self.assertEqual(e.exception.code, 404)

    def test_cannot_read_outside_the_screen_folder(self):
        for path in ("/../service/rules.json", "/..%2Fservice%2Frules.json", "/../Dockerfile"):
            with self.assertRaises(urllib.error.HTTPError) as e:
                self.get(path)
            self.assertEqual(e.exception.code, 404, path)


if __name__ == "__main__":
    unittest.main()
