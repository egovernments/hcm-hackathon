import json
import re
import unittest

from score import HERE, fill, misses

PREVIEW = {"type": "preview", "preview": {"spec": {
    "templateCode": "COVERAGE_BY_BOUNDARY", "boundaryCodes": ["BND_A"], "format": "CSV",
    "filters": {"boundary_level": {"values": ["DISTRICT"]}, "cycle": {"values": [2, 1]}},
    "sheets": [{"key": "coverage", "sort": [{"key": "coverage_pct", "dir": "asc"}],
                "rowFilter": {"column": "coverage_pct", "op": "LT", "value": 80.0}}]}}}


class ScoreTests(unittest.TestCase):

    def test_a_reply_with_every_expected_part_is_right(self):
        self.assertEqual([], misses({
            "type": "preview", "templateCode": ["OTHER", "COVERAGE_BY_BOUNDARY"], "boundaryCodes": ["BND_A"], "format": "CSV",
            "filters": {"cycle": [1, 2]}, "sort": {"key": "coverage_pct", "dir": "asc"},
            "rowFilter": {"column": "coverage_pct", "op": "LT", "value": 80}}, PREVIEW))

    def test_each_wrong_part_is_named(self):
        self.assertEqual(["templateCode", "boundaryCodes", "filters.cycle", "filters.role", "sort", "rowFilter"], misses({
            "type": "preview", "templateCode": "STOCK_MOVEMENTS", "boundaryCodes": [], "filters": {"cycle": [1], "role": ["X"]},
            "sort": {"key": "coverage_pct", "dir": "desc"},
            "rowFilter": {"column": "coverage_pct", "op": "GT", "value": 80}}, PREVIEW))

    def test_a_refusal_is_judged_by_its_reason(self):
        message = {"type": "refusal", "refusalReason": "OFF_TOPIC"}
        self.assertEqual([], misses({"type": "refusal", "refusalReason": ["OFF_TOPIC", "UNSUPPORTED"]}, message))
        self.assertEqual(["type", "templateCode"], misses({"type": "preview", "templateCode": "X"}, message))

    def test_every_question_is_well_formed(self):
        questions = json.loads((HERE / "questions.json").read_text())
        self.assertEqual(len(questions), len({q["id"] for q in questions}))
        tokens = {"level": "a", "level_code": "b", "own_area": "c", "own_area_code": "d", "other_area": "e"}
        for q in questions:
            with self.subTest(q["id"]):
                self.assertIn(q["user"], ("top", "area"))
                self.assertLessEqual(set(q["expect"]), {"type", "templateCode", "refusalReason", "boundaryCodes", "filters", "format",
                                                        "sort", "rowFilter"})
                self.assertIsNone(re.search(r"\{\w+\}", json.dumps(fill(q, tokens))))


if __name__ == "__main__":
    unittest.main()
