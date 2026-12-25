"""Load and validate the rules file. A rule that is malformed stops start-up."""
import json
from pathlib import Path

SEVERITIES = ("critical", "high", "medium")
CHECKS = ("daily", "hourly")  # hourly rules are also checked during the day and raise an alert
REQUIRED = ("id", "version", "name", "severity", "inputs", "when", "thresholds", "evidence", "risk", "actions")


class RulesError(ValueError):
    pass


def validate(doc: dict) -> dict:
    if not isinstance(doc, dict) or "version" not in doc or not isinstance(doc.get("rules"), list):
        raise RulesError("rules file needs a 'version' and a 'rules' list")
    seen = set()
    for i, rule in enumerate(doc["rules"]):
        where = f"rule {i + 1} ({rule.get('id', 'no id')})"
        missing = [k for k in REQUIRED if k not in rule]
        if missing:
            raise RulesError(f"{where}: missing {', '.join(missing)}")
        if rule["id"] in seen:
            raise RulesError(f"{where}: id is used twice")
        seen.add(rule["id"])
        if rule["severity"] not in SEVERITIES:
            raise RulesError(f"{where}: severity must be one of {', '.join(SEVERITIES)}")
        if not isinstance(rule["version"], int) or rule["version"] < 1:
            raise RulesError(f"{where}: version must be a whole number from 1")
        if not rule["inputs"]:
            raise RulesError(f"{where}: needs at least one input table")
        for name, value in rule["thresholds"].items():
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise RulesError(f"{where}: threshold '{name}' must be a number")
        if len(rule["evidence"]) != 3:
            raise RulesError(f"{where}: needs exactly three evidence figures")
        if not rule["actions"]:
            raise RulesError(f"{where}: needs a suggested action")
        for action in rule["actions"] + rule.get("actions_when_it_fits", []):
            if not action.get("label"):
                raise RulesError(f"{where}: every action needs a label")
            # A penalty or payment action is only ever a suggestion the supervisor confirms.
            if action.get("sensitive") and not action.get("needs_confirmation"):
                raise RulesError(f"{where}: action '{action['label']}' must need confirmation")
        if rule.get("check", "daily") not in CHECKS:
            raise RulesError(f"{where}: check must be one of {', '.join(CHECKS)}")
    by_id = {r["id"]: r for r in doc["rules"]}
    for name, entry in (doc.get("campaign_types") or {}).items():
        where = f"campaign type {name}"
        if not entry.get("name") or not isinstance(entry.get("rules"), list):
            raise RulesError(f"{where}: needs a name and a list of rules")
        for rid in list(entry["rules"]) + list(entry.get("thresholds", {})):
            if rid not in by_id:
                raise RulesError(f"{where}: there is no rule '{rid}'")
        for rid, values in entry.get("thresholds", {}).items():
            for key, value in values.items():
                if key not in by_id[rid]["thresholds"] or isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise RulesError(f"{where}: threshold '{key}' of '{rid}' must be a number the rule has")
    return doc


def load(path: Path) -> dict:
    with open(path, encoding="utf-8") as f:
        return validate(json.load(f))
