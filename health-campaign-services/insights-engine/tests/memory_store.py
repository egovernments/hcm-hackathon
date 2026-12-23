"""The engine's store for these tests: the runs in a list. The real one, on the nba tables, is the Airflow job's
(utilities/airflow-dags/dags/supervisor_next_best_action/db_store.py), tested in recommendation-engine/tests/test_insights_job.py."""


class MemoryStore:
    def __init__(self):
        self.runs = []

    def start(self, c):
        self.runs.append({"day": c.campaign_day, "rules": {}, "status": "RUNNING", "placement": None})
        return len(self.runs) - 1

    def finish(self, run_id, status, error=None, placement=None):
        self.runs[run_id].update(status=status, placement=placement)

    def save_rule(self, run_id, c, rule, status, message=None, found=()):
        self.runs[run_id]["rules"][str(rule.get("ruleId"))] = {"rule": rule, "status": status, "message": message, "found": list(found)}

    def current(self, day):
        """Every check of the newest run of a campaign day."""
        runs = [r for r in self.runs if r["day"] == day]
        return [f for rule in runs[-1]["rules"].values() for f in rule["found"]] if runs else []

    def yesterday(self, c, rule_id):
        return {(f["boundary_code"], f["subject_key"]): f["days_flagged"]
                for f in self.current(c.campaign_day - 1) if f["rule_id"] == rule_id and f["triggered"]}

    def changed_without_new_version(self, c, rule):
        worked = [r["rules"][rule["ruleId"]]["rule"] for r in self.runs
                  if r["rules"].get(rule["ruleId"], {}).get("status") == "OK"]
        same = [r for r in worked if r["version"] == rule["version"]]
        return bool(same) and same[-1] != rule
