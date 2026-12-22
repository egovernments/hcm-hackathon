"""Today so far (W1-11): where each team and person stands part-way through the day. Aggregates only.

Sample data gives made-up figures. On the shared Postgres database one read-only query counts the records
that had reached the server by the 'as of' time. A person is shown by a one-way code, never by login.
"""
from datetime import timedelta

from . import read, sample

DAY_START, DAY_END = 8, 18  # the field day, in hours (assumed)

# Per team, login and campaign day: delivered records that had reached the server by the cut, and the last arrival.
Q_LIVE = f"""
    SELECT projectid::text, createdby::text, {read._EVENT_DATE} AS d,
           count(*) FILTER (WHERE status = '{read.DELIVERED}') AS delivered, max(createdtime) AS last_in
    FROM {{s}}.project_task
    WHERE projectid::text = ANY(:ids) AND NOT COALESCE(isdeleted, false)
      AND clientcreatedtime >= :from_ms AND clientcreatedtime < :cut AND createdtime <= :cut
    GROUP BY 1, 2, 3"""  # noqa: S608 - no user input: fixed text and a schema name checked in the campaign file


def _frame(day, hour, **more):
    passed, length = hour - DAY_START, DAY_END - DAY_START
    return dict(day=day, as_of=f"{hour:02d}:00", day_share=round(passed / length, 2), hours_passed=passed, hours_left=DAY_END - hour, **more)


# ---- sample data: the figures the mock shows ----
_SAMPLE = {
    1: dict(done_before=0, so_far=[160, 150, 140, 120, 130, 115], last=["13:52", "13:47", "13:40", "13:31", "13:49", "13:44"], silent={}),
    2: dict(done_before=1361, so_far=[228, 214, 207, 118, 172, 0], last=["13:52", "13:47", "13:40", "13:31", "13:49", "yesterday 16:10"], silent={"D-21": 3}),
}
_WEIGHTS = (0.23, 0.21, 0.2, 0.19, 0.17)


def sample_live(day, hour=14):
    if day not in _SAMPLE:
        raise KeyError(day)
    s, teams = _SAMPLE[day], []
    for i, base in enumerate(sample.day_facts(day)["teams"]):
        so_far = s["so_far"][i]
        people = [dict(code=f"D-{i * 5 + j + 1:02d}", weight=w) for j, w in enumerate(_WEIGHTS)]
        for p in people:
            p["days_silent"] = s["silent"].get(p["code"], 0)
            p["silent"] = so_far == 0 or p["days_silent"] > 0
        total = sum(p["weight"] for p in people if not p["silent"]) or 1
        for p in people:
            p["so_far"] = 0 if p["silent"] else round(so_far * p.pop("weight") / total)
            p.pop("weight", None)
        active = [p for p in people if not p["silent"]]
        if active:
            active[0]["so_far"] += so_far - sum(p["so_far"] for p in people)
        teams.append(dict(id=base["id"], name=base["name"], planned=base["planned"], capacity=base["capacity"],
                          so_far=so_far, last=s["last"][i], silent=so_far == 0, people=people))
    return _frame(day, hour, source="sample", total_days=5, done_before=s["done_before"], teams=teams)


# ---- the shared Postgres database ----
def postgres_live(layer, day, hour=14):
    """layer is the read layer (read.ReadLayer): its campaign, its days and its query runner are reused."""
    if day not in layer.dates:
        raise KeyError(day)
    d, first = layer.dates[day], layer.dates[1]
    cut, iso = read._ms(d, hour), d.isoformat()
    rows = layer.run(Q_LIVE.format(s=layer.c["tenant"]), dict(ids=sorted(layer.by_project), from_ms=read._ms(first), cut=cut))
    order = [layer.dates[k].isoformat() for k in layer.days() if k <= day]
    teams, done_before = [], 0
    for pid, t in sorted(layer.by_project.items(), key=lambda kv: kv[1]["id"]):
        mine = [(login, dd, int(n), last) for p, login, dd, n, last in rows if p == pid]
        done_before += sum(n for _, dd, n, _ in mine if dd < iso)
        by_person = {}
        for login, dd, n, _ in mine:
            if n:
                by_person.setdefault(login, {})[dd] = n
        people = []
        for login, seen in by_person.items():
            quiet = 0
            for dd in reversed(order):
                if dd in seen:
                    break
                quiet += 1
            people.append(dict(code=read.person_code(layer.c["campaign_id"], login), so_far=seen.get(iso, 0), silent=iso not in seen, days_silent=quiet))
        lasts = [last for _, _, _, last in mine if last]
        so_far = sum(p["so_far"] for p in people)
        teams.append(dict(id=t["id"], name=t["name"], planned=-(-t["target"] // len(layer.dates)), capacity=layer.capacity, so_far=so_far,
                          last=read._last(max(lasts), d) if lasts else "no data yet", silent=so_far == 0,
                          people=sorted(people, key=lambda p: p["code"])))
    return _frame(day, hour, source="postgres", total_days=len(layer.dates), done_before=done_before, teams=teams,
                  counted_to=(d + timedelta(days=0)).isoformat())
