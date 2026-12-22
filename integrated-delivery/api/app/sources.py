"""Where programme, household, worker and facility data comes from.

sample  : synthetic records in sample/area.json, in the same shape. Safe to commit and run anywhere.
sandbox : the hackathon database (read-only). Rows are held in memory only and never written to disk.
"""
import json
from pathlib import Path

from . import grid
from .domain import Facility, Household, Member, Programme, State, Worker

SAMPLE_FILE = Path(__file__).resolve().parents[1] / "sample" / "area.json"


def _build(raw: dict, note: str) -> State:
    state = State(source_note=note)
    for p in raw["programmes"]:
        boundaries = {}
        for b in p["boundaries"]:
            cells = set(b.get("cells", []))
            if b.get("polygon"):
                cells |= grid.polygon_cells(b["polygon"])
            boundaries[b["code"]] = cells
        state.programmes[p["id"]] = Programme(
            id=p["id"], name=p["name"], intervention=p["intervention"], hierarchy_type=p["hierarchyType"],
            beneficiary_type=p["beneficiaryType"], rules=p["rules"], needs_cold_chain=p["needsColdChain"],
            carry_units=p["carryUnits"], boundaries=boundaries, hcm_project_id=p.get("hcmProjectId"),
        )
    for h in raw["households"]:
        members = [Member(m["id"], m.get("ageMonths"), m.get("gender")) for m in h.get("members", [])]
        state.households[h["id"]] = Household(
            id=h["id"], lat=h["latitude"], lon=h["longitude"], member_count=h["memberCount"], members=members,
            cell=grid.cell(h["latitude"], h["longitude"]),
            match_cell=grid.cell(h["latitude"], h["longitude"], grid.MATCH_RES),
            source_programme=h.get("sourceProgramme"),
        )
    for w in raw["workers"]:
        state.workers[w["id"]] = Worker(
            id=w["id"], role=w["role"], interventions=w["interventions"], transport=w["transport"],
            range_km=w["rangeKm"], cold_chain=w["coldChain"], carry_capacity=w["carryCapacity"],
            max_visits_per_day=w["maxVisitsPerDay"],
        )
    for f in raw["facilities"]:
        state.facilities[f["id"]] = Facility(
            id=f["id"], name=f["name"], kind=f["kind"], lat=f["latitude"], lon=f["longitude"], stock=dict(f["stock"]),
        )
    return state


def load_sample() -> State:
    return _build(json.loads(SAMPLE_FILE.read_text()), "Synthetic sample data, same shape as HCM records")


def load(settings) -> State:
    if settings.data_source == "sample":
        return load_sample()
    if settings.data_source == "sandbox":
        from .sandbox import load_sandbox  # imported here so the sample path needs no database driver
        return load_sandbox(settings)
    raise ValueError(f"DATA_SOURCE must be 'sample' or 'sandbox', not '{settings.data_source}'")
