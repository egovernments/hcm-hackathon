// The guided tour: worked examples from the seed file, one step at a time, with Next and
// Back, and it can be left at any point. Nothing about the examples is written here.

import { byId, clear, el } from "./dom.js";
import { stepLabel } from "./logic.js";

let steps = [];
let at = -1;
let show = async () => {};

function leave() {
  at = -1;
  byId("tour").hidden = true;
  byId("tour-means").hidden = true;
  byId("tour-start").textContent = "Show me";
  byId("tour-start").focus();
}

async function go(index) {
  at = index;
  const step = steps[index];
  const back = el("button", { className: "small quiet", text: "Back", attributes: { type: "button" } });
  const next = el("button", { className: "small", text: index === steps.length - 1 ? "Finish" : "Next", attributes: { type: "button" } });
  const out = el("button", { className: "small quiet", text: "Leave the tour", attributes: { type: "button" } });
  back.disabled = index === 0;
  back.addEventListener("click", () => go(index - 1));
  next.addEventListener("click", () => (index === steps.length - 1 ? leave() : go(index + 1)));
  out.addEventListener("click", leave);
  const heading = el("h4", { text: step.title, attributes: { tabindex: "-1" } });
  clear(byId("tour")).append(
    el("div", { className: "card tour-card" }, [
      el("p", { className: "step-state", text: stepLabel(index, steps.length) }),
      heading,
      el("p", { className: "tour-question", text: step.question }),
      el("div", { className: "row-actions" }, [back, next, out]),
    ]),
  );
  byId("tour").hidden = false;
  clear(byId("tour-means")).append(el("div", { className: "card means" }, [el("h4", { text: "What this means" }), el("p", { text: step.whatThisMeans })]));
  byId("tour-means").hidden = true;
  byId("tour-start").textContent = "Restart the tour";
  await show(step.call);
  if (at !== index) return; // the visitor moved on while this step was loading
  byId("tour-means").hidden = false;
  heading.focus({ preventScroll: true });
}

export function startTour(tourSteps, showCall) {
  steps = tourSteps || [];
  show = showCall;
  const button = byId("tour-start");
  button.hidden = steps.length === 0;
  button.addEventListener("click", () => go(0));
}
