// Synthetic objects shaped like the API's responses, for tests. Names and codes follow the backend's own test
// fixtures (tests/fixtures/boundaries.json): an invented district, no real place or person.

import type { Issue, Location, Microplan, PlanNumber, PlanSummary, Rate } from "../api/types";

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
