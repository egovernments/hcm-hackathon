/* What the sentence checker may know about a list of places: which kind they are, and the place they all lie in. */
import type { Data, Filter, Section } from "../types";

const LEVELS = ["country", "state", "lga", "ward", "facility", "community"], TIMES = /^(campaign|campaign_type|cycle|campaign_day)$/;
/** `kind` only when the list has every place of its kind, so "3 of 9 districts" can be counted: not cut short, nothing left out, no gaps, no limit but area and time. */
/** `limits`: those the question was really asked with. */
export function placesOf(s: Pick<Section, "query" | "dropZeros">, limits: Filter[], r: Pick<Data, "rows" | "silent" | "low">, measure: number, label: string): { kind?: string; within?: string } {
  const q = s.query, level = LEVELS.indexOf(q.dimension ?? ""); if (q.kind !== "breakdown" || q.by || level < 0) return {};
  const above = limits.filter((f) => LEVELS.indexOf(f.dimension) >= 0 && LEVELS.indexOf(f.dimension) < level), whole = r.rows.length < (q.limit ?? 12) && !s.dropZeros && !r.silent?.length && !r.low?.length && !q.compare
    && r.rows.every((x) => typeof x[measure] === "number") && limits.every((f) => TIMES.test(f.dimension) || above.includes(f));
  // Only the nearest place named, and only if it is one: every row of the list lies in it.
  const near = above.filter((f) => f.op === "eq" || f.op === "in").sort((a, b) => LEVELS.indexOf(b.dimension) - LEVELS.indexOf(a.dimension))[0], one = near && [near.value].flat();
  return { ...(whole ? { kind: label } : {}), ...(one?.length === 1 ? { within: String(one[0]) } : {}) };
}
