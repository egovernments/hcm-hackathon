import unittest
from dataclasses import replace
from datetime import date

from service import clickhouse as ch
from service import evaluate, plan, rules, settings

RULES = rules.load(settings.load({}).rules_path)
SETTINGS = replace(settings.load({}), tenant="tt", campaign_number="CMP-TEST", supervisor_node="NODE", cycle_start=date(2026, 6, 18),
                   cycle_days=4, today_day=3)


class FakeDatabase:
    """Answers each query from made-up rows, and records what was asked."""

    def __init__(self, **rows):
        self.rows, self.asked = rows, []

    def __call__(self, sql, params):
        self.asked.append((sql, params))
        name = next(k for k, v in vars(ch).items() if k.startswith("Q_") and v is sql)
        return self.rows.get(name, [])


def database(**extra):
    rows = dict(
        Q_TARGETS=[dict(area="b", target="2000"), dict(area="a", target="1600"), dict(area="c", target="1200")],
        Q_PROGRESS=[dict(area="a", day="2026-06-18", done="400"), dict(area="a", day="2026-06-19", done="410"), dict(area="a", day="2026-06-20", done="200"),
                    dict(area="b", day="2026-06-18", done="500"), dict(area="b", day="2026-06-19", done="480"), dict(area="b", day="2026-06-20", done="500")],
        Q_SYNC=[dict(area="a", total="300", late="150", last="2026-06-21 02:00:00"), dict(area="b", total="700", late="0", last="2026-06-20 09:00:00")],
        Q_PEOPLE=[dict(area="a", people="3", today="2"), dict(area="b", people="4", today="4")],
        Q_SILENT=[dict(area="a", person="1f3a", last_day="2026-06-18", per_day="60")],
    )
    rows.update(extra)
    rows["Q_TARGETS"] = sorted(rows["Q_TARGETS"], key=lambda r: r["area"])
    return FakeDatabase(**rows)


class ReaderTest(unittest.TestCase):
    def test_facts_have_the_shape_the_rules_expect(self):
        f = ch.Reader(SETTINGS, database()).day_facts(3)
        self.assertEqual((f["source"], f["day"], f["total_days"], f["today"]), ("clickhouse", 3, 4, 3))
        a, b, c = f["teams"]
        self.assertEqual((a["id"], a["name"], a["planned"], a["capacity"]), ("A1", "Area 1", 400, 512))
        self.assertEqual((b["planned"], b["done"], b["sync"], b["last"]), (500, 500, "ok", "09:00"))
        self.assertEqual((c["done"], c["sync"]), (0, "none"))
        self.assertEqual(f["done_before"], 400 + 410 + 500 + 480)

    def test_late_work_is_left_out_of_the_first_run_and_counted_in_the_second(self):
        first = ch.Reader(SETTINGS, database()).day_facts(3)["teams"][0]
        self.assertEqual((first["done"], first["late_done"], first["sync"]), (100, 200, "late"))
        second = ch.Reader(SETTINGS, database()).day_facts(3, include_late=True)["teams"][0]
        self.assertEqual((second["done"], second["sync"]), (200, "ok"))

    def test_people_appear_by_code_only(self):
        f = ch.Reader(SETTINGS, database()).day_facts(3)
        self.assertEqual(f["silent"], [dict(person="P-1f3a", team="A1", days=2, maybe_records=120, synced="2 of 3")])

    def test_every_query_is_scoped_and_no_value_is_pasted_into_the_sql(self):
        db = database()
        ch.Reader(SETTINGS, db).day_facts(3)
        self.assertEqual(len(db.asked), 7)
        for sql, params in db.asked:
            self.assertEqual((params["tenant"], params["campaign"], params["node"]), ("tt", "CMP-TEST", "NODE"))
            self.assertNotIn("CMP-TEST", sql)
            self.assertNotIn("NODE'", sql)
            self.assertTrue(sql.lstrip().startswith("SELECT"))
            self.assertIn("GROUP BY" if "count()" not in sql else "count()", sql)  # aggregates only

    def test_days_after_today_and_missing_targets_are_refused(self):
        with self.assertRaises(KeyError):
            ch.Reader(SETTINGS, database()).day_facts(4)
        with self.assertRaises(ch.ReadError):
            ch.Reader(SETTINGS, database(Q_TARGETS=[])).day_facts(3)

    def test_the_rules_and_the_plan_run_on_these_facts(self):
        f = ch.Reader(SETTINGS, database(Q_STOCK=[dict(counts="2", gap="30", expected="600")])).day_facts(3)
        recs = evaluate.evaluate(RULES, f)
        keys = [r["key"] for r in recs]
        self.assertIn("nothing_received:A3", keys)
        self.assertIn("coverage_below_plan:A1", keys)
        self.assertIn("stock_count_gap:Facilities in this area", keys)
        self.assertNotIn("person_no_data:P-1f3a", keys)  # 2 days silent, the rule needs 3
        check = plan.check(f, recs, {}, dict(adjust={}, moves=[]))
        self.assertEqual(check["total"], check["suggested"])

    def test_the_data_source_needs_the_login_and_the_campaign(self):
        env = {"CLICKHOUSE_HOST": "h", "CLICKHOUSE_USER": "u", "CLICKHOUSE_PASSWORD": "made-up-value"}
        self.assertEqual(settings.load(env).data_source, "sample")
        env.update(HCM_TENANT="tt", HCM_CAMPAIGN="c", HCM_SUPERVISOR_AREA="n", HCM_CYCLE_START="2026-06-18", HCM_TODAY="3")
        s = settings.load(env)
        self.assertEqual((s.data_source, s.cycle_start, s.today_day), ("clickhouse", date(2026, 6, 18), 3))
        self.assertNotIn("made-up-value", repr(s))


if __name__ == "__main__":
    unittest.main()
