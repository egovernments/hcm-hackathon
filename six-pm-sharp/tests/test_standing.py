"""Two faults found by reading the code on 24 December: the same rule twice in one place, and a decision that outlives its action."""
import copy
import tempfile
import unittest
from pathlib import Path

from service import evaluate, rules, sample, settings
from service.days import Days
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)


class TwoFindingsInOnePlaceTest(unittest.TestCase):
    def facts(self):
        f = sample.day_facts(2)
        again = copy.deepcopy(f["refusals"][0])
        again["team"] = next(t["id"] for t in f["teams"] if t["id"] != again["team"])  # another team, the same village
        f["refusals"].append(again)
        return f

    def test_each_keeps_its_own_card_and_key(self):
        recs = [r for r in evaluate.evaluate(RULES, self.facts()) if r["rule_id"] == "refusals"]
        self.assertEqual(len(recs), 2)
        self.assertEqual(len({r["key"] for r in recs}), 2)

    def test_the_day_opens_and_both_can_be_decided(self):
        with tempfile.TemporaryDirectory() as d:
            days = Days(Store(Path(d) / "s.sqlite"), RULES, facts_for=lambda day, include_late=False: self.facts() if day == 2 else sample.day_facts(day))
            keys = [r["key"] for r in days.view(2)["recommendations"] if r["rule_id"] == "refusals"]
            for k in keys:
                days.decide(2, k, 0)
            decided = [r for r in days.view(2)["recommendations"] if r["rule_id"] == "refusals" and r["decision"]]
            self.assertEqual(len(decided), 2)


class DecisionOutlivesItsActionTest(unittest.TestCase):
    def test_a_decision_is_dropped_when_a_later_run_offers_other_actions_under_its_number(self):
        with tempfile.TemporaryDirectory() as d:
            store = Store(Path(d) / "s.sqlite")
            days = Days(store, RULES)
            rec = days.view(2)["recommendations"][0]
            days.decide(2, rec["key"], 0)
            self.assertEqual(store.decisions(2)[rec["key"]]["label"], rec["actions"][0]["label"])
            self.assertTrue(next(r for r in days.view(2)["recommendations"] if r["key"] == rec["key"])["decision"])
            # the same number now names another action, as after a run in which no team has room any more
            changed = {rec["key"]: dict(store.decisions(2)[rec["key"]], label="Another action")}
            self.assertEqual(Days._standing([rec], changed), {})
            self.assertEqual(Days._standing([rec], store.decisions(2)), store.decisions(2))

    def test_a_decision_stored_before_labels_were_kept_still_stands(self):
        rec = dict(key="k", actions=[dict(label="A")])
        old = {"k": dict(action=0, note="", at="", run_no=1, by="", label="")}
        self.assertEqual(Days._standing([rec], old), old)


if __name__ == "__main__":
    unittest.main()
