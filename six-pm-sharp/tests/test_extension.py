"""The campaign extended, each day's target and result kept together, and the plan handed from the one who prepares it."""
import json
import math
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from dataclasses import replace
from http.server import ThreadingHTTPServer
from pathlib import Path

from service import rules, settings
from service.days import Days, Refused
from service.registry import Campaigns
from service.server import make_handler
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)


def team(view, tid):
    return next(t for t in view["plan"]["teams"] if t["id"] == tid)


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "s.sqlite")
        self.days = Days(self.store, RULES)


class LedgerTest(Base):
    def test_each_day_keeps_target_and_achieved_together_for_every_team(self):
        self.days.view(2)
        rows = {(r["day"], r["team"]): r for r in self.store.ledger()}
        self.assertEqual(len(rows), 12)  # the earlier day is run too: 2 days, 6 teams
        self.assertEqual((rows[(2, "T4")]["target"], rows[(2, "T4")]["achieved"], rows[(2, "T4")]["basis"]), (360, 187, "campaign plan"))
        self.assertEqual(rows[(1, "T4")]["achieved"], 198)

    def test_the_target_is_what_the_confirmed_plan_of_the_day_before_told_the_team(self):
        days = Days(self.store, RULES, today=1)
        told = team(days.confirm(1), "T4")["target"]
        Days(self.store, RULES, today=2).run(2)
        row = next(r for r in self.store.ledger() if (r["day"], r["team"]) == (2, "T4"))
        self.assertEqual((row["planned"], row["target"], row["basis"]), (360, told, "plan of Day 1, version 1"))
        self.assertNotEqual(told, 360)

    def test_a_later_run_of_the_day_updates_its_row_and_a_reset_clears_it(self):
        self.days.run(2, include_late=True)
        late = next(r for r in self.store.ledger() if (r["day"], r["team"]) == (2, "T3"))
        self.assertGreater(late["achieved"], 298)
        self.store.reset(2)
        self.assertFalse([r for r in self.store.ledger() if r["day"] == 2])


class ExtensionTest(Base):
    def test_without_an_extension_the_gap_of_today_is_carried_to_tomorrow(self):
        v = self.days.view(2)
        self.assertEqual(team(v, "T4")["target"], 360 + 173)
        self.assertIsNone(v["extension"])
        self.assertIsNone(v["plan"]["spread"])

    def test_extended_the_target_stays_and_what_is_left_is_spread_over_the_days_left(self):
        before = self.days.campaign()
        after = self.days.extend(2, "rain on Day 2", by="dm-1")
        self.assertEqual((before["target"], before["total_days"]), (10800, 5))
        self.assertEqual((after["target"], after["total_days"], after["planned_days"]), (10800, 7, 5))
        self.assertEqual(after["extension"]["extra_days"], 2)
        v = self.days.view(2)
        t4 = team(v, "T4")
        self.assertEqual(t4["target"], math.ceil((1800 - 198 - 187) / 5))
        self.assertEqual(t4["parts"], ["1415 left over 5 days"])
        self.assertIn("spread over the 5 days left after the extension", t4["next"][0])
        self.assertLess(v["plan"]["check"]["total"], v["plan"]["check"]["most_possible"])

    def test_the_schedule_shows_every_day_with_target_and_achieved(self):
        days = self.days.extend(2)["schedule"]
        self.assertEqual([(d["day"], d["state"]) for d in days],
                         [(1, "closed"), (2, "today"), (3, "to come"), (4, "to come"), (5, "to come"), (6, "added"), (7, "added")])
        self.assertEqual((days[1]["target"], days[1]["achieved"]), (2160, 1491))
        self.assertIsNone(days[4]["achieved"])
        left = 10800 - sum(d["achieved"] for d in days[:2])
        self.assertTrue(left <= sum(d["target"] for d in days[2:]) < left + 5 * 6)  # rounded up for each team and day

    def test_decisions_and_moves_still_work_on_top_of_the_spread(self):
        self.days.extend(2)
        base = team(self.days.view(2), "T1")["target"]
        v = self.days.set_plan(2, dict(adjust={"T1": 25}, moves=[]))
        self.assertEqual(team(v, "T1")["target"], base + 25)

    def test_a_plan_confirmed_before_the_extension_must_be_confirmed_again(self):
        self.assertTrue(self.days.confirm(2)["plan"]["confirmed"])
        self.days.extend(1)
        v = self.days.view(2)
        self.assertFalse(v["plan"]["confirmed"])
        self.assertTrue(v["plan"]["outdated"])
        again = self.days.confirm(2)
        self.assertTrue(again["plan"]["confirmed"])
        self.assertFalse(again["plan"]["outdated"])

    def test_the_finish_rule_measures_against_the_new_end_and_the_same_target(self):
        was = next(r for r in self.days.view(2)["recommendations"] if r["rule_id"] == "will_not_finish")
        self.days.extend(1)
        now = next(r for r in self.days.view(2)["recommendations"] if r["rule_id"] == "will_not_finish")
        self.assertEqual(was["evidence"][1]["value"], now["evidence"][1]["value"])  # the same finish day: the target did not grow
        self.assertEqual(now["evidence"][2]["value"], "Day 6")
        self.days.extend(MAX := 3)
        self.assertEqual(self.days.view(2)["total_days"], 6 + MAX)
        self.assertFalse([r for r in self.days.view(2)["recommendations"] if r["rule_id"] == "will_not_finish"])

    def test_decisions_are_kept_when_the_campaign_is_extended(self):
        key = self.days.view(2)["recommendations"][0]["key"]
        self.days.decide(2, key, 0)
        self.days.extend(1)
        self.assertEqual(next(r for r in self.days.view(2)["recommendations"] if r["key"] == key)["decision"]["action"], 0)

    def test_an_extension_of_today_can_be_taken_back_and_bad_numbers_are_refused(self):
        self.days.extend(2)
        back = self.days.undo_extension()
        self.assertEqual((back["total_days"], back["extension"]), (5, None))
        self.assertEqual(team(self.days.view(2), "T4")["target"], 533)
        for bad in (0, -1, 15, 1.5, "2", True, None):
            with self.assertRaises(Refused):
                self.days.extend(bad)
        with self.assertRaises(Refused):
            self.days.undo_extension()
        self.days.extend(14)
        with self.assertRaises(Refused):
            self.days.extend(1)


class HandoverTest(Base):
    def test_the_facility_supervisor_sees_nothing_of_a_plan_still_being_prepared(self):
        key = self.days.view(2)["recommendations"][0]["key"]
        self.days.decide(2, key, 0)
        self.days.set_plan(2, dict(adjust={"T1": 40}, moves=[]))
        seen = self.days.view(2, published=True)
        self.assertEqual((seen["role"], seen["editable"]), ("viewer", False))
        self.assertTrue(seen["plan"]["waiting"])
        self.assertIsNone(seen["plan"]["published"])
        self.assertFalse(any(r["decision"] for r in seen["recommendations"]))
        self.assertEqual(seen["plan"]["changes"], dict(adjust={}, moves=[]))

    def test_once_confirmed_the_plan_is_visible_and_a_later_draft_is_not(self):
        key = self.days.view(2)["recommendations"][0]["key"]
        self.days.decide(2, key, 0)
        told = team(self.days.confirm(2, by="ds-1"), "T1")["target"]
        self.days.set_plan(2, dict(adjust={"T1": 40}, moves=[]))  # the district supervisor starts changing it again
        seen = self.days.view(2, published=True)
        self.assertFalse(seen["plan"]["waiting"])
        self.assertEqual(seen["plan"]["published"]["version"], 1)
        self.assertEqual(team(seen, "T1")["target"], told)
        self.assertEqual(next(r for r in seen["recommendations"] if r["key"] == key)["decision"]["action"], 0)
        self.assertEqual(team(self.days.view(2), "T1")["target"], told + 40)

    def test_confirming_sends_one_notice_to_the_facility_supervisor_and_one_to_each_team(self):
        v = self.days.confirm(2)
        self.assertEqual(v["plan"]["sent"], dict(facility=1, teams=6, read=0))
        mine = self.days.notices(2, "facility")
        self.assertEqual((len(mine["notices"]), mine["unseen"]), (1, 1))
        self.assertIn("Day 3 is confirmed (version 1)", mine["notices"][0]["title"])
        t4 = self.days.notices(2, "team:T4")["notices"]
        self.assertEqual(len(t4), 1)
        self.assertEqual(t4[0]["lines"], team(v, "T4")["next"])
        self.assertEqual(self.days.notices_seen(2, "facility")["unseen"], 0)
        self.assertEqual(self.days.notices(2, "team")["unseen"], 6)
        self.days.set_plan(2, dict(adjust={"T1": 10}, moves=[]))
        self.days.confirm(2)
        self.assertEqual(len(self.days.notices(2)["notices"]), 14)
        self.assertIn("replaces version 1", self.days.notices(2, "facility")["notices"][0]["lines"][0])

    def test_a_recommendation_the_district_supervisor_adds_reaches_the_team_and_the_facility_supervisor_on_confirmation(self):
        v = self.days.add_own(2, "Start at the market before 08:00", team="T4", by="ds-1")
        self.days.add_own(2, "Two more vaccine carriers are needed", up="campaign_manager")
        key = next(r["key"] for r in v["recommendations"] if r["rule_id"] == "own")
        self.assertIn("Start at the market before 08:00", team(v, "T4")["next"])
        seen = self.days.view(2, published=True)
        self.assertFalse(any(r["decision"] for r in seen["recommendations"] if r["rule_id"] == "own"))  # still being prepared
        self.days.confirm(2)
        seen = self.days.view(2, published=True)
        self.assertEqual(sum(1 for r in seen["recommendations"] if r["rule_id"] == "own" and r["decision"]), 2)
        self.assertIn("Start at the market before 08:00", self.days.notices(2, "team:T4")["notices"][0]["lines"])
        lines = self.days.notices(2, "facility")["notices"][0]["lines"]
        self.assertIn("Added by the district supervisor, for T4: Start at the market before 08:00", lines)
        self.assertIn("Added by the district supervisor, for Campaign manager: Two more vaccine carriers are needed", lines)
        self.assertEqual(sum(1 for r in self.days.remove_own(2, key)["recommendations"] if r["rule_id"] == "own"), 1)
        self.assertEqual(self.days.add_own(2, "Another one")["recommendations"][-1]["key"], "own:3")  # numbers are not reused
        for bad in (dict(up="someone"), dict(up="campaign_manager", team="T1")):
            with self.assertRaises(Refused):
                self.days.add_own(2, "x", **bad)
        with self.assertRaises(Refused):
            self.days.remove_own(2, "own:99")

    def test_a_plan_confirmed_before_an_extension_is_no_longer_shown_as_current(self):
        self.days.confirm(2)
        self.days.extend(1)
        self.assertTrue(self.days.view(2, published=True)["plan"]["waiting"])


class Who:
    """Stands in for the HCM sign-in: the cookie value is the role held."""

    def user(self, token):
        return dict(id="u-" + token, name=token, roles=[token]) if token else None


class RolesHttpTest(unittest.TestCase):
    def serve(self, **env):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        s = replace(settings.load(env), host="127.0.0.1", port=0)
        main, camps = Days(Store(Path(d.name) / "s.sqlite"), RULES), Campaigns()
        camps.add("main", main)
        camps.add("other", Days(Store(Path(d.name) / "o.sqlite"), RULES, campaign=dict(key="other", name="Another campaign", type="SMC")))
        camps.add("area-2", Days(Store(Path(d.name) / "a.sqlite"), RULES, campaign=dict(key="area-2", name="Sample campaign \u00b7 ward 2", type="SMC")), area="W_2")
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(s, RULES, main, sessions=Who(), campaigns=camps))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)  # runs first: stop serving, then close
        return f"http://127.0.0.1:{server.server_address[1]}"

    def call(self, base, method, path, body=None, role=""):
        headers = {"Cookie": f"sps_session={role}"} if role else {}
        data = None if body is None else json.dumps(body).encode()
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req) as r:  # noqa: S310 - a local test server
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_the_district_supervisor_prepares_and_the_facility_supervisor_sees_the_confirmed_plan(self):
        base = self.serve(PLANNER_ROLES="DISTRICT_SUPERVISOR")
        ds, hf = "DISTRICT_SUPERVISOR", "HEALTH_FACILITY_SUPERVISOR"
        key = self.call(base, "GET", "/api/days/2", role=ds)[1]["recommendations"][0]["key"]
        for method, path, body in (("POST", "/api/days/2/decisions", dict(key=key, action=0)), ("PUT", "/api/days/2/plan", dict(adjust={}, moves=[])),
                                   ("POST", "/api/days/2/plan/confirm", {}), ("POST", "/api/days/2/runs", {}), ("POST", "/api/days/2/reset", {}),
                                   ("POST", "/api/campaign/extension", dict(days=1)), ("DELETE", "/api/campaign/extension", None),
                                   ("DELETE", "/api/days/2/decisions?key=" + key, None),
                                   ("POST", "/api/days/2/own", dict(what="x")), ("DELETE", "/api/days/2/own?key=own:1", None)):
            status, answer = self.call(base, method, path, body, role=hf)
            self.assertEqual(status, 403, path)
            self.assertIn("district supervisor", answer["error"])
        self.assertEqual(self.call(base, "POST", "/api/days/2/decisions", dict(key=key, action=0), role=ds)[0], 200)
        waiting = self.call(base, "GET", "/api/days/2", role=hf)[1]
        self.assertEqual((waiting["role"], waiting["plan"]["waiting"]), ("viewer", True))
        self.assertFalse(any(r["decision"] for r in waiting["recommendations"]))
        self.assertEqual(self.call(base, "POST", "/api/days/2/plan/confirm", {}, role=ds)[0], 200)
        seen = self.call(base, "GET", "/api/days/2", role=hf)[1]
        self.assertEqual((seen["plan"]["waiting"], seen["plan"]["published"]["version"]), (False, 1))
        self.assertEqual(self.call(base, "GET", "/api/days/2/notices?to=facility", role=hf)[1]["unseen"], 1)
        self.assertEqual(self.call(base, "POST", "/api/days/2/notices/seen", {}, role=hf)[1]["unseen"], 0)
        self.assertEqual(self.call(base, "GET", "/api/days/2/summary", role=hf)[0], 200)
        self.assertEqual(self.call(base, "POST", "/api/days/2/plan/validate", {}, role=hf)[0], 200)

    def test_extension_over_http_and_no_role_check_unless_it_is_set_up(self):
        base = self.serve()
        status, c = self.call(base, "POST", "/api/campaign/extension", dict(days=2, reason="rain"), role="HEALTH_FACILITY_SUPERVISOR")
        self.assertEqual((status, c["total_days"], c["target"]), (200, 7, 10800))
        self.assertEqual(self.call(base, "GET", "/api/days/2")[1]["extension"]["reason"], "rain")
        self.assertEqual(self.call(base, "POST", "/api/campaign/extension", dict(days=99))[0], 400)
        self.assertEqual(self.call(base, "DELETE", "/api/campaign/extension")[1]["total_days"], 5)
        self.assertEqual(self.call(base, "DELETE", "/api/campaign/extension")[0], 404)

    def test_the_facility_supervisor_reads_the_rules_and_does_not_get_the_other_pages(self):
        base = self.serve(PLANNER_ROLES="DISTRICT_SUPERVISOR", ADMIN_ROLES="SYSTEM_ADMINISTRATOR")
        ds, hf = "DISTRICT_SUPERVISOR", "HEALTH_FACILITY_SUPERVISOR"
        self.assertEqual(self.call(base, "GET", "/api/session", role=hf)[1]["role"], "viewer")
        self.assertEqual(self.call(base, "GET", "/api/session", role=ds)[1]["role"], "planner")
        status, cfg = self.call(base, "GET", "/api/rules/config", role=hf)
        self.assertEqual((status, cfg["can_edit"]), (200, False))
        self.assertTrue(self.call(base, "GET", "/api/rules/config", role=ds)[1]["can_edit"])
        rule = cfg["rules"][0]["id"]
        for method, path, body in (("PUT", "/api/rules/config/" + rule, dict(enabled=False)), ("POST", "/api/rules/config/reset", {}),
                                   ("POST", "/api/days/2/check", dict(hour=12))):
            self.assertEqual(self.call(base, method, path, body, role=hf)[0], 403, path)
        self.assertEqual(self.call(base, "GET", "/api/days/2/alerts", role=hf)[0], 200)
        self.assertEqual(self.call(base, "PUT", "/api/rules/config/" + rule, dict(enabled=False), role=ds)[0], 200)
        self.assertFalse(self.call(base, "GET", "/api/rules/config", role=hf)[1]["rules"][0]["enabled"])
        for path in ("/api/campaigns?figures=0", "/api/c/other/days/2", "/api/c/other/plan"):
            self.assertEqual(self.call(base, "GET", path, role=hf)[0], 403, path)
            self.assertEqual(self.call(base, "GET", path, role=ds)[0], 200, path)
        self.assertEqual(self.call(base, "GET", "/api/campaigns?figures=0", role="SYSTEM_ADMINISTRATOR")[0], 200)
        self.assertEqual(self.call(base, "GET", "/api/c/main/days/2", role=hf)[0], 200)
        # The areas of the same campaign are open to everyone signed in; the view of another area is still read only.
        status, areas = self.call(base, "GET", "/api/areas", role=hf)
        self.assertEqual((status, [a["slug"] for a in areas["campaigns"]]), (200, ["main", "area-2"]))
        status, view = self.call(base, "GET", "/api/c/area-2/days/2", role=hf)
        self.assertEqual((status, view["role"]), (200, "viewer"))


if __name__ == "__main__":
    unittest.main()
