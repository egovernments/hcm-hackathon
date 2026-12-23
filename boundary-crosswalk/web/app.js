// Wires the page together: what the deployment serves, the picture, the questions, the tour
// and the tools.

import { call } from "./api.js";
import { fillTargetLevels, selectTool, startChooser } from "./chooser.js";
import { byId, clear, definePatterns, el } from "./dom.js";
import { STYLES, subjectName, toolOf, treeName } from "./logic.js";
import { showPicture } from "./picture.js";
import { run, showEmpty, showMessage } from "./results.js";
import { keyOf, setChosen, state } from "./state.js";
import { startTour } from "./tour.js";

const MADE_UP = "Made-up data. No real place, project, person or count is shown on this page.";
const isCampaign = (subject) => subject.kind === "campaign" || subject.kind === "project";

function chosenFrom(subjects) {
  return subjects.map((subject) => ({
    key: keyOf(subject),
    subject,
    name: subjectName(state.names, subject),
    meta: isCampaign(subject) ? "Campaign" : treeName(state.names, subject.hierarchyType),
  }));
}

// Each area is sent with its display name as its label, so the answer speaks in names.
const labelled = (item) => ({ ...item.subject, label: item.name });

// Run a call from the seed file: show its areas as chosen, pick its tool, then ask.
async function showCall(example) {
  const tool = toolOf(example.path);
  const sent = { tenantId: state.tenant.id, ...example.body };
  const subjects = sent.subjects || [sent.subject];
  setChosen(chosenFrom(subjects));
  selectTool(tool);
  if (sent.subjects) sent.subjects = state.chosen.map(labelled);
  else sent.subject = labelled(state.chosen[0]);
  if (tool === "translate") {
    byId("target-tree").value = sent.target.hierarchyType;
    await fillTargetLevels(sent.target.boundaryType);
  }
  await run(example.path, sent);
}

// Ask the question chosen on the left about the areas chosen there.
async function ask() {
  const tenantId = state.tenant.id;
  const first = state.chosen[0];
  if (state.tool === "compare") {
    await run("/compare", { tenantId, subjects: state.chosen.map(labelled), includeAtoms: true, includeOutlines: true });
  } else if (state.tool === "translate") {
    const target = { hierarchyType: byId("target-tree").value, boundaryType: byId("target-level").value };
    await run("/translate", { tenantId, subject: labelled(first), target, includeAtoms: true });
  } else if (state.tool === "footprint") {
    const recorded = isCampaign(first.subject) ? { mode: "records", recordsKind: "tasks", includeOutlines: true } : {};
    await run("/footprint", { tenantId, subject: labelled(first), includeAtoms: true, ...recorded });
  } else if (isCampaign(first.subject)) {
    showMessage("A campaign is not one place", "Choose an area from a map to look it up. A campaign covers many places.");
  } else {
    await run("/locate", { tenantId, code: first.subject.code, hierarchyTypes: state.trees });
  }
}

function questionCards(cards) {
  const box = clear(byId("cards"));
  cards.forEach((card) => {
    const button = el("button", { className: "question", attributes: { type: "button" } }, [
      el("span", { className: "question-text", text: card.question }),
      el("span", { className: "question-go", text: "Show me an example" }),
    ]);
    button.addEventListener("click", () => showCall(card.call));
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
  let examples = null;
  try {
    examples = await call("/examples", { tenantId: state.tenant.id });
    state.names = examples.names;
    state.campaignTrees = Object.fromEntries((examples.campaigns || []).map((campaign) => [campaign.rootProjectId, campaign.hierarchyType]));
  } catch {
    state.names = null;
  }
  let trees = [];
  try {
    trees = (await call("/browse", { tenantId: state.tenant.id })).hierarchyTypes;
  } catch {
    trees = [];
  }
  await startChooser(trees);
  byId("compare").addEventListener("click", ask);
  if (examples) {
    questionCards(examples.cards);
    startTour(examples.tour, showCall);
    showPicture(examples.picture);
  }
}

start().catch(() => {
  byId("banner").hidden = false;
  byId("banner").textContent = "The page could not start because the service did not answer. Reload to try again.";
});
