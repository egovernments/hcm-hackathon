import { describe, expect, it } from "vitest";
import { bearing, metres, tripLabels, tripsOutside } from "./trips";

const area = { lat: 12.9, lon: 77.6, radius_m: 900 };
const at = (north_m: number, ts: number) => ({ lat: 12.9 + north_m / 111195, lon: 77.6, ts });

describe("tripsOutside", () => {
  it("finds the trip, from the last position inside to the first one back, and its furthest point", () => {
    const route = [at(0, 1), at(500, 2), at(3000, 3), at(3500, 4), at(3200, 5), at(100, 6), at(0, 7)];
    const trips = tripsOutside(route, area);
    expect(trips).toHaveLength(1);
    expect(trips[0]!.path.map((p) => p.ts)).toEqual([2, 3, 4, 5, 6]);
    expect([trips[0]!.from, trips[0]!.to, trips[0]!.far.ts]).toEqual([3, 5, 4]);
  });
  it("keeps separate trips apart, also when the day starts or ends outside", () => {
    const trips = tripsOutside([at(2000, 1), at(0, 2), at(-2000, 3)], area);
    expect(trips.map((t) => t.path.map((p) => p.ts))).toEqual([
      [1, 2],
      [2, 3],
    ]);
  });
  it("finds none for a day inside the area or without positions", () => {
    expect(tripsOutside([at(0, 1), at(890, 2)], area)).toEqual([]);
    expect(tripsOutside([], area)).toEqual([]);
  });
  it("gives trips to one place a single label, and other places their own", () => {
    const T = Date.UTC(2026, 11, 24, 2, 30) / 1000; // 08:00 in India
    const m = (n: number) => T + n * 60;
    const route = [at(5000, m(0)), at(0, m(5)), at(5100, m(10)), at(0, m(15)), at(-5000, m(20)), at(-5000, m(30))];
    const text = tripLabels(tripsOutside(route, area)).map((l) => l.text.replace(/ ?am/gi, ""));
    expect(text).toEqual(["Outside 08:00 and 08:10", "Outside 08:20 to 08:30"]);
    expect(tripLabels([])).toEqual([]);
  });
  it("measures distance and direction", () => {
    expect(metres(at(0, 1), at(1000, 2))).toBeCloseTo(1000, 0);
    expect(bearing(at(0, 1), at(1000, 2))).toBeCloseTo(0);
    expect(bearing(at(1000, 1), at(0, 2))).toBeCloseTo(180);
    expect(bearing(area, { lat: 12.9, lon: 77.7 })).toBeCloseTo(90);
    expect(bearing(area, { lat: 12.9, lon: 77.5 })).toBeCloseTo(270);
  });
});
