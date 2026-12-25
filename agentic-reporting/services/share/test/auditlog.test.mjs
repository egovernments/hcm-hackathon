// Who sees which question and which SQL on the Audit page.
import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { closedNames, queriesFor, seen, sqlFor } from "../audit/log.mjs";
const T = "HCMDEMO", AT = { state: ["Zemebodor"], analyst: ["Zemebodor"], district: ["Zemebodor/Belepim"], supervisor: ["Zemebodor/Belepim"], partner: ["Zemebodor"] }, me = (role, more = {}) => ({ key: `${T}.${role}`, account: `${role}-sub`, tenant: T, role, places: AT[role] ?? [], sql: true, ...more }), ROLES = ["national", "state", "analyst", "district", "supervisor", "partner"];
const CLOSED = closedNames(readFileSync(new URL("../../../platform/access/policy.yaml", import.meta.url), "utf8"));
const line = (role, x = {}) => ({ at: "2026-12-24T05:00:00Z", id: `q-${role}`, tenant: T, person: `${T}.${role}`, role, tool: "v1", how: "token", account: `${role}-sub`, run: null, areas: role === "national" ? [] : ["Zemebodor/Belepim"], fresh: 1, refused: null, status: 200, ms: 41,
  questions: [{ kind: "breakdown", measures: ["treated"], splits: ["ward"], time: { from: "2026-07-02" }, result: "answered", filters: [{ dimension: "lga", op: "eq", value: "Belepim" }, { dimension: "community", op: "eq", value: "SECRET-PLACE" }, { dimension: "distributor", op: "eq", value: "SECRET-CODE" }] }], ...x });
const ALL = [line("national"), line("state"), line("analyst"), line("district"), line("supervisor"), line("partner"), line("district", { id: "q-far", person: `${T}.district-2`, areas: ["Kelerizu/Tovunambo"] }), line("district", { id: "q-other", tenant: "HCMOTHER", person: "HCMOTHER.district" }), line("national", { id: "q-none", tenant: null, person: "nobody", role: null })];
const ids = (who) => queriesFor(who, ALL).entries.map((e) => e.id).sort();
test("everybody sees their own questions and nobody else's, national and state too", () => {
  for (const r of ROLES) { assert.deepEqual(ids(me(r)), [`q-${r}`], r); for (const l of ALL.filter((l) => l.person !== `${T}.${r}`)) assert.equal(seen(me(r), l), null, `${r} and ${l.id}`); }
  for (const r of ["admin", "none", undefined, "constructor"]) assert.deepEqual(ids(me(r)), [], String(r));
  assert.deepEqual(queriesFor(null, ALL).entries, []); assert.deepEqual(ids(me("state", { places: [] })), [], "without a place nobody but national sees anything");
});
test("a filter on another person, or their request's id, opens nothing", () => {
  const S = ALL.map((l) => ({ at: l.at, id: l.id, ok: true, ms: 1, sql: "SELECT 1" }));
  for (const r of ROLES) for (const l of ALL.filter((l) => l.person !== `${T}.${r}`)) {
    const f = { person: l.person, id: l.id, programs: "1" };
    assert.ok(queriesFor(me(r), ALL, f).entries.every((e) => e.id === `q-${r}`), `${r} asks for ${l.id}`); assert.deepEqual(sqlFor(me(r), ALL, S, CLOSED, f).entries, [], `${r} asks for the SQL of ${l.id}`);
  }
});
test("SQL is closed for everybody whose role isn't on the list", () => { for (const r of ROLES) for (const sql of [false, undefined, "yes"]) { const l = line(r), j = sqlFor(me(r, { sql }), [l], [{ at: l.at, id: l.id, ok: true, ms: 1, sql: "SELECT 1" }], CLOSED, { id: l.id }); assert.equal(j.open, false, r); assert.deepEqual(j.entries, [], r); assert.ok(seen(me(r, { sql }), l), "their questions stay"); } });
test("a name given to somebody else opens nothing of the one before", () => {
  for (const r of ROLES) for (const account of ["an-older-sub", null, undefined, ""]) for (const how of ["token", "ticket"]) { assert.equal(seen(me(r), line(r, { how, account })), null, `${r} ${account}`); assert.equal(seen(me(r, { account: undefined }), line(r, { how, account })), null); }
});
test("a role header is not a person: such a line is nobody's own, unless a copy says so", () => {
  for (const r of ROLES) {
    for (const how of ["token", "ticket"]) assert.ok(seen(me(r), line(r, { how })), `${r} ${how}`);
    for (const how of ["demo", "service", null, undefined, "else"]) { const l = line(r, { how }), S = [{ at: l.at, id: l.id, ok: true, ms: 1, sql: "SELECT 1" }]; assert.equal(seen(me(r), l), null, `${r} ${how}`); assert.deepEqual(sqlFor(me(r), [l], S, CLOSED, { id: l.id }).entries, []); assert.equal(Boolean(seen(me(r, { demo: true }), l)), how === "demo", `${r} ${how} on a copy`); }
    for (const l of ALL.filter((l) => l.person !== `${T}.${r}`)) assert.equal(seen(me(r, { demo: true }), { ...l, how: "demo" }), null, "still only their own");
  }
});
test("their own stays whole; whose it is isn't said, it's always the reader's", () => { const e = seen(me("district"), line("district", { turn: "t_1" })); assert.ok(JSON.stringify(e).includes("SECRET-PLACE")); assert.equal(e.turn, "t_1"); assert.equal(e.ms, 41); assert.ok(!("person" in e)); });
test("a field nobody named shows nowhere", () => assert.ok(!JSON.stringify(seen(me("national"), line("national", { rows: 12345, answer: "FIGURE", questions: [{ measures: ["treated"], result: "answered", total: 777 }] }))).match(/12345|FIGURE|777/)));
test("a partner reads no reason and no word of other filters", () => { const e = seen(me("partner"), line("partner", { refused: "TOO_SMALL", questions: [{ ...line("partner").questions[0], result: "HIDDEN_SMALL" }] })), s = JSON.stringify(e); assert.ok(!/TOO_SMALL|HIDDEN_SMALL|SECRET|other/.test(s)); assert.equal(e.outcome, "refused"); assert.ok(!("ms" in e)); });
test("SQL only for the person who asked, never for a partner", () => {
  const S = ALL.map((l) => ({ at: l.at, id: l.id, ok: true, ms: 3, sql: `SELECT '${l.id}'` })).concat({ at: "2026-12-24T05:00:00Z", id: "nobody-knows", ok: true, ms: 1, sql: "SELECT 1" });
  for (const r of ["national", "state", "analyst", "district", "supervisor"]) assert.deepEqual(sqlFor(me(r), ALL, S, CLOSED).entries.map((e) => e.id), [`q-${r}`], r);
  for (const r of ["partner", "admin", undefined]) { const j = sqlFor(me(r), ALL, S, CLOSED); assert.deepEqual(j.entries, [], String(r)); assert.equal(j.open, false); }
  assert.deepEqual(sqlFor(me("district"), ALL, S, CLOSED, { id: "q-national" }).entries, [], "asking for another's id gives nothing");
});
test("their own line counts only if every place in it is still theirs", () => {
  for (const [why, areas] of [["two states", ["Zemebodor/Belepim", "Kelerizu"]], ["a district elsewhere with the state's name", ["Kelerizu/Zemebodor"]], ["a state whose name begins the same", ["Zemebodor West/Belepim"]], ["no limit", []], ["none recorded", null], ["the old text", "Belepim, Zemebodor"]]) assert.equal(seen(me("state"), line("state", { areas })), null, why);
  assert.ok(seen(me("state"), line("state", { areas: ["Zemebodor/Belepim", "Zemebodor/Kelodor"] }))); assert.equal(seen(me("state"), line("state", { areas: null, refused: "NOT_YOURS" })).outcome, "refused");
});
test("own lines from a wider role or other places open nothing any more", () => {
  const now = me("supervisor", { key: `${T}.moved`, account: "moved-sub", places: ["Zemebodor/Belepim/Belozu"] }), before = line("state", { id: "q-old", person: `${T}.moved`, account: "moved-sub", areas: ["Zemebodor"] }), wide = line("supervisor", { id: "q-wide", person: `${T}.moved`, account: "moved-sub", areas: ["Zemebodor/Belepim/Triavizu"] }), fits = line("supervisor", { id: "q-fits", person: `${T}.moved`, account: "moved-sub", areas: ["Zemebodor/Belepim/Belozu"] }), was = line("national", { id: "q-nat", person: `${T}.moved`, account: "moved-sub" });
  const L = [before, wide, fits, was], S = L.map((l) => ({ at: l.at, id: l.id, ok: true, ms: 1, sql: "SELECT 1" }));
  assert.deepEqual(queriesFor(now, L).entries.map((e) => e.id), ["q-fits"]); assert.deepEqual(sqlFor(now, L, S, CLOSED).entries.map((e) => e.id), ["q-fits"]);
});
test("a statement that names a closed column is left out, under any made name", () => {
  const L = [line("national")], sql = (q) => sqlFor(me("national"), L, [{ at: L[0].at, id: L[0].id, ok: true, ms: 1, sql: q }], CLOSED).entries[0].sql;
  for (const n of ["latitude", '"__d___lat"', '"__d_community"', '"distributor"', "visit_time", "mobilenumber"]) assert.equal(sql(`SELECT ${n} FROM t`), null, n);
  assert.equal(sql('SELECT sum("treated") FROM "fact_performance"'), 'SELECT sum("treated") FROM "fact_performance"'); assert.throws(() => sqlFor(me("national"), L, [], new Set())); assert.throws(() => closedNames("columns:\n  nobody: [a]\nfiles:\n"));
});
test("test programs don't push people's questions off the list", () => {
  const many = Array.from({ length: 400 }, (_, i) => line("national", { id: "t" + i, tool: "releasecheck", at: "2026-12-24T06:00:00Z" })), j = queriesFor(me("national"), [line("national"), ...many]);
  assert.deepEqual(j.entries.map((e) => e.id), ["q-national"]); assert.equal(j.programs, 400); assert.equal(queriesFor(me("national"), many, { programs: "1" }).entries.length, 300);
});
test("what our own programs ask for a person is listed; a name nobody knows only on request", () => {
  for (const tool of ["v1", "reading", "chat", "console", "export", "writer", "share", "bridge", "engine"]) assert.equal(queriesFor(me("state"), [line("state", { tool })]).entries.length, 1, tool);
  for (const how of ["token", "ticket"]) { const l = line("state", { tool: null, how }), S = [{ at: l.at, id: l.id, ok: true, ms: 1, sql: "SELECT 1" }]; assert.equal(queriesFor(me("state"), [l]).entries[0].tool, "unnamed"); assert.equal(sqlFor(me("state"), [l], S, CLOSED).entries[0].tool, "unnamed"); assert.equal(queriesFor(me("national"), [l], { programs: "1" }).entries.length, 0, "still only the owner"); }
  { const l = line("state", { tool: null, how: "demo" }), j = queriesFor(me("state", { demo: true }), [l]); assert.equal(j.entries.length, 0); assert.equal(j.programs, 1); }
  for (const tool of ["not known", "releasecheck"]) { const j = queriesFor(me("state"), [line("state", { tool })]); assert.equal(j.entries.length, 0); assert.equal(j.programs, 1); assert.equal(queriesFor(me("state"), [line("state", { tool })], { programs: "1" }).entries.length, 1); }
});
test("a program's own questions are nobody's", () => { const l = line("service", { id: "q-self", person: "service:v1-words", role: null, self: true, areas: [] }); for (const r of ROLES) assert.equal(seen(me(r), l), null, r); });
