"""The JSON that the app reads must keep the team's contract. Made-up data only."""
import json
import re
from datetime import UTC, datetime
from pathlib import Path

import pytest
from conftest import FAC, RULES

from engine import brief, ruleset

AT = datetime(2026, 2, 14, 12, 0, tzinfo=UTC)
HEAD = {"campaign_day": 3, "facility_name": "Old Town", "saved_at": AT}
LIMITS = {r["ruleId"]: r["params"] for r in RULES["rules"]}
SHOWN = {  # rule -> how the app shows its limit
    "TEAMS_NOT_SYNCED": "at least 75% of the teams", "COVERAGE_BELOW_PLAN": "below 80% of the plan", "NO_DELIVERIES": "from 50 expected children", "MISSED_CHILDREN": "from 20, and from 5%",
    "REFUSALS_TODAY": "from 5, and from 10%", "REFUSALS_TO_DATE": "from 15, and from 5%", "REPEAT_DELIVERIES": "from 10, and from 5%", "MANY_ENTRIES_PER_MINUTE": "from 5 minutes with 4 entries or more",
    "OUTSIDE_ASSIGNED_AREA": "from 5, and from 5%", "LATE_FIRST_DELIVERY": "after 12:00", "LATE_SYNC": "more than 24 hours", "STOCK_RECON_GAP": "from 20 units, and above 10%", "STOCK_WASTAGE": "above 5%"}


def row(rule, n=1, areas=(FAC + "_1",), **k):
    return {"recommendation_id": f"id-{rule}-{n}", "rule_id": rule, "rule_version": 1, "severity": "medium", "areas": list(areas), "area_names": ["Lake Side"] * len(areas), "team_names": "", "issue": "i", "detail": f"{rule} detail",
            "action": "a", "days_in_a_row": n, "decision": None, "rule_limit": brief.limit(rule, LIMITS.get(rule)), **k}


def test_every_rule_shows_its_limit():
    assert set(brief.LIMIT) == set(SHOWN) == set(ruleset.RULES)
    assert {r: brief.evidence(row(r)) for r in SHOWN} == {r: f"{r} detail (limit: {limit})" for r, limit in SHOWN.items()}
    assert brief.evidence(row("AI_SUGGESTION")) == "AI_SUGGESTION detail"      # an idea of the AI has no limit


def test_refusals_of_one_place_are_one_card_with_two_rules():
    cards = brief.brief(HEAD, [row("REFUSALS_TODAY", 1, decision="ACCEPTED"), row("MISSED_CHILDREN"), row("REFUSALS_TO_DATE", 3), row("REFUSALS_TO_DATE", 2, areas=["OTHER"])])["insights"]
    assert [[(r["ruleId"], r["decision"]) for r in c["rules"]] for c in cards] == [[("REFUSALS_TODAY", "ACCEPTED"), ("REFUSALS_TO_DATE", None)], [("MISSED_CHILDREN", None)], [("REFUSALS_TO_DATE", None)]]
    assert cards[0]["id"] == "id-REFUSALS_TODAY-1" and cards[0]["daysFlagged"] == 3


def test_each_rule_of_a_card_has_its_own_evidence_and_action():
    card, = brief.brief(HEAD, [row("REFUSALS_TODAY", action="Send the mobiliser"), row("REFUSALS_TO_DATE", action="Visit the families")])["insights"]
    assert [(r["evidence"].split(" detail")[0], r["action"]) for r in card["rules"]] == [("REFUSALS_TODAY", "Send the mobiliser"), ("REFUSALS_TO_DATE", "Visit the families")]
    assert card["action"] == "Send the mobiliser"


def test_the_most_severe_card_is_first():
    """Our own order starts with the teams that have not synced, whatever their severity."""
    rows = [row("TEAMS_NOT_SYNCED", severity="high"), row("COVERAGE_BELOW_PLAN", severity="critical"), row("STOCK_WASTAGE", severity="high"), row("LATE_SYNC", severity="low")]
    assert [c["rules"][0]["ruleId"] for c in brief.brief(HEAD, rows)["insights"]] == ["COVERAGE_BELOW_PLAN", "TEAMS_NOT_SYNCED", "STOCK_WASTAGE", "LATE_SYNC"]


def test_same_fields_as_the_contract():
    """Compares with the JSON example in the team's contract."""
    path = Path(__file__).parents[2] / "health-campaign-services/insights-engine/docs/APP_API_CONTRACT.md"
    if not path.exists():
        pytest.skip("only in the full repository")
    want = next(x for x in map(json.loads, re.findall(r"```json\n(.*?)```", path.read_text(), re.S)) if "insights" in x)
    got = brief.brief(HEAD, [row("REFUSALS_TODAY")])

    def shape(v):
        return {k: shape(x) for k, x in v.items()} if isinstance(v, dict) else [shape(v[0])] if isinstance(v, list) else type(v)
    assert shape(got) == shape(want) and got["insights"][0]["severity"] == "MEDIUM" and got["generatedAt"] == AT.timestamp() * 1000
