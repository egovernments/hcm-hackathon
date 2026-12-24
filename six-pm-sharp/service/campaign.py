"""The campaign the service reads: which campaign, which days, and what a team is (W1-02). Configuration, not code."""
import json
from datetime import date

REQUIRED = ("tenant", "campaign_id", "supervisor", "days", "teams")


class CampaignError(ValueError):
    pass


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            return validate(json.load(f))
    except (OSError, json.JSONDecodeError) as e:
        raise CampaignError(f"Cannot read the campaign file {path}: {e}") from e


def validate(c):
    if not isinstance(c, dict):
        raise CampaignError("The campaign file must hold one object.")
    missing = [k for k in REQUIRED if not c.get(k)]
    if missing:
        raise CampaignError(f"The campaign file is missing: {', '.join(missing)}.")
    if not str(c["tenant"]).isalnum():
        raise CampaignError("The tenant is a schema name: letters and digits only.")
    days = [d.get("day") for d in c["days"]]
    if days != list(range(1, len(days) + 1)):
        raise CampaignError("Days must be numbered 1, 2, 3 ... in order.")
    try:
        dates = [date.fromisoformat(d["date"]) for d in c["days"]]
    except (KeyError, TypeError, ValueError) as e:
        raise CampaignError("Every day needs a date as YYYY-MM-DD.") from e
    if dates != sorted(set(dates)):
        raise CampaignError("Day dates must be different and in order.")
    ids, projects = [t.get("id") for t in c["teams"]], [t.get("project_id") for t in c["teams"]]
    if not all(ids) or not all(projects) or len(set(ids)) != len(ids) or len(set(projects)) != len(projects):
        raise CampaignError("Every team needs its own id and its own project_id.")
    for t in c["teams"]:
        if not isinstance(t.get("target"), int) or isinstance(t["target"], bool) or t["target"] <= 0:
            raise CampaignError(f"Team {t['id']} needs a target above zero.")
    return c


def day_of(c, iso_date):
    """The campaign day number for a date, or None when the date is not a campaign day."""
    return next((d["day"] for d in c["days"] if d["date"] == iso_date), None)


def day_on(c, on):
    """The campaign day that is today on a calendar date: Day 1 before the campaign starts, the last day once it is over."""
    started = [d["day"] for d in c["days"] if date.fromisoformat(d["date"]) <= on]
    return started[-1] if started else c["days"][0]["day"]


def planned_per_day(c, team_id):
    """A team's target split evenly over the campaign days, rounded up. HCM holds one target per project, not per day."""
    t = next(t for t in c["teams"] if t["id"] == team_id)
    return -(-t["target"] // len(c["days"]))
