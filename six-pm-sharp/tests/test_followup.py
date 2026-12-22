import sqlite3
import tempfile
import unittest
from pathlib import Path

from service import rules, sample, settings
from service.days import Days
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)
T6 = "nothing_received:T6"


def synced_later(day, include_late=False):
    """Sample facts, except that Team 6's data arrives by the second run."""
    facts = sample.day_facts(day, include_late=include_late)
    if include_late:
        for t in facts["teams"]:
            if t["id"] == "T6":
                t.update(done=350, sync="ok")
    return facts


class FollowUpTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.dir.name) / "s.sqlite")
        self.days = Days(self.store, RULES)

    def tearDown(self):
        self.dir.cleanup()

    def rec(self, view, key=T6):
        return next(r for r in view["recommendations"] if r["key"] == key)

    def test_waiting_until_the_next_run(self):
        v = self.days.decide(2, T6, 0)
        self.assertEqual(self.rec(v)["follow_up"], dict(status="waiting", check_by="19:00"))
        self.assertEqual(v["no_reply"], 0)

    def test_no_reply_comes_back_with_the_next_step(self):
        self.days.decide(2, T6, 0)
        v = self.days.run(2, include_late=True)
        f = self.rec(v)["follow_up"]
        self.assertEqual((f["status"], f["next_action"], f["next_label"]), ("no_reply", 1, "Call the team lead"))
        self.assertEqual(v["no_reply"], 1)
        v = self.days.decide(2, T6, 1)  # the supervisor takes the next step
        self.assertEqual(self.rec(v)["follow_up"]["status"], "waiting")
        v = self.days.run(2, include_late=True)
        self.assertEqual(self.rec(v)["follow_up"]["next_label"], "Stand down the team and share its work")

    def test_an_action_without_a_check_time_has_no_follow_up(self):
        v = self.days.decide(2, "refusals:Village 7", 0)
        self.assertIsNone(self.rec(v, "refusals:Village 7")["follow_up"])
        self.assertIsNone(self.rec(v, "stock_count_gap:Sub-centre North")["follow_up"])

    def test_a_risk_that_clears_is_listed_as_resolved(self):
        days = Days(self.store, RULES, facts_for=synced_later)
        days.decide(2, T6, 0)
        v = days.run(2, include_late=True)
        self.assertNotIn(T6, [r["key"] for r in v["recommendations"]])
        self.assertEqual((v["resolved"][0]["key"], v["resolved"][0]["action"], v["no_reply"]), (T6, "Notify team to sync", 0))
        self.assertTrue(any("no longer raised" in line for line in days.summary(2)["went_well"]))

    def test_a_store_made_before_follow_up_is_upgraded(self):
        path = Path(self.dir.name) / "old.sqlite"
        c = sqlite3.connect(path)
        c.execute("CREATE TABLE decision (day INTEGER NOT NULL, key TEXT NOT NULL, action INTEGER NOT NULL, note TEXT NOT NULL, "
                  "at TEXT NOT NULL, PRIMARY KEY (day, key))")
        c.execute("INSERT INTO decision VALUES (2, 'k', 1, '', 'then')")
        c.commit()
        c.close()
        self.assertEqual(Store(path).decisions(2)["k"]["run_no"], 0)


class SummaryTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.days = Days(Store(Path(self.dir.name) / "s.sqlite"), RULES)

    def tearDown(self):
        self.dir.cleanup()

    def test_day_summary_matches_the_day(self):
        self.days.decide(2, "coverage_below_plan:T4", 0, "agreed")
        s = self.days.summary(2)
        self.assertEqual(s["totals"], dict(planned=2160, done=1491, percent=69, teams=6, teams_met=2, teams_below=3, teams_no_data=1))
        self.assertEqual(len(s["went_well"]), 2)
        self.assertIn("Team 6 sent no data.", s["went_badly"])
        self.assertEqual([(d["key"], d["action"], d["note"]) for d in s["decided"]],
                         [("coverage_below_plan:T4", "Move part of its area to a team that is ahead", "agreed")])
        self.assertEqual(len(s["still_open"]) + len(s["decided"]), 9)
        self.assertEqual(s["plan"], dict(confirmed=False, version=None, total=2462))

    def test_campaign_summary_adds_up(self):
        c = self.days.campaign()
        self.assertEqual([(d["day"], d["done"]) for d in c["days"]], [(1, 1361), (2, 1491)])
        self.assertEqual((c["target"], c["done"], c["left"], c["percent"]), (10800, 2852, 7948, 26))
        self.assertEqual(c["finish_day"], 8)
        self.assertEqual(sum(t["done"] for t in c["teams"]), c["done"])
        self.assertEqual(c["arrived_later"], 0)

    def test_campaign_summary_counts_records_that_arrived_after_their_days_run(self):
        def more_from_day_one(day, include_late=False):
            facts = sample.day_facts(day, include_late=include_late)
            if day == 2:
                facts["done_before"] += 400  # 400 of Day 1's children reached the server after Day 1's run
            return facts

        c = Days(Store(Path(self.dir.name) / "late.sqlite"), RULES, facts_for=more_from_day_one).campaign()
        self.assertEqual([(d["day"], d["done"]) for d in c["days"]], [(1, 1361), (2, 1491)])
        self.assertEqual((c["arrived_later"], c["done"], c["left"]), (400, 3252, 7548))
        self.assertEqual(c["finish_day"], 7)  # the same sum as the will-not-finish rule: 10800 / (3252 / 2)
        self.assertEqual(c["days"][1]["open"], 9)


if __name__ == "__main__":
    unittest.main()
