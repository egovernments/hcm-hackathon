// The SQL page (sqlpage/server.mjs): who may ask, as whom the query runs, and what is said when it fails. Runs without any service (storage/test/standin.mjs).
// That ClickHouse itself keeps people to their rows is in test/people.test.mjs and test/sql-page.test.mjs, which need it.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { copy } from "../../storage/test/standin.mjs";

let S, T; const PORT = 8525, answer = (data = [["1"]]) => ({ meta: [{ name: "a", type: "Int64" }], data, statistics: {} });
const ask = (who, path, o) => S.call(PORT, who, path, o), run = (who, sql, o) => ask(who, "/api/run", { json: { sql }, ...o });
before(async () => { S = await copy(); T = S.T; await S.start("warehouse/sqlpage/server.mjs"); });
beforeEach(() => { T.asked.length = 0; T.away = false; T.clickhouse = () => answer(); });
after(() => S.stop());

test("only an analyst may ask; nobody else's query reaches ClickHouse", async () => {
  assert.equal((await run(null, "SELECT 1")).status, 401); assert.equal((await ask(null, "/api/tables")).status, 401);
  for (const who of ["national", "state", "district", "supervisor", "partner", "admin", "no-role"]) { assert.equal((await run(who, "SELECT 1")).status, 403, who); assert.equal((await ask(who, "/api/tables")).status, 403, who); }
  T.away = true; assert.equal((await run("analyst", "SELECT 1")).status, 503); T.away = false; assert.equal(T.asked.length, 0); assert.equal((await run("analyst", "SELECT 1")).status, 200);
  const f = readdirSync(S.at("warehouse/state")).find((x) => x.startsWith("opened-")); assert.ok(S.lines(`warehouse/state/${f}`).some((l) => l.person === "HCMDEMO.national" && l.what === "sql" && l.refused)); assert.doesNotMatch(JSON.stringify(S.lines(`warehouse/state/${f}`)), /SELECT/);
});
test("a query runs as the person, with their own sign-in, never as the administrator", async () => {
  await run("analyst", "SELECT 1"); await run("HCMOTHER/analyst", "SELECT 2"); await ask("analyst", "/api/tables");
  assert.deepEqual(T.asked.map((a) => a.user), ["hcm_hcmdemo_analyst", "hcm_hcmother_analyst", "hcm_hcmdemo_analyst"]); assert.equal(T.asked[0].key, T.signedIn("analyst").token); assert.equal(T.asked[1].key, T.signedIn("HCMOTHER/analyst").token); assert.equal(T.asked[0].sql, "SELECT 1");
});
test("time and rows have a limit, and a cut answer says so", async () => {
  T.clickhouse = () => answer(Array.from({ length: 5001 }, (_, i) => [String(i)])); const { j } = await run("analyst", "SELECT 1"), s = T.asked[0].settings; assert.equal(j.rows.length, 5000); assert.equal(j.more, true); assert.equal(s.max_execution_time, "20"); assert.equal(s.max_result_rows, "5001"); assert.equal(s.result_overflow_mode, "break"); assert.equal(s.database, "campaign");
  T.clickhouse = () => answer(Array.from({ length: 5000 }, () => ["1"])); assert.equal((await run("analyst", "SELECT 1")).j.more, false);
});
test("an empty, a strange and a far too long query stop here", async () => { for (const [sql, status] of [["", 400], ["  ", 400], [7, 400], ["a".repeat(20_001), 413]]) assert.equal((await run("analyst", sql)).status, status); assert.equal(T.asked.length, 0); assert.equal((await run("analyst", "a".repeat(20_000))).status, 200); });
test("ClickHouse's refusals come in plain words, without the account's name", async () => {
  for (const [code, status, words] of [[497, 400, /don't have access/], [164, 400, /read only/], [516, 403, /no sign-in for you/], [159, 400, /20 seconds/]]) { T.clickhouse = () => ({ fails: "`hcm_hcmdemo_analyst`: Not enough privileges. (version 26.1 (official build))", code }); const r = await run("analyst", "SELECT 1"); assert.equal(r.status, status, String(code)); assert.match(r.j.error.message, words); assert.doesNotMatch(r.text, /hcm_hcmdemo|version/); }
  T.clickhouse = () => "a,b\n1,2"; assert.match((await run("analyst", "SELECT 1 FORMAT CSV")).j.error.message, /Leave out FORMAT/);
});
test("a page on another address can't ask with somebody's cookie", async () => { assert.equal((await run("analyst", "SELECT 1", { cookie: true, headers: { origin: "http://elsewhere.example" } })).status, 403); assert.equal(T.asked.length, 0); assert.equal((await run("analyst", "SELECT 1", { cookie: true, headers: { origin: S.address(PORT) } })).status, 200); });
test("what was asked is written down for the administrator, also when it failed", async () => { await run("analyst", "SELECT 41"); T.clickhouse = () => ({ fails: "no", code: 62 }); await run("analyst", "SELEKT 42"); const l = S.lines("warehouse/state/audit.jsonl"); assert.ok(l.some((x) => x.what === "query" && x.sql === "SELECT 41" && x.user === "hcm_hcmdemo_analyst")); assert.ok(l.some((x) => x.what === "query failed" && x.sql === "SELEKT 42")); });
test("the page tells everybody whether they may, and the table list hides the policy's own notes", async () => {
  assert.equal((await ask("analyst", "/api/me")).j.sql, true); for (const who of ["state", "partner", "no-role"]) { const { j } = await ask(who, "/api/me"); assert.equal(j.sql, false, who); assert.ok(j.why); } assert.equal((await ask(null, "/api/me")).j.signedIn, false);
  T.clickhouse = () => answer([["t", "hcm:x", "a", "LowCardinality(Nullable(String))", "words"]]); assert.deepEqual((await ask("analyst", "/api/tables")).j.tables, [{ name: "t", about: "", columns: [{ name: "a", type: "String", about: "words" }] }]);
});
