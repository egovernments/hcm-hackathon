/* What a report's card shows: which two parts of the report, and which end of the list. No network and no screen, so a test can go through every report. */
import type { Query, Section, Spec } from "./types";

/** Which end of a list the card shows: the one the report itself puts first. A report about too little lists the lowest first, so its card must not praise the highest.
    A list in its own order, such as cycles, has no end of its own: there the better direction of the number says what to look at. */
export const lowEnd = (q: Pick<Query, "sort" | "sortBy">, good?: string): boolean => q.sortBy === "group" ? good === "up" : q.sort === "asc";
export const PLACES = ["state", "lga", "ward", "facility", "community"], SPLITS = [...PLACES, "cycle", "outcome", "symptom", "stock_level", "issue_theme", "quality_issue", "referral_reason"];
/** Changes and middle values don't read as bars from zero, and nothing here is about single people. */
const odd = (k = "") => /change|median|diff|distributor/.test(k);
/** The two parts a card shows: the report's first figure and its first split. The split goes one step inside the reader's own area, where their own area would be a single bar. */
export function partsFor(spec: Spec, role: string, coverage: (k: string) => boolean, large = false): Section[] {
  const partner = role === "partner", ok = (s: Section) => !(partner && s.internalOnly) && !s.hidden && !s.data && !!s.query.measure && !odd(s.query.measure) && (!partner || coverage(s.query.measure));
  const kpi = spec.sections.find((s) => s.show === "kpi" && s.query.kind === "value" && !s.sentence && ok(s)), splits = spec.sections.filter((s) => s.query.kind === "breakdown" && !s.query.by && SPLITS.includes(s.query.dimension ?? "") && ok(s));
  const same = splits.filter((s) => kpi && s.query.measure === kpi.query.measure);
  const cut = same[0] ?? splits.find((s) => s.show === "bar") ?? splits[0], step: Record<string, string> = role === "national" ? (large ? {} : { lga: "state" }) : role === "district" ? { lga: "ward" } : role === "supervisor" ? { lga: "facility", ward: "facility" } : {};
  const dim = cut && step[cut.query.dimension!];
  // Children lost: the sentence and the bars are about the same cycles.
  const lost = kpi && cut && /^dropoff_/.test(kpi.query.measure!) && /^dropoff_\d_to_\d$/.test(cut.query.measure!) && kpi.query.measure !== cut.query.measure ? cut.query.measure! : "";
  return [kpi && { ...kpi, id: "k", ...(lost ? { title: `Lost from cycle ${lost.slice(8).replace("_to_", " to ")}`, query: { ...kpi.query, measure: lost } } : {}) }, cut && { ...cut, id: "c", query: { ...cut.query, ...(dim ? { dimension: dim } : {}), measures: undefined, limit: 200 } }].filter(Boolean) as Section[];
}
