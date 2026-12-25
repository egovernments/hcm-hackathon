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


def _team(*counts):
    return dict(id="T1", so_far=sum(counts), people=[dict(code=f"D-{i}", so_far=n, silent=n == 0, days_silent=0) for i, n in enumerate(counts)])


class SmallCountTest(unittest.TestCase):
    def test_a_small_count_is_not_sent(self):
        (t,) = live.hide_small([_team(40, 3, 0)])
        big, small, zero = t["people"]
        self.assertEqual((small["so_far"], small["small"], small["hidden"]), (None, True, False))
        self.assertNotIn("3", str(small))
        self.assertEqual((zero["so_far"], zero["small"], zero["hidden"], zero["silent"]), (0, False, False, True))  # zero is unchanged

    def test_team_totals_are_unchanged(self):
        a, b = live.hide_small([_team(40, 3, 0), _team(40, 30)])
        self.assertEqual((a["so_far"], a["people_hidden"]), (43, True))
        self.assertEqual((b["so_far"], b["people_hidden"]), (70, False))
        self.assertEqual([(p["so_far"], p["small"], p["hidden"]) for p in b["people"]], [(40, False, False), (30, False, False)])

    def test_the_hidden_number_cannot_be_worked_out_from_the_rest(self):
        (t,) = live.hide_small([_team(40, 25, 3, 0)])
        self.assertEqual([(p["so_far"], p["small"], p["hidden"]) for p in t["people"]],
                         [(None, False, True), (None, False, True), (None, True, False), (0, False, False)])
        shown = sum(p["so_far"] for p in t["people"] if p["so_far"] is not None)
        self.assertEqual(shown, 0)  # the total minus what is shown is the sum of three people, not one person's count

    def test_the_limit_itself_is_shown(self):
        (t,) = live.hide_small([_team(live.SMALL, 9)])
        self.assertEqual([p["so_far"] for p in t["people"]], [live.SMALL, 9])

    def test_postgres_hides_a_small_count(self):
        rows = [("p1", "login-a", "2026-07-03", 70, AT_13), ("p1", "login-b", "2026-07-03", 2, AT_13)]
        v = live.postgres_live(read.ReadLayer(CAMPAIGN, lambda sql, params: rows), 2)
        t1 = v["teams"][0]
        self.assertEqual((v["small_below"], t1["so_far"], t1["people_hidden"]), (live.SMALL, 72, True))
        self.assertEqual(sorted((p["so_far"], p["small"], p["hidden"]) for p in t1["people"]), [(None, False, True), (None, True, False)])

    def test_the_silent_person_estimate_follows_the_same_limit(self):
        from service import evaluate, sample
        rules = rules_mod.load(Path(__file__).parent.parent / "service" / "rules.json")
        facts = dict(sample.day_facts(2), silent=[dict(person="D-21", team="T5", days=3, maybe_records=9, synced="4 of 5")])
        rec = next(r for r in evaluate.evaluate(rules, facts) if r["rule_id"] == "person_no_data")
        self.assertEqual(rec["evidence"][1]["value"], "fewer than 15")
        self.assertEqual(rec["at_stake"]["value"], 15)
        facts["silent"][0]["maybe_records"] = 120
        rec = next(r for r in evaluate.evaluate(rules, facts) if r["rule_id"] == "person_no_data")
        self.assertEqual((rec["evidence"][1]["value"], rec["at_stake"]["value"]), ("about 120", 120))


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
