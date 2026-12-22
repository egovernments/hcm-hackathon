// Each role made by platform/access, on the live tables: does it see its own rows, all of them, and nothing else?
// Temporary users hold the real roles for the length of the test. See temp.mjs.
import { after, before, test } from "node:test"; import assert from "node:assert/strict"; import { randomBytes } from "node:crypto";
import { ch, rows } from "../ch.mjs"; import { onStop, sweep, until } from "./temp.mjs"; import { loadPolicy, tableColumns } from "../../access/lib/policy.mjs";
const P = loadPolicy(),  q = (s) => `\`${s}\``, one = async (sql, as) => (await rows(sql, { as })).data;
const CASES = [["hcmdemo", "national", "all", "1"], ["hcmdemo", "state", "zemebodor", "state = 'Zemebodor'"], ["hcmdemo", "state", "kelerizu", "state = 'Kelerizu'"], ["hcmdemo", "analyst", "zemebodor", "state = 'Zemebodor'"],
  ["hcmdemo", "district", "zemebodor_belepim", "state = 'Zemebodor' AND lga = 'Belepim'"], ["hcmdemo", "district", "zemebodor_kelodor", "state = 'Zemebodor' AND lga = 'Kelodor'"], ["hcmdemo", "supervisor", "zemebodor_belepim_triavizu", "state = 'Zemebodor' AND lga = 'Belepim' AND ward = 'Triavizu'"],
  ["hcmother", "national", "all", "1"], ["hcmother", "district", "zemebodor_belepim", "state = 'Zemebodor' AND lga = 'Belepim'"]];
let n = 0; const user = async (t, role, at) => { const u = { user: `test_role_${n++}`, password: randomBytes(18).toString("hex") }; const r = [`hcm_${t}_may_${role}`, ...(at ? [`hcm_${t}_at_${at}`] : [])].map(q).join(", ");
  await ch(`CREATE USER ${u.user} IDENTIFIED WITH sha256_password BY '${u.password}' ${until()} SETTINGS PROFILE 'person_limits'`); await ch(`GRANT ${r} TO ${u.user}`); await ch(`ALTER USER ${u.user} DEFAULT ROLE ${r}`); return u; };
const clean = () => sweep("test_role_"); onStop(clean); before(clean); after(clean);
const live = new Set((await one("SELECT name FROM system.tables WHERE database = 'campaign'")).map((r) => r[0])), all = Object.groupBy(await one("SELECT table, name FROM system.columns WHERE database = 'campaign'"), (r) => r[0]);
for (const [t, role, at, own] of CASES) test(`${t} ${role} at ${at}`, async () => {
  const tenant = t.toUpperCase(), code = P.data.tenants[tenant].rows, as = await user(t, role, at); let read = 0, closed = 0, seen = 0; const lacks = [], wrong = [];
  for (const table of Object.keys(P.data.tables).filter((x) => live.has(x))) {
    const names = all[table].map((r) => r[1]), may = tableColumns(P, tenant, role, table, names), got = new Set((await one(`SELECT name FROM system.columns WHERE database = 'campaign' AND table = '${table}'`, as)).map((r) => r[0]));
    for (const c of got) if (!may?.includes(c)) wrong.push(`${table}.${c}`);
    for (const c of may ?? []) if (!got.has(c)) lacks.push(`${table}.${c}`);
    if (!got.size) { closed++; continue; }
    const has = names.includes("ward") || !own.includes("ward"), lga = names.includes("lga") || !own.includes("lga");
    const n = (await one(`SELECT count(${q([...got][0])}), count() FROM campaign.${q(table)}`, as))[0][1]; read++; seen += n;
    if (!has || !lga) { assert.equal(n, 0, `${table} has no ${has ? "lga" : "ward"}, so it must be closed`); continue; }
    const should = (await one(`SELECT count() FROM campaign.${q(table)} WHERE tenantid = '${code}' AND ${own}`))[0][0];
    if (n !== should) wrong.push(`${table}: ${n} rows, should be ${should}`);
  }
  console.log(`${t} ${role} ${at}: ${read} tables open, ${closed} closed, ${seen.toLocaleString("en")} rows${lacks.length ? `, WAITING for ${lacks.length} columns` : ""}`);
  assert.deepEqual(wrong, [], "more or other than their own"); assert.deepEqual(lacks, [], "columns the policy gives them, but ClickHouse doesn't yet: run ./access apply");
});
test("partners get only their own totals table; a role with no place gets no rows", async () => {
  const p = await user("hcmdemo", "partner", "all"); for (const t of Object.keys(P.data.tables).filter((x) => live.has(x))) await assert.rejects(ch(`SELECT count(tenantid) FROM campaign.${q(t)}`, { as: p }), /ACCESS_DENIED|Not enough privileges/, t);
  const s = await user("hcmdemo", "state", null); assert.equal((await one("SELECT count(state) FROM campaign.fact_performance", s))[0][0], 0);
});
