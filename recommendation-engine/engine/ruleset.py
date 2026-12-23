"""What a rule record may hold: limits, severity and plan of action per rule. The SQL stays in this repo."""
import hashlib
import json
import string
from pathlib import Path

from .mdms import DEFAULT, Mdms
from .score import SEVERITIES

# rule -> (limits it must have, facts its texts and conditions may use)
RULES = {
    "TEAMS_NOT_SYNCED": ({"min_synced_share"}, {"waiting", "teams", "synced_pct"}),
    "COVERAGE_BELOW_PLAN": ({"min_target", "pace_factor", "from_day"},
                            {"given", "target", "plan", "short", "end_short", "team_days", "per_team", "unreached", "unreached_n", "unreached_pct", "missed", "late_teams", "spare", "spare_team"}),
    "NO_DELIVERIES": ({"min_hf_deliveries", "min_expected", "from_day"}, {"given", "expected", "missing", "facility_given", "spare", "spare_team"}),
    "MISSED_CHILDREN": ({"min_rate", "min_count"}, {"missed", "registered", "pct"}),
    "REFUSALS_TODAY": ({"min_rate", "min_count"}, {"refused", "visits", "pct"}),
    "REFUSALS_TO_DATE": ({"min_rate", "min_count"}, {"refused", "visits", "pct"}),
    "REPEAT_DELIVERIES": ({"min_rate", "min_count"}, {"repeats", "children", "pct"}),
    "MANY_ENTRIES_PER_MINUTE": ({"entries_in_a_minute", "min_burst_minutes"}, {"minutes", "most", "visits", "burst_records"}),
    "OUTSIDE_ASSIGNED_AREA": ({"min_rate", "min_count"}, {"outside", "visits", "pct"}),
    "LATE_FIRST_DELIVERY": ({"latest_start", "min_records"}, {"first", "limit", "visits"}),
    "LATE_SYNC": ({"max_p50_lag_s", "min_records"}, {"hours", "records"}),
    "STOCK_RECON_GAP": ({"min_abs", "max_rate"}, {"gap", "counted", "expected", "product"}),
    "STOCK_WASTAGE": ({"min_qty", "max_rate"}, {"lost", "moved", "pct", "product"}),
}
PARAMS = {k: v[0] for k, v in RULES.items()}
COMMON = {"day", "days_left", "days_in_a_row", "coverage", "forecast"}   # known for every rule
TEXT = {"n", "total", "places", "who", "today"}                          # only in texts: count, children in all places, first 3 places, first 3 teams, "today" or "so far"
TOP = {"code", "campaignType", "campaignNumber", "tenantId", "version", "timezone", "targetType", "ageMonths", "status", "penalty", "rules"}
OWN = {"startDate", "plannedDays", "previousRounds"}                    # only a campaign's own record has these, the default record does not
PENALTY = {"weights", "moreEachDay", "moreDaysAtMost", "teamHour", "suitability", "repeat", "wrongTime", "startGood", "startBad", "changePlanAbove", "examplesForAi"}   # see engine/score.py
KEYS = {"ruleId", "version", "name", "enabled", "severity", "levels", "params", "issue", "groupIssue", "detail", "planOfAction", "effect", "teamHours", "plansByCause", "lowerWhenTargetMet", "lowerWhenCommon", "changeNote"}


class RuleError(ValueError):
    pass


def _number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _check_when(rid, when, facts):
    if not when:
        raise RuleError(f"{rid}: empty 'when'")
    for k, v in when.items():
        name, _, side = k.rpartition("_")
        if side not in ("min", "max") or name not in facts | COMMON or not _number(v):
            raise RuleError(f"{rid}: condition {k}={v!r} is not known")


def check(data: dict) -> dict:
    """Stop the run on a bad record: a wrong limit must never silently give a wrong list."""
    need = TOP if data.get("campaignNumber") == DEFAULT else TOP | OWN
    if need - set(data):
        raise RuleError(f"rule record has no {sorted(need - set(data))}")
    if data["code"] != f"{data['campaignType']}.{data['campaignNumber']}":
        raise RuleError(f"code {data['code']!r} is not campaignType.campaignNumber")
    s = data["penalty"]
    if set(s) != PENALTY or set(s["weights"]) != set(SEVERITIES) or len(s["repeat"]) != 3:
        raise RuleError(f"penalty must have {sorted(PENALTY)}, a weight for each of {SEVERITIES}, and three numbers in repeat")
    if not all(_number(v) and v >= 0 for v in [*s["weights"].values(), *s["repeat"], *(v for k, v in s.items() if k not in ("weights", "repeat"))]) or not s["startGood"] + s["startBad"]:
        raise RuleError("penalty: every value must be a number, not below 0, and startGood + startBad must be above 0")
    if len(data["ageMonths"]) != 2 or not all(map(_number, data["ageMonths"])):
        raise RuleError("ageMonths must be [youngest, oldest]")
    seen = set()
    for r in data["rules"]:
        rid = r.get("ruleId")
        if rid not in RULES:
            raise RuleError(f"unknown rule {rid!r}")
        if rid in seen:
            raise RuleError(f"rule {rid} is there twice")
        seen.add(rid)
        need, facts = RULES[rid]
        if set(r) - KEYS:
            raise RuleError(f"{rid}: unknown {sorted(set(r) - KEYS)}")
        if type(r.get("version")) is not int or r["version"] < 1:
            raise RuleError(f"{rid}: version must be a whole number from 1. Raise it with every change of the rule: supervisors answer each version once")
        if set(r.get("params", {})) != need:
            raise RuleError(f"{rid}: limits must be {sorted(need)}")
        for k, v in r["params"].items():
            if k != "latest_start" and (not _number(v) or v < 0):
                raise RuleError(f"{rid}.{k}: {v!r} is not a positive number")
        for s in [r.get("severity")] + [x.get("severity") for x in r.get("levels", [])]:
            if s not in SEVERITIES:
                raise RuleError(f"{rid}: severity {s!r} is not one of {SEVERITIES}")
        plans = r.get("plansByCause", [])
        for x in r.get("levels", []) + plans:
            _check_when(rid, x.get("when"), facts)
        ids = [x.get("id") for x in plans] + ["standard"]
        if not all(ids) or len(set(ids)) != len(ids):
            raise RuleError(f"{rid}: every plan needs its own id")
        for x in [r] + plans:
            if not _number(x.get("effect")) or not 0 <= x["effect"] <= 1 or not _number(x.get("teamHours")) or x["teamHours"] < 0:
                raise RuleError(f"{rid}: every plan needs effect (0 to 1) and teamHours (0 or more)")
        texts = [r.get("issue"), r.get("detail"), r.get("planOfAction")] + [x.get("planOfAction") for x in plans]
        free = [r.get("groupIssue")] + texts[:3] + [x.get("planOfAction") for x in plans if "spare_min" not in x["when"]]
        if any("{spare" in (t or "") for t in free):
            raise RuleError(f"{rid}: {{spare}} and {{spare_team}} are known only in a plan with the condition spare_min")
        if not all(texts):
            raise RuleError(f"{rid}: issue, detail and planOfAction texts are needed")
        for t in texts + [r.get("groupIssue") or ""]:
            bad = {f for _, f, _, _ in string.Formatter().parse(t) if f is not None} - facts - COMMON - TEXT
            if bad:
                raise RuleError(f"{rid}: text uses {sorted(bad)}, which this rule does not have")
    if set(RULES) - seen:
        raise RuleError(f"rules missing from the record: {sorted(set(RULES) - seen)} (use enabled=false to switch one off)")
    return data


def fingerprint(data: dict) -> str:
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()[:12]


def from_file(path) -> dict:
    return check(json.loads(Path(path).read_text()))


def from_mdms(campaign_number: str, env=None) -> dict:
    rows = (Mdms(env) if env else Mdms()).records(campaignNumber=campaign_number)
    if len(rows) != 1:
        raise RuleError(f"MDMS has {len(rows)} active rule records for campaign {campaign_number}, expected 1")
    return check(rows[0]["data"])
