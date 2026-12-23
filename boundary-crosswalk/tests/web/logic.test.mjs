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
    "Birch health facility and Hub 1 share 1 village: 1 of Birch health facility's 3 and 1 of Hub 1's 4.",
  );
});

test("two areas that share nothing say so, in the units of the answer", () => {
  const apart = comparison({ zones: [{ subjects: ["Hub 1"], units: 4 }, { subjects: ["Birch health facility"], units: 3 }] });
  assert.equal(
    logic.compareSentence(apart, ["Birch health facility", "Hub 1"], "Village"),
    "Birch health facility and Hub 1 share no villages.",
  );
  const cells = comparison({ atomKind: "H3 cell", zones: apart.zones });
  assert.equal(logic.compareSentence(cells, ["A", "B"]), "A and B share no cells.");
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
