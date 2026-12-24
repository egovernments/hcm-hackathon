import { expect, test } from "vitest";
import { applyPatch, buildSpec, labelOf, readable, runnable, withColumns } from "./reportSpec";

const template = { code: "COVERAGE", sheets: [{ key: "a", columns: ["x", "y", "z"] }] };
const base = { tenantId: "demo", contextId: "c", template, format: "XLSX", locale: "en_IN" };

test("only what the user chose is sent", () => {
  expect(buildSpec(base)).toEqual({ tenantId: "demo", contextId: "c", templateCode: "COVERAGE", format: "XLSX", locale: "en_IN" });
});

test("area, filters and changed columns are sent", () => {
  const spec = buildSpec({ ...base, areaCode: "D1", cycle: "2", from: "2026-12-01", hidden: { a: ["y"] } });
  expect(spec.boundaryCodes).toEqual(["D1"]);
  expect(spec.filters).toEqual({ cycle: { values: [2] }, date_range: { from: "2026-12-01" } });
  expect(spec.sheets).toEqual([{ key: "a", columns: ["x", "z"] }]);
});

test("a suggestion merges objects and replaces lists", () => {
  const spec = { filters: { cycle: { values: [1, 2] }, status: { values: ["A"] } } };
  expect(applyPatch(spec, { filters: { cycle: { values: [2] } } }).filters).toEqual({ cycle: { values: [2] }, status: { values: ["A"] } });
});

test("a code without a message is made readable", () => {
  expect(readable("HCM_REPORT_COLUMN_COVERAGE_PCT")).toBe("Coverage pct");
  expect(readable("HCM_REPORT_STOCK_MOVEMENTS_TITLE")).toBe("Stock movements");
});

test("a saved template runs as its base, a variant of the service under its own code", () => {
  expect(runnable({ code: "MINE", extends: "BASE", visibility: "USER" }).code).toBe("BASE");
  expect(runnable({ code: "VARIANT", extends: "BASE", visibility: "SYSTEM" }).code).toBe("VARIANT");
});

test("changing the columns keeps what else a sheet asks for", () => {
  const spec = { sheets: [{ key: "a", columns: ["x"], rowFilter: { column: "x" } }] };
  expect(withColumns(spec, template, ["y"]).sheets).toEqual([{ key: "a", columns: ["y"], rowFilter: { column: "x" } }]);
});

test("a code reads as HCM's wording, else the service's, else its own words", () => {
  const code = "HCM_REPORT_COLUMN_GAP";
  expect(labelOf(() => "Gap", code, "Gap to target")).toBe("Gap");
  expect(labelOf((key) => key, code, "Gap to target")).toBe("Gap to target");
  expect(labelOf((key) => key, code)).toBe("Gap");
});
