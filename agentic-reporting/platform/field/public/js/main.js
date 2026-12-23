// The page: a few guesses to change, the result of many rounds, and one round in close-up. Everything is calculated here in the browser; nothing is stored or sent.
import { el, $ } from "./dom.js";
import { ASSUMPTIONS, USED } from "./assumptions.js";
import { manyRounds, summary, roundToShow } from "./many.js";
import { answer, later, short, value, valueRange } from "./words.js";
import { showResult } from "./result.js";
import { showRound, startDay } from "./day.js";

const QUESTIONS = {
  read: { label: "Somebody reads the report and acts", min: 0, max: 3, step: 1, write: later },
  word: { label: "Problems the hub hears of anyway and solves by morning", min: 0, max: 1, step: 0.05 },
  distance: { label: "Distance from the hub to a team, on average", min: 0.5, max: 12, step: 0.5 },
  phone: { label: "Teams that can phone the hub today", min: 0, max: 1, step: 0.05, hint: "Matters only during the day" },
  sms: { label: "Teams whose SMS gets through", min: 0, max: 1, step: 0.05, hint: "Matters only during the day" },
};
const ROUNDS = Math.min(1000, Math.max(20, Number(new URLSearchParams(location.search).get("rounds")) || 200)), PART = 10; // 200 take 3 to 6 seconds on a busy server; ?rounds= takes 20 to 1000
const fixed = {}; let turn = 0;
const pause = () => new Promise((ok) => setTimeout(ok));

/** Rounds are added in small parts, so that the page stays usable; the first result stands after 50. When something newer was asked for meanwhile, this one stops. */
async function calculate() {
  const mine = ++turn, set = { ...fixed }, rounds = [], begun = performance.now(); document.body.setAttribute("aria-busy", "true"); $("now").textContent = "Calculating…";
  const show = () => { const s = summary(rounds), open = $("result-body").querySelector("details")?.open; $("result-body").replaceChildren(...showResult(s, { read: set.read, of: ROUNDS })); $("result-body").querySelector("details").open = !!open; $("answer").textContent = answer(s); $("now").textContent = short(s); };
  while (rounds.length < ROUNDS) {
    rounds.push(...manyRounds(Math.min(PART, ROUNDS - rounds.length), set, { first: rounds.length + 1, more: true })); await pause(); if (mine !== turn) return;
    if (rounds.length === Math.min(50, ROUNDS)) { show(); showRound(roundToShow(40, { ...USED, ...set })); await pause(); if (mine !== turn) return; }
  }
  show(); document.body.removeAttribute("aria-busy"); document.body.dataset.took = Math.round(performance.now() - begun); // milliseconds, for measuring
}
let later1; const soon = () => { clearTimeout(later1); later1 = setTimeout(calculate, 150); };

function slider(key) {
  const a = ASSUMPTIONS[key], { label, min, max, step, hint, write = (v) => value(a, v) } = QUESTIONS[key];
  const input = el("input", { type: "range", id: `s-${key}`, min, max, step, value: a.used }), out = el("output", { for: `s-${key}` }), box = el("input", { type: "checkbox" });
  const show = () => { const set = key in fixed; box.checked = !set; input.closest(".slider")?.classList.toggle("is-unsure", !set); input.value = set ? fixed[key] : a.used; out.textContent = set ? write(fixed[key]) : valueRange(a); input.setAttribute("aria-valuetext", out.textContent); $("reset").hidden = !Object.keys(fixed).length; };
  const change = () => { show(); history.replaceState(null, "", `${location.pathname}${location.search}#${new URLSearchParams(fixed)}`); soon(); };
  input.addEventListener("input", () => { fixed[key] = Number(input.value); change(); });
  box.addEventListener("change", () => { if (box.checked) delete fixed[key]; else fixed[key] = Number(input.value); change(); });
  $("sliders").append(el("div", { class: "slider" }, el("div", { class: "slider-head" }, el("label", { for: `s-${key}` }, label), out), hint && el("span", { class: "meta" }, hint), input, el("label", { class: "unsure" }, box, "Not sure: use the whole range")));
  return { show, change };
}
for (const [k, v] of new URLSearchParams(location.hash.slice(1))) { const q = QUESTIONS[k]; if (q && v !== "" && Number(v) >= q.min && Number(v) <= q.max && (q.step < 1 || Number.isInteger(Number(v)))) fixed[k] = Number(v); } // a link keeps somebody's settings
const sliders = Object.keys(QUESTIONS).map(slider); sliders.forEach((s) => s.show());
$("reset").addEventListener("click", () => { for (const k of Object.keys(fixed)) delete fixed[k]; sliders.forEach((s) => s.show()); sliders[0].change(); $("s-read").focus(); });
$("others").tBodies[0].append(...Object.entries(ASSUMPTIONS).filter(([k]) => !(k in QUESTIONS)).map(([, a]) => el("tr", {}, el("th", { scope: "row" }, a.label), el("td", {}, value(a, a.used)), el("td", {}, valueRange(a)))));
startDay(); calculate();
