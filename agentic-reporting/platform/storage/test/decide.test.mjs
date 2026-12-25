// Who may have which file (lib/decide.mjs), with the access policy as it is and a small made-up list of files. Needs no service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimsOf, loadPolicy, resolve, tableColumns } from "../../access/lib/policy.mjs";
import { columnsMark, copyKey, datasetFor, fileColumns, outOfDate, reportFor } from "../lib/decide.mjs";

const P = loadPolicy(), NOW = new Date("2026-12-23T12:00:00Z");
const person = (role, area, campaigns = ["*"], tenant = "HCMDEMO") => {
  const who = resolve(P, claimsOf({ username: role, roles: [role], areas: area ? [area] : [], campaigns }, tenant), { now: NOW });
  assert.equal(who.ok, true, `${role}: ${who.text}`); return who;
};
const national = person("national", "*"), state = person("state", "Zemebodor"), analyst = person("analyst", "Zemebodor"), district = person("district", "Zemebodor/Belepim"),
  supervisor = person("supervisor", "Zemebodor/Belepim/Triavizu"), partner = person("partner", "Zemebodor"), admin = person("admin");
const refusal = (fn) => { try { fn(); } catch (e) { return [e.status, e.code]; } return "allowed"; };

// tenantid is the country, the way the rows name it.
const T = "fact_performance", COLUMNS = ["tenantid", "date", "campaign", "state", "lga", "ward", "records", "treated"];
const file = (o) => ({ tenant: "ng.state", campaign: "smc_2026", campaign_name: "SMC 2026", cycle: 1, state: "Zemebodor", sha256: "a".repeat(64), ...o });
const FILES = [file(), file({ cycle: 2, sha256: "b".repeat(64) }), file({ state: "Kelerizu", sha256: "c".repeat(64) }), file({ campaign: "nets_2026", campaign_name: "Bed nets 2026", sha256: "d".repeat(64) }), file({ tenant: "xx.other", sha256: "e".repeat(64) })];
const manifest = (o = {}) => { const columns = (o.columns ?? COLUMNS).map((name) => ({ name })); return { rows: "ng.state", tables: [{ name: o.name ?? T, columns, files: FILES, file_columns: fileColumns(P, "ng.state", o.name ?? T, columns.map((c) => c.name)), ...o.table }] }; };
const get = (who, o = {}, m = manifest(o)) => datasetFor(who, m, o.name ?? T, { P, ...o.ask });
const ids = (d) => d.files.map((f) => f.sha256[0]).join("");

test("only roles that may download get a dataset at all", () => {
  for (const who of [state, analyst]) assert.equal(refusal(() => get(who)), "allowed", who.role);
  for (const who of [national, district, supervisor, partner, admin]) assert.deepEqual(refusal(() => get(who)), [403, "ACTION"], who.role);
});
test("a person gets the files of their own country, state and campaigns", () => {
  assert.equal(ids(get(state)), "abd");
  assert.equal(ids(get(person("state", "Kelerizu"))), "c");
  assert.equal(ids(get(person("state", "Zemebodor", ["SMC 2026"]))), "ab");
  assert.equal(ids(get(state, { ask: { campaign: "smc_2026", cycle: 2 } })), "b");
  assert.equal(ids(get(state, { ask: { campaign: "nets_2026" } })), "d");
  assert.deepEqual(refusal(() => get(state, { table: { files: FILES.slice(2, 3) } })), [404, "EMPTY"]);
});
test("a table that isn't there and one that isn't for you get the same answer", () => {
  const no = (fn) => { try { fn(); } catch (e) { return [e.status, e.code, e.message]; } return "allowed"; };
  const missing = no(() => datasetFor(state, manifest(), "fact_nothing", { P })), closed = no(() => get(state, { name: "not_in_the_policy", table: { file_columns: COLUMNS } }));
  assert.equal(missing[0], 404); assert.deepEqual(closed, missing);
});
test("a file that covers more than the person's place is copied for them, and never given as it is", () => {
  assert.equal(get(state).copy, null, "a whole state needs no copy");
  const d = get({ ...state, places: [{ state: "Zemebodor", lga: "Belepim" }] });
  assert.match(d.copy.why, /places are smaller than a state/); assert.match(d.copy.where, /Belepim/);
});
test("a table without the columns that name a place isn't offered to somebody with a place", () => {
  assert.deepEqual(refusal(() => get(state, { columns: ["tenantid", "date", "campaign", "records", "treated"] })), [404, "ROWS"]);
});
test("a column nobody may have stays out of the files and stops a file that holds it", () => {
  const secret = P.data.columns.nobody[0], all = [...COLUMNS, secret];
  assert.ok(!fileColumns(P, "ng.state", T, all).includes(secret)); assert.deepEqual(fileColumns(P, "ng.state", T, all), COLUMNS);
  const old = manifest({ table: { file_columns: all } });
  assert.deepEqual(outOfDate(P, old), [{ table: T, more: true }]);
  assert.deepEqual(refusal(() => get(state, {}, old)), [503, "REMAKING"]);
  assert.deepEqual(outOfDate(P, manifest({ columns: all })), [{ table: T, more: true }], "even when the list of the file's columns leaves it out");
});
test("a file that lacks a column is remade, and may be used until then", () => {
  const m = manifest({ table: { file_columns: COLUMNS.slice(0, -1) } });
  assert.deepEqual(outOfDate(P, m), [{ table: T, more: false }]);
  assert.deepEqual(get(state, {}, m).columns, COLUMNS.slice(0, -1), "and the answer doesn't promise the missing one");
  assert.deepEqual(outOfDate(P, manifest()), []);
});
test("a column that one of two roles may not have is left out in a copy for that role only", () => {
  const Q = { ...P, data: structuredClone(P.data) }, all = [...COLUMNS, "distributor"]; Q.data.roles.state.hidden.push("distributors");
  const file_columns = fileColumns(Q, "ng.state", T, all); assert.deepEqual(file_columns, all, "the file holds it, because the analyst may have it");
  const m = manifest({ columns: all, table: { file_columns } }), ask = (who) => datasetFor(who, m, T, { P: Q });
  assert.equal(ask(analyst).copy, null); assert.ok(ask(analyst).columns.includes("distributor"));
  const d = ask(state); assert.deepEqual(d.columns, COLUMNS); assert.equal(d.copy.why, "distributor left out"); assert.match(d.copy.where, /state = 'Zemebodor'/);
});
test("a file holds what the roles that may download it get, in its own country, and nothing for the others", () => {
  const Q = { ...P, data: structuredClone(P.data) }, all = [...COLUMNS, "distributor"]; for (const r of ["state", "analyst"]) Q.data.roles[r].hidden.push("distributors");
  assert.ok(tableColumns(Q, "HCMDEMO", "district", T, all).includes("distributor"), "a district officer may see it, but not download the file");
  assert.deepEqual(fileColumns(Q, "ng.state", T, all), COLUMNS); assert.deepEqual(fileColumns(P, "nowhere", T, all), []);
});
test("a copy is only shared by people who get the same rows and columns", () => {
  const at = (area, lga, columns = COLUMNS) => { const who = { ...state, places: [{ state: area, lga }] }, d = get(who, { table: { file_columns: columns } }); return copyKey(who, d, FILES[0]); };
  const a = at("Zemebodor", "Belepim"); assert.equal(at("Zemebodor", "Belepim"), a); assert.match(a, /^ng\.state\/copies\/[0-9a-f]{32}\/fact_performance\.parquet$/);
  assert.notEqual(at("Zemebodor", "Kelodor"), a, "another place"); assert.notEqual(at("Zemebodor", "Belepim", COLUMNS.slice(0, -1)), a, "other columns");
  const d = get({ ...state, places: [{ state: "Zemebodor", lga: "Belepim" }] }); assert.notEqual(copyKey(state, d, FILES[1]), copyKey(state, d, FILES[0]), "another file");
  assert.notEqual(columnsMark(COLUMNS), columnsMark(COLUMNS.slice(1)));
});

const opens = (who, key, action = "view") => { const r = refusal(() => reportFor(who, key, action, P)); return r === "allowed" ? "yes" : r.join(" "); };
const NO = "404 REPORT", STATE = "ng.state/internal/Zemebodor/a.pdf", DISTRICT = "ng.state/internal/Zemebodor/Belepim/a.pdf", WARD = "ng.state/internal/Zemebodor/Belepim/Triavizu/a.pdf", PARTNER = "ng.state/partner/Zemebodor/a.pdf";
test("a made document opens for the people whose place covers it, and nobody else", () => {
  const want = [[national, "yes", "yes", "yes", NO], [state, "yes", "yes", "yes", NO], [analyst, "yes", "yes", "yes", NO], [district, NO, "yes", "yes", NO], [supervisor, NO, NO, "yes", NO], [partner, NO, NO, NO, "yes"], [admin, NO, NO, NO, NO],
    [person("state", "Kelerizu"), NO, NO, NO, NO], [person("district", "Zemebodor/Kelodor"), NO, NO, NO, NO], [person("partner", "Tovunambo"), NO, NO, NO, NO], [person("state", "Zemebodor", ["*"], "HCMOTHER"), NO, NO, NO, NO]];
  for (const [who, ...answers] of want) assert.deepEqual([STATE, DISTRICT, WARD, PARTNER].map((k) => opens(who, k)), answers, `${who.role} ${JSON.stringify(who.places)} ${who.rows}`);
});
test("an address that isn't exactly one of the policy's folders opens nothing", () => {
  for (const key of ["ng.state/internal/Zemebodor/../Kelerizu/a.pdf", "ng.state/internal/Zemebodor//a.pdf", "/ng.state/internal/Zemebodor/a.pdf", "ng.state/internal/a.pdf", "ng.state/internal/Zemebodor/Belepim/Triavizu/x/a.pdf", "ng.state/other/Zemebodor/a.pdf", "ng.state/internal/Zemebodor/.hidden", "ng.state/internal/Zemebodor/a%2Fb.pdf", "ng.state/internal/Zemebodor/a\\b.pdf", "", undefined]) assert.equal(opens(national, key), NO, String(key));
  assert.deepEqual(reportFor(state, STATE, "view", P), { key: STATE, name: "a.pdf" });
});
test("putting a document there needs the right to save as well", () => {
  const Q = { ...P, data: structuredClone(P.data) }; Q.data.actions.save.who = Q.data.actions.save.who.filter((r) => r !== "district");
  const who = resolve(Q, claimsOf({ username: "district", roles: ["district"], areas: ["Zemebodor/Belepim"], campaigns: ["*"] }, "HCMDEMO"), { now: NOW });
  assert.equal(refusal(() => reportFor(who, DISTRICT, "view", Q)), "allowed"); assert.deepEqual(refusal(() => reportFor(who, DISTRICT, "upload", Q)), [403, "ACTION"]);
  assert.equal(opens(district, DISTRICT, "upload"), "yes");
});
