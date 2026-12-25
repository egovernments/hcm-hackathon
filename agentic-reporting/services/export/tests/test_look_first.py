"""The heading above the first places to look at says why they are there, and the place with the lowest share is explained when it isn't one of them."""
import unittest

from exporter import answer

COLS = [{"key": "lga", "label": "District", "kind": "dim"}, {"key": "v", "kind": "measure", "format": "percent"}, {"key": "_status", "kind": "dim"}, {"key": "t", "kind": "measure"}, {"key": "b", "kind": "measure"}]


def row(name, done, target):
    if done is None:
        return [name, "No records", "NO RECORDS", None, target]
    v = done / target
    return [name, v, "LOW" if v < .7 else "HIGH" if v >= .95 else "MODERATE", done, target]


BIG = [row("Wexavek", 8780, 10000), row("Dorume", 8000, 9000), row("Lamitu", 7900, 8800)]  # 1,220, 1,000 and 900 short
SMALL, FINE = row("Quoapim", 864, 1000), row("Fine", 990, 1000)  # 136 short, but the lowest share


def write(rows, top="treated_in_coverage", partner=False, noun="district"):
    names = {"v": "Coverage", top: "Done", "b": "Target"}
    w = type("W", (), {"noun": staticmethod(lambda k: noun), "label": staticmethod(names.__getitem__)})
    cols = [{**c, "key": top} if c["key"] == "t" else c for c in COLS]
    p = {"measure": "v", "top": top, "bottom": "b", "without": None, "filters": [], "days": None}
    value = {"status": "ok", "columns": [cols[1], cols[3], cols[4]], "rows": [[26534 / 29800, 26534, 29800]]}
    return answer.write({"campaign_name": "C", "sections": []}, p, value, {"status": "ok", "columns": cols, "band": {"col": 2}, "rows": rows}, w, partner)


class Heading(unittest.TestCase):
    def test_the_most_still_to_treat(self):
        a = write([SMALL, *reversed(BIG), FINE])
        self.assertEqual(a["title"], "Most still to treat: these 3 districts"); self.assertEqual([p["name"] for p in a["places"]], ["Wexavek", "Dorume", "Lamitu"])
        self.assertTrue(a["detail"].endswith(" Quoapim has the lowest share, 86.4%, but fewer still to treat: 136."), a["detail"])

    def test_places_without_records(self):
        self.assertEqual(write([*BIG, row("Quiet", None, 50)])["title"], "No records yet, or the most still to treat: these 3 districts")
        self.assertEqual(write([row("Quiet", None, 50), row("Calm", None, 60), FINE])["title"], "No records yet: these 2 districts")

    def test_one_place(self):
        self.assertEqual(write([SMALL, FINE])["title"], "Most still to treat: this district"); self.assertEqual(write([row("Quiet", None, 50), FINE])["title"], "No records yet: this district")

    def test_the_word_that_fits(self):
        self.assertEqual(write(BIG, "nets_in_coverage", noun="facility")["title"], "Most still to give out: these 3 facilities"); self.assertEqual(write(BIG, "homes")["title"], "Most still to reach: these 3 districts")
        self.assertEqual(write([FINE, row("Good", 960, 1000)], "nets_in_coverage")["title"], "Every district with a target is High. The most still to give out:")

    def test_nothing_missing_is_not_still_to_treat(self):
        full, over = row("Full", 100, 100), row("Over", 1012, 1000)
        a = write([full, over])
        self.assertEqual((a["title"], a["next"]), ("Every district with a target is High:", ""))
        self.assertEqual([(p["name"], p["text"]) for p in a["places"]], [("Full", "reached its target"), ("Over", "passed its target")])
        few = ["Few", 1.2, "LOW ACTIVITY", 6, 5]  # not High, because it has few records, but nothing is missing there
        self.assertEqual(write([few, over])["title"], "Every district with a target has reached it:")
        a = write([few, FINE, over])
        self.assertEqual((a["title"], [p["name"] for p in a["places"]]), ("Most still to treat: this district", ["Fine"]))
        self.assertEqual([p["name"] for p in write([few, SMALL, over])["places"]], ["Quoapim"])

    def test_a_count_that_is_held_back_is_not_nothing_missing(self):
        """Some data gives 1 to 9 as “Fewer than 10”. How much that place lacks is unknown, so nothing is claimed about it."""
        for v in ("Fewer than 10", "Under 10", None):
            held = ["Held", .1, "LOW", v, 60]
            with self.subTest(v):
                a = write([held, *BIG, SMALL])
                self.assertEqual([p["name"] for p in a["places"]], ["Wexavek", "Dorume", "Lamitu"]); self.assertNotIn("lowest share", a["detail"])
                a = write([held, row("Over", 1012, 1000)])
                self.assertEqual((a["title"], a["places"]), ("", []))
                self.assertNotIn("reached its target", str(a)); self.assertNotIn("passed", str(a["places"]))

    def test_more_places_than_the_answer_holds(self):
        """The data service gives the 500 lowest shares. A large place just above them can lack more."""
        many = [row(f"P{i:03}", 800 - i, 1000) for i in range(500)]
        a = write(many)
        self.assertEqual((a["title"], [p["name"] for p in a["places"]]), ("Of the 500 places with the lowest share, the most still to treat: these 3", ["P499", "P498", "P497"]))
        self.assertNotIn("lowest share", a["detail"]); self.assertEqual(write(many[:499])["title"], "Most still to treat: these 3 districts")

    def test_a_large_place_that_is_high_can_lack_more(self):
        huge = row("Huge", 96000, 100000)
        self.assertEqual(write([*BIG, huge])["title"], "Not High yet, with the most still to treat: these 3 districts")
        self.assertEqual(write([*BIG, row("Quiet", None, 50), huge])["title"], "No records yet, or not High yet with the most still to treat: these 3 districts")


class LeftOut(unittest.TestCase):
    said = lambda self, rows, **k: " but fewer still to treat" in write(rows, **k)["detail"]

    def test_only_when_a_lower_share_is_missing_from_the_list(self):
        self.assertTrue(self.said([*BIG, SMALL])); self.assertFalse(self.said(BIG)); self.assertFalse(self.said([*BIG, row("Better", 930, 1000)]))

    def test_the_case_a_reader_took_for_a_mistake(self):
        """The lowest one is listed, but Wexavek at 87.8% is too, and Quoapim at 86.4% is not."""
        a = write([row("Dovavimi", 5090, 10000), row("Kelodor", 8340, 10000), BIG[0], SMALL])
        self.assertEqual([p["name"] for p in a["places"]], ["Dovavimi", "Kelodor", "Wexavek"])
        self.assertTrue(a["detail"].endswith(" Quoapim has a lower share than Wexavek, 86.4%, but fewer still to treat: 136."), a["detail"]); self.assertNotIn("the lowest", a["detail"])

    def test_nobody_is_the_lowest_when_two_read_the_same(self):
        self.assertNotIn("the lowest", write([*BIG, SMALL, row("Twin", 432, 500)])["detail"])
        self.assertFalse(self.said([row("A", 8640, 10000), row("B", 8640, 10000), row("C", 8640, 10000), SMALL]), "it reads the same as the listed ones")

    def test_partners_and_few_records(self):
        self.assertFalse(self.said([*BIG, SMALL], partner=True)); self.assertFalse(self.said([*BIG, ["Handful", .1, "LOW ACTIVITY", 1, 10]]))

    def test_a_very_small_gap_has_no_number(self):
        self.assertTrue(write([*BIG, row("Tiny", 10, 15)])["detail"].endswith(" Tiny has the lowest share, but fewer than 10 still to treat."))
        few = ["Few", .5, "LOW ACTIVITY", 4, 8]  # reads lower, so Tiny isn't “the lowest”
        self.assertTrue(write([*BIG, row("Tiny", 10, 15), few])["detail"].endswith(" Tiny has a lower share than Lamitu, but fewer than 10 still to treat."))


if __name__ == "__main__":
    unittest.main()
