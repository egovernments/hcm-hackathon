// The suggestion about merging two campaigns. This file lists facts, an AI model puts the ones that matter into words,
// and this file checks the result. The AI only sees the numbered facts, never names of campaigns, organisations or people.
// It cannot make a pair look safer than the fixed rules in public/fit.js do, and nobody has to follow it.
import { fitOf, needsOf } from "../public/fit.js";
import { causeLabel } from "./insights.js";
import { addDays, daysBetween, readableRange } from "./dates.js";

const MAX_PAST = 6, MAX_NEAR = 5, MAX_POINTS = 4, NEAR_DAYS = 7;
export const TOPICS = ["Coverage", "Workload", "Timing", "Place", "People", "Safety", "Past results"];
const TONES = ["good", "info", "warn"];
/** From most to least willing to merge. The AI may move a pair to the right of what the rules say, never to the left. */
const ORDER = ["good", "parts", "check", "apart"];

const list = (names) => new Intl.ListFormat("en-GB").format(names);
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const places = (codes, name) => (codes.length > 6 ? `${codes.slice(0, 5).map(name).join(", ")} and ${codes.length - 5} more districts` : list(codes.map(name)));
const people = (kinds) => list(Object.entries(kinds).map(([kind, n]) => `${n.toLocaleString("en-GB")} ${/house/i.test(kind) ? "households" : "people"}`));

/**
 * What is known about two campaigns, as short sentences: [{id, kind, text}]. Kinds: campaign, rule, past, near.
 * campaigns  all of them, for what else runs there     targets(c)  how many to reach, by district
 * past(c)    results of that organisation's earlier campaigns, or [] when this person may not see them
 */
export const factsAbout = (a, b, { campaigns, districtName, today, windowDays = NEAR_DAYS, targets = () => ({}), sharedStaff = 0, past = () => [] }) => {
  const [x, y] = [a, b].sort((m, n) => m.start.localeCompare(n.start) || m.id.localeCompare(n.id)), facts = [], add = (kind, text) => facts.push({ id: facts.length + 1, kind, text });
  const twins = x.category.toLowerCase() === y.category.toLowerCase(), label = (c) => (twins ? `${c.category} (the ${c === x ? "first" : "second"} campaign)` : c.category);
  const shared = x.districts.filter((d) => y.districts.includes(d));
  [x, y].forEach((c) => add("campaign", `${label(c)}: ${readableRange(c.start, c.end)}, ${count(daysBetween(c.start, c.end) + 1, "day")}, ${c.status}, in ${count(c.districts.length, "district")}.${c.start <= today ? " It has already started." : ""}`));
  const from = y.start, to = x.end < y.end ? x.end : y.end, days = daysBetween(from, to) + 1;
  add("campaign", days > 0 ? `Both run on ${count(days, "day")}: ${readableRange(from, to)}.` : `They never run on the same day. ${label(y)} starts ${count(1 - days, "day")} after ${label(x)} ends.`);
  add("campaign", `Both cover ${places(shared, districtName)}.`);
  [x, y].forEach((c) => { const alone = c.districts.filter((d) => !shared.includes(d)); if (alone.length) add("campaign", `${label(c)} also runs without the other in ${places(alone, districtName)}.`); });
  [x, y].forEach((c) => { const reach = targets(c); shared.slice(0, 4).forEach((d) => { if (Object.keys(reach[d] || {}).length) add("campaign", `${label(c)} plans to reach ${people(reach[d])} in ${districtName(d)}.`); }); });
  if (sharedStaff > 0) add("campaign", `${count(sharedStaff, "health worker")} ${sharedStaff === 1 ? "is" : "are"} assigned to both.`);
  [...new Set([x, y].map((c) => needsOf(c.category)).filter(Boolean))].forEach((text) => add("rule", text));
  const fit = fitOf(x, y);
  fit.points.forEach(([, topic, text]) => add("rule", `${topic}: ${text}`));
  if (fit.tip) add("rule", `Advice: ${fit.tip}`);

  // Results from the shared districts say most. Those from elsewhere are used only when there are none, and then only two
  const rank = (p, c) => (shared.includes(p.district) ? 0 : 2) + (p.category.toLowerCase() === c.category.toLowerCase() ? 0 : 1);
  const found = [x, y].flatMap((c) => past(c).map((p) => ({ p, c, rank: rank(p, c) }))).filter((r, i, all) => all.findIndex((o) => o.p.id === r.p.id) === i)
    .sort((m, n) => m.rank - n.rank || n.p.end.localeCompare(m.p.end)), here = found.filter((r) => r.rank < 2);
  (here.length ? here.slice(0, MAX_PAST) : found.slice(0, 2)).forEach(({ p, c }) => add("past", `An earlier ${p.category} campaign by the organisation behind ${label(c)} reached ${Math.round((p.reached / p.target) * 100)}% in ${districtName(p.district)}, ${readableRange(p.start, p.end)}: ${p.reached.toLocaleString("en-GB")} of ${p.target.toLocaleString("en-GB")}.${causeLabel(p.cause) ? ` Main difficulty: ${causeLabel(p.cause).toLowerCase()}.` : ""}${p.note ? ` Noted then: "${p.note}"` : ""}`));

  const first = addDays(x.start, -windowDays), last = addDays(x.end > y.end ? x.end : y.end, windowDays);
  campaigns.filter((c) => ![a.id, b.id].includes(c.id) && c.status !== "cancelled" && c.start <= last && c.end >= first && c.districts.some((d) => shared.includes(d)))
    .sort((m, n) => m.start.localeCompare(n.start)).slice(0, MAX_NEAR)
    .forEach((c) => add("near", `Also planned there at about the same time: ${c.category}, ${readableRange(c.start, c.end)}, in ${places(c.districts.filter((d) => shared.includes(d)), districtName)}.`));
  return { facts, fit };
};

const numbers = (text) => (text.match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/,(?=\d{3}\b)/g, ""));
const line = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Checks what the AI wrote. A point stays only if it names facts that exist, and every number in it is in the facts.
 * What the rules say about safety is always kept, in our own words. Returns null when nothing usable is left.
 */
export const readAdvice = (raw, { facts, fit }) => {
  const known = new Map(facts.map((f) => [f.id, f])), seen = new Set(facts.flatMap((f) => numbers(f.text))), honest = (text) => numbers(text).every((n) => seen.has(n));
  const safety = fit.points.filter(([tone, topic]) => topic === "Safety" && tone === "warn").map(([tone, topic, text]) => ({ tone, topic, text }));
  const used = new Set();
  const points = (Array.isArray(raw?.points) ? raw.points : []).flatMap((p) => {
    const text = line(p?.text, 220), cited = (Array.isArray(p?.facts) ? p.facts : []).filter((id) => known.has(id));
    if (!text || !cited.length || !TOPICS.includes(p.topic) || !TONES.includes(p.tone) || !honest(text) || (safety.length && p.topic === "Safety")) return [];
    cited.forEach((id) => used.add(id));
    return [{ tone: p.tone, topic: p.topic, text }];
  }).slice(0, MAX_POINTS);
  if (!points.length) return null;
  // Without results or rules about a type, "good" would be a guess
  const floor = fit.level === "none" ? 1 : ORDER.indexOf(fit.level), level = ORDER[Math.max(floor, ORDER.indexOf(raw.level))];
  const tip = line(raw.tip, 220);
  return { level, points: [...safety, ...points], tip: tip && honest(tip) ? tip : null, basis: facts.filter((f) => used.has(f.id)).map(({ kind, text }) => ({ kind, text })) };
};
