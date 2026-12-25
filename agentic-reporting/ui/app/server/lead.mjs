import { anomalySentence } from "../../../app/catalogue/anomalies.mjs";
import { n } from "../src/read/facts.mjs";

/** A report that asks its own question gets its own answer as the title. Null means: the share of the target is the answer. */
export function leadOf(sections, res, F, p) {
  const i = sections.findIndex((s) => s.query?.kind === "value"), first = sections[i]?.query?.measure, v = res[i]?.data?.rows?.[0]?.value, where = p.level === "all" ? "the whole campaign" : p.name;
  if (typeof v !== "number") return null;
  if (sections[i].sentence) return anomalySentence(sections[i].sentence, res[i].data.rows[0], res[i].reasons);
  if (first === "not_treated") { const r = F.reasons(p), top = r.list[0]; return top && r.total ? `“${top.label}” was the most common reason for ${F.K.none} in ${where}: ${n(top.count)} of ${n(r.total)} visits.` : null; }
  if (first === "households_missed" && !(F.partner && v < 10)) return `${n(v)} enrolled household${v === 1 ? " was" : "s were"} never visited in ${where}.`;
  if (first === "areas_flagged") return v ? `${n(v)} area${v === 1 ? " is" : "s are"} worth checking in ${where}.` : `No area stands out in ${where}.`;
  return null;
}
