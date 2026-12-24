// The live picture: two maps over the same row of villages, with a faint line from each unit
// to its villages. Pointing at a unit of either map strengthens its lines and lights up the
// units of the other map that share its villages. Chosen areas are marked in their own colour
// and pattern. Clicking a unit chooses it.

import { call } from "./api.js";
import { byId, clear, el, svg, swatch } from "./dom.js";
import { areaName, levelName, linkKind, pictureMarks, pictureSentence, plural, related, treeName } from "./logic.js";
import { choose, onChange, state } from "./state.js";

const IDLE = "Point at or tab to a unit of either map. Click one to choose it.";
const covered = new Map(); // chosen area -> the villages it covers, asked once per visit
let redraw = () => {};

// Walk one map down to a level, a node at a time, and collect each unit with its villages.
async function unitsAt(tenantId, hierarchyType, level) {
  const units = [];
  async function leavesOf(code) {
    const page = await call("/browse", { tenantId, hierarchyType, parent: code, limit: 100 });
    const leaves = [];
    for (const child of page.children) {
      if (child.hasChildren) leaves.push(...(await leavesOf(child.code)));
      else leaves.push(child.code);
    }
    return leaves;
  }
  async function walk(parent) {
    const page = await call("/browse", { tenantId, hierarchyType, limit: 100, ...(parent ? { parent } : {}) });
    state.levels[hierarchyType] = page.levels;
    for (const child of page.children) {
      if (child.boundaryType === level) units.push({ code: child.code, leaves: await leavesOf(child.code) });
      else if (child.hasChildren) await walk(child.code);
    }
  }
  await walk(null);
  return units;
}

// The villages a chosen area or campaign covers, from the service, remembered for the visit.
async function villagesOf(item) {
  if (!covered.has(item.key)) {
    try {
      const answer = await call("/footprint", { tenantId: state.tenant.id, subject: item.subject, includeAtoms: true });
      covered.set(item.key, answer.atomKind === "leaf code" ? answer.atoms : []);
    } catch {
      covered.set(item.key, []);
    }
  }
  return covered.get(item.key);
}

const average = (numbers) => numbers.reduce((sum, value) => sum + value, 0) / Math.max(1, numbers.length);

// One or the other is on screen: the picture, or the strip that brings it back.
export function collapsePicture(collapsed) {
  const strip = byId("picture-toggle");
  byId("why").classList.toggle("collapsed", collapsed);
  byId("picture").hidden = collapsed;
  strip.hidden = !collapsed;
  strip.setAttribute("aria-expanded", String(!collapsed));
  if (collapsed) strip.focus({ preventScroll: true });
  else redraw();
}

export async function showPicture(config) {
  const box = byId("picture");
  const tenantId = state.tenant.id;
  let picture;
  try {
    const [left, right] = await Promise.all([
      unitsAt(tenantId, config.left.hierarchyType, config.left.level),
      unitsAt(tenantId, config.right.hierarchyType, config.right.level),
    ]);
    picture = { left, right };
  } catch {
    clear(box).append(el("p", { className: "muted", text: "The picture could not be loaded. The tools below still work." }));
    return;
  }
  const names = state.names;
  const trees = { left: config.left.hierarchyType, right: config.right.hierarchyType };
  const village = levelName(names, config.shared).toLowerCase();
  // Villages in the order of the first map's units, so each of those sits over its own.
  const villages = [...new Set([...picture.left, ...picture.right].flatMap((unit) => unit.leaves))];
  const sentence = el("p", { className: "picture-says", attributes: { role: "status" }, text: IDLE });
  const pills = new Map();
  const buttons = { left: new Map(), right: new Map() };
  const lines = svg("svg", { class: "links", "aria-hidden": "true", focusable: "false" });
  let active = null;

  function drawLines() {
    const frame = stage.getBoundingClientRect();
    lines.setAttribute("viewBox", `0 0 ${frame.width} ${frame.height}`);
    lines.replaceChildren();
    ["left", "right"].forEach((side) => {
      picture[side].forEach((unit) => {
        const from = buttons[side].get(unit.code).getBoundingClientRect();
        unit.leaves.forEach((leaf) => {
          const pill = pills.get(leaf);
          if (!pill) return;
          const to = pill.getBoundingClientRect();
          // The pointed-at unit's own lines, and the lines that carry its villages on to
          // the units of the other map.
          const weight = linkWeight(active, side, unit, leaf);
          lines.append(
            svg("line", {
              x1: from.left + from.width / 2 - frame.left,
              y1: (side === "left" ? from.bottom : from.top) - frame.top,
              x2: to.left + to.width / 2 - frame.left,
              y2: (side === "left" ? to.top : to.bottom) - frame.top,
              class: weight ? `link ${weight}` : "link",
            }),
          );
        });
      });
    });
  }

  function linkWeight(pointed, side, unit, leaf) {
    return linkKind(pointed, side, unit.code, leaf, picture);
  }

  function light(side, code) {
    active = code ? { side, code } : null;
    const lit = code ? related(side, code, picture) : { villages: [], others: [] };
    pills.forEach((pill, leaf) => pill.classList.toggle("lit", lit.villages.includes(leaf)));
    ["left", "right"].forEach((which) => {
      buttons[which].forEach((button, unit) => {
        const other = lit.others.find((item) => item.code === unit);
        button.classList.toggle("active", which === side && unit === code);
        button.classList.toggle("shares", which !== side && Boolean(other));
        button.querySelector(".count").textContent = which !== side && other ? `shares ${other.shared}` : "";
      });
    });
    sentence.textContent = code ? pictureSentence(side, code, picture, names) : IDLE;
    drawLines();
  }

  // Where a unit sits over the row of villages: across its own villages when they are side by
  // side (the first map, which sets their order), and centred on them otherwise, in order
  // and without overlapping its neighbours. The second map's lines cross, and that is the point.
  function columnsFor(side) {
    const at = (leaf) => villages.indexOf(leaf);
    const placed = new Map();
    const width = Math.max(2, Math.floor(villages.length / Math.max(1, picture[side].length)));
    let free = 1;
    const units = picture[side]
      .map((unit) => ({ unit, where: unit.leaves.map(at).filter((index) => index >= 0) }))
      .sort((first, second) => average(first.where) - average(second.where));
    units.forEach(({ unit, where }) => {
      if (!where.length) return;
      const first = Math.min(...where);
      const last = Math.max(...where);
      const together = last - first + 1 === where.length;
      let start = together ? first + 1 : Math.round(average(where) - width / 2) + 1;
      const span = together ? where.length : width;
      start = Math.max(free, Math.min(start, villages.length - span + 1));
      placed.set(unit.code, `${start} / span ${span}`);
      free = start + span;
    });
    return placed;
  }

  function row(side, part) {
    const tree = treeName(names, part.hierarchyType);
    const level = levelName(names, part.level);
    const list = el("div", { className: "units", attributes: { role: "group", "aria-label": `${tree}: ${level} units` } });
    const columns = columnsFor(side);
    picture[side].forEach((unit) => {
      const name = areaName(names, unit.code);
      const size = plural(unit.leaves.length, village);
      const button = el("button", { className: "unit", attributes: { type: "button", "aria-label": `${name}, ${size}. Choose it to compare.` } }, [
        el("span", { className: "unit-name", text: name }),
        el("span", { className: "unit-size", text: size }),
        el("span", { className: "marks" }),
        el("span", { className: "count" }),
      ]);
      button.addEventListener("mouseenter", () => light(side, unit.code));
      button.addEventListener("focus", () => light(side, unit.code));
      button.addEventListener("mouseleave", () => light(side, null));
      button.addEventListener("blur", () => light(side, null));
      button.addEventListener("click", () => choose({ hierarchyType: part.hierarchyType, code: unit.code }, name, `${tree} · ${level}`));
      if (columns.has(unit.code)) button.style.setProperty("grid-column", columns.get(unit.code));
      buttons[side].set(unit.code, button);
      list.append(button);
    });
    return el("div", { className: "map-row" }, [el("p", { className: "map-name", text: `${tree}: by ${level.toLowerCase()}` }), list]);
  }

  const middle = el("div", { className: "villages" });
  villages.forEach((leaf) => {
    const pill = el("span", { className: "village" }, [el("span", { className: "marks" }), el("span", { text: areaName(names, leaf) })]);
    pills.set(leaf, pill);
    middle.append(pill);
  });
  const hide = el("button", { className: "small quiet", text: "Hide the two maps", attributes: { type: "button" } });
  hide.addEventListener("click", () => collapsePicture(true));
  const stage = el("div", { className: "stage" }, [
    lines,
    row("left", config.left),
    el("div", { className: "map-row" }, [el("p", { className: "map-name", text: `${levelName(names, config.shared)}s on the ground` }), middle]),
    row("right", config.right),
  ]);
  stage.style.setProperty("--columns", String(villages.length));
  box.classList.remove("loading");
  clear(box).append(el("div", { className: "picture-head" }, [el("h2", { className: "picture-title", text: config.title }), hide]), stage, sentence);

  // Mark every chosen area and its villages with the colour and pattern of its chip.
  async function mark() {
    // The picture belongs to the tenant it was drawn for; on another tenant it is hidden
    // and must not ask the service anything.
    if (state.tenant.id !== tenantId) return;
    const chosen = await Promise.all(
      state.chosen.map(async (item) => ({ code: item.subject.code, hierarchyType: item.subject.hierarchyType, villages: await villagesOf(item) })),
    );
    const marks = pictureMarks(chosen, picture, trees);
    pills.forEach((pill, leaf) => {
      const positions = marks.villages[leaf] || [];
      pill.classList.toggle("marked", positions.length > 0);
      pill.querySelector(".marks").replaceChildren(...positions.map((position) => swatch(position, 12)));
    });
    ["left", "right"].forEach((side) => {
      buttons[side].forEach((button, code) => {
        const positions = marks.units[side][code] || [];
        button.classList.toggle("chosen", positions.length > 0);
        button.querySelector(".marks").replaceChildren(...positions.map((position) => swatch(position, 12)));
      });
    });
    drawLines();
  }

  redraw = drawLines;
  onChange(mark);
  new ResizeObserver(drawLines).observe(stage);
  await mark();
}

byId("picture-toggle").addEventListener("click", () => collapsePicture(false));
