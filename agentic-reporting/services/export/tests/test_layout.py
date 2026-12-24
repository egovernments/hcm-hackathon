"""The one template of page and files (layout.py): which blocks a report has, what each part shows, and that the page's version holds the PDF's words and no exact figure behind them. A stand-in answers for the data service."""
import json
import re
import unittest

from exporter import layout, model
from exporter.formats import renderer
from exporter.lens import Refused
from tests.test_export import pdf_text
from tests.test_last_data import CAMPAIGN, StandIn

DAYS = [f"2026-08-{d:02}" for d in range(1, 32)]


class Lens(StandIn):
    def __init__(self, places=6):
        super().__init__()
        self.places = places

    def pack(self):
        p = super().pack()
        p["catalogue"]["measures"] += [{"key": "share", "label": "Share", "entity": "visits", "format": "percent", "nature": "rate"}]
        return p

    def ask(self, q, now):
        if q["kind"] == "value":
            return {"data": {"rows": [{"group": None, "value": 0.8353607 if q["measure"] == "share" else 4321, "count": 5000}]}, "describes": ""}
        if q["kind"] == "breakdown" and q.get("dimension") == "ward":
            raise Refused("not for this person")
        if q["kind"] == "breakdown":
            return {"data": {"rows": [{"group": f"Clinic {i + 1}", "value": 0.8353607 - i / 100 if q["measure"] == "share" else 900 - i, "count": 900 - i} for i in range(min(self.places, q.get("limit", 12)))]}, "describes": ""}
        if q["kind"] == "series" and q["measure"] == "records":
            return {"data": {"rows": [{"group": f"{d}T00:00:00.000Z", "value": 10 + i, "count": 10 + i} for i, d in enumerate(DAYS)]}, "describes": ""}
        return super().ask(q, now)


def section(k, title, show, **q):
    return {"id": k, "title": title, "show": show, "internalOnly": False, "query": {"filters": [], **q}}


PARTS = [section("v1", "Visits made", "kpi", kind="value", measure="records"), section("v2", "Share reached", "kpi", kind="value", measure="share"),
         section("b", "Visits by facility", "bar", kind="breakdown", dimension="facility", measure="records", limit=30),
         section("t", "Share by facility", "table", kind="breakdown", dimension="facility", measure="share", limit=30),
         section("d", "Visits by day", "line", kind="series", measure="records", grain="day"), section("w", "By ward", "table", kind="breakdown", dimension="ward", measure="records"),
         {"id": "x", "title": "What we did", "show": "text", "text": "We **checked** all.\n- one\n- two", "query": {}}]


def build(parts=PARTS, places=6, fmt="pdf", **more):
    return model.write_out({"title": "Areas", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": parts, **more}, "national", Lens(places), fmt, now="2026-09-01T00:00:00Z")


def block(page, k):
    return next(b for b in page["blocks"] if b.get("id") == k)


class Layout(unittest.TestCase):
    def test_the_blocks_in_order(self):
        doc = build()
        got = [b["type"] for b in layout.blocks(doc) if b["type"] != "answer"]
        self.assertEqual(got, ["tiles", "part", "part", "part", "part", "part", "how"])
        self.assertEqual([b["n"] for b in layout.blocks(doc) if b["type"] == "part"], [1, 2, 3, 4, 5])
        self.assertEqual(next(b for b in layout.blocks(doc) if b["type"] == "tiles")["at"], [0, 1])

    def test_a_table_follows_a_chart_only_when_it_says_more(self):
        self.assertFalse(block(layout.page(build()), "b")["table"])
        long = block(layout.page(build(places=25)), "b")
        self.assertEqual(long["remarks"][0], "The chart shows 20 of 25; the table below has them all.")
        self.assertEqual((len(long["chart"]["names"]), len(long["table"]["rows"])), (20, 25))

    def test_a_refused_part_says_so_in_the_same_words(self):
        w = block(layout.page(build()), "w")
        self.assertEqual((w["notice"]["head"], w["chart"], w["table"]), ("Not available", None, None))
        self.assertIn("The data service would not answer this question", " ".join(pdf_text(renderer("pdf")(build())[0]).split()))

    def test_the_page_says_what_the_pdf_says(self):
        doc = build()
        page, pdf = layout.page(doc), re.sub(r"\s+", "", pdf_text(renderer("pdf")(doc)[0]))
        said = [t for b in page["blocks"] for t in (b.get("title"), b.get("finding"), b.get("note"), b.get("below"), *(x for y in b.get("tiles", []) for x in (y["title"], y["value"])), *(c for r in (b.get("table") or {}).get("rows", []) for c in r)) if t]
        self.assertGreater(len(said), 20)
        for t in said:
            with self.subTest(t):
                self.assertIn(re.sub(r"\s+", "", t), pdf)

    def test_no_exact_figure_and_no_question_reaches_the_page(self):
        t = json.dumps(layout.page(build()))
        self.assertIn("83.5%", t)
        for x in ("0.8353607", '"query"', '"filters"', '"sql"'):
            self.assertNotIn(x, t)


if __name__ == "__main__":
    unittest.main()
