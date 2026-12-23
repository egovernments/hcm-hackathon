import { describe, expect, it } from "vitest";
import { clock, humanize, minutes, num, pct, plural, seconds, setZone, since } from "./format";

describe("format", () => {
  it("shows an epoch time in the campaign zone (IST is UTC+5:30)", () => {
    expect(clock(Date.UTC(2026, 11, 22, 3, 30) / 1000)).toBe("09:00");
    expect(clock(null)).toBe("--:--");
    expect(clock(0)).toBe("--:--");
    expect(clock(Number.NaN)).toBe("--:--");
  });
  it("ignores an unknown zone name and keeps the current one", () => {
    setZone("Not/AZone");
    expect(clock(Date.UTC(2026, 11, 22, 3, 30) / 1000)).toBe("09:00");
    setZone(undefined);
  });
  it("turns codes into words", () => {
    expect(humanize("LOAD_MISMATCH")).toBe("Load mismatch");
    expect(humanize("max_per_minute")).toBe("Max per minute");
    expect(humanize("")).toBe("");
  });
  it("writes numbers and durations plainly, and dashes for missing values", () => {
    expect(num(1234567)).toBe("12,34,567");
    expect(num(undefined)).toBe("-");
    expect(pct(41.666, 1)).toBe("41.7%");
    expect(pct(null)).toBe("-");
    expect(minutes(0.2)).toBe("under a minute");
    expect(minutes(45)).toBe("45 min");
    expect(minutes(150)).toBe("2.5 h");
    expect(seconds(12)).toBe("12 s");
    expect(plural(1, "flag")).toBe("1 flag");
    expect(plural(3, "flag")).toBe("3 flags");
  });
  it("says how long ago in replay time", () => {
    expect(since(1000, 1030)).toBe("just now");
    expect(since(1000, 1000 + 600)).toBe("10 min ago");
    expect(since(null, 5)).toBe("");
  });
});
