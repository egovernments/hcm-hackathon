// Runs a question against the service and shows the answer. The pieces every answer shares
// are here: waiting, problems, the chips of an area, a plain bar, the cell diagram, "How was
// this answered?" and the call behind the answer for people who will reuse it.

import { Problem, call, signedIn } from "./api.js";
import { byId, clear, el, hinted, svg, swatch } from "./dom.js";
import * as logic from "./logic.js";
import { collapsePicture } from "./picture.js";
import { positionOf, state } from "./state.js";
import { VIEWS } from "./views.js";

const body = () => byId("result-body");
let waiting = null;

export function showEmpty() {
  clear(body()).append(
    el("div", { className: "card empty" }, [
      el("h4", { text: "Nothing asked yet" }),
      el("p", { text: "Choose areas on the left and ask a question, or start with one of the questions above. The answer appears here." }),
    ]),
  );
}

function showWorking(byRecords) {
  const note = el("p", { className: "muted", text: logic.waitingNote(0, byRecords) });
  clear(body()).append(el("div", { className: "card working", attributes: { role: "status" } }, [el("div", { className: "spinner", attributes: { "aria-hidden": "true" } }), note]));
  const began = Date.now();
  // The count is for the eye; a screen reader is told once, not every second.
  waiting = setInterval(() => {
    const seconds = Math.round((Date.now() - began) / 1000);
    note.textContent = logic.waitingNote(seconds, byRecords);
    if (seconds === 3) note.setAttribute("aria-live", "off");
  }, 1000);
}

export function showMessage(title, next) {
  clear(body()).append(el("div", { className: "card problem", attributes: { role: "alert" } }, [el("h4", { text: title }), el("p", { text: next })]));
}

function showProblem(error) {
  const known = error instanceof Problem;
  const message = logic.problem(known ? error.status : 500, known ? error.code : null);
  showMessage(message.title, message.next);
}

// The chips of the areas a row is about, each with its own colour and pattern.
export function members(labels) {
  const list = el("span", { className: "members" });
  labels.forEach((label) => {
    const item = state.chosen.find((chosen) => chosen.name === label);
    list.append(el("span", { className: "member" }, [swatch(item ? positionOf(item.key) : 0), el("span", { text: label })]));
  });
  return list;
}

// One plain bar for a size, to the scale of its neighbours.
export function plainBar(width) {
  const fill = el("span", { className: "plain-fill" });
  fill.style.setProperty("width", `${Math.max(1, Math.round(width * 100))}%`);
  return el("span", { className: "plain-bar", attributes: { "aria-hidden": "true" } }, [fill]);
}

// A diagram of cells: each group of cells drawn in one area's pattern, or in several laid
// over each other. A diagram, not a map: no tiles, no place names, no points.
export function cellDiagram(outlines, groups, caption) {
  if (!outlines || !Object.keys(outlines).length) return null;
  const { paths } = logic.cellPaths(outlines, 480, 300);
  const picture = svg("svg", { class: "cells", viewBox: "0 0 480 300", role: "img", "aria-label": "Diagram of the cells. The same information is given in words beside it." });
  groups.forEach((group) => {
    group.cells.forEach((cell) => {
      if (!paths[cell]) return;
      group.positions.forEach((position, layer) => {
        picture.append(svg("path", { d: paths[cell], fill: `url(#${layer === 0 ? "fill" : "mark"}-${position})`, class: "cell" }));
      });
    });
  });
  const legend = el("ul", { className: "legend" });
  groups.filter((group) => group.legend).forEach((group) => legend.append(el("li", { className: "member" }, [swatch(group.positions[0]), el("span", { text: group.legend })])));
  return el("figure", { className: "diagram" }, [picture, el("figcaption", {}, [document.createTextNode(caption), legend])]);
}

export function ladder(result) {
  const steps = el("ol", { className: "ladder" });
  logic.sourceLadder(result).forEach((step) => {
    const label = { used: "Used for this answer", skipped: "Not available", "not needed": "Not needed" }[step.state];
    steps.append(
      el("li", { className: `step ${step.state.replace(" ", "-")}` }, [
        el("span", { className: "step-name", text: step.label }),
        el("span", { className: "step-state", text: label }),
        el("p", { className: "step-why", text: step.state === "used" ? step.why || step.detail : step.why }),
      ]),
    );
  });
  const counted = el("ul", { className: "counted" });
  logic.countedLines(result).forEach((line) => counted.append(el("li", { text: line })));
  return el("aside", { className: "card how", attributes: { "aria-labelledby": "how-title" } }, [
    el("h4", { attributes: { id: "how-title" } }, [document.createTextNode("How was this answered? "), hinted("(source)", logic.HINTS.source)]),
    steps,
    counted,
  ]);
}

// Grouped notes: one line per distinct note naming everyone it applies to, one why per kind.
export function notes(findings, words) {
  if (!findings || !findings.length) return null;
  const list = el("ul", { className: "notes" });
  logic.groupNotes(findings, words).forEach((group) => {
    const lines = group.lines.map((line) => el("p", { text: line }));
    list.append(el("li", {}, [...lines, group.why ? el("p", { className: "muted", text: `Why this matters: ${group.why}` }) : null]));
  });
  return el("div", { className: "card" }, [el("h4", { text: "Things to know" }), list]);
}

// The call behind the answer, for people who will make it from their own service.
export function reuse(path, sent, answer) {
  const shown = logic.requestShown(path, sent, signedIn());
  const request = el("pre", { className: "code", text: `${shown.method} ${shown.path}\n\n${shown.body}` });
  const copied = el("span", { className: "muted", attributes: { role: "status" } });
  const copy = el("button", { className: "small", text: "Copy the call", attributes: { type: "button" } });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(request.textContent);
      copied.textContent = "Copied.";
    } catch {
      copied.textContent = "Could not copy. Select the text and copy it yourself.";
    }
  });
  const response = el("details", {}, [el("summary", { text: "The response" }), el("pre", { className: "code", text: JSON.stringify(answer, null, 2) })]);
  return el("details", { className: "card reuse" }, [
    el("summary", { text: "Use this in your own service" }),
    el("p", { className: "muted", text: "This is the call that produced the answer above. Your sign-in is never shown here." }),
    request,
    el("div", { className: "row-actions" }, [copy, copied]),
    response,
  ]);
}

// Ask the service and show the answer with the view for that call.
export async function run(path, sent) {
  showWorking(sent.mode === "records");
  let answer;
  try {
    answer = await call(path, sent);
  } catch (error) {
    showProblem(error);
    byId("result").scrollIntoView({ behavior: "smooth", block: "nearest" });
    return null;
  } finally {
    clearInterval(waiting);
  }
  const view = VIEWS[logic.toolOf(path)];
  const parts = view(answer, { run, sent });
  const side = answer.source ? ladder(answer) : null;
  const evidence = el("div", { className: "evidence" }, [...parts, reuse(path, sent, answer)]);
  clear(body()).append(el("div", { className: side ? "result-grid settle" : "settle" }, [evidence, side]));
  collapsePicture(true);
  byId("result").focus({ preventScroll: true });
  byId("result").scrollIntoView({ behavior: "smooth", block: "start" });
  return answer;
}
