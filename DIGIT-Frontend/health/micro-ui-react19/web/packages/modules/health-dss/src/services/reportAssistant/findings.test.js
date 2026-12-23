import { describe, expect, it } from "vitest";
import { findings } from "./liveData";

describe("findings", () => {
  it("keeps the findings and drops the row count", () => {
    expect(findings("Rows in the report: 29. Coverage is 76.69% overall. Lowest is North at 74.05%.")).toEqual([
      "Coverage is 76.69% overall.",
      "Lowest is North at 74.05%.",
    ]);
  });

  it("shows nothing when there is no figure to report", () => {
    expect(findings("Rows in the report: 12.")).toEqual([]);
    expect(findings("No data matched the report.")).toEqual([]);
    expect(findings('The message contains only "Rows in the report: 12," with no summary. Please paste it.')).toEqual([]);
    expect(findings()).toEqual([]);
  });

  it("shows nothing when a column is still a code", () => {
    expect(findings("Rows in the report: 3. HCM_REPORT_COLUMN_X is 83.41% overall.")).toEqual([]);
  });
});
