// Every measure the protected data service (8535) gives, against ClickHouse: in total, and for each campaign and state.   node test/same-as-8535.mjs
// National asks first; what national doesn't get (one row per distributor) is asked as the analyst of Zemebodor, for Zemebodor.
import { readFileSync } from "node:fs"; import { join } from "node:path"; import { rows as ch } from "../ch.mjs"; import { token } from "../../access/matrix/tokens.mjs"; import yaml from "../../access/node_modules/yaml/dist/index.js";
const U = `${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/api/campaign`, pack = yaml.parse(readFileSync(join(import.meta.dirname, "../../../app/packs/campaign/pack.yaml"), "utf8")), M = Object.fromEntries(pack.measures.map((m) => [m.key, m])), src = (m) => pack.entities[m.entity].source;
const cols = {}; for (const [t, c] of (await ch("SELECT table, name FROM system.columns WHERE database = 'campaign'")).data) (cols[t] ??= new Set()).add(c);
const agg = { count: () => "count()", sum: (x) => `sum(${x})`, avg: (x) => `avg(${x})`, max: (x) => `max(${x})`, min: (x) => `min(${x})`, count_distinct: (x) => `uniqExact(${x})`, median: (x) => `quantileExactInclusive(0.5)(${x})`, p90: (x) => `quantileExactInclusive(0.9)(${x})` };
const known = new Map();
async function mine(key, at) { // a stored measure, or a derived one worked out from its parts
  const id = key + JSON.stringify(at); if (known.has(id)) return known.get(id); const m = M[key]; let v;
  if (m.derived) { const parts = {}; for (const w of new Set(m.derived.match(/[a-z_][a-z0-9_]*/g))) parts[w] = await mine(w, at); const vals = Object.values(parts);
    v = vals.some((x) => x === null || x === undefined) ? null : Number(new Function(...Object.keys(parts), `return ${m.derived}`)(...vals)); if (!Number.isFinite(v)) v = null; }
  else { const t = src(m), x = m.field ?? m.sql ?? "1", w = [m.where ?? m.filter, "tenantid = 'ng.state'", at.campaign && `${cols[t].has("campaign") ? "campaign" : "past_campaign"} = '${at.campaign}'`, at.state && `state = '${at.state}'`].filter(Boolean).map((z) => `(${z})`).join(" AND ");
    const sql = m.per ? `SELECT ${agg[m.agg]("one")} FROM (SELECT ${m.per.key} AS k, ${agg[m.per.agg](m.per.field)} AS one FROM campaign.${t} WHERE ${w} GROUP BY ${m.per.key})` : `SELECT ${agg[m.agg](x)}, count() FROM campaign.${t} WHERE ${w}`;
    const [a, n] = (await ch(sql)).data[0]; v = a === null || (n === 0 && m.agg !== "count" && m.agg !== "count_distinct") ? null : Number(a); }
  known.set(id, v); return v;
}
const head = async (u) => ({ authorization: `Bearer ${await token("HCMDEMO", u)}`, "content-type": "application/json", "x-app": "warehouse-check" });
const places = (await ch("SELECT DISTINCT campaign, state FROM campaign.fact_performance WHERE tenantid = 'ng.state' UNION DISTINCT SELECT DISTINCT past_campaign, state FROM campaign.fact_past_day")).data.map(([campaign, state]) => ({ campaign, state }));
const done = new Set(); let figures = 0, exact = 0, worst = 0; const wrong = [], refused = {}, absent = new Set(); // absent: uses a column the warehouse leaves out (personal details)
for (const [who, spots] of [["national", [{}, ...places]], ["analyst", places.filter((p) => p.state === "Zemebodor")]]) {
  const H = await head(who), given = (await (await fetch(U, { headers: H })).json()).catalogue.measures.map((m) => m.key).filter((k) => !done.has(k));
  const jobs = given.flatMap((k) => spots.filter((s) => !s.campaign || (src(M[k].derived ? M[M[k].derived.match(/[a-z_][a-z0-9_]*/)[0]] : M[k]) === "fact_past_day") === /2025/.test(s.campaign)).map((s) => [k, s]));
  for (let i = 0; i < jobs.length; i += 10) {
    const part = jobs.slice(i, i + 10), queries = Object.fromEntries(part.map(([k, s], n) => [`q${n}`, { kind: "value", measure: k, ...(s.campaign ? { filters: [{ dimension: /2025/.test(s.campaign) ? "past_campaign" : "campaign", op: "eq", value: s.campaign }, { dimension: "state", op: "eq", value: s.state }] } : {}) }]));
    const r = await fetch(`${U}/query`, { method: "POST", headers: H, body: JSON.stringify({ now: "2026-09-01T00:00:00Z", queries }) }), j = await r.json(); if (!r.ok) { wrong.push(`${r.status} ${JSON.stringify(j).slice(0, 200)}`); continue; }
    for (const [n, [k, s]] of part.entries()) { const a = j.results[`q${n}`];
      if (!a.ok) { (refused[a.code ?? a.error] ??= new Set()).add(k); continue; }
      if (!Array.isArray(a.data?.rows) || a.data.rows.length > 1) { wrong.push(`${k}: answer not understood`); continue; } const theirs = a.data.rows[0]?.value ?? null, own = await mine(k, s).catch((e) => { if (e.code !== 47) throw e; absent.add(k); }); if (own === undefined) continue; figures++; done.add(k);
      if (theirs === own) { exact++; continue; } const off = theirs === null || own === null ? Infinity : Math.abs(theirs - own) / Math.max(1, Math.abs(own)); if (off < 1e-9) worst = Math.max(worst, off); else wrong.push(`${k} ${JSON.stringify(s)} as ${who}: 8535 ${theirs}, ClickHouse ${own}`);
      if (process.env.SHOW && figures < 4) console.log(JSON.stringify(a).slice(0, 300)); }
  }
}
console.log(`${done.size} of ${pack.measures.length} measures, ${figures} figures: ${exact} identical, ${figures - exact - wrong.length} within ${worst.toExponential(1)}, ${wrong.length} different`);
for (const [c, s] of Object.entries(refused)) console.log(`not given (${c}): ${[...s].join(", ")}`); if (absent.size) console.log(`uses a column the warehouse doesn't hold: ${[...absent].join(", ")}`); const never = pack.measures.map((m) => m.key).filter((k) => !done.has(k)); if (never.length) console.log(`not compared: ${never.join(", ")}`);
for (const w of wrong.slice(0, 40)) console.log("DIFFERENT " + w); process.exit(wrong.length ? 1 : 0);
