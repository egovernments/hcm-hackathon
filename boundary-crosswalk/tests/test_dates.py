import calendar

import pytest

from app.dates import (
    day_from_iso,
    days_in,
    describe_overlap,
    iso,
    period_of,
    together,
)
from app.errors import CrosswalkError


def ms(year, month, day, hour=0):
    return calendar.timegm((year, month, day, hour, 0, 0)) * 1000


MARCH = period_of(ms(2026, 3, 1), ms(2026, 3, 31, 23))
LATE = period_of(ms(2026, 3, 20), ms(2026, 4, 10, 23))
MAY = period_of(ms(2026, 5, 1), ms(2026, 5, 5, 23))


def test_a_period_counts_both_of_its_end_days():
    assert days_in(MARCH) == 31
    assert days_in(period_of(ms(2026, 3, 1), ms(2026, 3, 1, 23))) == 1
    assert (iso(MARCH[0]), iso(MARCH[1])) == ("2026-03-01", "2026-03-31")


def test_two_periods_overlap_on_the_days_both_are_running():
    shared = together([MARCH, LATE])
    assert days_in(shared) == 12
    assert describe_overlap([MARCH, LATE]) == {
        "datedSubjects": 2,
        "overlapDays": 12,
        "overlapFrom": "2026-03-20",
        "overlapTo": "2026-03-31",
    }


def test_periods_that_never_meet_overlap_for_zero_days():
    assert together([MARCH, MAY]) is None
    assert describe_overlap([MARCH, LATE, MAY]) == {"datedSubjects": 3, "overlapDays": 0}


def test_no_end_date_is_open_whether_hcm_sends_zero_or_nothing():
    for end in (0, None):
        open_ended = period_of(ms(2026, 3, 25), end)
        assert open_ended[1] is None
        assert days_in(open_ended) is None
        assert days_in(together([MARCH, open_ended])) == 7
    both_open = describe_overlap([period_of(ms(2026, 3, 25), 0), period_of(ms(2026, 3, 28), 0)])
    assert both_open["overlapDays"] is None
    assert (both_open["overlapFrom"], both_open["overlapTo"]) == ("2026-03-28", None)


def test_one_dated_subject_reports_its_own_length_and_none_reports_nothing():
    assert describe_overlap([MARCH])["overlapDays"] == 31
    assert describe_overlap([]) == {"datedSubjects": 0, "overlapDays": None}


def test_a_window_is_given_as_plain_dates():
    assert day_from_iso("2026-03-01", "from") == MARCH[0]
    assert day_from_iso(None, "from") is None
    with pytest.raises(CrosswalkError, match="from must be a date"):
        day_from_iso("March", "from")
