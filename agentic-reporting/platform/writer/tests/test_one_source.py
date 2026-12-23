"""  .venv/bin/python -m unittest tests.test_one_source      a second; what the pack defines is not written down again here."""
import json, re, unittest
from pathlib import Path

from writer.data import DEFINITIONS, DIVIDED_AGAIN, GOAL, RATIOS, WHOLE, halves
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

    def test_definitions_carry_what_is_needed(self):
        self.assertEqual(DEFINITIONS["formats"]["percent"]["decimals"], 1)
        self.assertTrue(all(DEFINITIONS["measures"][k]["format"] == "percent" for k in RATIOS))
        json.dumps(DEFINITIONS)


if __name__ == "__main__":
    unittest.main()
