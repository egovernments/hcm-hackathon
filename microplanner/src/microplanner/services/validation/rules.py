"""Check rules (Layer 1 step 8 / Layer 3). Plugin registry: add a rule = add one decorated function.

A rule gets read-only plan data and returns Issues. It must not change anything.

TODO(checks owner): more rules - totals in the file vs sum of rows, #ERROR cells, missing transport,
population outliers vs neighbours, unlocated settlements (coverage).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from typing import Any

from microplanner.domain.models import EntityKind, FieldValue, Issue, MatchStatus, Severity
from microplanner.utils.ids import new_id

PlanData = dict[str, Any]
Rule = Callable[[PlanData], list[Issue]]
RULES: dict[str, Rule] = {}


def rule(name: str) -> Callable[[Rule], Rule]:
    def register(fn: Rule) -> Rule:
        RULES[name] = fn
        return fn

    return register


def _issue(rule_name: str, severity: Severity, message: str, **kw: Any) -> Issue:
    key = f"{rule_name}:{kw.get('entity_id')}:{kw.get('field')}"
    return Issue(
        issue_id=new_id("I"),
        layer=1,
        rule=rule_name,
        severity=severity,
        message=message,
        dedupe_key=key,
        **kw,
    )


@rule("duplicate_settlement")
def duplicate_settlement(plan: PlanData) -> list[Issue]:
    seen: dict[tuple[str | None, str], list[str]] = defaultdict(list)
    for e in plan["entities"]:
        if e["kind"] == EntityKind.SETTLEMENT.value:
            seen[(e["parent_id"], e["name"].strip().lower())].append(e["entity_id"])
    return [
        _issue(
            "duplicate_settlement",
            Severity.WARNING,
            f"'{ids[0].rsplit('/', 1)[-1]}' appears {len(ids)} times in the same health area.",
            entity_id=ids[0],
            evidence={"entities": ids},
        )
        for ids in seen.values()
        if len(ids) > 1
    ]


@rule("same_name_two_areas")
def same_name_two_areas(plan: PlanData) -> list[Issue]:
    parents: dict[str, set[str]] = defaultdict(set)
    for e in plan["entities"]:
        if e["kind"] == EntityKind.SETTLEMENT.value:
            parents[e["name"].strip().lower()].add(e["parent_id"])
    return [
        _issue(
            "same_name_two_areas",
            Severity.INFO,
            f"'{name}' appears under {len(p)} health areas; check it is not the same village.",
            evidence={"health_areas": sorted(p)},
        )
        for name, p in parents.items()
        if len(p) > 1
    ]


@rule("population_not_positive")
def population_not_positive(plan: PlanData) -> list[Issue]:
    out = []
    for eid, fields in plan["field_values"].items():
        if "population" in fields:
            value = FieldValue.model_validate(fields["population"]).effective
            if not isinstance(value, int | float) or value <= 0:
                out.append(
                    _issue(
                        "population_not_positive",
                        Severity.ERROR,
                        f"Population is {value!r}.",
                        entity_id=eid,
                        field="population",
                    )
                )
    return out


@rule("boundary_unmatched")
def boundary_unmatched(plan: PlanData) -> list[Issue]:
    return [
        _issue(
            "boundary_unmatched",
            Severity.WARNING,
            f"'{m['name_in_file']}' is not linked to a tenant boundary.",
            evidence={"record_key": m["record_key"], "candidates": m["candidates"]},
        )
        for m in plan.get("boundary_matches", [])
        if m["status"] in {MatchStatus.UNMATCHED.value, MatchStatus.SUGGESTED.value}
    ]


def run_checks(plan: PlanData, only: list[str] | None = None) -> list[Issue]:
    issues: list[Issue] = []
    for name, fn in RULES.items():
        if only is None or name in only:
            issues.extend(fn(plan))
    return issues
