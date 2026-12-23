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
const VILLAGES = { one: "village", many: "villages" };

test("delivery reading leads with the count and the place", () => {
  const zone = { subjects: ALL, units: 2, datedSubjects: 3, overlapDays: 12 };
  assert.equal(
    logic.campaignReading(zone, ALL, VILLAGES),
    "In 2 villages: all three run together for 12 days. One visit can serve them.",
  );
  const one = { subjects: ALL, units: 1, datedSubjects: 3, overlapDays: 1 };
  assert.equal(
    logic.campaignReading(one, ALL, VILLAGES),
    "In 1 village: all three run together for 1 day. One visit can serve them.",
  );
});

test("delivery reading: one campaign alone needs its own visit", () => {
  const zone = { subjects: ["Bed nets"], units: 3, datedSubjects: 1, overlapDays: 31 };
  assert.equal(logic.campaignReading(zone, ALL, VILLAGES), "In 3 villages: Bed nets runs alone. It needs its own visit.");
});

test("delivery reading: some run together and the reading names who is missing", () => {
  const zone = { subjects: ["Bed nets", "Vitamin A"], units: 1, datedSubjects: 2, overlapDays: 17 };
  assert.equal(
    logic.campaignReading(zone, ALL, VILLAGES),
    "In 1 village: Bed nets and Vitamin A run together for 17 days. One visit can serve them. Malaria prevention is not here.",
  );
  assert.match(logic.campaignReading(zone, [...ALL, "Deworming"], VILLAGES), /Malaria prevention and Deworming are not here\.$/);
});

test("delivery reading: the same ground on different dates is not one visit", () => {
  const zone = { subjects: ["Bed nets", "Vitamin A"], units: 4, datedSubjects: 2, overlapDays: 0 };
  const reading = logic.campaignReading(zone, ["Bed nets", "Vitamin A"], VILLAGES);
  assert.equal(reading, "In 4 villages: both work here on different dates. Separate visits.");
  assert.doesNotMatch(reading, /One visit/);
});

test("delivery reading: open-ended and undated campaigns are not given a number of days", () => {
  const open = { subjects: ["Bed nets", "Vitamin A"], units: 2, datedSubjects: 2, overlapDays: null };
  assert.equal(
    logic.campaignReading(open, ["Bed nets", "Vitamin A"], VILLAGES),
    "In 2 villages: both run together with no end date set. One visit can serve them.",
  );
  const undated = { subjects: ["Bed nets", "East district"], units: 2, datedSubjects: 1, overlapDays: 31 };
  assert.equal(
    logic.campaignReading(undated, ["Bed nets", "East district"], VILLAGES),
    "In 2 villages: both work here, but dates are not known for all of them.",
  );
  assert.match(logic.campaignReading(open, ["Bed nets", "Vitamin A"]), /^In 2 units: /);
});

function campaigns(zones) {
  return comparison({
    subjects: ALL.map((label) => ({ label, kind: "campaign", units: 5 })),
    zones,
  });
}

test("the campaign headline says campaigns and leads with delivery", () => {
  const together = campaigns([{ subjects: ALL, units: 2, datedSubjects: 3, overlapDays: 12 }, { subjects: ["Bed nets"], units: 3, datedSubjects: 1 }]);
  assert.equal(logic.compareSentence(together, ALL, "Village"), "All three campaigns run together in 2 villages for 12 days.");
  const two = comparison({
    subjects: [{ label: "A", kind: "campaign", units: 3 }, { label: "B", kind: "project", units: 3 }],
    zones: [{ subjects: ["A", "B"], units: 1, datedSubjects: 2, overlapDays: 5 }],
  });
  assert.equal(logic.compareSentence(two, ["A", "B"], "Village"), "Both campaigns run together in 1 village for 5 days.");
});

test("the campaign headline is honest about dates and about nothing shared", () => {
  const apart = campaigns([{ subjects: ALL, units: 2, datedSubjects: 3, overlapDays: 0 }]);
  assert.equal(logic.compareSentence(apart, ALL, "Village"), "All three campaigns cover 2 villages, but on different dates.");
  const open = campaigns([{ subjects: ALL, units: 2, datedSubjects: 3, overlapDays: null }]);
  assert.equal(logic.compareSentence(open, ALL, "Village"), "All three campaigns run together in 2 villages, with no end date set.");
  const none = campaigns([{ subjects: ["Bed nets"], units: 3, datedSubjects: 1 }]);
  assert.equal(logic.compareSentence(none, ALL, "Village"), "No village has all three campaigns.");
  const mixed = comparison({ subjects: [{ label: "A", kind: "campaign", units: 3 }, { label: "B", kind: "boundary", units: 4 }] });
  assert.match(logic.compareSentence(mixed, ["A", "B"], "Village"), /^A \(3 villages\) and B \(4 villages\) share/);
});

test("with campaigns the zones are ordered all together, then pairs, then alone", () => {
  const result = campaigns([
    { subjects: ["Bed nets"], units: 9, datedSubjects: 1 },
    { subjects: ["Bed nets", "Vitamin A"], units: 1, datedSubjects: 2 },
    { subjects: ALL, units: 2, datedSubjects: 3 },
    { subjects: ["Bed nets", "Malaria prevention"], units: 5, datedSubjects: 2 },
    { subjects: ["Vitamin A"], units: 1, datedSubjects: 1 },
  ]);
  assert.deepEqual(logic.zoneRows(result).map((row) => [row.members.length, row.units]), [[3, 2], [2, 5], [2, 1], [1, 9], [1, 1]]);
  assert.equal(logic.zoneRows(result)[3].width, 1); // bars stay to one scale whatever the order
  const areas = comparison();
  assert.deepEqual(logic.zoneRows(areas).map((row) => row.units), [3, 2, 1]); // areas keep size order
});

test("with more than two subjects the three largest shares are shown first", () => {
  const matrix = [
    { a: "A", b: "B", shareOfAInB: 0.1, shareOfBInA: 0.2, sharedUnits: 1 },
    { a: "A", b: "C", shareOfAInB: 0.9, shareOfBInA: 0.3, sharedUnits: 4 },
    { a: "B", b: "C", shareOfAInB: 0.5, shareOfBInA: 0.5, sharedUnits: 2 },
    { a: "A", b: "D", shareOfAInB: 0, shareOfBInA: 0, sharedUnits: 0 },
    { a: "B", b: "D", shareOfAInB: null, shareOfBInA: 1, sharedUnits: 3 },
  ];
  const { shown, hidden } = logic.topShares(matrix);
  assert.deepEqual(shown.map((row) => row.a + row.b), ["BD", "AC", "BC"]);
  assert.deepEqual(hidden.map((row) => row.a + row.b), ["AB", "AD"]);
  assert.equal(logic.topShares(matrix.slice(0, 1)).hidden.length, 0);
});

test("a timeline puts every dated subject on one axis and marks the days all overlap", () => {
  const subjects = [
    { label: "Bed nets", activeFrom: "2026-03-01", activeTo: "2026-03-31" },
    { label: "Malaria prevention", activeFrom: "2026-03-20", activeTo: "2026-04-10" },
    { label: "East district" },
    { label: "Vitamin A", activeFrom: "2026-03-15", activeTo: "2026-04-05" },
  ];
  const line = logic.timeline(subjects);
  assert.deepEqual([line.from, line.to], ["2026-03-01", "2026-04-10"]);
  assert.deepEqual(line.rows.map((row) => row.label), ["Bed nets", "Malaria prevention", "Vitamin A"]);
  assert.equal(line.rows[0].left, 0);
  assert.ok(Math.abs(line.rows[0].width - 31 / 41) < 1e-9);
  assert.ok(Math.abs(line.rows[1].left + line.rows[1].width - 1) < 1e-9);
  assert.deepEqual([line.overlap.from, line.overlap.to, line.overlap.days], ["2026-03-20", "2026-03-31", 12]);
  assert.equal(logic.overlapLabel(line.overlap), "All active together for 12 days: 20 to 31 March 2026.");
});

test("a timeline says when subjects never meet, when one has no end date, and when none is dated", () => {
  const apart = logic.timeline([
    { label: "A", activeFrom: "2026-03-01", activeTo: "2026-03-05" },
    { label: "B", activeFrom: "2026-05-01", activeTo: "2026-05-05" },
  ]);
  assert.equal(apart.overlap.days, 0);
  assert.equal(logic.overlapLabel(apart.overlap), "They are never active on the same day.");
  const open = logic.timeline([
    { label: "A", activeFrom: "2026-03-01", activeTo: "2026-03-31" },
    { label: "B", activeFrom: "2026-03-25", activeTo: null },
  ]);
  assert.equal(open.rows[1].open, true);
  assert.deepEqual([open.overlap.from, open.overlap.to, open.overlap.days], ["2026-03-25", "2026-03-31", 7]);
  const both = logic.timeline([{ label: "A", activeFrom: "2026-03-01" }, { label: "B", activeFrom: "2026-03-10" }]);
  assert.equal(logic.overlapLabel(both.overlap), "All active together from 10 March 2026, with no end date set.");
  assert.equal(logic.timeline([{ label: "East district" }]), null);
  assert.equal(logic.timeline([{ label: "A", activeFrom: "2026-03-01", activeTo: "2026-03-05" }]).overlap, null);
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
  assert.ok(gap.why.length > 10);
  const lone = logic.findingNote({ kind: "spill", count: 1, subject: "Alder", message: "x" });
  assert.equal(lone.text, "Alder: 1 cell of its parts lies outside the area's own shape.");
  const whole = logic.findingNote({ kind: "dates differ", count: 3, subject: "Bed nets", message: "x" });
  assert.equal(whole.text, "Bed nets: Its projects run on different dates.");
  const unknown = logic.findingNote({ kind: "something new", count: 2, message: "explained by the service" });
  assert.equal(unknown.text, "2: explained by the service.");
});

const ROOT_GAP = "units inside the root project's boundary that no project without children covers";

test("notes use the name of the map's smallest unit where there is one", () => {
  const planned = logic.findingNote({ kind: "gap", count: 3, subject: "Bed nets", message: ROOT_GAP }, VILLAGES);
  assert.equal(planned.text, "Bed nets: 3 villages inside the campaign's area have no project of their own.");
  const single = logic.findingNote({ kind: "gap", count: 1, subject: "Bed nets", message: ROOT_GAP }, VILLAGES);
  assert.equal(single.text, "Bed nets: 1 village inside the campaign's area has no project of its own.");
  const silent = logic.findingNote({ kind: "intended, not observed", count: 4, subject: "Bed nets", message: "x" }, VILLAGES);
  assert.equal(silent.text, "Bed nets: 4 planned villages have nothing recorded.");
  const plain = logic.findingNote({ kind: "gap", count: 3, message: ROOT_GAP });
  assert.equal(plain.text, "3 units inside the campaign's area have no project of their own.");
});

test("identical notes become one line naming every subject, with one why for the kind", () => {
  const findings = [
    { kind: "gap", count: 3, subject: "Bed nets", message: ROOT_GAP },
    { kind: "gap", count: 5, subject: "Malaria prevention", message: ROOT_GAP },
    { kind: "gap", count: 3, subject: "Vitamin A", message: ROOT_GAP },
    { kind: "dates differ", count: 2, subject: "Bed nets", message: "x" },
    { kind: "gap", count: 13, subject: "Alder", message: "cells in the boundary's own polygon" },
  ];
  const groups = logic.groupNotes(findings, VILLAGES);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].lines, [
    "Bed nets and Vitamin A: 3 villages inside the campaign's area have no project of their own.",
    "Malaria prevention: 5 villages inside the campaign's area have no project of their own.",
  ]);
  assert.match(groups[0].why, /wider than where it actually plans/);
  assert.deepEqual(groups[1].lines, ["Bed nets: Its projects run on different dates."]);
  assert.match(groups[2].lines[0], /^Alder: 13 cells of the area's own shape/);
  assert.deepEqual(logic.groupNotes([]), []);
  assert.deepEqual(logic.groupNotes([{ kind: "repeated code", count: 2, message: "x" }])[0].lines, ["2 names appear more than once in this map."]);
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
  const chosen = [
    { code: "HF_BIRCH", hierarchyType: "HEALTH", villages: ["V04", "V05", "V06"] },
    { code: "HUB_1", hierarchyType: "LOGISTICS", villages: ["V01", "V02", "V04", "V07"] },
    { villages: ["V04", "V99"] }, // a campaign: villages, no unit of its own
    { code: "HUB_1", hierarchyType: "ROADS", villages: [] }, // the same name in another map
  ];
  const marks = logic.pictureMarks(chosen, PICTURE, { left: "HEALTH", right: "LOGISTICS" });
  assert.deepEqual(marks.villages.V04, [0, 1, 2]);
  assert.deepEqual(marks.villages.V01, [1]);
  assert.deepEqual(marks.units, { left: { HF_BIRCH: [0] }, right: { HUB_1: [1] } });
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

const HUBS = { areas: { HUB_1: "Hub 1", HUB_2: "Hub 2", HUB_3: "Hub 3" } };

function restated(units, extra = {}) {
  return { subject: { label: "Birch health facility", units: 3 }, units, placedUnits: 3, notInTargetTree: 0, aboveTargetLevel: 0, ...extra };
}

test("an area restated in another map reads as where it lies, largest first", () => {
  const view = logic.translateView(
    restated([
      { code: "HUB_2", shareOfSubjectInUnit: 0.25 },
      { code: "HUB_1", shareOfSubjectInUnit: 0.5 },
      { code: "HUB_3", shareOfSubjectInUnit: 0.25 },
    ]),
    HUBS,
    "Distribution hub",
  );
  assert.equal(view.sentence, "Birch health facility lies in 3 distribution hubs: 50% in Hub 1, 25% in Hub 2 and 25% in Hub 3.");
  assert.deepEqual(view.rows.map((row) => [row.name, row.width]), [["Hub 1", 0.5], ["Hub 2", 0.25], ["Hub 3", 0.25]]);
  assert.equal(view.flat, false);
  assert.equal(view.unplaced, 0);
});

test("restating: all in one unit, in none, and not possible", () => {
  const whole = logic.translateView(restated([{ code: "HUB_1", shareOfSubjectInUnit: 1 }]), HUBS, "Distribution hub");
  assert.equal(whole.sentence, "All of Birch health facility is in Hub 1.");
  const none = logic.translateView(restated([], { notInTargetTree: 3 }), HUBS, "Catchment");
  assert.equal(none.sentence, "Birch health facility does not fall in any catchment of that map.");
  assert.equal(none.unplaced, 1);
  const refused = logic.translateView({ subject: { label: "A" }, comparable: false, units: [] }, HUBS);
  assert.match(refused.sentence, /cannot be restated/);
});

test("a flat result is called flat, and many units are summarised", () => {
  const units = Array.from({ length: 12 }, (_, index) => ({ code: `H${index}`, shareOfSubjectInUnit: index === 0 ? 0.1 : 0.08 }));
  const view = logic.translateView(restated(units, { unplaced: { share: 0.02, cells: 3 } }), {}, "Distribution hub");
  assert.equal(view.flat, true);
  assert.equal(view.unplaced, 0.02);
  assert.match(view.sentence, /lies in 12 distribution hubs: 10% in H0, 8% in H1 and 8% in H2, and 9 more\.$/);
  assert.match(logic.FLAT_NOTE, /too fine/);
  const clear = logic.translateView(restated([{ code: "HUB_1", shareOfSubjectInUnit: 0.6 }, { code: "HUB_2", shareOfSubjectInUnit: 0.1 }]), HUBS, "Ward");
  assert.equal(clear.flat, false);
});

test("the level above is the one before it in the map's levels", () => {
  const levels = ["Country", "Ward", "Distribution Hub", "Community"];
  assert.equal(logic.levelAbove(levels, "Distribution Hub"), "Ward");
  assert.equal(logic.levelAbove(levels, "Country"), null);
  assert.equal(logic.levelAbove(levels, "Nope"), null);
});

const AREAS = { areas: { V03: "Corran", V06: "Farrow", V07: "Glen" } };

test("planned against recorded reads as what was reached, what was not and what was outside", () => {
  const result = {
    subject: { label: "Bed nets" },
    intended: { units: 9 },
    intendedNotObserved: { units: 2, atoms: ["V03", "V06"] },
    observedNotIntended: { units: 1, records: 5, atoms: ["V07"] },
    observedNotIntendedByCell: { units: 1 },
  };
  const view = logic.footprintView(result, AREAS, VILLAGES);
  assert.equal(view.sentence, "Bed nets planned 9 villages. Work was recorded in 7 of them.");
  assert.deepEqual(view.lines, [
    "2 planned villages have nothing recorded: Corran and Farrow.",
    "Work was also recorded in 1 village outside its own project's area: Glen.",
    "1 cell of recorded work lies outside the planned shape.",
  ]);
});

test("planned against recorded when everything was reached, and a plain footprint", () => {
  const clean = { subject: { label: "Bed nets" }, intended: { units: 4 }, intendedNotObserved: { units: 0 }, observedNotIntended: { units: 0, records: 0 } };
  const view = logic.footprintView(clean, AREAS, VILLAGES);
  assert.equal(view.sentence, "Bed nets planned 4 villages. Work was recorded in 4 of them.");
  assert.deepEqual(view.lines, ["No work was recorded outside the plan."]);
  const unknown = { ...clean, observedNotIntended: null, intendedNotObserved: { units: 1 } };
  assert.deepEqual(logic.footprintView(unknown, AREAS, VILLAGES).lines, ["1 planned village has nothing recorded."]);
  const plain = logic.footprintView({ subject: { label: "East district" }, units: 6 }, AREAS, VILLAGES);
  assert.equal(plain.sentence, "East district covers 6 villages.");
});

test("a place is given as its path in each map, or as not found there", () => {
  const rows = logic.locateRows(
    {
      trees: [
        { hierarchyType: "HEALTH", found: true, path: [{ code: "NOR", boundaryType: "COUNTRY" }, { code: "V04", boundaryType: "VILLAGE" }] },
        { hierarchyType: "WATER", found: false },
      ],
    },
    NAMES,
  );
  assert.deepEqual(rows, [
    { tree: "Health map", found: true, crumbs: [{ name: "NOR", level: "COUNTRY" }, { name: "Dell", level: "Village" }] },
    { tree: "WATER", found: false, crumbs: [] },
  ]);
});

test("each call belongs to one tool, and tour steps are numbered from one", () => {
  assert.deepEqual(["/compare", "/translate", "/footprint", "/locate", "/x"].map(logic.toolOf), ["compare", "translate", "footprint", "locate", null]);
  assert.equal(logic.stepLabel(0, 4), "Step 1 of 4");
  assert.equal(logic.stepLabel(3, 4), "Step 4 of 4");
});

test("the call shown for reuse never holds the sign-in", () => {
  const body = { RequestInfo: { authToken: "real-token-123" }, tenantId: "demo", subjects: [{ code: "A" }] };
  const anonymous = logic.requestShown("/compare", body, false);
  assert.equal(anonymous.method, "POST");
  assert.equal(anonymous.path, "/compare");
  assert.doesNotMatch(anonymous.body, /RequestInfo|real-token/);
  const signed = logic.requestShown("/compare", body, true);
  assert.doesNotMatch(signed.body, /real-token/);
  assert.match(signed.body, /"authToken": "<your HCM sign-in token>"/);
  assert.equal(JSON.parse(signed.body).tenantId, "demo");
  assert.equal(body.RequestInfo.authToken, "real-token-123"); // the original is not changed
});

test("a split bar is drawn on a scale of 0 to 100%, not against the largest unit", () => {
  const thirds = ["HUB_1", "HUB_2", "HUB_3"].map((code) => ({ code, shareOfSubjectInUnit: 0.3333 }));
  const view = logic.translateView(restated(thirds), HUBS, "Distribution hub");
  assert.deepEqual(view.rows.map((row) => row.width), [0.3333, 0.3333, 0.3333]);
  assert.ok(view.rows.reduce((sum, row) => sum + row.width, 0) <= 1);
  const whole = logic.translateView(restated([{ code: "HUB_1", shareOfSubjectInUnit: 1 }]), HUBS, "Distribution hub");
  assert.equal(whole.rows[0].width, 1);
  const odd = logic.translateView(restated([{ code: "HUB_1", shareOfSubjectInUnit: 1.2 }]), HUBS, "Distribution hub");
  assert.equal(odd.rows[0].width, 1);
});

test("a restated unit names the villages it holds when the service lists them", () => {
  const view = logic.translateView(
    restated([{ code: "HUB_1", shareOfSubjectInUnit: 0.67, atoms: ["V04", "V99"] }, { code: "HUB_2", shareOfSubjectInUnit: 0.33 }]),
    { areas: { HUB_1: "Hub 1", V04: "Dell" } },
    "Distribution hub",
  );
  assert.deepEqual(view.rows[0].held, ["Dell", "V99"]);
  assert.deepEqual(view.rows[1].held, []);
});

test("dates are written the way a planner would write them", () => {
  assert.equal(logic.plainDate("2026-03-01"), "1 March 2026");
  assert.equal(logic.plainDate(""), "");
  assert.equal(logic.dateRange("2026-03-20", "2026-03-31"), "20 to 31 March 2026");
  assert.equal(logic.dateRange("2026-03-20", "2026-04-10"), "20 March to 10 April 2026");
  assert.equal(logic.dateRange("2026-12-20", "2027-01-05"), "20 December 2026 to 5 January 2027");
  assert.equal(logic.dateRange("2026-03-20", "2026-03-20"), "20 March 2026");
  assert.equal(logic.dateRange("2026-03-25", null), "from 25 March 2026, no end date");
});

test("a failed sign-in is explained in our own words", () => {
  assert.match(logic.signInProblem(401, "SIGN_IN_REFUSED"), /was not accepted/);
  assert.match(logic.signInProblem(429, "TOO_MANY_ATTEMPTS"), /Too many attempts/);
  assert.match(logic.signInProblem(404, "SIGN_IN_OFF"), /not available/);
  assert.match(logic.signInProblem(0, null), /could not be reached/);
  assert.match(logic.signInProblem(502, "HCM_ERROR"), /Check the tenant name/);
  for (const [status, code] of [[401, "SIGN_IN_REFUSED"], [429, "TOO_MANY_ATTEMPTS"], [502, "HCM_ERROR"]]) {
    assert.doesNotMatch(logic.signInProblem(status, code), /SIGN_IN|HCM|\b\d{3}\b/);
  }
});

test("the waiting note counts the seconds after three and says why records take longer", () => {
  assert.equal(logic.waitingNote(0, false), "Working it out…");
  assert.equal(logic.waitingNote(2, true), "Working it out…");
  assert.equal(logic.waitingNote(12, false), "Still working: 12 seconds. Larger areas can take up to a minute.");
  assert.equal(logic.waitingNote(3, true), "Still working: 3 seconds. Reading where records were filed can take up to a minute.");
  assert.match(logic.COPIED_NOTE, /share no names and have no shapes/);
  assert.match(logic.COPIED_NOTE, /up to a minute/);
});

test("a split over many units with no clear leader is flat even when one passes 15%", () => {
  const many = (top, count) => Array.from({ length: count }, (_, index) => ({ code: `H${index}`, shareOfSubjectInUnit: index === 0 ? top : (1 - top) / (count - 1) }));
  const flat = (top, count) => logic.translateView(restated(many(top, count)), {}, "Distribution hub").flat;
  assert.equal(flat(0.16, 51), true); // fifty-one units, the largest holds a sixth
  assert.equal(flat(0.24, 10), true);
  assert.equal(flat(0.25, 10), false);
  assert.equal(flat(0.54, 10), false); // one unit holds more than half: a clear answer
  assert.equal(flat(0.16, 9), false); // few units: 16% each is simply an even split
  assert.equal(flat(0.14, 9), true);
});

test("pointing at a unit strengthens its own lines and the lines that carry its villages on", () => {
  const pointed = { side: "left", code: "HF_BIRCH" }; // holds V04, V05, V06
  assert.equal(logic.linkKind(pointed, "left", "HF_BIRCH", "V04", PICTURE), "strong");
  assert.equal(logic.linkKind(pointed, "left", "HF_ALDER", "V01", PICTURE), "");
  assert.equal(logic.linkKind(pointed, "right", "HUB_1", "V04", PICTURE), "onward"); // Birch's village, on to hub 1
  assert.equal(logic.linkKind(pointed, "right", "HUB_1", "V01", PICTURE), ""); // hub 1's line to another facility's village
  assert.equal(logic.linkKind(pointed, "right", "HUB_3", "V06", PICTURE), "onward");
  assert.equal(logic.linkKind(null, "left", "HF_BIRCH", "V04", PICTURE), "");
  const fromHub = { side: "right", code: "HUB_1" };
  assert.equal(logic.linkKind(fromHub, "left", "HF_ALDER", "V02", PICTURE), "onward");
  assert.equal(logic.linkKind(fromHub, "left", "HF_ALDER", "V03", PICTURE), "");
});

test("the map menu lists maps that open first and the ones that did not last, with a reason", () => {
  const menu = logic.mapMenu(["A_EMPTY", "ADMIN", "ROADS"], [{ name: "A_EMPTY", status: 404 }]);
  assert.deepEqual(menu.usable, ["ADMIN", "ROADS"]);
  assert.deepEqual(menu.entries, [
    { value: "ADMIN", label: "ADMIN", unavailable: false },
    { value: "ROADS", label: "ROADS", unavailable: false },
    { value: "A_EMPTY", label: "A_EMPTY (unavailable: it has no areas)", unavailable: true },
  ]);
  assert.equal(menu.message, "");
  const named = logic.mapMenu(["H"], [], (map) => `${map} map`);
  assert.deepEqual(named.entries, [{ value: "H", label: "H map", unavailable: false }]);
});

test("each reason a map did not open is said in a few plain words", () => {
  assert.equal(logic.mapProblem(404), "it has no areas");
  assert.equal(logic.mapProblem(401), "your sign-in cannot open it");
  assert.equal(logic.mapProblem(403), "your sign-in cannot open it");
  assert.equal(logic.mapProblem(422), "it is too large to open");
  assert.equal(logic.mapProblem(502), "it could not be opened just now");
  assert.equal(logic.mapProblem(0), "it could not be opened just now");
  for (const status of [404, 401, 422, 502]) assert.doesNotMatch(logic.mapProblem(status), /\d/);
});

test("when no map opens the page says so plainly and says what to do", () => {
  const none = logic.mapMenu(["A", "B"], [{ name: "A", status: 404 }, { name: "B", status: 502 }]);
  assert.deepEqual(none.usable, []);
  assert.equal(none.entries.every((entry) => entry.unavailable), true);
  assert.equal(none.message, "None of this tenant's 2 maps could be opened. Choose another tenant, or try again in a moment.");
  const refused = logic.mapMenu(["A"], [{ name: "A", status: 401 }]);
  assert.equal(refused.message, "None of this tenant's 1 map could be opened. Your sign-in does not allow it: sign in again, or ask for access.");
  assert.equal(logic.mapMenu([], []).message, ""); // no maps listed at all is a different case
});
