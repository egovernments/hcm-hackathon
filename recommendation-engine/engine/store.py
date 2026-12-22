"""Where results go: our ClickHouse. Superset and the Kafka step both read them from there."""
import json
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from .evaluate import named
from .facts import lit
from .ruleset import PARAMS, SEVERITIES

HERE = Path(__file__).parent
NS = uuid.UUID("6f1d3c52-6f0e-4b57-9a53-2d2f3c0f7a10")


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def rec_id(campaign, day, rules_hash, r) -> str:
    """Same facility, rule and places = same id. An AI suggestion has no fixed rule, so its text is part of the id."""
    extra = r["issue"] if r["source"] == "ai_suggestion" else ""
    return str(uuid.uuid5(NS, json.dumps([campaign, day, rules_hash, r["facility"], r["rule"], r["areas"], r["workers"], extra])))


LEVELS = ("level_two_code", "level_three_code", "level_four_code", "level_five_code")      # state, LGA, ward, health facility: same names as in the campaign data


def levels(facility: str) -> dict:
    """The areas above a facility, taken from its code: in most project rows the level columns are empty. The country is left out, its code is not part of the facility code."""
    parts = facility.split("_")
    return {name: "_".join(parts[:n]) if len(parts) >= n else None for n, name in enumerate(LEVELS, 2)}


class Results:
    def __init__(self, ch, db="nba"):
        self.ch, self.db = ch, db

    def setup(self):
        text = "\n".join(x.split("--", 1)[0] for x in (HERE / "clickhouse_tables.sql").read_text().replace("{db}", self.db).splitlines())
        for stmt in filter(None, (s.strip() for s in text.split(";"))):
            self.ch.command(stmt)

    def previous(self, rules, day) -> dict:
        """Days in a row up to yesterday, from yesterday's newest list. Only a rule whose limits were changed since then starts a new count."""
        run = self.ch.query(f"SELECT run_id, rules FROM {self.db}.run WHERE status = 'success' AND campaign_number = {lit(rules['campaignNumber'])} "
                            f"AND day = {lit(str(date.fromisoformat(day) - timedelta(days=1)))} ORDER BY finished_at DESC LIMIT 1")
        if not run:
            return {}
        limits = lambda d: {r["ruleId"]: r["params"] for r in d["rules"]}
        old, new = limits(json.loads(run[0]["rules"])), limits(rules)
        rows = self.ch.query(f"SELECT facility, rule_id, area, worker_id, max(days_in_a_row) AS n FROM {self.db}.signal WHERE run_id = {lit(run[0]['run_id'])} GROUP BY facility, rule_id, area, worker_id")
        return {(r["facility"], r["rule_id"], r["area"], r["worker_id"]): int(r["n"]) for r in rows if old.get(r["rule_id"]) == new.get(r["rule_id"])}

    def shown(self, campaign, day) -> dict:
        """(facility, rule, plan) -> on how many of the last two days it was proposed."""
        d = date.fromisoformat(day)
        rows = self.ch.query(f"SELECT facility, rule_id, plan_id, uniqExact(day) AS n FROM {self.db}.recommendation WHERE run_id IN (SELECT run_id FROM {self.db}.latest_run WHERE campaign_number = {lit(campaign)} "
                             f"AND day >= {lit(str(d - timedelta(days=2)))} AND day < {lit(day)}) GROUP BY facility, rule_id, plan_id")
        return {(r["facility"], r["rule_id"], r["plan_id"]): int(r["n"]) for r in rows}

    def saved_answer(self, sheet_hash, model, version):
        rows = self.ch.query(f"SELECT result FROM {self.db}.ai_answer WHERE sheet_hash = {lit(sheet_hash)} AND model = {lit(model)} "
                             f"AND prompt_version = {lit(version)} ORDER BY created_at DESC LIMIT 1")
        return json.loads(rows[0]["result"]) if rows else None

    def save_answer(self, sheet_hash, model, version, result):
        self.ch.insert(f"{self.db}.ai_answer", [{"sheet_hash": sheet_hash, "model": model, "prompt_version": version, "result": json.dumps(result, ensure_ascii=False)}])

    def save(self, run, rules, sig, rows, sheets, names):
        base = {"run_id": run["run_id"], "campaign_number": run["campaign_number"], "day": run["day"]}
        ins = lambda t, data: data and self.ch.insert(f"{self.db}.{t}", data)
        on = {r["ruleId"] for r in rules["rules"] if r.get("enabled", True)}
        found = {}
        for s in sig:
            found[(s["facility"], s["rule"])] = found.get((s["facility"], s["rule"]), 0) + 1
        ins("signal", [{**base, "facility": s["facility"], "rule_id": s["rule"], "area": s["area"], "worker_id": s["worker"],
                        "days_in_a_row": s["days_in_a_row"], "evidence": json.dumps(s["evidence"])} for s in sig])
        ins("rule_check", [{**base, "facility": f, "rule_id": rid, "places": found.get((f, rid), 0),
                            "status": "switched_off" if rid not in on else "found" if (f, rid) in found else "clear"} for f in sheets for rid in PARAMS])
        ins("facility_day", [{**base, "tenant_id": rules["tenantId"], **levels(f), "facility": f, "facility_name": names.get(f, f), "summary": named(s["summary"], names), "summary_by": s["summary_by"], "target": s["sheet"]["target"],
                              "given": s["sheet"]["given_total"], "coverage": s["sheet"]["coverage_percent"], "forecast": s["sheet"]["forecast_percent_at_this_pace"],
                              "plan": s["sheet"]["plan_percent"], "sheet": json.dumps(s["sheet"], ensure_ascii=False), "sheet_hash": s["hash"]} for f, s in sheets.items()])
        ins("recommendation", rows)
        self.log(run, "success", len(sheets), len(rows), sum(r["action_by"] == "ai" for r in rows))

    def log(self, run, status, facilities=0, actions=0, ai_actions=0, error=""):
        self.ch.insert(f"{self.db}.run", [{**run, "status": status, "finished_at": now(), "facilities": facilities, "actions": actions,
                                           "ai_actions": ai_actions, "error": error[:2000]}])


def output_rows(run, day_no, rows, names) -> list[dict]:
    keep = ("facility", "rank", "severity", "areas", "workers", "days_in_a_row", "source", "ai_model", "prompt_version", "plan_id", "penalty", "priority", "score")
    say = lambda text: named(text, names)
    return [{**{k: r[k] for k in keep}, "recommendation_id": rec_id(run["campaign_number"], run["day"], run["rules_hash"], r), "run_id": run["run_id"],
             "campaign_number": run["campaign_number"], "campaign_type": run["campaign_type"], "day": run["day"], "campaign_day": day_no, "rule_id": r["rule"], "rule_version": run["rule_version"],
             "severity_rank": SEVERITIES.index(r["severity"]) + 1, "children": r["children"], "area_names": [names.get(a, a) for a in r["areas"]],
             "issue": say(r["issue"]), "detail": say(r["detail"]), "evidence": json.dumps(r["evidence"]), "score_parts": json.dumps({"size": r["size"], "group_priority": r["group_priority"], "plans": [{k: v for k, v in p.items() if k != "action"} for p in r["plans"]]} if r["plans"] else {}), "standard_action": say(r["action"]),
             "action": say(r["ai_action"] or r["action"]), "action_by": "ai" if r["ai_action"] else "rule", "ai_reason": say(r["ai_reason"]), "created_at": now()} for r in rows]
