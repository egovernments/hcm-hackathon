"""Give every new campaign its own rules: a copy of the default rules of its type.
The key is the campaign number: an edit of a live campaign gets a new id but keeps the number.
Listens to the topics on which project-factory announces campaigns, so project-factory needs no change. Start: python -m engine.autofill"""
import json
import os
import sys
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from . import ruleset
from .mdms import DEFAULT, Mdms

TOPICS = os.environ.get("NBA_CAMPAIGN_TOPICS", "save-project-campaign-details,update-project-campaign-details").split(",")
MOP_UP_DAYS = 7        # an earlier round is counted with one week after its last planned day


def rounds_before(records: list[dict], number: str, start: date) -> list[list[str]]:
    """The two newest finished campaigns of this type: they tell how many children to expect in each community. A draft that never went live is not a round."""
    old = []
    for d in (r["data"] for r in records):
        if d["campaignNumber"] in (DEFAULT, number) or not d.get("campaignDates", {}).get("live", True):
            continue
        first = date.fromisoformat(d["startDate"]); last = first + timedelta(days=d["plannedDays"] - 1)
        if last < start:
            old.append([str(first), str(min(last + timedelta(days=MOP_UP_DAYS), start - timedelta(days=1)))])
    return sorted(old, reverse=True)[:2]


def dates_of(rules: dict, campaign: dict, every: list[dict]) -> dict:
    """What a rule record takes from its campaign: the dates, and the earlier rounds of the type."""
    start, end = (datetime.fromtimestamp(campaign[k] / 1000, ZoneInfo(rules["timezone"])).date() for k in ("startDate", "endDate"))
    dates = {"startDate": str(start), "plannedDays": (end - start).days + 1}
    return {**dates, "campaignDates": {**dates, "live": campaign.get("status") == "created"}, "previousRounds": rounds_before(every, campaign["campaignNumber"], start)}


def copy_of(base: dict, campaign: dict, every: list[dict]) -> dict:
    """The default rules of a type as the rules of one campaign."""
    number = campaign["campaignNumber"]
    return ruleset.check({**base, "code": f"{base['campaignType']}.{number}", "campaignNumber": number, **dates_of(base, campaign, every), "version": 1, "copiedFromVersion": base["version"]})


def fill(mdms, campaign: dict) -> str:
    kind, number = campaign.get("projectType"), campaign.get("campaignNumber")
    if campaign.get("isActive") is False:         # sent again with its old dates when an edit replaces it
        return "skipped: this version is replaced or cancelled"
    if campaign.get("parentId") and campaign.get("status") != "created":
        return "waiting: this edit of a live campaign is not live yet"
    if not (kind and number and campaign.get("startDate") and campaign.get("endDate")):
        return "waiting: the draft has no type or dates yet"
    every = mdms.records(campaignType=kind)
    base = next((r["data"] for r in every if r["data"]["campaignNumber"] == DEFAULT), None)
    own = next((r["data"] for r in every if r["data"]["campaignNumber"] == number), None)
    if not (own or base):
        return f"no default rules for campaign type {kind}"
    if own:                                       # the manager's edits stay; only the dates and earlier rounds are filled again
        auto = dates_of(own, campaign, every)
        if own.get("campaignDates") in (None, auto["campaignDates"]):
            return "own rules are there already"
        return "new dates or status: " + mdms.save(ruleset.check({**own, **auto, "version": own["version"] + 1}))
    return "copied from the default rules: " + mdms.save(copy_of(base, campaign, every))


def main():
    from confluent_kafka import Consumer
    c = Consumer({"bootstrap.servers": os.environ["KAFKA_BOOTSTRAP"], "group.id": "nba-autofill", "auto.offset.reset": "earliest", "enable.auto.commit": False, "allow.auto.create.topics": True,
                  "topic.metadata.refresh.interval.ms": 10000})        # a topic made after our start is seen in 10 seconds, not 5 minutes
    c.subscribe(TOPICS)
    print("waiting for campaigns on", ", ".join(TOPICS), flush=True)
    while True:
        m = c.poll(1.0)
        if m is None or m.error():
            continue
        campaign = {}
        try:
            campaign = json.loads(m.value()).get("CampaignDetails") or {}
            print(campaign.get("campaignNumber") or campaign.get("id"), "-", fill(Mdms(tenant=campaign.get("tenantId")), campaign), flush=True)
        except (ruleset.RuleError, ValueError, KeyError, TypeError) as e:      # a broken message must not block the next campaign
            print(campaign.get("id"), "- NOT filled:", type(e).__name__, e, file=sys.stderr, flush=True)
        c.commit(m)            # after a network error this line is not reached: the job stops, and the message is read again at the next start


if __name__ == "__main__":
    main()
