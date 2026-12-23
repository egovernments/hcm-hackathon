"""The sandbox source is tested on made-up rows in the shape the queries return. No database is used."""
from datetime import date

from app import grid, planner, sandbox

LAT, LON = 25.0, 85.0
CELL = grid.cell(LAT, LON)
CFG = {
    "schema": "bo", "cells": [CELL], "maxHouseholds": 2, "workersPerProgramme": 1, "stockScale": 1.0,
    "programmes": [
        {"id": "SMC", "name": "SMC", "projectType": "MR-DN", "primary": True, "localities": ["A_1_1"],
         "staffBoundaries": ["A_1"], "needsColdChain": False, "carryUnits": 0.1},
        {"id": "ITN", "name": "Nets", "projectType": "Bednet", "localities": ["I_9_9"], "staffBoundaries": ["I_9"],
         "needsColdChain": False, "carryUnits": 3.0},
        {"id": "POLIO", "name": "Polio", "projectType": "POLIO", "added": True, "sameAreaAs": "SMC",
         "hierarchyType": "ADMIN", "beneficiaryType": "INDIVIDUAL", "needsColdChain": True, "carryUnits": 0.2,
         "rules": [{"condition": "0<=age<59", "product": "bOPV", "quantity": 1}], "stock": {"bOPV": 5}},
    ],
    "capabilities": {"byRole": {
        "DISTRIBUTOR": {"transport": "FOOT", "rangeKm": 5, "coldChain": False, "carryCapacity": 12, "maxVisitsPerDay": 4},
        "HEALTH_FACILITY_WORKER": {"transport": "MOTORBIKE", "rangeKm": 25, "coldChain": True, "carryCapacity": 20,
                                   "maxVisitsPerDay": 5, "alsoQualifiedFor": ["POLIO"]}}},
}
SMC_TYPE = {"beneficiaryType": "INDIVIDUAL", "cycles": [{"deliveries": [{"doseCriteria": [
    {"condition": "3<=ageandage<=11", "ProductVariants": [{"name": "SPAQ 1", "quantity": 1, "productVariantId": "PV1"}]},
    {"condition": "12<=ageandage<=59", "ProductVariants": [{"name": "SPAQ 2", "quantity": 1, "productVariantId": "PV2"}]}]}]}]}
ITN_TYPE = {"beneficiaryType": "HOUSEHOLD", "cycles": [{"deliveries": [{"doseCriteria": [
    {"condition": "MIN(CEIL(memberCount/2), 4)",
     "ProductVariants": [{"name": "Net", "quantity": 1, "productVariantId": "PV3"}]}]}]}]}
ROWS = {
    "households": [("h1", 3, LAT, LON, "A_1_1"), ("h2", 5, LAT, LON, "A_1_1"), ("h3", 2, LAT, LON, "A_1_1"),
                   ("n1", 4, LAT, LON, "I_9_9"), ("far", 4, LAT + 1, LON, "I_9_9")],
    "members": [("h1", "c1", date(2026, 3, 1), "FEMALE"), ("h1", "a1", date(1990, 1, 1), "MALE"),
                ("h2", "c2", date(2024, 6, 1), "MALE")],
    "projects": [("p-smc", "MR-DN", "A_1", SMC_TYPE, "ADMIN"), ("p-itn", "Bednet", "I_9", ITN_TYPE, "ITN")],
    "staff": [("p-smc", "u-hfw", ["HEALTH_FACILITY_WORKER"]), ("p-smc", "u-d1", ["DISTRIBUTOR"]),
              ("p-smc", "u-d2", ["DISTRIBUTOR"]), ("p-smc", "u-wm", ["WAREHOUSE_MANAGER"]),
              ("p-itn", "u-n1", ["DISTRIBUTOR"])],
    "facilities": [("p-smc", "f-hf", "Health Facility"), ("p-itn", "f-hub", "Distribution Hub")],
    "stock": [("f-hf", "PV1", "SPAQ 1", "RECEIVED", 50), ("f-hf", "PV2", "SPAQ 2", "RECEIVED", 50),
              ("f-hf", "PV2", "SPAQ 2", "DISPATCHED", 40), ("f-hub", "PV3", "ITN", "DISPATCHED", 9)],
}


def build():
    return sandbox.assemble(CFG, ROWS, date(2026, 12, 22))


def test_programmes_keep_their_own_hierarchy_and_rules():
    state = build()
    assert state.programmes["SMC"].hierarchy_type == "ADMIN" and state.programmes["ITN"].hierarchy_type == "ITN"
    assert state.programmes["ITN"].beneficiary_type == "HOUSEHOLD"
    assert [r["condition"] for r in state.programmes["SMC"].rules] == ["3<=ageandage<=11", "12<=ageandage<=59"]
    assert state.programmes["POLIO"].cells == state.programmes["SMC"].cells == {CELL}


def test_only_the_primary_programmes_households_are_planned_and_capped():
    state = build()
    planned = sorted(h.id for h in state.households.values() if h.planned)
    assert planned == ["h1", "h2"]                       # capped at maxHouseholds
    assert "h3" not in state.households and "far" not in state.households
    assert state.households["n1"].planned is False       # another programme's record: a possible duplicate only
    assert [m.age_months for m in state.households["h1"].members][0] == 9


def test_workers_get_programme_from_hcm_and_the_rest_from_the_table():
    state = build()
    assert "u-wm" not in state.workers                   # warehouse managers do not deliver
    assert state.workers["u-hfw"].interventions == ["MR-DN", "POLIO"] and state.workers["u-hfw"].cold_chain
    assert state.workers["u-n1"].interventions == ["Bednet"]
    assert sum(1 for w in state.workers.values() if w.interventions == ["MR-DN"]) == 0   # the cap of one is used up


def test_stock_is_what_the_pick_up_point_received_plus_added_stock():
    state = build()
    assert state.facilities["f-hf"].stock == {"SPAQ 1": 50, "SPAQ 2": 50, "bOPV": 5}
    assert state.facilities["f-hub"].stock == {"Net": 9}
    assert state.facilities["f-hf"].location_estimated


def test_the_assembled_area_can_be_planned():
    state = build()
    for p in state.programmes.values():
        planner.post_request(state, p.id, p.cells, "2026-12-23", 2, p.id)
    planner.plan(state, "2026-12-23", 2)
    by_programme = {t.programme_id for t in state.tasks.values()}
    assert by_programme == {"SMC", "POLIO", "ITN"}
    nets = {t.household_id: t.quantity for t in state.tasks.values() if t.programme_id == "ITN"}
    assert nets == {"h1": 2, "h2": 3}                    # MIN(CEIL(members/2), 4)
    assert all(t.reason for t in state.tasks.values() if t.state == "UNASSIGNED")
