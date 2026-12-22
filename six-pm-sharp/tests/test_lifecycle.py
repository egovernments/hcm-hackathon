import tempfile
import unittest
from pathlib import Path

from service import rules, sample, settings
from service.days import Days
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)
V12 = "missed_children:Village 12"
T6 = "nothing_received:T6"


class LifecycleTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.dir.name) / "s.sqlite")
        self.days = Days(self.store, RULES)

    def tearDown(self):
        self.dir.cleanup()

    def rec(self, view, key):
        return next(r for r in view["recommendations"] if r["key"] == key)

    def test_a_risk_first_raised_today_is_new_and_open(self):
        r = self.rec(self.days.view(2), T6)
        self.assertEqual((r["state"], r["history"]["tag"], r["history"]["label"]), ("open", "new", "New today"))
        self.assertEqual(r["history"]["last"], None)

    def test_a_risk_raised_on_an_earlier_day_came_back(self):
        # Day 2 is opened first: Day 1 has no run yet and must still be counted.
        v = self.days.view(2)
        h = self.rec(v, V12)["history"]
        self.assertEqual((h["tag"], h["label"], h["first_day"], h["days_raised"]), ("came_back", "Came back, day 2", 1, 2))
        self.assertEqual(self.rec(v, V12)["state"], "came_back")
        self.assertEqual(v["came_back"], sum(1 for r in v["recommendations"] if r["state"] == "came_back"))
        self.assertGreater(v["came_back"], 0)

    def test_it_says_what_was_decided_the_last_time(self):
        days = Days(self.store, RULES, today=1)  # decide on Day 1 while it is today
        days.decide(1, V12, 0)
        label = self.rec(days.view(1), V12)["actions"][0]["label"]
        h = self.rec(self.days.view(2), V12)["history"]
        self.assertEqual(h["last"], dict(day=1, action=label))

    def test_deciding_moves_it_out_of_came_back_and_keeps_the_history(self):
        before = self.days.view(2)["came_back"]
        v = self.days.decide(2, V12, len(self.rec(self.days.view(2), V12)["actions"]) - 1)
        r = self.rec(v, V12)
        self.assertIn(r["state"], ("decided", "waiting"))
        self.assertEqual(r["history"]["tag"], "came_back")
        self.assertEqual(v["came_back"], before - 1)

    def test_no_reply_is_came_back_and_waiting_is_waiting(self):
        v = self.days.decide(2, T6, 0)
        self.assertEqual(self.rec(v, T6)["state"], "waiting")
        v = self.days.run(2, include_late=True)
        self.assertEqual(self.rec(v, T6)["state"], "came_back")
        self.assertEqual(self.rec(v, T6)["history"]["tag"], "new")

    def test_the_first_day_has_nothing_that_came_back(self):
        v = self.days.view(1)
        self.assertEqual(v["came_back"], 0)
        self.assertTrue(all(r["history"]["tag"] == "new" for r in v["recommendations"]))

    def test_own_recommendations_are_never_came_back(self):
        days = Days(self.store, RULES, today=1)
        days.add_own(1, "Check the cold box")
        v = self.days.add_own(2, "Call the district store")
        own = [r for r in v["recommendations"] if r["rule_id"] == "own"]
        self.assertTrue(own and all(r["history"]["tag"] == "new" for r in own))

    def test_the_day_summary_lists_what_came_back(self):
        s = self.days.summary(2)
        back = {r["key"]: r for r in s["came_back"]}
        self.assertIn(V12, back)
        self.assertEqual((back[V12]["first_day"], back[V12]["days_raised"]), (1, 2))
        self.assertEqual(self.days.summary(1)["came_back"], [])

    def test_history_survives_a_restart(self):
        self.days.view(2)
        again = Days(Store(self.store.path), RULES)
        self.assertEqual(self.rec(again.view(2), V12)["history"]["label"], "Came back, day 2")


if __name__ == "__main__":
    unittest.main()
