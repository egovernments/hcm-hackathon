// The campaign review's sums and next steps, on metrics rows in the v1 shape. All records here are made up.
import { expect, test } from "vitest";
import { areaNamer, byGroup, csvCell, followUps, groupName, nextStep, toCsv, topReasons } from "../src/utils/campaignReview.js";

const AREAS = [
  { areaPath: "d1/b1/a1/", open: 2, closed: 3, confirmed: 2, dismissed: 1, escalated: 1, coverageGaps: 0 },
  { areaPath: "d1/b1/a2/", open: 0, closed: 1, confirmed: 1, dismissed: 3, escalated: 0, coverageGaps: 2 },
  { areaPath: "d1/b2/a4/", open: 0, closed: 0, confirmed: 0, dismissed: 0, escalated: 0, coverageGaps: 0 },
];

test("areas add up to one row per area below the viewer's own", () => {
  const groups = byGroup(AREAS, ["d1/"]);
  expect(groups.map((g) => g.areaPath)).toEqual(["d1/b1/", "d1/b2/"]);
  expect(groups[0]).toMatchObject({ areas: 2, raised: 10, confirmed: 3, dismissed: 4, open: 2, escalated: 1, coverageGaps: 2 });
  expect(groups[0].dismissalRate).toBe(0.571);
  expect(groups[1].dismissalRate).toBeNull();
});

test("areas to follow up come first by confirmed problems; quiet areas are left out", () => {
  expect(followUps(AREAS).map((r) => r.areaPath)).toEqual(["d1/b1/a1/", "d1/b1/a2/"]);
});

test("area names come from the map, the metrics rows and the user's areas", () => {
  const nameOf = areaNamer({
    mine: [{ areaPath: "d1/", name: "District one" }],
    rows: [{ areaPath: "d1/b2/a4/", name: "Ward 4 hills" }],
    features: [{ properties: { areaPath: "d1/b1/a1/", name: "Ward 1 north", parentPath: "d1/b1/", parentName: "Block one" } }],
  });
  expect(["d1/", "d1/b1/", "d1/b1/a1/", "d1/b2/a4/"].map(nameOf)).toEqual(["District one", "Block one", "Ward 1 north", "Ward 4 hills"]);
});

test("a group without a name goes by the areas in it, not by its code", () => {
  const nameOf = areaNamer({ rows: [{ areaPath: "d1/b1/a1/", name: "Lake clinic" }, { areaPath: "d1/b1/a2/", name: "Hill post" }], mine: [{ areaPath: "d1/b9/", name: "Block nine" }] });
  const name = (areaPath, ...paths) => groupName({ areaPath, paths }, nameOf);
  expect(name("d1/b1/", "d1/b1/a1/")).toBe("Lake clinic");
  expect(name("d1/b1/", "d1/b1/a1/", "d1/b1/a2/", "d1/b1/a3/")).toBe("Lake clinic, Hill post + 1 more");
  expect(name("d1/b9/", "d1/b9/a1/")).toBe("Block nine");
  expect(name("d1/b7/", "d1/b7/a1/")).toBe("b7");
});

test("a next step needs enough decided flags", () => {
  expect(nextStep({ flags: 0 }).key).toBe("none");
  expect(nextStep({ flags: 5, confirmed: 1, dismissed: 1 }).key).toBe("few");
  expect(nextStep({ flags: 5, confirmed: 3, dismissed: 1 }).key).toBe("keep");
  expect(nextStep({ flags: 5, confirmed: 2, dismissed: 2 }).key).toBe("check");
  expect(nextStep({ flags: 5, confirmed: 0, dismissed: 4 }).key).toBe("off");
});

test("the main dismissal reasons read as words, most first", () => {
  expect(topReasons({ GPS_ERROR: 2, OTHER: 1, BULK_ENTRY: 3, SHARED_DEVICE: 0, X: 1 }, 2)).toMatch(/^.+ \(3\), .+ \(2\) \+ 2 more$/);
  expect(topReasons(undefined)).toBe("");
});

test("a CSV cell that starts like a formula cannot run as one", () => {
  expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
  expect(csvCell('Say "hi", then go')).toBe('"Say ""hi"", then go"');
  expect(csvCell(-3)).toBe("-3");
  expect(toCsv([{ label: "Area", value: (r) => r.areaPath }], [{ areaPath: "d1/" }])).toBe("Area\r\nd1/\r\n");
});
