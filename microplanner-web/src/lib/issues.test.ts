import { describe, expect, it } from "vitest";
import { makeIssue } from "../test/fixtures";
import {
  buildEdit,
  canEdit,
  closesByItself,
  fixForm,
  fixKind,
  issueKind,
  needsPeople,
  readEvidence,
  readFix,
  ruleLabel,
} from "./issues";

describe("names", () => {
  it("gives a plain name for known rules and words for unknown ones", () => {
    expect(ruleLabel("missed_settlement")).toBe("Buildings: missed settlement");
    expect(ruleLabel("some_new_rule")).toBe("some new rule");
  });

  it("says when an issue must be decided", () => {
    expect(issueKind(makeIssue({ type: "problem", severity: "blocking" }))).toBe("Problem: must be decided");
    expect(issueKind(makeIssue({ type: "source_gap", severity: "warning" }))).toBe("Outside data");
  });

  it("knows which issues close by themselves", () => {
    expect(closesByItself("boundary_unmatched")).toMatch(/each of its places/);
    expect(closesByItself("transport_suggestion")).toBeNull();
  });
});

describe("readFix", () => {
  it("is null without a fix or without a command", () => {
    expect(readFix(makeIssue({ suggested_fix: null }))).toBeNull();
    expect(readFix(makeIssue({ suggested_fix: { value: 3 } }))).toBeNull();
  });

  it("keeps only fields of the right type", () => {
    const fix = readFix(
      makeIssue({
        suggested_fix: {
          command: "add_settlement",
          name: "Near Mouroum",
          population: "many",
          latitude: 10.1,
          longitude: 15.2,
        },
      }),
    );
    expect(fix).toMatchObject({
      command: "add_settlement",
      name: "Near Mouroum",
      position: { latitude: 10.1, longitude: 15.2 },
    });
    expect(fix?.population).toBeUndefined();
  });

  it("keeps an explicit null population: nobody has counted the people yet", () => {
    const fix = readFix(makeIssue({ suggested_fix: { command: "add_settlement", population: null } }));
    expect(fix?.population).toBeNull();
    expect(needsPeople(fix)).toBe(true);
  });

  it("lets only the backend's editable commands be edited", () => {
    expect(canEdit(readFix(makeIssue({ suggested_fix: { command: "set_override", value: "tricycle" } })))).toBe(true);
    expect(canEdit(readFix(makeIssue({ suggested_fix: { command: "something_else" } })))).toBe(false);
    expect(canEdit(null)).toBe(false);
  });
});

describe("buildEdit", () => {
  const fixOf = (suggested_fix: Record<string, unknown>) => {
    const fix = readFix(makeIssue({ suggested_fix }));
    if (!fix) throw new Error("no fix");
    return fix;
  };

  it("sends a vehicle as text", () => {
    const fix = fixOf({ command: "set_override", field: "transport_mode", value: "tricycle" });
    expect(fixKind(fix)).toBe("vehicle");
    expect(buildEdit(fix, { ...fixForm(fix), value: "pickup" })).toEqual({ value: "pickup" });
  });

  it("sends a number only when the field holds one", () => {
    const fix = fixOf({ command: "set_override", field: "population", value: 1040 });
    expect(buildEdit(fix, { ...fixForm(fix), value: "1000" })).toEqual({ value: 1000 });
    expect(buildEdit(fix, { ...fixForm(fix), value: "a lot" })).toBeNull();
  });

  it("needs a name, people and a site for a new village", () => {
    const fix = fixOf({ command: "add_settlement", name: "Tikem Sud", served_by_id: "loc_site_b1", population: 470 });
    const form = fixForm(fix);
    expect(buildEdit(fix, { ...form, people: "480" })).toEqual({
      name: "Tikem Sud",
      population: 480,
      served_by_id: "loc_site_b1",
    });
    expect(buildEdit(fix, { ...form, people: "0" })).toBeNull();
    expect(buildEdit(fix, { ...form, name: " " })).toBeNull();
  });

  it("sends the position only when the user moved it", () => {
    const fix = fixOf({ command: "add_site", name: "Camp Dembe", latitude: 10.1, longitude: 15.2 });
    const form = fixForm(fix);
    expect(buildEdit(fix, form)).toEqual({ name: "Camp Dembe" });
    expect(buildEdit(fix, { ...form, lat: "10.2" })).toEqual({ name: "Camp Dembe", latitude: 10.2, longitude: 15.2 });
    expect(buildEdit(fix, { ...form, lon: "" })).toBeNull();
  });

  it("needs a position to move a site", () => {
    const fix = fixOf({ command: "set_position", location_id: "loc_site_a1", latitude: 10.1, longitude: 15.2 });
    expect(buildEdit(fix, { ...fixForm(fix), lat: "", lon: "" })).toBeNull();
    expect(buildEdit(fix, fixForm(fix))).toEqual({ latitude: 10.1, longitude: 15.2 });
  });
});

describe("readEvidence", () => {
  it("reads a transport comparison", () => {
    const evidence = readEvidence(
      makeIssue({
        evidence: { current: { vehicle: "motorbike", trips: 12 }, proposed: { vehicle: "tricycle", trips: 2 } },
      }),
    );
    expect(evidence.transport).toEqual({
      from: { vehicle: "motorbike", trips: 12 },
      to: { vehicle: "tricycle", trips: 2 },
    });
  });

  it("reads an outside source next to the plan's number", () => {
    const evidence = readEvidence(
      makeIssue({
        evidence: { ours: 900, baseline: { source: "hcm_golden_set", year: 2025, value: 1040 }, gap_percent: 15.6 },
      }),
    );
    expect(evidence.outside).toEqual({
      ours: 900,
      source: "hcm_golden_set",
      year: 2025,
      value: 1040,
      gapPercent: 15.6,
    });
  });

  it("ignores evidence of the wrong shape", () => {
    expect(readEvidence(makeIssue({ evidence: { current: { vehicle: 3 }, baseline: "x" } }))).toEqual({});
  });
});
