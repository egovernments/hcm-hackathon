// The report writer. Its first step collects every figure a document may use; each is asked again here, at the data service, for the same place and time.
import { HEADERS, ask, time } from "./service.mjs";
import { LEVELS } from "../lib/list.mjs";

export const WRITER = process.env.RECONCILE_WRITER ?? process.env.WRITER_URL ?? "http://127.0.0.1:8527";
const slug = (s) => String(s).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const CYCLES = new Map(["Cycle 1", "Cycle 2", "Cycle 3", "Single round"].map((c) => [slug(c), c]));
/** The question behind one figure of the writer, or null when it isn't a plain measure of a place, a cycle and a range of days. */
export function question(f, names, scope, pack) {
  if (!pack.measure[f.measure] || f.source.op || f.level === "stock_level" || (scope.dates && !f.day)) return null; // without a day in a report about dates it means something else for each measure
  const at = [["campaign", scope.campaign]], day = /^(\d{4})_(\d\d)_(\d\d)$/.exec(f.day ?? ""); let when = {};
  if (f.level !== "campaign") for (let id = f.place; id; id = names[id].parent) { const n = names[id]; if (!LEVELS.includes(n?.level)) return null; at.push([n.level, n.text]); }
  if (f.level !== "campaign" && at.length === 1) return null;
  if (f.cycle) { if (!CYCLES.has(f.cycle)) return null; at.push(["cycle", CYCLES.get(f.cycle)]); }
  if (day) when = time({ dates: [day.slice(1).join("-"), day.slice(1).join("-")] }); else if (f.day === "these-days" && scope.dates) when = time(scope); else if (f.day) return null;
  return { kind: "value", measure: f.measure, filters: at.map(([dimension, value]) => ({ dimension, op: "eq", value })), ...when };
}
const PART = 6; // of the many figures by health facility every sixth is asked again; all others always
export async function writer(scopes, pack) {
  const figures = new Map(), queries = {}, problems = [], names = new Map(); let left = 0, n = 0;
  for (const s of scopes.filter((x) => !x.cycle && (x.path?.split("/").length ?? 0) !== 1 && (x.path?.split("/").length ?? 0) < 3)) {
    const brief = { design: "campaign-review", campaign: s.campaign, ...(s.path ? { area: s.path.split("/")[1] } : {}), ...(s.dates ? { dates: s.dates } : {}) };
    const r = await fetch(`${WRITER}/api/steps/gather`, { method: "POST", headers: HEADERS, body: JSON.stringify({ brief }), signal: AbortSignal.timeout(90_000) }), book = await r.json();
    if (!r.ok) { problems.push(`${s.id}: the writer answered ${r.status} ${book.error ?? ""}`); continue; }
    for (const f of Object.values(book.facts)) {
      if (pack.measure[f.measure]) names.set(f.measure, f.label);
      const q = f.level === "facility" && n++ % PART ? null : question(f, book.names ?? {}, s, pack); if (!q) { left++; continue; }
      const k = `${s.id}/${f.id}|${f.measure}`; figures.set(k, { value: f.value }); queries[k] = q;
    }
  }
  for (const [k, a] of Object.entries(await ask(queries))) if (a.ok) figures.get(k).answer = a.data.rows[0]?.value ?? null; else { figures.delete(k); left++; }
  return { figures, problems, skipped: left, names: [{ name: "Writer", names }] };
}
