"""Starts the daily run by itself: at the times of --at, for every campaign of HCM that runs on that day.
python -m engine.daily [--at 17:30,17:50] [--once] [arguments of engine.run, used for every campaign: --ai-model claude-opus-5-6 --ai-top 10]
The second time adds the records that the teams synced in between. --once makes the lists of today now and stops, for a test or another scheduler.
Settings: NBA_TIMEZONE = the clock of --at and of "today", and the settings of engine.run with the login of HCM."""
import argparse
import os
import sys
import time
from datetime import UTC, date, datetime, timedelta
from datetime import time as clock
from zoneinfo import ZoneInfo

from . import campaigns, run
from .mdms import Mdms


def next_start(now: datetime, times: list[clock]) -> datetime:
    return min(at for day in (0, 1) for t in times if (at := datetime.combine(now.date() + timedelta(days=day), t, now.tzinfo)) > now)


def one_round(day: date, zone: ZoneInfo, extra: list[str]) -> int:
    """The lists of all campaigns that run on this day. A campaign that fails does not stop the others. Gives the number that failed."""
    numbers, failed = campaigns.running(Mdms(), day, zone), 0
    print(f"{day}: {len(numbers)} campaigns run today", flush=True)
    for number in numbers:
        try:
            run.main(["--campaign", number, "--from", str(day), "--to", str(day), *extra])
        except Exception as e:
            failed += 1
            print(f"{number}: NO list: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
    return failed


def main(argv=None):
    a = argparse.ArgumentParser(allow_abbrev=False)
    a.add_argument("--at", default="17:30,17:50", type=lambda text: [clock.fromisoformat(t) for t in text.split(",")]); a.add_argument("--once", action="store_true")
    a, extra = a.parse_known_args(argv)
    if run.arguments(["--campaign", "any", "--from", "day", "--to", "day", *extra]).rules:        # a wrong argument stops here, not at the first run in the evening
        sys.exit("--rules is one file for one campaign: use engine.run")
    zone = ZoneInfo(os.environ["NBA_TIMEZONE"])
    if a.once:
        sys.exit(1 if one_round(datetime.now(zone).date(), zone, extra) else 0)
    while True:
        at = next_start(datetime.now(zone), a.at)
        print("next run at", at.strftime("%Y-%m-%d %H:%M"), zone, flush=True)
        time.sleep(max(0, (at.astimezone(UTC) - datetime.now(UTC)).total_seconds()))
        try:
            one_round(at.date(), zone, extra)
        except Exception as e:                  # HCM does not answer: the next time tries again
            print(f"{at.date()}: NO lists: {type(e).__name__}: {e}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
