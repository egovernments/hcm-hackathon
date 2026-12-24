"""Which campaign day counts as today: from the campaign's dates, and moved by hand only for a demonstration."""
import tempfile
import unittest
from datetime import date
from pathlib import Path

from service import campaign, rules, settings
from service.days import Days, Refused
from service.store import Store

RULES = rules.load(settings.load({}).rules_path)
CAMPAIGN = campaign.load(Path(__file__).resolve().parent.parent / "service" / "campaign.json")


class DayFromDatesTest(unittest.TestCase):
    def test_a_campaign_date_is_its_own_day(self):
        self.assertEqual(campaign.day_on(CAMPAIGN, date(2026, 7, 2)), 1)
        self.assertEqual(campaign.day_on(CAMPAIGN, date(2026, 7, 4)), 3)

    def test_before_the_start_is_day_one_and_after_the_end_is_the_last_day(self):
        self.assertEqual(campaign.day_on(CAMPAIGN, date(2026, 6, 1)), 1)
        self.assertEqual(campaign.day_on(CAMPAIGN, date(2026, 12, 24)), 4)

    def test_a_date_between_two_campaign_days_stays_on_the_earlier_one(self):
        c = dict(CAMPAIGN, days=[dict(day=1, date="2026-07-02"), dict(day=2, date="2026-07-06")])
        self.assertEqual(campaign.day_on(c, date(2026, 7, 4)), 1)

    def test_the_setting_is_empty_unless_a_day_is_named(self):
        self.assertIsNone(settings.load({}).today)
        self.assertEqual(settings.load({"TODAY": "3"}).today, 3)


class ClockTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "s.sqlite")

    def days(self, **more):
        return Days(self.store, RULES, **more)

    def test_today_is_worked_out_on_every_request(self):
        now = [1]
        d = self.days(today=lambda: now[0])
        self.assertEqual(d.today, 1)
        with self.assertRaises(Refused):
            d.view(2)  # Day 2 has not started
        now[0] = 2  # midnight has passed
        self.assertEqual((d.today, d.view(2)["day"]), (2, 2))
        with self.assertRaises(Refused):
            d.decide(1, "x", 0)  # Day 1 closed by itself

    def test_a_demonstration_moves_today_and_back_without_touching_the_data(self):
        d = self.days(today=1, allow_reset=True)
        d.view(1)
        runs = len(self.store.ledger())
        self.assertEqual(d.move_today(2), dict(today=2, starts_at=1, days=[1, 2], moved=True, can_move=True))
        self.assertEqual(d.view(2)["today"], 2)
        self.assertEqual(d.move_today()["today"], 1)
        self.assertFalse(d.clock()["moved"])
        self.assertGreaterEqual(len(self.store.ledger()), runs)  # nothing was removed

    def test_the_next_day_has_the_plan_confirmed_after_it_was_first_opened(self):
        d = self.days(today=1, allow_reset=True)
        d.move_today(2)
        self.assertIsNone(d.view(2)["told"])  # opened early: no plan was confirmed for it yet
        d.move_today()
        given = {t["id"]: t["target"] for t in d.confirm(1)["plan"]["teams"]}
        d.move_today(2)
        self.assertEqual(d.view(2)["told"], dict(day=1, version=1, targets=given))
        day2 = next(x for x in d.schedule() if x["day"] == 2)
        self.assertEqual({t["id"]: t["target"] for t in day2["teams"]}, given)
        self.assertEqual({t["basis"] for t in day2["teams"]}, {"plan of Day 1, version 1"})
        d.move_today()
        d.reset(1)  # the plan is gone, so the day after is back on the campaign plan
        self.assertEqual({r["basis"] for r in self.store.ledger() if r["day"] == 2}, {"campaign plan"})

    def test_today_cannot_be_moved_outside_a_demonstration_or_off_the_campaign(self):
        with self.assertRaises(Refused):
            self.days(today=1).move_today(2)
        d = self.days(today=1, allow_reset=True)
        for bad in (0, 9, "2", True, 1.5):
            with self.assertRaises(Refused):
                d.move_today(bad)


if __name__ == "__main__":
    unittest.main()
