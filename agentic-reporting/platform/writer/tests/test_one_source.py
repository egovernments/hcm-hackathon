"""  .venv/bin/python -m unittest tests.test_one_source      a second; what the pack defines is not written down again here."""
import json, re, unittest
from pathlib import Path

from writer.checkers.claims import second_reader
from writer.data import DEFINITIONS, DIVIDED_AGAIN, GOAL, RATIOS, WHOLE, halves
from writer.gather import Gather
from writer.types import Fact, FactBook
from writer.words import percent, shown_number

HERE = Path(__file__).resolve().parents[1]


class OneSource(unittest.TestCase):
    def test_shares_are_written_as_everywhere(self):
        for x in DEFINITIONS["examples"]:
            if x["share"] is not None:
                self.assertEqual(f"{percent(x['share']):f}%", x["written"], x["share"])

    def test_every_design_writes_one_decimal(self):
        f = Fact(id="a", measure="target_achievement", label="Target achievement", formula="", value=0.8519994632313473, unit="percent", level="campaign", source={"query": "main", "row": None, "column": "x"}, partner_safe=True)
        for old in (0, 1):  # a brief for the minister said 85% where every other report said 85.2%
            self.assertEqual(str(shown_number(f, FactBook(decimals=old))), "85.2")

    def test_a_share_is_the_packs_own_division(self):
        self.assertEqual(RATIOS["target_achievement"], ("treated_in_coverage", "target"))
        self.assertEqual(RATIOS["net_coverage"], ("nets_in_coverage", "target_nets"))
        self.assertEqual(set(GOAL), set(WHOLE))
        for wrong in ("a + b", "(a / b) * (c / d)", "a / b / c"):
            with self.assertRaises(ValueError):
                halves(wrong)

    def test_no_formula_is_written_down_in_the_code(self):
        pack = {RATIOS[k] for k in DIVIDED_AGAIN}  # two more are written there, because the pack makes the same number another way
        for f in (HERE / "writer").rglob("*.py"):
            for a, b in re.findall(r'\(\s*"(\w+)"\s*,\s*"(\w+)"\s*\)', f.read_text()):
                self.assertNotIn((a, b), pack, f"{f.name} holds {a} / {b}")

    def shown(self, given, op, args, unit="percent", fid="cov"):
        """What `derive` keeps when the data service gives `given` for the same number."""
        g = Gather.__new__(Gather)
        g.book = FactBook()
        fact = lambda i, v: Fact(id=i, measure=i, label=i, value=v, unit=unit, source={"query": "main", "row": None, "column": i})
        g.book.facts = {k: fact(k, v) for k, v in {"a": args[0], "b": args[1], "own": given}.items()}
        got = g.book.facts[g.derive(fid, op, ["a", "b"], measure="cov", label="x", unit=unit, own="own")]
        return got, [p.kind for p in g.book.problems]

    def test_the_services_figure_is_shown_and_ours_only_checks_it(self):
        got, problems = self.shown(0.8519, "ratio", [85.17, 100])
        self.assertEqual((got.value, got.source["given"]["column"], problems), (0.8519, "own", []))
        got, problems = self.shown(0.80, "ratio", [85, 100])        # another number: nothing is written until somebody has looked
        self.assertEqual((got.value, problems), (0.80, ["rate_mismatch"]))
        got, problems = self.shown(None, "ratio", [85, 100])        # it gave none, such as for a partner
        self.assertEqual((got.value, "given" in got.source, problems), (0.85, False, []))
        got, problems = self.shown(-5, "gap", [100, 105], "count")  # past the target: nothing is left to reach
        self.assertEqual((got.value, problems), (0, []))
        got, _ = self.shown(15, "gap", [100, 85], "count", fid="own")
        self.assertEqual((got.value, got.source["given"]["column"]), (15, "own"))

    def test_the_second_reader_accepts_a_share_as_the_reports_write_it(self):
        """69.96% is written 69.9%, never 70.0%. The second reader had its own rounding, so it called the writer's own sentence wrong and stopped the report."""
        f = Fact(id="cov", measure="target_achievement", label="Target achievement", value=0.6996, unit="percent", level="campaign", source={"query": "main", "row": None, "column": "x"})
        book = FactBook(facts={"cov": f})
        self.assertEqual(str(shown_number(f, book)), "69.9")
        for said, wrong in (("69.9%", False), ("70%", False), ("69.8%", True), ("71%", True)):
            found, ran = second_reader({"s": f"Target achievement was {said}."}, book)
            self.assertTrue(ran)
            self.assertEqual(any(x.check == "second reader: number" for x in found), wrong, (said, found))

    def test_definitions_carry_what_is_needed(self):
        self.assertEqual(DEFINITIONS["formats"]["percent"]["decimals"], 1)
        self.assertTrue(all(DEFINITIONS["measures"][k]["format"] == "percent" for k in RATIOS))
        json.dumps(DEFINITIONS)


if __name__ == "__main__":
    unittest.main()
