import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path

from service import rules, ruleset, settings, typesets
from service.days import Days, Refused
from service.registry import Campaigns
from service.server import build
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)


def ids(view):
    return {r["rule_id"] for r in view["recommendations"]}


class TypeSetTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        shared = Store(Path(self.dir.name) / "shared.sqlite")
        self.campaigns = []
        self.types = typesets.TypeSets(shared, RULES, lambda: [d.campaign_of for d in self.campaigns])
        self.smc = Days(shared, RULES, campaign=dict(key="c-smc", name="SMC one", type="SMC"), types=self.types)
        self.smc2 = Days(Store(Path(self.dir.name) / "b.sqlite"), RULES, campaign=dict(key="c-smc2", name="SMC two", type="SMC"), types=self.types)
        self.nets = Days(Store(Path(self.dir.name) / "c.sqlite"), RULES, campaign=dict(key="c-net", name="Nets", type="BEDNET"), types=self.types)
        self.campaigns += [self.smc, self.smc2, self.nets]

    def of(self, key):
        return next(t for t in self.types.view()["types"] if t["key"] == key)

    def test_with_no_change_the_types_are_those_of_the_rules_file(self):
        self.assertEqual(self.types.doc()["campaign_types"]["BEDNET"]["rules"], RULES["campaign_types"]["BEDNET"]["rules"])
        nets = self.of("BEDNET")
        self.assertEqual((nets["in_set"], nets["of"], nets["differ"], nets["changed"]), (8, 9, 1, 0))
        self.assertEqual(self.of("SMC")["campaigns"], ["SMC one", "SMC two"])

    def test_a_rule_left_out_of_a_type_leaves_every_campaign_of_that_type_and_no_other(self):
        self.assertIn("refusals", ids(self.smc.run(2)))
        self.types.save("SMC", dict(rules={"refusals": dict(included=False)}), by="admin-1")
        self.assertNotIn("refusals", ids(self.smc.run(2)))
        self.assertNotIn("refusals", ids(self.smc2.run(2)))
        self.assertIn("refusals", ids(self.nets.run(2)))
        self.assertEqual(self.smc.rules_config()["on"], 8)
        self.assertEqual(self.of("SMC")["rules"][4]["changed_by"], "admin-1")

    def test_a_rule_the_file_leaves_out_can_be_brought_into_a_type(self):
        self.assertNotIn("missed_children", ids(self.nets.run(2)))
        self.types.save("BEDNET", dict(rules={"missed_children": dict(included=True)}))
        self.assertIn("missed_children", ids(self.nets.run(2)))

    def test_a_type_threshold_reaches_the_campaign_and_the_supervisors_own_change_stays_on_top(self):
        self.types.save("SMC", dict(rules={"refusals": dict(thresholds={"refusal_rate": 0.3, "min_households": 8})}))
        got = {r["id"]: r for r in self.smc._rules()["rules"]}["refusals"]["thresholds"]
        self.assertEqual(got, {"refusal_rate": 0.3, "min_households": 8})
        self.smc.set_rule("refusals", dict(thresholds={"min_households": 2}))
        self.types.save("SMC", dict(rules={"refusals": dict(thresholds={"refusal_rate": 0.4})}))
        mine = {r["id"]: r for r in self.smc._rules()["rules"]}["refusals"]["thresholds"]
        other = {r["id"]: r for r in self.smc2._rules()["rules"]}["refusals"]["thresholds"]
        self.assertEqual(mine, {"refusal_rate": 0.4, "min_households": 2})  # the type's new rate, the supervisor's own count
        self.assertEqual(other, {"refusal_rate": 0.4, "min_households": 5})  # saving replaces the set: 8 is gone

    def test_a_rule_the_supervisor_switched_off_stays_off_and_one_left_out_cannot_be_set_by_them(self):
        self.smc.set_rule("stock_count_gap", dict(enabled=False))
        self.types.save("SMC", dict(rules={"refusals": dict(included=False)}))
        self.assertEqual(self.smc.rules_config()["on"], 7)
        with self.assertRaises(Refused):
            self.smc.set_rule("refusals", dict(enabled=True))

    def test_a_value_equal_to_the_prepared_set_is_not_kept_and_reset_brings_the_set_back(self):
        self.types.save("BEDNET", dict(rules={"stock_count_gap": dict(thresholds={"gap_share": 0.01})}))
        self.assertEqual(self.of("BEDNET")["changed"], 0)
        self.types.save("BEDNET", dict(rules={"stock_count_gap": dict(thresholds={"gap_share": 0.05})}))
        self.assertEqual(self.of("BEDNET")["changed"], 1)
        self.types.reset("BEDNET")
        self.assertEqual(ruleset.defaults(self.types.doc(), "BEDNET")["stock_count_gap"]["gap_share"], 0.01)

    def test_bad_sets_are_refused(self):
        every = {r["id"]: dict(included=False) for r in RULES["rules"]}
        for key, body in [("NOPE", dict(rules={})), ("SMC", {}), ("SMC", dict(rules={"nope": {}})), ("SMC", dict(rules={"refusals": dict(included="no")})),
                          ("SMC", dict(rules={"refusals": dict(thresholds={"other": 1})})), ("SMC", dict(rules={"refusals": dict(thresholds={"refusal_rate": 2})})),
                          ("SMC", dict(rules={"refusals": dict(thresholds={"min_households": 1.5})})),
                          ("SMC", dict(rules={"refusals": dict(thresholds={"refusal_rate": float("nan")})})), ("SMC", dict(rules=every))]:
            with self.assertRaises(typesets.TypeRefused, msg=str(body)[:80]):
                self.types.save(key, body)

    def test_a_new_type_starts_from_the_standard_set_and_can_copy_another(self):
        self.types.add("vitamin-a", "Vitamin A supplementation")
        new = self.of("VITAMIN-A")
        self.assertEqual((new["in_set"], new["differ"], new["added"]), (9, 0, True))
        self.types.copy("VITAMIN-A", "BEDNET")
        self.assertEqual(ruleset.defaults(self.types.doc(), "VITAMIN-A"), ruleset.defaults(self.types.doc(), "BEDNET"))
        for key, name in [("SMC", "again"), ("x", "too short"), ("GOOD", "")]:
            with self.assertRaises(typesets.TypeRefused):
                self.types.add(key, name)
        with self.assertRaises(typesets.TypeRefused):
            self.types.copy("SMC", "SMC")

    def test_a_campaign_of_an_unknown_type_follows_the_default_set(self):
        odd = Days(Store(Path(self.dir.name) / "d.sqlite"), RULES, campaign=dict(key="c-odd", name="Odd", type="SOMETHING"), types=self.types)
        self.types.save("DEFAULT", dict(rules={"refusals": dict(included=False)}))
        self.assertNotIn("refusals", ids(odd.run(2)))
        self.assertIn("refusals", ids(self.smc.run(2)))


class CampaignsTest(unittest.TestCase):
    def test_a_campaign_that_cannot_be_read_is_still_listed_and_keys_are_checked(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        ok = Days(Store(Path(d.name) / "a.sqlite"), RULES)

        def broken(day, include_late=False):
            raise OSError("the database is away")

        bad = Days(Store(Path(d.name) / "b.sqlite"), RULES, facts_for=broken, campaign=dict(key="c-bad", name="Unreadable", type="AZT"))
        campaigns = Campaigns()
        campaigns.add("main", ok, state="Sample")
        campaigns.add("other-one", bad, state="Elsewhere")
        listed = campaigns.listing()
        self.assertEqual([(c["slug"], c["main"], c["figures"] is not None) for c in listed], [("main", True, True), ("other-one", False, False)])
        self.assertEqual(listed[1]["error"], "OSError")
        self.assertEqual(listed[1]["type"], "AZT")
        for slug in ("main", "Bad Key", "../x", ""):
            with self.assertRaises(ValueError):
                campaigns.add(slug, ok)
        self.assertIsNone(campaigns.get("nope"))

    def test_every_campaign_file_beside_the_main_one_is_valid(self):
        from service import campaign
        folder = settings.load({}).campaigns_dir
        for path in sorted(folder.glob("*.json")):
            c = campaign.load(path)
            self.assertRegex(path.stem, r"^[a-z0-9][a-z0-9-]{0,39}$")
            self.assertGreaterEqual(len(c["teams"]), 2, path.name)


class TypeSetHttpTest(unittest.TestCase):
    def serve(self, **env):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        server = build(replace(settings.load(env), host="127.0.0.1", port=0, store_path=Path(d.name) / "s.sqlite"))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.addCleanup(server.server_close)
        return f"http://127.0.0.1:{server.server_address[1]}"

    def call(self, base, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(base + path, data=data, method=method, headers={"Content-Type": "application/json"} if data is not None else {})
        try:
            with urllib.request.urlopen(req) as r:  # noqa: S310 - a local test server
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_two_sample_campaigns_follow_their_own_type_and_the_administrators_change(self):
        base = self.serve()
        listed = self.call(base, "GET", "/api/campaigns")[1]["campaigns"]
        self.assertEqual([(c["slug"], c["type"], c["main"]) for c in listed], [("main", "SMC", True), ("sample-bednet", "BEDNET", False)])
        self.assertTrue(all(c["figures"]["target"] > 0 for c in listed))
        main, nets = self.call(base, "GET", "/api/days/2")[1], self.call(base, "GET", "/api/c/sample-bednet/days/2")[1]
        self.assertIn("missed_children", ids(main))
        self.assertNotIn("missed_children", ids(nets))
        status, view = self.call(base, "PUT", "/api/rules/types/BEDNET", dict(rules={"refusals": dict(included=False)}))
        self.assertEqual(status, 200)
        self.assertTrue(self.call(base, "GET", "/api/rules/types")[1]["can_edit"])
        self.assertNotIn("refusals", ids(self.call(base, "POST", "/api/c/sample-bednet/days/2/runs", {})[1]))
        self.assertIn("refusals", ids(self.call(base, "POST", "/api/days/2/runs", {})[1]))
        self.assertEqual(self.call(base, "GET", "/api/c/sample-bednet/rules/config")[1]["on"], 7)
        self.assertEqual(self.call(base, "POST", "/api/rules/types/BEDNET/reset", {})[0], 200)
        self.assertEqual(self.call(base, "GET", "/api/c/sample-bednet/rules/config")[1]["on"], 8)
        self.assertEqual(self.call(base, "POST", "/api/rules/types", dict(key="IPV", name="Polio campaign"))[0], 200)
        self.assertEqual(self.call(base, "POST", "/api/rules/types/IPV/copy", {"from": "BEDNET"})[0], 200)
        self.assertEqual(self.call(base, "PUT", "/api/rules/types/SMC", dict(rules={"refusals": dict(thresholds={"refusal_rate": 9})}))[0], 400)
        self.assertEqual(self.call(base, "GET", "/api/c/nope/days/2")[0], 404)

    def test_decisions_of_two_campaigns_do_not_mix(self):
        base = self.serve()
        key = self.call(base, "GET", "/api/c/sample-bednet/days/2")[1]["recommendations"][0]["key"]
        self.assertEqual(self.call(base, "POST", "/api/c/sample-bednet/days/2/decisions", dict(key=key, action=0, note=""))[0], 200)
        main = self.call(base, "GET", "/api/days/2")[1]
        self.assertFalse(any(r.get("decision") for r in main["recommendations"]))

    def test_with_admin_roles_set_only_an_administrator_changes_a_type(self):
        base = self.serve(ADMIN_ROLES="SUPERUSER")
        status, body = self.call(base, "PUT", "/api/rules/types/SMC", dict(rules={"refusals": dict(included=False)}))
        self.assertEqual(status, 403)
        self.assertIn("administrator", body["error"])
        got = self.call(base, "GET", "/api/rules/types")[1]
        self.assertFalse(got["can_edit"])
        self.assertEqual(self.call(base, "PUT", "/api/rules/config/refusals", dict(enabled=False))[0], 200)  # a supervisor's own campaign stays open


if __name__ == "__main__":
    unittest.main()
