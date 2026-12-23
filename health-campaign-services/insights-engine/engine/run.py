"""The daily run. A rule that fails is logged and the others continue."""
from collections import Counter

from . import evaluate, sqlgen
from .ruleset import RuleError


def placement(campaign, query):
    """One line on how today's records were placed, so a fallback is never silent."""
    missing = len(campaign.boundaries) - len({code for code, _ in campaign.outlines})
    try:
        n = query(*sqlgen.placement(campaign.query_params()))[0]
        text = (f"placed by GPS: {n['by_gps']} ({n['moved']} in a different carré than selected); "
                f"by selected carré: {n['by_selected']} ({n['poor']} because of poor GPS)")
    except Exception as error:
        text = f"placement count failed: {type(error).__name__}: {error}"
    return text + (f"; {missing} carrés have no outline" if missing else "")


def run(campaign, load_ruleset, query, store):
    run_id = store.start(campaign)
    try:
        ruleset = load_ruleset()
        rules = ruleset["rules"]
        uses = Counter(r.get("ruleId") for r in rules)
    except Exception as error:
        store.finish(run_id, "FAILED", str(error))
        raise

    statuses = []
    done = set()
    for rule in rules:
        rule_id = rule.get("ruleId")
        if rule_id in done:
            continue  # a repeated ID, already logged as failed
        done.add(rule_id)
        found, message = (), None
        try:
            if uses[rule_id] > 1:
                raise RuleError(f"{rule_id} is used by more than one rule, so none of them ran")
            if not rule.get("isActive", True):
                status = "DISABLED"
            else:
                sql, params = sqlgen.build(rule, campaign.query_params())
                if store.changed_without_new_version(campaign, rule):
                    raise RuleError("rule was changed without raising its version")
                found, skipped = evaluate.insights(
                    rule, query(sql, params), campaign, store.yesterday(campaign, rule["ruleId"]))
                status = "OK"
                if skipped:
                    message = f"{skipped} rows had no known boundary and were left out"
        except sqlgen.BlockedMetric as error:
            status, message = "BLOCKED", str(error)
        except Exception as error:
            status, message = "FAILED", f"{type(error).__name__}: {error}"
        store.save_rule(run_id, campaign, rule, status, message, found)
        statuses.append(status)
        fired = sum(f["triggered"] for f in found)
        print(f"{rule.get('ruleId')} {status:8} {fired} fired of {len(found)} checked"
              + (f" | {message}" if message else ""))

    placed = placement(campaign, query)
    print(placed)
    failed = statuses.count("FAILED")
    status = "SUCCESS" if not failed else "PARTIAL" if "OK" in statuses else "FAILED"
    store.finish(run_id, status, f"{failed} rules failed" if failed else None, placed)
    return status
