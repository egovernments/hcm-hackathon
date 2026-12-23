"""Sample day facts, used when no database login is set. Made-up figures, not campaign data.

The read layer (W1-04) will return the same shape from ClickHouse aggregates.
"""
import copy

TODAY = 2


def _TEAM(i, done, sync="ok", last="17:40", **kw):
    return dict(id=f"T{i}", name=f"Team {i}", planned=360, capacity=460, done=done, sync=sync, last=last, **kw)



_DAYS = {
    1: dict(
        done_before=0,
        teams=[_TEAM(1, 262), _TEAM(2, 248, last="17:46"), _TEAM(3, 236, last="17:38"),
               _TEAM(4, 198, last="17:29"), _TEAM(5, 215, last="17:51"), _TEAM(6, 202, last="16:10")],
        villages=[dict(place="Village 12", team="T4", missed=84, visited=300, days_running=1)],
        refusals=[dict(place="All villages", team="T1", households=4, rate=0.01, places=3)],
        outcomes=dict(delivered=1361, refused=4, closed=37, visited=12, ineligible=9, other=0),
        outside=[], stock=[], silent=[],
        other_team=[dict(place="Village 3", records=18, days_running=1, other_teams=1)],
    ),
    2: dict(
        done_before=1361,
        teams=[_TEAM(1, 372, last="17:42"), _TEAM(2, 353, last="17:50"),
               _TEAM(3, 298, "late", "18:25", late_done=344), _TEAM(4, 187, last="17:31"),
               _TEAM(5, 281, last="17:48"), _TEAM(6, 0, "none", "yesterday 16:10", hours_since=26)],
        villages=[dict(place="Village 12", team="T4", missed=96, visited=310, days_running=2)],
        refusals=[dict(place="Village 7", team="T1", households=11, rate=0.14, places=1)],
        outcomes=dict(delivered=1491, refused=11, closed=52, visited=18, ineligible=6, other=0),
        outside=[dict(place="Village 9", team="T4", records=26, people=1, minutes=95)],
        stock=[dict(place="Sub-centre North", gap=40, share=0.03, days=1)],
        silent=[dict(person="D-21", team="T5", days=3, maybe_records=120, synced="4 of 5")],
        other_team=[dict(place="Village 3", records=41, days_running=2, other_teams=1)],
    ),
}


def days():
    return sorted(_DAYS)


def day_facts(day: int, include_late: bool = False) -> dict:
    """Facts for one day. With include_late, data that arrived after the first run is counted."""
    if day not in _DAYS:
        raise KeyError(day)
    facts = copy.deepcopy(_DAYS[day])
    facts.update(campaign="sample-smc", day=day, total_days=5, today=TODAY, source="sample")
    if include_late:
        for t in facts["teams"]:
            if t["sync"] == "late":
                t["done"], t["sync"] = t.pop("late_done"), "ok"
    return facts


def plan_info() -> dict:
    """The sample campaign before Day 1. Made up: one team has no people yet, one is short of people, two are short of stock."""
    people, stock = dict(T1=5, T2=5, T3=5, T4=4, T5=5, T6=0), dict(T1=400, T2=400, T3=200, T4=400, T5=0, T6=400)
    teams = [dict(id=t["id"], name=t["name"], target=t["planned"] * 5, people=people[t["id"]], stock_before=stock[t["id"]]) for t in _DAYS[1]["teams"]]
    return dict(name="Sample campaign", source="sample", capacity=460, days=[dict(day=d, date=None) for d in range(1, 6)], teams=teams)
