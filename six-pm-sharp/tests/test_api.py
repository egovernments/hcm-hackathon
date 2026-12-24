import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path
from urllib.parse import quote

from service import settings
from service.server import build


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.settings = replace(settings.load({}), host="127.0.0.1", port=0, store_path=Path(self.dir.name) / "s.sqlite")
        self.start()

    def start(self):
        self.server = build(self.settings)
        self.base = "http://127.0.0.1:%d" % self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def tearDown(self):
        self.stop()
        self.dir.cleanup()

    def call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read())

    def test_day_view(self):
        status, d = self.call("GET", "/api/days/2")
        self.assertEqual(status, 200)
        self.assertEqual((len(d["recommendations"]), d["open"], d["editable"], d["source"]), (9, 9, True, "sample"))
        self.assertEqual(d["run"]["number"], 1)
        self.assertEqual(d["plan"]["check"]["total"], 2592)
        self.assertFalse(d["plan"]["confirmed"])

    def test_day_view_carries_what_the_screen_draws(self):
        _, d = self.call("GET", "/api/days/2")
        self.assertEqual((d["total_days"], d["done_before"] > 0, d["not_read"]), (5, True, []))
        self.assertTrue(d["campaign"])
        for t in d["teams"]:
            self.assertTrue({"id", "name", "planned", "capacity", "done", "sync", "last"} <= set(t))
        for r in d["recommendations"]:
            self.assertEqual(len(r["evidence"]), 3)
            self.assertTrue(all(a["label"] for a in r["actions"]))

    def test_today_so_far(self):
        status, d = self.call("GET", "/api/days/2/live")
        self.assertEqual((status, d["as_of"], len(d["teams"]), d["done_before"]), (200, "14:00", 6, 1361))
        self.assertEqual(self.call("GET", "/api/days/9/live")[0], 404)

    def test_decision_survives_a_restart_and_a_second_run(self):
        key = "coverage_below_plan:T4"
        status, d = self.call("POST", "/api/days/2/decisions", dict(key=key, action=0, note="agreed with team lead"))
        self.assertEqual((status, d["open"]), (200, 8))
        self.stop()
        self.start()
        status, d = self.call("POST", "/api/days/2/runs", dict(include_late=True))
        self.assertEqual((d["run"]["number"], d["run"]["include_late"]), (2, True))
        rec = next(r for r in d["recommendations"] if r["key"] == key)
        self.assertEqual(rec["decision"]["action"], 0)
        self.assertEqual({t["id"]: t for t in d["teams"]}["T3"]["done"], 344)
        self.assertEqual({t["id"]: t["target"] for t in d["plan"]["teams"]}["T4"], 460)

    def test_undo(self):
        key = "refusals:Village 7"
        self.call("POST", "/api/days/2/decisions", dict(key=key, action=0))
        status, d = self.call("DELETE", "/api/days/2/decisions?key=" + quote(key))
        self.assertEqual((status, d["open"]), (200, 9))

    def test_bad_decisions_are_refused(self):
        self.assertEqual(self.call("POST", "/api/days/2/decisions", dict(key="nope", action=0))[0], 404)
        self.assertEqual(self.call("POST", "/api/days/2/decisions", dict(key="refusals:Village 7", action=9))[0], 400)
        self.assertEqual(self.call("POST", "/api/days/2/decisions", dict(key="refusals:Village 7", action="0"))[0], 400)

    def test_payment_exclusion_needs_confirmation(self):
        body = dict(key="outside_assigned_area:Village 9", action=2)
        status, d = self.call("POST", "/api/days/2/decisions", body)
        self.assertEqual((status, d["needs_confirmation"]), (409, True))
        status, d = self.call("POST", "/api/days/2/decisions", dict(body, confirmed=True))
        self.assertEqual(status, 200)

    def test_earlier_day_can_be_read_but_not_changed(self):
        self.assertEqual(self.call("POST", "/api/days/1/plan/confirm", {})[0], 200)  # yesterday closes when its plan is confirmed
        status, d = self.call("GET", "/api/days/1")
        self.assertEqual((status, d["editable"]), (200, False))
        key = d["recommendations"][0]["key"]
        for method, path, body in [("POST", "/api/days/1/decisions", dict(key=key, action=0)),
                                   ("DELETE", "/api/days/1/decisions?key=" + quote(key), None),
                                   ("PUT", "/api/days/1/plan", dict(adjust={"T1": 5})),
                                   ("POST", "/api/days/1/own", dict(what="x")),
                                   ("POST", "/api/days/1/plan/confirm", {})]:
            self.assertEqual(self.call(method, path, body)[0], 409, path)
        self.assertEqual(self.call("GET", "/api/days/1")[1]["open"], d["open"])

    def test_a_day_that_has_not_started_is_refused(self):
        status, d = self.call("GET", "/api/days/3")
        self.assertEqual(status, 404)
        self.assertTrue("has not started" in d["error"] or "no Day 3" in d["error"])
        self.assertEqual(self.call("POST", "/api/days/3/plan/confirm", {})[0], 404)

    def test_unknown_day_and_path(self):
        self.assertEqual(self.call("GET", "/api/days/9")[0], 404)
        self.assertEqual(self.call("GET", "/api/days/2/nope")[0], 404)
        self.assertEqual(self.call("POST", "/api/days/2/plan/validate", [1])[0], 400)

    def test_plan_edit_validate_confirm_and_versions(self):
        bad = dict(moves=[{"from": "T4", "to": "T2", "n": 500}])
        status, v = self.call("POST", "/api/days/2/plan/validate", bad)
        self.assertEqual((status, v["check"]["problems"]), (200, 1))
        self.assertEqual(self.call("GET", "/api/days/2")[1]["plan"]["changes"]["moves"], [])  # validate saves nothing
        self.call("PUT", "/api/days/2/plan", bad)
        status, d = self.call("POST", "/api/days/2/plan/confirm", {})
        self.assertEqual(status, 409)
        self.assertEqual(d["check"]["problems"], 1)
        tip = next(i for i in self.call("POST", "/api/days/2/plan/validate", {"moves": []})[1]["check"]["items"] if i["level"] == "tip")
        good = dict(moves=[{k: tip["fix"][k] for k in ("from", "to", "n")}])
        self.call("PUT", "/api/days/2/plan", good)
        status, d = self.call("POST", "/api/days/2/plan/confirm", {})
        self.assertEqual((status, [v["version"] for v in d["plan"]["versions"]], d["plan"]["confirmed"]), (200, [1], True))
        self.assertEqual(d["plan"]["versions"][0]["total"], 2592)
        d = self.call("PUT", "/api/days/2/plan", dict(adjust={"T2": 10}, moves=good["moves"]))[1]
        self.assertFalse(d["plan"]["confirmed"])  # an edit after confirming needs a new version
        d = self.call("POST", "/api/days/2/plan/confirm", {})[1]
        self.assertEqual([v["version"] for v in d["plan"]["versions"]], [1, 2])

    def test_bad_plan_changes_are_refused(self):
        for body in [dict(adjust={"T9": 5}), dict(adjust={"T1": "5"}), dict(moves=[{"from": "T1", "to": "T1", "n": 5}]),
                     dict(moves=[{"from": "T1", "to": "T2", "n": -5}]), dict(moves=["x"])]:
            self.assertEqual(self.call("PUT", "/api/days/2/plan", body)[0], 400, body)

    def test_reset_starts_the_sample_day_again(self):
        self.call("POST", "/api/days/2/decisions", dict(key="refusals:Village 7", action=0))
        self.call("PUT", "/api/days/2/plan", dict(adjust={"T2": 10}))
        status, d = self.call("POST", "/api/days/2/reset", {})
        self.assertEqual((status, d["open"], d["run"]["number"], d["plan"]["changes"]), (200, 9, 1, dict(adjust={}, moves=[])))
        self.assertEqual(self.call("POST", "/api/days/1/reset", {})[0], 409)

    def test_summaries(self):
        status, s = self.call("GET", "/api/days/2/summary")
        self.assertEqual((status, s["totals"]["done"]), (200, 1491))
        status, c = self.call("GET", "/api/campaign/summary")
        self.assertEqual((status, len(c["days"]), c["finish_day"]), (200, 2, 8))
        self.assertEqual(self.call("GET", "/api/days/9/summary")[0], 404)

    def test_own_recommendation_adds_to_the_plan(self):
        before = self.call("GET", "/api/days/2")[1]["plan"]["check"]["total"]
        status, d = self.call("POST", "/api/days/2/own", dict(what="Cover the market area", team="T2", children=30))
        self.assertEqual((status, len(d["recommendations"])), (200, 10))
        self.assertEqual(d["plan"]["check"]["total"], before + 30)
        self.assertEqual(self.call("POST", "/api/days/2/own", dict(what=""))[0], 400)

    def test_the_stamp_moves_when_something_is_stored_and_only_then(self):
        self.call("GET", "/api/days/2")  # the first look at a day stores its run
        first = self.call("GET", "/api/stamp")[1]
        self.call("GET", "/api/days/2")
        self.assertEqual(self.call("GET", "/api/stamp")[1], first)  # reading again stores nothing
        self.call("POST", "/api/days/2/own", dict(what="Cover the market area", team="T2"))
        after = self.call("GET", "/api/stamp")[1]
        self.assertEqual(after["started"], first["started"])
        self.assertGreater(after["changed"], first["changed"])

    def test_a_message_to_a_team_is_a_notice_at_once_and_goes_with_it_when_removed(self):
        _, d = self.call("POST", "/api/days/2/own", dict(what="Start with the far villages", team="T3"))
        key = next(r["key"] for r in d["recommendations"] if r["rule_id"] == "own")
        notices = self.call("GET", "/api/days/2/notices")[1]["notices"]
        self.assertEqual(sorted((n["to_kind"], n["to_id"], n["version"]) for n in notices), [("facility", "", 0), ("team", "T3", 0)])
        self.assertEqual(notices[0]["lines"], ["Start with the far villages"])
        self.assertFalse(d["plan"]["confirmed"])  # the plan itself is still a draft
        self.call("POST", "/api/days/2/own", dict(what="Ask for one more day", up="campaign_manager"))  # upward: nobody below is told
        self.assertEqual(len(self.call("GET", "/api/days/2/notices")[1]["notices"]), 2)
        self.assertEqual(self.call("DELETE", "/api/days/2/own?key=" + quote(key))[0], 200)
        self.assertEqual(self.call("GET", "/api/days/2/notices")[1]["notices"], [])


if __name__ == "__main__":
    unittest.main()
