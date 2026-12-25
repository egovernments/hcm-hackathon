// The Audit page's two addresses, asked as signed-in people, with a record on disk in a folder of its own.
import { test } from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { setup } from "./helpers.mjs";
const T = "HCMDEMO", PEOPLE = { national: ["*"], state: ["Zemebodor"], analyst: ["Zemebodor"], district: ["Zemebodor/Belepim"], supervisor: ["Zemebodor/Belepim/Triavizu"], partner: ["Zemebodor"] }, ROLES = Object.keys(PEOPLE);
const all = ROLES.map((r) => ({ tenant: T, dataTenant: "ng.state", sub: `${r}-sub`, username: r, email: `${r}@example.org`, roles: [r], areas: PEOPLE[r], campaigns: ["*"] }));
const verify = async (token) => structuredClone(all.find((p) => p.username === token)), people = Object.assign(async (t) => t === T ? structuredClone(all) : [], { one: async (_, sub) => structuredClone(all.find((p) => p.sub === sub) ?? null) });
const asked = (r, x = {}) => ({ at: "2026-12-24T05:00:00.000Z", id: `q-${r}`, tenant: T, person: `${T}.${r}`, role: r, tool: "v1", how: "token", account: `${r}-sub`, areas: r === "national" ? [] : PEOPLE[r], fresh: 1, refused: null, ms: 9, questions: [{ kind: "value", measures: ["tasks"], splits: [], filters: [], time: null, result: "answered" }], ...x });
const lines = (l) => l.map((x) => JSON.stringify(x)).join("\n") + "\n";
function record() {
  const dir = mkdtempSync(join(tmpdir(), "hack-asked-")), old = asked("national", { id: "q-old", at: "2026-12-01T05:00:00.000Z" }), sql = (l) => ({ at: l.at, id: l.id, ok: true, ms: 3, sql: l.role === "partner" ? null : `SELECT '${l.id}'` });
  writeFileSync(join(dir, "asked-2026-12-24.jsonl"), lines(ROLES.map((r) => asked(r))) + '{"at":"2026-12-24T05:0'); writeFileSync(join(dir, "sql-2026-12-24.jsonl"), lines(ROLES.map((r) => sql(asked(r)))));
  for (const d of ["22", "23"]) writeFileSync(join(dir, `asked-2026-12-${d}.jsonl`), ""); writeFileSync(join(dir, "asked-2026-12-01.jsonl"), lines([old])); writeFileSync(join(dir, "sql-2026-12-01.jsonl"), lines([sql(old)]));
  return dir;
}
async function start(t, auditLog, more = {}) { const s = await setup({ signIn: "both", verify, people, auditLog, ...more }); t.after(s.stop); return async (r, path, as) => (await s.call({ token: r, as }, "GET", path)); }
const ids = (r) => r.body.entries.map((e) => e.id);

// The list of roles that read SQL: as it is by itself, longer, and with a partner on it by mistake.
for (const [name, auditSql, OPEN] of [["as delivered", undefined, ["analyst"]], ["a longer list", ["analyst", "national", "partner"], ["analyst", "national"]], ["an empty list", [""], []]]) test(`each role gets its own questions, and SQL only if it is on the list: ${name}`, async (t) => {
  const get = await start(t, record(), { auditSql });
  for (const r of ROLES) {
    const q = await get(r, "/audit/queries"), s = await get(r, "/audit/sql"), open = OPEN.includes(r), own = open ? [`q-${r}`] : []; assert.ok(open || !JSON.stringify([q.body, s.body]).includes("SELECT"), r);
    assert.equal(q.status, 200, r); assert.deepEqual(ids(q), [`q-${r}`], r); assert.equal(q.body.entries[0].sql, open); assert.ok(q.body.names.success_rate, "the words for measures come along"); assert.deepEqual(ids(s), own, r); assert.equal(s.body.open, open);
    for (const o of ROLES.filter((o) => o !== r)) {
      for (const ask of [`person=${T}.${o}`, `id=q-${o}`, `person=${T}.${o}&id=q-${o}&programs=1&role=${o}&key=${T}.${o}`]) {
        const l = await get(r, `/audit/queries?${ask}`, o), m = await get(r, `/audit/sql?${ask}`, o), text = JSON.stringify([l.body, m.body]);
        assert.ok(!text.includes(`q-${o}`) && !text.includes(`${T}.${o}`), `${r} asks ${ask}`);
      }
    }
  }
});
test("dates reach back further than the latest three files", async (t) => {
  const get = await start(t, record(), { auditSql: ["national"] }); assert.deepEqual(ids(await get("national", "/audit/queries")), ["q-national"]);
  assert.deepEqual(ids(await get("national", "/audit/queries?from=2026-11-30T23:00:00.000Z&to=2026-12-01T22:59:59.999Z")), ["q-old"]); assert.deepEqual(ids(await get("national", "/audit/sql?from=2026-11-30T23:00:00.000Z")), ["q-national", "q-old"]);
});
test("a demo role is nobody's own, and nobody in without a sign-in", async (t) => {
  const s = await setup({ signIn: "both", verify, people, auditLog: record() }); t.after(s.stop);
  for (const p of ["queries", "sql"]) { assert.deepEqual((await s.call("national", "GET", `/audit/${p}`)).body.entries, []); assert.equal((await s.call(null, "GET", `/audit/${p}`)).status, 401); }
});
test("lines asked with a role header only: shown where the setting is on, and it is off by itself", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hack-asked-")), l = asked("national", { how: "demo" }); writeFileSync(join(dir, "asked-2026-12-24.jsonl"), lines([l])); writeFileSync(join(dir, "sql-2026-12-24.jsonl"), lines([{ at: l.at, id: l.id, ok: true, ms: 1, sql: "SELECT 1" }]));
  for (const [auditDemo, want] of [[undefined, []], [false, []], ["on", []], [true, ["q-national"]]]) { const s = await setup({ signIn: "both", verify, people, auditLog: dir, auditDemo, auditSql: ["national"] }); t.after(s.stop); for (const p of ["queries", "sql"]) assert.deepEqual(ids(await s.call({ token: "national" }, "GET", `/audit/${p}`)), want, `${auditDemo} ${p}`); }
});
test("the service hands out the page and every part it names, to people who are signed in", async (t) => {
  const s = await setup({ signIn: "token", verify, people }); t.after(s.stop); const get = (p, r) => s.call(r && { token: r }, "GET", p), html = await get("/audit.html", "district");
  assert.equal(html.status, 200); assert.match(html.headers.get("content-type"), /^text\/html/); assert.equal(html.headers.get("content-disposition"), "inline");
  const text = html.body.toString(), parts = [...text.matchAll(/(?:src|href)="([\w-]+\.(?:js|css))"/g)].map((m) => m[1]); assert.deepEqual(parts.sort(), ["audit-tabs.js", "audit.css", "audit.js"]);
  for (const p of ["audit.html", ...parts]) { const r = await get(`/${p}`, "district"); assert.equal(r.status, 200, p); assert.ok(r.body.equals(readFileSync(new URL("../audit/" + p, import.meta.url))), p); assert.equal((await get(`/${p}`)).status, 401, p); }
  assert.equal((await get("/auditXhtml", "district")).status, 404); assert.equal((await get("/routes.mjs", "district")).status, 404);
});
test("nothing recorded yet is said, not taken for a fault", async (t) => {
  for (const dir of [join(tmpdir(), "hack-asked-that-is-not-there"), mkdtempSync(join(tmpdir(), "hack-asked-"))]) { const get = await start(t, dir); for (const p of ["queries", "sql"]) { const r = await get("national", `/audit/${p}`); assert.equal(r.status, 200); assert.equal(r.body.recorded, false); assert.deepEqual(r.body.entries, []); } }
});
