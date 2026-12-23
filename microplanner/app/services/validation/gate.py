"""Reconciliation gate (Layer 1 step 9, decision D2): prove no value was invented or lost.

Pure code, no AI. A failed gate blocks the plan.

TODO(gate owner): row accounting per sheet (data rows = records + excluded), per-column totals for
every numeric field, "AI touched only labels" check once mapping logs which fields the LLM decided.
"""

from __future__ import annotations

from typing import Any

from app.domain.models import FieldValue
from app.utils.numbers import to_number


def run_gate(
    records: list[dict[str, Any]],
    field_values: dict[str, dict[str, dict[str, Any]]],
    lineage: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []

    # 1. cell round-trip: every submitted value equals its raw cell after its logged transforms
    bad = []
    for eid, fields in field_values.items():
        for field, raw_fv in fields.items():
            fv = FieldValue.model_validate(raw_fv)
            if fv.submitted is None:
                continue
            ln = lineage.get(fv.lineage_id or "")
            if ln is None:
                bad.append({"entity_id": eid, "field": field, "problem": "orphan (no lineage)"})
                continue
            if "to_number" in ln["transforms"] and to_number(ln["raw"]) != fv.submitted:
                bad.append({"entity_id": eid, "field": field, "cell": ln["cell"]})
    checks.append({"check": "cell_round_trip", "passed": not bad, "failures": bad})

    # 2. population total: file records vs plan settlements
    file_total = sum(r["values"].get("population") or 0 for r in records)
    plan_total = sum(
        FieldValue.model_validate(f["population"]).submitted or 0
        for f in field_values.values()
        if "population" in f
    )
    checks.append(
        {
            "check": "population_total",
            "passed": file_total == plan_total,
            "file": file_total,
            "plan": plan_total,
        }
    )

    # 3. nothing read is not "nothing wrong": without this, 0 = 0 would pass
    checks.append({"check": "has_villages", "passed": bool(records), "count": len(records)})

    return {"passed": all(c["passed"] for c in checks), "checks": checks}
