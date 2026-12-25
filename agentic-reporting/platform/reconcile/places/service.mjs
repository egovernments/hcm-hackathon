// The data service (8535): the answer every other place is held against.
import { LEVELS, span, where } from "../lib/list.mjs";

export const DATA = process.env.RECONCILE_DATA ?? process.env.DATA_URL ?? "http://127.0.0.1:8535";
export const HEADERS = { "content-type": "application/json", "x-demo-role": "national", "x-demo-person": "national", "x-app": "reconcile" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function ask(queries, base = DATA) {
  const keys = Object.keys(queries), out = {};
  for (let i = 0; i < keys.length; i += 10) { // a few at a time and one after the other, so that people reading meanwhile don't notice
    const body = JSON.stringify({ now: "2026-09-01T00:00:00Z", queries: Object.fromEntries(keys.slice(i, i + 10).map((k, j) => [`q${j}`, queries[k]])) });
    for (let n = 0; ; n++) {
      const r = await fetch(`${base}/api/campaign/query`, { method: "POST", headers: HEADERS, body, signal: AbortSignal.timeout(60_000) });
      if (r.ok) { const { results } = await r.json(); keys.slice(i, i + 10).forEach((k, j) => { out[k] = results[`q${j}`]; }); break; }
      const why = (await r.text()).slice(0, 160); if (![429, 503].includes(r.status) || n > 8) throw new Error(`the data service answered ${r.status}: ${why}`);
      await wait(1500 * (n + 1));
    }
  }
  return out;
}
export const filters = (s) => where(s).map(([dimension, value]) => ({ dimension, op: "eq", value }));
export const time = (s) => { const t = span(s); return t ? { time: { from: `${t.from}T00:00:00Z`, to: `${t.to}T00:00:00Z` } } : {}; };

/** Every measure for every scope. What the service refuses, such as a day where a measure has none, is counted and named. */
export async function service(scopes, measures) {
  const queries = {}; for (const s of scopes) for (const m of measures) queries[`${s.id}|${m}`] = { kind: "value", measure: m, filters: filters(s), ...time(s) };
  const got = await ask(queries), figures = new Map(), refused = new Map();
  for (const [k, a] of Object.entries(got)) { if (a?.ok) figures.set(k, { value: a.data.rows[0]?.value ?? null }); else refused.set(k, a?.error ?? "no answer"); }
  return { figures, refused };
}
export async function about() {
  const h = await (await fetch(`${DATA}/healthz`)).json(), v = await ask({ v: { kind: "breakdown", dimension: "data_version", measure: "records", limit: 5 } });
  return { rules: h.policy, version: v.v.data?.rows?.map((r) => r.group).join(", "), loaded: h.dataFrom };
}
export { LEVELS };
