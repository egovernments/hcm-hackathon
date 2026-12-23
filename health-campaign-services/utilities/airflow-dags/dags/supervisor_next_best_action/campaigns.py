"""Which campaigns a DAG run covers, each by its own time zone and meeting time.

The DAG runs every hour (NBA_SCHEDULE). A scheduled run picks a campaign when, in the campaign's own time zone:
  - today is one of its days (startDate .. startDate + totalDays - 1),
  - the time is inside the lead window: meetingTime - NBA_LEAD_MINUTES <= now < meetingTime,
  - and today's list is not saved yet (no finished run for that day in nba.run).
So a UTC+1 and a UTC+3 campaign with an 18:00 meeting each get their list about two hours before their own meeting,
and a run that failed is tried again the next hour while the window is open.
A manual run that names a campaign or a day skips the window, but not the "already saved" check: the first finished
run of a day is the one shown, so a saved day is never run again.
Every campaign file needs campaignType (e.g. AZT): the recommendation tables require it.
A campaign file without a timeZone is taken as NBA_DEFAULT_TIMEZONE (default UTC).
"""
from __future__ import annotations

import datetime as dt
import os
from zoneinfo import ZoneInfo


class Problem(Exception):
    """A manual request that cannot be met: the campaign or the day asked for."""


def with_defaults(data: dict) -> dict:
    """The campaign file with a time zone: its own, else NBA_DEFAULT_TIMEZONE, else UTC."""
    return {**data, "timeZone": data.get("timeZone") or os.environ.get("NBA_DEFAULT_TIMEZONE") or "UTC"}


def campaign_day(data: dict, day: dt.date) -> int:
    return (day - dt.date.fromisoformat(data["startDate"])).days + 1


def pick(files: list[tuple[str, dict]], now_utc: dt.datetime, want: str | None = None, day_asked: str | None = None,
         lead_minutes: int = 120, saved=lambda number, day: False) -> tuple[list[dict], list[str]]:
    """files: (path, campaign file JSON). saved(number, day) -> True when that day's list is saved.
    Returns the campaigns to run and one line per campaign left out, saying why."""
    want, day_asked = (want or "").strip(), (day_asked or "").strip()   # typed by hand: a pasted space is not an error
    manual = bool(want or day_asked)
    out, skipped, seen = [], [], []
    for path, data in files:
        data = with_defaults(data)
        number = data.get("campaignNumber")
        seen.append(number)
        if want and number != want:
            continue
        local = now_utc.astimezone(ZoneInfo(data["timeZone"]))
        day = dt.date.fromisoformat(day_asked) if day_asked else local.date()
        n = campaign_day(data, day)
        if not 1 <= n <= data["totalDays"]:
            if want:
                raise Problem(f"{day} is outside campaign {number} (day {n} of {data['totalDays']})")
            skipped.append(f"{number}: {day} is not a campaign day")
            continue
        if not data.get("campaignType"):
            if want:
                raise Problem(f"campaign file of {number} has no campaignType (e.g. AZT)")
            skipped.append(f"{number}: the campaign file has no campaignType")
            continue
        if not manual:
            meeting = dt.datetime.combine(day, dt.time.fromisoformat(data["meetingTime"]), local.tzinfo)
            if not meeting - dt.timedelta(minutes=lead_minutes) <= local < meeting:
                skipped.append(f"{number}: {local:%H:%M} is outside {lead_minutes} min before the {data['meetingTime']} meeting")
                continue
        if saved(number, str(day)):
            if want:
                raise Problem(f"{number} {day} (day {n}) is already saved; the first run of a day is the one shown")
            skipped.append(f"{number}: day {n} is already saved")
            continue
        out.append({"campaign_number": number, "tenant_id": data["tenantId"], "day": str(day), "campaign_day": n,
                    "file": path})
    if want and not out:
        raise Problem(f"no campaign file for {want} (found: {seen})")
    return out, skipped
