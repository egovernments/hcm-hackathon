"""Turn query rows into insights: evidence, action, and whether it came back."""
import re


def _show(value):
    return f"{value:.1f}".rstrip("0").rstrip(".") if isinstance(value, float) else str(value)


def _fill(text, values):
    return re.sub(r"\{(\w+)\}", lambda m: _show(values[m.group(1)]), text)


def insights(rule, rows, campaign, yesterday):
    """yesterday maps (boundary, subject_key) to days_flagged for this rule.

    Returns (insights, skipped): every check is kept, triggered or not. Rows
    whose boundary isn't in the campaign (such as an unassigned login) are
    counted in skipped.
    """
    result, skipped = [], 0
    for row in rows:
        boundary = campaign.boundaries.get(row["boundary_code"])
        if not boundary:
            skipped += 1
            continue
        login = row.get("team_login", "")
        values = {**rule.get("params", {}), **row, "threshold": rule["condition"]["threshold"],
                  "hostTeam": campaign.teams_of(boundary["code"])}
        if "visitingTeam" in row:
            values["visitingTeam"] = ", ".join(
                campaign.team_names.get(t, t) for t in row["visitingTeam"].split(", "))
        team = campaign.team_names.get(login) or values.get("visitingTeam") or values["hostTeam"]
        before = yesterday.get((boundary["code"], login), 0)
        triggered = bool(row["triggered"])
        evidence = rule["evidence"]
        result.append({
            "rule_id": rule["ruleId"], "rule_version": rule["version"],
            "severity": rule["severity"], "rule_group": rule.get("group", ""),
            "boundary_code": boundary["code"], "locality": boundary["name"],
            "facility_code": boundary["facilityCode"],
            "subject_key": login, "team": team,
            "triggered": triggered,
            "over_threshold": bool(row["over_threshold"]),   # may be over and not triggered: a precondition is not met
            "days_flagged": before + 1 if triggered else 0,
            "cleared": bool(before) and not row["over_threshold"],
            "value": _show(row["value"]),
            "issue": _fill(rule["title"], values),
            "evidence_summary": _fill(evidence["summary"], values),
            "evidence_unit": _fill(evidence["unitLabel"], values),
            "evidence_threshold": _fill(evidence["thresholdLabel"], values),
            "evidence_context": _fill(evidence.get("context", ""), values),
            "action": _fill(rule["action"], values),
        })
    return result, skipped
