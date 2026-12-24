import unittest
from datetime import date, datetime, timedelta

from service import evaluate, read, rules, settings

RULES = rules.load(settings.load({}).rules_path)
CAMPAIGN = dict(
    tenant="zz", campaign_id="c-1", campaign_name="Test campaign",
    days=[dict(day=1, date="2026-07-02"), dict(day=2, date="2026-07-03"), dict(day=3, date="2026-07-04")],
    teams=[dict(id="T1", name="Team 1", project_id="p1", target=600), dict(id="T2", name="Team 2", project_id="p2", target=601)])


def ms(day, hour, minute=0):
    return read._ms(date.fromisoformat(day), hour, minute)


class Fake:
    """Stands in for the database: answers each named query from canned rows and records what was asked."""

    def __init__(self, **rows):
        self.rows, self.calls = rows, []

    def __call__(self, sql, params):
        name = next(k for k, q in read.QUERIES.items() if q.format(s="zz") == sql)
        self.calls.append((name, sql, params))
        return self.rows.get(name, [])


class ReadLayerTest(unittest.TestCase):
    def layer(self, **rows):
        self.fake = Fake(**rows)
        return read.ReadLayer(CAMPAIGN, self.fake, now=lambda: datetime(2026, 7, 10, 12, tzinfo=read.IST))

    def test_days_come_from_the_campaign_file(self):
        self.assertEqual(self.layer().days(), [1, 2, 3])
        with self.assertRaises(KeyError):
            self.layer().day_facts(9)

    def test_the_run_sees_only_what_had_arrived_by_six(self):
        layer = self.layer(team_days=[("p1", "2026-07-03", 200, 150, 152, ms("2026-07-03", 17, 40)),
                                      ("p1", "2026-07-02", 180, 180, 180, ms("2026-07-02", 17, 0)),
                                      ("p2", "2026-07-03", 90, 90, 95, ms("2026-07-03", 16, 5))])
        f = layer.day_facts(2)
        t1, t2 = f["teams"]
        self.assertEqual((t1["planned"], t1["done"], t1["sync"], t1["late_done"], t1["last"]), (200, 150, "late", 200, "17:40"))
        self.assertEqual((t2["planned"], t2["done"], t2["sync"], t2["last"]), (201, 90, "ok", "16:05"))
        self.assertEqual((f["day"], f["total_days"], f["source"], f["done_before"]), (2, 3, "postgres", 180))
        cut = self.fake.calls[0][2]["cut"]
        self.assertEqual(cut, ms("2026-07-03", 18))

    def test_a_team_with_nothing_received_says_how_long_ago_it_last_sent(self):
        f = self.layer(team_days=[("p1", "2026-07-02", 100, 100, 100, ms("2026-07-02", 16, 0))]).day_facts(2)
        t1, t2 = f["teams"]
        self.assertEqual((t1["sync"], t1["done"], t1["last"], t1["hours_since"]), ("none", 0, "yesterday 16:00", 26))
        self.assertEqual((t2["sync"], t2["last"]), ("none", "no data yet"))
        self.assertNotIn("hours_since", t2)

    def test_include_late_counts_everything_that_has_arrived(self):
        layer = self.layer(team_days=[("p1", "2026-07-03", 200, 200, 200, ms("2026-07-04", 9, 0))])
        f = layer.day_facts(2, include_late=True)
        self.assertEqual((f["teams"][0]["done"], f["teams"][0]["sync"]), (200, "ok"))
        self.assertGreater(self.fake.calls[0][2]["cut"], ms("2026-07-09", 0))

    def test_people_are_shown_by_a_code_never_by_login(self):
        rows = [("p1", "login-a", "2026-07-02", 60), ("p1", "login-a", "2026-07-03", 0), ("p1", "login-a", "2026-07-04", 0),
                ("p1", "login-b", "2026-07-02", 50), ("p1", "login-b", "2026-07-04", 40)]
        f = self.layer(worker_days=rows).day_facts(3)
        self.assertEqual(len(f["silent"]), 1)
        p = f["silent"][0]
        self.assertEqual((p["team"], p["days"], p["maybe_records"], p["synced"]), ("T1", 2, 120, "1 of 2"))
        self.assertRegex(p["person"], r"^D-[0-9A-F]{4}$")
        self.assertNotIn("login", repr(f))
        self.assertEqual(read.person_code("c-1", "login-a"), p["person"])

    def test_refusals_stock_and_outside_are_mapped_to_teams(self):
        f = self.layer(refusals=[("p2", "LOC_7", 6, 40)], stock=[("HF_1", 30, 1000, 2)],
                       outside=[("p1", "LOC_9", 26, 1, 95)]).day_facts(2)
        self.assertEqual(f["refusals"], [dict(place="LOC_7", team="T2", households=6, rate=0.15, places=1)])
        self.assertEqual(f["stock"], [dict(place="Facility HF_1", gap=30, share=0.03, days=2)])
        self.assertEqual(f["outside"], [dict(place="LOC_9", team="T1", records=26, people=1, minutes=95)])

    def test_outcomes_of_the_day_are_counted_by_status(self):
        f = self.layer(outcomes=[("ADMINISTRATION_SUCCESS", 300), ("BENEFICIARY_REFUSED", 4), ("VISITED", 12), ("INELIGIBLE", 3),
                                 ("CLOSED_HOUSEHOLD", 5), ("SOMETHING_NEW", 2)]).day_facts(2)
        self.assertEqual(f["outcomes"], dict(delivered=300, refused=4, closed=5, visited=12, ineligible=3, other=2))
        self.assertEqual(self.layer().day_facts(2)["outcomes"], dict(delivered=0, refused=0, closed=0, visited=0, ineligible=0, other=0))

    def test_a_record_sent_twice_is_counted_once(self):
        self.layer().day_facts(2)
        for name, sql, _ in self.fake.calls:
            if "project_task" in sql:
                self.assertNotIn("count(*)", sql, name)
                self.assertIn("count(DISTINCT COALESCE(", sql, name)
                self.assertIn("clientreferenceid", sql, name)
        self.assertIn("count(DISTINCT task_id)", read.QUERIES["outside"])

    def test_every_count_of_records_skips_deleted_rows(self):
        for name, sql in read.QUERIES.items():
            if "project_task" in sql:
                self.assertIn("NOT COALESCE(", sql, name)
                self.assertIn("isdeleted, false)", sql, name)

    def test_records_with_no_area_are_kept_and_said_in_a_plain_sentence(self):
        f = self.layer(no_area=[(7,)], outcomes=[("ADMINISTRATION_SUCCESS", 300)], refusals=[("p2", "?", 6, 40)]).day_facts(2)
        self.assertEqual(len(f["not_read"]), 3)
        self.assertIn("7 records have no area and are counted for the team only.", f["not_read"])
        self.assertEqual(f["outcomes"]["delivered"], 300)
        self.assertEqual(f["refusals"], [dict(place="area not recorded", team="T2", households=6, rate=0.15, places=1)])
        one = self.layer(no_area=[(1,)]).day_facts(2)["not_read"]
        self.assertIn("1 record has no area and is counted for the team only.", one)
        for rows in ([], [(0,)], [(None,)]):
            self.assertEqual(len(self.layer(no_area=rows).day_facts(2)["not_read"]), 2)
        self.assertIn("LEFT JOIN", read.QUERIES["no_area"])
        self.assertIn("LEFT JOIN", read.QUERIES["refusals"])

    def test_what_is_not_read_is_listed_and_left_empty(self):
        f = self.layer().day_facts(1)
        self.assertEqual((f["villages"], f["other_team"]), ([], []))
        self.assertEqual(len(f["not_read"]), 2)

    def test_every_query_is_limited_to_the_teams_and_only_reads(self):
        self.layer().day_facts(2)
        self.assertEqual({c[0] for c in self.fake.calls}, set(read.QUERIES))
        for _, sql, params in self.fake.calls:
            self.assertEqual(params["ids"], ["p1", "p2"])
            self.assertTrue(sql.strip().upper().startswith("SELECT"))
            self.assertIn("count(", sql.lower())
            for word in ("insert ", "update ", "delete ", "drop ", "alter ", ";"):
                self.assertNotIn(word, sql.lower())

    def test_the_rules_run_on_these_facts(self):
        f = self.layer(team_days=[("p1", "2026-07-02", 100, 100, 100, ms("2026-07-02", 16, 0))]).day_facts(2)
        keys = [r["key"] for r in evaluate.evaluate(RULES, f)]
        self.assertIn("nothing_received:T1", keys)

    def test_last_time_wording(self):
        d = date(2026, 7, 3)
        self.assertEqual(read._last(ms("2026-07-03", 9, 5), d), "09:05")
        self.assertEqual(read._last(ms("2026-07-02", 9, 5), d), "yesterday 09:05")
        self.assertEqual(read._last(ms("2026-07-01", 9, 5), d - timedelta(days=0)), "01 Jul 09:05")


class PostgresSettingsTest(unittest.TestCase):
    FULL = {"PGHOST": "h", "PGDATABASE": "d", "PGUSER": "u", "PGPASSWORD": "not-a-real-password"}

    def test_postgres_with_a_full_login(self):
        self.assertEqual(settings.load(self.FULL).data_source, "postgres")

    def test_sample_with_a_partial_login(self):
        self.assertEqual(settings.load({"PGHOST": "h", "PGUSER": "u"}).data_source, "sample")

    def test_the_password_is_not_shown(self):
        self.assertNotIn("not-a-real-password", repr(settings.load(self.FULL)))


if __name__ == "__main__":
    unittest.main()
