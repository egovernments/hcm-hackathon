import tempfile
import unittest
from pathlib import Path

from service import rules, settings
from service.days import Days
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)


class LateDataAfterConfirmTest(unittest.TestCase):
    """A plan confirmed on partial data, then data that arrives late: the plan is flagged, never changed on its own."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.days = Days(Store(Path(self.dir.name) / "s.sqlite"), RULES)

    def tearDown(self):
        self.dir.cleanup()

    def target(self, view, team):
        return next(t["target"] for t in view["plan"]["teams"] if t["id"] == team)

    def test_the_confirmed_version_says_which_teams_had_not_synced(self):
        v = self.days.confirm(2)
        self.assertTrue(v["plan"]["confirmed"])
        self.assertEqual(v["plan"]["published"]["not_synced"], ["T6"])
        self.assertIsNone(v["plan"]["new_data"])

    def test_late_data_flags_the_plan_and_shows_what_moved(self):
        first = self.days.confirm(2)
        was = self.target(first, "T3")
        v = self.days.run(2, include_late=True)
        now = self.target(v, "T3")
        self.assertNotEqual(was, now)
        self.assertFalse(v["plan"]["confirmed"])
        self.assertEqual(v["plan"]["new_data"]["version"], 1)
        self.assertIn(dict(id="T3", name="Team 3", was=was, now=now), v["plan"]["new_data"]["teams"])
        self.assertEqual(v["plan"]["published"]["version"], 1)  # nothing was overwritten

    def test_the_reader_of_the_confirmed_plan_keeps_the_version_that_was_sent(self):
        first = self.days.confirm(2)
        self.days.run(2, include_late=True)
        seen = self.days.view(2, published=True)
        self.assertEqual(self.target(seen, "T3"), self.target(first, "T3"))
        sent = next(t for t in first["plan"]["teams"] if t["id"] == "T3")
        self.assertEqual(next(t for t in seen["plan"]["teams"] if t["id"] == "T3")["next"], sent["next"])

    def test_confirming_again_makes_version_two_and_clears_the_flag(self):
        self.days.confirm(2)
        self.days.run(2, include_late=True)
        v = self.days.confirm(2)
        self.assertEqual([x["version"] for x in v["plan"]["versions"]], [1, 2])
        self.assertTrue(v["plan"]["confirmed"])
        self.assertIsNone(v["plan"]["new_data"])
        self.assertEqual(self.target(self.days.view(2, published=True), "T3"), self.target(v, "T3"))

    def test_a_run_that_changes_no_target_leaves_the_plan_confirmed(self):
        self.days.confirm(2)
        v = self.days.run(2)
        self.assertTrue(v["plan"]["confirmed"])
        self.assertIsNone(v["plan"]["new_data"])


if __name__ == "__main__":
    unittest.main()
