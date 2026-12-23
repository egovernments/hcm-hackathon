import tempfile
import unittest
from pathlib import Path

from service import rules, settings
from service.days import Days
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)


class ArrearsTest(unittest.TestCase):
    """What a team planned on earlier days and did not reach is shown on the days after, team by team."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.days = Days(Store(Path(self.dir.name) / "s.sqlite"), RULES)

    def tearDown(self):
        self.dir.cleanup()

    def test_the_first_day_has_no_arrears(self):
        self.assertEqual(sum(self.days.view(1)["arrears"].values()), 0)

    def test_day_two_shows_what_day_one_left_unreached(self):
        one, two = self.days.view(1), self.days.view(2)
        for t in one["teams"]:
            self.assertEqual(two["arrears"][t["id"]], 0 if t["sync"] == "none" else max(0, t["planned"] - t["done"]), t["id"])
        self.assertGreater(sum(two["arrears"].values()), 0)

    def test_arrears_are_never_negative(self):
        self.assertTrue(all(n >= 0 for n in self.days.view(2)["arrears"].values()))


if __name__ == "__main__":
    unittest.main()
