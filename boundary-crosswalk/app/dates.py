"""Dates are not part of a footprint. They say for how many days subjects are active together.

A period is a pair of day numbers (days since 1970-01-01, UTC), both inclusive. Either end
may be None: open. HCM stores epoch milliseconds, and 0 or null for "no end date"."""

from __future__ import annotations

from datetime import date, timedelta

from app.errors import invalid

Period = tuple[int | None, int | None]
_MS_PER_DAY = 86_400_000
_EPOCH = date(1970, 1, 1)


def day_of(epoch_ms: int | None) -> int | None:
    return epoch_ms // _MS_PER_DAY if epoch_ms else None


def period_of(start_ms: int | None, end_ms: int | None) -> Period:
    return (day_of(start_ms), day_of(end_ms))


def day_from_iso(text: str | None, what: str) -> int | None:
    if text is None:
        return None
    try:
        return (date.fromisoformat(text) - _EPOCH).days
    except ValueError:
        raise invalid(f"{what} must be a date like 2026-03-01") from None


def iso(day: int | None) -> str | None:
    return None if day is None else (_EPOCH + timedelta(days=day)).isoformat()


def together(periods: list[Period]) -> Period | None:
    """The days on which every period is running, or None when there is no such day."""
    starts = [start for start, _ in periods if start is not None]
    ends = [end for _, end in periods if end is not None]
    start = max(starts) if starts else None
    end = min(ends) if ends else None
    if start is not None and end is not None and start > end:
        return None
    return (start, end)


def days_in(period: Period | None) -> int | None:
    """Days in a period, both ends counted. 0 for no overlap, None when an end is open."""
    if period is None:
        return 0
    start, end = period
    if start is None or end is None:
        return None
    return end - start + 1


def describe_overlap(periods: list[Period]) -> dict:
    """What a zone or a pair reports about the dated subjects in it."""
    if not periods:
        return {"datedSubjects": 0, "overlapDays": None}
    shared = together(periods)
    body = {"datedSubjects": len(periods), "overlapDays": days_in(shared)}
    if shared is not None:
        body["overlapFrom"], body["overlapTo"] = iso(shared[0]), iso(shared[1])
    return body
