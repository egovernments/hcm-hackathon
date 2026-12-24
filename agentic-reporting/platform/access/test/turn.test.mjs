import assert from "node:assert/strict"; import { createServer, request } from "node:http"; import { test } from "node:test";
import { rightsKey } from "../data-service/keep.mjs"; import { turnHeader } from "../data-service/turn.mjs";
const A = "t_0f8fad5b-d9cb-469f-a165-70867728950e";
test("the number of a question passes in its one form", () => assert.deepEqual(turnHeader({ "x-turn": A, authorization: "secret" }), { "x-turn": A }));
test("anything else is dropped, never cut or mended", () => {
  for (const w of [undefined, "", "t_", A.toUpperCase(), A.slice(2), `${A} `, ` ${A}`, `${A}\n`, `${A}, ${A}`, `${A}&readonly=0`, "Bintu", "x".repeat(9000), [A], 7, null]) assert.deepEqual(turnHeader({ "x-turn": w }), {}, JSON.stringify(w)?.slice(0, 60));
  assert.deepEqual(turnHeader({}), {}); assert.deepEqual(turnHeader(undefined), {});
});
test("sent twice, it isn't one number any more", async () => {
  const s = createServer((req, res) => res.end(JSON.stringify(turnHeader(req.headers)))); await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const get = (x) => new Promise((ok, no) => request({ port: s.address().port, host: "127.0.0.1", headers: { "x-turn": x }, agent: false }, (r) => { let t = ""; r.on("data", (d) => { t += d; }); r.on("end", () => ok(JSON.parse(t))); }).on("error", no).end());
  assert.deepEqual([await get(A), await get([A, A])], [{ "x-turn": A }, {}]); s.close();
});
test("what is kept doesn't depend on it", () => {
  const as = { "x-hcm-roles": "district", "x-hcm-tenant": "HCMDEMO", "x-hcm-user": "x" }, key = (h) => rightsKey("HCMDEMO", "internal", h, "person", "p", "d");
  assert.equal(key(as), key({ ...as })); assert.notEqual(key(as), key({ ...as, ...turnHeader({ "x-turn": A }) })); // so the number is put on after the key is made: see server.mjs
});
