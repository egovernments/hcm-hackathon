"""The number axis of a chart of counts has whole steps, in every file: a report about calls once showed 0.25 and 0.50 calls."""
import io
import re
import unittest
import zipfile

from exporter import axis, model
from exporter.formats import renderer
from tests.test_export import pdf_text
from tests.test_last_data import CAMPAIGN, StandIn


class Few(StandIn):
    def __init__(self, top):
        super().__init__()
        self.top = top

    def ask(self, q, now):
        if q["kind"] == "breakdown":
            return {"data": {"rows": [{"group": f"Clinic {i}", "value": v, "count": v} for i, v in enumerate((self.top, 1, 1))]}, "describes": ""}
        return super().ask(q, now)


class Axis(unittest.TestCase):
    def test_counts_get_whole_steps_and_shares_keep_theirs(self):
        for hi in range(1, 2000):
            t = axis.nice(0, hi, whole=True)
            self.assertTrue(all(float(x).is_integer() for x in t) and t[-1] >= hi and 2 <= len(t) <= 6, (hi, t))
        self.assertEqual(axis.nice(0, 1), [0, .25, .5, .75, 1])
        self.assertEqual(axis.nice(0, 1, whole=True), [0, 1])
        self.assertEqual(axis.nice(-2, 2, whole=True), [-2, -1, 0, 1, 2])
        for hi in (4, 12, 40, 900, 126982):  # where the steps were whole already, nothing moves
            self.assertEqual(axis.nice(0, hi), axis.nice(0, hi, whole=True))
        self.assertFalse(axis.whole({"format": "percent", "series": [("a", [1, 0])]}))
        self.assertFalse(axis.whole({"format": "number", "series": [("a", [1.5, 2])]}))

    def test_every_file_with_a_chart_of_few(self):
        for top in (1, 2, 3, 8):
            part = {"id": "b", "title": "Calls", "show": "bar", "internalOnly": False, "query": {"filters": [], "kind": "breakdown", "dimension": "facility", "measure": "records", "limit": 30}}
            for f in ("pdf", "docx", "pptx", "xlsx"):
                with self.subTest(f, top=top):
                    b = renderer(f)(model.write_out({"title": "Calls", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": [part]}, "national", Few(top), f, now="2026-09-01T00:00:00Z"))[0]
                    if f == "pdf":
                        self.assertNotRegex(pdf_text(b), r"(?<![\d.])\d\.(25|50?|75)(?!\d)")
                        continue
                    with zipfile.ZipFile(io.BytesIO(b)) as z:
                        charts = [z.read(n).decode() for n in z.namelist() if re.search(r"charts/chart[^/]*\.xml$", n)]
                    self.assertTrue(charts)
                    self.assertTrue(all(re.search(r'<c:majorUnit val="[1-9]\d*(\.0)?"', x) for x in charts))


if __name__ == "__main__":
    unittest.main()
