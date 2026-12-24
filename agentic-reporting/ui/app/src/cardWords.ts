/* What a report's card says about its first figure when that figure is about one cycle only. No imports, so a test reads the very words. */
import type { Query } from "./types";

type Words = { cycleReached: (c: string, v: string, area: string) => string; cycleOne: (c: string, l: string, v: string) => string };
const small = (c: string) => c.replace(/^C/, "c");
export const cycleWords: Record<"en" | "fr", Words> = {
  en: { cycleReached: (c, v, area) => `${c} reached ${v} of its target${area ? ` in ${area}` : ""}.`, cycleOne: (c, l, v) => `${l} in ${small(c)}: ${v}.` },
  fr: { cycleReached: (c, v, area) => `${area ? `${area} : le` : "Le"} ${small(c)} a atteint ${v} de son objectif.`, cycleOne: (c, l, v) => `${l}, ${small(c)} : ${v}.` },
};
/** The cycle a question is limited to, or "". */
export const cycleIn = (q: Pick<Query, "filters">): string => { const v = q.filters?.find((f) => f.dimension === "cycle" && (f.op ?? "eq") === "eq")?.value; return typeof v === "string" ? v : ""; };
type All = Words & { reached: (v: string) => string; reachedBy: (x: string, v: string) => string; one: (l: string, v: string) => string };
/** The sentence for the first figure. `label` is null for a share of the target; `area` is "" where the reader sees everything. One cycle always names the area:
    another report gives the same cycle for the whole campaign. Otherwise only the large card has room for it. */
export function firstSaid(t: All, q: Pick<Query, "filters">, { label, area, shown, large = false }: { label: string | null; area: string; shown: string; large?: boolean }): string {
  const c = cycleIn(q); if (label !== null) return c && !/cycle/i.test(label) ? t.cycleOne(c, label, shown) : t.one(label, shown);
  return c ? t.cycleReached(c, shown, area) : area && large ? t.reachedBy(area, shown) : t.reached(shown);
}
