// A result reads as an answer first, then as evidence, with how it was reached beside it.

import { Problem, call } from "./api.js";
import { byId, clear, el, hinted, svg, swatch } from "./dom.js";
import * as logic from "./logic.js";
import { positionOf, state } from "./state.js";

const body = () => byId("result-body");
let waiting = null;

export function showEmpty() {
  clear(body()).append(
    el("div", { className: "card empty" }, [
      el("h4", { text: "Nothing compared yet" }),
      el("p", { text: "Choose two or more areas on the left, or start with one of the questions above. The answer appears here." }),
    ]),
  );
}

function showWorking() {
  const note = el("p", { className: "muted", text: "Working it out…" });
  clear(body()).append(el("div", { className: "card working", attributes: { role: "status" } }, [el("div", { className: "spinner", attributes: { "aria-hidden": "true" } }), note]));
  waiting = setTimeout(() => {
    note.textContent = "Still working. Larger areas can take up to a minute.";
  }, 3000);
}

function showProblem(error) {
  const status = error instanceof Problem ? error.status : 500;
  const message = logic.problem(status, error instanceof Problem ? error.code : null);
  clear(body()).append(el("div", { className: "card problem", attributes: { role: "alert" } }, [el("h4", { text: message.title }), el("p", { text: message.next })]));
}

function members(labels) {
  const list = el("span", { className: "members" });
  labels.forEach((label) => {
    const item = state.chosen.find((chosen) => chosen.name === label);
    list.append(el("span", { className: "member" }, [swatch(item ? positionOf(item.key) : 0), el("span", { text: label })]));
  });
  return list;
}

// A bar to one scale, filled with the patterns of the areas covering that zone.
function bar(row, labels) {
  const width = Math.max(6, Math.round(row.width * 240));
  const slice = width / labels.length;
  const picture = svg("svg", { class: "bar", width: 240, height: 16, viewBox: "0 0 240 16", preserveAspectRatio: "none", "aria-hidden": "true", focusable: "false" }, [svg("rect", { width: 240, height: 16, class: "bar-track" })]);
  labels.forEach((label, index) => {
    const item = state.chosen.find((chosen) => chosen.name === label);
    picture.append(svg("rect", { x: index * slice, width: slice, height: 16, fill: `url(#fill-${item ? positionOf(item.key) : 0})` }));
  });
  return picture;
}

function zonesTable(result, words) {
  const list = el("ul", { className: "zones" });
  logic.zoneRows(result).forEach((row) => {
    const names = result.atomKind === "leaf code" ? row.atoms.map((code) => logic.areaName(state.names, code)) : [];
    list.append(
      el("li", { className: "zone" }, [
        members(row.members),
        el("div", { className: "zone-size" }, [bar(row, row.members), el("span", { className: "zone-count", text: logic.plural(row.units, words.one, words.many) })]),
        names.length ? el("p", { className: "zone-names", text: logic.listOf(names) }) : null,
      ]),
    );
  });
  return list;
}

function cellDiagram(result) {
  const outlines = result.outlines || {};
  if (!Object.keys(outlines).length) return null;
  const { paths } = logic.cellPaths(outlines, 480, 300);
  const zoneOf = logic.cellZones(result);
  const picture = svg("svg", { class: "cells", viewBox: "0 0 480 300", role: "img", "aria-label": "Diagram of the cells, patterned by which areas cover them. The same information is in the list of zones." });
  Object.entries(paths).forEach(([cell, path]) => {
    const zone = result.zones[zoneOf[cell]];
    if (!zone) return;
    zone.subjects.forEach((label, layer) => {
      const item = state.chosen.find((chosen) => chosen.name === label);
      const position = item ? positionOf(item.key) : 0;
      picture.append(svg("path", { d: path, fill: `url(#${layer === 0 ? "fill" : "mark"}-${position})`, class: "cell" }));
    });
  });
  const legend = el("ul", { className: "legend" });
  result.subjects.forEach((subject) => legend.append(el("li", {}, [members([subject.label])])));
  return el("figure", { className: "diagram" }, [picture, el("figcaption", {}, [document.createTextNode("Each hexagon is a cell of ground about one kilometre across. Where two patterns lie over each other, both areas cover that cell. This is a diagram, not a map."), legend])]);
}

function ladder(result) {
  const steps = el("ol", { className: "ladder" });
  logic.sourceLadder(result).forEach((step) => {
    const label = { used: "Used for this answer", skipped: "Not available", "not needed": "Not needed" }[step.state];
    steps.append(el("li", { className: `step ${step.state.replace(" ", "-")}` }, [el("span", { className: "step-name", text: step.label }), el("span", { className: "step-state", text: label }), el("p", { className: "step-why", text: step.state === "used" ? step.why || step.detail : step.why })]));
  });
  const counted = el("ul", { className: "counted" });
  logic.countedLines(result).forEach((line) => counted.append(el("li", { text: line })));
  return el("aside", { className: "card how", attributes: { "aria-labelledby": "how-title" } }, [
    el("h4", { attributes: { id: "how-title" } }, [document.createTextNode("How was this answered? "), hinted("(source)", logic.HINTS.source)]),
    steps,
    counted,
  ]);
}

function showComparison(result) {
  const labels = result.subjects.map((subject) => subject.label);
  const tree = result.subjects[0] && result.subjects[0].hierarchyType;
  const leaf = logic.levelName(state.names, state.leafLevel[tree] || "");
  const words = logic.unitWords(result, leaf);
  const answer = el("div", { className: "card answer" }, [el("p", { className: "sentence", text: logic.compareSentence(result, labels, leaf) })]);
  if (words.note) answer.append(el("p", { className: "muted", text: words.note }));
  const parts = [answer];
  if (result.comparable !== false) {
    if (logic.hasCampaigns(result)) {
      const reading = el("ul", { className: "reading" });
      logic.zoneRows(result).forEach((row) => reading.append(el("li", {}, [members(row.members), el("p", { text: logic.campaignReading(row, labels) })])));
      parts.push(el("div", { className: "card delivery" }, [el("h4", { text: "What this means for delivery" }), reading]));
    }
    parts.push(el("div", { className: "card" }, [el("h4", {}, [document.createTextNode("Where the areas meet and part, by "), hinted("zone", logic.HINTS.zone)]), zonesTable(result, words)]));
    const shares = el("ul", { className: "shares" });
    result.matrix.forEach((row) => logic.shareSentences(row, result.weightedBy).forEach((sentence) => shares.append(el("li", { text: sentence }))));
    parts.push(el("div", { className: "card" }, [el("h4", {}, [document.createTextNode("How much of each is in the other: the "), hinted("share", logic.HINTS.share)]), shares]));
    const diagram = cellDiagram(result);
    if (diagram) parts.push(el("div", { className: "card" }, [el("h4", { text: "The ground, cell by cell" }), diagram]));
  }
  if (result.findings.length) {
    const notes = el("ul", { className: "notes" });
    result.findings.forEach((finding) => {
      const note = logic.findingNote(finding);
      notes.append(el("li", {}, [el("p", { text: note.text }), note.why ? el("p", { className: "muted", text: `Why this matters: ${note.why}` }) : null]));
    });
    parts.push(el("div", { className: "card" }, [el("h4", { text: "Things to know about these areas" }), notes]));
  }
  clear(body()).append(el("div", { className: "result-grid settle" }, [el("div", { className: "evidence" }, parts), ladder(result)]));
}

export async function compare(subjects) {
  showWorking();
  try {
    const result = await call("/compare", logic.compareBody(state.tenant.id, subjects));
    clearTimeout(waiting);
    showComparison(result);
  } catch (error) {
    clearTimeout(waiting);
    showProblem(error);
  }
  byId("result").focus({ preventScroll: true });
  byId("result").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
