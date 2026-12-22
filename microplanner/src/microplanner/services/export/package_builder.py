"""Build the MicroplanPackage (our fixed output) from plan data. Pure function.

TODO(export owner): roll-ups per boundary level, schedule, cost section, comparison & missed settlements,
then HCM exporters (project-factory templates / plan-service) that READ this package.
"""

from __future__ import annotations

from typing import Any

from microplanner.domain.models import FieldValue, IssueStatus, MatchStatus
from microplanner.domain.package import (
    Dictionary,
    Fact,
    Geography,
    Header,
    MeasureDef,
    MicroplanPackage,
    Quality,
    Results,
    Strategy,
)
from microplanner.domain.profile import Profile
from microplanner.utils.ids import now_iso


def build_package(state: dict[str, Any], profile: Profile) -> MicroplanPackage:
    entities = state["entities"]
    fvs = state["field_values"]
    kind_of = {e["entity_id"]: e["kind"] for e in entities}

    results = Results()
    for m in profile.measures:
        for eid, fields in fvs.items():
            if kind_of.get(eid) != m["level"] or m["field"] not in fields:
                continue
            fv = FieldValue.model_validate(fields[m["field"]])
            fact = Fact(
                measure=m["code"],
                entity=eid,
                value=fv.effective,
                unit=m["unit"],
                origin=fv.chosen.value,
                lineage=fv.lineage_id,
                formula=f"{m['level']}.{m['field']}" if fv.chosen.value == "computed" else None,
            )
            getattr(results, m["section"]).append(fact)

    issues = state.get("issues", [])
    open_entities = {i.get("entity_id") for i in issues if i["status"] == IssueStatus.OPEN.value}
    values_total = sum(len(f) for f in fvs.values()) or 1
    open_values = sum(len(fvs.get(e, {})) for e in open_entities if e)
    settlement_matches = [m for m in state.get("boundary_matches", []) if m["level"] == "settlement"]
    matched = sum(m["status"] == MatchStatus.MATCHED.value for m in settlement_matches)

    return MicroplanPackage(
        header=Header(
            plan_id=state["plan_id"],
            name=state["plan_name"],
            tenant=state["tenant_id"],
            campaign_type=profile.profile_id,
            profile_version=profile.version,
            scope_boundary=state["scope_boundary_code"],
            generated_at=now_iso(),
            totals_headline=profile.totals_headline,
        ),
        dictionary=Dictionary(
            **{k: v for k, v in profile.dictionary.items() if k in Dictionary.model_fields},
            vehicles=[{"code": c} for c in profile.lookups.get("vehicle", {}).get("rows", {})],
            measures=[
                MeasureDef(
                    code=m["code"], label=m["label"], section=m["section"], unit=m["unit"], level=m["level"]
                )
                for m in profile.measures
            ],
        ),
        geography=Geography(
            boundaries=[e for e in entities if e["kind"] == "area"],
            settlements=[e for e in entities if e["kind"] == "settlement"],
            sites=[
                {**e, "serves": [s for s, d in state["service_links"].items() if d == e["entity_id"]]}
                for e in entities
                if e["kind"] == "delivery_point"
            ],
        ),
        strategy=Strategy(
            assumptions=list(state["assumptions"].values()),
            formulas=[f.model_dump(mode="json") for f in profile.formulas],
            lookups=[{"key": k, **v} for k, v in profile.lookups.items()],
        ),
        results=results,
        quality=Quality(
            score=round(1 - open_values / values_total, 3),
            coverage={
                "settlements_matched": round(matched / len(settlement_matches), 3)
                if settlement_matches
                else 0.0
            },
            gate=state.get("gate", {}),
            issues=issues,
        ),
        lineage={k: v for k, v in state.get("lineage", {}).items()},
    )
