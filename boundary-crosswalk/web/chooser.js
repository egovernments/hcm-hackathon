// Choosing areas: pick a map, drill down level by level, search within a level.
// Each chosen area is a chip with its own colour and pattern. The question being asked
// decides how many areas are needed and what the button does.

import { Problem, call } from "./api.js";
import { byId, clear, el, swatch } from "./dom.js";
import { areaName, levelName, mapMenu, plural, treeName } from "./logic.js";
import { choose, isChosen, leafLevel, onChange, setTool, state, unchoose } from "./state.js";

let tree = null;
let parent = null; // { code, path } or null at the top of the map
let page = null;

const ASK = {
  compare: { button: "Compare these areas", needs: 2, help: (max) => `Choose two or more areas, up to ${max}. They can come from different maps.` },
  translate: { button: "Restate this area", needs: 1, help: () => "Choose one area, then the map and level to restate it in. The first area chosen is used." },
  footprint: { button: "Show where it worked", needs: 1, help: () => "Choose one campaign from the Campaigns tab. The first one chosen is used." },
  locate: { button: "Find this place", needs: 1, help: () => "Choose one area. The first area chosen is looked up in every map." },
};

function meta(hierarchyType, level) {
  return `${treeName(state.names, hierarchyType)} · ${levelName(state.names, level)}`;
}

function sizeOf(child) {
  const noun = levelName(state.names, leafLevel(tree)).toLowerCase() || "unit";
  return plural(child.leafUnits, noun);
}

function areaRow(child) {
  const subject = { hierarchyType: tree, code: child.code };
  const name = areaName(state.names, child.code);
  const level = levelName(state.names, child.boundaryType);
  const taken = isChosen(subject);
  const add = el("button", { className: "small", text: taken ? "Chosen" : "Choose", attributes: { type: "button", "aria-label": `${taken ? "Already chosen" : "Choose"}: ${name}` } });
  add.disabled = taken || state.chosen.length >= state.maxSubjects;
  add.addEventListener("click", () => choose(subject, name, meta(tree, child.boundaryType)));
  const detail = child.hasChildren ? `${level} · ${sizeOf(child)}` : level;
  const actions = [add];
  if (child.hasChildren) {
    const open = el("button", { className: "small quiet", text: "Open", attributes: { type: "button", "aria-label": `Open ${name} to see what is inside` } });
    open.addEventListener("click", () => show(child.code));
    actions.push(open);
  }
  return el("li", { className: "row" }, [
    el("div", { className: "row-text" }, [el("span", { className: "row-name", text: name }), el("span", { className: "row-meta", text: detail })]),
    el("div", { className: "row-actions" }, actions),
  ]);
}

function drawRows() {
  const rows = clear(byId("rows"));
  const wanted = byId("search").value.trim().toLowerCase();
  const shown = page.children.filter((child) => {
    const name = areaName(state.names, child.code).toLowerCase();
    return !wanted || name.includes(wanted) || child.code.toLowerCase().includes(wanted);
  });
  shown.forEach((child) => rows.append(areaRow(child)));
  let note = "";
  if (!page.children.length) note = "Nothing below this level. Go back up with the path above.";
  else if (!shown.length) note = "No area at this level matches. Clear the search to see them all.";
  else if (page.more) note = `Showing the first ${page.children.length} of ${page.total}. Search to narrow them.`;
  byId("rows-note").textContent = note;
}

function drawCrumbs() {
  const crumbs = clear(byId("crumbs"));
  const top = el("button", { className: "crumb", text: treeName(state.names, tree), attributes: { type: "button" } });
  top.addEventListener("click", () => show(null));
  crumbs.append(top);
  (parent ? parent.path : []).forEach((node, index, path) => {
    crumbs.append(el("span", { className: "crumb-gap", text: "›", attributes: { "aria-hidden": "true" } }));
    const last = index === path.length - 1;
    const crumb = el("button", { className: "crumb", text: areaName(state.names, node.code), attributes: { type: "button", ...(last ? { "aria-current": "location" } : {}) } });
    crumb.addEventListener("click", () => show(node.code));
    crumbs.append(crumb);
  });
}

async function show(code) {
  byId("rows-note").textContent = "Loading…";
  byId("search").value = "";
  const body = { tenantId: state.tenant.id, hierarchyType: tree, limit: 100, ...(code ? { parent: code } : {}) };
  try {
    page = await call("/browse", body);
  } catch {
    clear(byId("rows"));
    byId("rows-note").textContent = "This map could not be opened. Try another map, or try again.";
    return;
  }
  parent = page.parent;
  state.levels[tree] = page.levels;
  drawCrumbs();
  drawRows();
}

function simpleRow(name, detail, button) {
  return el("li", { className: "row" }, [
    el("div", { className: "row-text" }, [el("span", { className: "row-name", text: name }), el("span", { className: "row-meta", text: detail })]),
    el("div", { className: "row-actions" }, [button]),
  ]);
}

function drawChips() {
  const chips = clear(byId("chips"));
  state.chosen.forEach((item, position) => {
    const remove = el("button", { className: "chip-remove", text: "×", attributes: { type: "button", "aria-label": `Remove ${item.name}` } });
    remove.addEventListener("click", () => unchoose(item.key));
    chips.append(
      el("li", { className: "chip" }, [swatch(position), el("span", { className: "chip-text" }, [el("span", { className: "chip-name", text: item.name }), el("span", { className: "chip-meta", text: item.meta })]), remove]),
    );
  });
  const ask = ASK[state.tool];
  const count = state.chosen.length;
  let help = ask.help(state.maxSubjects);
  if (state.tool === "compare" && count === 1) help = "Choose at least one more area to compare it with.";
  if (state.tool === "compare" && count > 1) help = `${count} areas chosen. You can add up to ${state.maxSubjects}.`;
  byId("chooser-help").textContent = help;
  byId("compare").textContent = ask.button;
  byId("compare").disabled = count < ask.needs;
  byId("target").hidden = state.tool !== "translate";
  byId("copied").hidden = !state.tenant || state.tenant.kind !== "copied";
  const recent = state.recent.filter((item) => !state.chosen.some((chosen) => chosen.key === item.key));
  byId("recent").hidden = recent.length === 0;
  const list = clear(byId("recent-rows"));
  recent.forEach((item) => {
    const again = el("button", { className: "small", text: "Choose again", attributes: { type: "button", "aria-label": `Choose again: ${item.name}` } });
    again.addEventListener("click", () => choose(item.subject, item.name, item.meta));
    list.append(simpleRow(item.name, item.meta, again));
  });
}

function drawCampaigns() {
  const list = clear(byId("campaigns"));
  const projects = (state.names && state.names.projects) || {};
  const ids = Object.keys(projects);
  byId("tab-campaigns").hidden = ids.length === 0;
  ids.forEach((id) => {
    const subject = { kind: "campaign", rootProjectId: id, hierarchyType: state.campaignTrees[id] };
    const taken = isChosen(subject);
    const add = el("button", { className: "small", text: taken ? "Chosen" : "Choose", attributes: { type: "button", "aria-label": `${taken ? "Already chosen" : "Choose"}: ${projects[id]}` } });
    add.disabled = taken || state.chosen.length >= state.maxSubjects;
    add.addEventListener("click", () => choose(subject, projects[id], "Campaign"));
    list.append(simpleRow(projects[id], "Campaign, with its dates", add));
  });
}

function tabs() {
  const pairs = [["tab-map", "panel-map"], ["tab-campaigns", "panel-campaigns"]];
  function select(index, focus) {
    pairs.forEach(([tab, panel], position) => {
      const on = position === index;
      byId(tab).setAttribute("aria-selected", String(on));
      byId(tab).tabIndex = on ? 0 : -1;
      byId(panel).hidden = !on;
    });
    if (focus) byId(pairs[index][0]).focus();
  }
  pairs.forEach(([tab], index) => {
    byId(tab).addEventListener("click", () => select(index, false));
    byId(tab).addEventListener("keydown", (event) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") select((index + 1) % pairs.length, true);
    });
  });
  return select;
}

// The levels of the map an area is restated in, lowest levels left out when they are the leaves.
export async function fillTargetLevels(wanted) {
  const target = byId("target-tree").value;
  if (!state.levels[target]) {
    try {
      state.levels[target] = (await call("/browse", { tenantId: state.tenant.id, hierarchyType: target, limit: 1 })).levels;
    } catch {
      state.levels[target] = [];
    }
  }
  const levels = state.levels[target].slice(1);
  const select = clear(byId("target-level"));
  levels.forEach((level) => select.append(el("option", { text: levelName(state.names, level), attributes: { value: level } })));
  const fallback = levels[Math.max(0, levels.length - 2)];
  select.value = levels.includes(wanted) ? wanted : fallback || "";
}

export function selectTool(tool) {
  const radio = document.querySelector(`#ask input[value="${tool}"]`);
  if (radio) radio.checked = true;
  setTool(tool);
}

let wired = false;
let selectTab = () => {};

function wire() {
  byId("tree").addEventListener("change", () => {
    tree = byId("tree").value;
    show(null);
  });
  byId("target-tree").addEventListener("change", () => fillTargetLevels());
  byId("search").addEventListener("input", () => page && drawRows());
  byId("tree-open").addEventListener("click", () => {
    const typed = byId("tree-typed").value.trim();
    if (!typed) return;
    tree = typed;
    if (!state.trees.includes(typed)) state.trees.push(typed);
    show(null);
  });
  selectTab = tabs();
  document.querySelectorAll('#ask input[name="ask"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      setTool(radio.value);
      if (radio.value === "footprint" && !byId("tab-campaigns").hidden) selectTab(1, false);
    });
  });
  document.querySelectorAll('#copied input[name="records"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      state.recordsKind = radio.value;
    });
  });
  onChange(() => {
    drawChips();
    if (page) drawRows();
    drawCampaigns();
  });
}

// Set the chooser up for a tenant. It can be called again when the tenant changes.
export async function startChooser(trees) {
  if (!wired) wire();
  wired = true;
  state.trees = trees;
  page = null;
  parent = null;
  clear(byId("rows"));
  clear(byId("crumbs"));
  byId("rows-note").textContent = "";
  // Try the maps in order and open on the first that works: a tenant can list a map that
  // has no areas, or one this sign-in may not read, and the page must not open on that.
  const failed = [];
  let opened = null;
  for (const name of trees) {
    try {
      opened = await call("/browse", { tenantId: state.tenant.id, hierarchyType: name, limit: 100 });
      tree = name;
      break;
    } catch (error) {
      failed.push({ name, status: error instanceof Problem ? error.status : 500 });
    }
  }
  const menu = mapMenu(trees, failed, (name) => treeName(state.names, name));
  state.trees = menu.usable;
  const select = clear(byId("tree"));
  const target = clear(byId("target-tree"));
  menu.entries.forEach((entry) => {
    const option = el("option", { text: entry.label, attributes: { value: entry.value } });
    option.disabled = entry.unavailable;
    select.append(option);
    if (!entry.unavailable) target.append(el("option", { text: entry.label, attributes: { value: entry.value } }));
  });
  byId("typed").hidden = trees.length > 0;
  selectTool("compare");
  selectTab(0, false);
  drawChips();
  drawCampaigns();
  if (!opened) {
    byId("rows-note").textContent = menu.message;
    return;
  }
  select.value = tree;
  if (menu.usable[1]) target.value = menu.usable[1];
  page = opened;
  parent = page.parent;
  state.levels[tree] = page.levels;
  drawCrumbs();
  drawRows();
  await fillTargetLevels();
}
