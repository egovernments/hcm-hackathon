// The dates of a report: always a from and a to, both included; what a figure does with them is the catalogue's rule, applied by share's own code.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { lastDays as endingOn, withRange } from "../../../../services/share/ranges.mjs";
import { onDates } from "../../../../services/share/said.mjs";

/** A refusal the page shows in these words. */
export class No extends Error { constructor(status, code, message) { super(message); Object.assign(this, { status, code }); } }
let cat = null;
export function catalogue() { const f = join(import.meta.dirname, "../../../../app/catalogue/catalogue.json"), t = statSync(f).mtimeMs; if (cat?.t !== t) cat = { t, d: JSON.parse(readFileSync(f, "utf8")) }; return cat.d; }
export const roundsOf = (campaign) => catalogue().periods.filter((p) => p.campaign === campaign);
export const lastDayOf = (campaign) => roundsOf(campaign).map((p) => p.to).sort().at(-1) ?? null;
/** The report for these dates; without dates, as its type defines it. */
export function dated(spec, range) {
  const s = { ...spec, subtitle: onDates(spec.subtitle) };
  if (range) return withRange(s, range, catalogue(), spec.campaign);
  if (!spec.range) return s;
  const { range: _, ...rest } = s; return { ...rest, sections: s.sections.map((x) => { if (!x.query?.time) return x; const { time, ...q } = x.query; return { ...x, query: q }; }) };
}
/** `last`: that many days up to the last one, 0 for the whole campaign, -1 for the dates the report itself names (chosen in the report editor). */
/** Nothing said about dates: the report keeps its own (-1). 0 is a choice, the whole campaign. What can't be read is refused, never taken for one of the two. */
function picked({ last: v }) { if (v === undefined || v === null || v === "") return -1; if (Number.isInteger(v) || (typeof v === "string" && /^-?\d+$/.test(v))) return Number(v); throw new No(422, "DATES", "Choose which days each report covers."); }
export const rangeFor = (b) => { const to = lastDayOf(b.campaign), n = picked(b); if (!n) return null; if (n === -1) return ownDates(b.spec, to); if (![1, 7, 30].includes(n)) throw new No(422, "DATES", "Choose which days each report covers."); return to ? endingOn(n, to) : null; };
export const pickedRange = (d) => { if (!d) return null; const ok = (x) => /^\d{4}-\d\d-\d\d$/.test(x ?? ""); if (!ok(d.from) || !ok(d.to) || d.from > d.to) throw new No(422, "DATES", "Those dates can't be used."); return { from: d.from, to: d.to }; };

const lastN = (spec) => (Number.isInteger(spec?.range?.last) && spec.range.last > 0 && spec.range.last <= 366 ? spec.range.last : null);
/** The days a report names itself: two fixed ones, or "always the last 7 days" as they are today. */
export const ownDates = (spec, to) => (spec?.range?.from && spec.range.to ? pickedRange(spec.range) : lastN(spec) && to ? endingOn(lastN(spec), to) : null);
/** The report as it is kept. Its dates change only when others were picked: with its own (-1), with none before and none now, or when nothing was said about dates, it is kept word for word as the page has it. */
export const keptAs = (b) => { const last = picked(b), same = b.spec.audience !== "partner" && (last === -1 || (last === 0 && !b.spec.range)); return same && (b.saved || !b.type || b.spec.range) ? b.spec : dated(b.spec, rangeFor(b)); };
/** What a plan says about dates. Without it, each sending takes the report as it is saved. */
export const movingRange = (b) => (Number(b.last) > 0 && rangeFor(b) ? { range: { last: Number(b.last) } } : {});

/** The figures partners may read are totals of the whole campaign, without days. With dates, the data service refuses their whole report. */
export const undatedFor = (can, b) => (can.partnerOnly || b.spec?.audience === "partner" ? { ...b, last: 0 } : b);

const day = (d) => d.toISOString().slice(0, 10);
export function lastDays(c) { // every day that can be the last one, from tomorrow to the campaign's own last day
  const out = [], end = c.endsOn; if (!end) return out;
  for (let d = new Date(Date.now() + 864e5); day(d) <= end && out.length < 200; d = new Date(+d + 864e5)) out.push(day(d));
  return out.reverse();
}
