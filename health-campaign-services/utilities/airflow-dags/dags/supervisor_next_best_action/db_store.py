"""The insights engine's store: its results go into the nba tables (recommendation-engine/engine/postgres_tables.sql),
which the app service, Superset and the penalty read.

The engine (health-campaign-services/insights-engine/engine/run.py) takes its store as an argument, so it is used as it is.
  nba.run             one row per run, also a failed one: start, end, meeting time, status, the failures, and in `rules`
                      the rules as used, the result of each one (OK, DISABLED, BLOCKED, FAILED and why) and how records
                      were placed. The next run reads it to catch a rule changed without a new version (nba_reads)
  nba.recommendation  one card per facility and rule, with the carrés (areas) and teams (workers) where the rule fired
  nba.signal          one row per carré or team where a rule fired: the next day counts the days in a row from it
  nba.facility_day    one row per facility, also without any problem: the app and Superset show a day only through it.
                      `checked` names the rules that were really checked, so that the view nba.action_list can tell a
                      solved problem from an unknown one. Facility numbers (facts) are empty for now
All rows of a run go in with one transaction: a run is saved whole or not at all. Insert-only: no UPDATE, no DELETE.
The first finished run of a day is the one kept: saving a second one is a database error, never a mix of two lists.
Only one engine may run a campaign: recommendation-engine replaces the day's rows of its campaign.
"""
from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import UTC, datetime

NS = uuid.UUID("2b6f0d1e-4c3a-5e8f-9a1b-7c6d5e4f3a2b")
SEVERITY = ("critical", "high", "medium", "low")
LEVELS = ("level_two_code", "level_three_code", "level_four_code", "level_five_code")   # state, LGA, ward, facility
CHILDREN_RULES = {"R03", "R04", "R08"}   # rules whose value is a number of children (refusals, missed children)


def levels(facility: str) -> dict:
    """The areas above a facility, cut from its code, as the recommendation engine does (its store.levels):
    IN_X_1_1 -> state IN_X, LGA IN_X_1, ward IN_X_1_1, facility IN_X_1_1. So both engines' cards filter alike."""
    parts = facility.split("_")
    return {name: "_".join(parts[:n]) if len(parts) >= n else None for n, name in enumerate(LEVELS, 2)}


def card_id(c, facility: str, rule_id: str, version) -> str:
    key = [c.tenant, c.number, c.day.isoformat(), facility, rule_id, version]
    return str(uuid.uuid5(NS, json.dumps(key)))


def number(text) -> float:
    try:
        return float(str(text).replace(",", "").rstrip("%"))
    except ValueError:
        return 0


# The code is made in ClickHouse, with the expression of recommendation-engine/engine/sql/teams.sql.
TEAM_CODES = """SELECT login, concat('TM-', substring(hex(cityHash64(login)), 1, 8)) AS code
FROM (
    SELECT DISTINCT toString(user_name) AS login FROM project_task_entity
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND toDate(task_dates) BETWEEN toDate({startDate:String}) - 1 AND toDate({day:String}) + 1
    UNION DISTINCT
    SELECT arrayJoin({logins:Array(String)}) AS login
)
WHERE match(login, '^[0-9]+[|]')"""


def name_teams(campaign, query) -> int:
    """Give every encrypted login of the campaign, from its file and from its visits, the code as its team name."""
    rows = query(TEAM_CODES, {"tenant": campaign.tenant, "campaign": campaign.number, "startDate": campaign.data["startDate"],
                       "day": campaign.day.isoformat(), "logins": sorted(campaign.team_names)})
    campaign.team_names.update({r["login"]: r["code"] for r in rows})
    return len(rows)


LEVEL_CODES = """[level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
  level_six_code, level_seven_code, level_eight_code, level_nine_code]"""
VISITS = """FROM project_task_entity FINAL
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
  AND task_dates BETWEEN {startDate:Date} AND {day:Date}"""

# The areas with a target as well as those with a visit: an area that nobody reached must be in the list too.
AREAS = f"""SELECT codes[{{carreLevel:UInt8}}] AS code, max(codes[{{carreLevel:UInt8}} - 1]) AS facility
FROM (
    SELECT {LEVEL_CODES} AS codes
    {VISITS}
    UNION ALL
    SELECT {LEVEL_CODES} AS codes
    FROM dm_targets_base
    WHERE tenant_id = {{tenant:String}} AND campaign_number = {{campaign:String}} AND node_level = {{carreLevel:UInt8}}
)
WHERE code != ''
GROUP BY code ORDER BY code"""

TEAM_AREAS = f"""SELECT login, argMax(code, (visits, code)) AS area
FROM (
    SELECT toString(user_name) AS login, {LEVEL_CODES}[{{carreLevel:UInt8}}] AS code, uniqExact(task_id) AS visits
    {VISITS}
    GROUP BY login, code
)
WHERE login != '' AND code != ''
GROUP BY login ORDER BY login"""


def find_areas(campaign, query) -> bool:
    """For a campaign file that lists no areas: take all of them, so every facility, from ClickHouse. A file with areas
    is left as it is. The facility is the level above the area, or the area's code without its last part.
    A team's area is the one with most of its visits so far: an estimate, not the plan. A team in the file keeps its own.
    Call it after name_teams(), so that a login without a TM- code can stand for the team's name."""
    if campaign.boundaries:
        return False
    params = {k: v for k, v in campaign.query_params().items() if k in ("tenant", "campaign", "startDate", "day", "carreLevel")}
    for row in query(AREAS, params):
        facility = row["facility"] or row["code"].rpartition("_")[0] or row["code"]
        campaign.boundaries[row["code"]] = {"code": row["code"], "name": row["code"],
                                            "facilityCode": facility, "facilityName": facility}
    if not campaign.boundaries:
        raise ValueError(f"{campaign.number}: no areas in the campaign file, and no visits or targets in ClickHouse")
    for row in query(TEAM_AREAS, params):
        campaign.assignments.setdefault(row["login"], row["area"])
        campaign.team_names.setdefault(row["login"], row["login"])
    return True


def shown_login(c, login: str) -> str:
    """The login name, which the app and Superset show. Some sources keep it encrypted ("key number|text"): then the
    TM- code that name_teams() gave the team."""
    return c.team_names.get(login, "") if re.match(r"\d+\|", login) else login


def as_saved(rule: dict) -> dict:
    """The rule as kept in nba.run. nba.action_list calls a problem solved only when the rule's `params` did not change,
    so everything that decides whether the rule fires is in there, not only the rule's own params."""
    params = rule.get("params")
    return {**rule, "params": {**(params if isinstance(params, dict) else {}), "condition": rule.get("condition"),
                               "preconditions": rule.get("preconditions")}}


def insert_sql(table: str, row: dict) -> str:
    """Names come from this file's own rows, never from data; every value is a bound parameter."""
    return f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join(f'%({k})s' for k in row)})"


def bound(row: dict) -> dict:
    """The row as query values: a dict goes in as JSON text for a jsonb column; a list stays a list, for text[]."""
    return {k: json.dumps(v, ensure_ascii=False, default=str) if isinstance(v, dict) else v for k, v in row.items()}


def connection(env) -> dict:
    """How to reach Postgres, as arguments of psycopg.connect: INSIGHTS_DATABASE_URL if it is set, else the separate
    INSIGHTS_DB_* settings, where a password needs no encoding. It must be the app service's database (its NBA_PG)."""
    if env.get("INSIGHTS_DATABASE_URL"):
        return {"conninfo": env["INSIGHTS_DATABASE_URL"]}
    names = {"host": "INSIGHTS_DB_HOST", "dbname": "INSIGHTS_DB_NAME", "user": "INSIGHTS_DB_USER", "password": "INSIGHTS_DB_PASSWORD"}
    missing = [name for name in names.values() if not env.get(name)]
    if missing:
        raise ValueError(f"settings missing: {', '.join(missing)}")
    return {**{k: env[name] for k, name in names.items()}, "port": env.get("INSIGHTS_DB_PORT") or "5432"}


class DbStore:
    def __init__(self, run_id: str, reads, campaign_type: str, db: dict):
        """reads: the earlier days' answers (supervisor_next_best_action.nba_reads). db: see connection()."""
        self.run_id, self.reads, self.campaign_type, self.db = run_id, reads, campaign_type, db
        self.campaign = None
        self.started_at = None
        self.final = None                          # (status, error, placement) from the engine
        self.found = {}                            # rule_id -> (rule, [checks]), for the rules that worked
        self.rules, self.results = [], []          # every rule of the run, and what became of it

    # ---- called by engine.run.run ------------------------------------------------------------
    def start(self, c):
        self.campaign, self.started_at = c, datetime.now(UTC)
        return self.run_id

    def finish(self, run_id, status, error=None, placement=None):
        self.final = {"status": status, "error": error, "placement": placement, "finished_at": datetime.now(UTC)}

    def yesterday(self, c, rule_id):
        return self.reads.yesterday(c, rule_id)

    def changed_without_new_version(self, c, rule):
        return self.reads.changed_without_new_version(c, as_saved(rule))

    def save_rule(self, run_id, c, rule, status, message=None, found=()):
        self.rules.append(as_saved(rule))
        self.results.append({"ruleId": str(rule.get("ruleId")), "version": rule.get("version"), "status": status, "message": message or ""})
        if status == "OK":
            self.found[str(rule["ruleId"])] = (rule, list(found))

    # ---- called by the DAG -------------------------------------------------------------------
    def save(self) -> dict:
        """Inserts everything. Call after engine.run.run. A failed run leaves only its row in nba.run, so that the
        next hour can still save the day. The answer goes into an XCom, so it holds only text and numbers."""
        cards, signals, facilities = [], [], []
        if self.final["status"] != "FAILED":
            cards, signals = self._cards(), self._signals()
            facilities = self._facilities(cards)
        self._insert({"nba.run": [self._run(facilities, cards)], "nba.signal": signals, "nba.facility_day": facilities,
                      "nba.recommendation": cards})
        return {"status": self.final["status"], "cards": len(cards), "checks": sum(len(found) for _, found in self.found.values())}

    def _insert(self, tables: dict) -> None:
        """One transaction: committed when the block ends, rolled back when anything in it fails."""
        import psycopg

        with psycopg.connect(**self.db, connect_timeout=10) as db, db.cursor() as cur:
            for table, rows in tables.items():
                if rows:
                    cur.executemany(insert_sql(table, rows[0]), [bound(r) for r in rows])

    # ---- rows --------------------------------------------------------------------------------
    def _cards(self) -> list[dict]:
        by_facility = {}
        for rule, found in self.found.values():
            fired = {}
            for f in found:
                if f["triggered"]:
                    fired.setdefault(f["facility_code"], []).append(f)
            for facility, rows in fired.items():
                solved = sorted({f["locality"] for f in found if f["facility_code"] == facility and f["cleared"]})
                by_facility.setdefault(facility, []).append(self._card(rule, rows, solved))
        for cards in by_facility.values():
            cards.sort(key=lambda k: (SEVERITY.index(k["severity"]) if k["severity"] in SEVERITY else 9,
                                      -k["days_in_a_row"], -len(k["evidence"]["checks"]), k["rule_id"]))
            for n, card in enumerate(cards, 1):
                card["rank"] = n
        return [card for _, cards in sorted(by_facility.items()) for card in cards]

    def _card(self, rule, rows, solved) -> dict:
        """solved: the carrés where this rule fired yesterday and not today, while it still fires in others."""
        c = self.campaign
        top = max(rows, key=lambda f: f["days_flagged"])
        facility = top["facility_code"]
        rule_id = str(rule["ruleId"])
        areas = sorted({f["boundary_code"] for f in rows})
        workers = sorted({f["subject_key"] for f in rows if f["subject_key"]}
                         or {login for login, b in c.assignments.items() if b in areas})
        detail = "; ".join(f"{f['locality']}: {f['evidence_summary']}" for f in rows)
        return {
            "recommendation_id": card_id(c, facility, rule_id, rule["version"]),
            "tenant_id": c.tenant, "campaign_number": c.number, "campaign_type": self.campaign_type,
            "day": c.day.isoformat(), "campaign_day": c.campaign_day, "facility": facility, **levels(facility),
            "rule_id": rule_id, "rule_version": int(rule["version"]),
            "severity": str(rule["severity"]).lower(), "rank": 0,
            "areas": areas, "area_names": [c.boundaries[a]["name"] for a in areas], "workers": workers,
            "team_names": ", ".join(shown_login(c, w) for w in workers),      # one text; this job has one card per rule, so it can name several teams
            "children": int(sum(number(f["value"]) for f in rows)) if rule_id in CHILDREN_RULES else 0,
            "issue": top["issue"], "detail": detail + (f". Solved since yesterday: {', '.join(solved)}" if solved else ""),
            # group: the app shows the rules of one group and the same places as one card (recommendation-engine, brief.py)
            "evidence": {"group": rule.get("group") or "", "unit": top["evidence_unit"], "threshold": top["evidence_threshold"],
                         "checks": [{"area": f["boundary_code"], "subject": f["subject_key"], "team": f["team"],
                                     "value": f["value"], "days": f["days_flagged"], "context": f["evidence_context"]}
                                    for f in rows]},
            "action": top["action"], "standard_action": top["action"], "action_by": "rule",
            "source": "rule", "plan_id": rule_id, "penalty": 0, "score_parts": {},
            "rule_limit": top["evidence_threshold"].removeprefix("Threshold "),      # the app writes "limit: " before it
            "days_in_a_row": top["days_flagged"], "run_id": self.run_id,
        }

    def _signals(self) -> list[dict]:
        c = self.campaign
        return [{"run_id": self.run_id, "campaign_number": c.number, "day": c.day.isoformat(), "facility": f["facility_code"],
                 "rule_id": rule_id, "area": f["boundary_code"], "worker_id": f["subject_key"], "days_in_a_row": f["days_flagged"],
                 "evidence": {"value": f["value"], "summary": f["evidence_summary"]}}
                for rule_id, (_, found) in self.found.items() for f in found if f["triggered"]]

    def _facilities(self, cards) -> list[dict]:
        c, unknown = self.campaign, self._unknown()
        names = {b["facilityCode"]: b["facilityName"] for b in c.boundaries.values()}
        failed = sum(r["status"] == "FAILED" for r in self.results)
        return [{"tenant_id": c.tenant, "campaign_number": c.number, "day": c.day.isoformat(), "facility": facility,
                 "facility_name": name, **levels(facility),
                 "summary": summary([k for k in cards if k["facility"] == facility], failed), "summary_by": "rule",
                 "facts": {}, "sheet": {}, "sheet_hash": "",
                 "checked": {r: c.day.isoformat() for r in self.found if (facility, r) not in unknown}, "run_id": self.run_id}
                for facility, name in sorted(names.items())]

    def _unknown(self) -> set:
        """(facility, rule) where a problem of the last two days is not in today's list, and yet not known to be solved:
        still over its limit but outside the rule's preconditions, or not in today's data at all."""
        open_or_solved = {(r, f["boundary_code"], f["subject_key"]) for r, (_, found) in self.found.items()
                          for f in found if f["triggered"] or not f["over_threshold"]}
        return {(facility, r) for facility, r, area, subject in self.reads.recent(self.campaign)
                if (r, area, subject) not in open_or_solved}

    def _run(self, facilities, cards) -> dict:
        c, f = self.campaign, self.final
        versions = [r["version"] for r in self.results if isinstance(r["version"], int)]
        failures = [f"{r['ruleId']}: {r['message']}" for r in self.results if r["status"] == "FAILED"]
        rules = {"campaignNumber": c.number, "campaignType": self.campaign_type, "startDate": c.data["startDate"],
                 "rules": self.rules, "results": self.results, "placement": f["placement"] or ""}
        used = json.dumps(self.rules, sort_keys=True, default=str)
        return {"run_id": self.run_id, "campaign_number": c.number, "campaign_type": self.campaign_type, "day": c.day.isoformat(),
                "as_of": self.started_at.astimezone(c.zone).strftime("%Y-%m-%d %H:%M:%S"),
                "rules_hash": hashlib.sha256(used.encode()).hexdigest()[:12],
                "rule_version": max(versions, default=0),      # this ruleset has a version per rule and none of its own
                "rules_source": "mdms", "rules": rules, "status": f["status"].lower(), "facilities": len(facilities),
                "actions": len(cards), "ai_actions": 0, "feedback_rows": 0,
                "error": "; ".join(filter(None, [f["error"], *failures]))[:2000],
                "started_at": self.started_at, "finished_at": f["finished_at"], "meeting_at": c.meeting_at}


def summary(cards: list[dict], failed: int) -> str:
    """The opening line of a facility's list. It says so when a rule could not be checked: no card is then no all-clear."""
    counts = [(s, sum(k["severity"] == s for k in cards)) for s in SEVERITY]
    text = f"{len(cards)} to act on: {', '.join(f'{n} {s}' for s, n in counts if n)}." if cards else "Nothing to act on."
    return text + (f" {failed} rule(s) could not be checked." if failed else "")
