import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path

from service import hourly, rules, ruleset, settings
from service.days import Days, Refused
from service.server import build
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)


class RuleSetTest(unittest.TestCase):
    def test_every_rule_of_the_type_is_on_by_default(self):
        listed = ruleset.describe(RULES, "SMC", {})
        self.assertEqual(len(listed), 9)
        self.assertTrue(all(r["enabled"] and not r["changed"] for r in listed))

    def test_a_campaign_type_prepares_its_own_set_and_thresholds(self):
        bednet = ruleset.defaults(RULES, "BEDNET")
        self.assertNotIn("missed_children", bednet)
        self.assertEqual(bednet["stock_count_gap"]["gap_share"], 0.01)
        self.assertEqual(ruleset.defaults(RULES, "SMC")["stock_count_gap"]["gap_share"], 0.02)

    def test_an_unknown_type_gets_the_default_set(self):
        self.assertEqual(ruleset.type_of(RULES, "SOMETHING")[0], "DEFAULT")
        self.assertEqual(len(ruleset.defaults(RULES, "")), 9)

    def test_switched_off_rule_is_not_evaluated(self):
        ids = [r["id"] for r in ruleset.effective(RULES, "SMC", {"refusals": dict(enabled=False, thresholds={})})["rules"]]
        self.assertNotIn("refusals", ids)
        self.assertEqual(len(ids), 8)

    def test_a_changed_threshold_is_used_and_the_rest_stay_default(self):
        got = {r["id"]: r for r in ruleset.effective(RULES, "SMC", {"refusals": dict(enabled=True, thresholds={"refusal_rate": 0.2})})["rules"]}
        self.assertEqual(got["refusals"]["thresholds"], {"refusal_rate": 0.2, "min_households": 5})

    def test_bad_settings_are_refused(self):
        for rule_id, body in [("nope", {"enabled": False}), ("refusals", {"enabled": "no"}), ("refusals", {"thresholds": {"other": 1}}),
                              ("refusals", {"thresholds": {"refusal_rate": 5}}), ("refusals", {"thresholds": {"min_households": 2.5}}),
                              ("refusals", {"thresholds": {"min_households": -1}}), ("refusals", {"thresholds": {"refusal_rate": True}})]:
            with self.assertRaises(ruleset.SettingRefused, msg=str(body)):
                ruleset.clean(RULES, "SMC", rule_id, body)
        with self.assertRaises(ruleset.SettingRefused):
            ruleset.clean(RULES, "BEDNET", "missed_children", {"enabled": False})

    def test_a_value_equal_to_the_default_is_not_kept(self):
        self.assertEqual(ruleset.clean(RULES, "SMC", "refusals", {"thresholds": {"refusal_rate": 0.1}}), dict(enabled=True, thresholds={}))

    def test_the_rules_file_refuses_an_unknown_rule_in_a_type(self):
        doc = json.loads(json.dumps(RULES))
        doc["campaign_types"]["SMC"]["rules"].append("nope")
        with self.assertRaises(rules.RulesError):
            rules.validate(doc)
        doc = json.loads(json.dumps(RULES))
        doc["rules"][0]["check"] = "weekly"
        with self.assertRaises(rules.RulesError):
            rules.validate(doc)


class CampaignRulesTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.days = Days(Store(Path(self.dir.name) / "s.sqlite"), RULES)

    def tearDown(self):
        self.dir.cleanup()

    def ids(self):
        return {r["rule_id"] for r in self.days.run(2)["recommendations"]}

    def test_switching_a_rule_off_removes_it_from_the_next_run_and_reset_brings_it_back(self):
        self.assertIn("refusals", self.ids())
        cfg = self.days.set_rule("refusals", {"enabled": False}, by="u1")
        self.assertEqual((cfg["on"], cfg["off"]), (8, 1))
        self.assertNotIn("refusals", self.ids())
        self.days.reset_rules("refusals")
        self.assertIn("refusals", self.ids())

    def test_a_threshold_change_changes_the_next_run(self):
        self.days.set_rule("refusals", {"thresholds": {"min_households": 50}})
        self.assertNotIn("refusals", self.ids())
        cfg = self.days.reset_rules()
        self.assertFalse(any(r["changed"] for r in cfg["rules"]))
        self.assertIn("refusals", self.ids())

    def test_settings_belong_to_one_campaign(self):
        self.days.set_rule("refusals", {"enabled": False})
        other = Days(self.days.store, RULES, campaign=dict(key="another", name="Another", type="SMC"))
        self.assertEqual(other.rules_config()["off"], 0)

    def test_hourly_alert_is_raised_once_when_the_threshold_is_reached(self):
        self.assertEqual([a["rule_id"] for a in self.days.check(2, 10)["new"]], [])
        at_14 = self.days.check(2, 14)
        self.assertNotIn("refusals", [a["rule_id"] for a in at_14["new"]])  # 6 households, 8%: under the 10% threshold
        at_16 = self.days.check(2, 16)
        mine = [a for a in at_16["new"] if a["rule_id"] == "refusals"]
        self.assertEqual(len(mine), 1)
        self.assertEqual(mine[0]["hour"], "16:00")
        self.assertEqual(mine[0]["suggested"], "Send the community mobiliser")
        self.assertEqual(self.days.check(2, 17)["new"], [])  # not repeated
        self.assertEqual(self.days.alerts(2)["unseen"], len(self.days.alerts(2)["alerts"]))
        self.assertEqual(self.days.alerts_seen(2)["unseen"], 0)

    def test_only_hourly_rules_are_checked_and_a_rule_switched_off_raises_no_alert(self):
        self.assertEqual(self.days.check(2, 18)["checked"], ["outside_assigned_area", "refusals", "another_team_here"])
        self.days.reset(2)
        self.days.set_rule("refusals", {"enabled": False})
        self.assertNotIn("refusals", [a["rule_id"] for a in self.days.check(2, 18)["alerts"]])

    def test_a_lower_threshold_raises_the_alert_earlier(self):
        self.days.set_rule("refusals", {"thresholds": {"refusal_rate": 0.05}})
        self.assertIn("refusals", [a["rule_id"] for a in self.days.check(2, 14)["new"]])

    def test_no_check_on_a_closed_day_or_without_hourly_facts(self):
        with self.assertRaises(Refused):
            self.days.check(1, 14)
        with self.assertRaises(Refused):
            Days(self.days.store, RULES, hour_facts_for=None).check(2, 14)

    def test_sample_hour_facts_build_up_and_end_at_the_day_figures(self):
        self.assertEqual(hourly.sample_hour_facts(2, 8)["refusals"][0]["households"], 0)
        self.assertEqual(hourly.sample_hour_facts(2, 18)["refusals"][0]["households"], 11)


class RulesApiTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.server = build(replace(settings.load({}), host="127.0.0.1", port=0, store_path=Path(self.dir.name) / "s.sqlite"))
        self.base = "http://127.0.0.1:%d" % self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.dir.cleanup()

    def call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req) as r:  # noqa: S310 - a local test server
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_config_change_reset_and_alerts_over_http(self):
        status, cfg = self.call("GET", "/api/rules/config")
        self.assertEqual((status, cfg["campaign_type"], cfg["on"]), (200, "SMC", 9))
        status, cfg = self.call("PUT", "/api/rules/config/refusals", {"enabled": False})
        self.assertEqual((status, cfg["off"]), (200, 1))
        self.assertEqual(self.call("PUT", "/api/rules/config/refusals", {"thresholds": {"refusal_rate": 9}})[0], 400)
        self.assertEqual(self.call("PUT", "/api/rules/config/nope", {"enabled": False})[0], 400)
        self.assertEqual(self.call("POST", "/api/rules/config/reset", {})[1]["off"], 0)
        status, checked = self.call("POST", "/api/days/2/check", {"hour": 16})
        self.assertEqual(status, 200)
        self.assertIn("refusals", [a["rule_id"] for a in checked["new"]])
        self.assertEqual(self.call("GET", "/api/days/2/alerts")[1]["unseen"], len(checked["alerts"]))
        self.assertEqual(self.call("POST", "/api/days/2/alerts/seen", {})[1]["unseen"], 0)
        self.assertEqual(self.call("POST", "/api/days/2/check", {"hour": "x"})[0], 400)
        with urllib.request.urlopen(self.base + "/rules.html") as r:  # noqa: S310 - a local test server
            self.assertIn(b"Rules for this campaign", r.read())

    def test_numbers_that_are_not_finite_are_refused(self):
        for bad in ("NaN", "Infinity"):
            for rule, name in (("refusals", "refusal_rate"), ("refusals", "min_households")):
                req = urllib.request.Request(self.base + "/api/rules/config/" + rule, data=('{"thresholds": {"%s": %s}}' % (name, bad)).encode(),
                                             method="PUT", headers={"Content-Type": "application/json"})
                with self.assertRaises(urllib.error.HTTPError) as e:
                    urllib.request.urlopen(req)  # noqa: S310 - a local test server
                self.assertEqual(e.exception.code, 400)
                e.exception.close()
        self.assertEqual(self.call("POST", "/api/days/2/check", {"hour": 1e999})[0], 400)
        self.assertFalse(any(r["changed"] for r in self.call("GET", "/api/rules/config")[1]["rules"]))

    def test_a_write_that_is_not_json_is_refused_and_answers_carry_safe_headers(self):
        req = urllib.request.Request(self.base + "/api/days/2/reset", data=b"", method="POST", headers={"Content-Type": "application/x-www-form-urlencoded"})
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req)  # noqa: S310 - a local test server
        self.assertEqual(e.exception.code, 415)
        e.exception.close()
        for path in ("/api/days/2", "/rules.html"):
            with urllib.request.urlopen(self.base + path) as r:  # noqa: S310 - a local test server
                self.assertEqual(r.headers["X-Content-Type-Options"], "nosniff")
        with urllib.request.urlopen(self.base + "/api/days/2") as r:  # noqa: S310 - a local test server
            self.assertEqual(r.headers["Cache-Control"], "no-store")


if __name__ == "__main__":
    unittest.main()
