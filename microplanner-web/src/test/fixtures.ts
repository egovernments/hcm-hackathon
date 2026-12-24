// Synthetic objects shaped like the API's responses, for tests. Names and codes follow the backend's own test
// fixtures (tests/fixtures/boundaries.json): an invented district, no real place or person.

import type {
  ProposedChange,
  AreaFigures,
  Check,
  Comparison,
  Dashboard,
  Issue,
  Location,
  MasterData,
  Microplan,
  PlanNumber,
  PlanSummary,
  Preview,
  Rate,
  SavedScenario,
  StoryEntry,
  Tried,
  VehicleOption,
} from "../api/types";

export function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: "iss_1",
    type: "suggestion",
    severity: "info",
    rule: "transport_suggestion",
    message: "Site Alpha 1: 24 bales by motorbike = 12 trips; tricycle needs 2.",
    location_id: "loc_site_a1",
    field: "transport_mode",
    evidence: {},
    suggested_fix: null,
    status: "open",
    decision_note: null,
    decided_by: null,
    decided_at: null,
    step: "suggestion",
    find_out: "Is this vehicle available for the site, and can it use the road?",
    asked_team_by: null,
    asked_team_at: null,
    dedupe_key: "transport_suggestion:loc_site_a1",
    created_at: "2026-12-23T10:00:00Z",
    ...overrides,
  };
}

function numbers(values: Record<string, number | string>): Record<string, PlanNumber> {
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field,
      { final_value: value, unit: null, chosen: "computed", flags: [] },
    ]),
  );
}

export function makePlace(overrides: Partial<Location> & { values?: Record<string, number | string> } = {}): Location {
  const { values = {}, ...rest } = overrides;
  return {
    id: "loc_1",
    level: "settlement",
    name: "Kalgoa 1",
    parent_id: "loc_ha_a",
    parent_name: "HA Alpha",
    served_by_id: "loc_site_a1",
    site_name: "Site Alpha 1",
    boundary_code: "TST_A_V1",
    added_by: null,
    moved_by: null,
    latitude: null,
    longitude: null,
    point_source: null,
    located_in_id: null,
    is_temporary: false,
    numbers: numbers(values),
    extras: {},
    ...rest,
  };
}

export function makePlan(overrides: Partial<Microplan> = {}): Microplan {
  return {
    id: "mp_test",
    campaign_template_id: "llin_mass_campaign_v5",
    master_data_id: "md_example",
    tenant_id: "kb",
    name: "LLIN 2026 – Test District",
    boundary_code: "TST_DIST",
    boundary_type: "District",
    boundary_name: "Test District",
    status: "issue_review",
    data_source: "files",
    level_map: null,
    reference_sources: [],
    created_by: "u_test",
    created_at: "2026-12-23T09:00:00Z",
    updated_at: "2026-12-23T09:00:00Z",
    ...overrides,
  };
}

export function makeSummary(totals: Record<string, number>): PlanSummary {
  return {
    status: "issue_review",
    is_current: true,
    places: {},
    totals: Object.entries(totals).map(([field, value]) => ({ field, label: field, unit: null, value })),
    areas: [],
    first: null,
  };
}

export function makeProposedChange(overrides: Partial<ProposedChange> = {}): ProposedChange {
  return {
    key: "people_per_net",
    location_id: null,
    area: null,
    unit: "people",
    before: 2,
    value: 1.8181,
    undo: 2,
    more_nets_percent: 10,
    ...overrides,
  };
}

export function makeRate(key: string, value: number): Rate {
  return {
    key,
    category: "logistics",
    value,
    unit: null,
    default_value: value,
    source: "template",
    location_id: null,
    location_name: null,
    note: null,
    is_confirmed: true,
    changed_by: null,
    changed_at: null,
  };
}

export function makeComparison(overrides: Partial<Comparison> = {}): Comparison {
  return {
    source: "hcm_golden_set",
    data_year: 2025,
    boundary_code: "TST_A_V1",
    boundary_name: "Kalgoa 1",
    location_id: "loc_1",
    location_name: "Kalgoa 1",
    field: "population",
    plan_value: 900,
    value: 910,
    gap_percent: 1.1,
    method: "sum",
    detail: { health_area: "HA Alpha" },
    ...overrides,
  };
}

/** One answer: the site got a tricycle, so it needs 2 trips and not 12. */
export function makeStory(overrides: Partial<StoryEntry> = {}): StoryEntry {
  return {
    seq: 40,
    at: "2026-12-23T11:00:00Z",
    issue_id: "iss_1",
    rule: "transport_suggestion",
    question: "Site Alpha 1: 24 bales by motorbike = 12 trips; tricycle needs 2. Accept to use a tricycle.",
    decision: "accepted",
    reason: null,
    actions: [
      {
        command: "set_override",
        location_id: "loc_site_a1",
        place: "Site Alpha 1",
        field: "transport_mode",
        before: "motorbike",
        after: "tricycle",
      },
    ],
    numbers: [
      { location_id: "loc_site_a1", place: "Site Alpha 1", level: "site", field: "trips", before: 12, after: 2 },
    ],
    numbers_changed: 1,
    can_undo: true,
    ...overrides,
  };
}

export function makePreview(overrides: Partial<Preview> = {}): Preview {
  return {
    totals: [{ field: "trips", label: "Transport trips", unit: "trips", before: 15, after: 5 }],
    entry: makeStory(),
    closes: [],
    opens: [],
    ...overrides,
  };
}

export function makeArea(overrides: Partial<AreaFigures> = {}): AreaFigures {
  return {
    location_id: "loc_ha_a",
    name: "HA Alpha",
    boundary_code: "TST_A",
    villages: 2,
    sites: 1,
    people: 1500,
    registered: null,
    villages_missing: 0,
    people_missing: 0,
    worldpop: null,
    buildings: null,
    building_people: null,
    in_reach: null,
    buildings_by_status: {},
    open_issues: {},
    largest_gap: null,
    attention: "fine",
    reasons: [],
    ...overrides,
  };
}

export function makeDashboard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    is_built: true,
    sources: [],
    gap_limit_percent: 15,
    total: makeArea({ location_id: null, name: "Test District" }),
    areas: [makeArea()],
    ...overrides,
  };
}

export function makeCheck(overrides: Partial<Check> = {}): Check {
  return {
    run: 1,
    check_name: "population_total",
    is_hard: true,
    passed: true,
    expected: 2331,
    actual: 2331,
    failures: [],
    change_log_seq: 40,
    ran_at: "2026-12-23T12:00:00Z",
    ...overrides,
  };
}

/** The standard figures of the backend (app/master_data/standard_figures.json), cut down. */
export function makeMasterData(overrides: Partial<MasterData> = {}): MasterData {
  return {
    id: "md_example",
    code: "standard_figures",
    version: 1,
    label: "Standard figures",
    currency: "USD",
    note: "The figures every new plan starts from. A plan can change its own copy.",
    is_active: true,
    tables: {
      area_norm: {
        category: "workforce",
        columns: ["households_per_team_day", "walk_km"],
        rows: { urban: [90, 1], rural_sparse: [40, 5] },
        units: { households_per_team_day: "households", walk_km: "km" },
        roads: {},
      },
      vehicle: {
        category: "logistics",
        columns: ["bales_per_trip", "cost_per_km"],
        rows: { motorbike: [2, 150], truck_6t: [110, 1000], canoe: [15, 400] },
        units: { bales_per_trip: "bales", cost_per_km: "money" },
        roads: { motorbike: ["paved", "dirt_road"], truck_6t: ["paved", "dirt_road"], canoe: [] },
      },
      road: {
        category: "logistics",
        columns: ["distance_factor", "cost_factor"],
        rows: { dirt_road: [1.4, 1.3] },
        units: {},
        roads: {},
      },
      area_class: {
        category: "facts",
        columns: ["min_buildings_per_km2"],
        rows: { urban: [1500], rural_sparse: [0] },
        units: { min_buildings_per_km2: "buildings" },
        roads: {},
      },
    },
    rates: [
      { key: "net_cost", value: 1250, category: "cost", unit: "money", note: "one net, delivered to the district" },
      { key: "teams_per_supervisor", value: 5, category: "workforce", unit: "teams", note: null },
    ],
    ...overrides,
  };
}

/** Site Alpha 1 with a tricycle: 2 trips and not 12, and 31,200 XAF less for transport. */
export function makeTried(overrides: Partial<Tried> = {}): Tried {
  return {
    totals: [
      { field: "trips", label: "Transport trips", unit: "trips", before: 12, after: 2 },
      { field: "total_cost", label: "Total cost", unit: "money", before: 1_500_000, after: 1_468_800 },
      { field: "transport_cost", label: "Transport cost", unit: "money", before: 45_000, after: 13_800 },
      { field: "population", label: "Population", unit: "people", before: 2110, after: 2110 },
    ],
    areas: [
      {
        location_id: "loc_ha_a",
        name: "HA Alpha",
        totals: [{ field: "total_cost", label: "Total cost", unit: "money", before: 900_000, after: 868_800 }],
      },
    ],
    sites: [
      {
        location_id: "loc_site_a1",
        name: "Site Alpha 1",
        health_area_id: "loc_ha_a",
        changes: [{ field: "transport_cost", before: 45_000, after: 13_800 }],
      },
    ],
    currency: "XAF",
    ...overrides,
  };
}

export function makeVehicleOptions(): VehicleOption[] {
  return [
    { vehicle: "tricycle", trips: 1, transport_cost: 19_500, allowed: true, reason: null, is_current: false },
    { vehicle: "motorbike", trips: 11, transport_cost: 107_250, allowed: true, reason: null, is_current: true },
    {
      vehicle: "canoe",
      trips: null,
      transport_cost: null,
      allowed: false,
      reason: "not on a dirt road",
      is_current: false,
    },
  ];
}

/** A scenario kept with a plan: only its figures. */
export function makeScenario(overrides: Partial<SavedScenario> = {}): SavedScenario {
  return {
    id: "sc_1",
    name: "Cheap nets",
    changes: [{ key: "net_cost", location_id: null, value: 900 }],
    created_by: "u_test",
    created_at: "2026-12-24T10:00:00Z",
    updated_at: "2026-12-24T10:00:00Z",
    applied_by: null,
    applied_at: null,
    ...overrides,
  };
}
