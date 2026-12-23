// The close-up: the first day of one round in two halves, what happens and what the hub knows of it, and what the evenings make of it.
import { el, $ } from "./dom.js";
import { clock, count, lasting, later, percent, whole } from "./words.js";
import { makeWorld, LEAVE, BACK } from "./world.js";
import { runRound, CASES } from "./round.js";
import { DAYS, WARDS } from "./assumptions.js";

const EVENING = 18 * 60, X = 210, Y = 150, HOW = { sms: "An SMS arrives", phone: "A call comes in", walked: "Someone walks in" }, NAMES = { paper: "Paper", hcm: "HCM on phones", engine: "Phones and engine" };
let world = null, values = null, rounds = null, now = LEAVE, run = "hcm", timer = null;
const spotOf = (t, i, along = 1) => { const a = ((i + 0.5) / 20) * 2 * Math.PI - Math.PI, r = (48 + 52 * (t.far - 0.5)) * along; return [X + 1.5 * r * Math.cos(a), Y + 1.15 * r * Math.sin(a)]; };
const outside = (r, t) => (t < r.start ? (t - LEAVE) / (r.start - LEAVE) : t > r.stop ? Math.max(0, (BACK - t) / (BACK - r.stop)) : 1);
const mark = (id, [x, y], size = 18) => el("use", { href: `#${id}`, x: x - size / 2, y: y - size / 2, width: size, height: size });
const wards = () => { let i = 0; return WARDS.map((w) => { const a = ((i + w.teams / 2) / 20) * 2 * Math.PI - Math.PI; i += w.teams; return el("text", { x: X + 178 * Math.cos(a), y: Y + 134 * Math.sin(a) + 4, "text-anchor": "middle" }, w.name); }); };
const list = (events) => el("ol", { class: "log" }, events.filter((e) => e[0] <= now).slice(-4).map(([at, text]) => el("li", {}, el("time", {}, clock(at)), el("span", {}, text))));
const map = (label, marks) => el("svg", { class: "map", viewBox: "38 14 368 272", role: "img", "aria-label": label }, wards(), marks, mark("m-hub", [X, Y], 20));
const big = (n, text) => el("p", { class: "count" }, el("span", { class: "fig" }, n), el("span", {}, text));
const team = (i) => `Team ${world.teams[i].number} in ${world.teams[i].ward}`;

function draw() {
  $("clock").textContent = clock(now); $("time").value = now; $("time").setAttribute("aria-valuetext", clock(now));
  const days = rounds[run].state.map((s) => s.days[0]), all = days.flatMap((d) => d?.visits ?? []), made = all.filter((v) => v.at <= now), i = world.teams.findIndex((t) => t.shortFrom === 0), r = days[i], s = r?.shortage;
  const waiting = s && now >= s.empty && now < Math.min(s.arrives ?? r.stop, r.stop), back = now >= BACK, out = days.filter(Boolean).length;
  const happens = [[LEAVE, `${out} teams leave the hub`]], hub = [[LEAVE, `${out} teams are out`]];
  if (s) {
    happens.push([s.empty, `${team(i)} has no medicine left and waits`]); hub.push([s.knows, `${HOW[s.how]}: ${team(i)} has no medicine left`]);
    if (s.arrives === null) hub.push([s.knows, "There is no medicine to spare"]);
    else { const rider = s.by === "rider"; happens.push([s.sent, rider ? "A rider leaves the hub with medicine" : "Someone from the team carries medicine back"]); hub.push([s.sent, rider ? "The hub sends a rider" : "The team fetches the medicine"]);
      if (s.arrives < r.stop) happens.push([s.arrives, `The medicine arrives after ${lasting(s.arrives - s.empty)}. The team carries on`]); }
  }
  const phones = CASES[run].flat, known = phones && now >= EVENING ? all.filter((v) => !v.flat).length : 0;
  happens.push([BACK, "All teams are back at the hub"]); hub.push([BACK, "All teams are back"], [EVENING, phones ? `The phones are read: ${percent(all.filter((v) => !v.flat).length / all.length)} of the visits are here` : `The paper forms reach the hub ${later(values.paper)}`]);
  happens.sort((a, b) => a[0] - b[0]); hub.sort((a, b) => a[0] - b[0]);
  const spot = (n) => spotOf(world.teams[n], n, outside(days[n], now)), heard = s && now >= s.knows, riding = s?.by === "rider" && now >= s.sent && now < s.arrives, along = riding ? (now - s.sent) / (s.arrives - s.sent) : 0;
  const teams = (draw1) => (back ? [] : days.map((d, n) => d && draw1(n)));
  $("left").replaceChildren(map(`${clock(now)}: ${waiting ? `${team(i)} is waiting for medicine, the other teams are working` : back ? "all teams are back" : `${out} teams are out`}`, [...teams((n) => mark(n === i && waiting ? "m-wait" : "m-work", spot(n), n === i && waiting ? 24 : 16)), riding && el("circle", { class: "m-rider", r: 5, cx: X + along * (spot(i)[0] - X), cy: Y + along * (spot(i)[1] - Y) })].filter(Boolean)),
    big(whole(made.length), `visits made, ${whole(made.filter((v) => v.fate === "treated").length)} children treated`), list(happens));
  $("right").replaceChildren(map(`${clock(now)}: ${heard && waiting ? `the hub knows that ${team(i)} is out of medicine` : back ? "all teams are back" : "the hub has heard nothing from the teams"}`, teams((n) => mark(n === i && heard && waiting ? "m-wait" : "m-none", spotOf(world.teams[n], n), n === i && heard && waiting ? 24 : 16)).filter(Boolean)),
    big(whole(known), "visits known"), list(hub));
}
/** What each evening decides for the next day. */
function evenings() {
  const r = rounds[run], lag = CASES[run].lag(values), join = (parts) => { const t = parts.filter(Boolean).join(", "); return t && `${t[0].toUpperCase()}${t.slice(1)}.`; };
  const solve = (refill, ask) => [refill && `${count(refill, "team")} will get enough medicine`, ask && `${count(ask, "team")} that stayed away will go out again`];
  const again = (day) => r.state.reduce((n, t) => n + (t.days[day]?.visits.filter((v) => v.second).length ?? 0), 0);
  const texts = r.evenings.map(({ heard, plan }, day) => [
    join(solve(heard.refill, heard.ask)) && `By word of mouth: ${join(solve(heard.refill, heard.ask))}`,
    plan ? `${run === "engine" ? "Somebody said yes to the plan" : "Somebody read the report"}: ${join([...solve(plan.refill.length, plan.ask.length), plan.moved ? `${count(plan.moved, "worker")} will help other teams` : "nobody moves"])}`
      : run === "engine" ? `Nobody said yes, so there is no new plan. We assume that this happens on about ${count(Math.round(10 * (1 - values.yes)), "evening")} in 10.` : `Nobody has read a report yet. The first one is read on the evening of ${3 + lag} July${lag >= DAYS - 1 ? ", too late for this round" : ""}.`,
    again(day + 1) > 0 && `The next day, families who were out got ${count(again(day + 1), "second visit")}.`]);
  $("evenings").replaceChildren(el("h3", { class: "dg-h3" }, "What the evenings change"), el("ol", { class: "log" }, texts.map((t, day) => el("li", {}, el("time", {}, `${3 + day} July`), el("span", {}, t.filter(Boolean).join(" "))))));
}
function end() {
  const c = ["paper", "hcm", "engine"], row = (name, f) => el("tr", {}, el("th", { scope: "row" }, name), c.map((k) => el("td", {}, f(rounds[k]))));
  $("end").replaceChildren(el("div", { class: "dg-table-wrap" }, el("table", { class: "dg-table dg-table-dense cases" }, el("thead", {}, el("tr", {}, ["This round, on 6 July", ...c.map((k) => NAMES[k])].map((t) => el("th", { scope: "col" }, t)))), el("tbody", {},
    row("Children treated", (r) => whole(r.treated)), row("Families who were out and never revisited", (r) => whole(r.neverBack)), row("Hours lost waiting for medicine", (r) => whole(r.lost)))),
  ), el("p", {}, el("b", {}, `The engine's part is only the last step: from ${whole(rounds.hcm.treated)} to ${whole(rounds.engine.treated)} children treated. `), "This is one round, not the average."));
}
const label = () => { $("play").textContent = timer ? "Pause" : now >= EVENING ? "Play again" : "Play the first day"; };
function stop() { clearInterval(timer); timer = null; label(); }
function play() { if (timer) return stop(); if (now >= EVENING) now = LEAVE; timer = setInterval(() => { now = Math.min(EVENING, now + 2); draw(); if (now >= EVENING) stop(); }, 180); label(); } // 11 hours in about a minute

/** Shows the round of this seed. The case and the time stay as they are, so that a change can be compared. */
export function showRound({ seed, values: v, sooner }) {
  values = v; world = makeWorld(seed, v, DAYS); rounds = Object.fromEntries(Object.keys(CASES).map((c) => [c, runRound(world, v, c)]));
  $("which").textContent = `Friday 3 July and the three evenings after it. ${sooner ? "This round is a middle one among those in which an SMS brings medicine sooner on the first day; that is not the usual case." : "With these settings, the engine never brings medicine sooner on the first day."} Your settings apply, and our most likely guesses for the rest.`;
  end(); evenings(); draw();
}
export function startDay() {
  $("play").addEventListener("click", play); label();
  $("time").addEventListener("input", (e) => { now = Number(e.target.value); if (timer) stop(); else label(); draw(); });
  for (const r of document.getElementsByName("run")) r.addEventListener("change", () => { run = r.value; draw(); evenings(); });
}
