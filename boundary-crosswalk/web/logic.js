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
    if (!shared) return `${labels[0]} and ${labels[1]} share no ${words.many}.`;
    return (
      `${labels[0]} and ${labels[1]} share ${plural(shared, words.one, words.many)}: ` +
      `${shared} of ${labels[0]}'s ${first.units} and ${shared} of ${labels[1]}'s ${second.units}.`
    );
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
