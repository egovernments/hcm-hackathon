import unittest

from service import evaluate, plan, rules, sample, settings

RULES = rules.load(settings.load({}).rules_path)
NONE = dict(adjust={}, moves=[])


def setup(day=2):
    facts = sample.day_facts(day)
    return facts, evaluate.evaluate(RULES, facts)


class PlanTest(unittest.TestCase):
    def test_plan_is_planned_plus_carried_work(self):
        facts, recs = setup()
        teams = {t["id"]: t for t in plan.build(facts, recs, {})}
        self.assertEqual(teams["T4"]["target"], 360 + (360 - 187))
        self.assertEqual(teams["T1"]["target"], 360 - 12)       # ahead today
        self.assertEqual(teams["T2"]["target"], 360)            # within the 5% buffer
        self.assertEqual(teams["T6"]["target"], 360)            # no data: kept as planned

    def test_every_team_is_told_what_to_do_next(self):
        facts, recs = setup()
        teams = {t["id"]: t for t in plan.build(facts, recs, {})}
        self.assertTrue(all(t["next"] for t in teams.values()))
        self.assertEqual(teams["T2"]["next"], ["Reach 360 children: as planned."])
        self.assertEqual(teams["T4"]["next"], ["Reach 533 children: 360 planned and 173 not reached today."])
        self.assertEqual(teams["T1"]["next"], ["Reach 348 children: 360 planned, 12 already done ahead of plan."])
        self.assertEqual(teams["T6"]["next"], ["Reach 360 children: today's data has not arrived, so the plan is unchanged.",
                                               "Sync your devices before starting."])

    def test_next_follows_the_decisions_in_rank_order(self):
        facts, recs = setup()
        decided = {r["key"]: dict(action=0) for r in recs}
        for t in plan.build(facts, recs, decided, dict(adjust=dict(T2=10), moves=[])):
            self.assertTrue(t["next"][0].startswith(f"Reach {t['target']} children: "), t["id"])
            self.assertEqual(t["next"][-len(t["tell"]):] if t["tell"] else [], t["tell"], t["id"])
        t2 = next(t for t in plan.build(facts, recs, {}, dict(adjust=dict(T2=10), moves=[])) if t["id"] == "T2")
        self.assertEqual(t2["next"], ["Reach 370 children: as planned. Then 10 more set by your supervisor."])
        moved = {t["id"]: t["next"][0] for t in plan.build(facts, recs, {"coverage_below_plan:T4": dict(action=0)})}
        self.assertEqual(moved["T4"], "Reach 460 children: 360 planned and 173 not reached today. Then hand over 73 (coverage below plan, Team 4).")
        self.assertIn("Then take on 73 (coverage below plan, Team 4).", " ".join(moved.values()))

    def test_a_move_between_teams_keeps_the_total(self):
        facts, recs = setup()
        before = sum(t["target"] for t in plan.build(facts, recs, {}))
        key = "coverage_below_plan:T4"
        after = plan.build(facts, recs, {key: dict(action=0)})
        self.assertEqual(sum(t["target"] for t in after), before)
        self.assertEqual({t["id"]: t["target"] for t in after}["T4"], 460)

    def test_adding_a_person_raises_capacity_not_target(self):
        facts, recs = setup()
        t4 = {t["id"]: t for t in plan.build(facts, recs, {"coverage_below_plan:T4": dict(action=1)})}["T4"]
        self.assertEqual((t4["target"], t4["capacity"]), (533, 550))

    def test_instruction_goes_to_the_team_concerned(self):
        facts, recs = setup()
        teams = {t["id"]: t for t in plan.build(facts, recs, {"missed_children:Village 12": dict(action=0)})}
        self.assertTrue(teams["T4"]["tell"])
        self.assertFalse(teams["T1"]["tell"])

    def test_check_with_no_changes_has_no_problem(self):
        facts, recs = setup()
        c = plan.check(facts, recs, {}, NONE)
        self.assertEqual(c["problems"], 0)
        self.assertEqual(c["total"], c["suggested"])

    def test_500_typed_for_50_is_blocked_with_a_fix(self):
        facts, recs = setup()
        c = plan.check(facts, recs, {}, dict(adjust={}, moves=[{"from": "T4", "to": "T2", "n": 500}]))
        problems = [i for i in c["items"] if i["level"] == "problem"]
        self.assertEqual(len(problems), 1)
        self.assertEqual(problems[0]["fix"], dict(kind="remove_moves_to", team="T2"))
        self.assertEqual(c["total"], c["suggested"])

    def test_taking_more_than_a_team_has_is_blocked(self):
        facts, recs = setup()
        c = plan.check(facts, recs, {}, dict(adjust={}, moves=[{"from": "T1", "to": "T2", "n": 400}]))
        self.assertTrue(any(i["level"] == "problem" and i.get("team") == "T1" for i in c["items"]))

    def test_over_capacity_team_gets_a_better_split(self):
        facts, recs = setup()
        tips = [i for i in plan.check(facts, recs, {}, NONE)["items"] if i["level"] == "tip"]
        self.assertEqual(tips[0]["fix"], {"kind": "move", "from": "T4", "to": "T1", "n": 73})
        applied = plan.check(facts, recs, {}, dict(adjust={}, moves=[{"from": "T4", "to": "T1", "n": 73}]))
        self.assertFalse(any("above the most" in i["text"] for i in applied["items"]))

    def test_tips_do_not_offer_the_same_room_twice(self):
        facts, recs = setup(1)
        tips = [i["fix"] for i in plan.check(facts, recs, {}, NONE)["items"] if i["level"] == "tip"]
        self.assertEqual(sum(f["n"] for f in tips if f["to"] == "T1"), 2)

    def test_children_left_out_are_flagged(self):
        facts, recs = setup()
        c = plan.check(facts, recs, {}, dict(adjust={"T2": -50}, moves=[]))
        self.assertTrue(any("leave 50 children out" in i["text"] for i in c["items"]))

    def test_open_critical_risk_is_a_warning_not_a_block(self):
        facts, recs = setup()
        c = plan.check(facts, recs, {}, NONE)
        self.assertTrue(any("critical" in i["text"] for i in c["items"]))
        decided = plan.check(facts, recs, {"nothing_received:T6": dict(action=1)}, NONE)
        self.assertFalse(any("critical" in i["text"] for i in decided["items"]))


if __name__ == "__main__":
    unittest.main()
