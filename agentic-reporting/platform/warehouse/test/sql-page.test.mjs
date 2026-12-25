// The SQL page as people use it: sign in through Keycloak, ask, be limited.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { login } from "../../storage/test/login.mjs";
import { rows } from "../ch.mjs";
const base = process.env.SQL_URL ?? "http://127.0.0.1:8525"; let analyst;
const ask = async (go, sql, headers) => { const r = await go("/api/run", { json: { sql }, headers }); return { status: r.status, ...(await r.json()) }; };
before(async () => { analyst = await login(base, "analyst"); });

test("nobody asks without signing in", async () => {
  const r = await fetch(`${base}/api/run`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"sql":"SELECT 1"}' });
  assert.equal(r.status, 401);
});
test("an analyst runs as their own ClickHouse user and sees only their state", async () => {
  const me = await (await analyst("/api/me")).json(); assert.equal(me.sql, true); assert.deepEqual(me.places, ["Zemebodor"]);
  const r = await ask(analyst, "SELECT currentUser() AS me, state, count() AS n FROM fact_task GROUP BY state");
  const all = (await rows("SELECT count() FROM campaign.fact_task WHERE state = 'Zemebodor'")).data[0][0];
  assert.deepEqual(r.rows, [["hcm_hcmdemo_analyst", "Zemebodor", String(all)]]);
  console.log(`runs as ${r.rows[0][0]}: ${r.rows[0][1]}, ${r.rows[0][2]} visits, ${r.ms} ms`);
});
test("the table list holds only what they may read", async () => {
  const { tables } = await (await analyst("/api/tables")).json(); assert.ok(tables.length > 10);
  const cols = tables.flatMap((t) => t.columns.map((c) => c.name)); for (const c of ["mobilenumber", "dateofbirth", "finding"]) assert.ok(!cols.includes(c), c);
});
test("time, row and write limits hold", async () => {
  const many = await ask(analyst, "SELECT number FROM numbers(1000000)"); assert.ok(many.status === 200 ? many.rows.length <= 5000 && many.more : many.status === 400);
  for (const sql of ["SELECT 1 SETTINGS max_execution_time = 0", "SELECT 1 SETTINGS max_result_rows = 0", "SELECT 1 SETTINGS max_memory_usage = 0", "DROP TABLE fact_task", "SELECT 1; SELECT 2", "SELECT 1 FORMAT CSV"]) assert.equal((await ask(analyst, sql)).status, 400, sql);
  const t0 = Date.now(), slow = await ask(analyst, "SELECT count() FROM fact_task a, fact_task b, fact_task c WHERE cityHash64(a.distributor, b.distributor, c.community, a.date) = 1");
  assert.equal(slow.status, 400); assert.ok(Date.now() - t0 < 25_000); console.log(`a runaway query: "${slow.error.message}" after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
});
test("a page on another address can't use the session", async () => assert.equal((await ask(analyst, "SELECT 1", { origin: "http://evil.example" })).status, 403));
test("roles that may not write SQL are told so", async () => {
  const d = await login(base, "district"), me = await (await d("/api/me")).json(); assert.equal(me.sql, false);
  const r = await ask(d, "SELECT 1"); assert.equal(r.status, 403); console.log(r.error.message);
});
test("a sign-in with no role gets nothing", async () => { const n = await login(base, "no-role"); assert.equal((await ask(n, "SELECT 1")).status, 403); });
test("every person who signs in with a token has the limits", async () => {
  const bad = (await rows("SELECT name FROM system.users WHERE has(auth_type, 'http') AND name NOT IN (SELECT user_name FROM system.settings_profile_elements WHERE inherit_profile = 'person_limits' AND user_name IS NOT NULL)")).data.flat();
  assert.deepEqual(bad, [], "Run ./access apply again, or give them the profile person_limits");
});
