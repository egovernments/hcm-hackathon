import copy
import unittest

from service import evaluate, rules, sample, settings

RULES = rules.load(settings.load({}).rules_path)


def ids(recs):
    return sorted({r["rule_id"] for r in recs})


class EvaluateTest(unittest.TestCase):
    def test_day_two_fires_all_nine_rules(self):
        recs = evaluate.evaluate(RULES, sample.day_facts(2))
        self.assertEqual(ids(recs), sorted(r["id"] for r in RULES["rules"]))

    def test_same_facts_give_the_same_result(self):
        a = evaluate.evaluate(RULES, sample.day_facts(2))
        b = evaluate.evaluate(RULES, sample.day_facts(2))
        self.assertEqual(a, b)

    def test_every_recommendation_has_its_six_parts(self):
        for day in sample.days():
            for r in evaluate.evaluate(RULES, sample.day_facts(day)):
                self.assertTrue(r["what"] and r["place"] and r["risk"] and r["actions"], r["key"])
                self.assertEqual(len(r["evidence"]), 3, r["key"])
                self.assertIsInstance(r["rule_version"], int)

    def test_the_list_is_ranked_by_severity_then_by_what_is_at_stake(self):
        order = dict(critical=0, high=1, medium=2)
        for day in sample.days():
            recs = evaluate.evaluate(RULES, sample.day_facts(day))
            self.assertEqual([r["rank"] for r in recs], list(range(1, len(recs) + 1)))
            self.assertEqual(recs, sorted(recs, key=lambda r: (order[r["severity"]], -r["at_stake"]["value"])))
            for r in recs:
                self.assertGreater(r["at_stake"]["value"], 0, r["key"])
                self.assertTrue(r["at_stake"]["unit"], r["key"])

    def test_a_bigger_shortfall_ranks_higher(self):
        facts = copy.deepcopy(sample.day_facts(2))
        base = {r["key"]: r["rank"] for r in evaluate.evaluate(RULES, facts)}
        next(v for v in facts["villages"] if v["place"] == "Village 12")["missed"] = 900
        after = {r["key"]: r["rank"] for r in evaluate.evaluate(RULES, facts)}
        self.assertLess(after["missed_children:Village 12"], base["missed_children:Village 12"])
        self.assertLess(after["missed_children:Village 12"], after["coverage_below_plan:T4"])

    def test_a_team_far_under_its_day_is_raised_even_when_the_gap_fits_tomorrow(self):
        facts = copy.deepcopy(sample.day_facts(2))
        t = next(t for t in facts["teams"] if t["id"] == "T1")
        t.update(planned=210, done=93)  # 44% of the day; 210 + 117 is under what a team can do in a day
        rec = next(r for r in evaluate.evaluate(RULES, facts) if r["key"] == "coverage_below_plan:T1")
        self.assertEqual(rec["severity"], "medium")
        self.assertEqual(rec["at_stake"], dict(value=117, unit="children short today"))
        self.assertEqual(rec["actions"][0]["label"], "Call the team lead to find the cause")
        self.assertFalse(any("fx" in a for a in rec["actions"]))  # nothing is moved: the plan already carries the gap
        t.update(done=130)  # 62%: above the low share, and the gap still fits
        self.assertNotIn("coverage_below_plan:T1", [r["key"] for r in evaluate.evaluate(RULES, facts)])

    def test_keys_are_unique_and_critical_comes_first(self):
        recs = evaluate.evaluate(RULES, sample.day_facts(2))
        self.assertEqual(len({r["key"] for r in recs}), len(recs))
        self.assertEqual(recs[0]["severity"], "critical")

    def test_rules_stay_quiet_below_their_thresholds(self):
        f = sample.day_facts(2)
        quiet = copy.deepcopy(f)
        for t in quiet["teams"]:
            t.update(done=t["planned"], sync="ok")
        quiet.update(villages=[dict(place="V", team="T1", missed=5, visited=300, days_running=1)],
                     refusals=[dict(place="V", team="T1", households=2, rate=0.5, places=1)],
                     outside=[dict(place="V", team="T1", records=3, people=1, minutes=5)],
                     stock=[dict(place="S", gap=1, share=0.001, days=1)],
                     silent=[dict(person="D-1", team="T1", days=1, maybe_records=10, synced="4 of 5")],
                     other_team=[dict(place="V", records=2, days_running=1, other_teams=1)],
                     done_before=sum(t["planned"] for t in quiet["teams"]))
        self.assertEqual(evaluate.evaluate(RULES, quiet), [])

    def test_late_data_clears_nothing_it_should_not(self):
        late = evaluate.evaluate(RULES, sample.day_facts(2, include_late=True))
        self.assertIn("nothing_received:T6", [r["key"] for r in late])

    def test_people_appear_by_code_only(self):
        for r in evaluate.evaluate(RULES, sample.day_facts(2)):
            if r["rule_id"] == "person_no_data":
                self.assertIn("D-21", r["place"])


if __name__ == "__main__":
    unittest.main()
