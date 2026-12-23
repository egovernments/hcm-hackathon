"""python -m engine.run --from 2026-02-12 --to 2026-02-14 [--rules file.json] [--as-of-time 18:00]
       [--ai-model claude-opus-5-6 --ai-top 10 --ai-facility CODE --max-calls 12] [--learn-model claude-opus-5-6]
Without --rules the rules come from MDMS: the campaign's own ones, or the default ones of its type when it has none. Without --ai-model no AI call is made and every row has the standard action.
--ai-top N = the N most urgent facilities of the day, --ai-facility = this one too. The list is saved first; the AI's texts come after it, and nba.run says which are missing.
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

from . import ai, campaigns, evaluate, facts, feedback, learn, ruleset, store
from .mdms import Mdms
from .score import SEVERITIES


def most_urgent(by, named, top) -> list[str]:
    """The facilities that get a text of the AI, the most urgent first: worst severity, then most days in a row, then priority. `named` ones always, others while they are among the first `top`."""
    worst = {c: max((-SEVERITIES.index(r["severity"]), r["days_in_a_row"], r["priority"]) for r in rows) for c, rows in by.items() if any(r["severity"] in ai.AI_SEVERITIES for r in rows)}
    return [c for i, c in enumerate(sorted(sorted(worst), key=worst.get, reverse=True)) if c in named or i < top]


def run_day(source, results, rules, rules_source, day, as_of=None, model=None, ai_facilities=(), budget=None, client=None, ai_top=0) -> dict:
    """Makes and saves the list of one day. New calls to the AI come after the save, so a slow or broken AI never delays the list."""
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
            sheets[code] = {"sheet": sheet, "checked": evaluate.checked(F[code], F["_run"], rules, day), "hash": hashlib.sha256(json.dumps(sheet, sort_keys=True).encode()).hexdigest()[:16],
                            "summary": evaluate.summary(sheet, rows), "summary_by": "rule"}

        def ask(code, calls) -> str:
            """Puts the AI's answer on the rows of this facility. Gives '' when it was used, else the reason."""
            res = ai.answer(results, client, model, sheets[code]["sheet"], sheets[code]["hash"], rules.get("maxAiSuggestions", 0), calls, round(past.suitability("", "", ""), 2))
            if text := ai.apply(by[code], model, res, evaluate.labels(code, by[code], F)):
                sheets[code].update(summary=text, summary_by="ai")
            return "" if text else "; ".join(res["problems"]) if res else "no calls left"
        cards = lambda code: store.output_rows(run, rules, F["_run"]["day_no"], by[code], names)
        chosen = most_urgent(by, ai_facilities, ai_top) if model else []
        waiting = [code for code in chosen if ask(code, [0])]              # a saved answer is used at once
        results.save(run, sig, [r for code in by for r in cards(code)], store.facility_rows(run, rules, sheets, names))
    except BaseException as e:
        with suppress(psycopg.Error):       # Postgres itself may be the problem: the first error is the one to show
            results.log(run, "failed", error=f"{type(e).__name__}: {e}")
        raise
    missing = ai_texts(waiting, lambda code: ask(code, budget), lambda code: results.save_ai(run, cards(code), store.facility_rows(run, rules, {code: sheets[code]}, names)[0]))
    if missing:
        results.note(run, f"AI text missing for {sum(missing.values())} of {len(chosen)} facilities: " + "; ".join(f"{why} ({n})" for why, n in missing.items()))
    out = [r for rows in by.values() for r in rows]
    return {"day": day, "seconds": round(time.time() - t, 1), "facilities": len(sheets), "actions": len(out), "ai_actions": sum(bool(r["ai_action"]) for r in out), "ai_missing": dict(missing),
            "severity": dict(Counter(r["severity"] for r in out)), "feedback_rows": run["feedback_rows"], "visits_without_facility": F["_run"]["visits_without_facility"]}


def ai_texts(waiting, ask, save) -> Counter:
    """New calls to the AI, one facility after the other. The list is already saved, so a failure here only means that the text of the rules stays. Gives the reasons and how often."""
    missing, silent = Counter(), 0
    for i, code in enumerate(waiting):
        if silent == 2:                     # twice in a row without any answer: the AI or the key is down, more tries only cost time
            missing["not asked, the AI does not answer"] += len(waiting) - i
            break
        try:
            why = ask(code)
            if not why:
                save(code)
        except Exception as e:
            why = f"{type(e).__name__}: {e}"
        silent = silent + 1 if why.startswith("no answer") else 0
        if why:
            missing[why] += 1
            print("AI text NOT used:", why, file=sys.stderr, flush=True)
    return missing


def arguments(argv=None):
    a = argparse.ArgumentParser()
    a.add_argument("--from", dest="start", required=True); a.add_argument("--to", required=True)
    a.add_argument("--rules", help="rule record as a file, instead of MDMS")
    a.add_argument("--campaign", default=os.environ.get("NBA_CAMPAIGN"))
    a.add_argument("--as-of-time", help="HH:MM local: use only records that had arrived by then on each day")
    a.add_argument("--ai-model", choices=list(ai.PRICE)); a.add_argument("--ai-facility", action="append", default=[]); a.add_argument("--ai-top", type=int, default=0)
    a.add_argument("--max-calls", type=int, default=3); a.add_argument("--learn-model", choices=list(ai.PRICE))
    a = a.parse_args(argv)
    if not a.rules and not a.campaign:
        sys.exit("--campaign (or NBA_CAMPAIGN) is needed")
    if a.learn_model and a.rules:
        sys.exit("--learn-model needs the rules in MDMS")
    return a


def main(argv=None):
    a = arguments(argv)
    rules, source = (ruleset.from_file(a.rules), "file") if a.rules else campaigns.rules(a.campaign)
    d, budget = date.fromisoformat(a.start), [a.max_calls]
    with store.connect() as pg:
        store.setup(pg)
        while d <= date.fromisoformat(a.to):
            if a.learn_model:
                try:
                    print("rules:", json.dumps(learn.learn(Mdms(), pg, a.campaign, d.isoformat(), a.learn_model, ai.client), ensure_ascii=False), flush=True)
                except Exception as e:              # the evening list comes first: go on with the rules as they are, and say it
                    print("rules NOT changed:", type(e).__name__, e, file=sys.stderr, flush=True)
                rules, source = campaigns.rules(a.campaign)
            print(run_day(facts.ClickHouse(), store.Results(pg), rules, source, d.isoformat(), f"{d} {a.as_of_time}:00" if a.as_of_time else None,
                          a.ai_model, set(a.ai_facility), budget, ai.client, a.ai_top), flush=True)
            d += timedelta(days=1)


if __name__ == "__main__":
    main()
