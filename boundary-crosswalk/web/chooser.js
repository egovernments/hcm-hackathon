// Choosing areas: pick a map, drill down level by level, search within a level.
// Each chosen area is a chip with its own colour and pattern.

import { call } from "./api.js";
import { byId, clear, el, swatch } from "./dom.js";
import { areaName, levelName, plural, treeName } from "./logic.js";
import { choose, isChosen, onChange, state, unchoose } from "./state.js";

let tree = null;
let parent = null; // { code, path } or null at the top of the map
let page = null;

function meta(hierarchyType, level) {
  return `${treeName(state.names, hierarchyType)} · ${levelName(state.names, level)}`;
}

function areaRow(child) {
  const subject = { hierarchyType: tree, code: child.code };
  const name = areaName(state.names, child.code);
  const level = levelName(state.names, child.boundaryType);
  const taken = isChosen(subject);
  const add = el("button", {
    className: "small",
    text: taken ? "Chosen" : "Choose",
    attributes: { type: "button", "aria-label": `${taken ? "Already chosen" : "Choose"}: ${name}` },
  });
  add.disabled = taken || state.chosen.length >= state.maxSubjects;
  add.addEventListener("click", () => choose(subject, name, meta(tree, child.boundaryType)));
  const parts = [el("span", { className: "row-name", text: name }), el("span", { className: "row-meta", text: `${level} · ${plural(child.leafUnits, "unit")}` })];
  const actions = [add];
  if (child.hasChildren) {
    const open = el("button", { className: "small quiet", text: "Open", attributes: { type: "button", "aria-label": `Open ${name} to see what is inside` } });
    open.addEventListener("click", () => show(child.code));
    actions.push(open);
  }
  return el("li", { className: "row" }, [el("div", { className: "row-text" }, parts), el("div", { className: "row-actions" }, actions)]);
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
  state.leafLevel[tree] = page.levels[page.levels.length - 1];
  drawCrumbs();
  drawRows();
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
  const count = state.chosen.length;
  byId("chooser-help").textContent =
    count === 0
      ? `Choose two or more areas, up to ${state.maxSubjects}. They can come from different maps.`
      : count === 1
        ? "Choose at least one more area to compare it with."
        : `${count} areas chosen. You can add up to ${state.maxSubjects}.`;
  byId("compare").disabled = count < 2;
  const recent = state.recent.filter((item) => !state.chosen.some((chosen) => chosen.key === item.key));
  byId("recent").hidden = recent.length === 0;
  const list = clear(byId("recent-rows"));
  recent.forEach((item) => {
    const again = el("button", { className: "small", text: "Choose again", attributes: { type: "button", "aria-label": `Choose again: ${item.name}` } });
    again.addEventListener("click", () => choose(item.subject, item.name, item.meta));
    list.append(el("li", { className: "row" }, [el("div", { className: "row-text" }, [el("span", { className: "row-name", text: item.name }), el("span", { className: "row-meta", text: item.meta })]), el("div", { className: "row-actions" }, [again])]));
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
    list.append(el("li", { className: "row" }, [el("div", { className: "row-text" }, [el("span", { className: "row-name", text: projects[id] }), el("span", { className: "row-meta", text: "Campaign, with its dates" })]), el("div", { className: "row-actions" }, [add])]));
  });
}

function tabs() {
  const pairs = [["tab-map", "panel-map"], ["tab-campaigns", "panel-campaigns"]];
  function select(index) {
    pairs.forEach(([tab, panel], position) => {
      const on = position === index;
      byId(tab).setAttribute("aria-selected", String(on));
      byId(tab).tabIndex = on ? 0 : -1;
      byId(panel).hidden = !on;
    });
    byId(pairs[index][0]).focus();
  }
  pairs.forEach(([tab], index) => {
    byId(tab).addEventListener("click", () => select(index));
    byId(tab).addEventListener("keydown", (event) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") select((index + 1) % pairs.length);
    });
  });
}

export async function startChooser(trees) {
  const select = clear(byId("tree"));
  trees.forEach((name) => select.append(el("option", { text: treeName(state.names, name), attributes: { value: name } })));
  select.addEventListener("change", () => {
    tree = select.value;
    show(null);
  });
  byId("search").addEventListener("input", drawRows);
  tabs();
  onChange(() => {
    drawChips();
    if (page) drawRows();
    drawCampaigns();
  });
  drawChips();
  drawCampaigns();
  tree = trees[0];
  await show(null);
}
