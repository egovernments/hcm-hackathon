"""Evaluate the rules on one day's facts. Pure functions: same facts in, same recommendations out."""
import math

from .live import SMALL


def _rec(rule, place, what, evidence, actions, key=None, stake=(0, "children")):
    """One recommendation. stake is what is lost if nothing is done: a number and its unit. The list is ranked by it."""
    return dict(
        at_stake=dict(value=max(0, round(stake[0])), unit=stake[1]),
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


def _room(t, buffer):
    """What a team can take on tomorrow on top of its own day. A team that is itself behind today has none."""
    if t["sync"] == "none" or t["planned"] - t["done"] > buffer * t["planned"]:
        return 0
    return max(0, t["capacity"] - t["planned"] - max(0, t["planned"] - t["done"]))


def _receiver(facts, tid, buffer, given):
    """The team with the most room left for tomorrow, other than tid, after what this run has already given it."""
    left = {t["id"]: _room(t, buffer) - given.get(t["id"], 0) for t in facts["teams"] if t["id"] != tid}
    best = max(left, key=left.get, default=None)
    return (best, left[best]) if best and left[best] > 0 else (None, 0)


def nothing_received(rule, th, facts):
    for t in facts["teams"]:
        if t["sync"] == "none" and t["planned"] >= th["min_planned"]:
            others = [o["id"] for o in facts["teams"] if o["id"] != t["id"]]
            share = {o: t["planned"] // len(others) for o in others} if others else {}
            yield _rec(rule, t["name"], f"{t['name']} had {t['planned']} children planned today and no records have arrived.",
                       [0, t["planned"], f"{t.get('hours_since', '?')} h"],
                       _acts(rule, {0: dict(team=t["id"]), 2: dict(fx={t["id"]: -t["planned"], **share}, team=t["id"])}), key=t["id"],
                       stake=(t["planned"], "children not accounted for"))


def missed_children(rule, th, facts):
    for v in facts["villages"]:
        share = v["missed"] / v["visited"] if v["visited"] else 0
        if v["missed"] >= th["min_missed"] and share >= th["missed_share"]:
            other = _best_other(facts, v["team"])
            yield _rec(rule, v["place"], f"{v['missed']} children were missed in {v['place']} today, {round(share * 100)}% of those visited.",
                       [v["missed"], f"{round(share * 100)}%", v["days_running"]],
                       _acts(rule, {0: dict(fx={v["team"]: v["missed"]}, team=v["team"]),
                                    1: dict(fx={other: v["missed"]}, team=other) if other else {}}),
                       stake=(v["missed"], "children missed"))


def coverage_below_plan(rule, th, facts):
    given = {}  # what the move actions of this run already put on each receiving team
    for t in facts["teams"]:
        if t["sync"] == "none":
            continue
        gap = t["planned"] - t["done"]
        tomorrow = t["planned"] + gap
        if gap > th["buffer"] * t["planned"] and tomorrow > t["capacity"]:
            best, room = _receiver(facts, t["id"], th["buffer"], given)
            what, ev = f"{t['name']} reached {t['done']} of {t['planned']} today.", [f"{round(t['done'] / t['planned'] * 100)}%", gap, tomorrow]
            if best:  # move only what the receiving team has room for
                over = min(tomorrow - t["capacity"], room)
                given[best] = given.get(best, 0) + over
                acts = _acts(rule, {0: dict(fx={t["id"]: -over, best: over}, team=best), 1: dict(cap={t["id"]: 90}, team=t["id"])})
                yield _rec(rule, t["name"], what, ev, acts, key=t["id"], stake=(gap, "children short today"))
            else:
                # No team is ahead with room for more: moving work would only move the gap. Offer people and escalation.
                none = dict(rule, actions=rule["actions_when_no_team_has_room"])
                yield _rec(none, t["name"], what + " No other team has room to take part of its work tomorrow.", ev,
                           _acts(none, {0: dict(cap={t["id"]: 90}, team=t["id"])}), key=t["id"], stake=(gap, "children short today"))
        elif t["done"] < th.get("low_share", 0) * t["planned"]:
            # The gap fits into tomorrow, so the plan absorbs it. A team this far under its day is still worth a question.
            low = dict(rule, severity="medium", actions=rule["actions_when_it_fits"],
                       risk="The gap fits into tomorrow, but what caused it may still be there tomorrow.")
            yield _rec(low, t["name"], f"{t['name']} reached {t['done']} of {t['planned']} today. The gap fits into tomorrow; the cause is not known.",
                       [f"{round(t['done'] / t['planned'] * 100)}%", gap, tomorrow],
                       _acts(low, {0: dict(team=t["id"]), 1: dict(cap={t["id"]: 90}, team=t["id"])}), key=t["id"],
                       stake=(gap, "children short today"))


def outside_assigned_area(rule, th, facts):
    for o in facts["outside"]:
        if o["records"] >= th["min_records"]:
            yield _rec(rule, o["place"], f"{o['records']} records by {_team_name(facts, o['team'])} fall in {o['place']}, which is not on its list.",
                       [o["records"], o["people"], o["minutes"]], _acts(rule, {0: dict(team=o["team"])}),
                       stake=(o["records"], "records to check"))


def refusals(rule, th, facts):
    for r in facts["refusals"]:
        if r["households"] >= th["min_households"] and r["rate"] >= th["refusal_rate"]:
            yield _rec(rule, r["place"], f"{r['households']} households refused in {r['place']}.",
                       [r["households"], f"{round(r['rate'] * 100)}%", r["places"]], _acts(rule, {0: dict(team=r["team"])}),
                       stake=(r["households"], "households refusing"))


def stock_count_gap(rule, th, facts):
    for s in facts["stock"]:
        if s["share"] >= th["gap_share"]:
            yield _rec(rule, s["place"], f"Issued minus returned differs from doses recorded by {s['gap']} units.",
                       [s["gap"], f"{round(s['share'] * 100)}%", s["days"]], _acts(rule), stake=(abs(s["gap"]), "doses unexplained"))


def another_team_here(rule, th, facts):
    for o in facts["other_team"]:
        if o["records"] >= th["min_records"]:
            yield _rec(rule, o["place"], f"{o['records']} records in {o['place']} came from another supervisor's team.",
                       [o["records"], o["days_running"], o["other_teams"]], _acts(rule), stake=(o["records"], "records to check"))


def will_not_finish(rule, th, facts):
    planned_day = sum(t["planned"] for t in facts["teams"])
    done = facts["done_before"] + sum(t["done"] for t in facts["teams"])
    pace = done / facts["day"]
    if pace <= 0:
        return
    # After an extension the target stays what was planned at the start; only the days to reach it grow.
    target = facts.get("campaign_target") or planned_day * facts["total_days"]
    finish = math.ceil(target / pace)
    if finish - facts["total_days"] >= th["days_late"]:
        yield _rec(rule, "Campaign", f"At the pace so far the work runs to Day {finish}, past the planned end on Day {facts['total_days']}.",
                   [f"{round(done / (planned_day * facts['day']) * 100)}%", f"Day {finish}", f"Day {facts['total_days']}"], _acts(rule),
                   stake=(max(0, target - pace * facts["total_days"]), "children unreached at the planned end"))


def person_no_data(rule, th, facts):
    for p in facts["silent"]:
        if p["days"] >= th["days_silent"]:
            # The estimate is this person's usual day times the silent days. A usual day under SMALL is a small
            # count for one person, so only its upper limit is sent.
            limit = SMALL * p["days"]
            small = 0 < p["maybe_records"] < limit
            yield _rec(rule, f"Distributor {p['person']} · {_team_name(facts, p['team'])}",
                       f"One person on {_team_name(facts, p['team'])} has sent no data for {p['days']} days.",
                       [f"{p['days']} days", f"fewer than {limit}" if small else f"about {p['maybe_records']}", p["synced"]],
                       _acts(rule, {1: dict(team=p["team"]), 2: dict(team=p["team"])}), key=p["person"],
                       stake=(limit, "children possibly unrecorded, at most") if small else (p["maybe_records"], "children possibly unrecorded"))


EVALUATORS = dict(nothing_received=nothing_received, missed_children=missed_children, coverage_below_plan=coverage_below_plan,
                  outside_assigned_area=outside_assigned_area, refusals=refusals, stock_count_gap=stock_count_gap,
                  another_team_here=another_team_here, will_not_finish=will_not_finish, person_no_data=person_no_data)
_ORDER = dict(critical=0, high=1, medium=2)


def _own_keys(recs):
    """Every card needs its own key. Two findings of one rule in one place (two teams over the threshold in the same
    village) both stay: the later one carries its team in the key, or a number when no team is named."""
    seen, out = set(), []
    for r in recs:
        key = r["key"]
        if key in seen:
            team = next((a["team"] for a in r["actions"] if a.get("team")), None)
            key, n = (f"{r['key']}:{team}" if team else f"{r['key']}:2"), 2
            while key in seen:
                n += 1
                key = f"{r['key']}:{n}"
            r = dict(r, key=key)
        seen.add(key)
        out.append(r)
    return out


def evaluate(rules: dict, facts: dict) -> list:
    out = []
    for rule in rules["rules"]:
        fn = EVALUATORS.get(rule["id"])
        if fn:
            out.extend(fn(rule, rule["thresholds"], facts))
    return rank(_own_keys(out))


def rank(recs: list) -> list:
    """Order the list and number it: most severe first, and within a severity the one with the most at stake first."""
    ordered = sorted(recs, key=lambda r: (_ORDER[r["severity"]], -r["at_stake"]["value"], r["key"]))
    return [dict(r, rank=i) for i, r in enumerate(ordered, 1)]
