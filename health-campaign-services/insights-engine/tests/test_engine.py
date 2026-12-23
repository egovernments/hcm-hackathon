"""Needs an empty ClickHouse (CLICKHOUSE_URL) and Postgres (INSIGHTS_DATABASE_URL).
It drops and recreates tables, so never point it at a shared database."""
import copy
import os
import unittest
import urllib.request
from datetime import date
from pathlib import Path
from unittest.mock import patch

from engine import clickhouse, ruleset, sqlgen
from engine.brief import brief
from engine.campaign import Campaign
from engine.run import run
from engine.store import Store

HERE = Path(__file__).resolve().parent.parent
RULES = ruleset.from_file(HERE / "mdms/default-ruleset.json")


def campaign(day):
    return Campaign.load(HERE / "examples/campaign.json", date(2026, 12, day))


def rule(rule_id, rules=RULES):
    return next(r for r in rules["rules"] if r["ruleId"] == rule_id)


class Generator(unittest.TestCase):
    params = campaign(22).query_params()

    def test_every_default_rule_builds_or_is_blocked(self):
        blocked = []
        for r in RULES["rules"]:
            try:
                sqlgen.build(r, self.params)
            except sqlgen.BlockedMetric:
                blocked.append(r["ruleId"])
        self.assertEqual(blocked, ["R02", "R07"])

    def test_ruleset_text_never_becomes_sql(self):
        for path, bad in [("metric", "X; DROP TABLE t"), ("metric", "../../secret"),
                          ("operator", "> 0 OR 1="), ("threshold", "1 OR 1=1")]:
            r = copy.deepcopy(rule("R03"))
            r["condition"][path] = bad
            with self.assertRaises(ruleset.RuleError):
                sqlgen.build(r, self.params)

    def test_unknown_or_missing_params_are_rejected(self):
        for params in ({}, {"dosesPerVial": 50, "typo": 1}):
            with self.assertRaises(ruleset.RuleError):
                sqlgen.build({**rule("R06"), "params": params}, self.params)


class DataSources(unittest.TestCase):
    def test_readme_lists_the_tables_each_query_really_reads(self):
        import re
        listed = {rule_id: (severity.upper(), set(re.findall(r"`(\w+)`", tables))) for rule_id, severity, tables in
                  re.findall(r"^\| (R\d+) \| (\w+) \| (.*) \|$", (HERE / "README.md").read_text(encoding="utf8"), re.M)}
        actual = {}
        with patch.dict(sqlgen.BLOCKED, clear=True):
            for r in RULES["rules"]:
                sql, _ = sqlgen.build(r, Generator.params)
                actual[r["ruleId"]] = (r["severity"], set(re.findall(r"\b(?:FROM|JOIN)\s+(\w+)", sql))
                                       - {"placed_records", "outlines"})
        self.assertEqual(listed, actual)


class Reads(dict):
    """A dict that notes which of its keys are read."""
    def __init__(self, data, path, seen):
        super().__init__({k: Reads.wrap(v, f"{path}{k}", seen) for k, v in data.items()})
        self.path, self.seen = path, seen

    @staticmethod
    def wrap(v, path, seen):
        if isinstance(v, dict) and not path.endswith("params"):  # sqlgen rejects unused params itself
            return Reads(v, path + ".", seen)
        return [Reads.wrap(x, path, seen) for x in v] if isinstance(v, list) else v

    def __getitem__(self, k):
        self.seen.add(self.path + k)
        return super().__getitem__(k)

    def get(self, k, default=None):
        return self[k] if k in self else default


class EveryKeyIsUsed(unittest.TestCase):
    def test_every_rule_has_the_same_keys(self):
        for part in (lambda r: r, lambda r: r["condition"], lambda r: r["evidence"]):
            self.assertEqual(len({tuple(part(r)) for r in RULES["rules"]}), 1)

    def test_every_key_in_every_rule_is_read_beyond_validation(self):
        import re
        from unittest.mock import MagicMock
        store = MagicMock()
        store.changed_without_new_version.return_value = False
        store.yesterday.return_value = {}
        for r in RULES["rules"]:
            seen = set()
            names = {n: 1 for n in re.findall(r"\{(\w+)\}", str(r))}
            row = {**names, "boundary_code": "C28", "value": 1, "over_threshold": 1, "triggered": 1}
            if "visitingTeam" in names:
                row["visitingTeam"] = "team_08"
            with patch.dict(sqlgen.BLOCKED, clear=True), patch.object(sqlgen, "validate"):
                self.assertEqual(run(campaign(22), lambda: {"rules": [Reads(r, "", seen)]},
                                     lambda *_: [row], store), "SUCCESS")

            def keys(o, path=""):
                for k, v in o.items():
                    yield path + k
                    for x in v if isinstance(v, list) else [v]:
                        if isinstance(x, dict) and k != "params":
                            yield from keys(x, f"{path}{k}.")
            self.assertEqual(set(keys(r)) - seen, set(), r["ruleId"])


class Mdms(unittest.TestCase):
    def test_campaign_ruleset_wins_and_default_is_the_fallback(self):
        import json
        from io import BytesIO
        stored = {"CMP-A": {"campaignNumber": "CMP-A", "rules": []},
                  "DEFAULT": {"campaignNumber": "DEFAULT", "rules": []}}

        def reply(request, timeout):
            number = json.loads(request.data)["MdmsCriteria"]["filters"]["campaignNumber"]
            found = [{"isActive": True, "data": stored[number]}] if number in stored else []
            return BytesIO(json.dumps({"mdms": found}).encode())

        env = {"MDMS_SEARCH_URL": "http://mdms/v2/_search", "MDMS_SCHEMA_CODE": "x.y"}
        with patch("urllib.request.urlopen", reply), patch.dict(os.environ, env):
            self.assertEqual(ruleset.from_mdms("t", "CMP-A")["campaignNumber"], "CMP-A")
            self.assertEqual(ruleset.from_mdms("t", "CMP-B")["campaignNumber"], "DEFAULT")


class Databases(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for statement in (HERE / "tests/seed.sql").read_text().split(";\n"):
            if statement.strip():
                urllib.request.urlopen(urllib.request.Request(
                    os.environ["CLICKHOUSE_URL"], statement.encode(),
                    {"X-ClickHouse-User": os.environ.get("CLICKHOUSE_USER", "default"),
                     "X-ClickHouse-Key": os.environ.get("CLICKHOUSE_PASSWORD", "")})).read()
        cls.store = Store(os.environ["INSIGHTS_DATABASE_URL"])

    def setUp(self):
        self.store.db.execute("DROP VIEW IF EXISTS insights_cards, insights_current; DROP TABLE IF EXISTS insights, insights_run_rule, insights_run")
        self.store.create_tables()

    def go(self, day, rules=RULES, query=clickhouse.query):
        return run(campaign(day), lambda: rules, query, self.store)

    def fired(self, day=22):
        return {(r["rule_id"], r["boundary_code"]): r
                for r in self.store.db.execute(
                    "SELECT * FROM insights_current WHERE triggered AND campaign_day=%s",
                    (campaign(day).campaign_day,))}


class EndToEnd(Databases):
    def test_two_days(self):
        self.assertEqual(self.go(21), "SUCCESS")
        self.assertEqual(self.go(22), "SUCCESS")
        fired = self.fired()
        self.assertEqual(set(fired), {
            ("R01", "C31"), ("R03", "C28"), ("R04", "C28"), ("R05", "C29"), ("R06", "C28"),
            ("R08", "C28"), ("R09", "C29"), ("R10", "C29"), ("R11", "C29"), ("R12", "C29")})
        self.assertEqual(fired["R03", "C28"]["evidence_summary"], "18 refusals today, 30 since day 1")
        self.assertEqual(fired["R03", "C28"]["days_flagged"], 2)
        self.assertEqual(fired["R04", "C28"]["days_flagged"], 1)
        self.assertEqual(fired["R05", "C29"]["evidence_summary"], "Coverage 30.5% against 60% planned")
        self.assertEqual(fired["R06", "C28"]["value"], "30")
        self.assertEqual(fired["R09", "C29"]["value"], "15:00")
        self.assertEqual(fired["R12", "C29"]["value"], "09:47")
        self.assertEqual(fired["R11", "C29"]["evidence_summary"], "6 records by Team 07 in Team 08's carré")
        cleared = self.store.db.execute(
            "SELECT rule_id, boundary_code FROM insights_current WHERE cleared").fetchall()
        self.assertEqual(cleared, [{"rule_id": "R03", "boundary_code": "C29"}])
        result = brief(self.store, campaign(22), "CS1")
        self.assertEqual(result["recommendations"][0]["ruleId"], "R01")
        self.assertEqual(result["recommendations"][0]["team"], "Team 11")

    def test_rules_in_a_group_share_one_card(self):
        self.go(21)
        self.go(22)
        cards = brief(self.store, campaign(22), "CS1")["recommendations"]
        self.assertEqual(len(cards), 9)  # 10 rules fired; R03 and R04 share a card
        card = next(c for c in cards if c["ruleId"] == "R03")
        self.assertEqual([r["ruleId"] for r in card["rules"]], ["R03", "R04"])
        self.assertEqual(card["daysFlagged"], 2)
        raised = copy.deepcopy(RULES)
        rule("R04", raised).update(severity="CRITICAL", version=2)
        self.go(22, raised)
        cards = brief(self.store, campaign(22), "CS1")["recommendations"]
        card = next(c for c in cards if len(c["rules"]) == 2)
        self.assertEqual((card["ruleId"], card["severity"]), ("R04", "critical"))

    def count(self):
        return self.store.db.execute("SELECT count(*) AS n FROM insights").fetchone()["n"]

    def test_rerun_adds_no_rows_and_new_version_keeps_the_old_ones(self):
        self.go(22)
        before = self.count()
        self.go(22)
        self.assertEqual(self.count(), before)
        changed = copy.deepcopy(RULES)
        rule("R03", changed)["condition"]["threshold"] = 4
        self.assertEqual(self.go(22, changed), "PARTIAL")  # version not raised
        self.assertNotIn(("R03", "C29"), self.fired())
        rule("R03", changed)["version"] = 2
        self.assertEqual(self.go(22, changed), "SUCCESS")
        self.assertEqual(self.fired()["R03", "C29"]["rule_version"], 2)
        old = self.store.db.execute(
            "SELECT count(*) AS n FROM insights WHERE rule_id='R03' AND rule_version=1").fetchone()
        self.assertGreater(old["n"], 0)

    def test_failed_rule_keeps_its_last_good_result(self):
        self.go(22)
        def broken(sql, params):
            if "BENEFICIARY_REFUSED" in sql:
                raise RuntimeError("database down")
            return clickhouse.query(sql, params)
        self.assertEqual(self.go(22, query=broken), "PARTIAL")
        self.assertIn(("R03", "C28"), self.fired())

    def test_cleared_means_back_within_the_threshold(self):
        def days(*rows):
            for day, row in zip((21, 22), rows):
                run(campaign(day), lambda: {"rules": [rule("R05")]}, lambda *_: [row], self.store)
            return self.store.db.execute(
                "SELECT cleared FROM insights_current WHERE campaign_day=3").fetchone()["cleared"]
        row = {"boundary_code": "C29", "value": 20.0, "coverage": 40.0, "plannedCoverage": 60.0,
               "over_threshold": 1, "triggered": 1}
        self.assertFalse(days(row, {**row, "triggered": 0}))  # still behind; nobody vaccinated
        self.assertTrue(days(row, {**row, "value": 5.0, "over_threshold": 0, "triggered": 0}))

    def test_visiting_team_rule_reports_zero(self):
        self.go(22)
        rows = self.store.db.execute(
            "SELECT boundary_code, value FROM insights_current WHERE rule_id='R11' ORDER BY 1").fetchall()
        self.assertEqual([(r["boundary_code"], r["value"]) for r in rows], [("C28", "0"), ("C29", "6")])

    def test_a_record_counts_where_its_gps_falls_not_where_the_app_was_set(self):
        cases = {  # selected carré, latitude, longitude -> counted in, placed by
            "inside B, app set to A": ("C28", 12.005, 15.015, "C29", "GPS"),
            "inside A, app set to A": ("C28", 12.005, 15.005, "C28", "GPS"),
            "no GPS": ("C28", None, None, "C28", "SELECTED"),
            "GPS of 0,0": ("C28", 0, 0, "C28", "SELECTED"),
            "outside every carré": ("C28", 13.0, 16.0, "C28", "SELECTED"),
        }
        values = campaign(22).query_params()
        for name, (selected, lat, lon, counted, by) in cases.items():
            with self.subTest(name):
                sql = sqlgen.place("SELECT boundary_code, placed_by FROM placed_records")
                # Swap the table for one made-up record.
                show = lambda v: "NULL" if v is None else f"toFloat64({v})"
                sql = sql.replace("FROM project_task_entity", f"""FROM (SELECT 'x' AS individual_id,
                    'team_07' AS user_name, 'S' AS administration_status, 'INDIVIDUAL' AS delivered_to,
                    toDate('2026-12-22') AS task_dates, {show(lat)} AS latitude, {show(lon)} AS longitude,
                    '{selected}' AS level_five_code, 'sample' AS tenant_id, 'CMP-SAMPLE' AS campaign_number)""")
                self.assertEqual(clickhouse.query(sql, sqlgen._values(sql, values)), [{"boundary_code": counted, "placed_by": by}])

    def test_many_detailed_outlines_fit_in_one_query(self):
        values = campaign(22).query_params()
        far = [(f"X{i}", [(20 + i / 100 + (k % 20) / 1e6, k / 1e4) for k in range(200)]) for i in range(300)]
        sql, used = sqlgen.placement({**values, "outlines": values["outlines"] + far})
        self.assertEqual(clickhouse.query(sql, used)[0]["by_gps"], 67)

    def test_run_log_says_how_records_were_placed(self):
        self.go(22)
        log = self.store.db.execute("SELECT placement FROM insights_run").fetchone()["placement"]
        self.assertEqual(log, "placed by GPS: 67 (6 in a different carré than selected); by selected carré: 0")

    def test_disabled_rule_disappears(self):
        self.go(22)
        changed = copy.deepcopy(RULES)
        rule("R03", changed)["isActive"] = False
        self.go(22, changed)
        self.assertNotIn(("R03", "C28"), self.fired())


class Variations(Databases):
    """The ruleset JSON in many shapes: what still works, and which mistakes stay contained."""

    def outcome(self, change):
        """Returns (run status, cards fired, {rule ID: failure message})."""
        rules = copy.deepcopy(RULES)
        change(rules)
        self.setUp()
        status = self.go(22, rules)
        failed = self.store.db.execute(
            "SELECT rule_id, message FROM insights_run_rule WHERE status = 'FAILED'").fetchall()
        return status, set(self.fired()), {f["rule_id"]: f["message"] for f in failed}

    @staticmethod
    def put(rule_id, *path_and_value):
        *path, key, value = path_and_value

        def change(rules):
            target = rule(rule_id, rules)
            for step in path:
                target = target[step]
            target[key] = value
        return change

    @staticmethod
    def add_check(rule_id, metric, operator, value):
        return lambda rules: rule(rule_id, rules)["preconditions"].append(
            {"metric": metric, "operator": operator, "value": value})

    def test_valid_changes(self):
        put, check = self.put, self.add_check
        both = lambda *changes: lambda rules: [c(rules) for c in changes]
        op = lambda rule_id, name: put(rule_id, "condition", "operator", name)
        cases = [  # name, change, rule, places where it must fire
            ("EQ", op("R03", "EQ"), "R03", []), ("GT", op("R03", "GT"), "R03", ["C28"]),
            ("GTE", op("R03", "GTE"), "R03", ["C28"]), ("LT", op("R03", "LT"), "R03", ["C29"]),
            ("LTE", op("R03", "LTE"), "R03", ["C29"]),
            ("time EQ", op("R12", "EQ"), "R12", []), ("time GT", op("R12", "GT"), "R12", ["C29"]),
            ("time GTE", op("R12", "GTE"), "R12", ["C29"]), ("time LT", op("R12", "LT"), "R12", ["C28"]),
            ("time LTE", op("R12", "LTE"), "R12", ["C28"]),
            ("decimal threshold", put("R06", "condition", "threshold", 12.5), "R06", ["C28"]),
            ("changed param", put("R06", "params", "dosesPerVial", 20), "R06", []),
            ("one check, team", check("R06", "VACCINATIONS_TODAY", "GT", 0), "R06", ["C28"]),
            ("two checks, both met", check("R05", "REFUSALS_TODAY", "GTE", 1), "R05", ["C29"]),
            ("two checks, second not met", check("R05", "REFUSALS_TODAY", "GTE", 99), "R05", []),
            ("two checks, first not met", both(
                put("R05", "preconditions", [{"metric": "REFUSALS_TODAY", "operator": "GTE", "value": 99}]),
                check("R05", "VACCINATIONS_TODAY", "GT", 0)), "R05", []),
            ("three checks", both(check("R05", "REFUSALS_TODAY", "GTE", 1),
                                  check("R05", "REFUSALS_TO_DATE", "GTE", 1)), "R05", ["C29"]),
            ("two checks, team", both(check("R06", "VACCINATIONS_TODAY", "GT", 0),
                                      check("R06", "RECORDS_TODAY", "GT", 0)), "R06", ["C28"]),
            ("zero per team", put("R01", "subject", "TEAM"), "R01", ["C31"]),
            ("rule off", put("R03", "isActive", False), "R03", []),
            ("one rule only", lambda rules: rules.update(rules=[rule("R03", rules)]), "R03", ["C28"]),
            ("new rule, same metric", lambda rules: rules["rules"].append(
                {**copy.deepcopy(rule("R03")), "ruleId": "R13", "group": ""}), "R13", ["C28"]),
            ("accents and symbols", put("R03", "title", "{threshold} refus aujourd'hui \"é\" %s {}"), "R03", ["C28"]),
            ("new line in action", put("R03", "action", "100%\ndone"), "R03", ["C28"]),
            ("group across place and team", put("R06", "group", "REFUSALS"), "R06", ["C28"]),
            ("every rule off", lambda rules: [r.update(isActive=False) for r in rules["rules"]], "R03", []),
        ]
        for name, change, rule_id, places in cases:
            with self.subTest(name):
                status, fired, failed = self.outcome(change)
                self.assertEqual((status, failed), ("SUCCESS", {}))
                self.assertEqual(sorted(b for r, b in fired if r == rule_id), places)

    def test_a_mistake_fails_only_its_own_rule(self):
        put, check = self.put, self.add_check
        cases = [  # name, change, rule that must fail, part of the message
            ("same ID twice", put("R04", "ruleId", "R03"), "R03", "used by more than one rule"),
            ("unknown placeholder", put("R03", "title", "{nope}"), "R03", "nope"),
            ("text threshold", put("R03", "condition", "threshold", "ten"), "R03", "must be a number"),
            ("time on a count", put("R03", "condition", "threshold", "10:00"), "R03", "must be a number"),
            ("number on a time", put("R09", "condition", "threshold", 15), "R09", "must be a time"),
            ("time metric as a count", lambda rules: rule("R09", rules)["condition"].update(
                unit="COUNT", threshold=15), "R09", ""),
            ("count metric as a time", lambda rules: rule("R03", rules)["condition"].update(
                unit="LOCAL_TIME", threshold="10:00"), "R03", ""),
            ("time metric as a check", check("R06", "FIRST_SYNC_TIME", "GT", 9), "R06", ""),
            ("unknown metric", put("R03", "condition", "metric", "NOPE"), "R03", "no query for metric"),
            ("wrong subject", put("R06", "subject", "BOUNDARY"), "R06", "no query for metric"),
            ("missing param", put("R06", "params", {}), "R06", "missing params"),
            ("extra param", put("R03", "params", {"x": 1}), "R03", "no query uses"),
            ("param of 0", put("R06", "params", "dosesPerVial", 0), "R06", "params.dosesPerVial must be more than 0"),
            ("negative param", put("R10", "params", "entriesPerMinute", -4), "R10", "params.entriesPerMinute must be more than 0"),
            ("text param", put("R06", "params", "dosesPerVial", "50"), "R06", "params.dosesPerVial must be more than 0"),
            ("empty params", put("R03", "params", None), "R03", "params must be"),
            ("empty checks", put("R03", "preconditions", None), "R03", "preconditions must be"),
            ("empty group", put("R03", "group", None), "R03", "group must be"),
            ("unknown severity", put("R03", "severity", "high"), "R03", "unknown severity"),
            ("no condition", lambda rules: rule("R03", rules).pop("condition"), "R03", "missing condition"),
        ]
        _, normal, _ = self.outcome(lambda rules: None)
        for name, change, rule_id, message in cases:
            with self.subTest(name):
                status, fired, failed = self.outcome(change)
                self.assertEqual((status, list(failed)), ("PARTIAL", [rule_id]))
                self.assertIn(message, failed[rule_id])
                lost = {rule_id, "R04"} if name == "same ID twice" else {rule_id}
                self.assertEqual(fired, {f for f in normal if f[0] not in lost})


if __name__ == "__main__":
    unittest.main()
