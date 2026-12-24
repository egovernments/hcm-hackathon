import { describe, expect, it } from "vitest";
import type { PlanNumber } from "../api/types";
import { factSource } from "./facts";

const n = (over: Partial<PlanNumber>): PlanNumber => ({
  final_value: "rural_dense",
  unit: null,
  chosen: "computed",
  flags: [],
  ...over,
});

describe("where a fact comes from", () => {
  it("knows the file, the user and open data", () => {
    expect(factSource("residence_type", n({ chosen: "file" }))).toBe("file");
    expect(factSource("residence_type", n({ chosen: "user" }))).toBe("you");
    expect(factSource("residence_type", n({}))).toBe("open_data");
    expect(factSource("depot_distance_km", n({ final_value: 25 }))).toBe("calculated");
  });

  it("says when nobody gave it and the default counts", () => {
    expect(factSource("access", n({ final_value: "dirt_road", flags: ["template_default"] }))).toBe("assumed");
  });

  it("has nothing to say without a value", () => {
    expect(factSource("access", undefined)).toBeNull();
    expect(factSource("access", n({ final_value: null }))).toBeNull();
  });
});
