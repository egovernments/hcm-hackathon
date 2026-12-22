"""Planning engine (Layer 3): run profile formulas over the plan and fill ``FieldValue.computed``.

Pure function over plain dicts: no LangGraph, no I/O. Rules:
* Inputs are each value's *effective* value (submitted / computed / override as chosen).
* A computed field follows the formula unless the user chose otherwise (D7):
  - no submitted value                    -> chosen = computed
  - submitted == computed                 -> chosen = computed (formula-backed)
  - submitted != computed                 -> keep the user's/file's choice and flag ``mismatch``
* Site (delivery point) formulas can use ``sum_<field>`` over the settlements it serves.
* Formulas can read reference tables with ``lookup('table', key, 'column')`` (profile ``lookups``).
"""

from __future__ import annotations

import copy
from collections.abc import Callable
from typing import Any

from microplanner.domain.models import EntityKind, FieldValue, ValueChoice
from microplanner.domain.profile import Profile
from microplanner.services.calculation.formulas import FormulaError, evaluate

FieldValues = dict[str, dict[str, dict[str, Any]]]


def _effective(fvs: FieldValues, entity_id: str) -> dict[str, Any]:
    return {f: FieldValue.model_validate(v).effective for f, v in fvs.get(entity_id, {}).items()}


def _apply(fvs: FieldValues, entity_id: str, field: str, value: Any) -> None:
    fv = FieldValue.model_validate(fvs.setdefault(entity_id, {}).get(field, {}))
    fv.computed = value
    if fv.chosen is not ValueChoice.OVERRIDE:
        if fv.submitted is None or fv.submitted == value:
            fv.chosen = ValueChoice.COMPUTED
            fv.flags = [f for f in fv.flags if f != "mismatch"]
        elif "mismatch" not in fv.flags:
            fv.flags.append("mismatch")
    fvs[entity_id][field] = fv.model_dump(mode="json")


def _lookup_fn(profile: Profile) -> Callable[[str, Any, str], Any]:
    def lookup(table: str, key: Any, column: str) -> Any:
        if table not in profile.lookups:
            raise FormulaError(f"no lookup table {table!r}")
        value = profile.lookup(table, str(key), column)
        if value is None:
            raise FormulaError(f"{key!r} not found in lookup table {table!r}")
        return value

    return lookup


def recalculate(
    entities: list[dict[str, Any]],
    service_links: dict[str, str],
    field_values: FieldValues,
    assumptions: dict[str, dict[str, Any]],
    profile: Profile,
) -> tuple[FieldValues, list[dict[str, Any]]]:
    """Return (new field values, errors). ``service_links`` maps settlement_id -> delivery_point_id."""
    fvs = copy.deepcopy(field_values)
    errors: list[dict[str, Any]] = []
    base_env = {k: a["value"] for k, a in assumptions.items()}
    functions = {"lookup": _lookup_fn(profile)}

    by_kind: dict[EntityKind, list[str]] = {k: [] for k in EntityKind}
    for e in entities:
        by_kind[EntityKind(e["kind"])].append(e["entity_id"])

    def run(level: EntityKind, entity_id: str, extra_env: dict[str, Any]) -> None:
        for formula in (f for f in profile.formulas if f.level is level):
            env = {**base_env, **extra_env, **_effective(fvs, entity_id)}
            try:
                _apply(fvs, entity_id, formula.output, evaluate(formula.expression, env, functions))
            except FormulaError as exc:
                errors.append({"entity_id": entity_id, "field": formula.output, "error": str(exc)})

    for sid in by_kind[EntityKind.SETTLEMENT]:
        run(EntityKind.SETTLEMENT, sid, {})

    for dp in by_kind[EntityKind.DELIVERY_POINT]:
        served = [s for s, d in service_links.items() if d == dp]
        sums: dict[str, Any] = {}
        for sid in served:
            for field, value in _effective(fvs, sid).items():
                if isinstance(value, int | float) and not isinstance(value, bool):
                    sums[f"sum_{field}"] = sums.get(f"sum_{field}", 0) + value
        run(EntityKind.DELIVERY_POINT, dp, sums)

    return fvs, errors
