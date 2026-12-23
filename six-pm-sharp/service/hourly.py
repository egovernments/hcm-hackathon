"""The hourly check: rules marked "check": "hourly" are evaluated during the day, on what has arrived so far.

A finding that reaches its threshold becomes one alert for the supervisor, kept in the store and shown on
the screen. It is raised once a day for each place: the next checks do not repeat it. Nothing is sent to a phone.
"""
import threading
from datetime import datetime, timedelta, timezone

from . import sample

DAY_START, DAY_END = 8, 18  # the field day, in hours (assumed)
IST = timezone(timedelta(hours=5, minutes=30))


def clamp(hour) -> int:
    return max(DAY_START, min(DAY_END, int(hour)))


def sample_hour_facts(day: int, hour: int) -> dict:
    """Sample facts as of an hour. Made up: the day's refusals and out-of-area records build up evenly through the day."""
    facts = sample.day_facts(day)
    share = (clamp(hour) - DAY_START) / (DAY_END - DAY_START)
    for r in facts["refusals"]:
        r["households"], r["rate"] = int(r["households"] * share), round(r["rate"] * share, 2)
    for o in facts["outside"] + facts["other_team"]:
        o["records"] = int(o["records"] * share)
    return facts


def alert(rec: dict, hour: int) -> dict:
    """What the supervisor is told: what happened, where, the evidence and the first suggested action."""
    first = rec["actions"][0]["label"] if rec["actions"] else ""
    return dict(key=rec["key"], rule_id=rec["rule_id"], rule_version=rec["rule_version"], name=rec["name"], severity=rec["severity"],
                place=rec["place"], what=rec["what"], evidence=rec["evidence"], suggested=first, hour=f"{hour:02d}:00",
                message=f"{rec['what']} Suggested: {first.lower()}." if first else rec["what"])


def start(days, now=lambda: datetime.now(IST), every=3600.0):
    """Run the check for today on the hour, in the background, for as long as the service runs."""
    def loop():
        while not stop.wait(every):
            hour = now().hour
            if DAY_START <= hour <= DAY_END:
                try:
                    days.check(days.today, hour)
                except Exception as e:  # noqa: BLE001 - a failed check must not stop the next one
                    print(f"hourly check failed: {type(e).__name__}")
    stop = threading.Event()
    threading.Thread(target=loop, daemon=True, name="hourly-check").start()
    return stop
