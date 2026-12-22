import tempfile
import unittest
from pathlib import Path

from service import live, read
from service import rules as rules_mod
from service.days import Days, Refused
from service.store import Store

CAMPAIGN = dict(tenant="zz", campaign_id="c-1", days=[dict(day=1, date="2026-07-02"), dict(day=2, date="2026-07-03")],
                teams=[dict(id="T1", name="Team 1", project_id="p1", target=400, staff=2), dict(id="T2", name="Team 2", project_id="p2", target=301, staff=1)])
AT_13 = read._ms(read.date(2026, 7, 3), 13)
ROWS = [("p1", "login-a", "2026-07-02", 90, AT_13 - 86400000), ("p1", "login-b", "2026-07-02", 80, AT_13 - 86400000),
        ("p1", "login-a", "2026-07-03", 70, AT_13), ("p2", "login-c", "2026-07-02", 60, AT_13 - 86400000)]


class LiveTest(unittest.TestCase):
    def test_sample_people_add_up_to_their_team(self):
        for day in (1, 2):
            v = live.sample_live(day)
            self.assertEqual((v["as_of"], v["day_share"], v["hours_left"]), ("14:00", 0.6, 4))
            for t in v["teams"]:
                self.assertEqual(sum(p["so_far"] for p in t["people"]), t["so_far"])
        day2 = live.sample_live(2)
        self.assertEqual(sum(t["so_far"] for t in day2["teams"]), 939)
        self.assertEqual([p["code"] for t in day2["teams"] if not t["silent"] for p in t["people"] if p["silent"]], ["D-21"])

    def test_postgres_counts_per_team_and_person(self):
        asked = []

        def run(sql, params):
            asked.append((sql, params))
            return ROWS

        v = live.postgres_live(read.ReadLayer(CAMPAIGN, run), 2)
        t1, t2 = v["teams"]
        self.assertEqual((v["source"], v["done_before"], v["total_days"]), ("postgres", 230, 2))
        self.assertEqual((t1["planned"], t1["so_far"], t1["silent"], t1["last"]), (200, 70, False, "13:00"))
        self.assertEqual(sorted((p["so_far"], p["silent"], p["days_silent"]) for p in t1["people"]), [(0, True, 1), (70, False, 0)])
        self.assertEqual((t2["planned"], t2["so_far"], t2["silent"]), (151, 0, True))
        sql, params = asked[0]
        self.assertIn("zz.project_task", sql)
        self.assertEqual(params["cut"], read._ms(read.date(2026, 7, 3), 14))  # nothing after 14:00 is counted

    def test_no_login_leaves_the_module(self):
        v = live.postgres_live(read.ReadLayer(CAMPAIGN, lambda sql, params: ROWS), 2)
        self.assertNotIn("login-", str(v))


class DaysLiveAndResetTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.rules = rules_mod.load(Path(__file__).parent.parent / "service" / "rules.json")

    def tearDown(self):
        self.dir.cleanup()

    def days(self, **kw):
        from service import sample
        real = lambda day, include_late=False: dict(sample.day_facts(day, include_late), source="postgres")  # noqa: E731
        return Days(Store(Path(self.dir.name) / "s.sqlite"), self.rules, facts_for=real, **kw)

    def test_live_is_refused_where_the_source_has_none(self):
        with self.assertRaises(Refused) as e:
            self.days(live_for=None).live(2)
        self.assertEqual(e.exception.status, 404)
        with self.assertRaises(Refused):
            self.days().live(9)

    def test_real_data_reset_needs_the_demo_switch(self):
        d = self.days()
        key = d.view(2)["recommendations"][0]["key"]
        d.decide(2, key, 0)
        with self.assertRaises(Refused):
            d.reset(2)
        d.store.close() if hasattr(d.store, "close") else None
        d = self.days(allow_reset=True)
        self.assertEqual(d.reset(2)["open"], len(d.view(2)["recommendations"]))
        d.store.close() if hasattr(d.store, "close") else None
