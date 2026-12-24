import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import { applyPatch, buildSpec, invalidSpecText, labelOf, readable, rerunSpec, rowLimitOf, runnable, templateGroup, withColumns } from "./reportSpec";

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
  const sheet = { key: "a", columns: ["x"], sort: [{ key: "x", dir: "desc" }], splitBy: "x", rowFilter: { column: "x" } };
  expect(withColumns({ sheets: [sheet] }, template, ["y", "x"]).sheets).toEqual([{ ...sheet, columns: ["y", "x"] }]);
});

test("nothing is left that needs a removed column", () => {
  const sort = [
    { key: "x", dir: "desc" },
    { key: "y", dir: "asc" },
  ];
  const spec = { sheets: [{ key: "a", columns: ["x", "y"], sort, splitBy: "x", rowFilter: { column: "x" } }] };
  expect(withColumns(spec, template, ["y"]).sheets).toEqual([{ key: "a", columns: ["y"], sort: [{ key: "y", dir: "asc" }] }]);
  expect(withColumns(spec, template, ["z"]).sheets).toEqual([{ key: "a", columns: ["z"] }]);
});

test("the row limit of a file type is the service's", () => {
  const context = { limits: { rowLimits: [{ format: "PDF", rows: 700, per: "file" }] } };
  expect(rowLimitOf(context, "PDF")).toBe(700);
  expect(rowLimitOf(context, "CSV")).toBeUndefined();
  expect(rowLimitOf({}, "PDF")).toBeUndefined();
});

const lastRun = {
  templateCode: "COVERAGE",
  format: "XLSX",
  boundaryCodes: ["D1", "D2"],
  filters: { cycle: { values: [2] }, date_range: { from: "2026-12-01", to: "2026-12-05" } },
  sheets: [{ key: "a", columns: ["x"], rowFilter: { column: "x" } }],
};

test("run again without a change asks for the same report", () => {
  expect(rerunSpec(lastRun, { format: "XLSX", from: "2026-12-01", to: "2026-12-05" })).toEqual(lastRun);
});

test("run again takes another area, dates and file type, and keeps the rest", () => {
  const spec = rerunSpec(lastRun, { format: "CSV", areaCode: "D3", from: "2026-12-06", to: "" });
  expect(spec).toEqual({
    ...lastRun,
    format: "CSV",
    boundaryCodes: ["D3"],
    filters: { cycle: { values: [2] }, date_range: { from: "2026-12-06" } },
  });
});

test("run again for every area and the whole campaign sends neither", () => {
  const spec = rerunSpec({ ...lastRun, filters: { date_range: { from: "2026-12-01" } } }, { format: "CSV", areaCode: null, from: "", to: "" });
  expect(spec).toEqual({ templateCode: "COVERAGE", format: "CSV", sheets: lastRun.sheets });
});

test("a report's cycle stays, changes to the one typed, or is lifted for all cycles", () => {
  const same = { format: "XLSX", from: "2026-12-01", to: "2026-12-05" };
  const several = { ...lastRun, filters: { ...lastRun.filters, cycle: { values: [1, 2] } } };
  expect(rerunSpec(several, same).filters.cycle).toEqual({ values: [1, 2] });
  expect(rerunSpec(several, { ...same, cycle: "3" }).filters.cycle).toEqual({ values: [3] });
  expect(rerunSpec(several, { ...same, cycle: "" }).filters).toEqual({ date_range: lastRun.filters.date_range });
});

test("a code reads as HCM's wording, else the service's, else its own words", () => {
  const code = "HCM_REPORT_COLUMN_GAP";
  expect(labelOf(() => "Gap", code, "Gap to target")).toBe("Gap");
  expect(labelOf((key) => key, code, "Gap to target")).toBe("Gap to target");
  expect(labelOf((key) => key, code)).toBe("Gap");
});

test("a rejected report says what to change", () => {
  expect(invalidSpecText({ field: "filters.cycle" })).toBe(RA.ERR_NEEDS_CYCLE);
  expect(invalidSpecText({ field: "sheets[0].columns" })).toBe(RA.ERR_NEEDS_CYCLE);
  expect(invalidSpecText({ field: "sheets[0].columns[2]" })).toBe(RA.ERR_CHOICES);
  expect(invalidSpecText()).toBe(RA.ERR_CHOICES);
});

test("a template is in the group of its visibility, and one of an unknown visibility is not lost", () => {
  expect(["SYSTEM", "USER", "TEAM", "NEW_KIND", undefined].map((visibility) => templateGroup({ visibility }))).toEqual([
    "SYSTEM",
    "USER",
    "TEAM",
    "SYSTEM",
    "SYSTEM",
  ]);
});
