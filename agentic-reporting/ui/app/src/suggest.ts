import { cap, dLabel, isCoverage, isQuality, low, mLabel, uid } from "./lib";
import type { Pack, Query, Section, Spec } from "./types";

export type Suggestion = { id: string; why: string; label: string; section: Section; after?: string };
/* Fixed rules over the catalogue. No AI anywhere in this file. */
export function suggest(pack: Pack, spec: Spec): Suggestion[] {
  const out: Suggestion[] = [];
  const used = spec.sections.filter((s) => s.query.kind);
  const has = (m: string, dim?: string) => used.some((s) => (s.query.measure === m || s.query.measures?.includes(m)) && (!dim || s.query.dimension === dim));
  const first = (re: RegExp) => [...pack.measures.values()].find((m) => re.test(m.key));
  const at = (re: RegExp) => used.find((s) => re.test([s.query.measure, ...(s.query.measures ?? [])].join(" ")));
  const add = (id: string, why: string, section: Omit<Section, "id">, after?: string) => { if (!out.some((o) => o.id === id)) out.push({ id, why, label: section.title, section: { ...section, id: uid() }, after }); };

  const refusalLike = at(/refus|coverage|achievement|success_rate/), reasonDim = [...pack.dimensions.values()].find((d) => /reason/i.test(d.key) && !/check/.test(d.key));
  const undel = reasonDim && [...pack.measures.values()].find((m) => m.entity === reasonDim.entity && /undeliver|not_|refus|untreated/i.test(m.key));
  if (refusalLike && reasonDim && undel && !used.some((s) => s.query.dimension === reasonDim.key))
    add("reasons", `You show ${low(mLabel(pack, refusalLike.query.measure))}. Readers will ask why the rest were missed.`, { title: "Reasons for not giving", show: "bar", query: { kind: "breakdown", dimension: reasonDim.key, measure: undel.key, limit: 8 } }, refusalLike.id);

  const pct = used.find((s) => s.query.kind === "breakdown" && pack.measures.get(s.query.measure ?? "")?.format === "percent");
  const count = pct && [...pack.measures.values()].find((m) => m.entity === pack.measures.get(pct.query.measure!)?.entity && m.nature === "adds" && !isQuality(m.key));
  if (pct && count && !has(count.key)) add("behind", `${mLabel(pack, pct.query.measure)} is a share. Show the count behind it, so small places aren't over-read.`, { title: `${count.label} by ${low(dLabel(pack, pct.query.dimension))}`, show: "bar", query: { kind: "breakdown", dimension: pct.query.dimension, measure: count.key, limit: 12 } }, pct.id);

  const flagged = first(/^areas_flagged$/), checkRows = pack.reports.find((r) => r.key === "areas-to-check" || r.sections.some((s) => s.query.entity === "area_checks"))?.sections.find((s) => s.query.kind === "rows");
  if (flagged && !used.some((s) => s.query.entity === flagged.entity || s.query.measure === flagged.key) && used.length)
    add("flags", "Point readers to the places that are clearly worse than the rest of the campaign.", { title: checkRows?.title ?? flagged.label, show: checkRows?.show ?? "kpi", query: checkRows?.query ?? { kind: "value", measure: flagged.key } });

  const rank = used.find((s) => s.query.kind === "breakdown" && pack.entities.get(pack.measures.get(s.query.measure ?? "")?.entity ?? "")?.hasTime);
  if (rank && !used.some((s) => s.query.kind === "series")) add("trend", `The report compares places but doesn't show how ${low(mLabel(pack, rank.query.measure))} is changing.`, { title: `${mLabel(pack, rank.query.measure)} each day`, show: "line", query: { kind: "series", measure: rank.query.measure, grain: "day", time: { last: "30d" } } }, rank.id);

  const cov = used.find((s) => s.query.measure && isCoverage(pack, s.query.measure) && s.query.kind === "value"), place = [...pack.dimensions.values()].find((d) => /district|lga|ward/.test(d.key));
  if (cov && place && !has(cov.query.measure!, place.key)) add("place", `One figure hides the spread. List ${low(mLabel(pack, cov.query.measure))} by ${low(place.label)}, with status bands.`, { title: `${mLabel(pack, cov.query.measure)} by ${low(place.label)}`, show: "table", query: { kind: "breakdown", dimension: place.key, measure: cov.query.measure, limit: 60 } }, cov.id);

  if (used.length > 1 && !spec.sections.some((s) => s.block === "issues" || /issue/i.test(s.title))) add("issues", "Daily reports usually carry an issues log, so each problem has a status.", { title: "Issues log", show: "text", block: "issues", query: {}, text: "" });
  if (used.length > 1 && !spec.sections.some((s) => s.block === "conclusion" || /conclusion/i.test(s.title))) add("end", "Finish with what it means, in your own words.", { title: "Conclusion", show: "text", block: "conclusion", query: {}, text: "" });

  // Sections other reports pair with the numbers already on this page.
  for (const r of pack.reports) {
    if (r.key === spec.basedOn || out.length > 6) continue;
    if (!r.sections.some((s) => s.query.measure && has(s.query.measure))) continue;
    const s = r.sections.find((x) => x.show !== "text" && x.show !== "kpi" && x.query.measure && !has(x.query.measure) && !(spec.audience === "partner" && isQuality(x.query.measure)));
    if (s) add("pair-" + r.key, `"${r.title}" uses some of the same numbers and also has this.`, { ...s, from: r.title });
  }
  return out;
}
