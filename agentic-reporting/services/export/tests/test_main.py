"""The main result a message takes from this service (/words, `main`): the same days, sentence, result and places as in the file."""
import json
import time
import unittest

from exporter import model, wording
from exporter.main import why_none
from exporter.formats import renderer
from exporter.lens import Lens
from tests.test_cycles import MINE, ONE, THREE, TWO, WHOLE, cycle, report, span
from tests.test_export import pdf_text

KEYS = {"line", "own", "short", "covers", "about", "result", "none", "look", "first", "plain", "started", "trend"}
ALL = f"the whole campaign, {model.ranges.days(WHOLE['from'], WHOLE['to'])}"


class Main(unittest.TestCase):
    def ask(self, spec, role="national"):
        self.doc = model.build(spec, role, Lens(role, time.monotonic() + 60), "pdf")
        got = json.loads(json.dumps(wording.words(self.doc, spec)))["main"]
        self.assertEqual(set(got), KEYS)
        return got

    def direct(self, *limits):
        q = {"kind": "value", "measure": "target_achievement", "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}, *limits]}
        return Lens("national", time.monotonic() + 30).ask(q, self.doc["now"])["data"]["rows"][0]["value"]

    def test_the_days_and_the_result_belong_together(self):
        two = cycle("in", [ONE, TWO])
        for limits, short, covers, about in (([], "whole campaign", ALL, {}), ([two], f"{ONE} and {TWO}", f"{ONE} and {TWO}", {"cycles": [ONE, TWO], **span(ONE, TWO)}),
                                             ([cycle("neq", ONE)], f"{TWO} and {THREE}", f"{TWO} and {THREE}", {"cycles": [TWO, THREE], **span(TWO, THREE)}), ([cycle("in", [TWO])], TWO, TWO, span(TWO))):
            for spec in (report([limits]), report([[]], limits)):
                with self.subTest(short=short):
                    got = self.ask(spec)
                    self.assertEqual((got["short"], got["covers"], got["about"], got["none"], got["own"]), (short, covers, about, None, False))
                    self.assertAlmostEqual(got["result"]["value"], self.direct(*limits))
                    self.assertEqual((got["result"]["measure"], got["result"]["unit"]), ("target_achievement", "percent"))
                    self.assertIn(got["result"]["text"], got["line"])
                    text = " ".join(pdf_text(renderer("pdf")(self.doc)[0]).split())
                    self.assertIn(got["result"]["text"], text)
                    self.assertIn(got["covers"], text)

    def test_one_plain_cycle_has_its_days(self):
        for measure in ("target_achievement", "records"):  # also when the main number isn't about the target
            spec = report([[cycle("eq", TWO)]])
            spec["sections"][0]["query"]["measure"] = measure
            got = self.ask(spec)
            self.assertEqual((got["about"], got["none"]), (span(TWO), None))
            self.assertIn(TWO, got["short"])
            self.assertNotIn("whole campaign", got["covers"])
            self.assertTrue(got["line"].startswith(f"SMC 2026, {TWO}: "), got["line"])

    def test_days_over_two_cycles(self):
        d = {"from": MINE[1]["to"], "to": MINE[2]["to"]}
        got = self.ask(report([[]], dates=d))
        self.assertEqual((got["short"], got["about"]), (model.ranges.days(d["from"], d["to"]), d))
        self.assertEqual(got["covers"], f"{got['short']} ({TWO} and {THREE})")

    def test_no_single_result_says_why(self):
        got = self.ask(report([[cycle("in", [ONE, TWO])], []]))
        self.assertEqual((got["short"], got["about"], got["result"], got["none"], got["look"]), ("different dates", {"mixed": True}, None, "mixed", ""))
        got = self.ask(report([[cycle("eq", "Cycle 9")]]))
        self.assertEqual((got["result"], got["none"], got["about"]), (None, "no_records", {"mixed": True}))
        self.assertNotIn("whole campaign", got["short"] + got["covers"])

    def test_a_figure_that_could_not_be_read(self):
        """The mail then waits and tries again. It doesn't go out without its result because some other part could be read."""
        doc = {"sections": [{"status": s, "query": {"kind": "value"}} for s in ("error", "ok")]}
        self.assertEqual(why_none(doc, None), "unread")

    def test_the_places_are_those_of_the_same_days(self):
        got = self.ask(report([[cycle("in", [ONE, TWO])]]))
        p = self.doc["answer"]["places"][0]
        self.assertTrue(got["look"].startswith(f"Look first at {p['name']}: {p['value']} of its target in these cycles, "), got["look"])
        self.assertNotEqual(got["look"], self.ask(report([[]]))["look"])

    def test_the_senders_own_sentence_is_marked(self):
        spec = report([[]])
        self.assertFalse(self.ask(spec)["own"])
        own = {**spec, "said": "Of the target, {{*|share}} was reached"}
        got = self.ask(own)
        self.assertEqual((got["line"], got["own"]), (f"Of the target, {got['result']['text']} was reached", True))

    def test_a_partner_gets_the_text_only(self):
        for f in ([], [cycle("neq", ONE)]):
            spec = report([f])
            got = self.ask(spec, "partner")
            self.assertNotIn("value", got["result"] or {})
            text = " ".join(pdf_text(renderer("pdf")(self.doc)[0]).split())
            for said in (got["line"], (got["result"] or {}).get("text", "")):
                self.assertIn(said, text)
            for p in self.doc["answer"]["places"]:
                self.assertIn(p["name"], text)
            self.assertEqual(got["short"], f"{TWO} and {THREE}" if f else "whole campaign")


if __name__ == "__main__":
    unittest.main()
