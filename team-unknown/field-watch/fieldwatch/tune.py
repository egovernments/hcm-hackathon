"""Feedback loop: suggest threshold changes from supervisor dismissals.

For a rule, every flag stores the measured value that crossed the threshold. Values
on dismissed flags (false alarms) and on confirmed flags (validated/closed) tell us
whether a higher threshold would drop the false alarms without losing real ones.
The suggestion is deterministic and shown with its evidence. A person applies it
(`apply`), producing a new rules version. Claude can phrase the explanation, but
numbers come from here.
"""
import math

import yaml

from .checks import TUNABLE


def suggest(store, rules):
    by_id = {r["id"]: r for r in rules}
    flags = store.flags()
    out = []
    for rid, rule in by_id.items():
        param = TUNABLE.get(rule["check"])
        if param is None:
            continue
        mine = [f for f in flags if f["rule_id"] == rid]
        dism = [f for f in mine if f["status"] == "DISMISSED"]
        conf = [f for f in mine if f["status"] in ("VALIDATED", "ACTION_TAKEN", "CLOSED")]
        if not dism:
            continue
        reasons = sorted({a["reason"] for f in dism for a in store.audit(f["flag_id"]) if a["reason"]})
        worst_fp = max(f["metric"] for f in dism)
        new = math.ceil(worst_fp * 1.1)
        cur = rule["params"].get(param)
        item = dict(rule_id=rid, param=param, current=cur, dismissed=len(dism),
                    dismissed_values=sorted(f["metric"] for f in dism),
                    confirmed_values=sorted(f["metric"] for f in conf), reasons=reasons)
        lowest_real = min((f["metric"] for f in conf), default=None)
        if lowest_real is not None and new >= lowest_real:
            item.update(suggested=None, note="false alarms and real issues overlap; keep the threshold")
        else:
            item.update(suggested=new, note=(
                f"would have removed {len(dism)} false alarm(s)"
                + (f" and kept all {len(conf)} confirmed flag(s)" if conf else "")))
        out.append(item)
    return out


def apply(rules_in, suggestions, rules_out):
    """Write a new rules file with approved suggestions applied and the version bumped."""
    doc = yaml.safe_load(open(rules_in))
    changed = {s["rule_id"]: s for s in suggestions if s.get("suggested") is not None}
    for r in doc["rules"]:
        s = changed.get(r["id"])
        if s:
            r["params"][s["param"]] = s["suggested"]
    doc["version"] = doc.get("version", 1) + 1
    with open(rules_out, "w") as fh:
        yaml.safe_dump(doc, fh, sort_keys=False)
    return doc["version"]
