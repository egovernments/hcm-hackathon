"""create_plan_from_ingest: records + boundary matches + profile -> canonical plan data (Layer 2).

Facts come from the file (``FieldValue.submitted`` + lineage). Strategy comes from the profile (D10).
"""

from __future__ import annotations

from typing import Any

from microplanner.domain.models import (
    BoundaryMatch,
    Entity,
    EntityKind,
    FieldValue,
    MatchStatus,
    ValueChoice,
    stable_id,
)
from microplanner.domain.profile import Profile

SETTLEMENT_FIELDS = ("population", "residence_type", "distance_to_site_km", "lat", "lon")


def build_plan(
    records: list[dict[str, Any]],
    matches: list[dict[str, Any]],
    profile: Profile,
    scope_boundary_code: str,
    scope_name: str,
) -> dict[str, Any]:
    code_by_key = {
        m["record_key"]: m.get("boundary_code") for m in matches if m["status"] == MatchStatus.MATCHED.value
    }

    district = Entity(
        entity_id=stable_id(scope_boundary_code),
        kind=EntityKind.AREA,
        level="district",
        name=scope_name,
        boundary_code=scope_boundary_code,
    )
    entities: dict[str, Entity] = {district.entity_id: district}
    service_links: dict[str, str] = {}
    field_values: dict[str, dict[str, dict[str, Any]]] = {}
    lineage: dict[str, dict[str, Any]] = {}

    def put(entity_id: str, field: str, value: Any, ln: dict[str, Any] | None) -> None:
        fv = FieldValue(submitted=value, lineage_id=ln["lineage_id"] if ln else None)
        field_values.setdefault(entity_id, {})[field] = fv.model_dump(mode="json")
        if ln:
            lineage[ln["lineage_id"]] = ln

    for rec in records:
        vals, lns = rec["values"], rec["lineage"]
        ha_name = str(vals.get("health_area", "Unknown health area"))
        ha_id = stable_id(scope_boundary_code, ha_name)
        entities.setdefault(
            ha_id,
            Entity(
                entity_id=ha_id,
                kind=EntityKind.AREA,
                level="health_area",
                name=ha_name,
                parent_id=district.entity_id,
                boundary_code=code_by_key.get(ha_name),
            ),
        )
        site_name = str(vals.get("site") or f"{ha_name} (site)")
        dp_id = stable_id(scope_boundary_code, ha_name, "site", site_name)
        if dp_id not in entities:
            entities[dp_id] = Entity(
                entity_id=dp_id, kind=EntityKind.DELIVERY_POINT, level="site", name=site_name, parent_id=ha_id
            )
            default_mode = profile.defaults.get("delivery_point", {}).get("transport_mode")
            if default_mode:
                fv = FieldValue(computed=default_mode, chosen=ValueChoice.COMPUTED, flags=["profile_default"])
                field_values.setdefault(dp_id, {})["transport_mode"] = fv.model_dump(mode="json")
        if "transport_mode" in vals:
            put(dp_id, "transport_mode", vals["transport_mode"], lns.get("transport_mode"))

        village = str(vals["settlement"])
        sid = stable_id(scope_boundary_code, ha_name, village)
        n = 2
        while sid in entities:  # duplicates are kept and flagged by checks
            sid = stable_id(scope_boundary_code, ha_name, f"{village}-{n}")
            n += 1
        entities[sid] = Entity(
            entity_id=sid,
            kind=EntityKind.SETTLEMENT,
            level="settlement",
            name=village,
            parent_id=ha_id,
            boundary_code=code_by_key.get(f"{ha_name}/{village}"),
            lat=vals.get("lat"),
            lon=vals.get("lon"),
        )
        service_links[sid] = dp_id
        for f in SETTLEMENT_FIELDS:
            if f in vals:
                put(sid, f, vals[f], lns.get(f))

    assumptions = {a["key"]: dict(a) for a in profile.assumptions}
    return {
        "entities": [e.model_dump(mode="json") for e in entities.values()],
        "service_links": service_links,
        "field_values": field_values,
        "lineage": lineage,
        "assumptions": assumptions,
    }


def matches_as_dicts(matches: list[BoundaryMatch]) -> list[dict[str, Any]]:
    return [m.model_dump(mode="json") for m in matches]
