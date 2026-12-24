// Synthetic objects shaped like the API's responses, for tests. Names and codes follow the backend's own test
// fixtures (tests/fixtures/boundaries.json): an invented district, no real place or person.

import type {
  AreaFigures,
  Check,
  Comparison,
  Dashboard,
  Issue,
  Location,
  Microplan,
  PlanNumber,
  PlanSummary,
  Preview,
  Rate,
  StoryEntry,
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
