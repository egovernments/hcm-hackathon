// How each kind of answer is laid out: the answer in words first, then the evidence.
// Each view returns the cards to show; results.js adds "How was this answered?" and reuse.

import { byId, el, hinted } from "./dom.js";
import * as logic from "./logic.js";
import { cellDiagram, members, notes, plainBar } from "./results.js";
import { leafLevel, positionOf, state } from "./state.js";

function wordsFor(result, subject) {
  const tree = subject && subject.hierarchyType;
  return logic.unitWords(result, logic.levelName(state.names, leafLevel(tree)) || "unit");
}

function answerCard(sentence, lines = [], note = "") {
  const card = el("div", { className: "card answer" }, [el("p", { className: "sentence", text: sentence })]);
  lines.forEach((line) => card.append(el("p", { className: "follow", text: line })));
  if (note) card.append(el("p", { className: "muted", text: note }));
  return card;
}

function positionOfLabel(label) {
  const item = state.chosen.find((chosen) => chosen.name === label);
  return item ? positionOf(item.key) : 0;
}

function timelineCard(result) {
  const line = logic.timeline(result.subjects);
  if (!line) return null;
  const rows = el("ul", { className: "timeline" });
  line.rows.forEach((row) => {
    const track = el("span", { className: "track" });
    if (line.overlap && line.overlap.width) {
      const band = el("span", { className: "band" });
      band.style.setProperty("left", `${line.overlap.left * 100}%`);
      band.style.setProperty("width", `${line.overlap.width * 100}%`);
      track.append(band);
    }
    const bar = el("span", { className: row.open ? "span open" : "span" });
    bar.style.setProperty("left", `${row.left * 100}%`);
    bar.style.setProperty("width", `${row.width * 100}%`);
    track.append(bar);
    rows.append(el("li", {}, [members([row.label]), track, el("span", { className: "row-meta", text: logic.dateRange(row.from, row.to) })]));
  });
  return el("div", { className: "card" }, [
    el("h4", { text: "When they run" }),
    rows,
    el("div", { className: "axis", attributes: { "aria-hidden": "true" } }, [el("span", { text: logic.plainDate(line.from) }), el("span", { text: logic.plainDate(line.to) })]),
    line.overlap ? el("p", { className: "overlap", text: logic.overlapLabel(line.overlap) }) : null,
  ]);
}

function sharesCard(result) {
  const { shown, hidden } = result.subjects.length > 2 ? logic.topShares(result.matrix) : { shown: result.matrix, hidden: [] };
  const list = el("ul", { className: "shares" });
  const add = (rows) => rows.forEach((row) => logic.shareSentences(row, result.weightedBy).forEach((sentence) => list.append(el("li", { text: sentence }))));
  add(shown);
  const card = el("div", { className: "card" }, [el("h4", {}, [document.createTextNode("How much of each is in the other: the "), hinted("share", logic.HINTS.share)]), list]);
  if (hidden.length) {
    const all = el("button", { className: "small", text: `Show all ${result.matrix.length} pairs`, attributes: { type: "button" } });
    all.addEventListener("click", () => {
      add(hidden);
      all.remove();
    });
    card.append(el("p", { className: "muted", text: "The three pairs with the most in common are shown." }), all);
  }
  return card;
}

function compared(result) {
  const labels = result.subjects.map((subject) => subject.label);
  const words = wordsFor(result, result.subjects[0]);
  const leaf = logic.levelName(state.names, leafLevel(result.subjects[0] && result.subjects[0].hierarchyType));
  const parts = [answerCard(logic.compareSentence(result, labels, leaf), [], words.note)];
  if (result.comparable === false) return [...parts, notes(result.findings, words)];
  const campaigns = logic.hasCampaigns(result);
  if (campaigns) parts.push(timelineCard(result));
  const zones = el("ul", { className: "zones" });
  logic.zoneRows(result).forEach((row) => {
    const named = result.atomKind === "leaf code" ? row.atoms.map((code) => logic.areaName(state.names, code)) : [];
    zones.append(
      el("li", { className: "zone" }, [
        campaigns ? el("p", { className: "delivery-line", text: logic.campaignReading(row, labels, words) }) : null,
        members(row.members),
        el("div", { className: "zone-size" }, [plainBar(row.width), el("span", { className: "zone-count", text: logic.plural(row.units, words.one, words.many) })]),
        named.length ? el("p", { className: "zone-names", text: logic.listOf(named) }) : null,
      ]),
    );
  });
  const title = campaigns ? "What this means for delivery, " : "Where the areas meet and part, ";
  parts.push(el("div", { className: campaigns ? "card delivery" : "card" }, [el("h4", {}, [document.createTextNode(`${title}by `), hinted("zone", logic.HINTS.zone)]), zones]));
  parts.push(sharesCard(result));
  const groups = result.zones.map((zone) => ({ cells: zone.atoms || [], positions: zone.subjects.map(positionOfLabel) }));
  result.subjects.forEach((subject) => groups.push({ cells: [], positions: [positionOfLabel(subject.label)], legend: subject.label }));
  const diagram = cellDiagram(result.outlines, groups, "Each hexagon is a cell of ground about one kilometre across. Where two patterns lie over each other, both areas cover that cell. This is a diagram, not a map.");
  if (diagram) parts.push(el("div", { className: "card" }, [el("h4", { text: "The ground, cell by cell" }), diagram]));
  return [...parts, notes(result.findings, words)];
}

function restated(result, { run, sent }) {
  const level = sent.target.boundaryType;
  const view = logic.translateView(result, state.names, logic.levelName(state.names, level));
  const words = wordsFor(result, result.subject);
  const parts = [answerCard(view.sentence)];
  if (view.rows.length) {
    const rows = el("ul", { className: "zones" });
    view.rows.forEach((row) => rows.append(el("li", { className: "zone" }, [el("span", { className: "row-name", text: row.name }), el("div", { className: "zone-size" }, [plainBar(row.width), el("span", { className: "zone-count", text: logic.percent(row.share) })]), row.held.length ? el("p", { className: "zone-names", text: logic.listOf(row.held) }) : null])));
    if (view.unplaced > 0) {
      rows.append(el("li", { className: "zone unplaced" }, [el("span", {}, [hinted("Unplaced", logic.HINTS.unplaced)]), el("div", { className: "zone-size" }, [el("span", { className: "zone-count", text: logic.percent(view.unplaced) })])]));
    }
    parts.push(el("div", { className: "card" }, [el("h4", { text: `How it splits by ${logic.levelName(state.names, level).toLowerCase()}` }), rows]));
  }
  if (view.flat) {
    const above = logic.levelAbove(state.levels[sent.target.hierarchyType] || [], level);
    const card = el("div", { className: "card flat" }, [el("h4", { text: "This level is too fine" }), el("p", { text: logic.FLAT_NOTE })]);
    if (above) {
      const up = el("button", { className: "small", text: `Try the level above: ${logic.levelName(state.names, above)}`, attributes: { type: "button" } });
      up.addEventListener("click", () => {
        byId("target-level").value = above;
        run("/translate", { ...sent, target: { ...sent.target, boundaryType: above } });
      });
      card.append(up);
    }
    parts.push(card);
  }
  return [...parts, notes(result.findings, words)];
}

function footprinted(result) {
  const words = wordsFor({ atomKind: "leaf code" }, result.subject);
  const view = logic.footprintView(result, state.names, words);
  const parts = [answerCard(view.sentence, view.lines)];
  if (result.intended) {
    const position = positionOfLabel(result.subject.label);
    const outside = (result.observedNotIntendedByCell && result.observedNotIntendedByCell.atoms) || [];
    const inside = ((result.observed && result.observed.atoms) || []).filter((cell) => !outside.includes(cell));
    const groups = [
      { cells: inside, positions: [position], legend: "Work recorded inside the planned shape" },
      { cells: outside, positions: [(position + 1) % 12], legend: "Work recorded outside the planned shape" },
    ];
    const diagram = cellDiagram(result.outlines, groups, "Each hexagon is a cell of ground about one kilometre across where work was recorded. Cells with too few records are left out. This is a diagram, not a map.");
    if (diagram) parts.push(el("div", { className: "card" }, [el("h4", { text: "Where work was recorded" }), diagram]));
  } else if (result.atomKind === "leaf code" && result.atoms) {
    parts.push(el("div", { className: "card" }, [el("h4", { text: "What it covers" }), el("p", { text: logic.listOf(result.atoms.map((code) => logic.areaName(state.names, code))) })]));
  }
  return [...parts, notes(result.findings, words)];
}

function located(result, { sent }) {
  const rows = logic.locateRows(result, state.names);
  const name = logic.areaName(state.names, sent.code);
  const found = rows.filter((row) => row.found).length;
  const parts = [answerCard(`${name} is in ${logic.plural(found, "map")} of the ${rows.length} looked at.`)];
  const grid = el("div", { className: "paths" });
  rows.forEach((row) => {
    const crumbs = el("ol", { className: "path" });
    row.crumbs.forEach((crumb) => crumbs.append(el("li", {}, [el("span", { className: "row-name", text: crumb.name }), el("span", { className: "row-meta", text: crumb.level })])));
    grid.append(el("div", { className: "card" }, [el("h4", { text: row.tree }), row.found ? crumbs : el("p", { className: "muted", text: "Not in this map. It may be known here under another name." })]));
  });
  return [...parts, grid];
}

export const VIEWS = { compare: compared, translate: restated, footprint: footprinted, locate: located };
