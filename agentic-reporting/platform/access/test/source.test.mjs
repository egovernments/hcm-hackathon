// The data service reads ClickHouse and nothing else.
import assert from "node:assert/strict"; import { createServer } from "node:http"; import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { dirname, join, resolve } from "node:path"; import { after, test } from "node:test";
const dir = mkdtempSync(join(tmpdir(), "hcm-source-")), asked = []; let answer = () => ({ data: [] });
const db = createServer(async (q, r) => { let sql = ""; for await (const x of q) sql += x; asked.push({ address: q.url, headers: q.headers, sql }); const a = answer(sql); r.writeHead(a.error ? 500 : 200).end(JSON.stringify(a.error ? { exception: a.error } : a)); });
await new Promise((r) => db.listen(0, "127.0.0.1", r)); writeFileSync(join(dir, "keys"), "READER=r-word\nBUILDER=b-word\n");
Object.assign(process.env, { HCM_CLICKHOUSE: `http://127.0.0.1:${db.address().port}`, HCM_CLICKHOUSE_KEYS: join(dir, "keys") });
const { all, ch, openData } = await import("../lib/source.mjs"); after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

test("nothing the data service loads reaches DuckDB", () => {
  const seen = new Set(), walk = (f) => { if (seen.has(f)) return; seen.add(f); const text = readFileSync(f, "utf8"); assert.ok(!/@duckdb/.test(text), f); for (const [, to] of text.matchAll(/(?:from|import\()\s*"(\.[^"]+\.mjs)"/g)) walk(resolve(dirname(f), to)); };
  walk(join(import.meta.dirname, "../data-service/server.mjs")); assert.ok([...seen].some((f) => f.endsWith("lib/source.mjs")));
});
test("the password travels in a header; only the builder's account may make tables", async () => {
  await all("SELECT 1"); await ch("CREATE TABLE x", { as: "BUILDER" }); const [read, make] = asked.slice(-2);
  assert.deepEqual([read.headers["x-clickhouse-user"], read.headers["x-clickhouse-key"], make.headers["x-clickhouse-user"], make.headers["x-clickhouse-key"]], ["data_service", "r-word", "data_service_builder", "b-word"]);
  assert.ok(!asked.some((a) => /r-word|b-word/.test(a.address + a.sql)));
});
test("columns by table; an error is the database's own sentence", async () => {
  answer = () => ({ data: [{ t: "fact_a", c: "id", d: "Nullable(String)" }, { t: "fact_a", c: "day", d: "Nullable(Date)" }] });
  assert.deepEqual((await openData()).columns, { fact_a: [{ name: "id", type: "Nullable(String)" }, { name: "day", type: "Nullable(Date)" }] });
  answer = () => ({ error: "Unknown table x\nand a long trace" }); await assert.rejects(all("SELECT 1 FROM x"), { message: "Unknown table x" });
});
