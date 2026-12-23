"""One facility's list in the JSON that the app reads (call 1 in the team's APP_API_CONTRACT.md).
Two rules about the same problem in the same place (refusals today and to date) are one card, and each rule on it has its own accept and reject."""
from datetime import datetime

from .score import GROUP, SEVERITIES

_pct = lambda share: f"{100 * share:g}%"
_rate = lambda p: f"from {p['min_count']:g}" + (f", and from {_pct(p['min_rate'])}" if p["min_rate"] else "")
LIMIT = {        # rule -> its limit from MDMS in words, so that the supervisor can check why the card is there
    "TEAMS_NOT_SYNCED": lambda p: f"at least {_pct(p['min_synced_share'])} of the teams",
    "COVERAGE_BELOW_PLAN": lambda p: f"below {_pct(p['pace_factor'])} of the plan",
    "NO_DELIVERIES": lambda p: f"from {p['min_expected']:g} expected children",
    "MISSED_CHILDREN": _rate, "REFUSALS_TODAY": _rate, "REFUSALS_TO_DATE": _rate, "REPEAT_DELIVERIES": _rate, "OUTSIDE_ASSIGNED_AREA": _rate,
    "MANY_ENTRIES_PER_MINUTE": lambda p: f"from {p['min_burst_minutes']:g} minutes with {p['entries_in_a_minute']:g} entries or more",
    "LATE_FIRST_DELIVERY": lambda p: f"after {p['latest_start']}",
    "LATE_SYNC": lambda p: f"more than {p['max_p50_lag_s'] / 3600:g} hours",
    "STOCK_RECON_GAP": lambda p: f"from {p['min_abs']:g} units, and above {_pct(p['max_rate'])}",
    "STOCK_WASTAGE": lambda p: f"above {_pct(p['max_rate'])}",
}


def limit(rule_id: str, params: dict | None, unusual: bool = False) -> str:
    """An idea of the AI has no rule behind it, so it has no limit. unusual: the team was also compared with the other teams, see score.UNUSUAL."""
    return LIMIT[rule_id](params) + (", and unusual for this campaign today" if unusual else "") if rule_id in LIMIT and params else ""


def evidence(r: dict) -> str:
    return f"{r['detail']} (limit: {r['rule_limit']})" if r["rule_limit"] else r["detail"]


def millis(at: datetime) -> int:
    return int(at.timestamp() * 1000)


def brief(head: dict | None, rows: list[dict]) -> dict:
    """head: the facility and its campaign, None when no list is made yet. rows: its recommendations in the order of the list, each with this supervisor's answer."""
    if not head:
        return {"campaignDay": None, "generatedAt": None, "insights": []}
    cards = {}
    for r in rows:
        found = r.get("evidence")
        group = found.get("group") if isinstance(found, dict) else "refusals" if GROUP.get(r["rule_id"]) == "refusals" else ""      # a dict: from the daily job, whose rules name their own group
        cards.setdefault((group, *sorted(r["areas"])) if group else (str(r["recommendation_id"]),), []).append(r)
    ordered = sorted(cards.values(), key=lambda card: SEVERITIES.index(card[0]["severity"]))      # our own order starts with the teams that have not synced; the contract wants the most severe first
    return {
        "campaignDay": head["campaign_day"], "generatedAt": millis(head["saved_at"]),
        "insights": [{
            "id": str(r["recommendation_id"]), "severity": r["severity"].upper(), "locality": ", ".join(r["area_names"]) or head["facility_name"], "team": r["team_names"],
            "issue": r["issue"], "evidence": evidence(r), "action": r["action"], "daysFlagged": max(x["days_in_a_row"] for x in card),
            "rules": [{"insightId": str(x["recommendation_id"]), "ruleId": x["rule_id"], "ruleVersion": x["rule_version"], "evidence": evidence(x), "action": x["action"], "decision": x["decision"]} for x in card],
        } for card in ordered for r in card[:1]]}
