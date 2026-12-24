"""Without the file that holds the date of the data there is no report and no service. Files would count from today."""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from exporter import finished, model, policy
from tests.test_last_data import CAMPAIGN, StandIn

FIXED = 'packs:\n  - { pack: ./packs/campaign/pack.yaml, now: "2026-09-01T00:00:00Z", tenant: ng.state }\n'


class Settings(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup); self.file = Path(d.name) / "lenspack.yaml"
        p = mock.patch.object(policy, "LENS_CONFIG", self.file); p.start(); self.addCleanup(p.stop)

    def make(self):
        q = {"kind": "breakdown", "measure": "records", "dimension": "facility", "limit": 5, "filters": []}
        return model.build({"title": "Visits", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": [{"id": "a", "title": "Visits", "show": "table", "query": q}]}, "national", StandIn(), "pdf")

    def test_the_fixed_date_is_the_date_of_the_report(self):
        self.file.write_text(FIXED)
        self.assertEqual(policy.lens_config(), {"now": "2026-09-01T00:00:00Z", "tenant": "ng.state"})
        self.assertEqual(self.make()["now"], "2026-09-01T00:00:00Z")

    def test_without_a_date_there_is_no_report(self):
        for text in (None, "", "packs: [", "packs: 3", "packs: []", FIXED.replace('now: "2026-09-01T00:00:00Z", ', "")):
            with self.subTest(text):
                self.file.unlink(missing_ok=True)
                if text is not None:
                    self.file.write_text(text)
                self.assertRaises(policy.NoSettings, policy.lens_config)
                self.assertRaises(policy.NoSettings, self.make)

    def test_only_dev_null_says_there_is_no_fixed_date(self):
        with mock.patch.object(policy, "LENS_CONFIG", Path("/dev/null")):
            self.assertEqual(policy.lens_config(), {"now": None, "tenant": None})

    def test_the_catalogue_must_be_there_and_the_last_whole_one_does_while_it_is_rewritten(self):
        c = self.file.with_name("catalogue.json")
        with mock.patch.object(policy, "CATALOGUE", c):
            self.assertRaises(policy.NoSettings, policy.catalogue)
            for text in ("{}", "[]", "null", '{"reports": []}'):
                c.write_text(text); self.assertRaises(policy.NoSettings, policy.catalogue)
            book = {"measures": [], "entities": [], "reports": [{"title": "One"}]}
            c.write_text(json.dumps(book)); self.assertEqual(policy.catalogue(), book)
            with contextlib.redirect_stderr(io.StringIO()):
                c.write_text('{"rep'); self.assertEqual(policy.catalogue()["reports"][0]["title"], "One")

    def test_broken_while_it_runs_our_own_get_files_and_partners_none(self):
        """The file itself breaks, on a copy of this test's own. What the sharing service still has doesn't matter: a partner's file is refused here too."""
        self.file.write_text(FIXED); c = self.file.with_name("whole.json"); c.write_bytes(policy.CATALOGUE.read_bytes())
        self.assertTrue(c.resolve().is_relative_to(Path(tempfile.gettempdir()).resolve()))
        whole = c.read_bytes(); log = io.StringIO()
        marks = lambda b: [x.get("partnerSafe") for x in [*b["measures"], *(f for e in b["entities"] for f in e.get("fields") or []), *(s for r in b["reports"] for s in r.get("sections") or [])]]
        with mock.patch.object(policy, "CATALOGUE", c), mock.patch.object(policy, "made_up", lambda _: True), contextlib.redirect_stderr(log):
            before = marks(policy.catalogue()); self.assertGreater(before.count(True), 50); policy.must_be_open()
            for n, text in enumerate((None, b"", b"{ half", b"[]", b"null", b"{}"), 1):
                with self.subTest(text):
                    c.unlink() if text is None else c.write_bytes(text)
                    self.assertEqual(set(marks(policy.catalogue())), {False}); self.assertEqual(len(marks(policy.catalogue())), len(before))
                    self.assertEqual(self.make()["title"], "Visits")
                    for role, audience in (("partner", "partner"), ("partner", "internal"), ("national", "partner")):
                        lens = StandIn(); self.assertRaises(policy.NoSettings, model.build, {"title": "Visits", "audience": audience, "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": []}, role, lens, "pdf")
                    letter = {"version": 1, "lang": "en", "title": "A letter for our partner", "header": ["Made-up data"], "blocks": [{"type": "heading", "text": "Hello"}]}
                    self.assertRaises(policy.NoSettings, finished.check, letter, policy.config()["finished"], "partner")
                    self.assertEqual(log.getvalue().count("SETTINGS MISSING"), n)
                    c.write_bytes(whole); self.assertEqual(marks(policy.catalogue()), before); policy.must_be_open(); self.assertEqual(log.getvalue().count("whole again"), n)

    def test_the_service_does_not_start_without_it(self):
        env = {**os.environ, "EXPORT_LENS_CONFIG": str(self.file), "EXPORT_HOST": "127.0.0.1", "EXPORT_PORT": "0", "EXPORT_LENS": "http://127.0.0.1:1", "PYTHONDONTWRITEBYTECODE": "1"}
        r = subprocess.run([sys.executable, "server.py"], cwd=policy.ROOT, env=env, capture_output=True, text=True, timeout=30)
        self.assertNotEqual(r.returncode, 0)
        self.assertRegex(r.stderr, r"^hack-export does not start: .*lenspack\.yaml.* is missing[^\n]*\n$")
        self.assertNotIn("hack-export on", r.stdout)


if __name__ == "__main__":
    unittest.main()
