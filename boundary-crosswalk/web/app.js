// Wires the page together: what the deployment serves, signing in, switching tenant, the
// picture, the questions, the tour and the tools.

import { Problem, call, signInWith, signOut, signedIn } from "./api.js";
import { fillTargetLevels, selectTool, startChooser } from "./chooser.js";
import { byId, clear, definePatterns, el } from "./dom.js";
import { COPIED_NOTE, STYLES, signInProblem, subjectName, toolOf, treeName } from "./logic.js";
import { showMatch, startMatch } from "./match.js";
import { showPicture } from "./picture.js";
import { run, showEmpty, showMessage } from "./results.js";
import { keyOf, resetFor, setChosen, state } from "./state.js";
import { startTour } from "./tour.js";

const MADE_UP = "Made-up data. No real place, project, person or count is shown on this page.";
const REAL = "Real data. Counts only: no names, households or exact positions are read.";
const isCampaign = (subject) => subject.kind === "campaign" || subject.kind === "project";
let tenants = [];
let realExample = null; // the words for the real example, from the seed file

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

// A copied tenant can only be answered from where records were filed.
const byRecords = () => (state.tenant.kind === "copied" ? { mode: "records", recordsKind: state.recordsKind } : {});

// Run a call from the seed file: show its areas as chosen, pick its tool, then ask.
async function showCall(example) {
  const tool = toolOf(example.path);
  const sent = { tenantId: state.tenant.id, ...example.body };
  setChosen(chosenFrom(sent.subjects || [sent.subject]));
  selectTool(tool);
  if (sent.subjects) sent.subjects = state.chosen.map(labelled);
  else sent.subject = labelled(state.chosen[0]);
  if (tool === "translate") {
    sent.includeAtoms = true;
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
    await run("/compare", { tenantId, subjects: state.chosen.map(labelled), includeAtoms: true, includeOutlines: true, ...byRecords() });
  } else if (state.tool === "translate") {
    const target = { hierarchyType: byId("target-tree").value, boundaryType: byId("target-level").value };
    await run("/translate", { tenantId, subject: labelled(first), target, includeAtoms: true, ...byRecords() });
  } else if (state.tool === "footprint") {
    const recorded = isCampaign(first.subject) ? { mode: "records", recordsKind: "tasks", includeOutlines: true } : byRecords();
    await run("/footprint", { tenantId, subject: labelled(first), includeAtoms: true, ...recorded });
  } else if (isCampaign(first.subject)) {
    showMessage("A campaign is not one place", "Choose an area from a map to look it up. A campaign covers many places.");
  } else {
    await run("/locate", { tenantId, code: first.subject.code, hierarchyTypes: state.trees });
  }
}

// The real example: the service picks a facility-sized area and two levels of the other map.
// It is restated at the fine level first, which is flat, and the page offers the level above.
async function showRealExample() {
  let picked;
  try {
    picked = await call("/suggest", { tenantId: state.tenant.id });
  } catch (error) {
    const expired = error instanceof Problem && (error.status === 401 || error.status === 403);
    showMessage(expired ? "Your sign-in does not allow this" : "No example could be picked", expired ? "Sign in again, or ask for access to this tenant." : "Choose an area yourself on the left and restate it in the other map.");
    return;
  }
  const subject = { hierarchyType: picked.subject.hierarchyType, code: picked.subject.code };
  setChosen([{ key: keyOf(subject), subject, name: picked.subject.code, meta: `${picked.subject.hierarchyType} · ${picked.subject.boundaryType}` }]);
  selectTool("translate");
  byId("target-tree").value = picked.target.hierarchyType;
  await fillTargetLevels(picked.target.fine);
  clear(byId("tour-means")).append(el("div", { className: "card means" }, [el("h4", { text: realExample.title }), el("p", { text: realExample.fine }), el("p", { text: realExample.coarse }), el("p", { text: realExample.lesson })]));
  byId("tour-means").hidden = false;
  await run("/translate", { tenantId: state.tenant.id, subject: labelled(state.chosen[0]), target: { hierarchyType: picked.target.hierarchyType, boundaryType: picked.target.fine }, ...byRecords() });
}

function questionCards(cards) {
  const box = clear(byId("cards"));
  cards.forEach((card) => {
    const button = el("button", { className: "question", attributes: { type: "button" } }, [
      el("span", { className: "question-text", text: card.question }),
      el("span", { className: "question-go", text: card.go || "Show me an example" }),
    ]);
    button.addEventListener("click", card.run || (() => showCall(card.call)));
    box.append(button);
  });
  byId("questions-title").hidden = cards.length === 0;
}

// Everything that depends on the tenant: its names, examples, maps and what the page says.
async function loadTenant(tenant) {
  resetFor(tenant);
  showEmpty();
  byId("tour").hidden = true;
  byId("tour-means").hidden = true;
  byId("tour-start").hidden = true;
  const seed = tenant.kind === "seed";
  byId("banner").hidden = false;
  byId("banner").textContent = seed ? MADE_UP : REAL;
  byId("banner").classList.toggle("real", !seed);
  byId("foot-note").textContent = seed ? MADE_UP : REAL;
  byId("copied-note").textContent = COPIED_NOTE;
  byId("picture").hidden = !seed;
  byId("picture-toggle").hidden = true;
  let examples = null;
  if (seed) {
    try {
      examples = await call("/examples", { tenantId: tenant.id });
      state.names = examples.names;
      state.campaignTrees = Object.fromEntries((examples.campaigns || []).map((campaign) => [campaign.rootProjectId, campaign.hierarchyType]));
      realExample = examples.realExample || realExample;
    } catch {
      examples = null;
    }
  }
  let trees = [];
  try {
    trees = (await call("/browse", { tenantId: tenant.id })).hierarchyTypes;
  } catch {
    trees = [];
  }
  await startChooser(trees);
  startMatch(examples && examples.match);
  if (examples) {
    const more = examples.match ? [{ ...examples.match.card, run: showMatch }] : [];
    questionCards([...examples.cards, ...more]);
    startTour(examples.tour, showCall, showMatch);
    showPicture(examples.picture);
  } else if (tenant.kind === "copied" && realExample) {
    questionCards([{ question: realExample.title, go: realExample.intro, run: showRealExample }]);
  } else {
    questionCards([]);
  }
}

// What the deployment serves, for this visitor: more once signed in.
async function loadServed(keep) {
  const served = await call("/tenants", {});
  state.maxSubjects = served.maxSubjects;
  tenants = served.tenants;
  if (state.user && !tenants.some((tenant) => tenant.id === state.user.tenantId)) {
    tenants.push({ id: state.user.tenantId, kind: "hcm", signIn: "needed" });
  }
  const select = clear(byId("tenant"));
  tenants.forEach((tenant) => select.append(el("option", { text: tenant.kind === "seed" ? `${tenant.id} (made up)` : tenant.id, attributes: { value: tenant.id } })));
  select.disabled = tenants.length < 2;
  byId("signin-open").hidden = !served.signInAvailable;
  byId("signin-open").textContent = signedIn() ? "Sign out" : "Sign in to real data";
  byId("signin-state").textContent = signedIn()
    ? `Signed in as ${state.user.name || "you"}. Reloading the page signs you out.`
    : served.signInAvailable
      ? "Made-up data needs no sign-in"
      : "Made-up data only on this service";
  const wanted = tenants.find((tenant) => tenant.id === keep) || tenants[0];
  if (!wanted) {
    byId("banner").hidden = false;
    byId("banner").textContent = "This service has no made-up data to show. Sign in to see real data.";
    return;
  }
  select.value = wanted.id;
  await loadTenant(wanted);
}

function signInDialog() {
  const dialog = byId("signin");
  const problem = byId("signin-problem");
  byId("signin-open").addEventListener("click", async () => {
    if (signedIn()) {
      signOut();
      state.user = null;
      await loadServed(null);
      return;
    }
    problem.textContent = "";
    dialog.showModal();
    byId("signin-user").focus();
  });
  byId("signin-cancel").addEventListener("click", () => dialog.close());
  byId("signin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = byId("signin-password");
    byId("signin-submit").disabled = true;
    problem.textContent = "";
    try {
      state.user = await signInWith(byId("signin-user").value.trim(), password.value, byId("signin-tenant").value.trim());
      password.value = "";
      dialog.close();
      await loadServed(state.tenant && state.tenant.id);
    } catch (error) {
      password.value = "";
      const known = error instanceof Problem;
      problem.textContent = signInProblem(known ? error.status : 500, known ? error.code : null);
    } finally {
      byId("signin-submit").disabled = false;
    }
  });
}

async function start() {
  definePatterns(byId("patterns"), STYLES);
  showEmpty();
  byId("compare").addEventListener("click", ask);
  byId("tenant").addEventListener("change", () => {
    const tenant = tenants.find((item) => item.id === byId("tenant").value);
    if (tenant) loadTenant(tenant);
  });
  signInDialog();
  await loadServed(null);
}

start().catch(() => {
  byId("banner").hidden = false;
  byId("banner").textContent = "The page could not start because the service did not answer. Reload to try again.";
});
