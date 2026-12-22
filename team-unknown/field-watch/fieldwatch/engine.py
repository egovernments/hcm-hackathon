"""Rule engine: load YAML rules, run checks, create flags in the store."""
import yaml

from .checks import REGISTRY
from .explain import template


def load_rules(path):
    doc = yaml.safe_load(open(path))
    return doc["rules"], doc.get("version", 1)


def _matches(scope, ds):
    scope = scope or {}
    return (scope.get("campaign", "*") in ("*", ds.meta["campaign"])
            and scope.get("setting", "*") in ("*", ds.meta["setting"]))


def _specificity(scope):
    return sum(1 for v in (scope or {}).values() if v != "*")


def active_rules(rules, ds):
    """Enabled rules matching this campaign/setting; most specific scope wins per id."""
    best = {}
    for r in rules:
        if not _matches(r.get("scope"), ds):
            continue
        cur = best.get(r["id"])
        if cur is None or _specificity(r.get("scope")) > _specificity(cur.get("scope")):
            best[r["id"]] = r
    return [r for r in best.values() if r.get("enabled", True)]


def run(ds, rules, store, rules_version=1):
    """Evaluate every active rule; write flags. Returns list of created flags."""
    created, n = [], 0
    for rule in active_rules(rules, ds):
        cands = REGISTRY[rule["check"]](ds, rule.get("params", {}))
        for c in sorted(cands, key=lambda x: x["detected_ts"]):
            n += 1
            flag = dict(
                flag_id=f"FLG-{n:04d}", rule_id=rule["id"], rule_version=rules_version,
                check=c["check"], severity=rule["severity"], subject_type=c["subject_type"],
                subject_id=c["subject_id"], worker_id=c["worker_id"], team_id=c["team_id"],
                supervisor_id=ds.supervisor_of_team(c["team_id"]), event_ts=c["event_ts"],
                detected_ts=c["detected_ts"], status="NEW", title=rule["title"],
                metric=c["metric"], threshold=c["threshold"], unit=c["unit"],
                evidence=c["evidence"], notify=rule.get("notify", "supervisor"), message="")
            flag["message"] = template(flag)
            store.add_flag(flag)
            store.add_audit(flag["flag_id"], flag["detected_ts"], "system", None, "NEW",
                            f"raised by {rule['id']} v{rules_version}")
            created.append(flag)
    return created
