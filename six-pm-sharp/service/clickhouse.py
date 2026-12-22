"""Read layer on the shared HCM analytics database (ClickHouse). Read-only, aggregates only.

One query per need. Every query is limited to one campaign, one supervisor's area and the days of one
cycle, and returns one row per sub-area (or per person, as a short code computed in the database, so
no name leaves it). The result has the same shape as sample.day_facts, so the rules do not change.

What the data does not hold for this slice, and so stays empty here: refusals, work outside the
assigned area, and another supervisor's team working in the area.
"""
import base64
import json
import math
import urllib.parse
import urllib.request
from datetime import date, timedelta

AREA = "level_four_code"       # a "team" is one sub-area under the supervisor's area
NODE = "level_three_code"      # the supervisor's area
SCOPE = f"tenant_id = {{tenant:String}} AND campaign_number = {{campaign:String}} AND {NODE} = {{node:String}}"
FIELD_ROLES = "('DISTRIBUTOR', 'COMMUNITY_DISTRIBUTOR')"

Q_TARGETS = f"""SELECT {AREA} AS area, sum(target_population) AS target FROM dm_targets_base
WHERE {SCOPE} AND target_type = {{target_type:String}} AND node_level = 4 GROUP BY area ORDER BY area"""

Q_PROGRESS = f"""SELECT {AREA} AS area, toString(event_date) AS day, sum(children_vaccinated) AS done FROM dm_campaign_daily_progress
WHERE {SCOPE} AND node_level = 4 AND event_date BETWEEN {{start:Date}} AND {{day:Date}} GROUP BY area, day"""

Q_SYNC = f"""SELECT {AREA} AS area, sum(records) AS total, sumIf(records, toDate(synced_hour) > task_dates) AS late,  -- an alias named like its column breaks sumIf
toString(max(synced_hour)) AS last FROM dm_cdd_sync_hourly
WHERE {SCOPE} AND task_dates = {{day:Date}} AND role IN {FIELD_ROLES} GROUP BY area"""

Q_SILENT = f"""SELECT {AREA} AS area, lower(hex(cityHash64(user_name) % 65536)) AS person, toString(max(task_dates)) AS last_day,
intDiv(sum(records), uniqExact(task_dates)) AS per_day FROM dm_cdd_sync_hourly
WHERE {SCOPE} AND task_dates BETWEEN {{start:Date}} AND {{day:Date}} AND role IN {FIELD_ROLES}
GROUP BY area, person HAVING max(task_dates) < {{day:Date}}"""

Q_PEOPLE = f"""SELECT {AREA} AS area, uniqExact(user_name) AS people, uniqExactIf(user_name, task_dates = {{day:Date}}) AS today
FROM dm_cdd_sync_hourly WHERE {SCOPE} AND task_dates BETWEEN {{start:Date}} AND {{day:Date}} AND role IN {FIELD_ROLES} GROUP BY area"""

Q_MISSED = f"""SELECT {AREA} AS area, sum(children_missed_on_day) AS missed, sum(children_reached_on_day) AS reached
FROM dm_missed_children_daily_by_node WHERE {SCOPE} AND node_level = 4 AND event_date = {{day:Date}} GROUP BY area HAVING missed > 0"""

Q_STOCK = f"""SELECT count() AS counts, sum(abs(physical_count - calculated_count)) AS gap, sum(calculated_count) AS expected
FROM dm_stock_reconciliation WHERE {SCOPE} AND toDate(reconciled_at) BETWEEN {{start:Date}} AND {{day:Date}}"""


class ReadError(Exception):
    pass


def http_query(settings):
    """Returns query(sql, params) -> list of rows, over HTTPS with the read-only login from the environment."""
    auth = base64.b64encode(f"{settings.clickhouse_user}:{settings.clickhouse_password}".encode()).decode()

    def query(sql, params):
        args = {"database": settings.clickhouse_database, **{f"param_{k}": str(v) for k, v in params.items()}}
        url = f"https://{settings.clickhouse_host}:{settings.clickhouse_port}/?{urllib.parse.urlencode(args)}"
        req = urllib.request.Request(url, data=(sql + " FORMAT JSON").encode(), headers={"Authorization": "Basic " + auth})  # noqa: S310 - https only
        try:
            with urllib.request.urlopen(req, timeout=30) as r:  # noqa: S310
                return json.loads(r.read())["data"]
        except Exception as e:  # the message may carry the query; never the password
            raise ReadError(f"The shared database did not answer: {type(e).__name__}") from None

    return query


class Reader:
    """Day facts for one supervisor's area in one cycle of one campaign."""

    def __init__(self, settings, query=None):
        self.s = settings
        self.query = query or http_query(settings)
        self.today = settings.today_day
        self.base = dict(tenant=settings.tenant, campaign=settings.campaign_number, node=settings.supervisor_node)

    def days(self):
        return list(range(1, self.today + 1))

    def _date(self, day):
        return self.s.cycle_start + timedelta(days=day - 1)

    def day_facts(self, day, include_late=False):
        if day not in self.days():
            raise KeyError(day)
        p = dict(self.base, start=self.s.cycle_start.isoformat(), day=self._date(day).isoformat())
        today = p["day"]
        targets = self.query(Q_TARGETS, dict(self.base, target_type=self.s.target_type))
        if not targets:
            raise ReadError("No targets found for this campaign and area.")
        done = {}
        for r in self.query(Q_PROGRESS, p):
            done.setdefault(r["area"], {})[r["day"]] = int(r["done"])
        sync = {r["area"]: r for r in self.query(Q_SYNC, p)}
        people = {r["area"]: r for r in self.query(Q_PEOPLE, p)}
        names = {r["area"]: f"Area {i}" for i, r in enumerate(targets, 1)}
        ids = {r["area"]: f"A{i}" for i, r in enumerate(targets, 1)}

        teams, done_before = [], 0
        for r in targets:
            a = r["area"]
            planned = math.ceil(int(r["target"]) / self.s.cycle_days)
            got = done.get(a, {}).get(today, 0)
            done_before += sum(v for d, v in done.get(a, {}).items() if d < today)
            s = sync.get(a)
            records, late = (int(s["total"]), int(s["late"])) if s else (0, 0)
            team = dict(id=ids[a], name=names[a], planned=planned, capacity=round(planned * self.s.capacity_factor),
                        done=got, sync="ok", last=s["last"][11:16] if s else "no data")
            if got == 0 and records == 0:
                team.update(sync="none", hours_since="over 24")
            elif late and not include_late:
                # Work that arrived after the day ended is left out of the first run, in proportion to the late records.
                team.update(sync="late", late_done=got, done=round(got * (records - late) / records))
            teams.append(team)

        silent = []
        for r in self.query(Q_SILENT, p):
            gap = (date.fromisoformat(today) - date.fromisoformat(r["last_day"])).days
            who = people.get(r["area"], {})
            silent.append(dict(person="P-" + r["person"], team=ids[r["area"]], days=gap, maybe_records=int(r["per_day"]) * gap,
                               synced=f"{who.get('today', 0)} of {who.get('people', 0)}"))
        villages = [dict(place=names[r["area"]], team=ids[r["area"]], missed=int(r["missed"]), visited=int(r["missed"]) + int(r["reached"]), days_running=1)
                    for r in self.query(Q_MISSED, p) if r["area"] in ids]
        st = self.query(Q_STOCK, p)
        stock = []
        if st and int(st[0]["counts"]) and int(st[0]["expected"]):
            stock.append(dict(place="Facilities in this area", gap=int(st[0]["gap"]), share=int(st[0]["gap"]) / int(st[0]["expected"]), days=day))

        return dict(campaign=self.s.campaign_number, day=day, total_days=self.s.cycle_days, today=self.today, source="clickhouse",
                    done_before=done_before, teams=teams, villages=villages, silent=silent, stock=stock,
                    refusals=[], outside=[], other_team=[])
