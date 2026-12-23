"""Load a campaign's ruleset (from a file or MDMS v2) and validate each rule."""
import json
import os
import re
import urllib.request

OPERATORS = {"EQ": "=", "GT": ">", "GTE": ">=", "LT": "<", "LTE": "<="}
SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"]
SUBJECTS = ("BOUNDARY", "TEAM")
SHARED_SCHEMA = "HCM.NBA_RULES"   # also holds the rules of recommendation-engine; ours have the code INSIGHTS.<number>


class RuleError(Exception):
    pass


def from_file(path):
    with open(path, encoding="utf8") as f:
        return json.load(f)


def from_mdms(tenant, campaign):
    """The campaign's own ruleset, or the DEFAULT one if it has none yet.
    MDMS_TENANT_ID is the one tenant that holds the rules of every campaign; without it, the campaign's own tenant."""
    tenant = os.environ.get("MDMS_TENANT_ID") or tenant
    schema = os.environ["MDMS_SCHEMA_CODE"]
    field, prefix = ("code", "INSIGHTS.") if schema == SHARED_SCHEMA else ("campaignNumber", "")
    for number in (campaign, "DEFAULT"):
        key = prefix + number
        body = {
            "RequestInfo": {"authToken": os.environ.get("MDMS_AUTH_TOKEN", "")},
            "MdmsCriteria": {
                "tenantId": tenant,
                "schemaCode": schema,
                "filters": {field: key},
                "isActive": True,
            },
        }
        request = urllib.request.Request(
            os.environ["MDMS_SEARCH_URL"],
            json.dumps(body).encode(),
            {"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            found = json.load(response).get("mdms") or []
        records = [m["data"] for m in found
                   if m.get("isActive") and m["data"].get(field) == key]
        if len(records) > 1:
            raise RuleError(f"{len(records)} active rulesets for {key}; expected 1")
        if records:
            return records[0]
    raise RuleError("No ruleset for this campaign and no DEFAULT ruleset in MDMS")


def _check_test(test, value_key, where):
    if not re.fullmatch(r"[A-Z][A-Z0-9_]*", str(test.get("metric"))):
        raise RuleError(f"{where}: invalid metric name {test.get('metric')!r}")
    if test.get("operator") not in OPERATORS:
        raise RuleError(f"{where}: unknown operator {test.get('operator')!r}")
    value = test.get(value_key)
    if test.get("unit") == "LOCAL_TIME":
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(value)):
            raise RuleError(f"{where}: {value_key} must be a time such as 09:00")
    elif isinstance(value, bool) or not isinstance(value, (int, float)):
        raise RuleError(f"{where}: {value_key} must be a number")


def validate(rule):
    for key in ("ruleId", "version", "severity", "subject", "condition",
                "title", "evidence", "action"):
        if key not in rule:
            raise RuleError(f"missing {key}")
    for key in ("summary", "unitLabel", "thresholdLabel"):
        if key not in rule["evidence"]:
            raise RuleError(f"missing evidence.{key}")
    if isinstance(rule["version"], bool) or not isinstance(rule["version"], int):
        raise RuleError("version must be a whole number")
    if rule["severity"] not in SEVERITIES:
        raise RuleError(f"unknown severity {rule['severity']!r}")
    if rule["subject"] not in SUBJECTS:
        raise RuleError(f"unknown subject {rule['subject']!r}")
    for key, kind, name in (("params", dict, "an object"), ("preconditions", list, "a list"),
                            ("group", str, "text")):
        if not isinstance(rule.get(key, kind()), kind):
            raise RuleError(f"{key} must be {name}")
    for name, value in rule.get("params", {}).items():
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not value > 0:
            raise RuleError(f"params.{name} must be more than 0")
    _check_test(rule["condition"], "threshold", "condition")
    for test in rule.get("preconditions", []):
        _check_test(test, "value", "preconditions")
