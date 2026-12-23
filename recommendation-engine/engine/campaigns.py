"""The campaigns of HCM: which ones run on a day, and which rules each of them uses.
A campaign without its own rules in MDMS gets the default rules of its type, so it still has a list. That copy is only used for this run and never saved."""
from datetime import UTC, date, datetime, time
from zoneinfo import ZoneInfo

from . import autofill, ruleset
from .mdms import DEFAULT, Mdms


def running(mdms, day: date, zone: ZoneInfo) -> list[str]:
    """Numbers of the live campaigns whose first day is not after `day` and whose last day is not before it."""
    first, last = (int(datetime.combine(day, t, zone).astimezone(UTC).timestamp() * 1000) for t in (time.min, time.max))
    return sorted({c["campaignNumber"] for c in mdms.campaigns(startDate=last, endDate=first, campaignsIncludeDates=True) if c["startDate"] <= last and c["endDate"] >= first})


def rules(number: str, mdms=None) -> tuple[dict, str]:
    """(the checked rules of this campaign, where they come from)."""
    mdms = mdms or Mdms()
    own = mdms.records(campaignNumber=number)
    if len(own) > 1:
        raise ruleset.RuleError(f"MDMS has {len(own)} active rule records for campaign {number}, expected 1")
    if own:
        return ruleset.check(own[0]["data"]), "mdms"
    campaign = next((c for c in mdms.campaigns(campaignNumber=number) if c["campaignNumber"] == number), None)
    if not campaign:
        raise ruleset.RuleError(f"MDMS has no rules for campaign {number}, and HCM has no live campaign with this number")
    every = mdms.records(campaignType=campaign["projectType"])
    base = next((r["data"] for r in every if r["data"]["campaignNumber"] == DEFAULT), None)
    if not base:
        raise ruleset.RuleError(f"no default rules for campaign type {campaign['projectType']}")
    return autofill.copy_of(base, campaign, every), "mdms default"
