// A place that has a target but sent nothing is not a place that reached 0%. The data service divides nothing by the target and answers 0,
// so whenever a share of a target is asked, the number of visit records is asked with it, and a share without a single record is left empty.
const SHARES = new Set(["target_achievement", "population_coverage", "net_coverage", "target_achievement_once", "household_coverage", "people_coverage", "coverage_where_started", "coverage_of_day_target", "coverage_of_whole_target_so_far", "net_coverage_of_whole_target_so_far"]), CYCLE = /^achievement_cycle_(\d+)$/, MOST = 14;
/** Figures that compare cycles for the same place. They are empty for a place with no visit records in one of the cycles. */
const LOSS = /^(dropoff|children_lost)_/, BETWEEN = (k) => k === "achievement_change" || k === "full_course_rate" || LOSS.test(k), COMPARED = { cycles_compared: "records", children_cycles_compared: "children_enrolled" }, LOW = "Low activity in a cycle";
const leavesOutLow = (f) => f.dimension in COMPARED && f.op === "neq" && f.value === LOW;
/** The question for the places a list of falls or losses leaves out, because a few records in one cycle would look like a big fall. Null when the list doesn't do that. */
export function lowActivityOf(q) {
  const f = q?.kind === "breakdown" && (q.filters ?? []).find(leavesOutLow); if (!f) return null;
  return { kind: "breakdown", dimension: q.dimension, measure: COMPARED[f.dimension], sortBy: "group", sort: "asc", limit: ALL, filters: q.filters.map((x) => x === f ? { ...f, op: "eq" } : x), ...(q.time ? { time: q.time } : {}) };
}
/** The names from that answer, in order. None when nobody is left out or the question failed: the list itself then still shows. */
export const lowNames = (r) => (r?.ok ? (r.data?.rows ?? []).filter((x) => x.group != null && x.count > 0).map((x) => x.group).sort((a, b) => a.localeCompare(b)) : []);
const of = (q) => [q.measure, ...(q.measures ?? [])].filter(Boolean);
/** A short list that starts with the lowest share. A place without records has no share, so it goes to the end and is named under the list (`silent`): the whole list is asked for and cut here. */
const lowest = (q) => q.kind === "breakdown" && q.sortBy !== "group" && !q.by && ((q.sort === "asc" && (SHARES.has(q.measure) || CYCLE.test(q.measure) || q.measure === "achievement_change")) || LOSS.test(q.measure)) && (q.limit ?? 12) < ALL, ALL = 500;
/** The question to send, and what was added to it. */
export function withRecords(q, has = () => true) {
  if (!["value", "breakdown", "series"].includes(q.kind)) return { q, added: [] };
  if (lowest(q)) q = { ...q, limit: ALL };
  const own = of(q), need = own.some((k) => SHARES.has(k)) ? ["records"] : [];
  for (const k of own) { const n = CYCLE.exec(k)?.[1]; if (n) need.push("treated_cycle_" + n); }
  if (own.includes("achievement_change")) for (const n of [1, 2, 3]) need.push("treated_cycle_" + n);
  const added = [...new Set(need)].filter((k) => !own.includes(k) && has(k));
  return added.length && own.length + added.length <= MOST ? { q: { ...q, measures: [...(q.measures ?? []), ...added] }, added } : { q, added: [] };
}
/** The answer to the question as it was asked: shares without records are empty, and what was added is gone. */
export function withoutZeros(q, added, r) {
  if (!r?.ok || !Array.isArray(r.data?.rows)) return r;
  const own = of(q);
  if (!own.some((k) => SHARES.has(k) || CYCLE.test(k) || BETWEEN(k))) return r;
  const rows = r.data.rows.map((row) => {
    const at = (k) => k === q.measure ? row.value : row.values?.[k], known = (k) => own.includes(k) || added.includes(k), silent = (k) => known(k) && (k === "records" ? !at(k) : /* 0 = records, but nobody treated: a real 0% */ at(k) == null);
    const empty = (k) => at(k) === 0 && (SHARES.has(k) ? silent("records") : CYCLE.test(k) && silent("treated_cycle_" + CYCLE.exec(k)[1])) || (k === "achievement_change" && typeof at(k) === "number" && [1, 3].some((n) => silent("treated_cycle_" + n)));
    const values = row.values && Object.fromEntries(Object.entries(row.values).filter(([k]) => !added.includes(k)).map(([k, v]) => [k, empty(k) ? null : v])), out = { ...row, ...(values && Object.keys(values).length ? { values } : { values: undefined }) };
    // Why a figure is empty: nothing was recorded, or there is no target to measure it by.
    const why = (k) => { if (at(k) != null && !empty(k)) return null; if (LOSS.test(k) || k === "full_course_rate") return "records"; const by = SHARES.has(k) ? ["records"] : CYCLE.test(k) ? ["treated_cycle_" + CYCLE.exec(k)[1]] : k === "achievement_change" ? ["treated_cycle_1", "treated_cycle_3"] : null; return !by || !by.every(known) ? null : by.some(silent) ? "records" : "target"; };
    const blank = Object.fromEntries(own.map((k) => [k, why(k)]).filter(([, x]) => x)); if (Object.keys(blank).length) out.blank = blank;
    if (empty(q.measure)) { out.value = null; if (out.compare) out.compare = { ...out.compare, delta: null }; }
    return out;
  });
  let list = rows, silent;
  if (lowest(q)) {
    const at = q.limit ?? 12, key = CYCLE.test(q.measure) ? ["treated_cycle_" + CYCLE.exec(q.measure)[1]] : q.measure === "achievement_change" ? ["treated_cycle_1", "treated_cycle_3"] : ["records"], was = r.data.rows;
    const none = (row, i) => row.value == null && (LOSS.test(q.measure) || key.some((k) => (own.includes(k) || added.includes(k)) && (k === "records" ? !(k in (was[i].values ?? {}) ? was[i].values[k] : null) : was[i].values?.[k] == null))), tagged = rows.map((row, i) => ({ row, none: none(row, i) }));
    const sorted = [...tagged.filter((x) => x.row.value != null), ...tagged.filter((x) => x.row.value == null)];
    list = sorted.slice(0, at).map((x) => x.row); const names = sorted.slice(at).filter((x) => x.none && x.row.group != null).map((x) => x.row.group); if (names.length) silent = names;
  }
  return { ...r, data: { ...r.data, rows: list, ...(silent ? { silent } : {}), ...(r.data.measures ? { measures: r.data.measures.filter((m) => !added.includes(m.key)) } : {}) } };
}
