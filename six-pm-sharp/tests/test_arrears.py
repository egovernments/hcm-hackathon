import tempfile
import unittest
from pathlib import Path

from service import plan, rules, settings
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

    def test_a_day_after_today_is_refused(self):
        from service.days import Refused
        self.days.today = 1
        with self.assertRaises(Refused) as e:
            self.days.view(2)
        self.assertIn("has not started", str(e.exception))

    def test_a_team_card_and_the_plan_give_the_same_figure_for_tomorrow(self):
        v = self.days.view(2)
        targets = {t["id"]: t["target"] for t in v["plan"]["teams"]}
        seen = 0
        for r in v["recommendations"]:
            for e in r["evidence"]:
                if e["label"] == "tomorrow as is":
                    self.assertEqual(int(e["value"]), targets[r["key"].split(":")[-1]], r["key"])
                    seen += 1
        self.assertGreater(seen, 0)

    def test_arrears_are_never_negative(self):
        self.assertTrue(all(n >= 0 for n in self.days.view(2)["arrears"].values()))


def _facts(planned=300, done=300, capacity=460):
    return dict(day=2, total_days=4, teams=[dict(id="T1", name="Team 1", planned=planned, done=done, capacity=capacity, sync="ok")])


class ArrearsInTomorrowTest(unittest.TestCase):
    """Earlier arrears go into tomorrow's target in equal shares over the days left, never above what a team can do."""

    def test_an_equal_share_is_added_and_said_in_words(self):
        t = plan.build(_facts(), [], {}, owed=dict(T1=dict(arrears=101, days=2)))[0]
        self.assertEqual(t["target"], 300 + 51)
        self.assertEqual(t["parts"], ["101 not reached", "+51 tomorrow", "50 later"])
        self.assertIn("51 of the 101 still owed from earlier days", t["next"][0])
        self.assertEqual(t["owed"]["short"], 0)

    def test_the_share_stops_at_capacity_and_the_rest_is_short(self):
        t = plan.build(_facts(planned=400, done=400), [], {}, owed=dict(T1=dict(arrears=500, days=2)))[0]
        self.assertEqual(t["target"], 460)
        self.assertEqual(t["owed"], dict(arrears=500, days=2, taken=60, short=500 - 60 - 60, missed=500, tomorrow=60))
        c = plan.check(_facts(planned=400, done=400), [], {}, dict(adjust={}, moves=[]), owed=dict(T1=dict(arrears=500, days=2)))
        self.assertTrue(any(i.get("needs_days") and "extend the campaign" in i["text"] for i in c["items"]))

    def test_room_in_the_other_teams_means_move_work_not_more_days(self):
        facts = _facts(planned=400, done=400)
        facts["teams"].append(dict(id="T2", name="Team 2", planned=100, done=100, capacity=460, sync="ok"))
        c = plan.check(facts, [], {}, dict(adjust={}, moves=[]), owed=dict(T1=dict(arrears=500, days=2), T2=dict(arrears=0, days=2)))
        item = next(i for i in c["items"] if i.get("needs_moves"))
        self.assertIn("Team 1 cannot clear 380", item["text"])
        self.assertIn("room for 720", item["text"])
        self.assertFalse(any(i.get("needs_days") for i in c["items"]))

    def test_no_arrears_or_no_data_changes_nothing(self):
        self.assertEqual(plan.build(_facts(), [], {}, owed=dict(T1=dict(arrears=0, days=2)))[0]["target"], 300)
        quiet = _facts()
        quiet["teams"][0]["sync"] = "none"
        self.assertEqual(plan.build(quiet, [], {}, owed=dict(T1=dict(arrears=200, days=2)))[0]["target"], 300)

    def test_the_last_day_has_no_tomorrow_to_add_to(self):
        self.assertEqual(plan.build(_facts(), [], {}, owed=dict(T1=dict(arrears=200, days=0)))[0]["target"], 300)


if __name__ == "__main__":
    unittest.main()
