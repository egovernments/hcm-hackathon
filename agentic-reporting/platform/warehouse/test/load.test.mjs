// The loader (load.mjs): readers never see half a table, a wrong count or another country's list. ClickHouse and the file store are stand-ins (storage/test/standin.mjs), so no service is needed.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { copy } from "../../storage/test/standin.mjs";

let S, T, argv = process.argv; const log = console.log;
const col = (name, type = "VARCHAR") => ({ name, type, plain: `The ${name}'s "words"`, unit: "" }), COLUMNS = [col("id"), col("date", "DATE"), col("tenantid"), col("campaign"), col("state"), col("treated", "BIGINT")];
const list = (rows, tables) => T.store.set(`datasets/${rows}/manifest.json`, { at: 0, body: JSON.stringify({ rows, tables }) });
const table = (name, rows, files, o) => ({ name, label: name, columns: COLUMNS, rows, files: files.map((key) => ({ key })), ...o });
const load = async (...only) => { T.asked.length = 0; process.argv = [argv[0], S.at("warehouse/load.mjs"), ...only]; console.log = () => {}; try { await import(`${S.at("warehouse/load.mjs")}?${performance.now()}`); } finally { process.argv = argv; console.log = log; } }, sqls = () => T.asked.map((a) => a.sql), did = (re) => sqls().findIndex((q) => re.test(q));
const counts = (c) => { T.clickhouse = (sql) => ({ data: [[c[/^SELECT count\(\) FROM staging\.`(\w+)`/.exec(sql)?.[1]] ?? 0]] }); };
before(async () => { S = await copy(); T = S.T; });
afterEach(() => T.store.clear());
after(() => S.stop());

test("a table is built aside, counted, and only then swapped in", async () => {
  list("ng.state", [table("fact_a", 7, ["ng.state/a1", "ng.state/a2"])]); counts({ fact_a: 7 }); await load();
  const steps = [/^CREATE TABLE staging\.`fact_a`/, /^INSERT INTO staging\.`fact_a`/, /^SELECT count\(\) FROM staging/, /^EXCHANGE TABLES staging\.`fact_a` AND campaign\.`fact_a`/].map(did); assert.deepEqual(steps, [...steps].sort((a, b) => a - b)); assert.ok(steps[0] > 0);
  assert.equal(did(/(DROP|TRUNCATE|INSERT INTO|CREATE OR REPLACE)[^`]*campaign\./), -1, "the table people read is only ever swapped, so its row rules stay on it"); assert.match(sqls()[steps[1]], /\{ng\.state\/a1,ng\.state\/a2\}/); assert.match(sqls().at(-1), /^DROP TABLE staging/);
});
test("one row too few or too many leaves the old table in place and stops", async () => {
  for (const got of [6, 8]) { list("ng.state", [table("fact_a", 7, ["a"]), table("fact_b", 1, ["b"])]); counts({ fact_a: got, fact_b: 1 }); await assert.rejects(load(), new RegExp(`fact_a: loaded ${got} rows, the manifest says 7`)); assert.equal(did(/EXCHANGE|campaign\./), -1); assert.equal(did(/fact_b/), -1); }
});
test("every country's files are loaded and counted together", async () => { list("ng.state", [table("fact_a", 7, ["n1"])]); list("xx.other", [table("fact_a", 5, ["x1"])]); T.store.set("datasets/ng.state/copies/manifest.json", { at: 0, body: "not a list" }); counts({ fact_a: 12 }); await load(); assert.match(sqls()[did(/^INSERT/)], /n1/); assert.match(sqls()[did(/^INSERT/)], /x1/); assert.ok(did(/^EXCHANGE/) > 0); });
test("a column of an unknown type stops everything before the first change", async () => { list("ng.state", [table("fact_a", 7, ["a"]), table("fact_b", 1, ["b"], { columns: [...COLUMNS, col("odd", "MAP(VARCHAR, INTEGER)")] })]); counts({ fact_a: 7, fact_b: 1 }); await assert.rejects(load(), /fact_b\.odd MAP.*Nothing was loaded/); assert.equal(sqls().length, 0); });
test("visits stay mixed: the id isn't what the table is ordered by, and the warehouse gets its own files", async () => {
  list("ng.state", [table("fact_a", 7, ["a"]), table("fact_visit", 3, ["for-people"], { mixed: true, warehouse_files: [{ key: "for-the-warehouse" }] })]); counts({ fact_a: 7, fact_visit: 3 }); await load();
  assert.match(sqls()[did(/^CREATE TABLE staging\.`fact_a`/)], /ORDER BY \(`tenantid`, `campaign`, `state`, `date`, `id`\)/); assert.match(sqls()[did(/^CREATE TABLE staging\.`fact_visit`/)], /ORDER BY \(`tenantid`, `campaign`, `state`, `date`\)/); assert.match(sqls()[did(/^INSERT INTO staging\.`fact_visit`/)], /\{for-the-warehouse\}/);
});
test("only the named tables, when some are named; words in a comment can't end it", async () => { list("ng.state", [table("fact_a", 7, ["a"]), table("fact_b", 1, ["b"])]); counts({ fact_a: 7, fact_b: 1 }); await load("fact_b"); assert.equal(did(/fact_a/), -1); assert.ok(did(/^EXCHANGE.*fact_b/) > 0); assert.match(sqls()[did(/^CREATE TABLE staging/)], /COMMENT 'The id\\'s "words"'/); });
