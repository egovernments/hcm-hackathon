// What exists, for v1's own account: names only, never a count or a figure. It asks the data servers behind the rules, so it can name nothing the rules hide.
import { resolve, roleRules } from "../lib/policy.mjs";
import { openData } from "../lib/source.mjs";
const MOST = 200, NOT_VALUES = new Set(["campaign_and_time", "places"]), NAMES = new Set(["campaign_day", "project", "project_boundary", "visit_id", "registered"]); // days, places by another name, and ids
/** Splits whose values are for everybody: every role with figures may use them, partners too. */
export function openSplits(P, tenant) {
  const roles = Object.keys(P.data.roles).map((r) => roleRules(P, tenant, r)).filter((r) => r.version !== "none");
  return Object.keys(roles[0].splits).filter((k) => !NOT_VALUES.has(roles[0].splits[k].group) && !NAMES.has(k) && roles.every((r) => r.splits[k]?.how === "shown"));
}
/** The account's own claims: a national and an analyst of the tenant, without a name of a person. */
export const claimsFor = (tenant, role, area = "*") => ({ tenant, preferred_username: "service.v1-words", realm_access: { roles: [role] }, areas: [area], campaigns: ["*"] });
/** `asks(claims, queries)` puts questions to the data servers as those claims; `catalogue(claims)` reads the description. */
export async function makeLists({ P, tenant, file, dataVersion, asks, catalogue }) {
  const T = P.data.tenants[tenant], d = await openData(file, { memory_limit: "300MB", threads: "2" }), text = (x) => String(x).replaceAll("'", "''"); let rows, where;
  const w = resolve(P, claimsFor(tenant, "national")); if (!w.ok) throw new Error(`no campaign is open: ${w.text}`); // a campaign that has ended is left out, as for everybody
  const open = w.campaigns.map((c) => `'${text(c)}'`).join(",");
  try {
    const from = `FROM fact_performance WHERE tenantid = '${text(T.rows)}' AND campaign IN (${open}) AND records > 0`;
    rows = await d.all(`SELECT campaign, any_value(campaign_type) AS type, CAST(min(date) AS VARCHAR) AS a, CAST(max(date) AS VARCHAR) AS b, list(DISTINCT cycle ORDER BY cycle) FILTER (cycle IS NOT NULL) AS cycles ${from} GROUP BY campaign ORDER BY campaign`);
    where = await d.all(`SELECT DISTINCT campaign, state, lga ${from} AND state IS NOT NULL ORDER BY 1, 2, 3`);
  } finally { d.close(); }
  const campaigns = rows.map((r) => ({ name: r.campaign, type: r.type, firstDay: r.a.slice(0, 10), lastDay: r.b.slice(0, 10), cycles: r.cycles ?? [], places: [...new Set(where.filter((x) => x.campaign === r.campaign).flatMap((x) => [x.state, ...(x.lga ? [`${x.state}/${x.lga}`] : [])]))].sort() }));
  const states = [...new Set(where.map((x) => x.state))], many = async (claims, qs) => { const out = {}, l = Object.entries(qs); for (let i = 0; i < l.length; i += 20) Object.assign(out, await asks(claims, Object.fromEntries(l.slice(i, i + 20)))); return out; };
  // Measures: named with a campaign when the answer is there and isn't 0. National first; what national may not see, the analyst is asked for, state by state.
  const measures = {}, left = async (role, areas) => { const c = await catalogue(claimsFor(tenant, role, areas[0])), keys = c.measures.map((m) => m.key).filter((k) => !measures[k]); for (const k of keys) measures[k] = new Set();
    for (const area of areas) { const got = await many(claimsFor(tenant, role, area), Object.fromEntries(keys.map((k) => [k, { kind: "breakdown", dimension: "campaign", measure: k, limit: 50 }]))); for (const k of keys) for (const x of got[k]?.ok ? got[k].data.rows : []) if (typeof x.value === "number" && x.value !== 0 && campaigns.some((y) => y.name === x.group)) measures[k].add(x.group); } return c; };
  const seen = await left("national", ["*"]); await left("analyst", states);
  const values = {}, leftOut = {}, dims = new Map(seen.dimensions.map((x) => [x.key, x])), first = (x) => seen.measures.find((m) => m.entity === x.entity && m.nature === "adds") ?? seen.measures.find((m) => (m.entity === x.entity || x.alsoOn?.includes(m.entity)) && m.nature === "adds");
  const want = openSplits(P, tenant).filter((k) => dims.has(k)), q = {}; for (const k of want) { const m = first(dims.get(k)); if (m) q[k] = { kind: "breakdown", dimension: k, measure: m.key, limit: MOST + 1 }; else leftOut[k] = "no measure goes with it"; }
  const got = await many(claimsFor(tenant, "national"), q);
  for (const k of Object.keys(q)) { const r = got[k]; if (!r?.ok) { leftOut[k] = "it can't be listed"; continue; } const l = [...new Set(r.data.rows.map((x) => x.group).filter((x) => x !== null && x !== ""))].map(String); if (l.length > MOST) leftOut[k] = `more than ${MOST}`; else values[k] = l.sort(); }
  const days = campaigns.flatMap((c) => [c.firstDay, c.lastDay]).sort();
  return { tenant, policyVersion: P.id, dataVersion, firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null, campaigns, values, leftOut, measures: Object.fromEntries(Object.entries(measures).map(([k, s]) => [k, [...s].sort()])) };
}
