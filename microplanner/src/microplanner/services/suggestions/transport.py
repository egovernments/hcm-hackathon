"""Smart suggestion example (Layer 5): a vehicle that needs far fewer trips.

Rules decide; the AI may only reword the message later. Each suggestion carries a ready-to-run command.

TODO(suggestions owner): terrain/density rules (Layer 4 inputs), cost & time trade-offs, AI explanation.
"""

from __future__ import annotations

import math
from typing import Any

from microplanner.domain.models import EntityKind, FieldValue, Issue, Severity
from microplanner.domain.profile import Profile
from microplanner.utils.ids import new_id


def transport_suggestions(
    entities: list[dict[str, Any]], field_values: dict[str, dict[str, dict[str, Any]]], profile: Profile
) -> list[Issue]:
    cfg = profile.suggestion_rules.get("transport")
    if not cfg:
        return []
    out = []
    for e in entities:
        if e["kind"] != EntityKind.DELIVERY_POINT.value:
            continue
        fv = {
            k: FieldValue.model_validate(v).effective for k, v in field_values.get(e["entity_id"], {}).items()
        }
        bales, mode, trips = fv.get("bales"), fv.get("transport_mode"), fv.get("trips")
        if not isinstance(bales, int | float) or not isinstance(trips, int | float) or not mode:
            continue
        best = None
        for vehicle in cfg["candidates"]:
            cap = profile.lookup("vehicle", vehicle, "bales_per_trip")
            if vehicle == mode or not cap:
                continue
            new_trips = math.ceil(bales / cap)
            if trips - new_trips >= cfg["min_trips_saved"] and (best is None or new_trips < best[1]):
                best = (vehicle, new_trips)
        if best:
            out.append(
                Issue(
                    issue_id=new_id("I"),
                    layer=5,
                    rule="transport_suggestion",
                    severity=Severity.INFO,
                    entity_id=e["entity_id"],
                    field="transport_mode",
                    message=(
                        f"{e['name']}: {bales} bales by {mode} = {trips} trips; {best[0]} needs {best[1]}."
                    ),
                    evidence={
                        "bales": bales,
                        "current": {"vehicle": mode, "trips": trips},
                        "proposed": {"vehicle": best[0], "trips": best[1]},
                    },
                    suggested_fix={
                        "command": "set_override",
                        "entity_id": e["entity_id"],
                        "field": "transport_mode",
                        "value": best[0],
                    },
                    dedupe_key=f"transport_suggestion:{e['entity_id']}",
                )
            )
    return out
