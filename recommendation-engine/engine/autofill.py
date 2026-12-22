"""Give every new campaign its own rules: a copy of the default rules of its type.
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


def rounds_before(records: list[dict], start: str) -> list[list[str]]:
    """The two newest earlier campaigns of this type: they tell how many children to expect in each community."""
    old = sorted((r["data"] for r in records if r["data"].get("startDate") and r["data"]["startDate"] < start), key=lambda d: d["startDate"], reverse=True)[:2]
    return [[d["startDate"], str(date.fromisoformat(d["startDate"]) + timedelta(days=d["plannedDays"] - 1 + MOP_UP_DAYS))] for d in old]


def fill(mdms, campaign: dict) -> str:
    kind, cid = campaign.get("projectType"), campaign.get("id")
    if not (kind and cid and campaign.get("startDate") and campaign.get("endDate")):
        return "waiting: the draft has no type or dates yet"
    every = mdms.records(campaignType=kind)
    base = next((r["data"] for r in every if r["data"]["campaignId"] == DEFAULT), None)
    own = next((r["data"] for r in every if r["data"]["campaignId"] == cid), None)
    if not (own or base):
        return f"no default rules for campaign type {kind}"
    zone = ZoneInfo((own or base)["timezone"])
    start, end = (datetime.fromtimestamp(campaign[k] / 1000, zone).date() for k in ("startDate", "endDate"))
    dates = {"startDate": str(start), "plannedDays": (end - start).days + 1}
    if own:                                       # the manager's edits stay; only changed campaign dates are taken over
        seen = own.get("campaignDates")
        if seen in (None, dates):
            return "own rules are there already"
        return "new campaign dates: " + mdms.save(ruleset.check({**own, **dates, "campaignDates": dates, "version": own["version"] + 1}))
    new = {**base, "campaignId": cid, "campaignNumber": campaign.get("campaignNumber") or "", **dates, "campaignDates": dates, "version": 1,
           "copiedFromVersion": base["version"], "previousRounds": rounds_before(every, str(start))}
    return "copied from the default rules: " + mdms.save(ruleset.check(new))


def main():
    from confluent_kafka import Consumer
    c = Consumer({"bootstrap.servers": os.environ["KAFKA_BOOTSTRAP"], "group.id": "nba-autofill", "auto.offset.reset": "earliest", "enable.auto.commit": False, "allow.auto.create.topics": True})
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
