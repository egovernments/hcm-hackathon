// Who has which job, who they report to, and what may happen without a person.
import { h, set, say as say2, card, alertBox, icon } from "./dom.js";
import { get } from "./api.js";
import { place, LEVELS } from "./words.js";
import { whoAnswers } from "./sending.js";

const spoken = (codeName) => String(codeName ?? "").toLowerCase().replaceAll("_", " ");
const IS = { "<": "is under", "<=": "is at most", ">": "is over", ">=": "is at least", "=": "is", "==": "is", "!=": "is not" };
const WHEN = { "*": "somebody writes something, wherever it stands", "report.received": "a message arrives", "stock.reported_out": "somebody reports that a medicine ran out", "stock.level": "a stock count arrives", "stock.received": "stock arrives", "refusal.reported": "somebody reports refusals", "side_effect.reported": "somebody reports a side effect", "reply.received": "somebody answers", "follow_up.due": "an answer is overdue", "clock.hour": "every hour", "sync.up": "phones send data", "delivery.recorded_batch": "treatment records arrive", "visit.recorded_batch": "visit records arrive" };

export function reader({ agents, actions, facts, roles }) {
  const label = (list, id, or) => list.find((x) => x.id === id)?.label ?? or ?? "something this page can't name";
  const role = (id) => label(roles, id, spoken(id));
  const to = (t) => !t ? "" : typeof t === "object" ? `${role(t.role)}${t.place ? `, ${place(t.place)}` : ""}` : t === "agent.reports_to" ? "the person the agent reports to" : t.startsWith("role.") ? role(t.slice(5)) : "somebody this page can't name";
  const handler = (id) => id === "none" || !id ? null : agents.find((a) => a.id === id)?.name ?? agents.find((a) => a.kind === id)?.name.split(",")[0] ?? `The ${spoken(id)} agent`;
  const unit = (id) => facts.find((f) => f.id === id)?.unit;
  return {
    role, to, handler, action: (id) => label(actions, id),
    may: (may) => Object.entries(LEVELS).map(([level, words]) => [words, Object.entries(may ?? {}).filter(([, l]) => l === level).map(([id]) => label(actions, id))]).filter(([, list]) => list.length),
    when: (w) => `${w?.type === "clock.hour" ? "" : "When "}${WHEN[w?.type] ?? "something this page can't name happens"}${w?.each ? `, for each ${w.each}` : ""}`.replace(/^e/, "E"),
    check: (c) => `${label(facts, c.fact)} ${IS[c.is] ?? c.is} ${c.value}${unit(c.fact) ? ` ${unit(c.fact)}` : ""}`,
    does: (a) => `${label(actions, a.do)}${a.to ? `, to ${to(a.to)}` : ""}`,
  };
}
/** Agents with the same job in several places are one entry; only the places differ. */
export function byJob(agents) {
  const groups = new Map();
  for (const a of agents) {
    const near = a.place && a.reports_to?.place === a.place, key = JSON.stringify([a.kind, a.job, a.hcm_role, a.may, a.reports_to?.role, near ? "near" : a.reports_to?.place]);
    if (!groups.has(key)) groups.set(key, []); groups.get(key).push(a);
  }
  return [...groups.values()];
}
const MATTERS = ["Children's health", "Medicine", "Refusals", "Missing records", "Other", "How the agents work together"];
/** What a rule is about, from what starts it and who handles it, so that a new rule file finds its place by itself. */
export function matterOf(r) {
  const type = r.when?.type ?? "";
  if (r.words === "health" || r.handle === "safety" || type === "side_effect.reported") return MATTERS[0];
  if (r.handle === "coordinator" || type.startsWith("agent.")) return MATTERS[5];
  if (r.handle === "stock" || /^(stock|follow_up)\./.test(type) || /^stock-/.test(r.id ?? "")) return MATTERS[1];
  if (type === "refusal.reported") return MATTERS[2];
  return r.handle === "data" || /^(clock|sync)\./.test(type) ? MATTERS[3] : MATTERS[4];
}
/** By matter; the rules that only watch different messages for a child's health are one line. */
export function byMatter(rules) {
  const groups = new Map(MATTERS.map((m) => [m, []])), watch = rules.filter((r) => r.words === "health");
  if (watch.length > 1) groups.get(MATTERS[0]).push({ ...watch[0], title: "Something a person writes may be about a child's health", whens: watch.map((r) => r.when), actions: watch.flatMap((r) => r.actions ?? []), if_unsure: watch.flatMap((r) => r.if_unsure ?? []) });
  for (const r of rules) if (watch.length < 2 || !watch.includes(r)) groups.get(matterOf(r)).push(r);
  return [...groups].filter(([, list]) => list.length);
}
const once = (list) => [...new Set(list)];
/** What the engine may do under a rule, visible without opening it: tell, ask first, do, only write down. */
export function mayDo(r, label) {
  const all = [...(r.actions ?? []), ...(r.if_unsure ?? [])], low = (x) => x[0].toLowerCase() + x.slice(1), names = (list) => once(list.map((a) => low(label(a.do)))).join(", ");
  const of = (level) => all.filter((a) => a.level === level), tells = (a) => /^message\./.test(a.do), act = of("act"), rest = act.filter((a) => !tells(a));
  return [act.some(tells) && "Tells somebody", of("ask").length && `After a yes: ${names(of("ask"))}`, rest.length && `By itself: ${names(rest)}`, of("alert").length && `Only suggests: ${names(of("alert"))}`, of("log").length && `Only writes down: ${names(of("log"))}`].filter(Boolean).join(" · ") || "Does nothing by itself";
}
const without = (name, where) => (where && name.endsWith(`, ${where}`) ? name.slice(0, -where.length - 2) : name);
/** How often a rule may act. With the demo's rules it may act again soon after an answer, and the page says that this is only for the demo. */
export function howOften(r, status) {
  const usual = r.once_per?.hours ? `Once in ${r.once_per.hours} hours${r.once_per.place ? " for each place" : ""}` : "", n = status?.demo_rules?.find?.((x) => x.rule === r.id)?.after_answer_minutes;
  return Number.isFinite(n) ? `${usual ? `${usual}. ` : ""}After a yes or no, or once the time to answer is up, again after ${n} ${n === 1 ? "minute" : "minutes"} (shorter for the demo)` : usual;
}
export function agents(root, { feed }) {
  let alive = true, limits = []; const who = h("p", { class: "dg-hint", hidden: true });
  const mark = () => { say2(who, whoAnswers(feed.status)); who.hidden = !who.textContent; for (const [r, el] of limits) { say2(el, howOften(r, feed.status)); el.parentElement.hidden = !el.textContent; } };
  const limit = (r) => { const el = h("dd"); limits.push([r, el]); return h("div", null, h("dt", null, "How often"), el); };
  const body = h("div", { class: "stack-wide" }, h("p", null, "Loading…"));
  set(root, h("div", { class: "page-head" }, h("h1", { class: "dg-title", tabindex: "-1" }, "Agents and rules"), h("p", { class: "dg-lead" }, "An agent is a program with one job. It has no more rights than its role, and it reports to a person."), who), body); mark();
  const load = async () => {
    try {
      const [a, r, l] = await Promise.all([get("/api/agents"), get("/api/rules"), get("/api/actions")]);
      if (!alive) return;
      limits = [];
      const say = reader({ agents: a.agents, actions: l.actions, facts: l.facts, roles: l.roles });
      set(body, card(h("h2", { class: "dg-h2" }, "Agents"), !a.agents.length && h("p", { class: "dg-empty" }, "There are no agents in your area."), h("div", { class: "agent-rows" }, byJob(a.agents).map((g) => [g[0], g]).map(([x, g]) => h("article", { class: "agent" }, h("div", { class: "stack" }, h("div", null, h("h3", { class: "dg-h3" }, without(x.name, place(x.place))), x.hcm_role && h("p", { class: "meta" }, `Nearest role in HCM: ${spoken(x.hcm_role)}`)), h("p", null, x.job),),
        h("dl", { class: "levels" }, x.place && h("div", null, h("dt", null, "Works in"), h("dd", null, g.map((y) => place(y.place)).join(", "))), h("div", null, h("dt", null, "Reports to"), h("dd", null, x.place && x.reports_to?.place === x.place ? `${say.role(x.reports_to.role)} there` : say.to(x.reports_to))), say.may(x.may).map(([words, list]) => h("div", null, h("dt", null, words), h("dd", null, list.join(", "))))))))),
        card(h("h2", { class: "dg-h2" }, "Rules"), h("p", { class: "dg-lead" }, "A rule says when somebody looks at something, and what may follow."), byMatter(r.rules).map(([matter, rules]) => h("section", { class: "rules" }, h("h3", { class: "dg-h3" }, matter), rules.map((x) => h("details", { class: "rule" }, h("summary", null, h("span", { class: "sum" }, h("b", null, x.title), h("span", { class: "meta" }, mayDo(x, say.action))), icon("down")),
          h("dl", { class: "levels" }, line("Starts", list((x.whens ?? [x.when]).map(say.when))), x.check?.length > 0 && line("Only if", list(x.check.map(say.check))), x.judge && line("An agent judges", x.judge.question), line("Who looks at it", say.handler(x.handle) ?? "Nobody; the rule does it as written"),
            line("What may follow", list(once((x.actions ?? []).map((y) => `${say.does(y)}: ${(LEVELS[y.level] ?? "not known").toLowerCase()}`)))), x.if_unsure?.length > 0 && line("If it isn't clear", list(once(x.if_unsure.map(say.does)))), limit(x))))))));
      mark();
    } catch (e) { if (alive) set(body, alertBox("error", "This can't be shown", h("p", null, e.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: load }, "Try again")))); }
  };
  load();
  return { status: mark, end: () => { alive = false; } };
}
const line = (label, value) => h("div", null, h("dt", null, label), h("dd", null, value));
const list = (items) => (items.length === 1 ? items[0] : h("ul", null, items.map((i) => h("li", null, i))));
