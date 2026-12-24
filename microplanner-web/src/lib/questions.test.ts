import { describe, expect, it } from "vitest";
import { makeIssue, makePlace } from "../test/fixtures";
import {
  answerWords,
  asksForPeople,
  housesNear,
  importance,
  inOrder,
  questionOf,
  spotOf,
  withoutAdvice,
} from "./questions";

const siteA = makePlace({ id: "loc_site_a1", level: "site", name: "Site Alpha 1", served_by_id: null });
const siteB = makePlace({
  id: "loc_site_b1",
  level: "site",
  name: "Site Beta 1",
  served_by_id: null,
  latitude: 9.1,
  longitude: 15.1,
});
const dembe = makePlace({ id: "v2", name: "Dembe", latitude: 9.2, longitude: 15.2 });
const places = [siteA, siteB, dembe];

const transport = makeIssue({
  evidence: { bales: 24, current: { vehicle: "motorbike", trips: 12 }, proposed: { vehicle: "tricycle", trips: 2 } },
  suggested_fix: { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" },
});

describe("questionOf", () => {
  it("asks about a vehicle with the trips of both", () => {
    expect(questionOf(transport, places)).toEqual({
      ask: "Use a tricycle for Site Alpha 1?",
      found: "Site Alpha 1 gets 24 bales. Motorbike: 12 trips. Tricycle: 2 trips.",
      yes: "Yes, use a tricycle",
      no: "No, keep the motorbike",
      onlyNote: false,
    });
  });

  it("asks which number of people is right", () => {
    const gap = makeIssue({
      rule: "source_gap_golden",
      location_id: "v2",
      evidence: { ours: 600, gap_percent: 50, baseline: { source: "hcm_golden_set", year: 2025, value: 900 } },
      suggested_fix: { command: "set_override", location_id: "v2", field: "population", value: 900 },
    });
    expect(questionOf(gap, places)).toMatchObject({
      ask: "How many people live in Dembe?",
      found: "Your data says 600 people. The last campaign (2025) registered 900 people.",
      yes: "Use 900",
      no: "Keep 600",
    });
    expect(questionOf({ ...gap, suggested_fix: null }, places)).toMatchObject({
      ask: "Is 600 people right for Dembe?",
      onlyNote: true,
    });
  });

  it("asks about a closer site, with the people it helps", () => {
    const closer = makeIssue({
      rule: "closer_site",
      location_id: "v2",
      evidence: { reach_km: 5, people_in_reach: 0, people_in_reach_then: 600 },
      suggested_fix: { command: "move_settlement", location_id: "v2", served_by_id: "loc_site_b1" },
    });
    expect(questionOf(closer, places)).toMatchObject({
      ask: "Let Site Beta 1 serve Dembe?",
      yes: "Yes, use Site Beta 1",
    });
  });

  it("asks about an assumed access or depot distance in their own words (L9)", () => {
    const assumed = (field: string, value: string | number) =>
      questionOf(
        makeIssue({ rule: "default_value_used", field, evidence: { assumed: value, location_ids: ["loc_site_a1"] } }),
        places,
      );
    expect(assumed("access", "dirt_road")).toMatchObject({
      ask: "What road leads to these sites?",
      found: "Your data does not say what road access Site Alpha 1 has. The plan uses dirt road until you say more.",
      yes: "Keep dirt road for it",
    });
    expect(assumed("depot_distance_km", 10)).toMatchObject({
      ask: "How far is the depot from these sites?",
      yes: "Keep 10 km for it",
    });
    expect(assumed("transport_mode", "motorbike").ask).toBe("Which vehicle do these sites use?");
  });

  it("falls back to the server's message for a rule it does not know, or facts that are missing", () => {
    const unknown = makeIssue({ rule: "some_new_rule", message: "Something is odd. Accept to fix it." });
    expect(questionOf(unknown, places)).toMatchObject({
      ask: "some new rule",
      found: "Something is odd.",
      yes: "OK, I checked this",
      onlyNote: true,
    });
    expect(questionOf({ ...transport, evidence: {} }, places)).toMatchObject({ ask: "Transport", yes: "Accept" });
  });
});

it("leaves out the advice about buttons, and writes one village and two villages", () => {
  expect(withoutAdvice("1 village(s) and 1,200 site(s) differ.")).toBe("1 village and 1,200 sites differ.");
  expect(withoutAdvice("24 bales = 12 trips. Accept to use a tricycle.")).toBe("24 bales = 12 trips.");
  expect(withoutAdvice("54 buildings are in no village. Reject if nobody lives there.")).toBe(
    "54 buildings are in no village.",
  );
});

it("orders the questions by what an answer does, not by how loud the warning is, and keeps a kind together", () => {
  const { suggested_fix } = transport;
  // Turned-around positions are a warning, but change no number.
  const note = makeIssue({
    id: "note",
    rule: "coordinates_swapped",
    severity: "warning",
    suggested_fix: { command: "set_positions", positions: [] },
  });
  const t1 = makeIssue({ id: "t1", suggested_fix });
  const gap = makeIssue({ id: "gap", rule: "source_gap_golden", severity: "warning", suggested_fix });
  const t2 = makeIssue({ id: "t2", suggested_fix });
  const must = makeIssue({ id: "must", rule: "missing_from_file", severity: "blocking" });
  expect(inOrder([note, t1, gap, t2, must]).map((i) => i.id)).toEqual(["must", "t1", "t2", "gap", "note"]);
  expect([must, t1, note].map(importance)).toEqual(["must", "important", "optional"]);
});

it("names the sites whose place is not known", () => {
  const unknown = (ids: string[]) =>
    questionOf(makeIssue({ rule: "site_without_position", evidence: { location_ids: ids } }), places);
  expect(unknown(["loc_site_a1"])).toMatchObject({ ask: "Where is Site Alpha 1?", onlyNote: true });
  const two = unknown(["loc_site_a1", "loc_site_b1"]);
  expect(two.ask).toBe("Where are these sites?");
  expect(two.found).toContain("Site Alpha 1, Site Beta 1");
  const six = unknown(Array(6).fill("loc_site_a1"));
  expect(six.found).toContain("Site Alpha 1, …. Choose");
});

it("asks about a word the plan does not know, without our own codes", () => {
  const issue = makeIssue({
    rule: "value_no_code",
    field: "transport_mode",
    message: '"bicycle" stands in 6 row(s). The plan does not know this word, so it goes on without it.',
    evidence: { raw_value: "bicycle", row_count: 6 },
    suggested_fix: null,
  });
  expect(questionOf(issue, places)).toEqual({
    ask: "The plan does not know the word “bicycle”. Is that fine?",
    found: '"bicycle" stands in 6 rows. The plan does not know this word, so it goes on without it.',
    yes: "Yes, go on without it",
    no: "",
    onlyNote: true,
  });
  // Found before the word was stored next to it.
  expect(questionOf({ ...issue, evidence: {} }, places).ask).toBe("Unknown word");
});

describe("spotOf", () => {
  it("shows the places of a question about a place", () => {
    const closer = makeIssue({
      rule: "closer_site",
      location_id: "v2",
      suggested_fix: { command: "move_settlement", served_by_id: "loc_site_b1" },
    });
    expect(spotOf(closer, places)).toEqual({ at: null, ids: ["v2", "loc_site_b1"] });
  });

  it("marks the spot of a village the files missed", () => {
    const missed = makeIssue({
      rule: "missed_settlement",
      location_id: null,
      evidence: { latitude: 9.3, longitude: 15.3 },
      suggested_fix: { command: "add_settlement", name: "Near Dembe", population: null },
    });
    expect(spotOf(missed, places)?.at).toEqual({ latitude: 9.3, longitude: 15.3 });
    expect(asksForPeople(missed)).toBe(true);
    // Only the nearest village next to it: a whole area of places would make the houses too small to see.
    missed.evidence = { ...missed.evidence, nearest_village_id: "v2" };
    missed.suggested_fix = { ...missed.suggested_fix, served_by_id: "loc_site_b1" };
    expect(spotOf(missed, places)?.ids).toEqual(["v2"]);
  });

  it("needs no map for a number", () => {
    expect(spotOf(transport, places)).toBeNull();
  });
});

it("says what was answered in the words of the button", () => {
  const words = (status: string) => answerWords({ ...transport, status }, places);
  expect(["accepted", "rejected", "edited"].map(words)).toEqual([
    "Yes, use a tricycle",
    "No, keep the motorbike",
    "Your own value",
  ]);
});

describe("housesNear", () => {
  it("looks around the nearest place that is on the map", () => {
    const missed = makeIssue({
      rule: "missed_settlement",
      evidence: { nearest_village_id: "v2", distance_km: 3.2 },
    });
    expect(housesNear(missed, places)).toEqual({ locationId: "v2", km: 5 });
    const camp = makeIssue({
      rule: "add_booth",
      location_id: "loc_ha_a",
      evidence: { reach_km: 3 },
      suggested_fix: { command: "add_site", serves: ["loc_site_a1", "v2"] },
    });
    expect(housesNear(camp, places)).toEqual({ locationId: "v2", km: 4 }); // Site Alpha 1 has no place
  });

  it("shows no houses when they are not the reason, or nothing is on the map", () => {
    expect(housesNear(transport, places)).toBeNull();
    expect(housesNear(makeIssue({ rule: "closer_site" }), places)).toBeNull();
  });
});

describe("area types (L9)", () => {
  it("asks whether the file or the buildings are right", () => {
    const issue = makeIssue({
      rule: "area_type_differs",
      message: "Kalgoa 1: the file says rural, the buildings say urban (1,610 buildings/km²).",
      suggested_fix: { command: "choose_values", slot: "computed", on_reject: "file" },
    });
    const q = questionOf(issue, []);
    expect([q.yes, q.no, q.onlyNote]).toEqual(["Use what the buildings show", "Keep what the file says", false]);
    expect(q.found).toContain("the buildings say urban");
  });
});
