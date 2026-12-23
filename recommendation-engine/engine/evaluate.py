"""Step 2: apply the rules, find the likely cause, choose the action, set severity and order. No AI here."""
import hashlib
import re
from collections import Counter, defaultdict
from datetime import date, timedelta
from math import ceil
from statistics import median

from . import score
from .feedback import Feedback
from .score import SEVERITIES

AREA = re.compile(r"\b(?:[A-Z]{2}(?:_[A-Z0-9]+)+|[0-9A-Za-z]{22})\b")      # some campaigns have place codes of 22 random letters and digits
TEAM = re.compile(r"\bTeam [0-9a-f]{8}\b")
STAKE = {   # how many children (or records) one finding is about: decides the order inside a severity
    "COVERAGE_BELOW_PLAN": "end_short", "NO_DELIVERIES": "missing", "MISSED_CHILDREN": "missed", "REFUSALS_TODAY": "refused", "REFUSALS_TO_DATE": "refused",
    "REPEAT_DELIVERIES": "repeats", "MANY_ENTRIES_PER_MINUTE": "burst_records", "OUTSIDE_ASSIGNED_AREA": "outside"}
UP_TO_YESTERDAY = ("COVERAGE_BELOW_PLAN", "NO_DELIVERIES", "MISSED_CHILDREN")
SPARE = 0.5      # a team below half of its facility's average today may have time to help elsewhere


def _fmt(v):
    return f"{v:,}" if isinstance(v, int) else v


def _list(items, say=str):
    return ", ".join(say(x) for x in items[:3]) + (f" and {len(items) - 3} more" if len(items) > 3 else "")


def team_label(w):
    return "Team " + w[:8]


def _holds(when, facts):
    """Every condition must hold. A fact that is not known never matches."""
    for k, limit in when.items():
        name, side = k.rsplit("_", 1)
        v = facts.get(name)
        if v is None or (v < limit if side == "min" else v > limit):
            return False
    return True


def signals(f: dict, rules: dict, day: str) -> tuple[list[dict], dict]:
    """Returns (every fired signal, facts per facility)."""
    P = {r["ruleId"]: r["params"] for r in rules["rules"] if r.get("enabled", True)}
    fac_of = {p["project_id"]: p["facility"] for p in f["projects"]}
    target = {t["code"]: int(t["target"]) for t in f["targets"]}
    day_no = (date.fromisoformat(day) - date.fromisoformat(rules["startDate"])).days + 1
    # Before the day is complete, coverage is judged up to yesterday, and only where enough teams have synced. On past days, at 18:00 about a third
    # of the day's records had arrived, and even many of yesterday's were missing where teams had not synced.
    partial = f.get("partial", False)
    judged = day_no - 1 if partial else day_no
    plan, days_left = min(judged / rules["plannedDays"], 1), max(rules["plannedDays"] - day_no, 0)
    yesterday = str(date.fromisoformat(day) - timedelta(days=1))
    min_synced = next((r["params"]["min_synced_share"] for r in rules["rules"] if r["ruleId"] == "TEAMS_NOT_SYNCED"), 0)      # also when the rule itself is switched off
    out, F, unmapped = [], {}, 0

    def fac(code):
        return F.setdefault(code, {"given_today": 0, "given_total": 0, "visits_today": 0, "refused_today": 0, "not_given_other_today": 0, "night": 0,
                                   "by_day": Counter(), "target": target.get(code, 0), "teams": [], "silent": [], "late_records": 0,
                                   "missed": 0, "registered": 0, "missed_areas": [], "unreached": [], "idle": [], "repeats": 0, "children_today": 0, "synced": [], "waiting": [], "not_unusual": set()})

    def fire(rid, facility, area="", worker="", **ev):
        if rid in P:
            out.append({"rule": rid, "facility": facility, "area": area, "worker": worker, "evidence": ev})

    def rate(p, part, whole):
        return p and whole and part >= p["min_count"] and part / whole >= p["min_rate"]

    # --- facts per facility
    for r in f["facility_day"]:
        if code := fac_of.get(r["project_id"]):
            x = fac(code)
            x["by_day"][r["day"]] += r["given"]; x["given_total"] += r["given"]
            x["repeats"] += r["repeats"]; x["children_today"] += r["children_today"]
    clock = lambda t: int(t[:2]) * 60 + int(t[3:5])
    worse = {      # how bad each team is, for the rules where only the unusual teams count
        "MANY_ENTRIES_PER_MINUTE": lambda w: w["burst_minutes"], "OUTSIDE_ASSIGNED_AREA": lambda w: w["outside"] / w["visits"],
        "LATE_SYNC": lambda w: w["lag_hours"], "LATE_FIRST_DELIVERY": lambda w: clock(w["first_given"])}
    enough = {k: P[k]["min_records"] for k in ("LATE_SYNC", "LATE_FIRST_DELIVERY") if k in P}      # few records say nothing about a team
    seen = [w for w in f["worker_day"] if w["visits"] and fac_of.get(w["project_id"])]
    above = {k: score.unusual_above([worse[k](w) for w in seen if w["visits"] >= enough.get(k, 1) and (w["given"] or k != "LATE_FIRST_DELIVERY")]) for k in score.UNUSUAL if k in P}

    def fire_unusual(rid, w, code, **ev):
        """Over the limit, but like most teams of the campaign: not a problem of this team. It is not solved either, see checked()."""
        if rid in P and worse[rid](w) > above[rid]:
            fire(rid, code, w["area"], w["worker"], **ev, **({"unusual": True} if above[rid] > float("-inf") else {}))
        else:
            F[code]["not_unusual"].add(rid)

    today, totals = [], defaultdict(int)
    for r in f["area_day"]:
        code = fac_of.get(r["project_id"])
        if not code:
            unmapped += r["visits"]
            continue
        x = fac(code)
        x["given_today"] += r["given"]; x["visits_today"] += r["visits"]; x["night"] += r["night"]
        x["refused_today"] += r["refused"]; x["not_given_other_today"] += r["not_given_other"]
        today.append((code, r))
    for r in f["area_total"]:
        if code := fac_of.get(r["project_id"]):
            totals[r["area"]] += r["given"]
            if rate(P.get("REFUSALS_TO_DATE"), r["refused"], r["visits"]):
                fire("REFUSALS_TO_DATE", code, r["area"], refused=r["refused"], visits=r["visits"], pct=round(100 * r["refused"] / r["visits"]))
    for w in f["worker_day"]:
        if code := fac_of.get(w["project_id"]):
            fac(code)["teams" if w["visits"] else "silent"].append(w)
            fac(code)["late_records"] += w["late_24h"]
    for w in f.get("team_sync", []):
        if code := fac_of.get(w["project_id"]):
            fac(code)["synced" if w["last_sync"] >= day else "waiting"].append(w["worker"])
    for x in F.values():
        teams = len(x["synced"]) + len(x["waiting"])
        x["judged"] = not partial or (teams > 0 and len(x["synced"]) / teams >= min_synced)
        if partial:
            x["silent"] = [w for w in x["silent"] if w["worker"] in x["synced"]]          # no record and no sync says nothing about the work
    for m in f["missed"]:
        code = fac_of.get(m["project_id"])
        if code in F:
            F[code]["missed"] += m["missed"]; F[code]["registered"] += m["registered"]
            if m["missed"] and m["area"]:
                F[code]["missed_areas"].append((m["area"], m["missed"]))

    # Expected children per community = the lower of the earlier rounds. Early in the round most communities are simply not due yet.
    p, old = P.get("NO_DELIVERIES"), [h for h in f["history"] if h]          # a round without data must not switch the rule off
    expected = {a: min(h[a] for h in old) for a in set(old[0]).intersection(*old[1:])} if old else {}
    if p and judged >= p["from_day"]:
        worked = {(c, r["area"]) for c, r in today if r["given"]}
        pace = P.get("COVERAGE_BELOW_PLAN", {}).get("pace_factor", 1)
        for area, n in expected.items():
            code = area.rsplit("_", 1)[0]
            if code in F and F[code]["judged"] and n >= p["min_expected"] and (code, area) not in worked and totals[area] / n < plan * pace:
                if not totals[area]:
                    F[code]["unreached"].append((area, n))
                facility_given = F[code]["by_day"][yesterday] if partial else F[code]["given_today"]
                if facility_given >= p["min_hf_deliveries"] and not (partial and totals[area]):       # "started, but nothing today" cannot be known yet
                    F[code]["idle"].append((area, n))

    done = "given_before" if partial else "given"                # children per team on the last complete day
    usual = median([w[done] for x in F.values() for w in x["teams"] + x["silent"] if w[done]] or [1])
    start = P.get("LATE_FIRST_DELIVERY")
    for code, x in F.items():
        working = [w for w in x["teams"] if w["given"]]
        output = [w[done] for w in x["teams"] + x["silent"] if w[done]]
        x["per_team"] = max(round(sum(output) / len(output) if output else usual), 1)
        x["given_judged"] = sum(n for d, n in x["by_day"].items() if d < day) if partial else x["given_total"]
        known = x["target"] and x["judged"] and judged            # else coverage is not shown at all: a wrong number is worse than none
        rest = max(rules["plannedDays"] - judged, 0) / judged if judged else 0             # days left at the speed so far
        x["coverage"] = round(100 * x["given_judged"] / x["target"], 1) if known else None
        x["forecast"] = round(x["coverage"] * (1 + rest), 1) if known else None
        x["end_short"] = max(round(x["target"] - x["given_judged"] * (1 + rest)), 0) if known else None
        x["team_days"] = ceil(x["end_short"] / x["per_team"]) if x["end_short"] else 0
        slow = min(working, key=lambda w: w["given"], default=None)
        x["spare"] = slow if slow and not partial and len(working) > 1 and slow["given"] < SPARE * x["per_team"] else None
        x["late_teams"] = sum(w["visits"] >= start["min_records"] and w["first_given"] > start["latest_start"] for w in working) if start else 0
        for k in ("unreached", "missed_areas"):
            x[k].sort(key=lambda a: (-a[1], a[0]))

        # --- facility rules
        spare = {"spare": x["spare"]["given"], "spare_team": team_label(x["spare"]["worker"])} if x["spare"] else {}
        for area, n in x["idle"]:
            fire("NO_DELIVERIES", code, area, given=totals[area], expected=n, missing=n - totals[area], facility_given=x["by_day"][yesterday] if partial else x["given_today"], **spare)
        if not x["judged"]:
            n = len(x["synced"]) + len(x["waiting"])
            fire("TEAMS_NOT_SYNCED", code, waiting=len(x["waiting"]), teams=n, synced_pct=round(100 * len(x["synced"]) / n) if n else 0, workers=sorted(x["waiting"]))
        p = P.get("COVERAGE_BELOW_PLAN")
        if p and known and judged >= p["from_day"] and x["target"] >= p["min_target"] and x["given_judged"] / x["target"] < plan * p["pace_factor"] - 1e-9:
            not_reached = sum(n for _, n in x["unreached"])
            fire("COVERAGE_BELOW_PLAN", code, given=x["given_judged"], target=x["target"], plan=round(100 * plan), short=round(plan * x["target"]) - x["given_judged"],
                 end_short=x["end_short"], team_days=x["team_days"], per_team=x["per_team"], unreached=not_reached, unreached_n=len(x["unreached"]),
                 unreached_pct=round(100 * not_reached / x["end_short"]) if x["end_short"] else 0,
                 missed=x["missed"], late_teams=x["late_teams"], places=[a for a, _ in x["unreached"]], **spare)
        if x["judged"] and rate(P.get("MISSED_CHILDREN"), x["missed"], x["registered"]):
            fire("MISSED_CHILDREN", code, missed=x["missed"], registered=x["registered"], pct=round(100 * x["missed"] / x["registered"]), places=[a for a, _ in x["missed_areas"]])
        if rate(P.get("REPEAT_DELIVERIES"), x["repeats"], x["children_today"]):
            fire("REPEAT_DELIVERIES", code, repeats=x["repeats"], children=x["children_today"], pct=round(100 * x["repeats"] / x["children_today"]))

        # --- team rules
        for w in x["teams"]:
            p = P.get("MANY_ENTRIES_PER_MINUTE")
            if p and w["burst_minutes"] >= p["min_burst_minutes"]:
                fire_unusual("MANY_ENTRIES_PER_MINUTE", w, code, minutes=w["burst_minutes"], most=w["max_in_minute"], visits=w["visits"], burst_records=w["burst_records"])
            if rate(P.get("OUTSIDE_ASSIGNED_AREA"), w["outside"], w["visits"]):
                fire_unusual("OUTSIDE_ASSIGNED_AREA", w, code, outside=w["outside"], visits=w["visits"], pct=round(100 * w["outside"] / w["visits"]))
            p = P.get("LATE_SYNC")
            if p and w["visits"] >= p["min_records"] and w["lag_hours"] * 3600 > p["max_p50_lag_s"]:
                fire_unusual("LATE_SYNC", w, code, hours=w["lag_hours"], records=w["visits"])
            if start and w["given"] and w["visits"] >= start["min_records"] and w["first_given"] > start["latest_start"]:
                fire_unusual("LATE_FIRST_DELIVERY", w, code, first=w["first_given"], limit=start["latest_start"], visits=w["visits"])

    for code, r in today:
        if rate(P.get("REFUSALS_TODAY"), r["refused"], r["visits"]):
            fire("REFUSALS_TODAY", code, r["area"], refused=r["refused"], visits=r["visits"], pct=round(100 * r["refused"] / r["visits"]))
    # Stores above facility level (LGA, state) are not the facility supervisor's work: only facilities in F are kept.
    for s in f["stock"]:
        code, p, lost = fac_of.get(s["project_id"]), P.get("STOCK_WASTAGE"), s["wasted"] + s["short"]
        if p and code in F and s["moved"] >= p["min_qty"] and lost / s["moved"] > p["max_rate"]:
            fire("STOCK_WASTAGE", code, lost=round(lost), moved=s["moved"], pct=round(100 * lost / s["moved"]), product=s["product"])
    for s in f["stock_count"]:
        code, p, gap = fac_of.get(s["project_id"]), P.get("STOCK_RECON_GAP"), s["counted"] - s["expected"]
        if p and code in F and abs(gap) >= p["min_abs"] and (s["expected"] <= 0 or abs(gap) / s["expected"] > p["max_rate"]):
            fire("STOCK_RECON_GAP", code, gap=abs(gap), counted=s["counted"], expected=s["expected"], product=s["product"])
    F["_run"] = {"day_no": day_no, "judged_day": judged, "partial": partial, "days_left": days_left, "plan": round(100 * plan), "visits_without_facility": unmapped, "expected": expected, "totals": totals}
    return out, F


def checked(x: dict, run: dict, rules: dict, day: str) -> dict:
    """rule -> the last day its check covers for this facility. A rule that is switched off, or a facility whose teams have not synced, was not checked: no problem found says nothing.
    The same for a team that is over the limit but not unusual today: yesterday's problem is not solved then."""
    until = str(date.fromisoformat(day) - timedelta(days=1)) if run["partial"] else day
    return {r["ruleId"]: until if r["ruleId"] in UP_TO_YESTERDAY else day for r in rules["rules"] if r.get("enabled", True) and x["judged"] and r["ruleId"] not in x["not_unusual"]}


def plan_id(plan: dict) -> str:
    """The text is part of the id: when the campaign manager writes a new plan, rejections of the old one do not count against it."""
    return f"{plan['id']}-{hashlib.sha256(plan['planOfAction'].encode()).hexdigest()[:6]}"


def actions(sig: list[dict], F: dict, rules: dict, previous: dict, feedback: Feedback | None = None, shown: dict | None = None) -> list[dict]:
    """First the priority of every problem, then the best plan for it (engine/score.py). One row per facility + rule + place; more than groupAbove places of one rule become one row. A problem of a worker always has its own row.
    previous: (facility, rule, area, worker, product) -> days in a row up to the list before. shown: (facility, rule, plan) -> on how many of the last two days it was proposed."""
    R, run, S = {r["ruleId"]: r for r in rules["rules"]}, F["_run"], rules["penalty"]
    feedback, shown = feedback or Feedback([], S), shown or {}
    groups, everyone = defaultdict(list), len(F) - 1
    for s in sig:
        s["days_in_a_row"] = previous.get((s["facility"], s["rule"], s["area"], s["worker"], s["evidence"].get("product", "")), 0) + 1
        groups[(s["facility"], s["rule"])].append(s)
    seen_in = Counter(rid for _, rid in groups)
    by = defaultdict(list)
    for (code, rid), items in groups.items():
        rule, stake, x = R[rid], STAKE.get(rid), F[code]
        size = lambda s, stake=stake: s["evidence"].get(stake) or 0
        items.sort(key=lambda s: (-size(s), -s["days_in_a_row"], s["area"], s["worker"]))
        for part in ([items] if len(items) > rules.get("groupAbove", 2) and not items[0]["worker"] else [[s] for s in items]):
            n, total, streak = len(part), sum(map(size, part)), max(s["days_in_a_row"] for s in part)
            areas, workers = [s["area"] for s in part if s["area"]], [s["worker"] for s in part if s["worker"]]
            areas, workers = list(dict.fromkeys(areas)), list(dict.fromkeys(workers or part[0]["evidence"].get("workers", [])))
            ev = {**part[0]["evidence"], **({stake: total} if stake else {}), "day": run["judged_day"], "days_left": run["days_left"], "days_in_a_row": streak, "today": "so far" if run["partial"] else "today",
                  "coverage": x["coverage"], "forecast": x["forecast"], "n": n, "total": total, "who": _list(workers, team_label)}
            ev["places"] = _list(part[0]["evidence"].get("places") or areas)
            importance, at_least = rule["severity"], next((v["severity"] for v in rule.get("levels", []) if _holds(v["when"], ev)), None)
            note, share = " Counted up to yesterday, because today's records are still arriving." if run["partial"] and rid in UP_TO_YESTERDAY else "", seen_in[rid] / everyone
            if rule.get("lowerWhenTargetMet") and x["target"] and x["given_total"] >= x["target"]:
                importance, at_least = "low", None
            if "lowerWhenCommon" in rule and share > rule["lowerWhenCommon"]:
                importance, at_least, note = "low", None, note + f" Seen in {round(100 * share)}% of facilities today, so it is not only a local problem."
            fits = [v for v in rule.get("plansByCause", []) if _holds(v["when"], ev)] + [{**rule, "id": "standard"}]
            sizes = [score.size(rid, s["evidence"], rule["params"]) for s in part]
            big = min(sum(sizes) if rid == "NO_DELIVERIES" else max(sizes), 2)          # communities without a visit add up, rates do not
            priority = max(score.priority(importance, big, streak, S), S["weights"][at_least] if at_least else 0)      # the severity that the campaign's rule sets for this case is the least it gets
            say = lambda text, e: text.format(**{k: _fmt(v) for k, v in e.items()})
            by[code].append({
                "facility": code, "rule": rid, "severity": score.severity(priority, S), "importance": importance, "at_least": at_least, "areas": areas, "workers": workers, "places": n, "children": total if stake else 0,
                "issue": say(rule.get("groupIssue") or rule["issue"], ev) if n > 1 else say(rule["issue"], ev),
                "detail": "; ".join(say(rule["detail"], {**ev, **s["evidence"]}).rstrip(".") for s in part[:3]) + (f"; and {n - 3} more" if n > 3 else "") + "." + note,
                "priority": priority, "size": round(big, 2),
                "fits": [{"id": plan_id(v), "action": say(v["planOfAction"], ev), "effect": v["effect"], "teamHours": v["teamHours"]} for v in fits],
                "days_in_a_row": streak, "source": "rule", "ai_action": "", "ai_reason": "", "ai_model": "", "prompt_version": "",
                "evidence": [{k: s[k] for k in ("area", "worker", "days_in_a_row", "evidence")} for s in part]})
    order = {r["ruleId"]: i for i, r in enumerate(rules["rules"])}
    for code, group in by.items():
        need = {}
        for r in group:
            k = score.GROUP.get(r["rule"], r["rule"])
            need[k] = max(need.get(k, 0), r["priority"])
        for r in group:
            r["group_priority"] = need[score.GROUP.get(r["rule"], r["rule"])]
            r["plans"] = score.plans(r.pop("fits"), r["group_priority"], r["severity"], r["rule"], code, feedback, shown, S)
            r.update(action=r["plans"][0]["action"], plan_id=r["plans"][0]["id"], penalty=r["plans"][0]["penalty"], score=r["plans"][0]["score"])
        group.sort(key=lambda r: (r["rule"] != "TEAMS_NOT_SYNCED", SEVERITIES.index(r["severity"]), -r["score"], -r["priority"], -r["children"], -r["days_in_a_row"], order[r["rule"]], r["areas"], r["workers"]))
        for i, r in enumerate(group, 1):
            r["rank"] = i
    return [r for group in by.values() for r in group]


def labels(code: str, rows: list[dict], F: dict) -> dict:
    """worker id -> "Team A": the AI never sees a worker id."""
    ids = {w["worker"] for w in F[code]["teams"] + F[code]["silent"]} | set(F[code]["waiting"]) | {w for r in rows for w in r["workers"]}
    return {w: "Team " + (chr(65 + i) if i < 26 else chr(64 + i // 26) + chr(65 + i % 26)) for i, w in enumerate(sorted(ids))}


def fact_sheet(code: str, rows: list[dict], F: dict, day: str, feedback: Feedback | None = None) -> dict:
    """All facts about one facility, for the AI and for the summary. No names, logins or GPS points."""
    past = {rule: feedback.for_ai(rule, code) for rule in [r["rule"] for r in rows if r["severity"] != "low"] + ["AI_SUGGESTION"]} if feedback else {}
    x, run, ward, team = F[code], F["_run"], code.rsplit("_", 1)[0], labels(code, rows, F)
    near = [y["coverage"] for c, y in F.items() if c not in (code, "_run") and c.rsplit("_", 1)[0] == ward and y["coverage"] is not None]

    def hide(text):
        for w, name in team.items():
            text = text.replace(team_label(w), name)
        return text
    warn = [] if x["target"] else ["No target for this facility, so coverage is not known."]
    if run["partial"]:
        warn.append("Today's records are still arriving. Coverage and communities_not_reached are counted up to yesterday." if x["judged"] else
                    f"{len(x['waiting'])} of {len(x['synced']) + len(x['waiting'])} teams have not synced today, so coverage cannot be judged.")
    elif not x["visits_today"]:
        warn.append("No records from this facility today.")
    if x["late_records"]:
        warn.append(f"{x['late_records']} of today's records arrived more than 24 hours late.")
    if x["night"]:
        warn.append(f"{x['night']} of today's records were made between 21:00 and 05:00.")
    return {"facility": code, "day": day, "campaign_day": run["day_no"], "days_left": run["days_left"], "plan_percent": run["plan"], "complete_up_to": "yesterday" if run["partial"] else "today",
            "target": x["target"], "given_total": x["given_judged"], "coverage_percent": x["coverage"], "forecast_percent_at_this_pace": x["forecast"],
            "ward_average_coverage": round(sum(near) / len(near), 1) if near else None, "given_by_day": dict(sorted(x["by_day"].items())),
            ("children_per_team_yesterday" if run["partial"] else "children_per_team_today"): x["per_team"], "extra_team_days_needed": x["team_days"], "visits_today": x["visits_today"], "refused_today": x["refused_today"],
            "not_given_other_reason_today": x["not_given_other_today"], "children_dosed_again_today": x["repeats"],
            "teams_today": [{"team": team[w["worker"]], "children": w["given"], "first_dose": w["first_given"], "community": w["area"],
                             "community_children_so_far": run["totals"][w["area"]], "community_expected": run["expected"].get(w["area"])}
                            for w in sorted(x["teams"], key=lambda w: (-w["given"], w["worker"]))[:12]],
            **({"teams_not_synced_today": sorted(team[w] for w in x["waiting"])[:12]} if run["partial"] else {}),
            "teams_with_no_record_today": sorted(team[w["worker"]] for w in x["silent"])[:12],
            "communities_not_reached": [{"area": a, "expected": n} for a, n in x["unreached"][:6]],
            "registered_not_given": x["missed"], "registered_not_given_by_community": [{"area": a, "children": n} for a, n in x["missed_areas"][:6]],
            "warnings": warn,
            "issues": [{"rank": r["rank"], "rule": r["rule"], "severity": r["severity"], "issue": r["issue"], "detail": hide(r["detail"]),
                        "areas": r["areas"][:10], "teams": [team[w] for w in r["workers"]][:10], "days_in_a_row": r["days_in_a_row"],
                        "priority": r["priority"], "standard_action": hide(r["action"]), **_plan_facts(r, hide)} for r in sorted(rows, key=lambda r: r["rank"])],
            **({"past_feedback": {k: v for k, v in past.items() if v}} if any(past.values()) else {})}


def _plan_facts(r, hide):
    """What the penalty model knows about the standard action, and the other approved plans that fit. Left out when there is nothing to tell."""
    p, others = r["plans"][0], r["plans"][1:3]
    return {"suitability": p["suitability"], **({"proposed_before": True} if p["repeat"] else {}), **({"warning": p["leftOut"]} if p["leftOut"] else {}),
            **({"other_plans": [{"action": hide(v["action"]), **({"left_out": v["leftOut"]} if v["leftOut"] else {})} for v in others]} if others else {})}


def summary(sheet: dict, rows: list[dict]) -> str:
    """Opening lines of the evening meeting when there is no AI text."""
    s, partial = sheet, sheet["complete_up_to"] == "yesterday"
    if partial and s["coverage_percent"] is None and s["target"]:
        text = f"{s['given_total']:,} children reached up to yesterday, but not all teams have synced, so coverage cannot be judged yet." if s["campaign_day"] > 1 else "First day: the records are still arriving."
    else:
        text = _standing(s, partial)
    if s["target"] and s["days_left"] and s["forecast_percent_at_this_pace"] is not None:
        text += f" At this pace it will end near {s['forecast_percent_at_this_pace']}%."
    top = min((r for r in rows if r["severity"] != "low"), key=lambda r: r["rank"], default=None)
    return text + (f" First step{'' if top and top['rule'] == 'TEAMS_NOT_SYNCED' else ' for tomorrow'}: {top['action']}" if top else " No important problem found today.")


def _standing(s, partial):
    if partial and s["target"]:
        return f"Up to yesterday {s['given_total']:,} of {s['target']:,} children were reached ({s['coverage_percent']}%), the plan was {s['plan_percent']}%. Today's records are still arriving."
    return (f"{s['given_total']:,} of {s['target']:,} children reached ({s['coverage_percent']}%). The plan for today is {s['plan_percent']}%." if s["target"]
            else f"{s['given_total']:,} children reached so far. This facility has no target in the data.")


def named(text: str, names: dict) -> str:
    """Replace place codes by place names, and team ids by login names, for the reader."""
    return TEAM.sub(lambda m: names.get(m[0]) or m[0], AREA.sub(lambda m: names.get(m[0]) or m[0], text))
