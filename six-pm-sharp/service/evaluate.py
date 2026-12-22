"""Evaluate the rules on one day's facts. Pure functions: same facts in, same recommendations out."""
import math


def _rec(rule, place, what, evidence, actions, key=None):
    return dict(
        key=f"{rule['id']}:{key or place}", rule_id=rule["id"], rule_version=rule["version"], name=rule["name"],
        severity=rule["severity"], place=place, what=what,
        evidence=[dict(value=str(v), label=label) for v, label in zip(evidence, rule["evidence"], strict=True)],
        risk=rule["risk"], actions=actions)


def _acts(rule, effects=None):
    """The rule's actions, each with its concrete effect on targets or capacity for this finding."""
    effects = effects or {}
    out = []
    for i, a in enumerate(rule["actions"]):
        b = dict(a)
        b.update(effects.get(i, {}))
        out.append(b)
    return out


def _team_name(facts, tid):
    return next(t["name"] for t in facts["teams"] if t["id"] == tid)


def _best_other(facts, tid):
    """The synced team with the most done today, other than tid: the one most able to take work."""
    others = [t for t in facts["teams"] if t["id"] != tid and t["sync"] != "none"]
    return max(others, key=lambda t: t["done"])["id"] if others else None


def nothing_received(rule, th, facts):
    for t in facts["teams"]:
        if t["sync"] == "none" and t["planned"] >= th["min_planned"]:
            others = [o["id"] for o in facts["teams"] if o["id"] != t["id"]]
            share = {o: t["planned"] // len(others) for o in others} if others else {}
            yield _rec(rule, t["name"], f"{t['name']} had {t['planned']} children planned today and no records have arrived.",
                       [0, t["planned"], f"{t.get('hours_since', '?')} h"],
                       _acts(rule, {0: dict(team=t["id"]), 2: dict(fx={t["id"]: -t["planned"], **share}, team=t["id"])}), key=t["id"])


def missed_children(rule, th, facts):
    for v in facts["villages"]:
        share = v["missed"] / v["visited"] if v["visited"] else 0
        if v["missed"] >= th["min_missed"] and share >= th["missed_share"]:
            other = _best_other(facts, v["team"])
            yield _rec(rule, v["place"], f"{v['missed']} children were missed in {v['place']} today, {round(share * 100)}% of those visited.",
                       [v["missed"], f"{round(share * 100)}%", v["days_running"]],
                       _acts(rule, {0: dict(fx={v["team"]: v["missed"]}, team=v["team"]),
                                    1: dict(fx={other: v["missed"]}, team=other) if other else {}}))


def coverage_below_plan(rule, th, facts):
    for t in facts["teams"]:
        if t["sync"] == "none":
            continue
        gap = t["planned"] - t["done"]
        tomorrow = t["planned"] + gap
        if gap > th["buffer"] * t["planned"] and tomorrow > th["capacity_per_team"]:
            over, best = tomorrow - th["capacity_per_team"], _best_other(facts, t["id"])
            yield _rec(rule, t["name"], f"{t['name']} reached {t['done']} of {t['planned']} today.",
                       [f"{round(t['done'] / t['planned'] * 100)}%", gap, tomorrow],
                       _acts(rule, {0: dict(fx={t["id"]: -over, best: over}, team=best) if best else {},
                                    1: dict(cap={t["id"]: 90}, team=t["id"])}), key=t["id"])


def outside_assigned_area(rule, th, facts):
    for o in facts["outside"]:
        if o["records"] >= th["min_records"]:
            yield _rec(rule, o["place"], f"{o['records']} records by {_team_name(facts, o['team'])} fall in {o['place']}, which is not on its list.",
                       [o["records"], o["people"], o["minutes"]], _acts(rule, {0: dict(team=o["team"])}))


def refusals(rule, th, facts):
    for r in facts["refusals"]:
        if r["households"] >= th["min_households"] and r["rate"] >= th["refusal_rate"]:
            yield _rec(rule, r["place"], f"{r['households']} households refused in {r['place']}.",
                       [r["households"], f"{round(r['rate'] * 100)}%", r["places"]], _acts(rule, {0: dict(team=r["team"])}))


def stock_count_gap(rule, th, facts):
    for s in facts["stock"]:
        if s["share"] >= th["gap_share"]:
            yield _rec(rule, s["place"], f"Issued minus returned differs from doses recorded by {s['gap']} units.",
                       [s["gap"], f"{round(s['share'] * 100)}%", s["days"]], _acts(rule))


def another_team_here(rule, th, facts):
    for o in facts["other_team"]:
        if o["records"] >= th["min_records"]:
            yield _rec(rule, o["place"], f"{o['records']} records in {o['place']} came from another supervisor's team.",
                       [o["records"], o["days_running"], o["other_teams"]], _acts(rule))


def will_not_finish(rule, th, facts):
    planned_day = sum(t["planned"] for t in facts["teams"])
    done = facts["done_before"] + sum(t["done"] for t in facts["teams"])
    pace = done / facts["day"]
    if pace <= 0:
        return
    finish = math.ceil(planned_day * facts["total_days"] / pace)
    if finish - facts["total_days"] >= th["days_late"]:
        yield _rec(rule, "Campaign", f"At the pace so far the work runs to Day {finish}, past the planned end on Day {facts['total_days']}.",
                   [f"{round(done / (planned_day * facts['day']) * 100)}%", f"Day {finish}", f"Day {facts['total_days']}"], _acts(rule))


def person_no_data(rule, th, facts):
    for p in facts["silent"]:
        if p["days"] >= th["days_silent"]:
            yield _rec(rule, f"Distributor {p['person']} · {_team_name(facts, p['team'])}",
                       f"One person on {_team_name(facts, p['team'])} has sent no data for {p['days']} days.",
                       [f"{p['days']} days", f"about {p['maybe_records']}", p["synced"]],
                       _acts(rule, {1: dict(team=p["team"]), 2: dict(team=p["team"])}), key=p["person"])


EVALUATORS = dict(nothing_received=nothing_received, missed_children=missed_children, coverage_below_plan=coverage_below_plan,
                  outside_assigned_area=outside_assigned_area, refusals=refusals, stock_count_gap=stock_count_gap,
                  another_team_here=another_team_here, will_not_finish=will_not_finish, person_no_data=person_no_data)
_ORDER = dict(critical=0, high=1, medium=2)


def evaluate(rules: dict, facts: dict) -> list:
    out = []
    for rule in rules["rules"]:
        fn = EVALUATORS.get(rule["id"])
        if fn:
            out.extend(fn(rule, rule["thresholds"], facts))
    return sorted(out, key=lambda r: (_ORDER[r["severity"]], r["key"]))
