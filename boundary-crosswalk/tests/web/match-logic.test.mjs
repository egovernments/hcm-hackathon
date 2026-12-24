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
  assert.deepEqual(match.matchBody(CONFIG, ["CENSUS"]), { tenantId: "three-maps", sides: [{ hierarchyType: "ADMIN" }, { hierarchyType: "CENSUS" }], includeMatrix: true, includeLayout: true });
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
  assert.equal(match.distanceLine(row("A01", "H01")), ""); // nothing is said about 0 m
  assert.equal(match.distanceLine({ distanceMetres: 0.4 }), "");
  assert.equal(match.distanceLine({ distanceMetres: null }), "");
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
  assert.equal(card("A01").group, "Across all 3 maps: 1.00 (same).");
  assert.equal(card("A02").group, "Across all 3 maps: 0.78 (close).");
  assert.match(card("A02").groupWorking, /^[\d,]+ cells in all 3 ÷ [\d,]+ in any = 0\.78$/);
  assert.equal(card("A03").groupWorking, "");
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

test("the headline is the partner sentence for each other map, in the names the cards use", () => {
  const shown = match.headline(ANSWER, CONFIG);
  assert.deepEqual(shown.lead, [
    "Of 6 places on the Administrative map, 4 have a partner on the Health map at 0.8 or above and 1 more between 0.5 and 0.8.",
    "Of 6 places on the Administrative map, 3 have a partner on the Census map at 0.8 or above.",
  ]);
  assert.deepEqual(shown.more, [
    "Partners at 0.5 or above are 0 m apart on the median.",
    "1 place has only a partner below 0.5.",
    "Partners at 0.5 or above are 0 m apart on the median.",
    "1 place has no partner on any other map.",
    "4 places are on all 3 maps; together they overlap at 0.82 on the median.",
  ]);
  assert.equal(shown.lead.length + shown.more.length, match.sentences(ANSWER.summary).length); // nothing is dropped
});

test("a median distance of nothing stays out of the headline, and a real one is in it", () => {
  const two = {
    sides: ANSWER.sides.slice(0, 2),
    summary: "Of 6 places on ADMIN, 4 have a partner on HEALTH at 0.8 or above and 1 more between 0.5 and 0.8. Partners at 0.5 or above are 0 m apart on the median. 1 place has no partner.",
    measures: { bestPartners: [{ medianDistanceMetres: 0 }] },
  };
  assert.deepEqual(match.headline(two, CONFIG), {
    lead: ["Of 6 places on the Administrative map, 4 have a partner on the Health map at 0.8 or above and 1 more between 0.5 and 0.8."],
    more: ["Partners at 0.5 or above are 0 m apart on the median.", "1 place has no partner."],
  });
  const apart = { ...two, summary: two.summary.replace("0 m apart", "40 m apart"), measures: { bestPartners: [{ medianDistanceMetres: 40.2 }] } };
  assert.deepEqual(match.headline(apart, CONFIG).lead.slice(1), ["Partners at 0.5 or above are 40 m apart on the median."]);
  assert.deepEqual(match.headline(apart, CONFIG).more, ["1 place has no partner."]);
});

test("a map's code becomes its name only where it stands alone as a word", () => {
  const sides = [{ hierarchyType: "ADMIN" }, { hierarchyType: "HEALTH" }];
  assert.equal(match.named("on ADMIN, HEALTH. ADMINS and SUB-ADMIN stay", { sides }, CONFIG), "on the Administrative map, the Health map. ADMINS and SUB-ADMIN stay");
  assert.equal(match.named("on WATER", { sides: [{ hierarchyType: "WATER" }] }, CONFIG), "on WATER"); // no name known: the code stays
});

test("a summary with no partner sentence still has a headline", () => {
  const few = { sides: ANSWER.sides, summary: "A02 and H02 overlap at 0.89 and their centres are 79 m apart. Done.", measures: { bestPartners: [] } };
  assert.deepEqual(match.headline(few, CONFIG), { lead: ["A02 and H02 overlap at 0.89 and their centres are 79 m apart."], more: ["Done."] });
});

test("a pair's figures are short: the confidence, the two shares and the distance", () => {
  assert.deepEqual(match.figures(row("A02", "H02")), [
    { label: "Confidence", value: "0.89" },
    { label: "Inside each other", value: "94% of A02, 94% of H02" },
    { label: "Centres apart", value: "79 m" },
  ]);
  assert.deepEqual(match.figures(row("A01", "H01")).map((figure) => figure.label), ["Confidence", "Inside each other"]); // 0 m is left out
  assert.deepEqual(match.figures(row("A03", "C07")), [{ label: "Centres apart", value: "222 m" }]); // a point: no confidence
  assert.deepEqual(match.figures(row("A04", "C04N"))[1], { label: "Inside each other", value: "48% of A04, 100% of C04N" });
  assert.deepEqual(card("A02").maps[0].partners[0].figures, match.figures(row("A02", "H02")));
  assert.ok(card("A02").maps[0].partners[0].arithmetic); // the working is still there to open
});

test("each figure is explained once, in the answer's own levels", () => {
  const said = match.meanings(ANSWER);
  assert.deepEqual(said.map((item) => item.term), ["Confidence", "Same, Close, Weak", "Inside each other", "Centres apart"]);
  assert.ok(said[1].meaning.includes("0.8 or above, 0.5 up to 0.8, and below 0.5"));
  assert.ok(said.every((item) => item.meaning.length < 140 && !/cells|grid|union/.test(item.meaning)));
  assert.ok(match.meanings({ sameFrom: 0.9, reviewFrom: 0.7 })[1].meaning.includes("0.9 or above, 0.7 up to 0.9"));
});

test("each map is a column of houses, with the reference map between the other two", () => {
  const view = match.matchDiagram(ANSWER, CONFIG);
  assert.deepEqual(view.columns.map((column) => [column.name, column.reference]), [["Health map", false], ["Administrative map", true], ["Census map", false]]);
  assert.ok(view.columns[0].x < view.columns[1].x && view.columns[1].x < view.columns[2].x);
  const reference = view.houses.filter((house) => house.kind === "reference" || house.kind === "unmeasured");
  assert.deepEqual(reference.map((house) => house.code), ["A01", "A02", "A03", "A04", "A05", "A06"]);
  assert.ok(reference.every((house) => house.x === view.columns[1].x));
  assert.ok(reference.every((house, n) => n === 0 || house.y > reference[n - 1].y)); // one row each, top to bottom
  assert.deepEqual(reference[5], { x: view.columns[1].x, y: reference[5].y, code: "A06", kind: "unmeasured", note: "no shape drawn" });
});

test("a line joins a village to each partner, with the confidence and the band on it", () => {
  const view = match.matchDiagram(ANSWER, CONFIG);
  assert.equal(view.links.length, 11); // every pair of the answer
  const link = (text) => view.links.find((item) => item.text.startsWith(text));
  assert.deepEqual([link("A02 and H02").label, link("A02 and H02").band], ["0.89", "same"]);
  assert.deepEqual([link("A03 and H03").label, link("A03 and H03").band], ["0.68", "close"]);
  assert.ok(link("A02 and H02").x2 < link("A02 and H02").x1 && link("A02 and C02").x2 > link("A02 and C02").x1); // one each way
  assert.equal(link("A02 and H02").y1, link("A02 and H02").y2); // a single partner stands level with its village
  assert.deepEqual([link("A03 and C07").label, link("A03 and C07").band], ["222 m", "none"]); // a point: distance only
  assert.equal(link("A03 and C07").text, "A03 and C07: no overlap to measure, 222 m apart");
});

test("a village that is two on another map has two houses there, one above the other", () => {
  const view = match.matchDiagram(ANSWER, CONFIG);
  const halves = view.links.filter((link) => link.text.startsWith("A04 and C04"));
  assert.deepEqual(halves.map((link) => [link.label, link.band]), [["0.48", "weak"], ["0.47", "weak"]]);
  assert.ok(halves[0].y2 < halves[0].y1 && halves[1].y2 > halves[1].y1); // either side of the village's own row
  const y = (code) => view.houses.find((house) => house.code === code).y;
  assert.ok(y("A04") - y("A03") > y("A03") - y("A02")); // its row is taller, so nothing overlaps
  assert.ok(Math.abs(y("C04N") - y("C04S")) >= 60);
});

test("houses with no partner stand below, in their own map's column, and are said in words", () => {
  const view = match.matchDiagram(ANSWER, CONFIG);
  const alone = view.houses.filter((house) => house.kind === "alone");
  assert.deepEqual(alone.map((house) => [house.code, house.x === view.columns[0].x ? "Health" : "Census"]), [["H06", "Health"], ["H07", "Health"], ["C09", "Census"]]);
  assert.ok(alone.every((house) => house.y > view.divider && house.note === "no partner"));
  assert.ok(view.text.includes("A02 and H02: 0.89, same") && view.text.includes("C09: no partner") && view.text.includes("A06: no shape drawn"));
  assert.ok(view.houses.every((house) => house.y < view.height && house.x <= view.width));
});

test("two maps make two columns, and with every place paired there is nothing below", () => {
  const two = { ...ANSWER, sides: ANSWER.sides.slice(0, 2).map((side) => ({ ...side, unmatched: [], notMeasured: side.side ? [] : side.notMeasured })), pairs: ANSWER.pairs.filter((pair) => pair.side === 1) };
  const view = match.matchDiagram(two, CONFIG);
  assert.deepEqual(view.columns.map((column) => column.name), ["Administrative map", "Health map"]);
  assert.equal(view.divider, null);
  assert.equal(view.links.length, 5);
  assert.ok(view.width < match.matchDiagram(ANSWER, CONFIG).width);
});

test("the shared map is framed on the villages that have a partner, and is no taller than 600", () => {
  const view = match.sharedMap(ANSWER, CONFIG);
  assert.deepEqual(view.maps.map((map) => [map.name, map.reference, map.places.map((place) => place.code).join(" ")]), [
    ["Administrative map", true, "A01 A02 A03 A04 A05"],
    ["Health map", false, "H01 H02 H03 H04 H05"],
    ["Census map", false, "C01 C02 C04N C04S C05 C07"], // C07 has no partner but lies inside the frame
  ]);
  assert.ok(view.height <= 600 && view.width <= 960 && view.height >= 560); // the villages fill it
  const houses = view.maps.flatMap((map) => map.places);
  assert.ok(houses.every((house) => house.x > 0 && house.x < view.width && house.y > 0 && house.y < view.height));
  assert.ok(view.land.startsWith("M") && view.land.endsWith("Z"));
  assert.deepEqual(view.missing, ["A06 is not on the map: no shape is drawn for it on this map."]);
});

test("a place with no partner outside the frame is named under the map and not drawn", () => {
  const view = match.sharedMap(ANSWER, CONFIG);
  assert.deepEqual(view.elsewhere, [
    { index: 1, name: "Health map", codes: ["H06", "H07"] },
    { index: 2, name: "Census map", codes: ["C09"] },
  ]);
  const drawn = view.maps.flatMap((map) => map.places.map((place) => place.code));
  assert.ok(!drawn.includes("H06") && !drawn.includes("H07") && !drawn.includes("C09"));
  assert.ok(view.text.endsWith("Elsewhere, with no partner: H06, H07 on the Health map; C09 on the Census map."));
  const paired = { ...ANSWER, pairs: ANSWER.pairs, layout: { sides: ANSWER.layout.sides.map((side) => ({ ...side, places: side.places.filter((place) => !["H06", "H07", "C09"].includes(place.boundaryCode)) })) } };
  assert.deepEqual(match.sharedMap(paired, CONFIG).elsewhere, []);
});

test("houses of different maps stand side by side at one village, in the maps' order", () => {
  const view = match.sharedMap(ANSWER, CONFIG);
  const at = (code) => view.maps.flatMap((map) => map.places).find((place) => place.code === code);
  assert.equal(at("A01").y, at("H01").y);
  assert.equal(at("H01").y, at("C01").y);
  assert.ok(at("H01").x - at("A01").x > 41.9 && at("C01").x - at("H01").x > 41.9); // half as far again as before
  assert.ok(at("A05").y < at("A01").y); // north is up
  assert.ok(match.HOUSE.half >= 17 && match.HOUSE.above + match.HOUSE.below >= 66);
});

test("a house of another map carries its confidence, and every house has room for its score and code", () => {
  const view = match.sharedMap(ANSWER, CONFIG);
  const at = (code) => view.maps.flatMap((map) => map.places).find((place) => place.code === code);
  assert.deepEqual(at("H02").score, { label: "0.89", band: "same", with: "A02" });
  assert.deepEqual(at("H03").score, { label: "0.68", band: "close", with: "A03" });
  assert.equal(at("A02").score, null); // the reference map's own houses carry none
  assert.deepEqual([at("C07").alone, at("C07").score], [false, null]);
  const room = match.HOUSE.above + match.HOUSE.below;
  const houses = view.maps.flatMap((map) => map.places);
  houses.forEach((a, n) => houses.slice(n + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) > 41.9 || Math.abs(a.y - b.y) > room - 0.1, `${a.code} and ${b.code} overlap`)));
  assert.ok(view.text.includes("H02 stands with A02: 0.89, same"));
});

test("around a split village both halves keep their own house, score and code, clear of each other", () => {
  const view = match.sharedMap(ANSWER, CONFIG);
  const at = (code) => view.maps.flatMap((map) => map.places).find((place) => place.code === code);
  assert.deepEqual([at("C04N").score.label, at("C04S").score.label], ["0.48", "0.47"]);
  assert.equal(at("C04N").x, at("C04S").x);
  assert.ok(Math.abs(at("C04S").y - at("C04N").y - (match.HOUSE.above + match.HOUSE.below)) < 0.2); // one above the other, just not touching
  const top = at("C04N").y - match.HOUSE.above;
  const bottom = at("C04S").y + match.HOUSE.below;
  assert.ok(Math.abs((top + bottom) / 2 - at("A04").y) < 2); // and the two together centred on the village
  const edges = at("A04").paths[0].match(/[\d.]+ [\d.]+/g).map((corner) => Number(corner.split(" ")[1]));
  assert.ok(top > Math.min(...edges) && bottom < Math.max(...edges)); // inside the village's own outline
  assert.ok(at("C04N").y < at("A04").y && at("C04S").y > at("A04").y); // north half above, south half below
  assert.ok(at("C04N").x - at("H04").x > 41.9 && at("H04").x - at("A04").x > 41.9); // and clear of the other maps' houses
});

test("without a layout there is no shared map, and two maps draw two", () => {
  assert.equal(match.sharedMap({ ...ANSWER, layout: undefined }, CONFIG), null);
  assert.equal(match.sharedMap({ ...ANSWER, layout: { leftOut: "too many" } }, CONFIG), null);
  const two = { ...ANSWER, sides: ANSWER.sides.slice(0, 2), pairs: ANSWER.pairs.filter((pair) => pair.side === 1), layout: { sides: ANSWER.layout.sides.slice(0, 2) } };
  assert.deepEqual(match.sharedMap(two, CONFIG).maps.map((map) => map.name), ["Administrative map", "Health map"]);
});
