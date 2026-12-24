// The data service takes at most eleven measures beside the first one. A longer question goes out as several over the same rows, and the answers are put together by
// their rows, as the file service does (services/export/exporter/lens.py, split and join).
export const MEASURES = 11;
const row = (r) => JSON.stringify([r.group ?? null, r.series ?? null, r.time ?? null]);

/** { name: question } with no question too long, and `whole(answers)`, which gives the answers back under the names that were asked. */
export function split(queries) {
  const sent = {}, parts = new Map();
  for (const [k, q] of Object.entries(queries)) {
    const m = q?.measures ?? []; if (m.length <= MEASURES) { sent[k] = q; continue; }
    parts.set(k, Array.from({ length: Math.ceil(m.length / MEASURES) }, (_, i) => { const name = i ? `${k} part ${i + 1}` : k; sent[name] = { ...q, measures: m.slice(i * MEASURES, (i + 1) * MEASURES) }; return name; }));
  }
  return { sent, whole(out) { const all = { ...out }; for (const [k, names] of parts) { all[k] = join(names.map((n) => out[n])); for (const n of names.slice(1)) delete all[n]; } return all; } };
}
/** One answer out of several. Without all of them, or with other rows in one, there is none: half a table would look like a whole one. */
export function join(l) {
  const bad = l.find((a) => !a?.ok); if (bad !== undefined || l.includes(undefined)) return bad;
  const more = l.slice(1).map((a) => new Map(a.data.rows.map((r) => [row(r), r.values ?? {}])));
  if (l[0].data.rows.some((r) => more.some((m) => !m.has(row(r))))) return { ok: false, kind: "failed", error: "the data changed while it was being read" };
  return { ...l[0], data: { ...l[0].data, rows: l[0].data.rows.map((r) => ({ ...r, values: Object.assign({}, r.values, ...more.map((m) => m.get(row(r)))) })) } };
}
