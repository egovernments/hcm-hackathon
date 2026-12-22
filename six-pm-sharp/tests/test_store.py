import tempfile
import unittest
from pathlib import Path

from service.store import Store


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "s.sqlite"

    def tearDown(self):
        self.dir.cleanup()

    def test_what_is_written_is_read_back_after_reopening(self):
        s = Store(self.path)
        s.add_run(2, dict(source="sample", teams=[]), [dict(key="a:1", what="x")], 3)
        s.decide(2, "a:1", 1, "called")
        s.set_changes(2, dict(adjust={"T1": 5}, moves=[]))
        s.add_version(2, dict(total=10))
        s = Store(self.path)  # a restart
        run = s.latest_run(2)
        self.assertEqual((run["run_no"], run["rules_version"], run["recommendations"][0]["key"]), (1, 3, "a:1"))
        self.assertEqual(s.decisions(2)["a:1"]["action"], 1)
        self.assertEqual(s.changes(2)["adjust"], {"T1": 5})
        self.assertEqual([v["version"] for v in s.versions(2)], [1])

    def test_runs_and_versions_are_numbered_per_day(self):
        s = Store(self.path)
        f = dict(source="sample")
        self.assertEqual([s.add_run(2, f, [], 3), s.add_run(2, f, [], 3), s.add_run(1, f, [], 3)], [1, 2, 1])
        self.assertEqual([s.add_version(2, {}), s.add_version(2, {})], [1, 2])

    def test_a_decision_can_be_changed_and_undone(self):
        s = Store(self.path)
        s.decide(2, "k", 0)
        s.decide(2, "k", 2)
        self.assertEqual(s.decisions(2)["k"]["action"], 2)
        s.undo(2, "k")
        self.assertEqual(s.decisions(2), {})
        self.assertEqual(s.decisions(1), {})

    def test_empty_day(self):
        s = Store(self.path)
        self.assertIsNone(s.latest_run(5))
        self.assertEqual(s.changes(5), dict(adjust={}, moves=[]))


if __name__ == "__main__":
    unittest.main()
