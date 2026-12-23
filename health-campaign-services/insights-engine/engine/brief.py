"""One facility's insights, in the shape of the app's InsightsBrief model."""


def brief(store, campaign, facility):
    rows = store.cards(campaign, facility)
    names = [b["facilityName"] for b in campaign.data["boundaries"] if b["facilityCode"] == facility]
    if not names:
        raise ValueError(f"unknown facility {facility}")
    return {
        "campaign": campaign.data["name"],
        "campaignDay": campaign.campaign_day,
        "healthFacility": names[0],
        "generatedAt": max(r["generated_at"] for r in rows).isoformat() if rows else None,
        "meetingAt": campaign.meeting_at.isoformat(),
        "recommendations": [{
            "id": str(r["id"]), "ruleId": r["rule_id"], "ruleVersion": r["rule_version"],
            "severity": r["severity"].lower(),
            "boundaryCode": r["boundary_code"], "locality": r["locality"], "team": r["team"],
            "issue": r["issue"],
            "evidence": {"summary": r["evidence_summary"], "actual": r["value"],
                         "unit": r["evidence_unit"], "threshold": r["evidence_threshold"],
                         "context": r["evidence_context"] or None},
            "action": r["action"], "daysFlagged": r["card_days_flagged"],
            "rules": r["evidence"],
        } for r in rows],
    }
