// Wires the page together: what the deployment serves, the picture, the questions, the tools.

import { call } from "./api.js";
import { startChooser } from "./chooser.js";
import { byId, clear, definePatterns, el } from "./dom.js";
import { STYLES, subjectName, treeName } from "./logic.js";
import { showPicture } from "./picture.js";
import { compare, showEmpty } from "./results.js";
import { keyOf, setChosen, state } from "./state.js";

const MADE_UP = "Made-up data. No real place, project, person or count is shown on this page.";

function chosenFrom(subjects) {
  return subjects.map((subject) => {
    const name = subjectName(state.names, subject);
    const campaign = subject.kind === "campaign" || subject.kind === "project";
    const meta = campaign ? "Campaign" : treeName(state.names, subject.hierarchyType);
    return { key: keyOf(subject), subject, name, meta };
  });
}

// Each chosen area is sent with its display name as its label, so the answer speaks in names.
function labelled(items) {
  return items.map((item) => ({ ...item.subject, label: item.name }));
}

function questionCards(cards) {
  const box = clear(byId("cards"));
  cards.forEach((card) => {
    const ready = card.tool === "compare";
    const button = el("button", { className: "question", attributes: { type: "button" } }, [
      el("span", { className: "question-text", text: card.question }),
      el("span", { className: "question-go", text: ready ? "Show me an example" : "Coming in the next stage" }),
    ]);
    button.disabled = !ready;
    button.addEventListener("click", () => {
      setChosen(chosenFrom(card.call.body.subjects));
      compare(labelled(state.chosen));
    });
    box.append(button);
  });
}

async function start() {
  definePatterns(byId("patterns"), STYLES);
  showEmpty();
  const served = await call("/tenants", {});
  state.maxSubjects = served.maxSubjects;
  const select = clear(byId("tenant"));
  served.tenants.forEach((tenant) => select.append(el("option", { text: tenant.kind === "seed" ? `${tenant.id} (made up)` : tenant.id, attributes: { value: tenant.id } })));
  select.disabled = served.tenants.length < 2;
  state.tenant = served.tenants[0];
  if (!state.tenant) {
    byId("banner").hidden = false;
    byId("banner").textContent = "This deployment has no made-up data to show. Signing in to real data arrives in a later stage.";
    return;
  }
  const seed = state.tenant.kind === "seed";
  byId("banner").hidden = !seed;
  byId("banner").textContent = MADE_UP;
  byId("foot-note").textContent = seed ? MADE_UP : "Counts only. No names, households or exact positions are read.";
  let trees = [];
  try {
    const examples = await call("/examples", { tenantId: state.tenant.id });
    state.names = examples.names;
    state.campaignTrees = Object.fromEntries((examples.campaigns || []).map((campaign) => [campaign.rootProjectId, campaign.hierarchyType]));
    questionCards(examples.cards);
    showPicture(examples.picture);
  } catch {
    state.names = null;
    state.campaignTrees = {};
  }
  try {
    trees = (await call("/browse", { tenantId: state.tenant.id })).hierarchyTypes;
  } catch {
    trees = [];
  }
  await startChooser(trees);
  byId("compare").addEventListener("click", () => compare(labelled(state.chosen)));
}

start().catch(() => {
  byId("banner").hidden = false;
  byId("banner").textContent = "The page could not start because the service did not answer. Reload to try again.";
});
