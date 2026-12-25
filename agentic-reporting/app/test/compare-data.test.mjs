// scripts/compare-data.mjs: run before each data release. It must notice a changed value, a lost row and a lost column, and only list what is new.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { open } from "./small.mjs";

const dir = mkdtempSync(join(tmpdir(), "compare-")), script = new URL("../scripts/compare-data.mjs", import.meta.url).pathname;
// The script opens its files through scripts/lib/db.mjs, which takes DuckDB from lenspack; here it gets the one of small.mjs.
const hook = `import { registerHooks } from "node:module"; registerHooks({ resolve: (name, from, next) => next(name === "./lib/db.mjs" ? ${JSON.stringify(new URL("small.mjs", import.meta.url).href)} : name, from) });`;
after(() => rmSync(dir, { recursive: true, force: true }));
async function file(name, ...sql) { const path = join(dir, name), db = await open(path); for (const q of sql) await db.run(q); db.close(); return path; }
const was = await file("was", "CREATE TABLE visits AS SELECT * FROM (VALUES (1, 'Treated'), (2, 'Absent')) t(id, outcome)", "CREATE TABLE places AS SELECT 1 AS id");
/** What the script says about a next file, and whether it lets it pass. */
async function against(name, sql, before = was) { const next = await file(name, ...sql), r = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(hook)}`, script, before, next], { encoding: "utf8" }); return [r.status, ...r.stdout.trim().split("\n"), r.stderr].filter((x) => x !== ""); }
const PLACES = "CREATE TABLE places AS SELECT 1 AS id", rows = (...r) => `CREATE TABLE visits AS SELECT * FROM (VALUES ${r.join()}) t(id, outcome)`;

test("the same rows in another order pass", async () => assert.deepEqual(await against("same", [rows("(2, 'Absent')", "(1, 'Treated')"), PLACES]), [0, "2 tables compared, 0 moved", "added:"]));
test("a new column and a new table pass, and are listed", async () => assert.deepEqual(await against("more", ["CREATE TABLE visits AS SELECT *, 1 AS team FROM (VALUES (1, 'Treated'), (2, 'Absent')) t(id, outcome)", PLACES, "CREATE TABLE nets AS SELECT 1 AS id"]), [0, "2 tables compared, 0 moved", "added: visits: team | new table nets"]));
test("one changed value stops the release, whichever row it is in", async () => {
  const NAMES = ["Treated", "Absent", "Refused", "Migrated", "Ineligible"], at = (changed) => rows(...NAMES.map((n, i) => `(${i + 1}, '${i === changed ? "Other" : n}')`));
  const five = await file("five", at(-1));
  for (let i = 0; i < 5; i++) assert.deepEqual(await against(`five-${i}`, [at(i)], five), [1, "MOVED visits 5 5", "1 tables compared, 1 moved", "added:"]);
});
test("a lost row stops the release", async () => assert.deepEqual(await against("row", [rows("(1, 'Treated')"), PLACES]), [1, "MOVED visits 2 1", "2 tables compared, 1 moved", "added:"]));
test("a lost column or table stops the release", async () => assert.deepEqual(await against("lost", ["CREATE TABLE visits AS SELECT 1 AS id"]), [1, "LOST places", "LOST visits", "0 tables compared, 2 moved", "added:"]));
