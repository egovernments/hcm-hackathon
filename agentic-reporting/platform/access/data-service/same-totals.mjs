// Does a data service say what the DuckDB file says? Every sum and count that is a plain column, by campaign and district, as national.
//   node same-totals.mjs ADDRESS FILE.duckdb     (reads a private copy of the file)
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
const [at, file] = process.argv.slice(2), { DuckDBInstance } = createRequire(new URL("../package.json", import.meta.url))("@duckdb/node-api"), dir = mkdtempSync(join(tmpdir(), "same-totals-"));
const pack = parse(readFileSync(join(import.meta.dirname, "../../../app/packs/campaign/pack.yaml"), "utf8")), H = { "x-demo-role": "national", "x-demo-person": "national", "content-type": "application/json", "x-app": "release check" };
const get = async (path, body) => { const r = await fetch(at + path, { method: body ? "POST" : "GET", headers: H, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
try {
  copyFileSync(file, join(dir, "d.duckdb")); const db = await DuckDBInstance.create(join(dir, "d.duckdb"), { access_mode: "READ_ONLY", memory_limit: "700MB", threads: "2" }), c = await db.connect(), all = async (q) => (await c.runAndReadAll(q)).getRowObjectsJson();
  const has = Map.groupBy(await all("SELECT table_name AS t, column_name AS c FROM information_schema.columns"), (r) => r.t), open = new Set((await get("/api/campaign")).catalogue.measures.map((m) => m.key));
  const list = pack.measures.filter((m) => { const t = pack.entities[m.entity]?.source; return open.has(m.key) && m.agg === "sum" && m.field && !m.filter && !m.where && !m.per && !m.scale && ["tenantid", "campaign", "lga", m.field].every((x) => has.get(t)?.some((r) => r.c === x)); }); let same = 0; const bad = [];
  for (let i = 0; i < list.length; i += 20) {
    const part = list.slice(i, i + 20), r = (await get("/api/campaign/query", { now: "2026-09-01T00:00:00Z", queries: Object.fromEntries(part.map((m) => [m.key, { kind: "breakdown", dimension: "lga", by: "campaign", measure: m.key, limit: 500 }])) })).results;
    for (const m of part) {
      const want = new Map((await all(`SELECT lga, campaign, CAST(sum("${m.field}") AS DOUBLE) AS v FROM ${pack.entities[m.entity].source} WHERE tenantid = 'ng.state' GROUP BY ALL`)).filter((x) => x.v !== null).map((x) => [`${x.lga ?? "(none)"}|${x.campaign}`, Number(x.v)]));
      const got = new Map((r[m.key].ok ? r[m.key].data.rows : []).filter((x) => x.value !== null).map((x) => [`${x.group}|${x.series}`, x.value]));
      if (want.size === got.size && [...want].every(([k, v]) => got.has(k) && Math.abs(got.get(k) - v) <= 1e-9 * Math.max(1, Math.abs(v)))) same++; else bad.push(`${m.key} (${want.size} and ${got.size} rows${r[m.key].ok ? "" : `, ${r[m.key].error}`})`);
    }
  }
  c.closeSync(); db.closeSync(); console.log(`${same} of ${list.length} measures are the same in every district and campaign`); if (bad.length || list.length < 20) { console.error("Not the same: " + bad.join("; ")); process.exitCode = 1; }
} finally { rmSync(dir, { recursive: true, force: true }); }
