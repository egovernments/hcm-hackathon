"""No test of this service falls back to live. Run without addresses in a process of its own, where every connection is refused and noted."""
import os
import re
import subprocess
import sys
import unittest
from datetime import date
from pathlib import Path

from tests.where import NoAddress, Nowhere, address

HERE = Path(__file__).parent
ASK = """
import importlib, socket, sys, time
tried = []
def no(self, to): tried.append(to); raise OSError("closed for this test")
socket.socket.connect = socket.socket.connect_ex = no
from tests.where import NoAddress
from exporter.lens import Lens, Person
for name in sys.argv[1:]:
    m = importlib.import_module(f"tests.{name}")
    for k in ("LENS", "SERVICE"):
        if hasattr(m, k):
            try: f"{getattr(m, k)}/api"; print("FALLS BACK", name, k)
            except NoAddress: pass
try: Lens(Person(role="national", name="national"), time.monotonic() + 5).pack(); print("FALLS BACK Lens")
except NoAddress as e: print(e)
from tests import test_onevalue, test_stored
for ask in (lambda: test_onevalue.asked("SMC", ["treated"]), lambda: next(iter(test_stored.specs())) and test_stored.made(next(iter(test_stored.specs())), "partner", "partner", "docx")):
    try: ask(); print("FALLS BACK", ask)
    except NoAddress: pass
print("TRIED", tried)
"""


class Where(unittest.TestCase):
    def test_without_an_address_every_test_file_stops_and_asks_nobody(self):
        names = sorted(p.stem for p in HERE.glob("test_*.py") if p.stem != "test_where")
        env = {k: v for k, v in os.environ.items() if not k.startswith("EXPORT_")}
        r = subprocess.run([sys.executable, "-B", "-c", ASK, *names], cwd=HERE.parent, env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn("Nothing was asked: EXPORT_LENS is not set.", r.stdout)
        self.assertNotIn("FALLS BACK", r.stdout)
        self.assertIn("TRIED []", r.stdout)

    def test_only_where_py_reads_the_addresses(self):
        for p in HERE.glob("*.py"):
            if p.name not in ("where.py", "test_where.py"):
                self.assertIsNone(re.search(r"environ(\.get\(|\[)[\"']EXPORT_(LENS|URL)", p.read_text()), p.name)

    def test_live_only_with_todays_date(self):
        live = {"EXPORT_LENS": "http://127.0.0.1:8535"}
        for env, good in ((live, False), ({**live, "EXPORT_LIVE_OK": "2026-12-01"}, False), ({**live, "EXPORT_LIVE_OK": date.today().isoformat()}, True), ({"EXPORT_LENS": "http://127.0.0.1:18535/"}, True), ({"EXPORT_LENS": "nonsense"}, False), ({}, False)):
            with self.subTest(env=sorted(env)):
                a = address("EXPORT_LENS", env)
                self.assertEqual(isinstance(a, Nowhere), not good)
                if not good:
                    self.assertRaises(NoAddress, lambda: a + "/api")


if __name__ == "__main__":
    unittest.main()
