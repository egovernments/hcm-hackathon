// Two people from different districts, the same query, different rows. Real Keycloak tokens, ClickHouse's own users, rows written from the access policy.
// Works on a throwaway database, so it can't disturb the real rules on `campaign`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ch, rows } from "../ch.mjs";
import { onStop, sweep, until } from "./temp.mjs";
import { testUser as user } from "../sqlpage/names.mjs";
import { rowsSql } from "../../access/lib/compile.mjs";
import { claimsOf, loadPolicy, resolve } from "../../access/lib/policy.mjs";

const platform = join(import.meta.dirname, "../.."), P = loadPolicy(), db = "zz_proof";
const token = (tenant, user) => execFileSync(join(platform, "identity/identity"), ["token", tenant, user], { encoding: "utf8" }).trim();
const people = { district: { tenant: "HCMDEMO", username: "district" }, second: { tenant: "HCMDEMO", username: "district-2" }, other: { tenant: "HCMOTHER", username: "district" } };
const Q = `SELECT state, lga, count() AS visits FROM ${db}.fact_task GROUP BY state, lga ORDER BY state, lga`;
const clean = () => sweep("test_person_", async () => { for (const n of ["zz_closed", "zz_loader", ...Object.values(people).map((p) => `zz_${user(p)}`)]) await ch(`DROP ROW POLICY IF EXISTS \`${n}\` ON ${db}.fact_task`); await ch(`DROP DATABASE IF EXISTS ${db}`); }); onStop(clean);
before(async () => {
  await clean(); await ch(`CREATE DATABASE ${db}`);
  await ch(`CREATE TABLE ${db}.fact_task AS campaign.fact_task`); await ch(`INSERT INTO ${db}.fact_task SELECT * FROM campaign.fact_task`);
  const cols = (await rows(`SELECT name FROM system.columns WHERE database = '${db}'`)).data.flat();
  await ch(`CREATE ROW POLICY zz_closed ON ${db}.fact_task USING 0 TO ALL`); await ch(`CREATE ROW POLICY zz_loader ON ${db}.fact_task USING 1 TO warehouse_admin`);
  for (const p of Object.values(people)) {
    p.token = token(p.tenant, p.username); p.user = user(p);
    p.claims = JSON.parse(Buffer.from(p.token.split(".")[1], "base64url"));
    p.who = resolve(P, p.claims); assert.ok(p.who.ok, p.who.text);
    await ch(`CREATE USER \`${p.user}\` IDENTIFIED WITH http SERVER 'keycloak_token' SCHEME 'Basic' ${until()} SETTINGS PROFILE person_limits`);
    await ch(`GRANT SELECT ON ${db}.fact_task TO \`${p.user}\``);
    await ch(`CREATE ROW POLICY \`zz_${p.user}\` ON ${db}.fact_task USING ${rowsSql(P, p.who, cols)} TO \`${p.user}\``);
  }
});
after(clean);
const as = (p, sql = Q, o) => rows(sql, { as: { user: p.user, password: p.token }, ...o });

test("the same query gives each district its own rows, and only those", async () => {
  const truth = Object.fromEntries((await rows(Q)).data.map(([s, l, n]) => [`${s}/${l}`, n]));
  for (const p of [people.district, people.second]) {
    const r = (await as(p)).data; assert.equal(r.length, 1);
    assert.equal(`${r[0][0]}/${r[0][1]}`, p.claims.areas[0]); assert.equal(r[0][2], truth[p.claims.areas[0]]);
    console.log(`${p.user}: ${r[0].join(", ")} visits, of ${Object.keys(truth).length} districts`);
  }
  assert.notDeepEqual((await as(people.district)).data, (await as(people.second)).data);
});
test("a district with the same name in another tenant sees nothing of ours", async () => assert.deepEqual((await as(people.other)).data, []));
test("one person's token does not open another person's user", async () => {
  await assert.rejects(ch(Q, { as: { user: people.second.user, password: people.district.token } }), (e) => e.code === 516);
});
test("no token, an old password and the default user are refused", async () => {
  for (const as of [{ user: people.district.user, password: "" }, { user: people.district.user, password: "x.y.z" }, { user: "default", password: "" }]) await assert.rejects(ch("SELECT 1", { as }), (e) => [516, 194].includes(e.code));
});
test("a signed-in person can't write, read files, reach other servers, use the bucket key or lift read-only", async () => {
  for (const sql of [`INSERT INTO ${db}.fact_task (id) VALUES ('x')`, "SELECT * FROM file('/etc/passwd', 'LineAsString')", "SELECT * FROM url('http://127.0.0.1:8520/', 'LineAsString')", "SELECT * FROM s3(datasets, filename = 'ng.state/manifest.json', format = 'LineAsString')",
    "SELECT query FROM system.query_log LIMIT 1", "SELECT 1 SETTINGS readonly = 0", "CREATE USER x", `ALTER TABLE ${db}.fact_task DELETE WHERE 1`]) await assert.rejects(as(people.district, sql), undefined, sql);
});
