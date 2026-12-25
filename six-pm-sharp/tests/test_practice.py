"""The practice campaign: situations picked for the plan and for each day raise what they should."""
import os
import tempfile
import unittest

from service import rules as rules_mod
from service.days import Days, Refused
from service.practice import DAY, PLAN, Practice
from service.settings import load
from service.store import Store

EXPECT = dict(no_sync="nothing_received", late_data="coverage_below_plan", far_behind="coverage_below_plan", all_slow="will_not_finish",
              missed_children="missed_children", refusals="refusals", outside_area="outside_assigned_area", stock_gap="stock_count_gap",
              silent_person="person_no_data", other_team="another_team_here")


def make():
    rules = rules_mod.load(load({}).rules_path)
    p = Practice()
    d = Days(Store(os.path.join(tempfile.mkdtemp(), "p.db")), rules, facts_for=p.day_facts, today=1, known_days=p.days, live_for=p.live, allow_reset=True,
             campaign=dict(key="practice", name="Practice campaign", type="SMC"), hour_facts_for=p.hour_facts, plan_for=p.plan_info)
    p.attach(d)
    return p, d


class PracticeTest(unittest.TestCase):
    def test_a_day_with_nothing_picked_raises_nothing(self):
        p, _ = make()
        v = p.view()
        self.assertEqual((v["today"], v["days"][0]["risks"]), (1, []))
        self.assertEqual((v["plan"]["ready"], v["plan"]["points"]), (6, []))

    def test_every_day_situation_raises_its_risk(self):
        p, d = make()
        self.assertEqual(set(EXPECT), set(DAY))
        for key, rule in EXPECT.items():
            p.set_today([key])
            ids = [r["rule_id"] for r in d.view(1)["recommendations"]]
            self.assertIn(rule, ids, key)

    def test_every_plan_situation_opens_a_point(self):
        p, _ = make()
        for key in PLAN:
            v = p.set_plan([key])
            self.assertEqual(len(v["plan"]["points"]) >= 1 and v["plan"]["ready"], 5, key)

    def test_next_day_keeps_the_day_before_and_counts_it(self):
        p, d = make()
        p.set_today(["far_behind"])
        v = p.next_day(["no_sync"])
        self.assertEqual((v["today"], d.today, [x["day"] for x in v["days"]]), (2, 2, [1, 2]))
        self.assertEqual([k["key"] for k in v["days"][0]["picked"]], ["far_behind"])
        self.assertEqual(d.view(2)["run"]["number"], 1)
        self.assertEqual(p.day_facts(2)["done_before"], sum(t["done"] for t in p.day_facts(1)["teams"]))
        with self.assertRaises(Refused):
            d.decide(1, "x", "y")  # Day 1 is closed now
        self.assertEqual(len(d.live(2)["teams"]), 6)

    def test_last_day_and_extension(self):
        p, d = make()
        for _ in range(4):
            p.next_day([])
        self.assertFalse(p.view()["can_start_next"])
        with self.assertRaises(Refused):
            p.next_day([])
        d.extend(2, "practice")
        self.assertTrue(p.view()["can_start_next"])
        self.assertEqual(p.next_day(["all_slow"])["today"], 6)

    def test_restart_and_unknown_situation(self):
        p, d = make()
        p.set_plan(["no_people"])
        p.next_day(["refusals"])
        with self.assertRaises(Refused):
            p.set_plan([])  # the plan is fixed once Day 2 has started
        with self.assertRaises(Refused):
            p.set_today(["nope"])
        v = p.restart()
        self.assertEqual((v["today"], d.today, v["plan"]["picked"], v["days"][0]["risks"]), (1, 1, [], []))


if __name__ == "__main__":
    unittest.main()
