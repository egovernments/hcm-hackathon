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
  if (allCampaigns(result)) return campaignHeadline(everywhere, count, words);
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

export function allCampaigns(result) {
  const subjects = result.subjects || [];
  return subjects.length > 0 && subjects.every((subject) => subject.kind === "campaign" || subject.kind === "project");
}

// The headline when every subject is a campaign: it leads with delivery, not with areas.
function campaignHeadline(everywhere, count, words) {
  const who = `${allOfThem(count)} campaigns`;
  if (!everywhere) return `No ${words.one} has ${count === 2 ? "both" : `all ${COUNT_WORDS[count] || count}`} campaigns.`;
  const place = plural(everywhere.units, words.one, words.many);
  if ((everywhere.datedSubjects || 0) < count) return `${who} work in ${place}.`;
  if (everywhere.overlapDays === 0) return `${who} cover ${place}, but on different dates.`;
  if (everywhere.overlapDays === null || everywhere.overlapDays === undefined) {
    return `${who} run together in ${place}, with no end date set.`;
  }
  return `${who} run together in ${place} for ${plural(everywhere.overlapDays, "day")}.`;
}

// "33% of the facility is in the hub", both ways, never a bare matrix.
export function shareSentences(row, weightedBy) {
  const what = weightedBy === "units" || weightedBy === "cells" ? "" : ` (by ${weightedBy})`;
  return [
    `${percent(row.shareOfAInB)} of ${row.a} is in ${row.b}${what}.`,
    `${percent(row.shareOfBInA)} of ${row.b} is in ${row.a}${what}.`,
  ];
}

// The pairs with the most in common first; the rest are behind a "show all" control.
export function topShares(matrix, limit = 3) {
  const size = (row) => Math.max(row.shareOfAInB || 0, row.shareOfBInA || 0);
  const ordered = [...matrix].sort((first, second) => size(second) - size(first) || second.sharedUnits - first.sharedUnits);
  return { shown: ordered.slice(0, limit), hidden: ordered.slice(limit) };
}

// Zones as rows with one plain bar each, drawn to one scale: the largest zone is full width.
// With campaigns the order is delivery's: where all run together, then pairs, then alone.
export function zoneRows(result) {
  const largest = Math.max(1, ...result.zones.map((zone) => zone.units));
  const rows = result.zones.map((zone) => ({
    members: zone.subjects,
    units: zone.units,
    width: zone.units / largest,
    atoms: zone.atoms || [],
    overlapDays: zone.overlapDays,
    datedSubjects: zone.datedSubjects || 0,
  }));
  if (hasCampaigns(result)) {
    rows.sort((first, second) => second.members.length - first.members.length || second.units - first.units);
  }
  return rows;
}

// What a zone means for delivery: the count and the place first, then who runs there.
export function campaignReading(zone, allLabels, words = { one: "unit", many: "units" }) {
  const members = zone.members || zone.subjects;
  const names = listOf(members);
  const absent = allLabels.filter((label) => !members.includes(label));
  const place = `In ${plural(zone.units, words.one, words.many)}: `;
  if (members.length === 1) return `${place}${names} runs alone. It needs its own visit.`;
  const everyone = absent.length === 0;
  const who = everyone ? allOfThem(members.length).toLowerCase() : names;
  const tail = everyone ? "" : ` ${listOf(absent)} ${absent.length === 1 ? "is" : "are"} not here.`;
  if (zone.datedSubjects < 2) return `${place}${who} work here, but dates are not known for all of them.${tail}`;
  if (zone.overlapDays === 0) return `${place}${who} work here on different dates. Separate visits.${tail}`;
  if (zone.overlapDays === null || zone.overlapDays === undefined) {
    return `${place}${who} run together with no end date set. One visit can serve them.${tail}`;
  }
  return `${place}${who} run together for ${plural(zone.overlapDays, "day")}. One visit can serve them.${tail}`;
}

// ---------- dates ----------

const DAY = 86400000;
const dayOf = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);

// One bar per dated subject on a shared date axis, and the days all of them overlap.
export function timeline(subjects) {
  const dated = subjects.filter((subject) => subject.activeFrom);
  if (!dated.length) return null;
  const starts = dated.map((subject) => dayOf(subject.activeFrom));
  const known = dated.filter((subject) => subject.activeTo).map((subject) => dayOf(subject.activeTo));
  const first = Math.min(...starts);
  // A subject with no end date runs to the end of the axis and is marked as open.
  const last = Math.max(...known, ...starts.map((start) => start + 1)) + (known.length < dated.length ? 14 : 0);
  const span = Math.max(1, last - first + 1);
  const rows = dated.map((subject) => {
    const start = dayOf(subject.activeFrom);
    const end = subject.activeTo ? dayOf(subject.activeTo) : last;
    return {
      label: subject.label,
      from: subject.activeFrom,
      to: subject.activeTo || null,
      left: (start - first) / span,
      width: (end - start + 1) / span,
      open: !subject.activeTo,
    };
  });
  let overlap = null;
  if (dated.length > 1) {
    const from = Math.max(...starts);
    const ends = dated.map((subject) => (subject.activeTo ? dayOf(subject.activeTo) : last));
    const to = Math.min(...ends);
    if (from <= to) {
      const open = known.length === 0;
      overlap = { from: isoOf(from), to: open ? null : isoOf(to), days: open ? null : to - from + 1, left: (from - first) / span, width: (to - from + 1) / span };
    } else {
      overlap = { days: 0 };
    }
  }
  return { from: isoOf(first), to: isoOf(last), rows, overlap };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// A date the way a planner would write it: 20 March 2026.
export function plainDate(iso) {
  if (!iso) return "";
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

// A period the way a planner would write it: 20 to 31 March 2026.
export function dateRange(from, to) {
  if (!to) return `from ${plainDate(from)}, no end date`;
  if (from === to) return plainDate(from);
  const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  if (fromYear !== toYear) return `${plainDate(from)} to ${plainDate(to)}`;
  if (fromMonth !== toMonth) return `${fromDay} ${MONTHS[fromMonth - 1]} to ${plainDate(to)}`;
  return `${fromDay} to ${plainDate(to)}`;
}

export function overlapLabel(overlap) {
  if (!overlap) return "";
  if (overlap.days === 0) return "They are never active on the same day.";
  if (overlap.days === null) return `All active together from ${plainDate(overlap.from)}, with no end date set.`;
  return `All active together for ${plural(overlap.days, "day")}: ${dateRange(overlap.from, overlap.to)}.`;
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

// kind -> [said of one, said of several, why it matters]. {one} and {many} are the name of
// the map's smallest unit, so a note says "villages" where the level has that name.
const NOTES = {
  gap: ["cell of the area's own shape is covered by none of its parts", "cells of the area's own shape are covered by none of its parts", "The parts may be drawn too small, or one is missing."],
  spill: ["cell of its parts lies outside the area's own shape", "cells of its parts lie outside the area's own shape", "The parts and the whole were drawn separately and disagree."],
  "campaign gap": ["{one} inside the campaign's area has no project of its own", "{many} inside the campaign's area have no project of their own", "The campaign's top-level area is wider than where it actually plans to work."],
  "ragged leaf": ["{one} stops above the lowest level of the map", "{many} stop above the lowest level of the map", "They count as smallest units, so sizes are not like for like."],
  "repeated code": ["name appears more than once in this map", "names appear more than once in this map", "Only the first place of each was used."],
  "no geometry": ["part has no usable shape", "parts have no usable shape", "They are left out of an answer by shape, so it understates the area."],
  "geometry not read": ["part has a shape that could not be read", "parts have a shape that could not be read", "They were treated as having none."],
  "point only": ["part is drawn as a single point", "parts are drawn as single points", "Each stands for one cell only, whatever its real size."],
  "point with radius": ["part is drawn as a point and was widened by the distance you gave", "parts are drawn as points and were widened by the distance you gave", "Their size is your assumption, not a drawn boundary."],
  "centroid cell": ["part is too small to fill a cell", "parts are too small to fill a cell", "Each stands for the one cell it falls in."],
  "sibling overlap": ["cell is claimed by more than one part of this area", "cells are claimed by more than one part of this area", "Neighbouring parts were drawn overlapping; both keep the ground."],
  "project not placed": ["project could not be placed in this map", "projects could not be placed in this map", "Their area is missing or belongs to another map."],
  "projects overlap": ["{one} is covered by more than one project of this campaign", "{many} are covered by more than one project of this campaign", "Work there may be planned twice."],
  "intended, not observed": ["planned {one} has nothing recorded", "planned {many} have nothing recorded", "They may not have been reached yet."],
  "observed, not intended": ["{one} has work recorded that was filed outside its own project's area", "{many} have work recorded that was filed outside their own project's area", "Either the record is wrong or the plan missed that ground."],
  "cells below minimum": ["cell was left out for holding too few records", "cells were left out for holding too few records", "Small counts are hidden so no single household or person can be picked out."],
  "records not located": ["record has no usable position", "records have no usable position", "They could not be placed and are left out."],
};

// Findings that are about the area as a whole, not a number of things.
const WHOLE = {
  "own geometry": ["Placed by its own shape, because none of its parts has one.", "This is coarser than an answer built from its parts."],
  "not placed by geometry": ["Could not be placed by shape.", "Too few of its parts have one."],
  "dates differ": ["Its projects run on different dates.", "One period is shown, from the earliest start to the latest end."],
};

const UNITS = { one: "unit", many: "units" };

// What a finding says, without who it is about, and why it matters.
function noteBody(finding, words) {
  const kind = finding.kind === "gap" && finding.message.includes("root project") ? "campaign gap" : finding.kind;
  if (WHOLE[kind]) return { kind, body: WHOLE[kind][0], why: WHOLE[kind][1] };
  const note = NOTES[kind];
  if (!note) return { kind, body: `${finding.count}: ${finding.message}.`, why: "" };
  const said = (finding.count === 1 ? note[0] : note[1]).replace("{one}", words.one).replace("{many}", words.many);
  return { kind, body: `${finding.count} ${said}.`, why: note[2] };
}

// A finding as a plain note with why it matters.
export function findingNote(finding, words = UNITS) {
  const { body, why } = noteBody(finding, words);
  return { text: (finding.subject ? `${finding.subject}: ` : "") + body, why };
}

// Identical notes become one line naming every subject it applies to; notes of one kind
// share one "why this matters".
export function groupNotes(findings, words = UNITS) {
  const groups = [];
  findings.forEach((finding) => {
    const { kind, body, why } = noteBody(finding, words);
    let group = groups.find((item) => item.kind === kind);
    if (!group) groups.push((group = { kind, why, lines: [] }));
    let line = group.lines.find((item) => item.body === body);
    if (!line) group.lines.push((line = { body, subjects: [] }));
    if (finding.subject && !line.subjects.includes(finding.subject)) line.subjects.push(finding.subject);
  });
  return groups.map((group) => ({
    why: group.why,
    lines: group.lines.map((line) => (line.subjects.length ? `${listOf(line.subjects)}: ${line.body}` : line.body)),
  }));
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

// How a line from a unit to one of its villages is drawn while a unit is pointed at:
// "strong" for the pointed-at unit's own lines, "onward" for the lines that carry its
// villages on to the units of the other map, and "" for the rest.
export function linkKind(pointed, side, code, leaf, picture) {
  if (!pointed) return "";
  if (pointed.side === side) return pointed.code === code ? "strong" : "";
  return related(pointed.side, pointed.code, picture).villages.includes(leaf) ? "onward" : "";
}

// Which chosen areas mark which villages and units of the picture. Each chosen area comes
// with the villages it covers; a unit is marked when it is itself one of the chosen areas.
export function pictureMarks(chosen, picture, trees) {
  const villages = {};
  const units = { left: {}, right: {} };
  chosen.forEach((item, position) => {
    (item.villages || []).forEach((village) => {
      (villages[village] = villages[village] || []).push(position);
    });
    ["left", "right"].forEach((side) => {
      picture[side].forEach((unit) => {
        if (item.code === unit.code && item.hierarchyType === trees[side]) {
          (units[side][unit.code] = units[side][unit.code] || []).push(position);
        }
      });
    });
  });
  return { villages, units };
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

// ---------- restating an area in another map ----------

export function levelAbove(levels, level) {
  const position = levels.indexOf(level);
  return position > 0 ? levels[position - 1] : null;
}

// An area restated in another map's units: bars of the split, what is unplaced, and whether
// the result is flat (no unit holds much of it, so the level is too fine to tell apart).
export function translateView(result, names, levelNoun) {
  const label = result.subject.label;
  const noun = (levelNoun || "unit").toLowerCase();
  if (result.comparable === false) {
    return { sentence: `${label} cannot be restated in that map: the two maps share no names, and nothing else places it.`, rows: [], unplaced: null, flat: false };
  }
  const units = [...(result.units || [])].sort((first, second) => second.shareOfSubjectInUnit - first.shareOfSubjectInUnit);
  // A split is drawn on a scale of 0 to 100%: a third of the area fills a third of the track.
  const rows = units.map((unit) => ({
    code: unit.code,
    name: areaName(names, unit.code),
    share: unit.shareOfSubjectInUnit,
    width: Math.min(1, Math.max(0, unit.shareOfSubjectInUnit)),
    held: (unit.atoms || []).map((code) => areaName(names, code)),
  }));
  const whole = result.subject.intendedUnits || result.subject.units || 0;
  const missing = (result.notInTargetTree || 0) + (result.aboveTargetLevel || 0);
  const unplaced = result.unplaced ? result.unplaced.share : whole ? missing / whole : 0;
  let sentence;
  if (!rows.length) {
    sentence = `${label} does not fall in any ${noun} of that map.`;
  } else if (rows.length === 1 && rows[0].share > 0.995) {
    sentence = `All of ${label} is in ${rows[0].name}.`;
  } else {
    const top = rows.slice(0, 3).map((row) => `${percent(row.share)} in ${row.name}`);
    const more = rows.length > 3 ? `, and ${rows.length - 3} more` : "";
    sentence = `${label} lies in ${plural(rows.length, noun)}: ${listOf(top)}${more}.`;
  }
  // Flat: no unit holds much of the area. Either none reaches about 15%, or there are many
  // units and none reaches a quarter.
  const flat = rows.length > 0 && (rows[0].share < 0.15 || (rows.length >= 10 && rows[0].share < 0.25));
  return { sentence, rows, unplaced, flat };
}

export const FLAT_NOTE =
  "No single unit holds much of this area. Units this small cannot be told apart by position, so this level is too fine.";

// ---------- where a campaign planned to work and where work was recorded ----------

export function footprintView(result, names, words = UNITS) {
  const label = result.subject.label;
  const named = (part) => listOf(((part && part.atoms) || []).map((code) => areaName(names, code)));
  if (!result.intended) {
    return { sentence: `${label} covers ${plural(result.units, words.one, words.many)}.`, lines: [] };
  }
  const planned = result.intended.units;
  const silent = result.intendedNotObserved.units;
  const lines = [];
  if (silent) {
    const which = named(result.intendedNotObserved);
    lines.push(`${plural(silent, `planned ${words.one} has`, `planned ${words.many} have`)} nothing recorded${which ? `: ${which}` : ""}.`);
  }
  const outside = result.observedNotIntended;
  if (outside && outside.units) {
    const which = named(outside);
    lines.push(`Work was also recorded in ${plural(outside.units, words.one, words.many)} outside its own project's area${which ? `: ${which}` : ""}.`);
  } else if (outside) {
    lines.push("No work was recorded outside the plan.");
  }
  const beyond = result.observedNotIntendedByCell;
  if (beyond && beyond.units) {
    lines.push(`${plural(beyond.units, "cell")} of recorded work ${beyond.units === 1 ? "lies" : "lie"} outside the planned shape.`);
  }
  return {
    sentence: `${label} planned ${plural(planned, words.one, words.many)}. Work was recorded in ${planned - silent} of them.`,
    lines,
  };
}

// ---------- looking up a place ----------

// Its path in each map, as breadcrumbs to read side by side.
export function locateRows(result, names) {
  return result.trees.map((tree) => ({
    tree: treeName(names, tree.hierarchyType),
    found: tree.found,
    crumbs: (tree.path || []).map((node) => ({ name: areaName(names, node.code), level: levelName(names, node.boundaryType) })),
  }));
}

// ---------- the tour, and reusing a call ----------

export function toolOf(path) {
  return { "/compare": "compare", "/translate": "translate", "/footprint": "footprint", "/locate": "locate" }[path] || null;
}

export function stepLabel(index, count) {
  return `Step ${index + 1} of ${count}`;
}

// The call behind a result, for someone who will make it from their own service.
// The sign-in is never shown: a placeholder stands where it goes.
export function requestShown(path, body, signedIn) {
  const shown = { ...body };
  delete shown.RequestInfo;
  const withSignIn = signedIn ? { RequestInfo: { authToken: "<your HCM sign-in token>" }, ...shown } : shown;
  return { method: "POST", path, body: JSON.stringify(withSignIn, null, 2) };
}

// ---------- signing in, and waiting ----------

// What to tell someone whose sign-in did not work. Never HCM's own words.
export function signInProblem(status, code) {
  if (status === 429) return "Too many attempts. Wait a few minutes, then try again.";
  if (status === 401 || code === "SIGN_IN_REFUSED") return "That username, password or tenant was not accepted. Check them and try again.";
  if (status === 404) return "Sign-in is not available on this service.";
  if (status === 0) return "The service could not be reached. Check your connection and try again.";
  // HCM answers a tenant it does not know with an error of its own, not a refusal.
  return "Sign-in did not go through. Check the tenant name. If it is right, try again in a moment.";
}

// What to show while an answer is on its way, by how long it has taken.
export function waitingNote(seconds, byRecords) {
  if (seconds < 3) return "Working it out…";
  const why = byRecords ? "Reading where records were filed can take up to a minute." : "Larger areas can take up to a minute.";
  return `Still working: ${plural(seconds, "second")}. ${why}`;
}

// What a page says before the first request to a tenant that is an imported copy.
export const COPIED_NOTE =
  "This tenant's two maps share no names and have no shapes, so answers here come from where records were filed. That can take up to a minute. Counts only are read.";

// ---------- the maps of a tenant ----------

// Why a map did not open, in a few words for the menu.
export function mapProblem(status) {
  if (status === 404) return "it has no areas";
  if (status === 401 || status === 403) return "your sign-in cannot open it";
  if (status === 422) return "it is too large to open";
  return "it could not be opened just now";
}

// The menu of a tenant's maps after trying them in order: the ones that may open first, in
// their order, then the ones that did not, marked unavailable with the reason. `failed` is
// the maps tried before one opened, each with the status it failed with.
export function mapMenu(maps, failed, nameOf = (map) => map) {
  const down = new Map(failed.map((item) => [item.name, item.status]));
  const usable = maps.filter((map) => !down.has(map));
  const entries = [
    ...usable.map((map) => ({ value: map, label: nameOf(map), unavailable: false })),
    ...maps
      .filter((map) => down.has(map))
      .map((map) => ({ value: map, label: `${nameOf(map)} (unavailable: ${mapProblem(down.get(map))})`, unavailable: true })),
  ];
  let message = "";
  if (maps.length && !usable.length) {
    message = `None of this tenant's ${plural(maps.length, "map")} could be opened. ` +
      (failed.every((item) => item.status === 401 || item.status === 403)
        ? "Your sign-in does not allow it: sign in again, or ask for access."
        : "Choose another tenant, or try again in a moment.");
  }
  return { usable, entries, message };
}
