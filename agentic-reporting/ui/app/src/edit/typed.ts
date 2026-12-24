/* Numbers somebody typed into a report's words. Figures are cut to each reader's area; words are not, so the writer is asked before they go to somebody who may not see the writer's whole area. */
// @ts-ignore plain JavaScript: the sharing service's rules, the same ones Report setup uses
import { EVERYONE_READS, holdsFigure, seesLess, textsOf } from "../../../../services/share/said.mjs";
import type { Pack, Spec } from "../types";
export { holdsFigure };

/** Texts with a typed number that did not come with the ready-made report. */
export function typedIn(pack: Pick<Pack, "reports">, spec: Spec): string[] {
  const from = pack.reports.find((r) => r.key === spec.basedOn), given = new Set(from ? [from.title, from.answers, ...from.sections.flatMap((s) => [s.title, s.note, s.text])] : []);
  return (textsOf(spec) as [string, { auto?: boolean }, string][]).filter(([, o, f]) => f !== "said" && !(f === "title" && o !== spec && o.auto !== false)).map(([, o, f]) => (o as any)[f]).filter((t) => typeof t === "string" && !given.has(t) && holdsFigure(t));
}
/** May one of these readers not see everything the writer sees? Somebody the report isn't about doesn't get it; somebody we know nothing about counts. */
export const someSeeLess = (mine: string | undefined, readers: ({ inReport: boolean; area?: { code?: string } } | undefined)[]): boolean => readers.some((r) => !r || (r.inReport && seesLess(mine, r.area?.code)));
/** In a partner version, words reach partners only from what is marked for them (`internalOnly: false`): the sharing service's rule (wordsForPartners), told to the writer. */
export const notForPartners = (spec: Pick<Spec, "audience">, x: { internalOnly?: boolean; show?: string }): string | null => spec.audience !== "partner" || x.internalOnly === false ? null : x.show === "text" ? "Partners don't get this part. It stays with your team." : "Partners don't get this text. It stays with your team.";
/** Said wherever somebody types: who will read it. */
export const whoReads = (spec: Pick<Spec, "audience">, x: { internalOnly?: boolean; show?: string }): string => notForPartners(spec, x) ?? EVERYONE_READS;
