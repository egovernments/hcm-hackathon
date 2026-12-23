"""What the daily run needs from earlier days.

Only our own runs count: our run log (insights_run, insights_run_rule, insights_run_finish) and the cards those runs put
in insights_recommendation, all in the schema INSIGHTS_DB_SCHEMA (tables.sql).
Read only; the writes are in db_store.
"""
from __future__ import annotations

import json


class NbaReads:
    def __init__(self, db: dict):
        """db: see db_store.connection()."""
        import psycopg
        from psycopg.rows import dict_row

        self.db = psycopg.connect(**db, autocommit=True, row_factory=dict_row, connect_timeout=10)

    def close(self):
        self.db.close()

    def saved(self, tenant: str, number: str, campaign_day: int) -> bool:
        """Is this campaign day's list saved? insights_run_finish is written after the cards, so it means they are in.
        A failed run is not saved: the next hour tries again."""
        return self.db.execute(
            """SELECT 1 FROM insights_run r JOIN insights_run_finish f USING (run_id)
               WHERE r.tenant_id = %s AND r.campaign_number = %s AND r.campaign_day = %s AND f.status <> 'FAILED' LIMIT 1""",
            (tenant, number, int(campaign_day))).fetchone() is not None

    def yesterday(self, c, rule_id) -> dict:
        """(carré, team login) -> days in a row, for the checks of this rule that fired the day before.
        Each card keeps every carré's own count in evidence.checks."""
        rows = self.db.execute(
            """SELECT r.evidence FROM insights_recommendation r JOIN insights_run_finish f USING (run_id)
               WHERE r.tenant_id = %s AND r.campaign_number = %s AND r.day = %s::date - 1 AND r.rule_id = %s
                 AND NOT r.cleared""",
            (c.tenant, c.number, c.day.isoformat(), str(rule_id))).fetchall()
        return {(k["area"], k.get("subject") or ""): int(k["days"]) for r in rows for k in r["evidence"].get("checks", [])}

    def changed_without_new_version(self, c, rule) -> bool:
        """True when this rule version was saved before, in our own run log, with different content."""
        row = self.db.execute(
            """SELECT rr.rule FROM insights_run_rule rr JOIN insights_run r USING (run_id)
               WHERE r.tenant_id = %s AND r.campaign_number = %s AND rr.rule_id = %s AND rr.rule_version = %s
               ORDER BY r.started_at DESC LIMIT 1""",
            (c.tenant, c.number, str(rule["ruleId"]), int(rule["version"]))).fetchone()
        return bool(row) and json.loads(json.dumps(row["rule"])) != json.loads(json.dumps(rule, default=str))
