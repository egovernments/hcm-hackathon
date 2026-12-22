"""Turn a mapped sheet into clean village records (Layer 1, steps 4-5).

Walks the sheet row by row, below the header, and for each row:

1. **Drops personal data** (columns mapped to ``pii``): counted, never stored (D8).
2. **Cleans each cell**: numbers are parsed ("1 200" -> 1200), category values become their allowed code
   using the confirmed value map ("Motor bike" -> "motorbike"), text is trimmed. Every value gets a
   :class:`Lineage` pointing at its exact cell, so the gate can prove nothing was invented (D2).
3. **Skips rows that are not villages**: empty rows, subtotal rows ("Total ..."), rows without a village
   name or population. Each skipped row is listed in ``excluded`` with the reason.
4. **Fill-down**: group columns (health area, site, residence type, transport) are often written only on
   the first row of a block. A blank means "same as above"; the copied value keeps the original cell's
   lineage plus a ``fill_down:<cell>`` mark.

A *record* is one village:
``{"record_id": "F1:sheet:4", "values": {field: value}, "lineage": {field: Lineage}}``.

TODO(extract owner):
* detect subtotal rows by sum-check (today: a "total" label)
* merge several files of a batch; flag the same village in two files (D6)
* richer number parsing ("1.234,5"), units
"""

from __future__ import annotations

from typing import Any

from microplanner.adapters.file_readers.base import RawSheet
from microplanner.domain.models import Lineage
from microplanner.domain.profile import Profile
from microplanner.services.ingestion.column_mapping import UNMAPPED, SheetMapping
from microplanner.utils.ids import new_id
from microplanner.utils.numbers import to_number
from microplanner.utils.text import norm

FILL_DOWN_FIELDS = ("health_area", "site", "residence_type", "transport_mode")
LABEL_FIELDS = ("settlement", "site", "health_area")


def clean_cell(raw: Any, field: str, mapping: SheetMapping, profile: Profile) -> tuple[Any, list[str]]:
    """One cell -> (clean value, transforms applied)."""
    spec = profile.columns[field]
    if spec.type == "number":
        return to_number(raw), ["to_number"]
    text = str(raw).strip()
    if spec.type == "enum":
        vm = mapping.value_code(field, text)
        if vm and vm.code:
            return vm.code, ["trim", f"value_map:{vm.method}"]
        return text, ["trim", "unrecognised_value"]
    return text, ["trim"]


def extract_records(sheet: RawSheet, mapping: SheetMapping, profile: Profile) -> dict[str, Any]:
    """Return {"records": [...], "excluded": [{file_id, sheet, row, reason}], "dropped_pii_cells": int}."""
    cols = [c for c in mapping.columns if c.field != UNMAPPED]
    records: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    pii_cells = 0
    carry: dict[str, tuple[Any, Lineage]] = {}  # last seen value per fill-down field

    def skip(r: int, reason: str) -> None:
        excluded.append({"file_id": sheet.file_id, "sheet": sheet.sheet, "row": r + 1, "reason": reason})

    for r in range(mapping.header_row + 1, len(sheet.rows)):
        row = sheet.rows[r]
        values: dict[str, Any] = {}
        lineage: dict[str, dict[str, Any]] = {}

        # 1-2. read and clean every mapped cell of this row
        for col in cols:
            raw = row[col.col_index] if col.col_index < len(row) else None
            if col.field == "pii":
                pii_cells += raw not in (None, "")
                continue  # D8: never stored
            if raw in (None, "") or not str(raw).strip():
                continue
            value, transforms = clean_cell(raw, col.field, mapping, profile)
            values[col.field] = value
            lineage[col.field] = Lineage(
                lineage_id=new_id("L"),
                file_id=sheet.file_id,
                sheet=sheet.sheet,
                cell=sheet.cell_ref(r, col.col_index),
                raw=str(raw),
                transforms=transforms,
            ).model_dump(mode="json")

        # 3. rows that are not villages
        if not values:
            skip(r, "empty")
            continue
        if any("total" in norm(values.get(f, "")) for f in LABEL_FIELDS):
            skip(r, "subtotal")
            continue

        # 4. fill-down of group columns
        for f in FILL_DOWN_FIELDS:
            if f in values:
                carry[f] = (values[f], Lineage.model_validate(lineage[f]))
            elif f in carry:
                values[f] = carry[f][0]
                ln = carry[f][1].model_copy(update={"lineage_id": new_id("L")})
                ln.transforms = [*ln.transforms, f"fill_down:{ln.cell}"]
                lineage[f] = ln.model_dump(mode="json")

        if not values.get("settlement") or values.get("population") is None:
            skip(r, "no_settlement_or_population")
            continue
        records.append(
            {"record_id": f"{sheet.file_id}:{sheet.sheet}:{r + 1}", "values": values, "lineage": lineage}
        )
    return {"records": records, "excluded": excluded, "dropped_pii_cells": pii_cells}
