"""The read layer (W1-04): one day's facts for one supervisor, from the shared HCM database. Aggregates only.

Every query is read-only, is limited to the campaign's team projects and days, and returns counts.
Worker logins never leave this module: a person is shown by a code made from a one-way hash.
The facts have the same shape as sample.day_facts, so the rules, the plan and the store do not change.
"""
import hashlib
from datetime import date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
DELIVERED, REFUSED = "ADMINISTRATION_SUCCESS", "BENEFICIARY_REFUSED"


def outcome_of(status):
    """Which of the six outcomes a task status belongs to. The names for a closed house are assumed: the data has none yet."""
    s = str(status or "").upper()
    if s == DELIVERED:
        return "delivered"
    if s == REFUSED:
        return "refused"
    if "CLOSED" in s or "ABSENT" in s or "NOT_HOME" in s:
        return "closed"
    return dict(VISITED="visited", INELIGIBLE="ineligible").get(s, "other")


# One record is counted once: a record sent twice keeps its client reference id, so that is what is counted.
# A record with no client reference id is counted by its own id, so it is not lost.
_ONE = "count(DISTINCT COALESCE(clientreferenceid, id)::text)"
_ONE_T = "count(DISTINCT COALESCE(t.clientreferenceid, t.id)::text)"
# A record has no area when it has no address, or its address has no locality code.
_PLACE = "NULLIF(btrim(a.localitycode::text), '')"
NO_AREA = "area not recorded"
_EVENT_DATE = "(to_timestamp(clientcreatedtime / 1000.0) AT TIME ZONE 'Asia/Kolkata')::date::text"

# One query per need. {s} is the state schema from the campaign file, checked there to be letters and digits only.
QUERIES = dict(
    # Need: daily progress and sync timing. Per team and day: delivered, and how much had reached the server by the run.
    team_days=f"""
        SELECT projectid::text, {_EVENT_DATE} AS d,
               {_ONE} FILTER (WHERE status = '{DELIVERED}') AS delivered,
               {_ONE} FILTER (WHERE status = '{DELIVERED}' AND createdtime <= :cut) AS delivered_in,
               {_ONE} FILTER (WHERE createdtime <= :cut) AS received_in,
               max(createdtime) FILTER (WHERE createdtime <= :cut) AS last_in
        FROM {{s}}.project_task
        WHERE projectid::text = ANY(:ids) AND NOT COALESCE(isdeleted, false) AND clientcreatedtime >= :from_ms AND clientcreatedtime < :to_ms
        GROUP BY 1, 2""",  # noqa: S608 - no user input: fixed text and a checked schema name
    # Need: a person with no data. Per team, login and day: records that had reached the server by the run.
    worker_days=f"""
        SELECT projectid::text, createdby::text, {_EVENT_DATE} AS d, {_ONE} FILTER (WHERE createdtime <= :cut) AS received_in
        FROM {{s}}.project_task
        WHERE projectid::text = ANY(:ids) AND NOT COALESCE(isdeleted, false) AND clientcreatedtime >= :from_ms AND clientcreatedtime < :to_ms
        GROUP BY 1, 2, 3""",  # noqa: S608
    # Need: refusals. Per team and locality for the day: refused and all records.
    refusals=f"""
        SELECT t.projectid::text, COALESCE({_PLACE}, '?') AS place,
               {_ONE_T} FILTER (WHERE t.status = '{REFUSED}') AS refused, {_ONE_T} AS records
        FROM {{s}}.project_task t LEFT JOIN {{s}}.address a ON a.id::text = t.addressid::text
        WHERE t.projectid::text = ANY(:ids) AND NOT COALESCE(t.isdeleted, false)
          AND t.clientcreatedtime >= :day_ms AND t.clientcreatedtime < :to_ms AND t.createdtime <= :cut
        GROUP BY 1, 2 HAVING {_ONE_T} FILTER (WHERE t.status = '{REFUSED}') > 0""",  # noqa: S608
    # Need: what happened at each visit. Records of the day by status, as the run saw them.
    outcomes=f"""
        SELECT status::text, {_ONE}
        FROM {{s}}.project_task
        WHERE projectid::text = ANY(:ids) AND NOT COALESCE(isdeleted, false)
          AND clientcreatedtime >= :day_ms AND clientcreatedtime < :to_ms AND createdtime <= :cut
        GROUP BY 1""",  # noqa: S608
    # Need: records with no area. They stay in the team's figures; the day view says how many there are.
    no_area=f"""
        SELECT {_ONE_T}
        FROM {{s}}.project_task t LEFT JOIN {{s}}.address a ON a.id::text = t.addressid::text
        WHERE t.projectid::text = ANY(:ids) AND NOT COALESCE(t.isdeleted, false)
          AND t.clientcreatedtime >= :day_ms AND t.clientcreatedtime < :to_ms AND t.createdtime <= :cut
          AND {_PLACE} IS NULL""",  # noqa: S608
    # Need: stock. Reconciliations up to the day whose physical count differs from the calculated one.
    stock="""
        SELECT boundary_code, sum(abs(discrepancy)) AS gap, sum(calculated_count) AS calculated, count(DISTINCT event_date) AS days
        FROM marts.stock_reconciliation
        WHERE tenant = :tenant AND project_id = ANY(:ids) AND event_date <= CAST(:day AS date) AND discrepancy <> 0
        GROUP BY 1""",
    # Need: work outside the assigned area. Per team and locality for the day.
    outside="""
        SELECT project_id, locality_code, count(DISTINCT task_id) AS records, count(DISTINCT worker_id) AS people,
               round(extract(epoch FROM max(event_ts) - min(event_ts)) / 60) AS minutes
        FROM marts.outside_assigned_area
        WHERE tenant = :tenant AND project_id = ANY(:ids) AND event_date = CAST(:day AS date)
        GROUP BY 1, 2""",
)
NOT_READ = dict(
    villages="Missed children: no figures have been received for this campaign yet.",
    other_team="Another team working here: not checked yet.",
)


def _ms(d, hour=0, minute=0):
    return int(datetime(d.year, d.month, d.day, hour, minute, tzinfo=IST).timestamp() * 1000)


def _clock(ms):
    return datetime.fromtimestamp(ms / 1000, IST)


def person_code(campaign_id, login):
    """A stable code for a person that cannot be turned back into the login."""
    return "D-" + hashlib.sha256(f"{campaign_id}:{login}".encode()).hexdigest()[:4].upper()


class ReadLayer:
    """run(sql, params) -> rows. Any runner will do, so the mapping is tested without a database."""

    def __init__(self, campaign, run, capacity=460, now=None):
        self.c, self.run, self.capacity, self.now = campaign, run, capacity, now or (lambda: datetime.now(IST))
        self.dates = {d["day"]: date.fromisoformat(d["date"]) for d in campaign["days"]}
        self.by_project = {t["project_id"]: t for t in campaign["teams"]}
        hour, minute = (int(x) for x in campaign.get("run_at", "18:00").split(":"))
        self.run_at = (hour, minute)

    def days(self):
        return sorted(self.dates)

    def _q(self, name, **params):
        return self.run(QUERIES[name].format(s=self.c["tenant"]), params)

    def day_facts(self, day, include_late=False, as_of_hour=None):
        """Facts for one campaign day as the run saw them. With include_late, everything that has arrived since is counted.

        With as_of_hour, the day as it stood at that hour: used by the hourly check. Stock and out-of-area figures
        come from daily views and are not cut to the hour.
        """
        if day not in self.dates:
            raise KeyError(day)
        d, first = self.dates[day], self.dates[1]
        run_ms = _ms(d, *self.run_at) if as_of_hour is None else _ms(d, as_of_hour)
        cut = int(self.now().timestamp() * 1000) if include_late else run_ms
        ids = sorted(self.by_project)
        span = dict(ids=ids, cut=cut, from_ms=_ms(first), to_ms=_ms(d + timedelta(days=1)))
        iso = d.isoformat()

        rows = {(p, dd): (int(dl), int(dl_in), int(rc_in), last) for p, dd, dl, dl_in, rc_in, last in self._q("team_days", **span)}
        teams, done_before = [], 0
        for pid, t in sorted(self.by_project.items(), key=lambda kv: kv[1]["id"]):
            delivered, delivered_in, received_in, _ = rows.get((pid, iso), (0, 0, 0, None))
            lasts = [r[3] for (p, _), r in rows.items() if p == pid and r[3]]
            done_before += sum(r[1] for (p, dd), r in rows.items() if p == pid and dd < iso)
            team = dict(id=t["id"], name=t["name"], planned=-(-t["target"] // len(self.dates)), capacity=self.capacity, done=delivered_in)
            if received_in == 0:
                team.update(sync="none", last=_last(max(lasts), d) if lasts else "no data yet")
                if lasts:
                    team["hours_since"] = round((run_ms - max(lasts)) / 3600000)
            elif not include_late and delivered > delivered_in:
                team.update(sync="late", last=_last(max(lasts), d), late_done=delivered)
            else:
                team.update(sync="ok", last=_last(max(lasts), d))
            teams.append(team)

        return dict(
            campaign=self.c.get("campaign_name", self.c["campaign_id"]), day=day, total_days=len(self.dates), source="postgres",
            done_before=done_before, teams=teams,
            villages=[], other_team=[], not_read=sorted(NOT_READ.values()) + self._no_area(span, d),
            refusals=self._refusals(span, d), outcomes=self._outcomes(span, d), stock=self._stock(ids, iso), outside=self._outside(ids, iso),
            silent=self._silent(span, day))

    def _outcomes(self, span, d):
        """The day's records by what happened at the visit. A status that is not known here is counted under `other`."""
        out = dict(delivered=0, refused=0, closed=0, visited=0, ineligible=0, other=0)
        for status, n in self._q("outcomes", ids=span["ids"], cut=span["cut"], day_ms=_ms(d), to_ms=span["to_ms"]):
            out[outcome_of(status)] += int(n)
        return out

    def _no_area(self, span, d):
        """A plain sentence when some of the day's records have no area. They are kept in the team's figures."""
        rows = self._q("no_area", ids=span["ids"], cut=span["cut"], day_ms=_ms(d), to_ms=span["to_ms"])
        n = int(rows[0][0] or 0) if rows else 0
        if not n:
            return []
        return [f"{n} record{' has' if n == 1 else 's have'} no area and {'is' if n == 1 else 'are'} counted for the team only."]

    def _refusals(self, span, d):
        rows = self._q("refusals", ids=span["ids"], cut=span["cut"], day_ms=_ms(d), to_ms=span["to_ms"])
        return [dict(place=NO_AREA if place == "?" else place, team=self.by_project[p]["id"], households=int(refused), rate=round(int(refused) / int(n), 2), places=1)
                for p, place, refused, n in sorted(rows) if int(n)]

    def _stock(self, ids, iso):
        return [dict(place=f"Facility {code}", gap=int(gap), share=round(int(gap) / int(calc), 2) if calc else 1.0, days=int(days))
                for code, gap, calc, days in sorted(self._q("stock", tenant=self.c["tenant"], ids=ids, day=iso))]

    def _outside(self, ids, iso):
        return [dict(place=place, team=self.by_project[p]["id"], records=int(n), people=int(people), minutes=int(minutes or 0))
                for p, place, n, people, minutes in sorted(self._q("outside", tenant=self.c["tenant"], ids=ids, day=iso))]

    def _silent(self, span, day):
        """People who recorded on an earlier campaign day and have sent nothing for the latest days, up to this one."""
        seen = {}
        for p, login, dd, n in self._q("worker_days", **span):
            if int(n):
                seen.setdefault((p, login), {})[dd] = int(n)
        order = [self.dates[k].isoformat() for k in self.days() if k <= day]
        today = order[-1]
        out = []
        for pid, t in self.by_project.items():
            people = {login: days for (p, login), days in seen.items() if p == pid}
            active_today = sum(1 for days in people.values() if today in days)
            for login, days in people.items():
                quiet = 0
                for dd in reversed(order):
                    if dd in days:
                        break
                    quiet += 1
                if quiet and quiet < len(order):
                    usual = sum(days.values()) / len(days)
                    out.append(dict(person=person_code(self.c["campaign_id"], login), team=t["id"], days=quiet,
                                    maybe_records=round(usual * quiet), synced=f"{active_today} of {len(people)}"))
        return sorted(out, key=lambda x: (x["team"], x["person"]))


def _last(ms, d):
    at = _clock(ms)
    if at.date() == d:
        return at.strftime("%H:%M")
    return ("yesterday " if at.date() == d - timedelta(days=1) else at.strftime("%d %b ")) + at.strftime("%H:%M")
