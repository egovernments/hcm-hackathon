import { expect, test } from "vitest";
import { estimateRows, reportById } from "./mockApi";
import { toCsv, toPdf, xlsxParts } from "./files";

const TABLE = [
  ["Name", "Count"],
  ['A "quoted" <value>', 3],
];

test("writes CSV, Excel and PDF samples", () => {
  expect(toCsv(TABLE)).toContain('"A ""quoted"" <value>","3"');
  expect(new TextDecoder().decode(xlsxParts(TABLE)[2])).toContain("<Types");
  expect(toPdf("Title (x)", TABLE)).toMatch(/^%PDF-1\.4[\s\S]*Title \\\(x\\\)[\s\S]*%%EOF$/);
});

test("narrower filters give a report short enough for PDF", () => {
  const report = reportById("stock_transactions");
  expect(estimateRows(report, {})).toBeGreaterThan(500);
  expect(estimateRows(report, { period: "Today", area: "Province A" })).toBeLessThanOrEqual(500);
});
