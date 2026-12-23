// The live picture: two maps over the same row of villages. Pointing at a unit of either map
// lights up its villages and the units of the other map that share them. Clicking adds it.

import { call } from "./api.js";
import { byId, clear, el } from "./dom.js";
import { areaName, levelName, pictureSentence, related, treeName } from "./logic.js";
import { choose, state } from "./state.js";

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
    const body = { tenantId, hierarchyType, limit: 100, ...(parent ? { parent } : {}) };
    const page = await call("/browse", body);
    state.leafLevel[hierarchyType] = page.levels[page.levels.length - 1];
    for (const child of page.children) {
      if (child.boundaryType === level) units.push({ code: child.code, leaves: await leavesOf(child.code) });
      else if (child.hasChildren) await walk(child.code);
    }
  }
  await walk(null);
  return units;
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
  const villages = [...new Set(picture.left.flatMap((unit) => unit.leaves))];
  const sentence = el("p", { className: "picture-says", attributes: { role: "status" }, text: "Point at or tab to a unit of either map." });
  const pills = new Map();
  const buttons = { left: new Map(), right: new Map() };

  function light(side, code) {
    const lit = code ? related(side, code, picture) : { villages: [], others: [] };
    pills.forEach((pill, village) => pill.classList.toggle("lit", lit.villages.includes(village)));
    ["left", "right"].forEach((which) => {
      buttons[which].forEach((button, unit) => {
        const other = lit.others.find((item) => item.code === unit);
        button.classList.toggle("active", which === side && unit === code);
        button.classList.toggle("shares", which !== side && Boolean(other));
        button.querySelector(".count").textContent = which !== side && other ? `shares ${other.shared}` : "";
      });
    });
    sentence.textContent = code ? pictureSentence(side, code, picture, names) : "Point at or tab to a unit of either map.";
  }

  function row(side, config) {
    const tree = treeName(names, config.hierarchyType);
    const level = levelName(names, config.level);
    const list = el("div", { className: "units", attributes: { role: "group", "aria-label": `${tree}: ${level} units` } });
    picture[side].forEach((unit) => {
      const name = areaName(names, unit.code);
      const button = el("button", { className: "unit", attributes: { type: "button", "aria-label": `${name}. Add to the areas to compare.` } }, [
        el("span", { className: "unit-name", text: name }),
        el("span", { className: "count" }),
      ]);
      button.addEventListener("mouseenter", () => light(side, unit.code));
      button.addEventListener("focus", () => light(side, unit.code));
      button.addEventListener("mouseleave", () => light(side, null));
      button.addEventListener("blur", () => light(side, null));
      button.addEventListener("click", () => {
        choose({ hierarchyType: config.hierarchyType, code: unit.code }, name, `${tree} · ${level}`);
        byId("chooser").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      buttons[side].set(unit.code, button);
      list.append(button);
    });
    return el("div", { className: "map-row" }, [el("p", { className: "map-name", text: `${tree}: by ${level.toLowerCase()}` }), list]);
  }

  const middle = el("div", { className: "villages", attributes: { "aria-hidden": "true" } });
  villages.forEach((village) => {
    const pill = el("span", { className: "village", text: areaName(names, village) });
    pills.set(village, pill);
    middle.append(pill);
  });
  clear(box).append(
    el("h2", { className: "picture-title", text: config.title }),
    row("left", config.left),
    el("div", { className: "map-row" }, [el("p", { className: "map-name", text: `${levelName(names, config.shared)}s on the ground` }), middle]),
    row("right", config.right),
    sentence,
  );
}
