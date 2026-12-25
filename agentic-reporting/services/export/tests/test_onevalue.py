"""One value beside a target: the count beside a share, or beside the target itself, is the one the share is made of, under its own name; what was done
where there is no target stands by itself; a count that stands alone still counts everybody; partners get what they got before."""
import time
import unittest

from exporter import model, onevalue, policy
from exporter.lens import Lens, Person, Refused

NOW = "2026-09-01T00:00:00Z"
CAMPAIGNS = {"SMC": "SMC 2026", "ITN": "Bed nets 2026"}
PAIR = {"treated": ("treated_in_coverage", "treated_without_target", "target", "target_achievement"), "nets_distributed": ("nets_in_coverage", "nets_without_target", "target_nets", "net_coverage")}


def report(key, kind, who):
    r = next(r for r in policy.catalogue()["reports"] if r["key"] == key); camp = CAMPAIGNS[kind]
    secs = [{**s, "id": f"s{i}"} for i, s in enumerate(r["sections"]) if kind in (s.get("campaignTypes") or [kind])]
    spec = {"title": r["title"], "basedOn": key, "campaign": camp, "audience": "partner" if who == "partner" else "internal", "filters": [{"dimension": "campaign", "op": "eq", "value": camp}], "sections": secs}
    return model.build(spec, who, Lens(Person(role=who, name=who), time.monotonic() + 90), "xlsx", NOW)


def asked(kind, measures, dimension=None, filters=()):
    """The data service's own answer: {place: {measure: value}}."""
    q = {"kind": "breakdown", "dimension": dimension, "limit": 500} if dimension else {"kind": "value"}
    q.update(measure=measures[0], **({"measures": measures[1:]} if measures[1:] else {}), filters=[{"dimension": "campaign", "op": "eq", "value": CAMPAIGNS[kind]}, *filters])
    rows = Lens(Person(role="national", name="national"), time.monotonic() + 60).ask(q, NOW)["data"]["rows"]
    return {r.get("group") if dimension else None: {measures[0]: r["value"], **(r.get("values") or {})} for r in rows}


class OneValue(unittest.TestCase):
    def test_beside_a_target_stands_the_count_behind_the_share(self):
        for kind, key in (("SMC", "campaign-review"), ("SMC", "performance-by-area"), ("SMC", "daily-progress"), ("ITN", "final-coverage")):
            seen = 0
            for s in report(key, kind, "national")["sections"]:
                ks = [c["key"] for c in s["columns"]]
                for whole, (half, rest, target, share) in PAIR.items():
                    self.assertFalse(whole in ks and {target, share} & set(ks), (key, s["title"]))
                    if s["status"] == "ok" and {half, target, share} <= set(ks) and s["query"]["kind"] == "breakdown":
                        seen += 1; at = [ks.index(k) for k in (half, target, share)]
                        for h, t, v in ([r[i] for i in at] for r in s["rows"]):
                            if t and isinstance(v, (int, float)): self.assertAlmostEqual(h / t, v, places=6)
            self.assertGreater(seen, 0, key)

    def test_rows_and_total_are_the_data_service_s_own(self):
        s = next(s for s in report("performance-by-area", "SMC", "national")["sections"] if s["title"] == "Results by district")
        ks = [c["key"] for c in s["columns"]]; h, z = ks.index("treated_in_coverage"), ks.index("treated_without_target")
        self.assertEqual([c["label"] for c in s["columns"] if c["key"] in ("treated_in_coverage", "treated_without_target")], ["Treated, facilities with a target", "Treated where there is no target"])
        want, all_ = asked("SMC", ["treated", "treated_in_coverage", "treated_without_target", "refused"], "lga"), asked("SMC", ["treated", "treated_in_coverage", "treated_without_target", "refused"])[None]
        for r in s["rows"]:
            self.assertEqual((r[h], r[z], r[ks.index("refused")]), tuple(want[r[0]][k] for k in ("treated_in_coverage", "treated_without_target", "refused")), r[0])
        tot = model.totals(s)
        self.assertEqual((tot[h], tot[z], tot[ks.index("refused")]), (all_["treated_in_coverage"], all_["treated_without_target"], all_["refused"]))
        self.assertEqual(tot[h] + tot[z], all_["treated"]); self.assertGreater(tot[z], 0)

    def test_single_figures_are_read_as_one_block(self):
        d = report("campaign-review", "SMC", "national"); want = asked("SMC", ["treated_in_coverage", "treated_without_target"])[None]
        one = {s["columns"][0]["key"]: s for s in d["sections"] if s["status"] == "ok" and s["query"].get("kind") == "value"}
        self.assertNotIn("treated", one)
        for k, v in want.items():
            self.assertEqual((one[k]["rows"][0][0], one[k]["title"]), (v, one[k]["columns"][0]["label"]))
        self.assertNotIn("also where there is no target", one["treated_in_coverage"]["note"])
        self.assertFalse(d["parts_first"], "it is still the catalogue's own report")
        self.assertNotIn("Treated counts every treatment", " ".join(v for _, v in d["notes"]))

    def test_a_count_by_itself_counts_everybody(self):
        s = next(s for s in report("day-by-day", "SMC", "national")["sections"] if s["title"] == "Running total of treated")
        self.assertEqual(s["rows"][-1][1], asked("SMC", ["treated"])[None]["treated"])

    def test_partners_get_what_they_got(self):
        for key in ("campaign-review", "daily-progress", "partner-summary"):
            d = report(key, "SMC", "partner")
            self.assertIn("treated", [c["key"] for s in d["sections"] for c in s["columns"]], key)
            for s in d["sections"]:
                self.assertFalse([c["key"] for c in s["columns"] if c["key"].endswith(("_in_coverage", "_without_target"))], (key, s["title"]))


class Pairing(unittest.TestCase):
    """Without the data service: what is asked instead of what."""
    W = type("W", (), {"measures": {k: {} for k in ("treated", "treated_in_coverage", "treated_without_target", "target", "target_achievement", "records", "records_in_coverage", "records_without_target", "population_coverage")}, "label": lambda self, k: k.upper()})()

    def ask(self, sections, some=5, partner=False):
        def one(m):
            if some is None:
                raise Refused("not for you")
            return some
        cfg = policy.config(); defs = {k: {"derived": v} for k, v in cfg["definitions"].items() if isinstance(v, str)}
        return onevalue.sections(sections, defs, self.W, cfg, partner, one)

    def test_only_beside_a_target(self):
        table = lambda *ms, kind="breakdown": {"id": "a", "title": "Mine", "query": {"kind": kind, "measure": ms[0], "measures": list(ms[1:])}}
        got = lambda s, **k: onevalue.measures(self.ask([s], **k)[0]["query"])
        self.assertEqual(got(table("target", "treated", "records")), ["target", "treated_in_coverage", "treated_without_target", "records"])
        self.assertEqual(got(table("target", "treated"), some=0), ["target", "treated_in_coverage"], "no column of zeros is added")
        for alone in (table("treated", "records"), table("treated", kind="series"), {**table("treated", "target"), "query": {**table("treated", "target")["query"], "compute": {"steps": [{"op": "running_total"}]}}}):
            self.assertEqual(self.ask([alone]), [alone])
        for k in ({"some": None}, {"partner": True}):
            self.assertEqual(self.ask([table("target", "treated")], **k), [table("target", "treated")])

    def test_a_missing_line_is_added_once_and_the_order_stays(self):
        one = lambda i, m: {"id": i, "title": m, "query": {"kind": "value", "measure": m}}
        got = self.ask([one("a", "target_achievement"), one("b", "treated"), one("c", "records")])
        self.assertEqual([(s["id"], s["query"]["measure"]) for s in got], [("a", "target_achievement"), ("b", "treated_in_coverage"), ("b-treated_without_target", "treated_without_target"), ("c", "records")])
        self.assertEqual(self.ask([one("b", "treated"), one("c", "records")])[0]["title"], "treated")


if __name__ == "__main__":
    unittest.main()
