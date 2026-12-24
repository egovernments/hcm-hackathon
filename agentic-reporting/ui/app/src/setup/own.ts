// The dates a report brings along: two days somebody chose, or "always the last 7 days". They stay the report's own until somebody picks others beside "Dates in each report".
import { inDates, setDates } from "../dates.ts";
import { datesText, lastly, type Dates } from "./net.ts";
import type { Pack, Spec } from "../types.ts";

type Ranged = Pick<Spec, "range" | "audience">;
/** 7 for "always the last 7 days", null for two fixed days or none. */
export const moving = (s: Ranged) => (s.range && "last" in s.range && s.range.last > 0 && s.audience !== "partner" ? s.range.last : null);
/** The report's own days as they are today. Partners' figures have no days. */
export const ownDays = (s: Ranged, lastDay: string | null): Dates | null => (s.audience === "partner" || !s.range ? null : "from" in s.range ? { from: s.range.from, to: s.range.to } : moving(s) ? lastly(s.range.last, lastDay) : null);
export const ownWords = (s: Ranged, lastDay: string | null) => { const n = moving(s), d = ownDays(s, lastDay); return n ? (n === 1 ? "The last day" : `The last ${n} days`) : d ? datesText(d) : null; };
/** The plan's word for the dates of this report: -1 is its own, 0 the whole campaign. */
export const lastOf = (s: Ranged) => (s.audience !== "partner" && s.range ? -1 : 0);
/** Did this change also change the report's dates, as "More Settings" or the chat can? */
export const otherDates = (a: Ranged, b: Ranged) => JSON.stringify(a.range ?? null) !== JSON.stringify(b.range ?? null);
/** A part that was added takes the report's own dates. Every part that was there stays as it is, word for word. */
export const follow = (pack: Pack | null, was: Spec, now: Spec): Spec => { const had = new Set(was.sections.map((s) => s.id)); if (!pack || !lastOf(now) || now.sections.every((s) => had.has(s.id) || s.query?.time)) return now; const cut = new Map(inDates(pack, now).sections.map((s) => [s.id, s])); return { ...now, sections: now.sections.map((s) => (had.has(s.id) || s.query?.time ? s : cut.get(s.id) ?? s)) }; };
/** The report with the dates chosen on the page, for "More Settings", which reads them from the report. */
export const withPlan = (pack: Pack, s: Spec, last: number): Spec => (s.audience === "partner" || last === -1 || (last === 0 && !s.range) ? s : setDates(pack, s, last ? { last } : undefined));
