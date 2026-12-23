import { describe, expect, it } from "vitest";
import { describeChange, paramLabel } from "./ruleDiff";
import { duplicateDeliveries, evidenceRows } from "./evidence";

describe("evidenceRows", () => {
  it("shows what the engine sent in plain words and hides coordinates and raw lists", () => {
    const rows = evidenceRows({
      count: 5,
      max_distance_m: 3600,
      allowed_radius_m: 800,
      points: [{ lat: 1, lon: 2 }],
      centre: [1, 2],
      window: ["07:00", "19:00"],
      times: ["05:40", "06:10"],
      unaccounted_pct: 40,
      flag: true,
    });
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel["Furthest from the area centre"]).toBe("3.6 km");
    expect(byLabel["Allowed radius"]).toBe("800 m");
    expect(byLabel["Allowed hours"]).toBe("07:00 to 19:00");
    expect(byLabel["Recorded at"]).toBe("05:40, 06:10");
    expect(byLabel["Unaccounted share"]).toBe("40%");
    expect(byLabel["Flag"]).toBe("Yes");
    expect(rows.some((r) => /^(points|centre)$/i.test(r.label))).toBe(false);
  });
  it("shortens a long list", () => {
    const rows = evidenceRows({ times: Array.from({ length: 20 }, (_, i) => `0${i}:00`) });
    expect(rows[0]?.value).toContain("and 8 more");
  });
  it("reads the deliveries of a duplicate flag, or none", () => {
    expect(duplicateDeliveries({ deliveries: [{ worker: "W-02", time: "10:00", household: "H-1" }] })).toHaveLength(1);
    expect(duplicateDeliveries({})).toEqual([]);
  });
});

describe("describeChange", () => {
  it("lists each difference in words", () => {
    const text = describeChange(
      {
        enabled: true,
        severity: "MEDIUM",
        notify: ["whatsapp"],
        params: { radius_factor: 1, checkpoints: [{ at: "12:00", min_pct: 25 }] },
      },
      {
        enabled: false,
        severity: "HIGH",
        notify: ["whatsapp", "sms"],
        params: { radius_factor: 1.5, checkpoints: [{ at: "12:00", min_pct: 25 }] },
      },
    );
    expect(text).toEqual([
      "Switched off",
      "Severity MEDIUM → HIGH",
      "Alerts via whatsapp → whatsapp; sms",
      `${paramLabel("radius_factor")}: 1 → 1.5`,
    ]);
  });
  it("says nothing when nothing changed", () => {
    expect(describeChange({ params: { a: 1 } }, { params: { a: 1 } })).toEqual([]);
    expect(describeChange(null, undefined)).toEqual([]);
  });
});
