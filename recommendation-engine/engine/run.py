"""python -m engine.run --from 2026-02-12 --to 2026-02-14 [--rules file.json] [--as-of-time 18:00]
       [--ai-model claude-opus-5-6 --ai-facility CODE --ai-facility CODE --max-calls 3] [--learn-model claude-opus-5-6]
Without --rules the rules come from MDMS. Without --ai-model no AI call is made and every row has the standard action.
With --learn-model the AI first changes this campaign's rules in MDMS from the feedback of the days before (engine/learn.py); then the list is made with the new rules.
Settings: CH_* (campaign data, read-only), NBA_PG (our tables), MDMS_URL or HCM_* (rules), ANTHROPIC_API_KEY."""
import argparse
import hashlib
import json
import os
import sys
import time
import uuid
from collections import Counter, defaultdict
from contextlib import suppress
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg

from . import ai, evaluate, facts, feedback, learn, ruleset, store
from .mdms import Mdms


def run_day(source, results, rules, rules_source, day, as_of=None, model=None, ai_facilities=(), budget=None, client=None) -> dict:
    now = datetime.now(ZoneInfo(rules["timezone"]))
    if not as_of and day >= str(now.date() - timedelta(days=1)):
        as_of = now.strftime("%Y-%m-%d %H:%M:%S")                    # a live run: the day's records are still arriving
    run = {"run_id": str(uuid.uuid4()), "campaign_number": rules["campaignNumber"], "campaign_type": rules["campaignType"], "feedback_rows": 0, "day": day, "as_of": as_of or "", "rules_hash": ruleset.fingerprint(rules),
           "rule_version": rules["version"], "rules_source": rules_source, "rules": json.dumps(rules, ensure_ascii=False), "started_at": datetime.now(UTC)}
    t = time.time()
    try:
        f = facts.load(source, rules, day, as_of)
        if not f["area_day"]:
            raise RuntimeError(f"no delivery records for {day}: not writing an empty list")
        names = {p["code"]: p["name"] for p in f["places"]} | {evaluate.team_label(t["worker"]): t["login"] for t in f["teams"]}
        sig, F = evaluate.signals(f, rules, day)
        past = feedback.Feedback([], rules["penalty"], day)
        try:
            past = feedback.load(results.pg, rules["campaignType"], day, rules["penalty"])
        except Exception as e:              # the evening list matters more than the learning: go on with the rules alone, and say it
            print("feedback NOT used:", type(e).__name__, e, file=sys.stderr, flush=True)
        run["feedback_rows"] = sum(map(len, past.by_rule.values()))
        by, sheets = defaultdict(list), {}
        for r in evaluate.actions(sig, F, rules, results.previous(rules, day), past, results.shown(run["campaign_number"], day)):
            by[r["facility"]].append(r)
        for code in [c for c in F if c != "_run"]:
            rows = by[code]
            sheet = evaluate.fact_sheet(code, rows, F, day, past)
            s = sheets[code] = {"sheet": sheet, "checked": evaluate.checked(F[code], F["_run"], rules, day), "hash": hashlib.sha256(json.dumps(sheet, sort_keys=True).encode()).hexdigest()[:16],
                                "summary": evaluate.summary(sheet, rows), "summary_by": "rule"}
            if model and code in ai_facilities:
                res = ai.answer(results, client, model, sheet, s["hash"], rules.get("maxAiSuggestions", 0), budget, round(past.suitability("", "", ""), 2))
                if text := ai.apply(rows, model, res, evaluate.labels(code, rows, F)):
                    s.update(summary=text, summary_by="ai")
        out = store.output_rows(run, rules, F["_run"]["day_no"], [r for rows in by.values() for r in rows], names)
        results.save(run, sig, out, store.facility_rows(run, rules, sheets, names))
    except BaseException as e:
        with suppress(psycopg.Error):       # Postgres itself may be the problem: the first error is the one to show
            results.log(run, "failed", error=f"{type(e).__name__}: {e}")
        raise
    return {"day": day, "seconds": round(time.time() - t, 1), "facilities": len(sheets), "actions": len(out), "ai_actions": sum(r["action_by"] == "ai" for r in out),
            "severity": dict(Counter(r["severity"] for r in out)), "feedback_rows": run["feedback_rows"], "visits_without_facility": F["_run"]["visits_without_facility"]}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--from", dest="start", required=True); a.add_argument("--to", required=True)
    a.add_argument("--rules", help="rule record as a file, instead of MDMS")
    a.add_argument("--campaign", default=os.environ.get("NBA_CAMPAIGN"))
    a.add_argument("--as-of-time", help="HH:MM local: use only records that had arrived by then on each day")
    a.add_argument("--ai-model", choices=list(ai.PRICE)); a.add_argument("--ai-facility", action="append", default=[])
    a.add_argument("--max-calls", type=int, default=3); a.add_argument("--learn-model", choices=list(ai.PRICE))
    a = a.parse_args()
    if not a.rules and not a.campaign:
        sys.exit("--campaign (or NBA_CAMPAIGN) is needed")
    if a.learn_model and a.rules:
        sys.exit("--learn-model needs the rules in MDMS")
    rules = ruleset.from_file(a.rules) if a.rules else ruleset.from_mdms(a.campaign)
    d, budget = date.fromisoformat(a.start), [a.max_calls]
    with store.connect() as pg:
        store.setup(pg)
        while d <= date.fromisoformat(a.to):
            if a.learn_model:
                try:
                    print("rules:", json.dumps(learn.learn(Mdms(), pg, a.campaign, d.isoformat(), a.learn_model, ai.client), ensure_ascii=False), flush=True)
                except Exception as e:              # the evening list comes first: go on with the rules as they are, and say it
                    print("rules NOT changed:", type(e).__name__, e, file=sys.stderr, flush=True)
                rules = ruleset.from_mdms(a.campaign)
            print(run_day(facts.ClickHouse(), store.Results(pg), rules, "file" if a.rules else "mdms", d.isoformat(), f"{d} {a.as_of_time}:00" if a.as_of_time else None,
                          a.ai_model, set(a.ai_facility), budget, ai.client), flush=True)
            d += timedelta(days=1)


if __name__ == "__main__":
    main()
