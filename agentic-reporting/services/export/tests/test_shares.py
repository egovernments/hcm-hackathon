"""How a share is written, the same as in every other part (formats.percent and `examples` in app/catalogue/definitions.json): one decimal,
halves up, and a share under a limit never reads as if it had reached it. In every format, also where Excel or Word rounds by itself."""
import json
import pathlib
import re
import unittest

from exporter import charts, fmt, model, wording
from exporter.formats import renderer
from tests.test_export import pdf_text
from tests.test_last_data import CAMPAIGN, StandIn
from tests.readers import as_excel_prints, stored

EXAMPLES = [(0.8519994632313473, "85.2%"), (0.5085, "50.9%"), (0.8505, "85.1%"), (0.6996, "69.9%"), (0.69949, "69.9%"), (0.7, "70.0%"), (0.9496, "94.9%"), (0.95, "95.0%"), (0.9997, "99.9%"), (1, "100.0%"),
            (1.0004, "100.0%"), (1.0312, "103.1%"), (0.0004, "0.0%"), (0.0005, "0.1%"), (0, "0.0%"), (-0.0568, "-5.7%"), (0.9, "90.0%")]
SHARED = pathlib.Path(__file__).parents[3] / "app/catalogue/definitions.json"
ROWS = [("Alpha", 0.6996), ("Beta", 0.8353607732), ("Gamma", 0.9496), ("Delta", 0.9997)]
READ = ["69.9%", "83.5%", "94.9%", "99.9%"]
WRONG = ("70.0%", "95.0%", "100.0%")


class Shares(StandIn):
    """A national reader's data service with four districts, three of them just under a limit."""

    def pack(self):
        p = super().pack()
        p["catalogue"]["measures"].append({"key": "share_done", "label": "Share done", "entity": "visits", "format": "percent", "nature": "level"})
        return p

    def ask(self, query, now):
        if query.get("measure") == "share_done":
            return {"data": {"rows": [{"group": g, "series": None, "value": v, "values": {}, "count": None} for g, v in ROWS]}, "describes": ""}
        return super().ask(query, now)


def document(show="bar"):
    q = {"kind": "breakdown", "measure": "share_done", "dimension": "lga", "limit": 10, "sort": "asc"}
    spec = {"title": "Shares", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": [{"id": "a", "title": "By district", "show": show, "query": q}]}
    return lambda f: json.loads(json.dumps(model.write_out(spec, "national", Shares(), f, now="2026-09-01T00:00:00Z")))


class Written(unittest.TestCase):
    def test_the_shared_examples(self):
        for v, words in EXAMPLES:
            with self.subTest(v):
                self.assertEqual(fmt.number(v, "percent"), words); self.assertEqual(f"{fmt.printed(float(v), 'percent') * 100:.1f}%", words)

    @unittest.skipUnless(SHARED.is_file(), "the shared definitions are not in this version")
    def test_the_examples_are_still_the_shared_ones(self):
        d = json.loads(SHARED.read_text())
        self.assertEqual({(x["share"], x["written"]) for x in d["examples"] if x["share"] is not None}, set(EXAMPLES))
        self.assertEqual([round(x * 100) for x in d["formats"]["percent"]["limits"]], list(fmt.LIMITS)); self.assertEqual(d["formats"]["percent"]["decimals"], 1)

    def test_a_difference_has_no_limits(self):
        self.assertEqual([fmt.number(v, "percent", True) for v in (0.6996, 0.0505, -0.0568, 0)], ["+70.0%", "+5.1%", "-5.7%", "0.0%"])
        change = {"key": "change", "format": "percent"}
        self.assertEqual(fmt.held(0.9496, change), 0.9496); self.assertEqual(fmt.printed(0.6996, "percent", True), 0.7)

    def test_only_what_would_reach_a_limit_is_lowered(self):
        c = {"key": "share_done", "format": "percent"}
        self.assertEqual([fmt.held(v, c) for v in (0.6996, 0.9496, 0.9997, 0.8353607732, 0.95, 0.94949, "Under 10", None)], [0.699, 0.949, 0.999, 0.8353607732, 0.95, 0.94949, "Under 10", None])
        self.assertEqual(fmt.held(0.9496, {"key": "treated", "format": "number"}), 0.9496)


class InFiles(unittest.TestCase):
    def test_pdf_and_message(self):
        for show in ("bar", "table"):
            t = pdf_text(renderer("pdf")(document(show)("pdf"))[0])
            for x in READ:
                self.assertIn(x, t)
            for x in WRONG[1:]:
                self.assertNotIn(x, t.replace("95.0% or more", ""))

    def test_what_excel_and_office_charts_show(self):
        for f in ("xlsx", "docx", "pptx"):
            got = {f"{as_excel_prints(v, form) * 100:.1f}%" for _, v, form in stored(renderer(f)(document()(f))[0], f) if form != "text" and "%" in form}
            with self.subTest(f):
                self.assertTrue(set(READ) <= got, got); self.assertFalse(set(WRONG) & got, got)

    def test_the_data_sheet_keeps_the_exact_share(self):
        b = renderer("xlsx")(document()("xlsx"))[0]
        self.assertTrue({v for _, v in ROWS} <= {v for w, v, _ in stored(b, "xlsx") if w.startswith("xlsx Data!")})


class Parts(unittest.TestCase):
    """The largest group's share of everything, as a live figure in a text somebody rewrote."""

    def test_the_largest_group_s_share(self):
        cols = [{"key": "lga", "label": "District", "kind": "dim"}, {"key": "treated", "label": "Treated", "kind": "measure", "format": "number"}]
        w = type("W", (), {"measures": {"treated": {"nature": "adds"}}})()
        for parts, words in (([6996, 3004], "69.9%"), ([9496, 504], "94.9%"), ([3166, 3000, 2000, 1834], "31.7%"), ([9000, 1000], "90.0%")):
            grid = {"columns": [cols[0], *({"label": f"Group {i}"} for i in range(len(parts)))], "rows": [["Alpha", *parts]]}
            sec = {"query": {"kind": "breakdown", "measure": "treated", "dimension": "lga", "by": "sex"}, "rows": [["Alpha", parts[0]]], "columns": cols, "grid": grid, "whole": True}
            with self.subTest(words):
                self.assertIn(words, [x for _, x in EXAMPLES] + ["31.7%"]); self.assertEqual(wording.figures(sec, w)["part.share"], words)
                self.assertEqual(wording.figures(sec, w)["part.share"], fmt.number(parts[0] / sum(parts), "percent"))


class Scale(unittest.TestCase):
    """The marks on a chart's scale are the one exception: round steps nobody measured. They are written exactly, never rounded."""

    def test_marks(self):
        self.assertEqual([charts.tick(v, "percent") for v in charts.nice(0, 1)], ["0%", "25%", "50%", "75%", "100%"])
        self.assertEqual([charts.tick(v, "percent") for v in charts.nice(0, 0.1)], ["0%", "2.5%", "5%", "7.5%", "10%"])
        self.assertEqual([charts.tick(v, "percent") for v in charts.nice(0, 0.01)], ["0%", "0.25%", "0.5%", "0.75%", "1%"])
        self.assertEqual([charts.tick(v, "percent") for v in (0.9, 0.3, -0.05, -1e-17)], ["90%", "30%", "-5%", "0%"])

    def test_marks_that_office_draws(self):
        """Word, PowerPoint and Excel pick the steps. Up to 10% those can be parts of a point, and “0%” would write 1%, 1%, 2%."""
        chart = lambda *v, coverage=False, form="percent": {"format": form, "coverage": coverage, "series": [("x", list(v))]}
        for d, want in ((chart(.3, .8), "0%"), (chart(.02, .101), "0%"), (chart(.02, None, .1), "0.0%"), (chart(-.03, .01), "0.0%"), (chart(.004, .01), "0.00%"), (chart(.004, coverage=True), "0%"), (chart(None), "0%"), (chart(3, 9, form="number"), "#,##0")):
            with self.subTest(want=want, d=d):
                self.assertEqual(fmt.scale_format(d), want)

    def test_a_mark_says_where_it_stands(self):
        for top in (0.0007, 0.004, 0.0083, 0.03, 0.3166, 0.6996, 0.9, 1.0312, 2.4):
            for v in charts.nice(0, top):
                self.assertAlmostEqual(float(charts.tick(v, "percent")[:-1]) / 100, v, places=8)


class OneRule(unittest.TestCase):
    """Only fmt.py turns a share into words. Whatever writes a percentage by itself stands here with its reason; anything new fails."""
    OWN = re.compile(r"""\* ?100\b|:\.\d%\}|\.\d+f\}[^"']{0,12}%|["']0%["']|0"\\u00a0"%""")
    ALLOWED = [
        ("charts.py", 'return f"{round(v * 100, 6) + 0:.6f}"', "tick: a mark on a chart's scale is a round step nobody measured, and is written exactly"),
        ("charts.py", 'f"{name} {v:.0%}"', "the lines for Low and High: limits somebody set"),
        ("model.py", 'rule = f"Low is under {lo:.0%}', "the same limits, in the sentence that explains the status"),
        ("fmt.py", 'exact = Decimal(f"{v:.12f}") * 100', "the shared rule itself"),
        ("fmt.py", 'return "0.00%" if top', "scale_format: the scale of a chart that Word, PowerPoint or Excel draws"),
        ("sentences.py", 'point = lambda v: int(v * 100 + .5)', "compares two shares by the point, as the page does, and writes none"),
        ("finished_out.py", 'form = (\'0"', "the scale of a chart in a finished document"),
    ]

    def test_nothing_else_writes_a_percentage_by_itself(self):
        here = pathlib.Path(__file__).parents[1]; used = set()
        for p in [*sorted((here / "exporter").glob("*.py")), here / "server.py"]:
            for n, line in enumerate(p.read_text().splitlines(), 1):
                if self.OWN.search(line):
                    why = [x for x in self.ALLOWED if x[0] == p.name and x[1] in line]
                    self.assertTrue(why, f"{p.name}:{n} writes a percentage by itself. Use fmt.number(share, 'percent'), or name it in ALLOWED with its reason: {line.strip()[:120]}"); used.update(why)
        self.assertEqual([x for x in self.ALLOWED if x not in used], [], "no longer there: take it off the list")


class Names(unittest.TestCase):
    """A measure has one name everywhere. That it counts again in every cycle stands in the note."""

    def test_sync_problems(self):
        class Sync(Shares):
            def pack(self):
                p = super().pack()
                p["catalogue"]["dimensions"] = [{**d, "entity": "sync_cycles"} for d in p["catalogue"]["dimensions"]]
                p["catalogue"]["measures"] += [{"key": k, "label": n, "entity": "sync_cycles", "format": "number", "nature": "adds", "hint": "Counted once per cycle"} for k, n in (("distributors_never_synced", "x"), ("distributors_low_sync", "y"))]
                return p

            def ask(self, query, now):
                if query.get("measure") == "distributors_never_synced":
                    return {"data": {"rows": [{"group": "Alpha", "series": None, "value": 3, "values": {"distributors_low_sync": 4}, "count": None}]}, "describes": ""}
                return super().ask(query, now)
        q = {"kind": "breakdown", "measure": "distributors_never_synced", "measures": ["distributors_low_sync"], "dimension": "lga", "limit": 10}
        spec = {"title": "Sync", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": [{"id": "a", "title": "By district", "show": "table", "query": q}]}
        s = model.write_out(spec, "national", Sync(), "xlsx", now="2026-09-01T00:00:00Z")["sections"][0]
        self.assertEqual([c["label"] for c in s["columns"] if c["kind"] == "measure"], ["Never synced", "Low sync"])
        self.assertEqual(s["note"], "Never synced and Low sync: counted once per cycle, so over several cycles the same one can count more than once.")


if __name__ == "__main__":
    unittest.main()
