// "Show the rows behind this" in Validate: from one figure of treated against target to smaller places, to days, and to health facilities day by day.
// The steps are the shared ones (ui/shared/drill-steps.mjs); here is only what belongs to a report: which parts can be opened, from which place, and with which filters.
import { isClosed } from "../../src/closed.mjs";
import { LEVELS, NotThis, drill } from "../../../shared/drill-steps.mjs";
export { NotThis };
const FIGURES = new Set(["target_achievement", "target", "treated_in_coverage", "net_coverage", "target_nets", "nets_in_coverage"]);
const SPLIT = [...LEVELS, "campaign_day", "cycle"], PLAIN = [...LEVELS, "cycle"], INSTANT = /^\d{4}-\d\d-\d\dT00:00:00Z$/;
const before = (t) => new Date(Date.parse(t) - 864e5).toISOString().slice(0, 10);

/** The steps ask for people reached and their target by day and health facility. Data that only has totals can't answer them, so nothing is offered there. */
export const hasRows = (catalogue) => catalogue.measures.some((m) => ["treated_in_coverage", "nets_in_coverage"].includes(m.key) && m.groupBy?.includes("campaign_day"));

/** The person's own place, from the top: ["Zemebodor", "Belepim"]; empty for the whole campaign. */
export const placeOf = (me) => (!me.area?.code || me.area.code === "*" ? [] : me.area.code.split("|"));
/** What a part of the report stands on, or null when its rows can't be shown: another measure, or a filter that a place and a day can't repeat (such as "only the low ones"). */
export function basis(section, spec, me) {
  const q = section?.query; if (!q || !FIGURES.has(q.measure) || !["value", "breakdown"].includes(q.kind) || (q.kind === "breakdown" && !SPLIT.includes(q.dimension))) return null;
  const mine = placeOf(me), all = [...(spec.filters ?? []), ...(q.filters ?? [])], text = (v) => typeof v === "string" && v.length < 200, campaign = all.find((f) => f.dimension === "campaign" && (f.op ?? "eq") === "eq" && text(f.value))?.value; if (!campaign) return null;
  const rest = all.filter((f) => f.dimension !== "campaign" && !((f.op ?? "eq") === "eq" && !isClosed(f) && mine[LEVELS.indexOf(f.dimension)] === f.value)); if (!rest.every((f) => PLAIN.includes(f.dimension) && ["eq", "in"].includes(f.op ?? "eq") && [].concat(f.value).every(text))) return null;
  const time = q.time ? { from: q.time.from, to: q.time.to } : null; if (time && !(INSTANT.test(time.from) && INSTANT.test(time.to))) return null; // `to` is the first moment after the last day
  return { campaign, filters: rest.map((f) => ({ dimension: f.dimension, op: f.op ?? "eq", value: f.value })), ...(time && { time }) };
}
/** The reports app answers in flat tables; the shared steps read groups and values. */
export function grouped(q, a) {
  if (!a?.ok) return { ok: false, kind: a?.code === "DOWN" || a?.kind === "unreachable" ? "down" : "refused" };
  const k = a.columns.map((c) => c.key), first = q.kind === "value" ? null : q.kind === "series" ? "time" : q.dimension;
  return { ok: true, data: { rows: a.rows.map((r) => { const v = Object.fromEntries(k.map((x, i) => [x, r[i]])); return { group: first ? v[first] : null, series: q.by ? v[q.by] : null, value: v[q.measure] ?? null, values: Object.fromEntries((q.measures ?? []).map((m) => [m, v[m] ?? null])) }; }) } };
}
/** One step, answered. `ask(list of questions)` asks as the person. `periods`: the campaign's cycles from the catalogue. */
export async function rowsBehind({ section, spec, me, step, periods, ask }) {
  const b = basis(section, spec, me); if (!b) throw new NotThis(422, "The rows behind this part can't be shown.");
  const mine = placeOf(me), at = step?.at; if (!Array.isArray(at) || mine.some((x, i) => at[i] !== x)) throw new NotThis(403, "This place is outside your area.");
  const cycles = periods.filter((p) => p.campaign === b.campaign), type = cycles[0]?.campaignType, some = b.filters.filter((f) => f.dimension === "cycle").flatMap((f) => f.value), days = (some.length ? cycles.filter((p) => some.includes(p.cycle)) : cycles).flatMap((p) => [p.from, p.to]).sort();
  const d = await drill(async (queries) => { const names = Object.keys(queries), l = await ask(names.map((n) => queries[n])); return Object.fromEntries(names.map((n, i) => [n, grouped(queries[n], l[i])])); }, { view: step.view, at }, { campaign: b.campaign, type, filters: b.filters, time: b.time });
  const top = { name: mine.at(-1) ?? "All areas", level: mine.length ? LEVELS[mine.length - 1] : "all", at: mine }, trail = [top, ...d.at.slice(mine.length).map((name, i) => ({ name, level: LEVELS[mine.length + i], at: d.at.slice(0, mine.length + i + 1) }))], here = trail.at(-1);
  return { ...d, name: here.name, level: here.level, trail, campaign: b.campaign, from: b.time?.from.slice(0, 10) ?? days[0], upTo: b.time ? before(b.time.to) : days.at(-1), readAt: new Date().toISOString() };
}
