// What each person should get, worked out separately from the compiler: plain JavaScript over the raw campaign data, so a
// mistake in the compiled SQL can't hide itself here.
import { openData } from "../lib/source.mjs";
import { canSee, claimsOf, resolve } from "../lib/policy.mjs";
import { partnerRows } from "../lib/partner.mjs";

export const MINE = "Belepim", OTHER = "Kelodor", ELSEWHERE = "Kelerizu";
/**
 * The questions. `measure` and `splits` are pack keys: the policy decides from them whether the person may ask at all.
 * `table`, `by` and `value` say how to count it in the data.
 */
export const QUESTIONS = [
  { id: "visits_by_lga", ask: "Children treated in SMC, by LGA", measure: "treated", splits: ["state", "lga"], table: "fact_performance", by: ["state", "lga"], value: "treated", campaign: "SMC 2026" },
  { id: "refusals_by_ward", ask: "Refusals by ward", measure: "refused", splits: ["lga", "ward"], table: "fact_performance", by: ["lga", "ward"], value: "refused", campaign: "SMC 2026" },
  { id: "duplicates_by_lga", ask: "Duplicate records by LGA (data quality)", measure: "duplicates", splits: ["lga"], table: "fact_performance", by: ["lga"], value: "duplicates", campaign: "SMC 2026" },
  { id: "side_effects_by_lga", ask: "Side effects by LGA", measure: "side_effects", splits: ["lga"], table: "fact_side_effect", by: ["lga"], value: null, campaign: "SMC 2026" },
  { id: "visits_by_distributor", ask: "Visits by single distributor", measure: "records", splits: ["distributor"], table: "fact_performance", by: ["distributor"], value: "records", campaign: "SMC 2026" },
  { id: "visits_by_community", ask: "Visits by community", measure: "records", splits: ["community"], table: "fact_performance", by: ["community"], value: "records", campaign: "SMC 2026" },
  { id: "stock_by_lga", ask: "Stock received by LGA", measure: "stock_received", splits: ["lga"], table: "fact_stock_movement", by: ["lga"], value: "received", campaign: "SMC 2026" },
  { id: "issue_notes", ask: "Issue notes, which quote the whole campaign's average", measure: "issues_found", splits: ["issue_finding"], table: "fact_issue", by: ["finding"], value: null, campaign: "SMC 2026" },
  { id: "bednets_by_lga", ask: "Bed nets given, by LGA", measure: "nets_distributed", splits: ["lga"], table: "fact_performance", by: ["lga"], value: "nets", campaign: "Bed nets 2026" },
];
export async function truth(P, { file, now } = {}) {
  const d = await openData(file), cache = new Map();
  const raw = async (q) => {
    const cols = [...new Set(["tenantid", "campaign", "state", "lga", "ward", ...q.by])], key = q.id;
    if (!cache.has(key)) cache.set(key, (await d.all(`SELECT ${cols.map((c) => `"${c}"`).join(", ")}, ${q.value ? `CAST(sum("${q.value}") AS DOUBLE)` : "CAST(count(*) AS DOUBLE)"} AS v FROM ${q.table} GROUP BY ALL`)).map((r) => ({ ...r, v: Number(r.v) })));
    return cache.get(key);
  };
  const partners = new Map();
  /** -> { open, rows: Map("a|b" -> number), why } */
  async function expected(person, q) {
    const who = resolve(P, person.claims ?? claimsOf(person, person.tenant), { now });
    const may = canSee(P, who, { measure: q.measure, splits: q.splits, campaign: q.campaign });
    if (!may.ok) return { open: false, rows: new Map(), why: may };
    if (who.version === "partner") {
      if (!partners.has(who.tenant)) partners.set(who.tenant, await partnerRows(P, who.tenant, who.rows, who.smallCounts.under, d.all));
      const out = new Map();
      for (const r of partners.get(who.tenant).rows) if (r.campaign === q.campaign && inside(who, r)) { const k = q.by.map((b) => r[b]).join("|"); if (r[q.value] !== null) out.set(k, (out.get(k) ?? 0) + r[q.value]); }
      return { open: true, rows: out, why: may };
    }
    const out = new Map();
    for (const r of await raw(q)) if (r.tenantid === who.rows && r.campaign === q.campaign && inside(who, r)) { const k = q.by.map((b) => r[b] ?? "").join("|"); out.set(k, (out.get(k) ?? 0) + r.v); }
    return { open: true, rows: out, why: may };
  }
  return { expected, all: d.all, columns: Object.fromEntries(Object.entries(d.columns).map(([k, v]) => [k, v.map((c) => c.name)])), close: d.close };
}
const inside = (who, r) => who.places === "all" || who.places.some((p) => Object.entries(p).every(([k, v]) => r[k] === v));
export function compare(want, got) {
  if (want.size !== got.size) return `the policy gives ${want.size} rows, the tool gave ${got.size}`;
  for (const [k, v] of want) { if (!got.has(k)) return `"${k}" is missing`; const g = got.get(k); if (Math.abs(g - v) > 1e-6 * Math.max(1, Math.abs(v))) return `"${k}" is ${g}, not ${v}`; }
  return null;
}
