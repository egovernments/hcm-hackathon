"""A report about some of a campaign's cycles never says "whole campaign", in any file, and the reading page is told which cycles they are."""
import io
import re
import time
import unittest
import zipfile
from datetime import datetime, timezone
from types import SimpleNamespace

from exporter import model, policy, ranges
from exporter.formats import renderer
from exporter.lens import Lens
from tests.test_export import pdf_text

MINE = [p for p in policy.catalogue()["periods"] if p["campaign"] == "SMC 2026"]
ONE, TWO, THREE = [p["cycle"] for p in MINE][:3]
WHOLE = {"from": MINE[0]["from"], "to": MINE[-1]["to"]}


def cycle(op, value):
    return {"dimension": "cycle", "op": op, "value": value}


def report(parts, limits=(), **more):
    """One part for each list of filters."""
    return {"title": "T", "campaign": "SMC 2026", "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}, *limits], **more,
            "sections": [{"id": f"s{i}", "title": f"Part {i}", "show": "kpi", "query": {"kind": "value", "measure": "target_achievement", "filters": f}} for i, f in enumerate(parts)]}


def words_of(fmt, data):
    """Everything one can read in a file."""
    if fmt == "pdf":
        text = pdf_text(data)
    elif data[:2] == b"PK":
        z = zipfile.ZipFile(io.BytesIO(data))
        text = " ".join(re.sub(r"<[^>]+>", " ", z.read(n).decode("utf-8", "replace")) for n in z.namelist() if n.endswith((".xml", ".csv", ".txt")))
    else:
        text = data.decode("utf-8", "replace")
    return " ".join(text.split())


def settled(spec):
    d = ranges.Dates(spec, policy.catalogue(), SimpleNamespace(measures={}, fields={}, dims={}), datetime(2026, 12, 1, tzinfo=timezone.utc))
    d.settle(spec["sections"])
    q = spec["sections"][0]["query"]
    return d, d.about({"time": q.get("time"), "filters": q["filters"]})


def span(*names):
    mine = [p for p in MINE if p["cycle"] in names]
    return {"from": mine[0]["from"], "to": mine[-1]["to"]}


class Which(unittest.TestCase):
    """The rule alone, without data."""

    def test_several_cycles_are_named_one_by_one(self):
        some = [cycle("in", [THREE, ONE])]
        for spec in (report([some, some]), report([[]], some), report([some], dates=WHOLE), report([[cycle("neq", TWO)]]), report([[cycle("not_in", [TWO])]])):
            d, about = settled(spec)
            self.assertEqual((d.only, d.whole, d.mixed), ((ONE, THREE), False, False), spec)
            self.assertEqual(about, {"cycles": [ONE, THREE], **span(ONE, THREE)})

    def test_one_cycle_in_a_list_is_that_cycle(self):
        for f in ([cycle("in", [TWO])], [cycle("not_in", [ONE, THREE])], [cycle("in", [ONE, TWO]), cycle("neq", ONE)]):
            d, about = settled(report([f]))
            self.assertEqual((d.only, about), ((TWO,), span(TWO)))
        self.assertEqual(settled(report([[cycle("eq", TWO)]]))[1], span(TWO))

    def test_all_cycles_and_no_limit_are_the_whole_campaign(self):
        for f in ([], [cycle("in", [ONE, TWO, THREE])]):
            d, about = settled(report([f]))
            self.assertEqual((d.only, d.mixed, about), ((), False, {}))

    def test_a_cycle_nobody_knows_has_no_days(self):
        for f in ([cycle("eq", "Cycle 9")], [cycle("in", [ONE, "Cycle 9"])], [cycle("neq", x) for x in (ONE, TWO, THREE)], [cycle("gte", TWO)]):
            self.assertEqual(settled(report([f]))[1], {"mixed": True}, f)

    def test_parts_about_different_cycles_are_mixed(self):
        for parts in ([[cycle("in", [ONE, TWO])], []], [[cycle("in", [ONE, TWO])], [cycle("in", [TWO, THREE])]]):
            self.assertTrue(settled(report(parts))[0].mixed)
        d, _ = settled(report([[cycle("in", [ONE, TWO])], [cycle("eq", THREE)]], dates=WHOLE))
        self.assertEqual((d.mixed, d.whole), (True, False))

    def test_days_over_two_cycles_stay_days(self):
        days = {"from": MINE[1]["to"], "to": MINE[2]["to"]}
        spec = report([[]], dates=days)
        spec["sections"][0]["query"]["time"] = ranges.time(days["from"], days["to"])
        d, about = settled(spec)
        self.assertEqual((about, d.which()), (days, f"{TWO} and {THREE}"))


class Files(unittest.TestCase):
    def text(self, spec, fmt):
        doc = model.build(spec, "national", Lens("national", time.monotonic() + 60), fmt)
        return doc, words_of(fmt, renderer(fmt)(doc)[0])

    def test_no_file_says_whole_campaign(self):
        some = [cycle("in", [ONE, TWO])]
        for spec, said in ((report([some]), f"{ONE} and {TWO}"), (report([[]], some), f"{ONE} and {TWO}"), (report([[cycle("neq", ONE)]]), f"{TWO} and {THREE}"), (report([[cycle("in", [TWO])]]), TWO)):
            for fmt in ("pdf", "docx", "xlsx", "pptx", "csv"):
                with self.subTest(said=said, fmt=fmt):
                    doc, text = self.text(spec, fmt)
                    self.assertTrue(doc["answer"]["line"].startswith(f"SMC 2026, {said}: target achievement "), doc["answer"]["line"])
                    self.assertIn(f"Data: For {said}" if fmt == "csv" else f"Data for {said}", text)
                    self.assertNotIn("whole campaign", text)

    def test_a_main_number_that_is_not_about_the_target_names_them_too(self):
        spec = report([[cycle("in", [ONE, TWO])]])
        spec["sections"][0]["query"]["measure"] = "records"
        self.assertTrue(self.text(spec, "pdf")[0]["answer"]["line"].startswith(f"SMC 2026, {ONE} and {TWO}: "))

    def test_the_same_report_gives_the_same_rules_in_excel(self):
        """The colours of the statuses were written in whatever order Python kept them, so two files of one report differed."""
        import openpyxl
        spec = report([[]])
        spec["sections"][0].update(show="table", query={**spec["sections"][0]["query"], "kind": "breakdown", "dimension": "facility", "limit": 100})
        doc = model.build(spec, "national", Lens("national", time.monotonic() + 60), "xlsx")
        book = openpyxl.load_workbook(io.BytesIO(renderer("xlsx")(doc)[0]))
        lists = [[r.formula[0] for rs in sheet.conditional_formatting for r in rs.rules if r.type == "cellIs" and r.formula[0].startswith('"')] for sheet in book]
        self.assertGreater(max(map(len, lists)), 1)
        for x in lists:
            self.assertEqual(x, sorted(x))

    def test_the_whole_campaign_still_says_so(self):
        doc, text = self.text(report([[]]), "pdf")
        self.assertTrue(doc["answer"]["line"].startswith("SMC 2026: target achievement "), doc["answer"]["line"])
        self.assertIn("Data for the whole campaign", text)


if __name__ == "__main__":
    unittest.main()
