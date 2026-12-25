import copy
import unittest

from service import rules, settings


def good():
    return rules.load(settings.Settings().rules_path)


class RulesFileTest(unittest.TestCase):
    def test_file_loads_with_nine_rules(self):
        doc = good()
        self.assertEqual(len(doc["rules"]), 9)
        self.assertEqual(sum(r["severity"] == "critical" for r in doc["rules"]), 1)

    def test_every_rule_names_its_tables_and_three_evidence_figures(self):
        for r in good()["rules"]:
            self.assertTrue(r["inputs"], r["id"])
            self.assertEqual(len(r["evidence"]), 3, r["id"])

    def test_payment_action_needs_confirmation(self):
        doc = copy.deepcopy(good())
        for r in doc["rules"]:
            for a in r["actions"]:
                a.pop("needs_confirmation", None)
        with self.assertRaises(rules.RulesError):
            rules.validate(doc)


class RulesValidationTest(unittest.TestCase):
    def broken(self, change):
        doc = copy.deepcopy(good())
        change(doc)
        with self.assertRaises(rules.RulesError):
            rules.validate(doc)

    def test_missing_field(self):
        self.broken(lambda d: d["rules"][0].pop("risk"))

    def test_duplicate_id(self):
        self.broken(lambda d: d["rules"][1].update(id=d["rules"][0]["id"]))

    def test_unknown_severity(self):
        self.broken(lambda d: d["rules"][0].update(severity="urgent"))

    def test_threshold_must_be_a_number(self):
        self.broken(lambda d: d["rules"][2]["thresholds"].update(buffer="5%"))

    def test_rule_needs_an_action(self):
        self.broken(lambda d: d["rules"][0].update(actions=[]))

    def test_file_needs_a_version(self):
        self.broken(lambda d: d.pop("version"))


if __name__ == "__main__":
    unittest.main()
