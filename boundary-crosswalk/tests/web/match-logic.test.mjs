import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as match from "../../web/match-logic.js";

// What the service answers for the made-up tenant three-maps. The Python tests fail when
// this file is no longer that answer, so the page is tested against the real shape.
const ANSWER = JSON.parse(readFileSync(new URL("./match-three-maps-answer.json", import.meta.url), "utf8"));
const CONFIG = {
  tenantId: "three-maps",
  reference: { hierarchyType: "ADMIN", name: "Administrative map" },
  others: [
    { hierarchyType: "HEALTH", name: "Health map", selected: true },
    { hierarchyType: "CENSUS", name: "Census map", selected: false },
  ],
};
const cards = match.matchCards(ANSWER, CONFIG);
const card = (code) => cards.find((item) => item.code === code);
const row = (first, second) => ANSWER.pairs.find((pair) => pair.boundaryCode === first && pair.similarBoundaryCode === second);

test("the request names the reference first and only the maps ticked, and asks for pictures", () => {
  assert.deepEqual(match.matchBody(CONFIG, ["CENSUS"]), { tenantId: "three-maps", sides: [{ hierarchyType: "ADMIN" }, { hierarchyType: "CENSUS" }], includeMatrix: true });
  assert.deepEqual(match.matchBody(CONFIG, ["CENSUS", "HEALTH"]).sides.map((side) => side.hierarchyType), ["ADMIN", "HEALTH", "CENSUS"]);
  assert.equal(match.matchBody(CONFIG, []).sides.length, 1);
});

test("a picture becomes runs of equal squares, and squares in neither shape are left out", () => {
  const drawn = match.pictureRuns(["0113", "3320", "0000"]);
  assert.deepEqual([drawn.columns, drawn.rows], [4, 3]);
  assert.deepEqual(drawn.runs, [
    { row: 0, start: 1, length: 2, kind: "first" },
    { row: 0, start: 3, length: 1, kind: "both" },
    { row: 1, start: 0, length: 2, kind: "both" },
    { row: 1, start: 2, length: 1, kind: "second" },
  ]);
  assert.deepEqual(match.pictureRuns(undefined), { columns: 0, rows: 0, runs: [] });
});

test("the runs cover exactly the squares the service marked", () => {
  const pair = row("A02", "H02");
  const marked = pair.matrix.join("").replaceAll("0", "").length;
  const drawn = match.pictureRuns(pair.matrix);
  assert.equal(drawn.runs.reduce((total, run) => total + run.length, 0), marked);
  assert.deepEqual([...new Set(drawn.runs.map((run) => run.kind))].sort(), ["both", "first", "second"]);
});

test("the arithmetic is the service's own counts and confidence, in words", () => {
  assert.equal(match.arithmetic(row("A02", "H02")), "1,807 cells in both ÷ 2,041 in either = 0.89");
  assert.equal(match.arithmetic(row("A01", "H01")), "1,929 cells in both ÷ 1,929 in either = 1.00");
  assert.equal(match.sharesLine(row("A04", "C04N")), "48% of A04 lies inside C04N, and 100% of C04N inside A04.");
  assert.equal(match.distanceLine(row("A02", "H02")), "Their centres are 79 m apart.");
  assert.equal(match.far(2768.2), "2.8 km");
});

test("the text for a picture gives the same numbers as the lines beside it", () => {
  const pair = row("A02", "H02");
  const text = match.pictureText(pair);
  assert.ok(text.startsWith("A02 and H02 drawn over each other on one grid."));
  assert.ok(text.includes(match.arithmetic(pair)) && text.includes(match.sharesLine(pair)));
});

test("there is one card per village of the reference map, with its partners map by map", () => {
  assert.deepEqual(cards.map((item) => item.code), ["A01", "A02", "A03", "A04", "A05", "A06"]);
  const shifted = card("A02");
  assert.deepEqual(shifted.maps.map((map) => map.name), ["Health map", "Census map"]);
  const [health] = shifted.maps[0].partners;
  assert.equal(health.code, "H02");
  assert.deepEqual(health.band, { key: "same", label: "Same", meaning: "0.8 or above" });
  assert.equal(health.arithmetic, "1,807 cells in both ÷ 2,041 in either = 0.89");
  assert.equal(health.picture.columns, 24);
  assert.equal(card("A03").maps[0].partners[0].band.meaning, "0.5 up to 0.8");
});

test("a village that is two on another map is shown as two weak partners with a line that says so", () => {
  const census = card("A04").maps[1];
  assert.deepEqual(census.partners.map((item) => [item.code, item.band.label]), [["C04N", "Weak"], ["C04S", "Weak"]]);
  assert.equal(census.split, "A04 is one village on the Administrative map and 2 on the Census map: C04N and C04S. They are not joined here. A person has to decide.");
  assert.equal(card("A04").maps[0].split, "");
  assert.equal(census.partners[0].band.meaning, "below 0.5");
});

test("a place with nothing to measure says why in plain words", () => {
  const none = card("A06");
  assert.equal(none.why, "A06 could not be measured: no shape is drawn for it on this map.");
  assert.deepEqual(none.maps, []);
  const [spot] = card("A03").maps[1].partners;
  assert.equal(spot.note, "C07 is drawn as a point, so there is no overlap to measure.");
  assert.equal(spot.distance, "Their centres are 222 m apart.");
  assert.equal(spot.band, undefined);
});

test("with three maps each village says how far all three agree, or that it is on two only", () => {
  assert.equal(card("A01").group, "Across all 3 maps: 1,929 cells in all ÷ 1,929 in any = 1.00 (same).");
  assert.match(card("A02").group, /^Across all 3 maps: [\d,]+ cells in all ÷ [\d,]+ in any = 0\.78 \(close\)\.$/);
  assert.equal(card("A03").group, "On 2 of the 3 maps only, so there is no figure across all of them.");
  const two = { ...ANSWER, sides: ANSWER.sides.slice(0, 2), pairs: ANSWER.pairs.filter((pair) => pair.side === 1) };
  assert.ok(match.matchCards(two, CONFIG).every((item) => item.group === "" && item.maps.length <= 1));
});

test("places of the other maps that are in no pair are named", () => {
  assert.deepEqual(match.leftOver(ANSWER, CONFIG), [
    "H06 on the Health map overlaps no village of the Administrative map.",
    "H07 on the Health map could not be measured: it is drawn as a point, not an area, and no place of another map holds it.",
    "C09 on the Census map overlaps no village of the Administrative map.",
  ]);
});

test("the block for the merged campaign is the answer's own, unchanged", () => {
  assert.deepEqual(JSON.parse(match.villagesText(ANSWER)), ANSWER.villages);
});

test("a map with no partner for a village says so", () => {
  const censusOnly = { ...ANSWER, sides: [ANSWER.sides[0], ANSWER.sides[2]], pairs: ANSWER.pairs.filter((pair) => pair.side === 2) };
  const lonely = match.matchCards(censusOnly, CONFIG).find((item) => item.code === "A03");
  assert.equal(lonely.maps[0].partners.length, 1); // the point, by distance only
  const none = { ...ANSWER, pairs: [], groups: [] };
  assert.equal(match.matchCards(none, CONFIG).find((item) => item.code === "A03"), undefined);
});

test("the summary is read one sentence at a time, and a decimal point does not end one", () => {
  const read = match.sentences(ANSWER.summary);
  assert.equal(read.length, 7);
  assert.equal(read[0], "Of 6 places on ADMIN, 4 have a partner on HEALTH at 0.8 or above and 1 more between 0.5 and 0.8.");
  assert.equal(read.join(" "), ANSWER.summary);
  assert.deepEqual(match.sentences("A02 and H02 overlap at 0.89 and their centres are 79 m apart."), ["A02 and H02 overlap at 0.89 and their centres are 79 m apart."]);
  assert.deepEqual(match.sentences("their centres are 2.8 km apart. Done."), ["their centres are 2.8 km apart.", "Done."]);
});
