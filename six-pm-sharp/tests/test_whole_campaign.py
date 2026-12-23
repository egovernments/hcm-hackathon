"""One campaign from the plan before Day 1 to its last day, on made-up data that arrives the way teams send it.

Every place where a next best action appears is walked once: the open points before the start, the hourly check, the
evening list, the supervisor's own message, the plan and its notices, late data, arrears, the extension and the last day.
The situations are those of docs/whole-campaign-check.md."""
import os
import tempfile
import unittest

from service import rules as rules_mod
from service.days import Days, Refused
from service.practice import Practice
from service.settings import load
from service.store import Store


def campaign():
    rules = rules_mod.load(load({}).rules_path)
    p = Practice()
    d = Days(Store(os.path.join(tempfile.mkdtemp(), "p.db")), rules, facts_for=p.day_facts, today=1, known_days=p.days, live_for=p.live, allow_reset=True,
             campaign=dict(key="practice", name="Practice campaign", type="SMC"), hour_facts_for=p.hour_facts, plan_for=p.plan_info)
    p.attach(d)
    return p, d


def decide_all(d, day):
    """Take the suggested action of every open risk, as a supervisor in a hurry would."""
    for r in d.view(day)["recommendations"]:
        if not r.get("decision"):
            d.decide(day, r["key"], 0, by="supervisor")


def ids(view):
    return [r["rule_id"] for r in view["recommendations"]]


def team(view, tid):
    return next(t for t in view["plan"]["teams"] if t["id"] == tid)


class WholeCampaignTest(unittest.TestCase):
    def test_from_the_plan_to_the_last_day(self):
        p, d = campaign()

        # Day 0: a team short of people and a team short of stock are open points, each with what to do.
        p.set_plan(["short_people", "stock_short"])
        plan = d.plan()
        self.assertEqual((plan["ready"], plan["uncertain"], plan["not_ready"]), (4, 2, 0))
        self.assertEqual(sorted(x["team"] for x in plan["points"]), ["T3", "T4"])
        self.assertTrue(all(x["do"] for x in plan["points"]))
        self.assertEqual(sum(t["suggested"] for t in plan["teams"]), plan["per_day"])  # work is moved, none is dropped

        # Day 1, during the day: refusals reach the threshold in the afternoon and raise one alert, not one an hour.
        p.set_today(["no_sync", "refusals"])
        self.assertEqual(d.check(1, 11)["new"], [])
        self.assertEqual([a["rule_id"] for a in d.check(1, 17)["new"]], ["refusals"])
        self.assertEqual(d.check(1, 18)["new"], [])

        # Day 1, evening: the list is ranked, the silent team first; its day is unknown, not zero.
        v = d.view(1)
        self.assertEqual(ids(v), ["nothing_received", "will_not_finish", "refusals"])
        self.assertEqual([r["rank"] for r in v["recommendations"]], [1, 2, 3])
        self.assertIn("not arrived", team(v, "T6")["next"][0])
        self.assertEqual(team(v, "T6")["target"], 360)

        # A message of the supervisor's own reaches the team at once; the decisions become lines of the team's plan.
        d.add_own(1, "Go to Village 7 with the mobiliser first", team="T1", by="supervisor")
        self.assertEqual(sorted(n["to_kind"] for n in d.notices(1)["notices"]), ["facility", "team"])
        decide_all(d, 1)
        self.assertIn("Go to Village 7 with the mobiliser first", team(d.view(1), "T1")["next"])
        d.confirm(1, by="supervisor")
        sent = [n for n in d.notices(1)["notices"] if n["version"] == 1]
        self.assertEqual((sum(n["to_kind"] == "team" for n in sent), sum(n["to_kind"] == "facility" for n in sent)), (6, 1))
        self.assertEqual(d.view(1, published=True)["plan"]["published"]["not_synced"], ["T6"])  # the reader is told what the plan did not know

        # Day 2: Team 6 never sent Day 1, so that day now counts as owed and the plan says why.
        p.next_day(["late_data", "far_behind", "missed_children"])
        v = d.view(2)
        self.assertEqual(v["arrears"]["T6"], 360)
        self.assertIn("its data never arrived", team(v, "T6")["next"][0])
        self.assertLessEqual(team(v, "T6")["target"], 460)  # never more than the team can do in a day
        self.assertEqual(next(r for r in v["recommendations"] if r["rule_id"] == "will_not_finish")["state"], "came_back")
        with self.assertRaises(Refused):
            d.decide(1, v["recommendations"][0]["key"], 0)  # a closed day is not changed any more

        # A team that is behind hands work only to a team with room, and only as much as that team can take.
        move = next(r for r in v["recommendations"] if r["key"] == "coverage_below_plan:T4")["actions"][0]
        receiver = next(t for t in move["fx"] if move["fx"][t] > 0)
        self.assertIn(receiver, ["T1", "T2", "T5"])
        self.assertLessEqual(move["fx"][receiver], 100)

        # The plan is confirmed without Team 3's late data; when the data comes the plan is flagged, not changed.
        decide_all(d, 2)
        d.confirm(2, by="supervisor")
        v = d.run(2, include_late=True)
        self.assertNotIn("coverage_below_plan:T3", [r["key"] for r in v["recommendations"]])
        self.assertEqual(v["plan"]["new_data"]["version"], 1)
        self.assertIn("T3", [t["id"] for t in v["plan"]["new_data"]["teams"]])
        self.assertFalse(v["plan"]["confirmed"])
        d.confirm(2, by="supervisor")
        self.assertEqual(d.view(2)["plan"]["published"]["version"], 2)

        # Day 3: every team is behind. Nobody has room, so moving work is not suggested to anyone.
        p.next_day(["all_slow", "stock_gap", "silent_person"])
        v = d.view(3)
        behind = [r for r in v["recommendations"] if r["rule_id"] == "coverage_below_plan"]
        self.assertEqual(len(behind), 6)
        for r in behind:
            self.assertEqual([a["label"] for a in r["actions"]], ["Add a person to the team", "Escalate for an extra team", "Keep with the team"])
            self.assertIn("No other team has room", r["what"])
        self.assertEqual(sorted(set(ids(v)) - {"coverage_below_plan"}), ["person_no_data", "stock_count_gap", "will_not_finish"])

        # The campaign is extended: the target stays, what is left is spread over the days left, nobody above capacity.
        before = d.campaign()["target"]
        d.extend(1, "the campaign is behind", by="supervisor")
        v = d.view(3)
        self.assertEqual((d.campaign()["target"], v["total_days"]), (before, 6))
        self.assertEqual(v["plan"]["check"]["problems"], 0)
        self.assertTrue(all("days left after the extension" in t["next"][0] for t in v["plan"]["teams"]))
        decide_all(d, 3)
        d.confirm(3, by="supervisor")

        # Day 4: an action that touches a person's pay is never taken without a second confirmation.
        p.next_day(["outside_area", "other_team"])
        v = d.view(4)
        self.assertEqual(ids(v), ["outside_assigned_area", "another_team_here"])
        pay = next(r for r in v["recommendations"] if r["rule_id"] == "outside_assigned_area")
        exclude = next(i for i, a in enumerate(pay["actions"]) if "payment" in a["label"])
        with self.assertRaises(Refused):
            d.decide(4, pay["key"], exclude, by="supervisor")
        d.decide(4, pay["key"], exclude, confirmed=True, by="supervisor")
        decide_all(d, 4)
        d.confirm(4, by="supervisor")

        # Each day's target and result are kept together, with where the target came from.
        ledger = {x["day"]: x for x in d.schedule()}
        self.assertEqual((ledger[1]["target"], ledger[1]["achieved"]), (2160, 1819))
        self.assertEqual({t["basis"] for t in ledger[4]["teams"]}, {"plan of Day 3, version 1"})

        # The last day: there is no next day, so no plan can be confirmed; what is left is said.
        p.next_day([])
        d.confirm(5, by="supervisor")
        p.next_day([])
        v = d.view(6)
        self.assertTrue(v["plan"]["last_day"])
        self.assertEqual(v["plan"]["left"], d.campaign()["left"])
        with self.assertRaises(Refused) as last:
            d.confirm(6, by="supervisor")
        self.assertIn("last day", str(last.exception))
        self.assertFalse(d.view(5)["plan"]["last_day"])

        # The campaign summary adds up over all six days.
        c = d.campaign()
        self.assertEqual((c["today"], c["total_days"], c["planned_days"], len(c["days"])), (6, 6, 5, 6))
        self.assertEqual(c["done"] + c["left"], max(c["target"], c["done"]))
        self.assertEqual(sum(t["done"] for t in c["teams"]), sum(x["done"] for x in c["days"]))


if __name__ == "__main__":
    unittest.main()
