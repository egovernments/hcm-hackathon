import assert from "node:assert/strict";
import { test } from "node:test";

import * as logic from "../../web/logic.js";

const NAMES = {
  areas: { HF_BIRCH: "Birch health facility", HUB_1: "Hub 1", HUB_2: "Hub 2", V04: "Dell" },
  levels: { VILLAGE: "Village" },
  trees: { HEALTH: "Health map" },
  projects: { "bn-root": "Bed nets" },
};

function comparison(overrides = {}) {
  return {
    comparable: true,
    source: "shared codes",
    atomKind: "leaf code",
    weightedBy: "units",
    subjects: [
      { label: "Birch health facility", kind: "boundary", units: 3 },
      { label: "Hub 1", kind: "boundary", units: 4 },
    ],
    trees: [
      { hierarchyType: "HEALTH", commonWith: [{ hierarchyType: "LOGISTICS", sharedLeaves: 12 }] },
      { hierarchyType: "LOGISTICS", commonWith: [{ hierarchyType: "HEALTH", sharedLeaves: 12 }] },
    ],
    zones: [
      { subjects: ["Hub 1"], units: 3 },
      { subjects: ["Birch health facility"], units: 2 },
      { subjects: ["Birch health facility", "Hub 1"], units: 1 },
    ],
    findings: [],
    ...overrides,
  };
}

test("names fall back to the code when none is known", () => {
  assert.equal(logic.areaName(NAMES, "HF_BIRCH"), "Birch health facility");
  assert.equal(logic.areaName(NAMES, "X9"), "X9");
  assert.equal(logic.areaName(null, "X9"), "X9");
  assert.equal(logic.levelName(NAMES, "VILLAGE"), "Village");
  assert.equal(logic.treeName(NAMES, "ROADS"), "ROADS");
  assert.equal(logic.subjectName(NAMES, { kind: "campaign", rootProjectId: "bn-root" }), "Bed nets");
  assert.equal(logic.subjectName(NAMES, { kind: "campaign", rootProjectId: "zz" }), "Campaign");
  assert.equal(logic.subjectName(NAMES, { hierarchyType: "HEALTH", code: "V04" }), "Dell");
});

test("counts are worded in the singular and the plural", () => {
  assert.equal(logic.plural(1, "village"), "1 village");
  assert.equal(logic.plural(3, "village"), "3 villages");
  assert.equal(logic.plural(0, "cell was", "cells were"), "0 cells were");
  assert.equal(logic.listOf(["A"]), "A");
  assert.equal(logic.listOf(["A", "B"]), "A and B");
  assert.equal(logic.listOf(["A", "B", "C"]), "A, B and C");
  assert.equal(logic.allOfThem(2), "Both");
  assert.equal(logic.allOfThem(3), "All three");
});

test("a share is a whole percentage, and never rounds to all or nothing when it is not", () => {
  assert.equal(logic.percent(0.3333), "33%");
  assert.equal(logic.percent(1), "100%");
  assert.equal(logic.percent(0), "0%");
  assert.equal(logic.percent(0.004), "less than 1%");
  assert.equal(logic.percent(0.996), "more than 99%");
  assert.equal(logic.percent(null), "none");
});

test("two areas that share villages: the sentence says how many of each", () => {
  const sentence = logic.compareSentence(comparison(), ["Birch health facility", "Hub 1"], "Village");
  assert.equal(
    sentence,
    "Birch health facility (3 villages) and Hub 1 (4 villages) share 1 village.",
  );
});

test("two areas that share nothing say so, in the units of the answer", () => {
  const apart = comparison({ zones: [{ subjects: ["Hub 1"], units: 4 }, { subjects: ["Birch health facility"], units: 3 }] });
  assert.equal(
    logic.compareSentence(apart, ["Birch health facility", "Hub 1"], "Village"),
    "Birch health facility (3 villages) and Hub 1 (4 villages) share no villages.",
  );
  const cells = comparison({ atomKind: "H3 cell", zones: apart.zones });
  assert.equal(logic.compareSentence(cells, ["A", "B"]), "A (3 cells) and B (4 cells) share no cells.");
});

test("three areas: the sentence is about what all of them cover", () => {
  const three = comparison({
    subjects: [{ label: "A", units: 9 }, { label: "B", units: 7 }, { label: "C", units: 3 }],
    zones: [{ subjects: ["A", "B"], units: 5 }, { subjects: ["A", "B", "C"], units: 2 }],
  });
  assert.equal(logic.compareSentence(three, ["A", "B", "C"], "Village"), "All three areas cover 2 villages together.");
  const none = comparison({ subjects: three.subjects, zones: [{ subjects: ["A", "B"], units: 5 }] });
  assert.equal(logic.compareSentence(none, ["A", "B", "C"], "Village"), "No village is covered by all three areas.");
});

test("areas that cannot be compared are not given a number", () => {
  const sentence = logic.compareSentence(comparison({ comparable: false, zones: [] }), ["A", "B"]);
  assert.match(sentence, /cannot be compared/);
  assert.doesNotMatch(sentence, /\d/);
});

test("shares are sentences in both directions, never a bare matrix", () => {
  const row = { a: "the facility", b: "the hub", shareOfAInB: 0.3333, shareOfBInA: 0.25 };
  assert.deepEqual(logic.shareSentences(row, "units"), [
    "33% of the facility is in the hub.",
    "25% of the hub is in the facility.",
  ]);
  assert.deepEqual(logic.shareSentences(row, "households"), [
    "33% of the facility is in the hub (by households).",
    "25% of the hub is in the facility (by households).",
  ]);
});

test("zone bars are drawn to one scale: the largest zone is full width", () => {
  const rows = logic.zoneRows(comparison());
  assert.deepEqual(rows.map((row) => row.width), [1, 2 / 3, 1 / 3]);
  assert.deepEqual(rows[2].members, ["Birch health facility", "Hub 1"]);
  assert.deepEqual(logic.zoneRows(comparison({ zones: [] })), []);
});

const ALL = ["Bed nets", "Malaria prevention", "Vitamin A"];

test("campaign reading: all run together for some days", () => {
  const zone = { subjects: ALL, datedSubjects: 3, overlapDays: 12 };
  assert.equal(
    logic.campaignReading(zone, ALL),
    "All three run here together for 12 days: one visit can serve them.",
  );
  const one = { subjects: ALL, datedSubjects: 3, overlapDays: 1 };
  assert.match(logic.campaignReading(one, ALL), /together for 1 day:/);
});

test("campaign reading: one campaign alone needs its own visit", () => {
  const zone = { subjects: ["Bed nets"], datedSubjects: 1, overlapDays: 31 };
  assert.equal(logic.campaignReading(zone, ALL), "Bed nets runs alone here: it needs its own visit.");
});

test("campaign reading: some run together and the reading names who is missing", () => {
  const zone = { subjects: ["Bed nets", "Vitamin A"], datedSubjects: 2, overlapDays: 17 };
  assert.equal(
    logic.campaignReading(zone, ALL),
    "Bed nets and Vitamin A run here together for 17 days: one visit can serve them. Malaria prevention does not reach it.",
  );
  const lonely = { subjects: ["Bed nets", "Vitamin A"], datedSubjects: 2, overlapDays: 5 };
  assert.match(logic.campaignReading(lonely, [...ALL, "Deworming"]), /Malaria prevention and Deworming do not reach it\.$/);
});

test("campaign reading: the same ground on different dates is not one visit", () => {
  const zone = { subjects: ["Bed nets", "Vitamin A"], datedSubjects: 2, overlapDays: 0 };
  const reading = logic.campaignReading(zone, ["Bed nets", "Vitamin A"]);
  assert.equal(reading, "Both cover this ground on different dates: separate visits.");
  assert.doesNotMatch(reading, /one visit/);
});

test("campaign reading: open-ended and undated campaigns are not given a number of days", () => {
  const open = { subjects: ["Bed nets", "Vitamin A"], datedSubjects: 2, overlapDays: null };
  assert.equal(
    logic.campaignReading(open, ["Bed nets", "Vitamin A"]),
    "Both run here together with no end date set: one visit can serve them.",
  );
  const undated = { subjects: ["Bed nets", "East district"], datedSubjects: 1, overlapDays: 31 };
  assert.equal(
    logic.campaignReading(undated, ["Bed nets", "East district"]),
    "Both run here, but dates are not known for all of them.",
  );
});

test("a comparison has a campaign reading only when a campaign or project is in it", () => {
  assert.equal(logic.hasCampaigns(comparison()), false);
  assert.equal(logic.hasCampaigns({ subjects: [{ kind: "boundary" }, { kind: "project" }] }), true);
});

test("the ladder marks the source used and says why the ones above were not", () => {
  const byNames = logic.sourceLadder(comparison());
  assert.deepEqual(byNames.map((step) => step.state), ["used", "not needed", "not needed"]);
  const apart = [
    { hierarchyType: "HEALTH", commonWith: [{ hierarchyType: "WATER", sharedLeaves: 0 }] },
    { hierarchyType: "WATER", commonWith: [{ hierarchyType: "HEALTH", sharedLeaves: 0 }] },
  ];
  const byShape = logic.sourceLadder(comparison({ source: "geometry", trees: apart }));
  assert.deepEqual(byShape.map((step) => step.state), ["skipped", "used", "not needed"]);
  assert.equal(byShape[0].why, "These maps share no names for their smallest units.");
  const byRecords = logic.sourceLadder(comparison({ source: "records", trees: apart }));
  assert.deepEqual(byRecords.map((step) => step.state), ["skipped", "skipped", "used"]);
  assert.equal(byRecords[1].why, "Not every area here has a drawn shape.");
  const asked = logic.sourceLadder(comparison({ source: "records" }));
  assert.equal(asked[0].why, "You asked for a different source.");
  const tasks = logic.sourceLadder(comparison({ source: "project tasks", trees: [] }));
  assert.equal(tasks[2].state, "used");
  assert.match(tasks[2].why, /own recorded work/);
});

test("what was counted: exact or rounded, and how many cells were hidden and why", () => {
  assert.deepEqual(logic.countedLines(comparison()), ["Counted: the smallest units of the maps, one each."]);
  const records = comparison({
    weightedBy: "tasks",
    countsAre: "rounded down to a multiple of 5",
    minimumCount: 5,
    findings: [{ kind: "cells below minimum", count: 2 }, { kind: "gap", count: 3 }, { kind: "cells below minimum", count: 1 }],
  });
  assert.deepEqual(logic.countedLines(records), [
    "Counted: the campaign's own delivery tasks.",
    "Counts are rounded down to a multiple of 5.",
    "3 cells were left out for holding fewer than 5. Small counts are hidden so that no single household or person can be picked out.",
  ]);
  const one = comparison({ weightedBy: "households", countsAre: "exact, where at or above the minimum", minimumCount: 5, findings: [{ kind: "cells below minimum", count: 1 }] });
  assert.equal(logic.countedLines(one)[1], "Counts are exact where they are shown.");
  assert.match(logic.countedLines(one)[2], /^1 cell was left out/);
});

test("findings read as plain notes with why they matter", () => {
  const gap = logic.findingNote({ kind: "gap", count: 13, subject: "Alder", message: "cells in the boundary's own polygon that no descendant covers" });
  assert.equal(gap.text, "Alder: 13 cells of the area's own shape are covered by none of its parts.");
  const lone = logic.findingNote({ kind: "spill", count: 1, subject: "Alder", message: "x" });
  assert.equal(lone.text, "Alder: 1 cell of its parts lies outside the area's own shape.");
  const whole = logic.findingNote({ kind: "dates differ", count: 3, subject: "Bed nets", message: "x" });
  assert.equal(whole.text, "Bed nets: Its projects run on different dates.");
  assert.ok(gap.why.length > 10);
  const planned = logic.findingNote({ kind: "gap", count: 3, subject: "Bed nets", message: "units inside the root project's boundary that no project without children covers" });
  assert.equal(planned.text, "Bed nets: 3 units inside the campaign's area have no project of their own.");
  const single = logic.findingNote({ kind: "gap", count: 1, subject: "Bed nets", message: "units inside the root project's boundary" });
  assert.match(single.text, /1 unit inside the campaign's area has no project of its own\./);
  const unknown = logic.findingNote({ kind: "something new", count: 2, message: "explained by the service" });
  assert.equal(unknown.text, "2: explained by the service.");
});

test("every kind of finding the service reports has a note", () => {
  const kinds = ["gap", "spill", "ragged leaf", "repeated code", "no geometry", "geometry not read", "point only", "point with radius", "centroid cell", "sibling overlap", "own geometry", "not placed by geometry", "project not placed", "projects overlap", "dates differ", "intended, not observed", "observed, not intended", "cells below minimum", "records not located"];
  for (const kind of kinds) {
    const note = logic.findingNote({ kind, count: 2, message: "x" });
    assert.ok(note.why, kind);
    assert.doesNotMatch(note.text, /: x\.$/, kind);
    assert.match(note.text, /\.$/, kind);
  }
});

test("cell outlines become closed paths that fit the box, north at the top", () => {
  const outlines = {
    north: [[2.01, 2.0], [2.01, 2.01], [2.02, 2.01], [2.02, 2.0]],
    south: [[2.0, 2.0], [2.0, 2.01], [2.01, 2.01], [2.01, 2.0]],
  };
  const { paths } = logic.cellPaths(outlines, 200, 100);
  assert.deepEqual(Object.keys(paths), ["north", "south"]);
  for (const path of Object.values(paths)) {
    assert.match(path, /^M[\d. ]+(L[\d. ]+){3}Z$/);
    const numbers = path.match(/[\d.]+/g).map(Number);
    numbers.forEach((value, index) => assert.ok(value >= 0 && value <= (index % 2 ? 100 : 200)));
  }
  const yOf = (path) => Number(path.match(/^M[\d.]+ ([\d.]+)/)[1]);
  assert.ok(yOf(paths.north) < yOf(paths.south));
  assert.deepEqual(logic.cellPaths({}, 200, 100).paths, {});
});

test("each listed cell is coloured by the zone that lists it", () => {
  const result = { zones: [{ atoms: ["a", "b"] }, { atoms: ["c"] }, {}] };
  assert.deepEqual(logic.cellZones(result), { a: 0, b: 0, c: 1 });
});

const PICTURE = {
  left: [{ code: "HF_BIRCH", leaves: ["V04", "V05", "V06"] }, { code: "HF_ALDER", leaves: ["V01", "V02", "V03"] }],
  right: [{ code: "HUB_1", leaves: ["V01", "V02", "V04", "V07"] }, { code: "HUB_2", leaves: ["V03", "V05", "V08"] }, { code: "HUB_3", leaves: ["V06", "V09"] }],
};

test("pointing at a unit lights up its villages and the other map's units that share them", () => {
  const lit = logic.related("left", "HF_BIRCH", PICTURE);
  assert.deepEqual(lit.villages, ["V04", "V05", "V06"]);
  assert.deepEqual(lit.others, [{ code: "HUB_1", shared: 1 }, { code: "HUB_2", shared: 1 }, { code: "HUB_3", shared: 1 }]);
  const back = logic.related("right", "HUB_1", PICTURE);
  assert.deepEqual(back.others, [{ code: "HF_BIRCH", shared: 1 }, { code: "HF_ALDER", shared: 2 }]);
  assert.deepEqual(logic.related("left", "NOPE", PICTURE), { villages: [], others: [] });
  assert.equal(
    logic.pictureSentence("left", "HF_BIRCH", PICTURE, NAMES),
    "Birch health facility holds 3 villages. It shares 1 village with Hub 1, 1 village with Hub 2 and 1 village with HUB_3.",
  );
});

test("every area gets its own colour and pattern, and they repeat only after twelve", () => {
  const seen = new Set(logic.STYLES.map((style) => `${style.color} ${style.pattern}`));
  assert.equal(seen.size, 12);
  assert.equal(new Set(logic.STYLES.map((style) => style.pattern)).size, 12);
  assert.deepEqual(logic.styleFor(12), logic.styleFor(0));
});

test("problems are explained in a planner's words with what to do next", () => {
  const cases = [[401, "NOT_SIGNED_IN", /Sign in/], [401, "NOT_AUTHORISED", /does not allow/], [403, "RECORDS_NOT_ALLOWED", /does not allow/], [404, "NOT_FOUND", /Nothing found/], [422, "INVALID_REQUEST", /too large/], [504, "DATABASE_TIMEOUT", /too long/], [0, null, /could not be reached/], [500, null, /went wrong/], [502, "HCM_ERROR", /went wrong/]];
  for (const [status, code, title] of cases) {
    const message = logic.problem(status, code);
    assert.match(message.title, title);
    assert.ok(message.next.length > 20);
    assert.doesNotMatch(message.title + message.next, /NOT_|INVALID|HCM_|\b\d{3}\b/);
  }
});

test("hints are short and there are few of them", () => {
  const terms = Object.keys(logic.HINTS);
  assert.deepEqual(terms, ["footprint", "zone", "share", "unplaced", "source"]);
  terms.forEach((term) => assert.ok(logic.HINTS[term].length < 110, term));
});

test("a comparison asks for everything the page draws", () => {
  assert.deepEqual(logic.compareBody("demo", [{ code: "A" }]), {
    tenantId: "demo",
    subjects: [{ code: "A" }],
    includeAtoms: true,
    includeOutlines: true,
  });
});
