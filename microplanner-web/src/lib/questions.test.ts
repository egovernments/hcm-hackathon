import { describe, expect, it } from "vitest";
import { makeIssue, makePlace } from "../test/fixtures";
import { asksForPeople, importance, inOrder, questionOf, spotOf, withoutAdvice } from "./questions";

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
      why: "Site Alpha 1 gets 24 bales. Motorbike: 12 trips. Tricycle: 2 trips.",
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
      why: "Your file says 600 people. The last campaign (2025) registered 900 people.",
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

  it("falls back to the server's message for a rule it does not know, or facts that are missing", () => {
    const unknown = makeIssue({ rule: "some_new_rule", message: "Something is odd. Accept to fix it." });
    expect(questionOf(unknown, places)).toMatchObject({
      ask: "some new rule",
      why: "Something is odd.",
      yes: "OK, I checked this",
      onlyNote: true,
    });
    expect(questionOf({ ...transport, evidence: {} }, places)).toMatchObject({ ask: "Transport", yes: "Accept" });
  });
});

it("leaves out the advice about buttons", () => {
  expect(withoutAdvice("24 bales = 12 trips. Accept to use a tricycle.")).toBe("24 bales = 12 trips.");
  expect(withoutAdvice("54 buildings are in no village. Reject if nobody lives there.")).toBe(
    "54 buildings are in no village.",
  );
});

it("orders the questions: must decide, big effect, optional, and keeps a kind together", () => {
  const note = makeIssue({ id: "note", rule: "closer_site" });
  const t1 = makeIssue({ id: "t1" });
  const gap = makeIssue({ id: "gap", rule: "source_gap_golden", severity: "warning" });
  const t2 = makeIssue({ id: "t2" });
  const must = makeIssue({ id: "must", rule: "missing_from_file", severity: "blocking" });
  expect(inOrder([note, t1, gap, t2, must]).map((i) => i.id)).toEqual(["must", "t1", "t2", "gap", "note"]);
  expect([must, t1, note].map(importance)).toEqual(["must", "important", "optional"]);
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
  });

  it("needs no map for a number", () => {
    expect(spotOf(transport, places)).toBeNull();
  });
});
