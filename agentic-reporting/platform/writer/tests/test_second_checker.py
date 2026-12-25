"""  .venv/bin/python -m unittest tests.test_second_checker      a few seconds; works on copies in a folder of its own."""
import asyncio, contextlib, io, json, shutil, tempfile, unittest
from pathlib import Path
from unittest import mock

from tests import test_writer as whole  # noqa: F401 -- sets where runs and records go, before the server is loaded
import server
from writer import second
from writer.checkers import claims

USE_CASE = Path(claims.__file__).resolve().parents[4]
CHECKER, SHARES = "ui/shared/claims/claims.ts", "app/catalogue/figures.mjs"


class SecondChecker(unittest.TestCase):
    """A release without one of these files used to start as if all were well, and stopped at the next report."""
    def health_with(self, *files):
        with tempfile.TemporaryDirectory(prefix="second-checker-") as d, mock.patch.object(claims, "CLAIMS", Path(d).resolve() / CHECKER), mock.patch.dict(second.SECOND, why=None):
            for f in files:
                (Path(d) / f).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(USE_CASE / f, Path(d) / f)
            said = io.StringIO()
            with contextlib.redirect_stderr(said):
                second.try_second()
            return json.loads(asyncio.run(server.health(None)).body), said.getvalue()

    def test_all_there(self):
        got, said = self.health_with(CHECKER, SHARES)
        self.assertEqual((got["ok"], got["secondChecker"], said), (True, "ready", ""))

    def test_a_missing_file_is_named(self):
        for there, missing in (((SHARES,), CHECKER), ((CHECKER,), SHARES)):
            got, said = self.health_with(*there)
            self.assertEqual((got["ok"], got["secondChecker"]), (False, f"can't work: {missing} is missing"))
            self.assertIn(missing, said)

    def test_before_it_was_tried(self):
        with mock.patch.dict(second.SECOND, why=None):
            self.assertEqual(json.loads(asyncio.run(server.health(None)).body)["secondChecker"], "being tried")


if __name__ == "__main__":
    unittest.main()
