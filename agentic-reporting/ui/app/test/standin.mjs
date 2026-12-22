// The data service as it will be after the switch, for tests: no demo people, and an account for v1 that reads descriptions and names only.
// A signed-in person's questions go through to the real service untouched. PORT, DATA (where the figures come from), KEY (v1's public key, as a file).
import http from "node:http"; import { readFileSync } from "node:fs"; import { createPublicKey, verify } from "node:crypto";
const DATA = process.env.DATA ?? process.env.DATA_URL ?? "http://127.0.0.1:8535", KEY = createPublicKey({ key: JSON.parse(readFileSync(process.env.KEY, "utf8")), format: "jwk" });
export const seen = { demo: 0, words: 0, places: 0, refused: [], policy: "p1", lists: true, demoPaths: [] };
const demo = { "x-demo-role": "national", "x-demo-person": "national", "content-type": "application/json" }, NOW = "2026-09-01T00:00:00Z"; // only this stand-in uses it, to work out the list the real service will make itself
const ask = async (queries) => { const out = {}, all = Object.entries(queries); for (let i = 0; i < all.length; i += 20) Object.assign(out, (await (await fetch(DATA + "/api/campaign/query", { method: "POST", headers: demo, body: JSON.stringify({ now: NOW, queries: Object.fromEntries(all.slice(i, i + 20)) }) })).json()).results); return out; };
const rows = (r) => (r?.ok ? r.data.rows.filter((x) => x.count > 0) : []);
let made; const lists = () => (made ??= (async () => {
  const c = (await (await fetch(DATA + "/api/campaign", { headers: { ...demo, "x-demo-role": "analyst", "x-demo-person": "analyst" } })).json()).catalogue;
  const by = (dimension, by, measure = "tasks", limit = 500) => ({ kind: "breakdown", dimension, measure, limit, ...(by ? { by } : {}) }), base = await ask({ day: { kind: "series", measure: "tasks", grain: "day", by: "campaign" }, cycle: by("campaign", "cycle"), type: by("campaign", "campaign_type"), state: by("state", "campaign"), lga: by("lga", "campaign"), up: by("lga", "state") });
  const each = await ask(Object.fromEntries(c.measures.map((m) => [m.key, by("campaign", null, m.key)]))), alone = await ask(Object.fromEntries(c.measures.filter((m) => !each[m.key]?.ok).map((m) => [m.key, { kind: "value", measure: m.key }])));
  const OPEN = ["day_status", "product", "performance_status", "doses", "treated_in_cycle_1", "treated_in_cycle_2", "treated_in_cycle_3", "visited", "gender", "visit_gender", "age_band", "household_type"], dims = c.dimensions.filter((d) => OPEN.includes(d.key)), val = {}; for (const d of dims) for (const m of c.measures.filter((m) => m.nature === "adds").map((m) => m.key)) { const r = (await ask({ x: by(d.key, null, m) })).x; if (r?.ok) { val[d.key] = r.data.rows.map((x) => x.group).filter((v) => v && !/^\(/.test(v)); break; } }
  const names = [...new Set(rows(base.type).map((r) => r.group))], up = new Map(rows(base.up).map((r) => [r.group, r.series])), days = rows(base.day), dayOf = (l) => l.map((r) => r.group.slice(0, 10)).sort(), all = dayOf(days);
  return { tenant: "HCMDEMO", dataVersion: "d1", firstDay: all[0], lastDay: all.at(-1), leftOut: [], values: val, measures: Object.fromEntries(c.measures.map((m) => [m.key, each[m.key]?.ok ? rows(each[m.key]).filter((r) => r.value).map((r) => r.group) : rows(alone[m.key]).length ? [] : null]).filter(([k, v]) => v)),
    campaigns: names.map((name) => { const d = dayOf(days.filter((r) => r.series === name)); return { name, type: rows(base.type).find((r) => r.group === name).series, firstDay: d[0], lastDay: d.at(-1), cycles: rows(base.cycle).filter((r) => r.group === name).map((r) => r.series).sort(), places: [...rows(base.state).filter((r) => r.series === name).map((r) => r.group), ...rows(base.lga).filter((r) => r.series === name).map((r) => `${up.get(r.group)}/${r.group}`)] }; }) };
})());
const words = (t) => { const [h, b, s] = t.split("."), H = JSON.parse(Buffer.from(h, "base64url")), c = JSON.parse(Buffer.from(b, "base64url")), now = Date.now() / 1000; return H.kid === "v1-2" && H.typ === "service+jwt" && c.sub === "service:v1-words" && c.iss === "app" && c.aud === "campaign-data" && c.exp - c.iat <= 120 && c.exp > now && verify(null, Buffer.from(`${h}.${b}`), KEY, Buffer.from(s, "base64url")); };
const kidOf = (t) => JSON.parse(Buffer.from(t.split(".")[0], "base64url")).kid;
export const start = (port) => new Promise((ok) => { const h = http.createServer(async (req, res) => {
  const say = (s, d) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(d)); }, u = new URL(req.url, "http://x"), a = req.headers.authorization ?? "";
  try {
    if (Object.keys(req.headers).some((k) => k.startsWith("x-demo-"))) { seen.demo++; seen.demoPaths.push(u.pathname); return say(401, { code: "NO_PERSON" }); }
    if (a.startsWith("Service ") && kidOf(a.slice(8)) === "v1-2") {
      if (!words(a.slice(8))) return say(401, { code: "BAD_TICKET" }); seen.words++;
      if (req.method === "GET" && u.pathname === "/api/campaign" && !u.search) { const d = await (await fetch(DATA + u.pathname, { headers: { ...demo, "x-demo-role": "analyst", "x-demo-person": "analyst" } })).json(); return say(200, { catalogue: d.catalogue }); }
      if (req.method === "GET" && u.pathname === "/api/campaign/explain" && [...u.searchParams.keys()].join() === "q") { const d = await (await fetch(DATA + req.url, { headers: { ...demo, "x-demo-role": "analyst", "x-demo-person": "analyst" } })).json(); return say(200, { ok: d.ok, code: d.ok ? null : d.code }); }
      if (req.method === "GET" && u.pathname === "/api/campaign/lists" && !u.search) return seen.lists ? say(200, { ...await lists(), policyVersion: seen.policy }) : say(503, { code: "BUSY" });
      seen.refused.push(req.method + " " + req.url); return say(403, { code: "WORDS_ONLY" });
    }
    if (!a) return u.pathname === "/healthz" ? say(200, { ok: true }) : say(401, { code: "NO_PERSON" });
    if (a.startsWith("Service ")) seen.places++;
    const b = []; for await (const x of req) b.push(x); const r = await fetch(DATA + req.url, { method: req.method, headers: Object.fromEntries(["authorization", "content-type", "accept", "x-app"].filter((k) => req.headers[k]).map((k) => [k, req.headers[k]])), body: b.length ? Buffer.concat(b) : undefined });
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" }); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { say(502, { code: "DOWN", error: e.message }); }
}); h.listen(port, "127.0.0.1", () => ok(h)); });
