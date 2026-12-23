"""Needs an empty ClickHouse (CLICKHOUSE_URL).
It drops and recreates tables, so never point it at a shared database."""
import copy
import os
import unittest
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path
from unittest.mock import patch

from engine import clickhouse, ruleset, sqlgen
from engine.campaign import Campaign
from engine.run import run

from .memory_store import MemoryStore

HERE = Path(__file__).resolve().parent.parent
RULES = ruleset.from_file(HERE / "mdms/default-ruleset.json")


def campaign(day):
    return Campaign.load(HERE / "examples/campaign.json", date(2026, 12, day))


def send(statement):
    """Run a statement that returns nothing."""
    request = urllib.request.Request(os.environ["CLICKHOUSE_URL"], statement.encode(), {
        "X-ClickHouse-User": os.environ.get("CLICKHOUSE_USER", "default"),
        "X-ClickHouse-Key": os.environ.get("CLICKHOUSE_PASSWORD", "")})
    try:
        urllib.request.urlopen(request).read()
    except urllib.error.HTTPError as error:
        raise RuntimeError(error.read().decode()) from None


def with_record(sql, *records, **record):
    """Swap the records table for made-up records. A column that isn't given keeps the default below."""
    base = {"id": "x", "task_id": "x", "tenant_id": "sample", "campaign_number": "CMP-SAMPLE", "individual_id": "x",
            "project_beneficiary_client_reference_id": "x", "user_name": "team_07", "administration_status": "ADMINISTRATION_SUCCESS",
            "delivered_to": "INDIVIDUAL", "additional_details": "", "latitude": 12.005, "longitude": 15.005, "location_accuracy": 10,
            "created_time": 1798000000000, **{f"level_{n}_code": "" for n in "one two three four five six seven eight nine".split()}}
    rows = []
    for given in records or [record]:
        columns = {**base, **given}
        shown = [f"{sqlgen._quote(v) if isinstance(v, str) else f'toInt64({v})' if k == 'created_time' else f'toFloat64({v})'} AS {k}"
                 for k, v in columns.items()]
        rows.append("SELECT " + ", ".join(shown) + ", toDate('2026-12-22') AS task_dates")
    return sql.replace("FROM project_task_entity FINAL", "FROM (" + " UNION ALL ".join(rows) + ")")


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
                                       - {"task_records", "placed_records", "outlines"})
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

    def test_shared_schema_reads_only_the_insights_records(self):
        import json
        from io import BytesIO
        # MDMS that ignores the filter: the DEFAULT records of the other engine must still be left out
        stored = [{"code": "AZT.DEFAULT", "campaignNumber": "DEFAULT", "rules": ["other"]},
                  {"code": "POLIO.DEFAULT", "campaignNumber": "DEFAULT", "rules": ["other"]},
                  {"code": "INSIGHTS.CMP-A", "rules": ["own"]}, {"code": "INSIGHTS.DEFAULT", "rules": ["default"]}]
        active = {"INSIGHTS.DEFAULT": True}

        def reply(request, timeout):
            return BytesIO(json.dumps({"mdms": [
                {"isActive": active.get(d["code"], True), "data": d} for d in stored]}).encode())

        env = {"MDMS_SEARCH_URL": "http://mdms/v2/_search", "MDMS_SCHEMA_CODE": "HCM.NBA_RULES"}
        with patch("urllib.request.urlopen", reply), patch.dict(os.environ, env):
            self.assertEqual(ruleset.from_mdms("t", "CMP-A")["rules"], ["own"])
            self.assertEqual(ruleset.from_mdms("t", "CMP-B")["rules"], ["default"])
            active["INSIGHTS.DEFAULT"] = False
            with self.assertRaises(ruleset.RuleError):
                ruleset.from_mdms("t", "CMP-B")

    def test_the_rules_tenant_wins_over_the_campaign_tenant(self):
        import json
        from io import BytesIO
        asked = []

        def reply(request, timeout):
            asked.append(json.loads(request.data)["MdmsCriteria"]["tenantId"])
            return BytesIO(json.dumps({"mdms": [
                {"isActive": True, "data": {"code": "INSIGHTS.CMP-A", "rules": []}}]}).encode())

        env = {"MDMS_SEARCH_URL": "http://mdms/v2/_search", "MDMS_SCHEMA_CODE": "HCM.NBA_RULES"}
        with patch("urllib.request.urlopen", reply), patch.dict(os.environ, env):
            for rules_tenant in ("rules", "", None):   # set, empty, missing
                os.environ.pop("MDMS_TENANT_ID", None)
                if rules_tenant is not None:
                    os.environ["MDMS_TENANT_ID"] = rules_tenant
                ruleset.from_mdms("own", "CMP-A")
        self.assertEqual(asked, ["rules", "own", "own"])


class Databases(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for file in ("tables.sql", "seed.sql"):
            for statement in (HERE / "tests" / file).read_text(encoding="utf8").split(";\n"):
                if statement.strip():
                    send(statement)

    def setUp(self):
        self.store = MemoryStore()

    def go(self, day, rules=RULES, query=clickhouse.query):
        return run(campaign(day), lambda: rules, query, self.store)

    def checks(self, day=22):
        return self.store.current(campaign(day).campaign_day)

    def fired(self, day=22):
        return {(r["rule_id"], r["boundary_code"]): r for r in self.checks(day) if r["triggered"]}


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
        self.assertEqual([(r["rule_id"], r["boundary_code"]) for r in self.checks() if r["cleared"]], [("R03", "C29")])
        self.assertEqual(fired["R01", "C31"]["team"], "Team 11")

    def test_a_rule_edited_without_a_new_version_is_refused_until_it_has_one(self):
        self.go(22)
        changed = copy.deepcopy(RULES)
        rule("R03", changed)["condition"]["threshold"] = 4
        for _ in range(2):      # refused again the next time: a refused run does not make the edit accepted
            self.assertEqual(self.go(22, changed), "PARTIAL")
            self.assertNotIn(("R03", "C29"), self.fired())
        rule("R03", changed)["version"] = 2
        self.assertEqual(self.go(22, changed), "SUCCESS")
        self.assertEqual(self.fired()["R03", "C29"]["rule_version"], 2)

    def test_a_query_that_fails_stops_only_its_rule(self):
        def broken(sql, params):
            if "BENEFICIARY_REFUSED" in sql:
                raise RuntimeError("database down")
            return clickhouse.query(sql, params)
        self.assertEqual(self.go(22, query=broken), "PARTIAL")
        self.assertIn(("R08", "C28"), self.fired())

    def test_cleared_means_back_within_the_threshold(self):
        def days(*rows):
            for day, row in zip((21, 22), rows):
                run(campaign(day), lambda: {"rules": [rule("R05")]}, lambda *_: [row], self.store)
            return self.checks()[0]["cleared"]
        row = {"boundary_code": "C29", "value": 20.0, "coverage": 40.0, "plannedCoverage": 60.0,
               "over_threshold": 1, "triggered": 1}
        self.assertFalse(days(row, {**row, "triggered": 0}))  # still behind; nobody vaccinated
        self.assertTrue(days(row, {**row, "value": 5.0, "over_threshold": 0, "triggered": 0}))

    def test_visiting_team_rule_reports_zero(self):
        self.go(22)
        rows = sorted((r["boundary_code"], r["value"]) for r in self.checks() if r["rule_id"] == "R11")
        self.assertEqual(rows, [("C28", "0"), ("C29", "6")])

    def test_a_record_counts_where_its_gps_falls_not_where_the_app_was_set(self):
        cases = {  # selected carré, latitude, longitude, accuracy in metres -> counted in, placed by
            "inside B, app set to A": ("C28", 12.005, 15.015, 10, "C29", "GPS"),
            "inside A, app set to A": ("C28", 12.005, 15.005, 10, "C28", "GPS"),
            "accuracy exactly at the limit": ("C28", 12.005, 15.015, 50, "C29", "GPS"),
            "poor reading in B": ("C28", 12.005, 15.015, 50.5, "C28", "SELECTED"),
            "accuracy 0, not reported": ("C28", 12.005, 15.015, 0, "C29", "GPS"),
            "no GPS, stored as 0,0": ("C28", 0, 0, 10, "C28", "SELECTED"),
            "outside every carré": ("C28", 13.0, 16.0, 10, "C28", "SELECTED"),
        }
        values = campaign(22).query_params()
        for name, (selected, lat, lon, accuracy, counted, by) in cases.items():
            with self.subTest(name):
                sql = sqlgen.place("SELECT boundary_code, placed_by FROM placed_records")
                sql = with_record(sql, latitude=lat, longitude=lon, location_accuracy=accuracy, level_five_code=selected)
                self.assertEqual(clickhouse.query(sql, sqlgen._values(sql, values)), [{"boundary_code": counted, "placed_by": by}])

    def ask(self, select, *records, **settings):
        """Run one query over only these made-up records."""
        values = Campaign({**campaign(22).data, **settings}, date(2026, 12, 22)).query_params()
        sql = with_record(sqlgen.place(select), *records)
        return clickhouse.query(sql, sqlgen._values(sql, values))

    def test_records_are_cleaned_before_counting(self):
        count = lambda what, *records, **settings: self.ask(f"SELECT {what} AS n FROM task_records", *records, **settings)[0]["n"]
        self.assertEqual(count("uniqExact(child)", {"individual_id": "", "project_beneficiary_client_reference_id": "p1"},
                               {"individual_id": "", "project_beneficiary_client_reference_id": "p2"}), 2)
        self.assertEqual(count("uniqExact(task_id)", {"id": "r1"}, {"id": "r2"}), 1)  # two products, one visit
        visited = {"administration_status": "VISITED"}
        self.assertEqual(count("countIf(vaccinated)", visited), 1)
        self.assertEqual(count("countIf(vaccinated)", visited, vaccinatedStatuses=["ADMINISTRATION_SUCCESS"]), 0)
        for reason, refused in (("REFUSED", 1), ("ABSENCE", 0)):
            details = '{"fields":[{"key":"reason","value":"%s"}]}' % reason
            self.assertEqual(count("countIf(refused)", {"administration_status": "ADMINISTRATION_FAILED", "additional_details": details}), refused)

    def test_the_carre_level_is_a_campaign_setting(self):
        record = {"level_five_code": "CS1", "level_six_code": "C29", "latitude": 0, "longitude": 0}
        for level, code in ((5, "CS1"), (6, "C29")):
            rows = self.ask("SELECT boundary_code FROM placed_records", record, carreLevel=level)
            self.assertEqual(rows, [{"boundary_code": code}])

    def test_only_the_newest_version_of_an_edited_record_counts(self):
        edited = """INSERT INTO project_task_entity SELECT * REPLACE ('ADMINISTRATION_SUCCESS' AS administration_status,
            last_modified_time + 1 AS last_modified_time) FROM project_task_entity WHERE id = 'g0'"""
        refusals = "SELECT sum(value) AS n FROM (" + sqlgen.metric_sql("BOUNDARY", "REFUSALS_TODAY") + ")"
        ask = lambda: clickhouse.query(sql := sqlgen.place(refusals), sqlgen._values(sql, campaign(22).query_params()))[0]["n"]
        self.assertEqual(ask(), 22)
        self.addCleanup(self.setUpClass)
        send(edited)
        self.assertEqual(ask(), 21)

    def test_many_detailed_outlines_fit_in_one_query(self):
        values = campaign(22).query_params()
        far = [(f"X{i}", [(20 + i / 100 + (k % 20) / 1e6, k / 1e4) for k in range(200)]) for i in range(300)]
        sql, used = sqlgen.placement({**values, "outlines": values["outlines"] + far})
        self.assertEqual(clickhouse.query(sql, used)[0]["by_gps"], 67)

    def test_the_teams_of_a_whole_state_fit_in_one_query(self):
        teams = {f"{i}|" + "Aa+/='" * 20: f"X{i}" for i in range(6000)}
        values = {**campaign(22).query_params(), "assignments": {**campaign(22).assignments, **teams}}
        for metric in ("RECORDS_TODAY", "VACCINATIONS_TODAY"):
            sql = sqlgen.place(sqlgen.metric_sql("TEAM", metric))
            found = {r["team_login"]: r["boundary_code"] for r in clickhouse.query(sql, sqlgen._values(sql, values))}
            self.assertEqual({login: found[login] for login in teams}, teams)

    def test_run_log_says_how_records_were_placed(self):
        self.go(22)
        log = self.store.runs[-1]["placement"]
        self.assertEqual(log, "placed by GPS: 67 (6 in a different carré than selected); by selected carré: 0 (0 because of poor GPS)")

    def test_without_outlines_every_record_counts_in_the_selected_carre(self):
        data = copy.deepcopy(campaign(22).data)
        for boundary in data["boundaries"]:
            del boundary["geometry"]
        status = run(Campaign(data, date(2026, 12, 22)), lambda: RULES, clickhouse.query, self.store)
        self.assertEqual(status, "SUCCESS")
        log = self.store.runs[-1]["placement"]
        self.assertEqual(log, "placed by GPS: 0 (0 in a different carré than selected); "
                              "by selected carré: 67 (0 because of poor GPS); 3 carrés have no outline")
        self.assertIn(("R03", "C28"), self.fired())
        self.assertNotIn(("R11", "C29"), self.fired())  # team_07 strayed, but only GPS can tell

    def test_a_poor_reading_moves_no_record_and_is_logged(self):
        # The same six stray records, now with a reading too poor to trust.
        poor = """FROM (SELECT * REPLACE (if(longitude = 15.015 AND level_five_code = 'C28', 120, location_accuracy)
            AS location_accuracy) FROM project_task_entity FINAL)"""
        self.go(22, query=lambda sql, params: clickhouse.query(sql.replace("FROM project_task_entity FINAL", poor), params))
        log = self.store.runs[-1]["placement"]
        self.assertEqual(log, "placed by GPS: 61 (0 in a different carré than selected); by selected carré: 6 (6 because of poor GPS)")
        self.assertNotIn(("R11", "C29"), self.fired())

    def test_the_accuracy_limit_must_be_a_positive_number(self):
        data = campaign(22).data
        for bad in (0, -5, "50", None, True):
            with self.subTest(bad), self.assertRaises(ValueError):
                Campaign({**data, "maxGpsAccuracyMetres": bad}, date(2026, 12, 22))

    def test_a_campaign_file_without_the_new_settings_still_works(self):
        new = ("maxGpsAccuracyMetres", "carreLevel", "vaccinatedStatuses")
        data = {k: v for k, v in campaign(22).data.items() if k not in new}
        self.assertEqual(Campaign(data, date(2026, 12, 22)).query_params(), campaign(22).query_params())
        for key, bad in (("carreLevel", 0), ("carreLevel", 10), ("carreLevel", 5.5), ("carreLevel", "5"),
                         ("vaccinatedStatuses", []), ("vaccinatedStatuses", "VISITED")):
            with self.subTest(f"{key}={bad}"), self.assertRaises(ValueError):
                Campaign({**data, key: bad}, date(2026, 12, 22))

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
        failed = {k: r["message"] for k, r in self.store.runs[-1]["rules"].items() if r["status"] == "FAILED"}
        return status, set(self.fired()), failed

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
