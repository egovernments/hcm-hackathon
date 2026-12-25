import copy
import unittest
from pathlib import Path

from service import campaign

PATH = Path(__file__).resolve().parent.parent / "service" / "campaign.json"


class CampaignTest(unittest.TestCase):
    def setUp(self):
        self.c = campaign.load(PATH)

    def test_the_file_loads(self):
        self.assertEqual(self.c["tenant"], "go")
        self.assertEqual([d["day"] for d in self.c["days"]], [1, 2, 3, 4])
        self.assertEqual([t["id"] for t in self.c["teams"]], ["T1", "T2", "T3", "T4", "T5", "T6"])

    def test_it_names_no_person(self):
        text = PATH.read_text(encoding="utf-8").lower()
        for word in ("staff_id", "worker_id", "login\":", "mobile", "@"):
            self.assertNotIn(word, text)

    def test_a_date_maps_to_its_campaign_day(self):
        self.assertEqual(campaign.day_of(self.c, "2026-07-03"), 2)
        self.assertIsNone(campaign.day_of(self.c, "2026-07-06"))

    def test_the_target_is_split_over_the_days(self):
        t1 = next(t for t in self.c["teams"] if t["id"] == "T1")
        self.assertEqual(campaign.planned_per_day(self.c, "T1"), -(-t1["target"] // 4))

    def bad(self, change):
        c = copy.deepcopy(self.c)
        change(c)
        with self.assertRaises(campaign.CampaignError):
            campaign.validate(c)

    def test_bad_files_are_refused(self):
        self.bad(lambda c: c.pop("campaign_id"))
        self.bad(lambda c: c.update(tenant="go; drop"))
        self.bad(lambda c: c["days"].reverse())
        self.bad(lambda c: c["days"][1].update(date="3 July"))
        self.bad(lambda c: c["teams"][1].update(project_id=c["teams"][0]["project_id"]))
        self.bad(lambda c: c["teams"][0].update(target=0))

    def test_a_missing_file_says_so(self):
        with self.assertRaises(campaign.CampaignError):
            campaign.load(PATH.with_name("nope.json"))


if __name__ == "__main__":
    unittest.main()
