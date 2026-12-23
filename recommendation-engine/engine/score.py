"""How urgent a problem is, and which plan suits it best. The formulas come from the product specification (sections 3.1 and 3.2); all numbers are in MDMS (`penalty`).
priority of a problem = importance x size x days factor, at most 100. importance = weight of the severity that the campaign's rule gives
severity of a problem = the highest severity whose weight the priority reaches: a medium problem twice over its limit is high
score of a plan       = priority x effect - cost of the team hours - penalty
penalty of a plan     = found unsuitable by supervisors + shown again and again + wrong time
The penalty chooses between plans and orders problems of the same severity. It never changes a priority or a severity, and never hides a problem."""
from statistics import fmean, pstdev

SEVERITIES = ["critical", "high", "medium", "low"]
REASONS = ["UNSUITABLE_ACTION", "NO_RESOURCES", "WRONG_TIME", "INACCURATE_EVIDENCE", "ALREADY_DONE", "DUPLICATE", "OUTSIDE_RESPONSIBILITY", "OTHER_PRIORITY", "OTHER"]
# Rules about the same need: the highest priority counts for all of them, they are never added up.
GROUP = {"COVERAGE_BELOW_PLAN": "reach", "NO_DELIVERIES": "reach", "MISSED_CHILDREN": "reach", "REFUSALS_TODAY": "refusals", "REFUSALS_TO_DATE": "refusals"}


# How a team works is a problem only when it is also unusual: this many standard deviations worse than the average team of the campaign that day.
# Not for rules about children, doses or stock: when many facilities are behind, none of them is unusual, and all of them need help.
UNUSUAL, DEVIATIONS, ENOUGH = ("MANY_ENTRIES_PER_MINUTE", "OUTSIDE_ASSIGNED_AREA", "LATE_FIRST_DELIVERY", "LATE_SYNC"), 2, 30


def unusual_above(values: list[float]) -> float:
    """What is above this is unusual. With fewer than ENOUGH teams the average says little, so the limit of the rule decides alone."""
    return fmean(values) + DEVIATIONS * pstdev(values) if len(values) >= ENOUGH else float("-inf")


def _over(value, limit):
    return value / limit if limit else 2


def _minutes(clock):
    return int(clock[:2]) * 60 + int(clock[3:5])


def size(rule: str, e: dict, p: dict) -> float:
    """How many times over its limit a problem is: 1 = just at the limit. e = what was found, p = the limits of the rule."""
    rate = lambda part, whole: min(_over(e[part], p["min_count"]), _over(e[part] / e[whole], p["min_rate"]))
    return {
        "TEAMS_NOT_SYNCED": lambda: 1,
        "COVERAGE_BELOW_PLAN": lambda: _over(e["plan"] - 100 * e["given"] / e["target"], e["plan"] * (1 - p["pace_factor"])),
        "NO_DELIVERIES": lambda: _over(e["missing"], p["min_expected"]),
        "MISSED_CHILDREN": lambda: rate("missed", "registered"),
        "REFUSALS_TODAY": lambda: rate("refused", "visits"),
        "REFUSALS_TO_DATE": lambda: rate("refused", "visits"),
        "REPEAT_DELIVERIES": lambda: rate("repeats", "children"),
        "OUTSIDE_ASSIGNED_AREA": lambda: rate("outside", "visits"),
        "MANY_ENTRIES_PER_MINUTE": lambda: _over(e["minutes"], p["min_burst_minutes"]),
        "LATE_FIRST_DELIVERY": lambda: (_minutes(e["first"]) - _minutes(e["limit"])) / 60,
        "LATE_SYNC": lambda: _over(e["hours"] * 3600, p["max_p50_lag_s"]),
        "STOCK_WASTAGE": lambda: _over(e["lost"] / e["moved"], p["max_rate"]),
        "STOCK_RECON_GAP": lambda: min(_over(e["gap"], p["min_abs"]), _over(e["gap"] / e["expected"], p["max_rate"]) if e["expected"] > 0 else 2),
    }[rule]()


def priority(severity: str, size: float, days_in_a_row: int, s: dict) -> float:
    return round(min(100, s["weights"][severity] * min(size, 2) * (1 + s["moreEachDay"] * min(days_in_a_row - 1, s["moreDaysAtMost"]))), 1)


def severity(priority: float, s: dict) -> str:
    return next((x for x in SEVERITIES if priority >= s["weights"][x]), SEVERITIES[-1])


def plans(fits: list[dict], need: float, severity: str, rule: str, facility: str, past, shown: dict, s: dict) -> list[dict]:
    """Every plan that fits, best first. A plan with leftOut is used only when there is no other.
    need: highest priority of the group. shown: (facility, rule, plan) -> on how many of the last two days it was already proposed."""
    out = []
    for p in fits:
        good, last = past.suitability(rule, facility, p["id"]), past.last(rule, facility, p["id"])
        code, yesterday = (last["reason_code"], str(last["day"]) == past.yesterday) if last else (None, False)
        repeat = timing = 0
        if severity != "critical":                       # a critical problem is repeated until it is solved
            repeat = s["repeat"][min(shown.get((facility, rule, p["id"]), 0), 2)]
            timing = s["wrongTime"] if yesterday and code == "WRONG_TIME" else 0
        left_out = ("supervisors find it unsuitable" if 1 - good > s["changePlanAbove"] or last and last["decision"] == "REJECTED" and code == "UNSUITABLE_ACTION"
                    else "no resources for it yesterday" if yesterday and code == "NO_RESOURCES" else "")
        penalty = s["suitability"] * (1 - good) + repeat + timing
        out.append({**p, "suitability": round(good, 2), "repeat": repeat, "timing": timing, "penalty": round(penalty, 2), "leftOut": left_out,
                    "score": round(need * p["effect"] - s["teamHour"] * p["teamHours"] - penalty, 1)})
    return sorted(out, key=lambda p: (bool(p["leftOut"]), -p["score"]))       # equal plans keep the order of the rule record
