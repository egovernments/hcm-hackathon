// Everything the page says and draws, worked out from the service's answers.
// No DOM, no network: this file is tested on its own with `node --test`.

// Terms a planner may not know. The same words every time they appear.
export const HINTS = {
  footprint: "The ground an area covers, counted in its smallest units.",
  zone: "A piece of ground covered by exactly the same set of the areas you chose.",
  share: "How much of one area lies inside another. It differs by direction.",
  unplaced: "The part of an area that no unit of the other map covers.",
  source: "What the answer was worked out from: shared names, shapes, or where records were filed.",
};

// One colour and one pattern per chosen area, used wherever that area appears.
// Colours are DIGIT's chart and brand colours; the pattern means colour is never the only signal.
export const STYLES = [
  { color: "#0B4B66", pattern: "solid" },
  { color: "#C84C0E", pattern: "stripes" },
  { color: "#048BD0", pattern: "dots" },
  { color: "#8E29BF", pattern: "bars" },
  { color: "#00703C", pattern: "cross" },
  { color: "#9E5F00", pattern: "rings" },
  { color: "#0057BD", pattern: "zigzag" },
  { color: "#B91900", pattern: "grid" },
  { color: "#505A5F", pattern: "stripes-back" },
  { color: "#EA8A3B", pattern: "dots-large" },
  { color: "#0BABDE", pattern: "bars-wide" },
  { color: "#363636", pattern: "checks" },
];

export function styleFor(position) {
  return STYLES[position % STYLES.length];
}

// ---------- names ----------

export function areaName(names, code) {
  return (names && names.areas && names.areas[code]) || code;
}

export function levelName(names, level) {
  return (names && names.levels && names.levels[level]) || level;
}

export function treeName(names, tree) {
  return (names && names.trees && names.trees[tree]) || tree;
}

// What to call a subject of a request: an area by its name, a campaign or project by its own.
export function subjectName(names, subject) {
  if (subject.kind === "campaign" || subject.kind === "project") {
    const id = subject.rootProjectId || subject.projectId;
    const known = names && names.projects && names.projects[id];
    if (known) return known;
    return subject.kind === "campaign" ? "Campaign" : "Project";
  }
  return areaName(names, subject.code);
}

// ---------- numbers and lists ----------

export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many || one + "s"}`;
}

export function percent(share) {
  if (share === null || share === undefined) return "none";
  if (share > 0 && share < 0.01) return "less than 1%";
  if (share < 1 && share > 0.99) return "more than 99%";
  return `${Math.round(share * 100)}%`;
}

export function listOf(items) {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

export function allOfThem(count) {
  if (count === 2) return "Both";
  return `All ${COUNT_WORDS[count] || count}`;
}

// What one unit of the answer is, in words.
export function unitWords(result, leafNoun) {
  if (result.atomKind === "H3 cell") {
    return { one: "cell", many: "cells", note: "A cell is a patch of ground about one kilometre across." };
  }
  const noun = (leafNoun || "smallest unit").toLowerCase();
  return { one: noun, many: noun.endsWith("s") ? noun : noun + "s", note: "" };
}

// ---------- comparison ----------

// The one-sentence answer at the top of a comparison.
export function compareSentence(result, labels, leafNoun) {
  if (result.comparable === false) {
    return "These areas cannot be compared: their maps share no names, and there is nothing else to lay them over each other with.";
  }
  const words = unitWords(result, leafNoun);
  const count = labels.length;
  const everywhere = result.zones.find((zone) => zone.subjects.length === count);
  const shared = everywhere ? everywhere.units : 0;
  if (count === 2) {
    const [first, second] = result.subjects;
    const sized = (label, subject) => `${label} (${plural(subject.units, words.one, words.many)})`;
    const pair = `${sized(labels[0], first)} and ${sized(labels[1], second)}`;
    if (!shared) return `${pair} share no ${words.many}.`;
    return `${pair} share ${plural(shared, words.one, words.many)}.`;
  }
  if (!shared) return `No ${words.one} is covered by all ${COUNT_WORDS[count] || count} areas.`;
  return `${allOfThem(count)} areas cover ${plural(shared, words.one, words.many)} together.`;
}

// "33% of the facility is in the hub", both ways, never a bare matrix.
export function shareSentences(row, weightedBy) {
  const what = weightedBy === "units" || weightedBy === "cells" ? "" : ` (by ${weightedBy})`;
  return [
    `${percent(row.shareOfAInB)} of ${row.a} is in ${row.b}${what}.`,
    `${percent(row.shareOfBInA)} of ${row.b} is in ${row.a}${what}.`,
  ];
}

// Zones as rows with bars drawn to one scale: the largest zone is the full width.
export function zoneRows(result) {
  const largest = Math.max(1, ...result.zones.map((zone) => zone.units));
  return result.zones.map((zone) => ({
    members: zone.subjects,
    units: zone.units,
    width: zone.units / largest,
    atoms: zone.atoms || [],
    overlapDays: zone.overlapDays,
    datedSubjects: zone.datedSubjects || 0,
  }));
}

// What a zone means for delivery, when the subjects are campaigns or projects.
export function campaignReading(zone, allLabels) {
  const members = zone.members || zone.subjects;
  const names = listOf(members);
  const absent = allLabels.filter((label) => !members.includes(label));
  if (members.length === 1) {
    return `${names} runs alone here: it needs its own visit.`;
  }
  const everyone = absent.length === 0;
  const who = everyone ? `${allOfThem(members.length)} run` : `${names} run`;
  const tail = everyone ? "" : ` ${listOf(absent)} ${absent.length === 1 ? "does" : "do"} not reach it.`;
  if (zone.datedSubjects < 2) {
    return `${who} here, but dates are not known for all of them.${tail}`;
  }
  if (zone.overlapDays === 0) {
    return `${everyone ? allOfThem(members.length) : names} cover this ground on different dates: separate visits.${tail}`;
  }
  if (zone.overlapDays === null || zone.overlapDays === undefined) {
    return `${who} here together with no end date set: one visit can serve them.${tail}`;
  }
  return `${who} here together for ${plural(zone.overlapDays, "day")}: one visit can serve them.${tail}`;
}

export function hasCampaigns(result) {
  return result.subjects.some((subject) => subject.kind === "campaign" || subject.kind === "project");
}

// ---------- how was this answered? ----------

const LADDER = [
  { id: "shared codes", label: "Shared names", detail: "Both maps name the same smallest units, so they can be matched one for one." },
  { id: "geometry", label: "Shapes", detail: "The areas' drawn shapes are laid over each other." },
  { id: "records", label: "Where records were filed", detail: "The areas are placed by where their records are located." },
];

// The three sources as a ladder, the one used marked, with why the ones above it were not used.
export function sourceLadder(result) {
  const used = result.source === "project tasks" ? "records" : result.source;
  const position = Math.max(0, LADDER.findIndex((step) => step.id === used));
  const sharesNames = (result.trees || []).every((tree) =>
    (tree.commonWith || []).every((other) => other.sharedLeaves > 0),
  );
  return LADDER.map((step, index) => {
    let state = index === position ? "used" : index < position ? "skipped" : "not needed";
    let why = "";
    if (state === "skipped" && step.id === "shared codes") {
      why = sharesNames
        ? "You asked for a different source."
        : "These maps share no names for their smallest units.";
    }
    if (state === "skipped" && step.id === "geometry") {
      why = "Not every area here has a drawn shape.";
    }
    if (state === "used" && result.source === "project tasks") {
      why = "Placed by the campaign's own recorded work.";
    }
    return { ...step, state, why };
  });
}

// What was counted, whether counts are exact, and what was left out.
export function countedLines(result) {
  const lines = [];
  const counted = {
    units: "Counted: the smallest units of the maps, one each.",
    cells: "Counted: cells of ground, by area and not by people.",
    records: "Counted: address records filed under each area.",
    households: "Counted: households filed under each area.",
    tasks: "Counted: the campaign's own delivery tasks.",
  }[result.weightedBy];
  if (counted) lines.push(counted);
  if (result.countsAre) {
    lines.push(
      result.countsAre.startsWith("rounded")
        ? `Counts are ${result.countsAre}.`
        : "Counts are exact where they are shown.",
    );
  }
  const hidden = (result.findings || [])
    .filter((finding) => finding.kind === "cells below minimum")
    .reduce((sum, finding) => sum + finding.count, 0);
  if (result.minimumCount) {
    lines.push(
      `${plural(hidden, "cell was", "cells were")} left out for holding fewer than ${result.minimumCount}. ` +
        "Small counts are hidden so that no single household or person can be picked out.",
    );
  }
  return lines;
}

// ---------- findings ----------

// kind -> [said of one, said of several, why it matters]
const NOTES = {
  gap: ["cell of the area's own shape is covered by none of its parts", "cells of the area's own shape are covered by none of its parts", "The parts may be drawn too small, or one is missing."],
  spill: ["cell of its parts lies outside the area's own shape", "cells of its parts lie outside the area's own shape", "The parts and the whole were drawn separately and disagree."],
  "ragged leaf": ["unit stops above the lowest level of the map", "units stop above the lowest level of the map", "They count as smallest units, so sizes are not like for like."],
  "repeated code": ["name appears more than once in this map", "names appear more than once in this map", "Only the first place of each was used."],
  "no geometry": ["part has no usable shape", "parts have no usable shape", "They are left out of an answer by shape, so it understates the area."],
  "geometry not read": ["part has a shape that could not be read", "parts have a shape that could not be read", "They were treated as having none."],
  "point only": ["part is drawn as a single point", "parts are drawn as single points", "Each stands for one cell only, whatever its real size."],
  "point with radius": ["part is drawn as a point and was widened by the distance you gave", "parts are drawn as points and were widened by the distance you gave", "Their size is your assumption, not a drawn boundary."],
  "centroid cell": ["part is too small to fill a cell", "parts are too small to fill a cell", "Each stands for the one cell it falls in."],
  "sibling overlap": ["cell is claimed by more than one part of this area", "cells are claimed by more than one part of this area", "Neighbouring parts were drawn overlapping; both keep the ground."],
  "project not placed": ["project could not be placed in this map", "projects could not be placed in this map", "Their area is missing or belongs to another map."],
  "projects overlap": ["unit is covered by more than one project of this campaign", "units are covered by more than one project of this campaign", "Work there may be planned twice."],
  "intended, not observed": ["planned unit has nothing recorded", "planned units have nothing recorded", "They may not have been reached yet."],
  "observed, not intended": ["unit has work recorded that was filed outside its own project's area", "units have work recorded that was filed outside their own project's area", "Either the record is wrong or the plan missed that ground."],
  "cells below minimum": ["cell was left out for holding too few records", "cells were left out for holding too few records", "Small counts are hidden so no single household or person can be picked out."],
  "records not located": ["record has no usable position", "records have no usable position", "They could not be placed and are left out."],
};

// Findings that are about the area as a whole, not a number of things.
const WHOLE = {
  "own geometry": ["Placed by its own shape, because none of its parts has one.", "This is coarser than an answer built from its parts."],
  "not placed by geometry": ["Could not be placed by shape.", "Too few of its parts have one."],
  "dates differ": ["Its projects run on different dates.", "One period is shown, from the earliest start to the latest end."],
};

// A finding as a plain note with why it matters.
export function findingNote(finding) {
  const who = finding.subject ? `${finding.subject}: ` : "";
  const several = finding.count !== 1;
  if (finding.kind === "gap" && finding.message.includes("root project")) {
    return {
      text: `${who}${plural(finding.count, "unit")} inside the campaign's area ${several ? "have" : "has"} no project of ${several ? "their" : "its"} own.`,
      why: "The campaign's top-level area is wider than where it actually plans to work.",
    };
  }
  if (WHOLE[finding.kind]) {
    return { text: who + WHOLE[finding.kind][0], why: WHOLE[finding.kind][1] };
  }
  const note = NOTES[finding.kind];
  if (!note) return { text: `${who}${finding.count}: ${finding.message}.`, why: "" };
  return { text: `${who}${finding.count} ${several ? note[1] : note[0]}.`, why: note[2] };
}

// ---------- drawing ----------

// Outlines of cells ([latitude, longitude] corners) as SVG paths inside a box.
// A plain projection is enough: this is a diagram of cells, not a map.
export function cellPaths(outlines, width, height, margin = 8) {
  const cells = Object.keys(outlines);
  if (!cells.length) return { paths: {}, width, height };
  const corners = cells.flatMap((cell) => outlines[cell]);
  const latitudes = corners.map((corner) => corner[0]);
  const longitudes = corners.map((corner) => corner[1]);
  const south = Math.min(...latitudes);
  const north = Math.max(...latitudes);
  const west = Math.min(...longitudes);
  const east = Math.max(...longitudes);
  const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const spanX = Math.max((east - west) * squeeze, 1e-9);
  const spanY = Math.max(north - south, 1e-9);
  const scale = Math.min((width - 2 * margin) / spanX, (height - 2 * margin) / spanY);
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  const paths = {};
  for (const cell of cells) {
    const points = outlines[cell].map(([latitude, longitude]) => {
      const x = offsetX + (longitude - west) * squeeze * scale;
      const y = offsetY + (north - latitude) * scale;
      return `${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    paths[cell] = `M${points.join("L")}Z`;
  }
  return { paths, width, height };
}

// Which zone each listed cell belongs to, for colouring the diagram.
export function cellZones(result) {
  const zoneOf = {};
  result.zones.forEach((zone, index) => {
    (zone.atoms || []).forEach((cell) => {
      zoneOf[cell] = index;
    });
  });
  return zoneOf;
}

// ---------- the two-tree picture ----------

// Given the units of two maps and the villages each holds, what lights up for one unit:
// its villages, and the units of the other map that share any of them.
export function related(side, code, picture) {
  const own = picture[side].find((unit) => unit.code === code);
  if (!own) return { villages: [], others: [] };
  const other = side === "left" ? "right" : "left";
  const villages = own.leaves;
  const others = picture[other]
    .filter((unit) => unit.leaves.some((leaf) => villages.includes(leaf)))
    .map((unit) => ({ code: unit.code, shared: unit.leaves.filter((leaf) => villages.includes(leaf)).length }));
  return { villages, others };
}

export function pictureSentence(side, code, picture, names) {
  const { villages, others } = related(side, code, picture);
  if (!villages.length) return "";
  const parts = others.map((other) => `${plural(other.shared, "village")} with ${areaName(names, other.code)}`);
  return `${areaName(names, code)} holds ${plural(villages.length, "village")}. It shares ${listOf(parts)}.`;
}

// ---------- states ----------

// A message a planner understands, and what to do next. Never the raw error.
export function problem(status, code) {
  if (status === 401 && code === "NOT_SIGNED_IN") {
    return { title: "Sign in to see this", next: "This tenant holds real data. Sign in, or switch to the made-up tenant to look around." };
  }
  if (status === 401 || status === 403) {
    return { title: "Your sign-in does not allow this", next: "It may have expired, or your role may not include this data. Sign in again, or ask for access." };
  }
  if (status === 404) {
    return { title: "Nothing found", next: "That area is not in this map. Pick it again from the list on the left." };
  }
  if (status === 422) {
    return { title: "That is too large or not possible", next: "Pick smaller areas: a facility or a ward rather than a whole district or country." };
  }
  if (status === 504) {
    return { title: "That took too long", next: "Pick a smaller area and try again. What was already read is kept, so a second try gets further." };
  }
  if (status === 0) {
    return { title: "The service could not be reached", next: "Check your connection and try again." };
  }
  return { title: "Something went wrong on the server", next: "Try again in a moment. If it keeps happening, tell the team that runs this service." };
}

// The body of a compare request for the areas chosen, asking for everything the page draws.
export function compareBody(tenantId, subjects) {
  return { tenantId, subjects, includeAtoms: true, includeOutlines: true };
}
