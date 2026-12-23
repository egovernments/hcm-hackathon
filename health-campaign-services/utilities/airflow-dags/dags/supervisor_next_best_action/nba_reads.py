"""What the daily run needs from earlier days, from the nba tables. Read only; the writes are in db_store."""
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

    def saved(self, number: str, day: str) -> bool:
        """Is this campaign day's list saved, by either engine? A failed run is not a list: the next hour tries again."""
        return self.db.execute("SELECT 1 FROM nba.run WHERE campaign_number = %s AND day = %s AND status <> 'failed' LIMIT 1",
                               (number, day)).fetchone() is not None

    def yesterday(self, c, rule_id) -> dict:
        """(carré, team login) -> days in a row, for the checks of this rule that fired the day before."""
        rows = self.db.execute(
            "SELECT area, worker_id, days_in_a_row FROM nba.signal WHERE campaign_number = %s AND day = %s::date - 1 AND rule_id = %s",
            (c.number, c.day.isoformat(), str(rule_id))).fetchall()
        return {(r["area"], r["worker_id"]): r["days_in_a_row"] for r in rows}

    def recent(self, c) -> set:
        """(facility, rule, carré, team login) that fired in the last two days: as far back as nba.action_list looks."""
        rows = self.db.execute(
            """SELECT DISTINCT facility, rule_id, area, worker_id FROM nba.signal
               WHERE campaign_number = %s AND day BETWEEN %s::date - 2 AND %s::date - 1""",
            (c.number, c.day.isoformat(), c.day.isoformat())).fetchall()
        return {(r["facility"], r["rule_id"], r["area"], r["worker_id"]) for r in rows}

    def changed_without_new_version(self, c, rule) -> bool:
        """True when this version of the rule last worked with different content. rule: as db_store.as_saved gives it.
        Only a run in which the rule worked counts, so an edited rule stays refused until its version is raised."""
        row = self.db.execute(
            """SELECT x.rule FROM nba.run u, jsonb_array_elements(u.rules -> 'rules') AS x(rule)
               WHERE u.campaign_number = %s AND x.rule ->> 'ruleId' = %s AND x.rule ->> 'version' = %s
                 AND u.rules -> 'results' @> jsonb_build_array(jsonb_build_object('ruleId', x.rule ->> 'ruleId', 'status', 'OK'))
               ORDER BY u.started_at DESC LIMIT 1""",
            (c.number, str(rule["ruleId"]), str(rule["version"]))).fetchone()
        return bool(row) and row["rule"] != json.loads(json.dumps(rule, default=str))
