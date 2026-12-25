"""A practice campaign on made-up data, for trying out situations one day at a time.

The tester picks what goes wrong before Day 1 and on each day, starts the next day, and sees what the supervisor
gets. Nothing is read from or written to HCM: the figures are generated here and kept in this service only.
"""
import threading

from . import live as live_mod
from .days import Refused

TOTAL_DAYS, CAPACITY, PEOPLE, TARGET = 5, 460, 5, 1800
_DONE = (366, 361, 364, 360, 368, 362)  # a day with nothing wrong, for a plan of 360 a day
_LAST = ("17:42", "17:50", "17:38", "17:31", "17:48", "17:44")
_WEIGHTS = (0.23, 0.21, 0.2, 0.19, 0.17)


def _team(facts, tid):
    return next(t for t in facts["teams"] if t["id"] == tid)


def _no_sync(f, day, running):
    _team(f, "T6").update(done=0, sync="none", last="yesterday 16:10" if day > 1 else "no data yet", hours_since=16 + 10 * running)


def _late(f, day, running):
    t = _team(f, "T3")
    t.update(done=round(t["planned"] * 0.66), sync="late", last="18:25", late_done=round(t["planned"] * 0.96))


def _behind(f, day, running):
    t = _team(f, "T4")
    t.update(done=round(t["planned"] * 0.52))


def _slow(f, day, running):
    for t in f["teams"]:
        t["done"] = round(t["planned"] * 0.62)


# key: (name, what it sets up, change to the day's facts)
DAY = {
    "no_sync": ("A team sends nothing", "Team 6 has not synced: no records for the day.", _no_sync),
    "late_data": ("A team's data arrives late", "Team 3 synced after the evening run: 66% at the run, 96% with the late data.", _late),
    "far_behind": ("A team is far behind", "Team 4 reached about half of its day.", _behind),
    "all_slow": ("The whole campaign is slow", "Every team reached about 62% of its day, so the campaign will not finish in time.", _slow),
    "missed_children": ("Children missed in a village", "Village 12 (Team 4): 96 children missed out of 310 visited.",
                        lambda f, d, n: f["villages"].append(dict(place="Village 12", team="T4", missed=96, visited=310, days_running=n))),
    "refusals": ("Many refusals in a village", "Village 7 (Team 1): 11 households refused, 14%.",
                 lambda f, d, n: f["refusals"].append(dict(place="Village 7", team="T1", households=11, rate=0.14, places=1))),
    "outside_area": ("Records from outside the area", "Village 9 (Team 4): 26 records by one person, 95 minutes outside the area.",
                     lambda f, d, n: f["outside"].append(dict(place="Village 9", team="T4", records=26, people=1, minutes=95))),
    "stock_gap": ("Stock does not add up", "Sub-centre North: 40 doses not accounted for.",
                  lambda f, d, n: f["stock"].append(dict(place="Sub-centre North", gap=40, share=0.03, days=n))),
    "silent_person": ("One person is silent", "D-21 in Team 5 has sent nothing for 3 days.",
                      lambda f, d, n: f["silent"].append(dict(person="D-21", team="T5", days=max(3, n), maybe_records=120, synced="4 of 5"))),
    "other_team": ("Another team works in the area", "Village 3: 41 records by another team.",
                   lambda f, d, n: f["other_team"].append(dict(place="Village 3", records=41, days_running=n, other_teams=1))),
}

# key: (name, what it sets up, change to the teams as planned)
PLAN = {
    "no_people": ("A team has no people", "Nobody is assigned to Team 6.", lambda t: t["T6"].update(people=0)),
    "short_people": ("A team is short of people", "Team 4 has 4 people where the others have 5.", lambda t: t["T4"].update(people=4)),
    "stock_short": ("Stock covers part of Day 1", "Team 3 was issued 200 doses for a day of 360.", lambda t: t["T3"].update(stock_before=200)),
    "stock_missing": ("No stock issued to a team", "No stock issue is recorded for Team 5.", lambda t: t["T5"].update(stock_before=0)),
    "above_capacity": ("A day plan above what a team can do", f"Team 2 is planned for 480 a day; a team can do about {CAPACITY}.",
                       lambda t: t["T2"].update(target=2400, stock_before=480)),
}


def _keys(keys, known):
    keys = list(dict.fromkeys(keys or []))
    bad = [k for k in keys if k not in known]
    if not isinstance(keys, list) or bad:
        raise Refused(f"Not a known situation: {', '.join(map(str, bad))}.", 400)
    return keys


class Practice:
    def __init__(self):
        self.lock, self.days_obj = threading.RLock(), None
        self.today, self.picked, self.plan_picked = 1, {1: []}, []

    def attach(self, days):
        self.days_obj = days
        self.restart()

    # what the Days object reads
    def days(self):
        return list(range(1, self.today + 1))

    def _teams(self):
        teams = {f"T{i}": dict(id=f"T{i}", name=f"Team {i}", target=TARGET, people=PEOPLE, stock_before=400) for i in range(1, 7)}
        for k in self.plan_picked:
            PLAN[k][2](teams)
        return teams

    def plan_info(self):
        return dict(name="Practice campaign", source="practice", capacity=CAPACITY, days=[dict(day=d, date=None) for d in range(1, TOTAL_DAYS + 1)],
                    teams=list(self._teams().values()))

    def _running(self, day, key):
        n = 0
        while day - n >= 1 and key in self.picked.get(day - n, []):
            n += 1
        return n

    def _facts(self, day):
        with self.lock:
            if day not in self.picked:
                raise KeyError(day)
            teams = []
            for i, t in enumerate(self._teams().values()):
                planned = -(-t["target"] // TOTAL_DAYS)
                teams.append(dict(id=t["id"], name=t["name"], planned=planned, capacity=max(CAPACITY, planned), done=round(_DONE[i] * planned / 360), sync="ok", last=_LAST[i]))
            f = dict(teams=teams, villages=[], refusals=[], outside=[], stock=[], silent=[], other_team=[])
            for k in self.picked[day]:
                DAY[k][2](f, day, self._running(day, k))
            return f

    def day_facts(self, day, include_late=False):
        f = self._facts(day)
        before = 0
        for d in range(1, day):
            before += sum(t.get("late_done", t["done"]) for t in self._facts(d)["teams"])
        f.update(campaign="practice", day=day, total_days=TOTAL_DAYS, today=self.today, source="practice", done_before=before)
        if include_late:
            for t in f["teams"]:
                if t["sync"] == "late":
                    t["done"], t["sync"] = t.pop("late_done"), "ok"
        return f

    def hour_facts(self, day, hour):
        f = self.day_facts(day)
        share = (max(live_mod.DAY_START, min(live_mod.DAY_END, int(hour))) - live_mod.DAY_START) / (live_mod.DAY_END - live_mod.DAY_START)
        for r in f["refusals"]:
            r["households"], r["rate"] = int(r["households"] * share), round(r["rate"] * share, 2)
        for o in f["outside"] + f["other_team"]:
            o["records"] = int(o["records"] * share)
        return f

    def live(self, day, hour=14):
        f = self.day_facts(day)
        quiet, share, teams = {s["person"]: s["days"] for s in f["silent"]}, (hour - live_mod.DAY_START) / (live_mod.DAY_END - live_mod.DAY_START), []
        for i, t in enumerate(f["teams"]):
            so_far = 0 if t["sync"] == "none" else round(t["done"] * share)
            people = [dict(code=f"D-{i * 5 + j + 1:02d}", weight=w) for j, w in enumerate(_WEIGHTS)]
            for p in people:
                p["days_silent"] = quiet.get(p["code"], 0)
                p["silent"] = so_far == 0 or p["days_silent"] > 0
            total = sum(p["weight"] for p in people if not p["silent"]) or 1
            for p in people:
                p["so_far"] = 0 if p["silent"] else round(so_far * p["weight"] / total)
                del p["weight"]
            active = [p for p in people if not p["silent"]]
            if active:
                active[0]["so_far"] += so_far - sum(p["so_far"] for p in people)
            teams.append(dict(id=t["id"], name=t["name"], planned=t["planned"], capacity=t["capacity"], so_far=so_far,
                              last=t["last"] if so_far == 0 else f"13:{40 + i * 2}", silent=so_far == 0, people=people))
        return live_mod._frame(day, hour, source="practice", total_days=TOTAL_DAYS, done_before=f["done_before"], teams=live_mod.hide_small(teams))

    # what the tester does
    def _limit(self):
        ext = self.days_obj.store.extensions()
        return max([TOTAL_DAYS] + [e["total_days"] for e in ext])

    def view(self):
        with self.lock:
            days = []
            for d in self.days():
                v = self.days_obj.view(d)
                days.append(dict(day=d, today=d == self.today, picked=[dict(key=k, name=DAY[k][0]) for k in self.picked[d]], run=v["run"]["number"],
                                 risks=[dict(name=r["name"], place=r["place"], severity=r["severity"], what=r["what"]) for r in v["recommendations"] if not r.get("own")]))
            plan = self.days_obj.plan()
            return dict(today=self.today, total_days=self._limit(), can_start_next=self.today < self._limit(), days=days,
                        plan=dict(picked=self.plan_picked, ready=plan["ready"], uncertain=plan["uncertain"], not_ready=plan["not_ready"],
                                  points=[dict(name=p.get("name", "All teams"), level=p["level"], text=p["text"]) for p in plan["shared"] + plan["points"]]),
                        day_situations=[dict(key=k, name=v[0], about=v[1]) for k, v in DAY.items()],
                        plan_situations=[dict(key=k, name=v[0], about=v[1]) for k, v in PLAN.items()])

    def set_plan(self, keys):
        with self.lock:
            if self.today > 1:
                raise Refused("The plan before Day 1 is set before Day 2 starts. Start the practice campaign again to change it.")
            self.plan_picked = _keys(keys, PLAN)
            self.days_obj.store.reset(1)  # the day plan of a team may have changed
            return self.view()

    def set_today(self, keys):
        with self.lock:
            self.picked[self.today] = _keys(keys, DAY)
            self.days_obj.store.reset(self.today)
            return self.view()

    def next_day(self, keys):
        with self.lock:
            if self.today >= self._limit():
                raise Refused(f"Day {self.today} is the last day. Extend the campaign on the supervisor screen, or start again.")
            keys = _keys(keys, DAY)
            self.days_obj.view(self.today)  # the day that ends keeps its run
            self.today += 1
            self.picked[self.today] = keys
            self.days_obj.today = self.today
            return self.view()

    def restart(self):
        with self.lock:
            for d in range(0, 30):  # Day 0 too: the plan confirmed from the preparation
                self.days_obj.store.reset(d)
            self.today, self.picked, self.plan_picked = 1, {1: []}, []
            self.days_obj.today = 1
            return self.view()
