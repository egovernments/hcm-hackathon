import json
import uuid
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

KEY = ["tenant_id", "campaign_number", "campaign_day", "rule_id",
       "boundary_code", "subject_key", "rule_version"]


def now():
    return datetime.now(timezone.utc)


class Store:
    def __init__(self, url):
        self.db = psycopg.connect(url, autocommit=True, row_factory=dict_row)

    def create_tables(self):
        self.db.execute((Path(__file__).resolve().parent.parent / "schema.sql").read_text())

    def start(self, c):
        run_id = uuid.uuid4()
        self.db.execute(
            "INSERT INTO insights_run VALUES (%s,%s,%s,%s,%s,NULL,%s,'RUNNING',NULL,NULL)",
            (run_id, c.tenant, c.number, c.campaign_day, now(), c.meeting_at))
        return run_id

    def finish(self, run_id, status, error=None, placement=None):
        self.db.execute("UPDATE insights_run SET finished_at=%s, status=%s, error=%s, placement=%s WHERE run_id=%s",
                        (now(), status, error, placement, run_id))

    def yesterday(self, c, rule_id):
        rows = self.db.execute(
            """SELECT boundary_code, subject_key, days_flagged FROM insights_current
               WHERE tenant_id=%s AND campaign_number=%s AND campaign_day=%s
                 AND rule_id=%s AND triggered""",
            (c.tenant, c.number, c.campaign_day - 1, rule_id))
        return {(r["boundary_code"], r["subject_key"]): r["days_flagged"] for r in rows}

    def changed_without_new_version(self, c, rule):
        row = self.db.execute(
            """SELECT rr.rule = %s::jsonb AS same
               FROM insights_run_rule rr JOIN insights_run r USING (run_id)
               WHERE r.tenant_id=%s AND r.campaign_number=%s AND rr.rule_id=%s
                 AND rr.rule_version=%s AND rr.status='OK'
               ORDER BY r.started_at DESC LIMIT 1""",
            (json.dumps(rule), c.tenant, c.number, rule["ruleId"], rule["version"])).fetchone()
        return bool(row) and not row["same"]

    def save_rule(self, run_id, c, rule, status, message=None, found=()):
        with self.db.transaction():
            self.db.execute(
                "INSERT INTO insights_run_rule VALUES (%s,%s,%s,%s,%s,%s)",
                (run_id, str(rule.get("ruleId")), rule.get("version"), status, message,
                 json.dumps(rule)))
            for item in found:
                row = {"id": uuid.uuid4(), "run_id": run_id, "tenant_id": c.tenant,
                       "campaign_number": c.number, "campaign_day": c.campaign_day,
                       "generated_at": now(), **item}
                update = [k for k in row if k not in KEY + ["id"]]
                self.db.execute(
                    f"""INSERT INTO insights ({','.join(row)})
                        VALUES ({','.join('%(' + k + ')s' for k in row)})
                        ON CONFLICT ({','.join(KEY)}) DO UPDATE SET
                        {','.join(f'{k}=EXCLUDED.{k}' for k in update)}""", row)

    def cards(self, c, facility):
        return self.db.execute(
            """SELECT * FROM insights_cards
               WHERE tenant_id=%s AND campaign_number=%s AND campaign_day=%s
                 AND facility_code=%s
               ORDER BY severity_rank, card_days_flagged DESC, locality, rule_id""",
            (c.tenant, c.number, c.campaign_day, facility)).fetchall()
