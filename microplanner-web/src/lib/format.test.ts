import { describe, expect, it } from "vitest";
import { formatPercent, formatValue } from "./format";

describe("formatValue", () => {
  it("shows a dash for nothing", () => {
    expect(formatValue(null)).toBe("—");
    expect(formatValue(undefined)).toBe("—");
  });

  it("formats numbers and turns codes into words", () => {
    expect(formatValue(4281)).toBe("4,281");
    expect(formatValue("tricycle")).toBe("Tricycle");
  });

  it("writes an object as key and value pairs", () => {
    expect(formatValue({ kept: 6, skipped: 5 })).toBe("kept 6, skipped 5");
    expect(formatValue({ rows_kept: 1200 })).toBe("rows kept 1,200");
  });

  it("writes a list item by item", () => {
    expect(formatValue([1, 2])).toBe("1, 2");
  });
});

describe("formatPercent", () => {
  it("puts the sign in front and rounds to one decimal", () => {
    expect(formatPercent(15.62)).toBe("+15.6%");
    expect(formatPercent(-3)).toBe("−3%");
    expect(formatPercent(0)).toBe("0%");
  });
});
