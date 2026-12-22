// node data-service/coverage.mjs [address]     Is coverage there for each role, and does it say where there is no target?
const at = process.argv[2] ?? process.env.DATA_URL ?? "http://127.0.0.1:8535", { token } = await import("../matrix/tokens.mjs"); let bad = 0;
const pct = (x) => x.ok ? (x.data.rows[0]?.value === null || x.data.rows[0] === undefined ? "empty" : `${(x.data.rows[0].value * 100).toFixed(1)}%`) : `refused ${x.code}`, num = (x) => x.ok ? x.data.rows[0]?.value ?? "empty" : "refused";
for (const [t, u] of [["HCMDEMO", "national"], ["HCMDEMO", "state"], ["HCMDEMO", "state-2"], ["HCMDEMO", "district"], ["HCMDEMO", "supervisor"], ["HCMDEMO", "analyst"], ["HCMDEMO", "partner"]]) {
  const h = { authorization: `Bearer ${await token(t, u)}`, "content-type": "application/json" }, f = (c) => [{ dimension: "campaign", op: "eq", value: c }], v = (measure, c) => ({ kind: "value", measure, filters: f(c) }), S = "SMC 2026", B = "Bed nets 2026";
  const r = await (await fetch(`${at}/api/campaign/query`, { method: "POST", headers: h, body: JSON.stringify({ queries: { ach: v("target_achievement", S), pop: v("population_coverage", S), net: v("net_coverage", B), no: v("treated_without_target", S), day: { kind: "breakdown", dimension: "lga", measure: "target_achievement", filters: f(S), limit: 50 } } }) })).json(), q = r.results; if (!q) { console.log(u, JSON.stringify(r)); bad++; continue; }
  const has = u === "state-2" ? q.net : q.ach; if (!has.ok || !(has.data.rows[0]?.value > 0)) bad++; if ((q.no.ok) !== (u !== "partner")) bad++;
  console.log(`${u.padEnd(11)} target achievement ${pct(q.ach)}, population coverage ${pct(q.pop)}, bed-net coverage ${pct(q.net)}, by LGA ${q.day.ok ? `${q.day.data.rows.filter((x) => x.value !== null).length} LGAs` : "refused"}, treated without a target ${num(q.no)}`);
}
console.log(bad ? `${bad} wrong` : "Coverage is there for everyone."); process.exit(bad ? 1 : 0);
