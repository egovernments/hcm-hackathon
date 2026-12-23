"""Make the package of a checked plan: everything a reader needs, without our database (Ch 13.3).

Personal data: only cells of columns that feed the plan are copied, never whole rows, and people are HCM
user ids (D8).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    CampaignTemplate,
    FileSheet,
    Issue,
    IssueSeverity,
    IssueStatus,
    LocationLevel,
    Microplan,
    Slot,
    UploadedFile,
)
from app.domain import package as p
from app.domain.actor import Actor
from app.domain.profile import PlaceKind, Profile
from app.services.calculation.numbers import PlanValue, Values
from app.services.integrity.checks import CheckRun
from app.services.integrity.source import load_source
from app.services.issues.guide import step_of
from app.services.mapping.sheets import plan_profile
from app.services.outside_data.queries import list_datasets
from app.services.planning.extras import extras_of
from app.services.planning.fields import LEVELS_WITH_NUMBERS, PlanFields
from app.services.planning.queries import PlanView, places_query, plan_view
from app.services.planning.rates import rate_rows
from app.services.planning.store import load_values


def build_package(
    session: Session, plan: Microplan, run: CheckRun, *, version: int, actor: Actor
) -> p.MicroplanPackage:
    profile, view = plan_profile(session, plan), plan_view(session, plan)
    values = load_values(session, plan.id)
    measures = {m["field"]: _measure(m) for m in profile.measures}
    geography = _geography(session, plan.id, values, measures)
    template = session.get_one(CampaignTemplate, plan.campaign_template_id)
    return p.MicroplanPackage(
        header=p.Header(
            plan_id=plan.id,
            plan_version=version,
            name=plan.name,
            tenant_id=plan.tenant_id,
            template=p.Template(code=template.code, version=template.version, label=template.label),
            scope=p.Area(
                boundary_code=plan.boundary_code, boundary_type=plan.boundary_type, name=plan.boundary_name
            ),
            generated_at=datetime.now(UTC),
            finalised_by=actor.id,
            change_log_seq=run.change_log_seq,
            headline=_headline(profile, view, measures),
        ),
        dictionary=_dictionary(profile, measures),
        geography=geography,
        strategy=_strategy(session, plan.id, profile),
        results=_results(plan.id, geography, values, view, measures),
        quality=_quality(session, plan.id, run, geography),
        lineage=_lineage(session, plan.id, values),
    )


# ---------------------------------------------------------------- what the words mean
def _measure(spec: dict[str, Any]) -> p.Measure:
    return p.Measure(**{key: spec.get(key) for key in p.Measure.model_fields})


def _headline(profile: Profile, view: PlanView, measures: dict[str, p.Measure]) -> list[p.HeadlineNumber]:
    totals = {measures[t.field].code: t for t in view.totals}
    return [
        p.HeadlineNumber(measure=code, label=t.label, unit=t.unit, value=_tidy(t.value))
        for code in profile.totals_headline
        if (t := totals.get(code))
    ]


def _dictionary(profile: Profile, measures: dict[str, p.Measure]) -> p.Dictionary:
    fields = PlanFields(profile)
    columns = {key: c for level in LEVELS_WITH_NUMBERS for key, c in fields.from_file(level).items()}
    words = ("units", "target_groups", "products", "roles", "activities")
    return p.Dictionary(
        measures=list(measures.values()),
        fields=[
            p.FieldDef(field=key, description=c.description, unit=c.unit, codes=c.values)
            for key, c in columns.items()
            if key not in measures
        ],
        **{word: profile.dictionary.get(word, []) for word in words},
    )


def _strategy(session: Session, microplan_id: str, profile: Profile) -> p.Strategy:
    return p.Strategy(
        rates=[
            p.Rate(
                key=r.key,
                category=r.category,
                value=r.value,
                unit=r.unit,
                template_value=r.default_value,
                source=r.source.value,
                location_id=r.location_id,
                is_confirmed=r.is_confirmed,
                note=r.note,
            )
            for r in rate_rows(session, microplan_id)
        ],
        formulas=[
            p.Formula(field=f.output, level=f.level.value, expression=f.expression) for f in profile.formulas
        ],
    )


# ---------------------------------------------------------------- places and their numbers
def _geography(
    session: Session, microplan_id: str, values: dict[str, Values], measures: dict[str, p.Measure]
) -> p.Geography:
    """Also what is known about a place and is not a measure, such as the vehicle of a site."""
    geography = p.Geography(areas=[], sites=[], settlements=[])
    extras = extras_of(session, microplan_id)
    for place, _, _, latitude, longitude in session.execute(places_query(microplan_id)):
        common: dict[str, Any] = {
            "id": place.id,
            "name": place.name,
            "boundary_code": place.boundary_code,
            "parent_id": place.parent_id,
            "latitude": latitude,
            "longitude": longitude,
            "added_by": place.added_by,
        }
        if place.level not in LEVELS_WITH_NUMBERS:
            geography.areas.append(p.Place(**common))
            continue
        common["attributes"] = {
            field: p.Value(**_as_value(place.id, v))
            for field, v in values.get(place.id, {}).items()
            if field not in measures
        }
        if place.level is LocationLevel.SITE:
            site = p.Site(
                **common, located_in_id=place.located_in_id, is_temporary=place.is_temporary, serves=[]
            )
            geography.sites.append(site)
        else:
            village = p.Settlement(
                **common,
                served_by_id=place.served_by_id,
                moved_by=place.moved_by,
                extras=extras.get(place.id, {}),
            )
            geography.settlements.append(village)
    sites = {s.id: s for s in geography.sites}
    for village in geography.settlements:
        sites[village.served_by_id].serves.append(village.id)
    return geography


def _as_value(location_id: str, v: PlanValue) -> dict[str, Any]:
    return {
        "value": v.final_value,
        "unit": v.unit,
        "origin": v.chosen,
        "file_value": v.file_value if v.file_value != v.final_value else None,
        "reason": v.user_reason if v.chosen is Slot.USER else None,
        "flags": sorted(v.flags),
        "source": _cell_key(location_id, v) if v.source_row_id else None,
    }


def _cell_key(location_id: str, v: PlanValue) -> str:
    return f"{location_id}:{v.field}"


def _results(
    microplan_id: str,
    geography: p.Geography,
    values: dict[str, Values],
    view: PlanView,
    measures: dict[str, p.Measure],
) -> dict[str, list[p.Fact]]:
    """Every number of every place, then the totals of the health areas and of the plan."""
    results: dict[str, list[p.Fact]] = {m.section: [] for m in measures.values()}
    kinds = ((PlaceKind.SETTLEMENT, geography.settlements), (PlaceKind.DELIVERY_POINT, geography.sites))
    for kind, places in kinds:
        for place in places:
            for field, v in values.get(place.id, {}).items():
                if measure := measures.get(field):
                    is_sum = measure.level != kind
                    fact = p.Fact(
                        measure=measure.code, entity=place.id, rollup=is_sum, **_as_value(place.id, v)
                    )
                    results[measure.section].append(fact)
    sums = [(area.location_id, field, n) for area in view.areas for field, n in area.values.items()]
    sums += [(microplan_id, total.field, total.value) for total in view.totals]
    for entity, field, number in sums:
        m = measures[field]
        results[m.section].append(
            p.Fact(
                measure=m.code,
                entity=entity,
                rollup=True,
                value=_tidy(number),
                unit=m.unit,
                origin="computed",
            )
        )
    return results


# ---------------------------------------------------------------- how far to trust it
def _quality(session: Session, microplan_id: str, run: CheckRun, geography: p.Geography) -> p.Quality:
    issues = session.scalars(
        select(Issue).where(Issue.microplan_id == microplan_id).order_by(Issue.created_at, Issue.id)
    ).all()
    places = {place.id for place in (*geography.sites, *geography.settlements)}
    in_doubt: set[str] = set()
    for i in issues:
        if i.status is IssueStatus.OPEN and i.severity is not IssueSeverity.INFO:
            in_doubt |= _texts([i.location_id, i.evidence])  # one warning can be about many places
    return p.Quality(
        score=round(1 - len(in_doubt & places) / len(places), 2),
        coverage=next(r.actual for r in run.results if r.name == "coverage"),
        integrity_run=run.number,
        checks=[
            p.Check(
                name=r.name,
                is_hard=r.is_hard,
                passed=r.passed,
                expected=r.expected,
                actual=r.actual,
                failures=r.failures,
            )
            for r in run.results
        ],
        issues=[
            p.PlanIssue(
                id=i.id,
                type=i.type.value,
                severity=i.severity.value,
                rule=i.rule,
                message=i.message,
                entity=i.location_id,
                field=i.field,
                status=i.status.value,
                decision_note=i.decision_note,
                decided_by=i.decided_by,
                decided_at=i.decided_at,
                step=step_of(i.rule),
                asked_team_at=i.asked_team_at,
            )
            for i in issues
        ],
        outside_data=[
            p.OutsideData(
                source=d.source.value,
                label=d.label,
                data_year=d.data_year,
                record_count=d.record_count,
                licence=d.licence,
                sha256=d.sha256,
            )
            for d in list_datasets(session, microplan_id)
        ],
    )


def _texts(value: Any) -> set[str]:
    """Every text in a JSON value."""
    if isinstance(value, dict):
        value = list(value.values())
    if isinstance(value, list):
        return set().union(*map(_texts, value))
    return {value} if isinstance(value, str) else set()


def _lineage(session: Session, microplan_id: str, values: dict[str, Values]) -> p.Lineage:
    """The cell behind every file value. The checks have read them all: none is missing."""
    source = load_source(session, microplan_id)
    row_of = {row.id: (sheet_id, row) for sheet_id, sheet in source.items() for row in sheet.rows.values()}
    cells = {}
    for location_id, of_place in values.items():
        for v in of_place.values():
            if v.source_row_id is None:
                continue
            sheet_id, row = row_of[v.source_row_id]
            cell = v.filled_down_from or f"{v.source_column}{row.number}"
            _, text = source[sheet_id].at(cell)
            cells[_cell_key(location_id, v)] = p.SourceCell(source=sheet_id, cell=cell, text=text)
    files = session.execute(
        select(FileSheet.id, FileSheet.sheet_name, UploadedFile.original_name, UploadedFile.sha256)
        .join(UploadedFile, FileSheet.uploaded_file_id == UploadedFile.id)
        .where(FileSheet.id.in_(source))
        .order_by(UploadedFile.created_at, FileSheet.sheet_index)
    )
    sources = {id_: p.Source(file=file, sheet=sheet, sha256=sha) for id_, sheet, file, sha in files}
    return p.Lineage(sources=sources, cells=cells)


def _tidy(number: float) -> float | int:
    """4281.0 -> 4281"""
    return int(number) if float(number).is_integer() else number
