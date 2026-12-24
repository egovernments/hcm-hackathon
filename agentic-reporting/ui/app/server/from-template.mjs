// The reading page asks the file service how a report is laid out, with the same description a PDF of it would be made from, and as the person who reads.
//   PAGE_FROM_TEMPLATE=1   turns it on; without it, or when the file service doesn't answer, the page is drawn as before.
import { fileSpec } from "../../../services/share/for-file.mjs";
import { ours } from "./ours.mjs";

export const FROM_TEMPLATE = process.env.PAGE_FROM_TEMPLATE === "1";
const EXPORT = process.env.EXPORT ?? process.env.EXPORT_URL ?? "http://127.0.0.1:8514", LEVELS = ["state", "lga", "ward", "facility"];
const key = (f) => JSON.stringify([f.dimension, f.op ?? "eq", f.value]);
/** Sentences somebody rewrote with live figures in them are filled in by the sharing service, not here. */
export const reworded = (spec) => spec.wording !== undefined || /"said":|\{\{/.test(JSON.stringify(spec));

/** What a file of this report would be made from: its own limits, its campaign, and the reader's area. `scoped`: the report as the sharing service narrowed it for them. */
export function paperSpec({ spec, scoped, me }) {
  const reach = me.area.code, area = reach === "*" ? [] : reach.split("|").map((value, i) => ({ dimension: LEVELS[i], op: "eq", value }));
  const limits = [...new Map([...(spec.filters ?? []), ...(scoped.spec.campaign ? [{ dimension: "campaign", op: "eq", value: scoped.spec.campaign }] : []), ...area].map((f) => [key(f), f])).values()];
  return fileSpec({ ...scoped, limits, forPartner: me.role === "partner" || spec.audience === "partner" }, reach, me, me.can?.["share.partner"] === true);
}

/** The laid-out report, or null: then the page is drawn as before. A person's sign-in goes along, so the data service limits every figure to them. */
export async function laidOut(report, r) {
  if (!FROM_TEMPLATE || !report.scoped || reworded(report.spec) || !report.scoped.spec.sections.length) return null;
  try {
    const a = await ours(EXPORT + "/page", { method: "POST", headers: { "content-type": "application/json", ...r.who }, body: JSON.stringify({ spec: paperSpec({ spec: report.spec, scoped: report.scoped, me: r.me }), role: r.me.role }), signal: AbortSignal.timeout(60000) });
    if (!a.ok) throw new Error(`the file service answered ${a.status}`);
    const paper = await a.json(); if (!Array.isArray(paper.blocks)) throw new Error("the file service sent no blocks"); return paper;
  } catch (e) { console.error("read: from the template:", e.message); return null; }
}
