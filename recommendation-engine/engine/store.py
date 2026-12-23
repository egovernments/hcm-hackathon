"""Our Postgres: the only place where our results are kept. The job writes here; Superset, the app service and the next day's penalty read here."""
import json
import os
import uuid
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

from .brief import limit
from .evaluate import named, team_label

NS = uuid.UUID("6f1d3c52-6f0e-4b57-9a53-2d2f3c0f7a10")
LEVELS = ("level_two_code", "level_three_code", "level_four_code", "level_five_code")      # state, LGA, ward, health facility: same names as in the campaign data


def connect():
    return psycopg.connect(os.environ["NBA_PG"], autocommit=True, row_factory=dict_row, connect_timeout=10)


def setup(pg):
    with pg.transaction():
        pg.execute("SELECT pg_advisory_xact_lock(727001)")     # two starts together must not both create the tables
        pg.execute((Path(__file__).parent / "postgres_tables.sql").read_text())


def rec_id(campaign, day, rules_hash, r) -> str:
    """Same facility, rule, places and product = same id. An AI suggestion has no fixed rule, so its text is part of the id."""
    extra = r["issue"] if r["source"] == "ai_suggestion" else ", ".join(sorted({s["evidence"].get("product", "") for s in r["evidence"]} - {""}))
    return str(uuid.uuid5(NS, json.dumps([campaign, day, rules_hash, r["facility"], r["rule"], r["areas"], r["workers"], extra])))


def levels(facility: str) -> dict:
    """The areas above a facility, taken from its code: in most project rows the level columns are empty. The country is left out, its code is not part of the facility code."""
    parts = facility.split("_")
    return {name: "_".join(parts[:n]) if len(parts) >= n else None for n, name in enumerate(LEVELS, 2)}


def insert(cur, table, rows, conflict=""):
    if rows:
        cols = list(rows[0])
        cur.executemany(f"INSERT INTO nba.{table} ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))}) {conflict}", [list(r.values()) for r in rows])


class Results:
    def __init__(self, pg):
        self.pg = pg

    def previous(self, rules, day) -> dict:
        """Days in a row up to the list before this one: yesterday's, or, when yesterday has no list, the one of the day before. So one missed run does not make every problem new.
        Only a rule whose limits were changed since then starts a new count. The key has the product, because a facility can have a stock problem with two products."""
        run = self.pg.execute("SELECT run_id, rules FROM nba.run WHERE status = 'success' AND campaign_number = %s AND day BETWEEN %s::date - 2 AND %s::date - 1 ORDER BY day DESC, finished_at DESC LIMIT 1", (rules["campaignNumber"], day, day)).fetchone()
        if not run:
            return {}
        limits = lambda d: {r["ruleId"]: r["params"] for r in d["rules"]}
        old, new = limits(run["rules"]), limits(rules)
        rows = self.pg.execute("SELECT facility, rule_id, area, worker_id, coalesce(evidence ->> 'product', '') AS product, max(days_in_a_row) AS n FROM nba.signal WHERE run_id = %s GROUP BY 1, 2, 3, 4, 5", (run["run_id"],)).fetchall()
        return {(r["facility"], r["rule_id"], r["area"], r["worker_id"], r["product"]): r["n"] for r in rows if old.get(r["rule_id"]) == new.get(r["rule_id"])}

    def shown(self, campaign, day) -> dict:
        """(facility, rule, plan) -> on how many of the last two days it was proposed."""
        rows = self.pg.execute("SELECT facility, rule_id, plan_id, count(DISTINCT day) AS n FROM nba.recommendation WHERE campaign_number = %s AND is_current AND day >= %s::date - 2 AND day < %s "
                               "GROUP BY facility, rule_id, plan_id", (campaign, day, day)).fetchall()
        return {(r["facility"], r["rule_id"], r["plan_id"]): r["n"] for r in rows}

    def saved_answer(self, sheet_hash, model, version):
        row = self.pg.execute("SELECT result FROM nba.ai_answer WHERE sheet_hash = %s AND model = %s AND prompt_version = %s", (sheet_hash, model, version)).fetchone()
        return row and row["result"]

    def save_answer(self, sheet_hash, model, version, result):
        self.pg.execute("INSERT INTO nba.ai_answer (sheet_hash, model, prompt_version, result) VALUES (%s, %s, %s, %s) ON CONFLICT (sheet_hash, model, prompt_version) DO UPDATE SET result = excluded.result, created_at = now()",
                        (sheet_hash, model, version, json.dumps(result, ensure_ascii=False)))

    def save(self, run, sig, rows, facilities):
        """The whole day in one step, so nobody reads a half-saved list. A recommendation that already has an answer keeps its old text."""
        day = (run["campaign_number"], run["day"])
        with self.pg.transaction(), self.pg.cursor() as c:
            for table in ("signal", "facility_day"):
                c.execute(f"DELETE FROM nba.{table} WHERE campaign_number = %s AND day = %s", day)
            insert(c, "signal", [{"run_id": run["run_id"], "campaign_number": day[0], "day": day[1], "facility": s["facility"], "rule_id": s["rule"], "area": s["area"], "worker_id": s["worker"],
                                  "days_in_a_row": s["days_in_a_row"], "evidence": json.dumps(s["evidence"])} for s in sig])
            insert(c, "facility_day", facilities)
            c.execute("UPDATE nba.recommendation SET is_current = recommendation_id = ANY(%s::uuid[]) WHERE campaign_number = %s AND day = %s", ([r["recommendation_id"] for r in rows], *day))
            self.cards(c, rows)
            self.log(run, "success", len(facilities), len(rows), sum(r["action_by"] == "ai" for r in rows))

    @staticmethod
    def cards(c, rows):
        insert(c, "recommendation", rows, "ON CONFLICT (recommendation_id) DO UPDATE SET " + ", ".join(f"{k} = excluded.{k}" for k in (rows or [{}])[0] if k != "recommendation_id")
               + ", saved_at = now() WHERE NOT EXISTS (SELECT 1 FROM nba.decision d WHERE d.recommendation_id = nba.recommendation.recommendation_id) "
                 "AND NOT EXISTS (SELECT 1 FROM nba.suggestion s WHERE s.recommendation_id = nba.recommendation.recommendation_id)")

    def save_ai(self, run, rows, facility):
        """The AI's text for one facility, after the list was saved with the text of the rules. A newer run of the same day may have replaced the list in the meantime: then nothing is written."""
        with self.pg.transaction(), self.pg.cursor() as c:
            c.execute("UPDATE nba.facility_day SET summary = %s, summary_by = %s WHERE run_id = %s AND facility = %s", (facility["summary"], facility["summary_by"], run["run_id"], facility["facility"]))
            if not c.rowcount:
                raise RuntimeError("a newer run has replaced this list")
            self.cards(c, rows)
            c.execute("UPDATE nba.run SET actions = actions + %s, ai_actions = ai_actions + %s WHERE run_id = %s",
                      (sum(r["source"] == "ai_suggestion" for r in rows), sum(r["action_by"] == "ai" for r in rows), run["run_id"]))

    def note(self, run, text):
        """The list is fine, but the AI's text is missing for some facilities: the run stays a success and says why."""
        self.pg.execute("UPDATE nba.run SET error = %s WHERE run_id = %s", (text[:2000], run["run_id"]))

    def log(self, run, status, facilities=0, actions=0, ai_actions=0, error=""):
        with self.pg.cursor() as c:
            insert(c, "run", [{**run, "status": status, "facilities": facilities, "actions": actions, "ai_actions": ai_actions, "error": error[:2000]}])


def facility_rows(run, rules, sheets, names) -> list[dict]:
    numbers = {"target": "target", "given": "given_total", "coverage": "coverage_percent", "forecast": "forecast_percent_at_this_pace", "plan": "plan_percent"}
    return [{"run_id": run["run_id"], "campaign_number": run["campaign_number"], "day": run["day"], "tenant_id": rules["tenantId"], **levels(f), "facility": f, "facility_name": names.get(f, f),
             "summary": named(s["summary"], names), "summary_by": s["summary_by"], "facts": json.dumps({k: s["sheet"][v] for k, v in numbers.items()}), "checked": json.dumps(s["checked"]),
             "sheet": json.dumps(s["sheet"], ensure_ascii=False), "sheet_hash": s["hash"]} for f, s in sorted(sheets.items())]


def with_names(r, say) -> list[dict]:
    """A row about several teams (they have not synced) has no name of its own. The names in its text are kept here, so they can be taken out before the AI reads it (feedback.clean)."""
    if len(r["workers"]) < 2:
        return r["evidence"]
    first, *rest = r["evidence"]
    return [{**first, "evidence": {**first["evidence"], "names": [say(team_label(w)) for w in r["workers"]]}}, *rest]


def output_rows(run, rules, day_no, rows, names) -> list[dict]:
    keep = ("facility", "rank", "severity", "areas", "workers", "children", "days_in_a_row", "source", "ai_model", "prompt_version", "plan_id", "priority", "score")
    say, version, params = lambda text: named(text, names), {r["ruleId"]: r["version"] for r in rules["rules"]}, {r["ruleId"]: r["params"] for r in rules["rules"]}
    return [{**{k: r[k] for k in keep}, "recommendation_id": rec_id(run["campaign_number"], run["day"], run["rules_hash"], r), "run_id": run["run_id"], "tenant_id": rules["tenantId"], **levels(r["facility"]),
             "campaign_number": run["campaign_number"], "campaign_type": run["campaign_type"], "day": run["day"], "campaign_day": day_no, "rule_id": r["rule"], "rule_version": version.get(r["rule"], 1), "rule_limit": limit(r["rule"], params.get(r["rule"]), any(e["evidence"].get("unusual") for e in r["evidence"])),
             "area_names": [names.get(a, a) for a in r["areas"]], "team_names": say(team_label(r["workers"][0])) if len(r["workers"]) == 1 else "", "issue": say(r["issue"]), "detail": say(r["detail"]), "evidence": json.dumps(with_names(r, say)), "penalty": round(r["penalty"], 2),
             "score_parts": json.dumps({"importance": r["importance"], **({"at_least": r["at_least"]} if r["at_least"] else {}), "size": r["size"], "group_priority": r["group_priority"], "plans": [{k: v for k, v in p.items() if k != "action"} for p in r["plans"]]} if r["plans"] else {}),
             "standard_action": say(r["action"]), "action": say(r["ai_action"] or r["action"]), "action_by": "ai" if r["ai_action"] else "rule", "ai_reason": say(r["ai_reason"])} for r in rows]
