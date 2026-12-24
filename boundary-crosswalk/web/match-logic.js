// The match panel's words and shapes, worked out from a /match answer with no page involved.
// Every number shown is one the service returned; nothing is measured again here.

const KINDS = { 1: "first", 2: "second", 3: "both" };

export const BANDS = {
  same: { label: "Same", meaning: (answer) => `${answer.sameFrom} or above` },
  close: { label: "Close", meaning: (answer) => `${answer.reviewFrom} up to ${answer.sameFrom}` },
  weak: { label: "Weak", meaning: (answer) => `below ${answer.reviewFrom}` },
};

// Reasons the service gives for a place it could not measure, in words for a planner.
const REASONS = {
  "it has no geometry": "no shape is drawn for it on this map",
  "its drawn area is empty": "the shape drawn for it has no area",
  "it is drawn as a point, and no drawn place on another side holds it": "it is drawn as a point, not an area, and no place of another map holds it",
};

export const count = (number) => number.toLocaleString("en-US");
export const far = (metres) => (metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`);
const percent = (share) => `${Math.round(share * 100)}%`;
const mapName = (config, hierarchyType) => {
  const found = [config.reference, ...config.others].find((map) => map.hierarchyType === hierarchyType);
  return found ? found.name : hierarchyType;
};

// The request for the maps ticked: the reference first, then the others in the seed's order.
export function matchBody(config, ticked) {
  const others = config.others.filter((map) => ticked.includes(map.hierarchyType));
  const sides = [config.reference, ...others].map((map) => ({ hierarchyType: map.hierarchyType }));
  return { tenantId: config.tenantId, sides, includeMatrix: true, includeLayout: true };
}

// The picture the service returns, as runs of equal squares along each row, so the page
// draws a few rectangles and not hundreds. Squares in neither shape are left out.
export function pictureRuns(matrix) {
  const runs = [];
  (matrix || []).forEach((line, row) => {
    let start = 0;
    while (start < line.length) {
      let end = start + 1;
      while (end < line.length && line[end] === line[start]) end += 1;
      if (KINDS[line[start]]) runs.push({ row, start, length: end - start, kind: KINDS[line[start]] });
      start = end;
    }
  });
  return { columns: matrix && matrix.length ? matrix[0].length : 0, rows: (matrix || []).length, runs };
}

export function arithmetic(row) {
  return `${count(row.cellsInBoth)} cells in both ÷ ${count(row.cellsInEither)} in either = ${row.confidence.toFixed(2)}`;
}

export function sharesLine(row) {
  const [a, b] = [row.boundaryCode, row.similarBoundaryCode];
  return `${percent(row.shareOfFirstInSecond)} of ${a} lies inside ${b}, and ${percent(row.shareOfSecondInFirst)} of ${b} inside ${a}.`;
}

// Nothing is said about a distance that rounds to nothing: "0 m apart" tells a reader less
// than the picture beside it.
export function distanceLine(row) {
  const metres = row.distanceMetres;
  return metres === null || metres === undefined || Math.round(metres) === 0 ? "" : `Their centres are ${far(metres)} apart.`;
}

// What the picture shows, for someone who cannot see it: the same numbers as beside it.
export function pictureText(row) {
  const [a, b] = [row.boundaryCode, row.similarBoundaryCode];
  return `${a} and ${b} drawn over each other on one grid. ${arithmetic(row)}. ${sharesLine(row)}`;
}

// What each figure on a card means, said once above the cards. The levels are the answer's.
export function meanings(answer) {
  return [
    { term: "Confidence", meaning: "How much the two shapes overlap, from 0 (not at all) to 1 (the same shape)." },
    { term: "Same, Close, Weak", meaning: `Labels for the confidence: ${answer.sameFrom} or above, ${answer.reviewFrom} up to ${answer.sameFrom}, and below ${answer.reviewFrom}. They are advice. A person decides.` },
    { term: "Inside each other", meaning: "How much of each village lies inside the other. A half of a village is wholly inside it, yet holds only half of it." },
    { term: "Centres apart", meaning: "The distance between the middles of the two shapes." },
  ];
}

// The figures of one pair, short: the confidence, the two shares and the distance.
export function figures(row) {
  const shown = [];
  if (row.confidence !== null && row.confidence !== undefined) shown.push({ label: "Confidence", value: row.confidence.toFixed(2) });
  if (row.basis === "shape overlap" && row.cellsInEither) {
    shown.push({ label: "Inside each other", value: `${percent(row.shareOfFirstInSecond)} of ${row.boundaryCode}, ${percent(row.shareOfSecondInFirst)} of ${row.similarBoundaryCode}` });
  }
  const metres = row.distanceMetres;
  if (metres !== null && metres !== undefined && Math.round(metres) > 0) shown.push({ label: "Centres apart", value: far(metres) });
  return shown;
}

function partner(row, answer) {
  const base = { code: row.similarBoundaryCode, basis: row.basis, distance: distanceLine(row), figures: figures(row) };
  if (row.basis === "distance only") {
    return { ...base, note: `${row.note}.` };
  }
  const band = { key: row.band, label: BANDS[row.band].label, meaning: BANDS[row.band].meaning(answer) };
  if (row.basis === "same code") {
    return { ...base, band, note: "The same boundary is on both maps, under one code." };
  }
  if (!row.cellsInEither) {
    return { ...base, band, note: "The two shapes do not overlap at all." };
  }
  return { ...base, band, arithmetic: arithmetic(row), shares: sharesLine(row), picture: pictureRuns(row.matrix), pictureText: pictureText(row) };
}

function groupLine(group, maps) {
  if (!group || maps < 3) return "";
  const on = group.members.length;
  if (on < maps) return `On ${on} of the ${maps} maps only, so there is no figure across all of them.`;
  if (group.cellsInAny === null) return `Across all ${maps} maps: the same boundary on each.`;
  return `Across all ${maps} maps: ${group.confidence.toFixed(2)} (${BANDS[group.band].label.toLowerCase()}).`;
}

// How that figure across all maps was counted, for whoever opens the working.
function groupWorking(group, maps) {
  if (!group || maps < 3 || group.members.length < maps || group.cellsInAny === null) return "";
  return `${count(group.cellsInAll)} cells in all ${maps} ÷ ${count(group.cellsInAny)} in any = ${group.confidence.toFixed(2)}`;
}

// One card per place of the reference map: its partners on each other map, in map order.
export function matchCards(answer, config) {
  const [reference, ...others] = answer.sides;
  const unmeasured = new Map(reference.notMeasured.map((item) => [item.boundaryCode, item.reason]));
  const codes = [...new Set([...answer.groups.map((group) => group.boundaryCode), ...answer.pairs.map((row) => row.boundaryCode), ...unmeasured.keys(), ...reference.unmatched])].sort();
  return codes.map((code) => {
    const maps = others.map((side) => {
      const name = mapName(config, side.hierarchyType);
      const rows = answer.pairs.filter((row) => row.side === side.side && row.boundaryCode === code);
      const overlapping = rows.filter((row) => row.basis === "shape overlap" && row.confidence > 0);
      const split = overlapping.length > 1 ? `${code} is one ${config.placeNoun || "village"} on the ${mapName(config, reference.hierarchyType)} and ${overlapping.length} on the ${name}: ${overlapping.map((row) => row.similarBoundaryCode).join(" and ")}. They are not joined here. A person has to decide.` : "";
      return { name, partners: rows.map((row) => partner(row, answer)), split, none: rows.length ? "" : `No partner on the ${name}.` };
    });
    const reason = unmeasured.get(code);
    const why = reason ? `${code} could not be measured: ${REASONS[reason] || reason}.` : "";
    const group = answer.groups.find((item) => item.boundaryCode === code);
    return { code, map: mapName(config, reference.hierarchyType), maps: why ? [] : maps, why, group: groupLine(group, answer.sides.length), groupWorking: groupWorking(group, answer.sides.length) };
  });
}

// ---------- one shared map ----------

const TALL = 600; // the most the drawing is high
const WIDE = 960; // and wide
const EDGE = 30; // room around the villages, so the land has a coast
const APART = 42; // how far houses of different maps stand apart at one spot
export const HOUSE = { above: 37, below: 31, half: 21 }; // what a house takes with its score above and its code below

// The outline around a set of points, by the monotone chain: the land the places lie on.
function hull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => list.reduce((kept, point) => {
    while (kept.length > 1 && turn(kept[kept.length - 2], kept[kept.length - 1], point) <= 0) kept.pop();
    return [...kept, point];
  }, []);
  const lower = half(sorted);
  const upper = half([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

// Every map on one piece of ground: each village's outline in its map's own line, and a
// house per map at the village's spot, side by side so none hides another. A house of
// another map carries its confidence with the reference map. The picture is framed on the
// villages that have a partner, so they fill it; a place with no partner that lies outside
// that frame is named in `elsewhere` and not drawn. Null when the answer holds no layout.
// It is a diagram of made-up ground, not a real map.
export function sharedMap(answer, config) {
  const laid = answer.layout && answer.layout.sides;
  if (!laid || !laid.some((side) => side.places.length)) return null;
  const rowsOf = (side, code) => answer.pairs.filter((row) => (side.side === 0 ? row.boundaryCode === code : row.side === side.side && row.similarBoundaryCode === code));
  const partnered = (side, code) => rowsOf(side, code).some((row) => row.basis === "same code" || row.confidence > 0);
  const corners = (place) => [place.centre, ...place.outline.flat()];
  const framed = laid.flatMap((side) => side.places.filter((place) => partnered(side, place.boundaryCode)).flatMap(corners));
  const all = framed.length ? framed : laid.flatMap((side) => side.places.flatMap(corners));
  const [west, east] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  const [north, south] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const inside = (place) => corners(place).every(([x, y]) => x >= west && x <= east && y >= north && y <= south);
  const scale = Math.min((TALL - 2 * EDGE) / Math.max(south - north, 0.0001), (WIDE - 2 * EDGE) / Math.max(east - west, 0.0001));
  const spot = ([x, y]) => [Math.round((EDGE + (x - west) * scale) * 10) / 10, Math.round((EDGE + (y - north) * scale) * 10) / 10];
  const ground = [];
  const elsewhere = [];
  const maps = laid.map((side, index) => {
    const name = mapName(config, side.hierarchyType);
    const shift = (index - (laid.length - 1) / 2) * APART;
    const away = side.places.filter((place) => !partnered(side, place.boundaryCode) && !inside(place)).map((place) => place.boundaryCode);
    if (away.length) elsewhere.push({ index, name, codes: away });
    const places = side.places.filter((place) => !away.includes(place.boundaryCode)).map((place) => {
      const [x, y] = spot(place.centre);
      const paths = place.outline.map((ring) => {
        const drawn = ring.map(spot);
        ground.push(...drawn);
        return `${drawn.map((corner, n) => `${n ? "L" : "M"}${corner.join(" ")}`).join("")}Z`;
      });
      ground.push([x, y]);
      const rows = rowsOf(side, place.boundaryCode);
      const best = side.side === 0 ? null : rows.filter((row) => row.confidence !== null && row.confidence !== undefined).sort((a, b) => b.confidence - a.confidence)[0];
      const score = best ? { label: best.confidence.toFixed(2), band: best.band, with: best.boundaryCode } : null;
      return { code: place.boundaryCode, x: Math.round((x + shift) * 10) / 10, y, paths, score, alone: rows.length === 0 };
    });
    // Two houses of one map that stand nearly on each other, as the halves of a split village
    // do, are set one above the other with just room for each one's score and code, and the
    // two together are centred on the spot between them. That keeps them clear of each other
    // and as far inside the village's outline as they can be.
    const room = HOUSE.above + HOUSE.below;
    places.forEach((a, n) => places.slice(n + 1).forEach((b) => {
      if (Math.abs(a.x - b.x) < APART && Math.abs(a.y - b.y) < room * 1.25) {
        const middle = (a.y + b.y) / 2 + (HOUSE.above - HOUSE.below) / 2;
        const [upper, lower] = a.y <= b.y ? [a, b] : [b, a];
        upper.y = Math.round((middle - room / 2) * 10) / 10;
        lower.y = Math.round((middle + room / 2) * 10) / 10;
      }
    }));
    return { index, name, reference: side.side === 0, places };
  });
  // Houses of different maps that would still stand on each other are moved along, to the east.
  const standing = maps.flatMap((map) => map.places).sort((a, b) => a.x - b.x || a.y - b.y);
  standing.forEach((house, n) => standing.slice(0, n).forEach((earlier) => {
    if (Math.abs(house.y - earlier.y) < HOUSE.above + HOUSE.below && Math.abs(house.x - earlier.x) < APART) house.x = Math.round((earlier.x + APART) * 10) / 10;
  }));
  const land = `${hull(ground).map((corner, n) => `${n ? "L" : "M"}${corner.join(" ")}`).join("")}Z`;
  const known = new Set(laid.flatMap((side, index) => side.places.map((place) => `${index}:${place.boundaryCode}`)));
  const missing = answer.sides.flatMap((side, index) => side.notMeasured.filter((item) => !known.has(`${index}:${item.boundaryCode}`)).map((item) => `${item.boundaryCode} is not on the map: ${REASONS[item.reason] || item.reason}.`));
  const said = maps.flatMap((map) => map.places.map((place) => (place.score ? `${place.code} stands with ${place.score.with}: ${place.score.label}, ${BANDS[place.score.band].label.toLowerCase()}` : place.alone ? `${place.code} stands alone` : "")).filter(Boolean));
  const away = elsewhere.map((item) => `${item.codes.join(", ")} on the ${item.name}`);
  const width = Math.round((east - west) * scale + 2 * EDGE);
  const height = Math.round((south - north) * scale + 2 * EDGE);
  const text = `One shared map with the villages of the ${maps.map((map) => map.name).join(", the ")}. ${said.join(". ")}.${away.length ? ` Elsewhere, with no partner: ${away.join("; ")}.` : ""}`;
  return { width, height, land, maps, elsewhere, missing, text };
}

// ---------- the villages of each map, side by side ----------

const COLUMN = 150; // the width a map's houses stand in
const BETWEEN = 190; // room between two maps for a line and its score
const HEAD = 44; // room above for the maps' names
const ROW = 62; // the height one house takes

// The reference map stands between the other two when there are three, so no line crosses a map.
function columnOrder(sides) {
  return sides.length === 3 ? [sides[1], sides[0], sides[2]] : sides;
}

// A column of houses for each map and a row for each village of the reference map, with a
// line to each of its partners that carries the confidence. Houses with no partner stand
// below, in their own map's column. It is a diagram of which is which, not of where.
export function matchDiagram(answer, config) {
  const order = columnOrder(answer.sides);
  const centre = new Map(order.map((side, index) => [side.side, COLUMN / 2 + index * (COLUMN + BETWEEN)]));
  const columns = order.map((side) => ({ name: mapName(config, side.hierarchyType), reference: side.side === 0, x: centre.get(side.side) }));
  const houses = [];
  const links = [];
  let top = HEAD;
  matchCards(answer, config).forEach((card) => {
    const rows = answer.sides.slice(1).map((side) => answer.pairs.filter((row) => row.side === side.side && row.boundaryCode === card.code));
    const height = Math.max(1, ...rows.map((found) => found.length)) * ROW;
    const middle = top + height / 2;
    houses.push({ x: centre.get(0), y: middle, code: card.code, kind: card.why ? "unmeasured" : "reference", note: card.why ? "no shape drawn" : "" });
    rows.forEach((found, index) => {
      const side = answer.sides[index + 1];
      found.forEach((row, n) => {
        const y = middle + (n - (found.length - 1) / 2) * ROW;
        const scored = row.confidence !== null && row.confidence !== undefined;
        const band = scored ? row.band : "none";
        const label = scored ? row.confidence.toFixed(2) : far(row.distanceMetres);
        const words = scored ? `${label}, ${BANDS[row.band].label.toLowerCase()}` : `no overlap to measure, ${label} apart`;
        houses.push({ x: centre.get(side.side), y, code: row.similarBoundaryCode, kind: "other", note: "" });
        links.push({ x1: centre.get(0), y1: middle, x2: centre.get(side.side), y2: y, band, label, text: `${row.boundaryCode} and ${row.similarBoundaryCode}: ${words}` });
      });
    });
    top += height;
  });
  const alone = answer.sides.slice(1).map((side) => [...side.unmatched, ...side.notMeasured.map((item) => item.boundaryCode)].map((code) => ({ side: side.side, code })));
  const most = Math.max(0, ...alone.map((found) => found.length));
  const divider = most ? top + 14 : null;
  alone.forEach((found) => found.forEach((item, n) => houses.push({ x: centre.get(item.side), y: top + 44 + n * ROW + ROW / 2, code: item.code, kind: "alone", note: "no partner" })));
  const height = top + (most ? 44 + most * ROW : 0) + 10;
  const said = [...links.map((link) => link.text), ...houses.filter((house) => house.note).map((house) => `${house.code}: ${house.note}`)];
  return { width: (order.length - 1) * (COLUMN + BETWEEN) + COLUMN, height, columns, houses, links, divider, text: `The villages of the ${columns.map((column) => column.name).join(", the ")}, each joined to its partner. ${said.join(". ")}.` };
}

// Places of the other maps that are in no pair, so that nothing on a map goes unmentioned.
export function leftOver(answer, config) {
  return answer.sides.slice(1).flatMap((side) => {
    const name = mapName(config, side.hierarchyType);
    const alone = side.unmatched.map((code) => `${code} on the ${name} overlaps no ${config.placeNoun || "village"} of the ${mapName(config, answer.sides[0].hierarchyType)}.`);
    const unmeasured = side.notMeasured.map((item) => `${item.boundaryCode} on the ${name} could not be measured: ${REASONS[item.reason] || item.reason}.`);
    return [...alone, ...unmeasured];
  });
}

// The summary one sentence at a time, so a long one reads as a short list.
export function sentences(summary) {
  return (summary.match(/[^.]+(?:\.\d[^.]*)*\.(?=\s|$)/g) || [summary]).map((sentence) => sentence.trim());
}

// A line of the service's summary with each map's code replaced by the name the cards use.
// The codes are the answer's own sides; the names are the seed's.
export function named(line, answer, config) {
  const known = new Set([config.reference, ...config.others].map((map) => map.hierarchyType));
  return answer.sides.reduce((text, side) => {
    if (!known.has(side.hierarchyType)) return text; // no name for it: the code stays
    const code = side.hierarchyType.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return text.replace(new RegExp(`(^|[^\\w-])${code}(?![\\w-])`, "g"), `$1the ${mapName(config, side.hierarchyType)}`);
  }, line);
}

// The summary split for the top of the panel: the sentence about partners on each other map
// is the headline, with how far apart the sure partners are when that is more than nothing.
// Every other line, and a distance of nothing, goes under "More figures".
export function headline(answer, config) {
  const medians = answer.measures.bestPartners.map((found) => found.medianDistanceMetres).filter((metres) => metres !== null);
  const lead = [];
  const more = [];
  sentences(answer.summary).forEach((sentence) => {
    const line = named(sentence, answer, config);
    if (/^Of \d+ places? on /.test(sentence)) lead.push(line);
    else if (/^Partners at /.test(sentence) && Math.round(medians.shift()) > 0) lead.push(line);
    else more.push(line);
  });
  return lead.length ? { lead, more } : { lead: more.slice(0, 1), more: more.slice(1) };
}

export function villagesText(answer) {
  return JSON.stringify(answer.villages, null, 2);
}
