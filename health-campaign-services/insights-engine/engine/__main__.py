import argparse
import json
import os
import sys
from datetime import date
from pathlib import Path

from . import clickhouse, ruleset, sqlgen
from .campaign import Campaign

HERE = Path(__file__).resolve().parent.parent


def main():
    p = argparse.ArgumentParser(prog="python -m engine")
    p.add_argument("command", choices=["sql", "check", "init-db", "run", "brief"])
    p.add_argument("name", nargs="?", help="sql: a rule ID · brief: a facility code")
    p.add_argument("--campaign", default=HERE / "examples/campaign.json")
    p.add_argument("--ruleset", help="a JSON file; without it, sql uses the default file and the rest use MDMS")
    p.add_argument("--date", type=date.fromisoformat, help="YYYY-MM-DD; default is today in the campaign")
    a = p.parse_args()

    if a.command == "init-db":
        from .store import Store
        return Store(os.environ["INSIGHTS_DATABASE_URL"]).create_tables()

    campaign = Campaign.load(a.campaign, a.date)

    def load():
        path = a.ruleset or (HERE / "mdms/default-ruleset.json" if a.command == "sql" else None)
        return ruleset.from_file(path) if path else ruleset.from_mdms(campaign.tenant, campaign.number)

    if a.command in ("sql", "check"):
        bad = 0
        for rule in load()["rules"]:
            if a.name and rule["ruleId"] != a.name:
                continue
            try:
                sql, params = sqlgen.build(rule, campaign.query_params())
                if a.command == "sql":
                    print(f"-- {rule['ruleId']} v{rule['version']}: {rule['condition']['metric']}")
                    print(sqlgen.readable(sql, params) + ";\n")
                else:
                    print(rule["ruleId"], "OK,", len(clickhouse.query(sql, params)), "rows")
            except sqlgen.BlockedMetric as error:
                print(f"-- {rule['ruleId']} BLOCKED: {error}")
            except Exception as error:
                bad += 1
                print(f"-- {rule.get('ruleId')} FAILED: {error}")
        return bad

    from .store import Store
    store = Store(os.environ["INSIGHTS_DATABASE_URL"])
    if a.command == "run":
        from .run import run
        return run(campaign, load, clickhouse.query, store) != "SUCCESS"
    from .brief import brief
    print(json.dumps(brief(store, campaign, a.name), ensure_ascii=False, indent=2))


sys.exit(main())
