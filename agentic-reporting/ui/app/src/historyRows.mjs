// One list of what happened to a report: the sharing service's history, with the kept versions in it, newest first.
/**
 * A version belongs to the line that made it. One without such a line (somebody who may only read the report gets no history, and a long one is cut) still has its own.
 */
export function historyRows(entries, versions) {
  const left = new Map(versions.map((v) => [v.n, v]));
  const rows = entries.map((e, i) => { const v = e.version === null ? undefined : left.get(e.version); if (v) left.delete(v.n); return { key: `e${i}`, at: e.at, who: e.by.line, plain: e.plain, note: v?.note ?? "", version: v ?? null }; });
  for (const v of left.values()) rows.push({ key: `v${v.n}`, at: v.at, who: "", plain: `Version ${v.n}`, note: v.note, version: v });
  return rows.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}
