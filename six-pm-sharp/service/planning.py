"""The plan before Day 1: how the campaign is meant to go, what is not ready yet, and a plan that allows for it.

Works on counts only: each team's target, the number of people assigned and the stock issued to it before Day 1.
"""
import math
from statistics import median

SLACK = 0.02  # a gap of less than this share of the day's plan (and less than 5 children) is not raised (assumed)
THIN = 1.10  # a team is short of people when each person has this much more to do than the middle team (assumed)
ORDER = dict(not_ready=0, uncertain=1, ready=2)


def _point(team, kind, level, text, do):
    return dict(team=team["id"], name=team["name"], kind=kind, level=level, text=text, do=do)


def build(info):
    """info: name, type, source, capacity, days [{day, date}], teams [{id, name, target, people, stock_before}].

    stock_before is None when the stock issued before Day 1 could not be read.
    """
    days, n = info["days"], len(info["days"])
    teams = [dict(id=t["id"], name=t["name"], target=t["target"], people=t["people"], per_day=math.ceil(t["target"] / n),
                  stock_before=t.get("stock_before")) for t in info["teams"]]
    loads = [t["per_day"] / t["people"] for t in teams if t["people"]]
    middle = median(loads) if loads else 0
    limit = middle * THIN  # the most one person is planned to do in a day before the team counts as short of people
    points = []
    for t in teams:
        t["per_person"] = round(t["per_day"] / t["people"]) if t["people"] else None
        t["capacity"] = info["capacity"]
        t["can_do"] = min(info["capacity"], math.floor(t["people"] * limit)) if middle else 0
        if t["people"] and 0 < t["per_day"] - t["can_do"] < max(5, SLACK * t["per_day"]):
            t["can_do"] = t["per_day"]  # too close to call: not raised
        mine = []
        if not t["people"]:
            mine.append(_point(t, "people", "not_ready", f"No people are assigned to {t['name']}. Its {t['per_day']} children a day have nobody to reach them.",
                               "Assign people before Day 1, or share its area between the other teams."))
        elif t["per_day"] > t["can_do"]:
            more = math.ceil(t["per_day"] / limit) - t["people"]
            mine.append(_point(t, "people", "uncertain", f"{t['name']} has {t['people']} people for {t['per_day']} children a day: {t['per_person']} for each person, "
                               f"where the middle team has {round(middle)}.",
                               f"Add {more} {'person' if more == 1 else 'people'}, or move {t['per_day'] - t['can_do']} children a day to a team with room."))
        if t["per_day"] > info["capacity"]:
            mine.append(_point(t, "capacity", "uncertain", f"{t['name']} is planned for {t['per_day']} a day, above the {info['capacity']} a team can do in a day.",
                               "Split the area or add a team."))
        if t["stock_before"] is not None and t["stock_before"] < t["per_day"]:
            none = t["stock_before"] == 0
            mine.append(_point(t, "stock", "uncertain",
                               f"No stock issue is recorded for {t['name']} before Day 1. Day 1 needs about {t['per_day']} doses." if none else
                               f"Stock issued to {t['name']} before Day 1 covers {t['stock_before']} of the {t['per_day']} doses Day 1 needs.",
                               "Confirm the issue with the store before Day 1. If it does not come, the team starts late."))
        t["state"] = min((p["level"] for p in mine), key=ORDER.get, default="ready")
        t["points"] = mine
        points += mine
    # A point every team shares is one point about the campaign, not one for each team.
    stock = [p for p in points if p["kind"] == "stock"]
    shared = None
    if teams and len(stock) == len(teams):
        have, need = sum(t["stock_before"] for t in teams), sum(t["per_day"] for t in teams)
        shared = dict(kind="stock", level="uncertain",
                      text="No stock issue is recorded for any team before Day 1." if not have else
                      f"Every team is short of stock: what was issued before Day 1 covers {have} of the {need} doses Day 1 needs.",
                      do="Confirm with the store that every team is issued its Day 1 stock before the start.")
        points = [p for p in points if p["kind"] != "stock"]
        for t in teams:
            t["points"] = [p for p in t["points"] if p["kind"] != "stock"]
            t["state"] = min((p["level"] for p in t["points"]), key=ORDER.get, default="ready")
    _suggest(teams)
    points.sort(key=lambda p: (ORDER[p["level"]], p["team"]))
    per_day = sum(t["per_day"] for t in teams)
    target = sum(t["target"] for t in teams)
    reached, schedule = 0, []
    for d in days:
        reached = min(target, reached + per_day)
        schedule.append(dict(day=d["day"], date=d.get("date"), target=per_day, total=reached, percent=round(100 * reached / target) if target else 0))
    count = lambda state: sum(1 for t in teams if t["state"] == state)  # noqa: E731
    return dict(
        campaign=info["name"], campaign_type=info.get("type", ""), source=info["source"], days=n, first_day=days[0].get("date") if days else None,
        last_day=days[-1].get("date") if days else None, target=target, per_day=per_day, people=sum(t["people"] for t in teams),
        middle_load=round(middle), load_limit=round(limit), capacity=info["capacity"], stock_known=all(t["stock_before"] is not None for t in teams),
        ready=count("ready"), uncertain=count("uncertain"), not_ready=count("not_ready"),
        at_risk=sum(t["per_day"] - t["suggested"] for t in teams if t["suggested"] < t["per_day"]),
        not_placed=sum(t.get("not_placed", 0) for t in teams),
        shared=[shared] if shared else [], points=points, teams=teams, schedule=schedule,
        assumed=[f"A team is short of people when each person has more than {round((THIN - 1) * 100)}% above the middle team's children a day.",
                 f"A team can do about {info['capacity']} children in a day.", "One dose for each child; stock is what was issued to the team before Day 1.",
                 "The target is spread evenly over the days."])


def _suggest(teams):
    """A plan for a day that allows for the open points: what a team cannot do goes to the teams with room, most room first."""
    for t in teams:
        t["suggested"], t["moves"], t["not_placed"] = t["per_day"], [], 0
    room = {t["id"]: t["can_do"] - t["per_day"] for t in teams if t["people"] and t["can_do"] > t["per_day"]}
    by_id = {t["id"]: t for t in teams}
    for t in sorted(teams, key=lambda x: x["per_day"] - x["can_do"], reverse=True):
        over = t["per_day"] - t["can_do"]
        while over > 0 and any(room.values()):
            to = max(room, key=lambda k: (room[k], k))
            n = min(over, room[to])
            room[to] -= n
            over -= n
            t["suggested"] -= n
            by_id[to]["suggested"] += n
            t["moves"].append(dict(to=to, name=by_id[to]["name"], n=n))
            by_id[to]["moves"].append(dict(**{"from": t["id"]}, name=t["name"], n=n))
        t["not_placed"] = max(0, over)
