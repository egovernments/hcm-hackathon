"""The evening was not finished: no plan was confirmed for the next day. It can still be made the next morning, from the
day before, and on Day 1 from the preparation."""
import tempfile
import unittest
from pathlib import Path

from service import rules, settings
from service.days import Days, Refused
from service.practice import Practice
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)


class LatePlanTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "s.sqlite")

    def days(self, **more):
        return Days(self.store, RULES, allow_reset=True, **more)

    def test_yesterday_stays_open_until_its_plan_is_confirmed(self):
        d = self.days(today=1)
        d.view(1)
        d.move_today(2)
        self.assertEqual(d.view(2)["plan_missing"], dict(from_day=1))
        before = d.view(1)
        self.assertTrue(before["late"])
        self.assertTrue(before["editable"])
        d.decide(1, before["recommendations"][0]["key"], 0)  # a decision on yesterday is still taken
        d.run(1, include_late=True)  # and what arrived since is counted
        done = d.confirm(1)
        self.assertFalse(done["late"])
        self.assertFalse(done["editable"])
        self.assertTrue(self.store.versions(1)[-1]["late"])
        today = d.view(2)
        self.assertIsNone(today["plan_missing"])
        self.assertTrue(today["told"]["late"])
        self.assertEqual(today["told"]["targets"], {t["id"]: t["target"] for t in done["plan"]["teams"]})
        with self.assertRaises(Refused):
            d.confirm(1)  # confirmed once: the day is closed like any earlier day

    def test_starting_again_and_the_hourly_check_stay_closed_on_a_late_day(self):
        d = self.days(today=1)
        d.view(1)
        d.move_today(2)
        with self.assertRaises(Refused):
            d.reset(1)
        with self.assertRaises(Refused):
            d.check(1, 14)

    def test_the_late_notice_says_it_was_confirmed_the_next_day(self):
        d = self.days(today=1)
        d.view(1)
        d.move_today(2)
        d.confirm(1)
        said = [n for n in self.store.notices(1) if n["to_kind"] == "facility"][0]["lines"][0]
        self.assertIn("Confirmed on Day 2, from the figures of Day 1.", said)

    def test_only_yesterday_stays_open(self):
        p = Practice()  # the sample has two days; the practice campaign has more
        d = Days(self.store, RULES, facts_for=p.day_facts, today=1, known_days=p.days, live_for=p.live, allow_reset=True,
                 campaign=dict(key="practice", name="Practice campaign", type="SMC"), hour_facts_for=p.hour_facts, plan_for=p.plan_info)
        p.attach(d)
        p.next_day([])
        p.next_day([])
        self.assertEqual(d.today, 3)
        self.assertFalse(d.view(1)["late"])
        with self.assertRaises(Refused):
            d.confirm(1)
        self.assertTrue(d.view(2)["late"])

    def test_a_plan_confirmed_in_the_evening_is_not_late(self):
        d = self.days(today=1)
        d.confirm(1)
        self.assertFalse(self.store.versions(1)[-1]["late"])
        d.move_today(2)
        self.assertFalse(d.view(1)["editable"])
        self.assertIsNone(d.view(2)["plan_missing"])
        self.assertNotIn("late", d.view(2)["told"])

    def test_day_one_takes_the_plan_of_the_preparation(self):
        d = self.days(today=1)
        self.assertEqual(d.view(1)["plan_missing"], dict(from_day=0))
        prep = d.day0()
        self.assertTrue(prep["editable"])
        self.assertFalse(prep["plan"]["confirmed"])
        done = d.confirm_day0()
        self.assertTrue(done["plan"]["confirmed"])
        given = {t["id"]: t["target"] for t in done["plan"]["teams"]}
        day1 = d.view(1)
        self.assertIsNone(day1["plan_missing"])
        self.assertEqual((day1["told"]["day"], day1["told"]["targets"]), (0, given))
        self.assertEqual(len(self.store.notices(0)), len(given) + 1)  # one for each team and one for the facility supervisor

    def test_the_preparation_is_not_confirmed_after_day_one(self):
        d = self.days(today=1)
        d.view(1)
        d.move_today(2)
        with self.assertRaises(Refused):
            d.confirm_day0()
        self.assertFalse(d.day0()["editable"])

    def test_starting_the_practice_campaign_again_forgets_the_plan_of_the_preparation(self):
        p = Practice()
        d = Days(self.store, RULES, facts_for=p.day_facts, today=1, known_days=p.days, live_for=p.live, allow_reset=True,
                 campaign=dict(key="practice", name="Practice campaign", type="SMC"), hour_facts_for=p.hour_facts, plan_for=p.plan_info)
        p.attach(d)
        d.confirm_day0()
        p.restart()
        self.assertEqual(d.view(1)["plan_missing"], dict(from_day=0))

    def test_a_source_with_no_preparation_asks_for_nothing_on_day_one(self):
        d = self.days(today=1, plan_for=None)
        self.assertIsNone(d.view(1)["plan_missing"])


if __name__ == "__main__":
    unittest.main()
