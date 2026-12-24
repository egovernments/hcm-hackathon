// Synthetic objects of the "collect data" routes, for tests. An invented district, no real place or person.

import type { AreaAnswer, CollectArea, Collection, FillForm, Form, FormTemplates, Question } from "../api/collectTypes";

export function makeQuestion(overrides: Partial<Question> = {}): Question {
  return {
    key: "population",
    label: "People living there",
    kind: "number",
    required: true,
    unit: "people",
    whole: true,
    minimum: 1,
    maximum: 1_000_000,
    options: [],
    ...overrides,
  };
}

const SITE = makeQuestion({
  key: "site",
  label: "Distribution site",
  kind: "site",
  unit: null,
  whole: false,
  minimum: null,
  maximum: null,
});
const DISTANCE = makeQuestion({
  key: "distance_to_site_km",
  label: "Distance to the site",
  required: false,
  unit: "km",
  whole: false,
  minimum: 0,
  maximum: 500,
});
const degrees = (key: string, label: string, most: number) =>
  makeQuestion({ key, label, required: false, unit: null, whole: false, minimum: -most, maximum: most });
const VEHICLE = makeQuestion({
  key: "transport_mode",
  label: "Vehicle",
  kind: "choice",
  required: false,
  unit: null,
  whole: false,
  minimum: null,
  maximum: null,
  options: ["motorbike", "truck_6t"],
});

const POSITION = [degrees("lat", "Latitude", 90), degrees("lon", "Longitude", 180)];

export const LAYOUT = {
  sites: [VEHICLE],
  villages: [makeQuestion(), SITE, DISTANCE],
  new_villages: [makeQuestion(), SITE, DISTANCE, ...POSITION.map((q) => ({ ...q, required: true }))],
};
/** One degree each way, from 10 to 11 north and 15 to 16 east. */
export const OUTLINE: GeoJSON.Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [15, 10],
      [16, 10],
      [16, 11],
      [15, 11],
      [15, 10],
    ],
  ],
};
export const VILLAGES = [
  { code: "TST_A_V1", name: "Kalgoa 1", last_people: 1000 },
  { code: "TST_A_V2", name: "Kalgoa 2", last_people: null },
];
export const NOTHING = { sites: [], villages: {}, new_villages: [], empty: [] };

export const OFFERED: FormTemplates = {
  templates: [
    { code: "quick", label: "Quick", description: "People", fields: ["population"], required: ["population"] },
    {
      code: "standard",
      label: "Standard",
      description: "People and sites",
      fields: ["population", "site", "distance_to_site_km", "transport_mode"],
      required: ["population", "site"],
    },
  ],
  questions: [makeQuestion(), SITE, DISTANCE, VEHICLE, ...POSITION],
  site_questions: ["transport_mode"],
  always_required: ["population"],
};

export function makeForm(overrides: Partial<Form> = {}): Form {
  return { version: 1, based_on: "standard", layout: LAYOUT, finished_at: "2026-12-24T08:00:00Z", ...overrides };
}

export function makeArea(overrides: Partial<CollectArea> = {}): CollectArea {
  return {
    id: "ca_a",
    boundary_code: "TST_HA_A",
    boundary_name: "HA Alpha",
    person_name: "Test Person",
    person_source: "planner",
    person_hcm_id: null,
    state: "link_ready",
    is_late: false,
    token: "test-link-code",
    round: null,
    submitted_at: null,
    saved_at: null,
    comment: null,
    not_mine_note: null,
    said_not_mine: false,
    in_plan: false,
    villages_done: null,
    people: null,
    ...overrides,
  };
}

export function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    code: "TES-ABCDE",
    deadline: "2026-12-31",
    message: null,
    form: makeForm(),
    links_are_ready: true,
    areas: [
      makeArea(),
      makeArea({
        id: "ca_b",
        boundary_code: "TST_HA_B",
        boundary_name: "HA Beta",
        person_name: null,
        person_source: null,
        state: "nobody",
        token: null,
      }),
    ],
    ...overrides,
  };
}

export function makeFill(overrides: Partial<FillForm> = {}): FillForm {
  return {
    plan_name: "LLIN 2026",
    health_area: "HA Alpha",
    person_name: "Test Person",
    deadline: "2026-12-31",
    message: null,
    is_late: false,
    state: "opened",
    can_edit: true,
    comment: null,
    layout: LAYOUT,
    villages: VILLAGES,
    answers: NOTHING,
    save_number: 0,
    warning_percent: 50,
    outline: OUTLINE,
    ...overrides,
  };
}

export function makeAnswer(overrides: Partial<AreaAnswer> = {}): AreaAnswer {
  return {
    area: makeArea({ state: "submitted", submitted_at: "2026-12-24T09:00:00Z", round: 1 }),
    layout: LAYOUT,
    villages: VILLAGES,
    rounds: [
      {
        round: 1,
        submitted_at: "2026-12-24T09:00:00Z",
        decision: null,
        comment: null,
        decided_at: null,
        answers: {
          sites: [{ name: "School", transport_mode: "truck_6t" }],
          villages: { TST_A_V1: { population: 3000, site: "School", distance_to_site_km: 2.5 } },
          new_villages: [{ name: "New Kalgoa", population: 80, site: "School", lat: 10.123456, lon: 14.5 }],
          empty: ["TST_A_V2"],
        },
      },
    ],
    warning_percent: 50,
    outline: OUTLINE,
    ...overrides,
  };
}
