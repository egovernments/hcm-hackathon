// Builds the one table partners get: totals per campaign, cycle and LGA. A count that is under 10 anywhere in a state is
// left out for that state. If it could then be worked out by subtraction, a second one is left out too. `solvable` looks for such blanks: it treats every
// sum a reader could know as an equation, and lists the blanks those equations give away.
export const LEAST_FACILITIES = 2;
/** Coverage counts only facilities with a target. "treated" less this is what the others did, which may be one facility. */
export const COVERS = { cov_records: "records", cov_treated: "treated", cov_households: "households_visited", cov_people: "people_covered", cov_nets: "nets" };
export async function partnerRows(P, tenant, rowsValue, under, all, from = null) {
  const t = P.data.partner_table;
  const raw = await all(`SELECT ${t.by.join(", ")}, ${t.counts.map((c) => `CAST(sum(coalesce(${c}, 0)) AS DOUBLE) AS ${c}, CAST(count(DISTINCT CASE WHEN ${c} > 0 THEN facility END) AS DOUBLE) AS n_${c}`).join(", ")}${gaps(t).map((g) => `, CAST(count(DISTINCT CASE WHEN ${g.all} > ${g.less.join(" - ")} THEN facility END) AS DOUBLE) AS n_${g.key}`).join("")} FROM ${from ?? t.from} WHERE tenantid = '${rowsValue}' AND state IS NOT NULL AND lga IS NOT NULL GROUP BY ${t.by.join(", ")} ORDER BY ${t.by.join(", ")}`);
  const G = gaps(t), whole = (r) => ({ ...r, ...Object.fromEntries(t.counts.flatMap((c) => [[c, Math.round(Number(r[c]))], [`n_${c}`, Number(r[`n_${c}`])]])) });
  return suppress(raw.map(whole).map((r) => ({ ...r, ...Object.fromEntries(G.flatMap((g) => [[g.key, r[g.all] - g.less.map((c) => r[c]).reduce((a, x) => a - x)], [`n_${g.key}`, Number(r[`n_${g.key}`])]])) })), t, under);
}
export const gaps = (t) => Object.entries(COVERS).filter(([c, a]) => t.counts.includes(c) && t.counts.includes(a)).map(([cov, all]) => ({ key: `gap_${cov}`, cov, all, less: [cov] }))
  // Two coverage counts give a third by subtraction: records less treated is "not treated" where there is a target. The plain "not treated" beside it would give the rest away.
  .concat(["not_treated", "cov_records", "cov_treated"].every((c) => t.counts.includes(c)) ? [{ key: "gap_not_treated", cov: null, all: "not_treated", less: ["cov_records", "cov_treated"] }] : []);

/** Every sum a reader could know: totals inside a row, each state's total per cycle, each LGA's total over the cycles. */
function sums(rows, t) {
  const out = [], groups = (keys) => Object.values(Object.groupBy(rows.map((r, i) => [i, r]), ([, r]) => keys.map((k) => r[k]).join("|"))).map((g) => g.map(([i]) => i));
  rows.forEach((r, i) => { for (const [total, parts] of Object.entries(t.adds_up)) if (parts.reduce((a, c) => a + r[c], 0) === r[total]) out.push([[i, total], ...parts.map((c) => [i, c])]); });
  rows.forEach((r, i) => { for (const g of gaps(t)) out.push([[i, g.all, -1], ...g.less.map((c, n) => [i, c, n ? -1 : 1]), [i, g.key, 1]]); });
  for (const keys of [["campaign", "cycle", "state"], ["campaign", "state", "lga"]]) for (const g of groups(keys)) if (g.length > 1) for (const c of [...t.counts, ...gaps(t).map((x) => x.key)]) out.push(g.map((i) => [i, c]));
  return out;
}
const id = ([i, c]) => `${i}|${c}`;

/** Which blanks can be worked out? Solves the sums as equations and returns every unknown they pin down. */
export function solvable(rows, hidden, t) {
  const found = new Set();
  // Whole-number elimination on small sparse rows: the first member of each sum may have the other sign, which matters only for a row total.
  const signed = sums(rows, t).map((s) => { const total = s.length > 1 && s[0][1] !== s[1][1]; return new Map(s.map((x, n) => [id(x), x[2] ?? (total && n === 0 ? -1 : 1)]).filter(([k]) => hidden.has(k))); }).filter((m) => m.size);
  const pivots = new Map();
  for (const row of signed) {
    for (const [k, p] of pivots) if (row.has(k)) { const f = row.get(k); for (const [j, v] of p) { const n = (row.get(j) ?? 0) - f * v; Math.abs(n) < 1e-9 ? row.delete(j) : row.set(j, n); } }
    const first = row.entries().next().value;
    if (!first) continue;
    for (const [j, v] of row) row.set(j, v / first[1]);
    for (const p of pivots.values()) if (p.has(first[0])) { const f = p.get(first[0]); for (const [j, v] of row) { const n = (p.get(j) ?? 0) - f * v; Math.abs(n) < 1e-9 ? p.delete(j) : p.set(j, n); } }
    pivots.set(first[0], row);
  }
  for (const [k, p] of pivots) if (p.size === 1) found.add(k);
  return [...found];
}

/**
 * Blanks are made per state and campaign, a whole column at a time, as the share service does: if deaths are under 10 in any
 * LGA or cycle, deaths are left out for that state's table. Single blanks don't work here: the reasons add up to "not
 * treated", so one leads to the next until nearly every number has gone.
 */
function suppress(rows, t, under) {
  const hidden = new Set(), block = (r) => `${r.campaign}|${r.state}`, reasons = t.adds_up.not_treated ?? [];
  const members = Object.values(Object.groupBy(rows.map((r, i) => [i, r]), ([, r]) => block(r))).map((g) => g.map(([i]) => i));
  let small = 0;
  // Too small: a count under the limit, or a total that rests on one facility.
  const G = gaps(t), every = [...t.counts, ...G.map((g) => g.key)], thin = (r, c) => r[c] > 0 && (r[c] < under || r[`n_${c}`] < LEAST_FACILITIES);
  const columns = members.map((g) => new Set(every.filter((c) => { const n = g.filter((i) => thin(rows[i], c)).length; small += n; return n; })));
  const draw = () => { hidden.clear(); members.forEach((g, n) => g.forEach((i) => columns[n].forEach((c) => hidden.add(`${i}|${c}`)))); };
  draw();
  for (let open; (open = solvable(rows, hidden, t)).length;) {
    const n = members.findIndex((g) => open.some((k) => g.includes(Number(k.split("|")[0])))), total = (c) => members[n].reduce((a, i) => a + rows[i][c], 0);
    // Coverage is kept, so a partner and a state officer quote the same figure. What would give the one facility away is the plain count beside it: that goes.
    const mine = new Set(open.filter((k) => members[n].includes(Number(k.split("|")[0]))).map((k) => k.slice(k.indexOf("|") + 1))), add = (c) => { columns[n].add(c); draw(); };
    const all = G.find((g) => mine.has(g.key) && !columns[n].has(g.all)); if (all) { add(all.all); continue; }
    // A hidden total that its own parts still add up to: one part goes, the smaller.
    const parts = mine.has("treated") ? (t.adds_up.treated ?? []).filter((c) => total(c) > 0).sort((a, b) => total(a) - total(b)) : []; if (parts.length && !parts.some((c) => columns[n].has(c))) { add(parts[0]); continue; }
    const cov = G.find((g) => g.cov && mine.has(g.all) && !columns[n].has(g.cov)); if (cov) { add(cov.cov); continue; }
    const next = [...reasons, ...t.counts].filter((c) => !columns[n].has(c)).sort((a, b) => (reasons.includes(b) - reasons.includes(a)) || total(a) - total(b)).find((c) => total(c) > 0);
    if (!next) break;
    columns[n].add(next); draw();
  }
  // "Not treated" is hidden, but its reasons add up to it. If only a small reason is hidden, the sum is known to within a few: one of real size goes too.
  members.forEach((g, n) => { const total = (c) => g.reduce((a, i) => a + rows[i][c], 0); if (columns[n].has("not_treated") && !reasons.some((c) => columns[n].has(c) && total(c) >= 5 * under)) { const more = reasons.filter((c) => !columns[n].has(c) && total(c) >= 5 * under).sort((a, b) => total(a) - total(b))[0]; if (more) columns[n].add(more); } });
  draw();
  const left = solvable(rows, hidden, t);
  if (left.length) throw new Error(`the partner table would still give away ${left.length} hidden numbers, so it was not made`);
  return {
    rows: rows.map((r, i) => ({ ...Object.fromEntries(t.by.map((k) => [k, r[k]])), ...Object.fromEntries(t.counts.map((c) => [c, hidden.has(`${i}|${c}`) ? null : r[c]])), hidden: t.counts.filter((c) => hidden.has(`${i}|${c}`)) })),
    truth: rows, hidden, small,
  };
}
