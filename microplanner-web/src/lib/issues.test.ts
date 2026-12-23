import { describe, expect, it } from "vitest";
import { makeIssue } from "../test/fixtures";
import {
  buildEdit,
  canEdit,
  closesByItself,
  fixForm,
  fixKind,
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

// Added with the "decide a whole kind" feature: a second import keeps the lines above untouched.
import { canAcceptAll, canRejectAll, changesTotals, groupByRule, otherWords } from "./issues";

describe("one answer for a whole kind", () => {
  const fix = { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" };

  it("groups by rule: blocking kinds first, then the larger, then by rule name", () => {
    const groups = groupByRule([
      makeIssue({ id: "a1", rule: "transport_suggestion" }),
      makeIssue({ id: "b1", rule: "closer_site" }),
      makeIssue({ id: "a2", rule: "transport_suggestion" }),
      makeIssue({ id: "c1", rule: "missing_from_file", severity: "blocking" }),
      makeIssue({ id: "d1", rule: "add_booth" }),
    ]);
    expect(groups.map((g) => g.rule)).toEqual([
      "missing_from_file",
      "transport_suggestion",
      "add_booth",
      "closer_site",
    ]);
    expect(groups[1]?.issues.map((i) => i.id)).toEqual(["a1", "a2"]);
    expect(groupByRule([])).toEqual([]);
  });

  it("accepts all only when each issue has a fix that needs nothing more", () => {
    const withFix = (id: string) => makeIssue({ id, suggested_fix: fix });
    expect(canAcceptAll({ rule: "transport_suggestion", issues: [withFix("1"), withFix("2")] })).toBe(true);
    expect(canAcceptAll({ rule: "boundary_unmatched", issues: [withFix("1")] })).toBe(false);
    expect(canAcceptAll({ rule: "missed_settlement", issues: [withFix("1")] })).toBe(false);
    expect(canAcceptAll({ rule: "transport_suggestion", issues: [withFix("1"), makeIssue({ id: "2" })] })).toBe(false);
    const noPeople = makeIssue({ id: "3", suggested_fix: { command: "add_settlement", population: null } });
    expect(canAcceptAll({ rule: "village_not_in_plan", issues: [withFix("1"), noPeople] })).toBe(false);
  });

  it("rejects all for any kind a user may decide", () => {
    expect(canRejectAll({ rule: "transport_suggestion", issues: [makeIssue()] })).toBe(true);
    expect(canRejectAll({ rule: "missed_settlement", issues: [makeIssue()] })).toBe(true);
    expect(canRejectAll({ rule: "boundary_unmatched", issues: [makeIssue()] })).toBe(false);
    expect(canRejectAll({ rule: "calculation_failed", issues: [makeIssue()] })).toBe(false);
  });

  it("knows the kinds that change the totals", () => {
    expect(changesTotals("missing_from_file")).toBe(true);
    expect(changesTotals("source_gap_golden")).toBe(true);
    expect(changesTotals("add_booth")).toBe(true);
    expect(changesTotals("transport_suggestion")).toBe(false);
  });

  it("names the button for own values after what they are", () => {
    const words = (suggested_fix: Record<string, unknown>) => {
      const fix = readFix(makeIssue({ suggested_fix }));
      return fix && otherWords(fix);
    };
    expect(words({ command: "set_override", field: "transport_mode" })).toBe("Another vehicle…");
    expect(words({ command: "set_override", field: "population" })).toBe("Another number…");
    expect(words({ command: "set_position" })).toBe("Another place…");
    expect(words({ command: "move_settlement" })).toBe("Another site…");
    expect(words({ command: "add_site" })).toBe("Yes, but change it first…");
  });
});

describe("new rules, fixes and evidence", () => {
  it("counts the places of a fix of many positions", () => {
    const fix = readFix(
      makeIssue({
        suggested_fix: {
          command: "set_positions",
          positions: [
            { location_id: "loc_1", latitude: 1, longitude: 2 },
            { location_id: "loc_2", latitude: 3, longitude: 4 },
            { location_id: "loc_3", latitude: 5, longitude: 6 },
          ],
        },
      }),
    );
    expect(fix?.command).toBe("set_positions");
    expect(fix?.places).toBe(3);
    expect(readFix(makeIssue({ suggested_fix: { command: "set_override" } }))?.places).toBeUndefined();
  });

  it("reads an approximate place and the row of the file", () => {
    expect(readEvidence(makeIssue({ evidence: { approximate: true, row_in_file: 14 } }))).toEqual({
      approximate: true,
      rowInFile: 14,
    });
    expect(readEvidence(makeIssue({ evidence: { approximate: "yes", row_in_file: "14" } }))).toEqual({});
  });

  it("names the new rules", () => {
    expect(ruleLabel("last_site_place")).toBe("Same place as last time");
    expect(ruleLabel("coordinates_swapped")).toBe("Latitude and longitude swapped");
    expect(ruleLabel("coordinates_far_away")).toBe("Coordinates far away");
    expect(ruleLabel("default_value_used")).toBe("Value assumed");
    expect(ruleLabel("village_without_population")).toBe("No population in the file");
  });
});
