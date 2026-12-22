"""Turn mapped sheets into records (Layer 1, steps 4-5): row types, fill-down, PII drop, normalisation.

A *record* is one village row: ``{"record_id", "values": {field: value}, "lineage": {field: Lineage}}``.

TODO(extract owner):
* detect subtotal rows by sum-check (today: a "total" label in a name column)
* merge several files of a batch; flag the same village in two files (D6)
* richer number parsing ("1 234", "1.234,5"), units
"""

from __future__ import annotations

from typing import Any

from microplanner.domain.models import Lineage, new_id
from microplanner.domain.profile import Profile
from microplanner.ingest.mapping import SheetMapping, norm
from microplanner.ingest.reader import RawSheet

FILL_DOWN_FIELDS = ("health_area", "site", "residence_type", "transport_mode")


def to_number(raw: Any) -> float | int | None:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int | float):
        return int(raw) if float(raw).is_integer() else float(raw)
    text = str(raw).replace("\u00a0", "").replace(" ", "").replace(",", ".")
    try:
        value = float(text)
    except ValueError:
        return None
    return int(value) if value.is_integer() else value


def extract_records(sheet: RawSheet, mapping: SheetMapping, profile: Profile) -> dict[str, Any]:  # noqa: PLR0912
    """Return {"records": [...], "excluded": [{"row", "reason"}], "dropped_pii_cells": int}."""
    cols = [c for c in mapping.columns if c.field not in {"unmapped"}]
    records: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    pii_cells = 0
    carry: dict[str, tuple[Any, Lineage]] = {}

    for r in range(mapping.header_row + 1, len(sheet.rows)):
        row = sheet.rows[r]
        values: dict[str, Any] = {}
        lineage: dict[str, dict[str, Any]] = {}
        for col in cols:
            raw = row[col.col_index] if col.col_index < len(row) else None
            if col.field == "pii":
                pii_cells += raw not in (None, "")
                continue  # D8: never stored
            if raw in (None, ""):
                continue
            spec = profile.columns[col.field]
            transforms = ["trim"]
            value: Any = str(raw).strip()
            if spec.type == "number":
                value, transforms = to_number(raw), ["to_number"]
            elif spec.type == "enum" and spec.glossary:
                glossary = {norm(k): v for k, v in profile.glossary.get(spec.glossary, {}).items()}
                mapped = glossary.get(norm(raw))
                if mapped:
                    value, transforms = mapped, ["trim", f"glossary:{spec.glossary}"]
            ln = Lineage(
                lineage_id=new_id("L"),
                file_id=sheet.file_id,
                sheet=sheet.sheet,
                cell=sheet.cell_ref(r, col.col_index),
                raw=str(raw),
                transforms=transforms,
            )
            values[col.field] = value
            lineage[col.field] = ln.model_dump(mode="json")

        name = str(values.get("settlement", ""))
        if not values:
            excluded.append({"row": r + 1, "reason": "empty"})
            continue
        if "total" in norm(name) or any("total" in norm(values.get(f, "")) for f in ("site", "health_area")):
            excluded.append({"row": r + 1, "reason": "subtotal"})
            continue
        for f in FILL_DOWN_FIELDS:  # group cells are often only on the first row of a block
            if f in values:
                carry[f] = (values[f], Lineage.model_validate(lineage[f]))
            elif f in carry:
                values[f] = carry[f][0]
                ln = carry[f][1].model_copy(update={"lineage_id": new_id("L")})
                ln.transforms = [*ln.transforms, f"fill_down:{ln.cell}"]
                lineage[f] = ln.model_dump(mode="json")
        if not name or values.get("population") is None:
            excluded.append({"row": r + 1, "reason": "no_settlement_or_population"})
            continue
        records.append(
            {"record_id": f"{sheet.file_id}:{sheet.sheet}:{r + 1}", "values": values, "lineage": lineage}
        )
    return {"records": records, "excluded": excluded, "dropped_pii_cells": pii_cells}
