"""  .venv/bin/python -m unittest tests.test_treatments      no network, no model, no cost.
Treatments and children are two counts, and the report's words must keep them apart."""
import unittest

import tests.test_writer as w

CHILDREN = r"(?<!enrolled )\b(children treated|targeted children|treated [\d,]+ children|children (still to treat|below plan))|enfants (traités|ciblés)(?! à chaque)"


class Treatments(unittest.TestCase):
    def test_treatments_are_never_called_children(self):
        """"Treated" counts records, so a child with a second record counts twice, also within one cycle. Only what is counted from the list of children may be called children."""
        seen = 0
        for c in w.cases():
            b = c["brief"]
            if (b.get("cycle") or b.get("day")) and str(b.get("campaign", "")).startswith("SMC") and c["source"] and not c["name"].startswith("no-data"):  # not those that ask a running service
                seen += 1
                with self.subTest(c["name"]):
                    self.assertNotRegex(w.NoRecords().text(c["name"]), CHILDREN)
        self.assertGreater(seen, 0)


if __name__ == "__main__":
    unittest.main()
