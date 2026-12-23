"""The plan before Day 1: what is not ready, and a plan for a day that allows for it."""
import json
import tempfile
import threading
import unittest
import urllib.request
from dataclasses import replace
from pathlib import Path

from service import planning, sample, settings
from service.server import build


def info(people, stock=None, target=1000, days=4, capacity=460):
    return dict(name="C", source="test", capacity=capacity, days=[dict(day=d, date=None) for d in range(1, days + 1)],
                teams=[dict(id=f"T{i + 1}", name=f"Team {i + 1}", target=target, people=p, stock_before=(stock or [None] * len(people))[i])
                       for i, p in enumerate(people)])


class PlanningTest(unittest.TestCase):
    def test_a_campaign_with_even_teams_and_stock_is_ready(self):
        p = planning.build(info([3, 3, 3], stock=[300, 300, 300]))
        self.assertEqual((p["ready"], p["uncertain"], p["not_ready"], p["points"], p["shared"]), (3, 0, 0, [], []))
        self.assertEqual((p["target"], p["per_day"], p["days"]), (3000, 750, 4))
        self.assertEqual([d["percent"] for d in p["schedule"]], [25, 50, 75, 100])
        self.assertTrue(all(t["suggested"] == t["per_day"] and not t["moves"] for t in p["teams"]))

    def test_a_team_without_people_is_not_ready_and_its_work_goes_to_teams_with_room(self):
        p = planning.build(info([4, 4, 0], stock=[300, 300, 300]))
        t3 = p["teams"][2]
        self.assertEqual((t3["state"], p["not_ready"]), ("not_ready", 1))
        self.assertIn("No people are assigned to Team 3", p["points"][0]["text"])
        moved = sum(m["n"] for m in t3["moves"])
        self.assertEqual(moved + t3["not_placed"], t3["per_day"])
        self.assertEqual(sum(t["suggested"] for t in p["teams"]) , p["per_day"])  # nothing is lost: what is not placed stays on the team's row
        self.assertEqual(p["not_placed"], t3["not_placed"])
        self.assertTrue(all(t["suggested"] <= t["can_do"] for t in p["teams"][:2]))

    def test_a_team_short_of_people_is_uncertain_with_what_to_do(self):
        p = planning.build(info([3, 3, 3, 2], stock=[300] * 4))
        t4 = p["teams"][3]
        self.assertEqual((t4["state"], t4["per_person"], p["middle_load"]), ("uncertain", 125, 83))
        self.assertIn("Add 1 person", t4["points"][0]["do"])
        self.assertEqual(t4["suggested"], t4["can_do"])
        self.assertEqual(sum(t["suggested"] for t in p["teams"]), p["per_day"])

    def test_stock_short_for_one_team_is_a_point_for_that_team(self):
        p = planning.build(info([3, 3, 3], stock=[300, 100, 0]))
        self.assertEqual([t["state"] for t in p["teams"]], ["ready", "uncertain", "uncertain"])
        self.assertIn("covers 100 of the 250", p["teams"][1]["points"][0]["text"])
        self.assertIn("No stock issue is recorded for Team 3", p["teams"][2]["points"][0]["text"])
        self.assertTrue(all(t["suggested"] == t["per_day"] for t in p["teams"]))  # stock does not move targets

    def test_no_stock_for_any_team_is_one_point_about_the_campaign(self):
        p = planning.build(info([3, 3, 3], stock=[0, 0, 0]))
        self.assertEqual((len(p["shared"]), p["points"], p["ready"]), (1, [], 3))
        self.assertIn("any team", p["shared"][0]["text"])

    def test_every_team_short_of_stock_is_one_point_with_the_totals(self):
        p = planning.build(info([3, 3, 3], stock=[0, 2, 0]))
        self.assertEqual((len(p["shared"]), p["points"]), (1, []))
        self.assertIn("covers 2 of the 750", p["shared"][0]["text"])

    def test_a_gap_too_small_to_call_is_not_raised(self):
        p = planning.build(dict(name="C", source="t", capacity=460, days=[dict(day=d, date=None) for d in range(1, 5)], teams=[
            dict(id=f"T{i}", name=f"Team {i}", target=t, people=3, stock_before=999) for i, t in enumerate((1003, 767, 754, 831, 724), 1)]))
        self.assertEqual((p["uncertain"], p["points"]), (1, p["points"]))
        self.assertEqual([t["state"] for t in p["teams"]], ["uncertain", "ready", "ready", "ready", "ready"])

    def test_stock_that_could_not_be_read_raises_nothing_and_is_marked(self):
        p = planning.build(info([3, 3]))
        self.assertEqual((p["stock_known"], p["points"], p["shared"]), (False, [], []))

    def test_points_are_listed_with_the_most_serious_first(self):
        p = planning.build(dict(sample.plan_info(), type="SMC"))
        self.assertEqual([x["level"] for x in p["points"]], ["not_ready", "uncertain", "uncertain", "uncertain"])
        self.assertEqual((p["ready"], p["uncertain"], p["not_ready"]), (2, 3, 1))

    def test_the_plan_is_served_for_each_campaign(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        server = build(replace(settings.load({}), host="127.0.0.1", port=0, store_path=Path(d.name) / "s.sqlite"))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_address[1]}"
        for path, kind in (("/api/plan", "SMC"), ("/api/c/sample-bednet/plan", "BEDNET")):
            with urllib.request.urlopen(base + path) as r:  # noqa: S310 - a local test server
                p = json.load(r)
            self.assertEqual((p["campaign_type"], p["today"], len(p["teams"]), p["not_ready"]), (kind, 2, 6, 1))


if __name__ == "__main__":
    unittest.main()
