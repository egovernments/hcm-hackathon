// Whoever may not see the query gets no field that holds it, whatever the data service calls that field.   node --test test/explained.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { explained } from "../server/explained.mjs";

const X = { ok: true, sql: "SELECT a FROM t", native: "SELECT a FROM t", params: ["HCMDEMO"], source: "clickhouse", entities: ["performance"], approximate: false, later: { text: "SELECT" } };
test("without the right: no query in any field, known or new", () => { const y = explained({ sql: false }, X); assert.deepEqual(y, { ok: true, entities: ["performance"], approximate: false }); assert.doesNotMatch(JSON.stringify(y), /SELECT|HCMDEMO/); });
test("nobody known: the same as without the right", () => assert.deepEqual(explained({}, X), explained({ sql: false }, X)));
test("with the right: everything as it came", () => assert.deepEqual(explained({ sql: true }, X), X));
test("a refusal keeps its reason", () => assert.deepEqual(explained({ sql: false }, { ok: false, code: "NOT_PERMITTED", error: "No.", native: "x" }), { ok: false, code: "NOT_PERMITTED", error: "No." }));
test("both ways to ask go through it", () => { const s = readFileSync(new URL("../server/server.mjs", import.meta.url), "utf8"); assert.equal(s.match(/what === "explain"/g).length, 2); assert.equal(s.match(/what === "explain"[^\n]*explained\(who, /g)?.length, 2); });
