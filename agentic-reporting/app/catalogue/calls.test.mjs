// "What people called in": the measures as the data service answers them, over a few made-up calls in a throwaway file.
//   node --test app/catalogue/calls.test.mjs     needs lenspack, which start.sh builds; LENSPACK names another folder of it
import assert from "node:assert/strict"; import { spawn } from "node:child_process"; import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import { createRequire } from "node:module"; import { createServer } from "node:net"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { after, before, test } from "node:test";
import words from "./source/calls.mjs";
const HACK = join(import.meta.dirname, "../..");
const LENSPACK = process.env.LENSPACK ?? join(HACK, "lenspack"), FILE = join(import.meta.dirname, "../packs/campaign/pack.yaml"), pack = createRequire(join(HACK, "platform/access/package.json"))("yaml").parse(readFileSync(FILE, "utf8"));
const { DuckDBInstance } = await import(createRequire(join(LENSPACK, "packages/hosts/serve/package.json")).resolve("@duckdb/node-api"));
const K = ["Medicine running out", "People refusing", "Side effect or illness"], CALLS = [ // ward, day, kind, confirmed, outcome
  ["Ward 1", "2026-08-28", K[0], "Yes", "Asked for"], ["Ward 1", "2026-08-28", K[0], "Yes", "Answered"], ["Ward 1", "2026-08-29", K[1], "No", "Told"], ["Ward 2", "2026-08-29", K[2], "Yes", "Told"], ["Ward 2", "2026-08-30", K[1], "Not recorded", "Nothing yet"], [null, "2026-08-30", K[1], "Yes", "Nothing yet"]];
const dirs = [], services = []; let ask, without;
async function serve(sql) {
  const dir = mkdtempSync(join(tmpdir(), "calls-")); dirs.push(dir); const db = await DuckDBInstance.create(join(dir, "x.duckdb")), c = await db.connect(); for (const q of sql) await c.run(q); c.closeSync(); db.closeSync();
  const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); }); let said = "";
  writeFileSync(join(dir, "lenspack.yaml"), JSON.stringify({ sources: { x: { url: "duckdb:./x.duckdb" } }, packs: [{ pack: FILE, source: "x", now: "2026-09-01T00:00:00Z", tenant: "t" }], store: { kind: "duckdb", path: "./boards.duckdb" }, auth: { kind: "none" }, state: ".", queries: true, host: "127.0.0.1", port }));
  const p = spawn(process.execPath, [join(LENSPACK, "packages/hosts/serve/dist/cli.js"), "serve", "--config", join(dir, "lenspack.yaml")], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir } }); services.push(p); for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { said += d; });
  const q = async (query) => { const r = await fetch(`http://127.0.0.1:${port}/api/campaign/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: "2026-09-01T00:00:00Z", queries: { q: query } }) }); return (await r.json()).results?.q; };
  for (let i = 0; i < 120; i++) { if (p.exitCode !== null) break; try { await q({ kind: "value", measure: "calls" }); return q; } catch { await new Promise((r) => setTimeout(r, 250)); } } throw new Error(`the data service didn't start: ${said.slice(-1500)}`);
}
const t = (v) => v === null ? "NULL" : `'${v}'`, TABLE = "CREATE TABLE fact_call_report (tenantid VARCHAR, campaign VARCHAR, state VARCHAR, lga VARCHAR, ward VARCHAR, date DATE, kind VARCHAR, confirmed VARCHAR, outcome VARCHAR, calls INTEGER)";
before(async () => {
  ask = await serve([TABLE, ...CALLS.map(([w, d, k, y, o]) => `INSERT INTO fact_call_report VALUES ('t', 'SMC 2026', 'State A', 'District A', ${t(w)}, '${d}', '${k}', '${y}', '${o}', 1)`)]);
  without = await serve(["CREATE TABLE fact_issue (tenantid VARCHAR, campaign VARCHAR, state VARCHAR, lga VARCHAR, priority VARCHAR)", "INSERT INTO fact_issue VALUES ('t', 'SMC 2026', 'State A', 'District A', 'High')"]);
}, { timeout: 90_000 });
after(() => { for (const p of services) p.kill(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const is = (dimension, value) => ({ dimension, op: "eq", value }), SMC = is("campaign", "SMC 2026"), value = async (measure, filters = [SMC], more = {}) => { const a = await ask({ kind: "value", measure, filters, ...more }); assert.ok(a.ok, a.error); const v = a.data.rows[0]?.value ?? null; return v === null ? null : Number(v); };
const by = async (dimension, measure = "calls") => { const a = await ask({ kind: "breakdown", dimension, measure, filters: [SMC], limit: 20 }); assert.ok(a.ok, a.error); return Object.fromEntries(a.data.rows.map((r) => [r.group, Number(r.value)])); };
const YES = ["calls_confirmed", "calls_not_confirmed", "calls_confirmation_unknown"], NEXT = ["calls_open", "calls_told", "calls_asked", "calls_answered"], all = (l, f, o) => Promise.all(l.map((m) => value(m, f, o)));

test("six calls: each group adds up to all of them", async () => { assert.equal(await value("calls"), 6); assert.deepEqual(await all(YES), [4, 1, 1]); assert.deepEqual(await all(NEXT), [2, 2, 1, 1]); });
test("a kind of call that didn't happen is 0, but no calls at all is empty", async () => { const two = [SMC, is("ward", "Ward 2")]; assert.deepEqual(await all(["calls", "calls_not_confirmed"], two), [2, 0]); const none = [is("campaign", "Bed nets 2026")]; assert.deepEqual(await all(["calls", ...YES, ...NEXT], none), Array(8).fill(null)); });
test("by kind, place and day; a call without a ward counts for the district", async () => {
  assert.deepEqual(await by("call_kind"), { [K[0]]: 2, [K[1]]: 3, [K[2]]: 1 }); assert.deepEqual(await by("lga"), { "District A": 6 }); const w = await by("ward"); assert.equal(w["Ward 1"], 3); assert.equal(w["Ward 2"], 2);
  assert.equal(await value("calls", [SMC], { time: { from: "2026-08-29T00:00:00Z", to: "2026-08-30T00:00:00Z" } }), 2);
});
test("the splits say the same as the measures", async () => { assert.deepEqual(await by("call_confirmed"), { Yes: 4, No: 1, "Not recorded": 1 }); assert.deepEqual(await by("call_outcome"), { "Nothing yet": 2, Told: 2, "Asked for": 1, Answered: 1 }); });
test("a data file without this table: only the calls have no answer, everything else works", async () => { assert.equal((await without({ kind: "value", measure: "calls", filters: [SMC] })).ok, false); const a = await without({ kind: "value", measure: "issues_found", filters: [SMC] }); assert.ok(a.ok, a.error); assert.equal(Number(a.data.rows[0].value), 1); });
test("the pack and the catalogue have the same keys and names, and neither offers who called", () => {
  const mine = (l) => l.filter((x) => x.entity === "call_reports").map((x) => x.key), said = new Map(words.measures.map((m) => [m.key, m.label]));
  assert.deepEqual(mine(pack.measures).sort(), [...said.keys()].sort()); assert.deepEqual(mine(pack.dimensions).sort(), words.dimensions.map(([k]) => k).sort()); for (const m of pack.measures) if (said.has(m.key)) assert.equal(m.label, said.get(m.key));
  assert.ok(!/caller_role|called_at/.test(JSON.stringify([pack.measures, pack.dimensions])));
});
