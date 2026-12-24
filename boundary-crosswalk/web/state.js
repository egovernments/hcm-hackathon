// What the page knows for this visit. Page memory only: nothing here outlives a reload.

export const state = {
  tenant: null, // { id, kind, ... }
  names: null, // display names for a seed tenant; null where only codes are known
  levels: {}, // hierarchy type -> its levels, top to bottom
  trees: [], // the tenant's hierarchy types
  campaignTrees: {}, // campaign id -> the map it was planned in
  tool: "compare", // which question is being asked
  recordsKind: "all", // for a copied tenant: all records, or households only
  user: null, // { name, tenantId, roles } once signed in
  maxSubjects: 12,
  chosen: [], // { key, subject, name, meta }
  recent: [],
};

const listeners = [];

export function onChange(listener) {
  listeners.push(listener);
}

function changed() {
  listeners.forEach((listener) => listener());
}

export function keyOf(subject) {
  if (subject.kind === "campaign") return `campaign:${subject.rootProjectId}`;
  if (subject.kind === "project") return `project:${subject.projectId}`;
  return `${subject.hierarchyType}:${subject.code}`;
}

export function isChosen(subject) {
  return state.chosen.some((item) => item.key === keyOf(subject));
}

export function choose(subject, name, meta) {
  if (isChosen(subject) || state.chosen.length >= state.maxSubjects) return false;
  state.chosen.push({ key: keyOf(subject), subject, name, meta });
  changed();
  return true;
}

export function unchoose(key) {
  const gone = state.chosen.find((item) => item.key === key);
  if (!gone) return;
  state.chosen = state.chosen.filter((item) => item.key !== key);
  state.recent = [gone, ...state.recent.filter((item) => item.key !== key)].slice(0, 6);
  changed();
}

export function setChosen(items) {
  state.chosen = items.slice(0, state.maxSubjects);
  changed();
}

export function positionOf(key) {
  return state.chosen.findIndex((item) => item.key === key);
}

// The name of a map's smallest unit, as the level is called: "Village", or "unit" when unknown.
export function leafLevel(hierarchyType) {
  const levels = state.levels[hierarchyType] || [];
  return levels[levels.length - 1] || "";
}

export function setTool(tool) {
  state.tool = tool;
  changed();
}

// Start afresh for another tenant: nothing chosen or remembered carries over.
export function resetFor(tenant) {
  state.tenant = tenant;
  state.names = null;
  state.levels = {};
  state.trees = [];
  state.campaignTrees = {};
  state.chosen = [];
  state.recent = [];
  state.tool = "compare";
  changed();
}
