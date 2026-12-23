// The check that coverage is there for each role. It must fail when a figure is missing, or when a partner gets one that is closed to them.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { privateCopy } from "./copy.mjs";

const VALUE = { ok: true, data: { rows: [{ group: "x", value: 0.835 }] } }, EMPTY = { ok: true, data: { rows: [{ group: "x", value: null }] } }, NO = { ok: false, code: "HIDDEN" };
let copy, server, asked, change;
before(async () => {
  copy = privateCopy();
  copy.write("matrix/tokens.mjs", "export const token = async (tenant, user) => user;\n");
  server = createServer(async (req, res) => {
    let body = ""; for await (const x of req) body += x;
    const user = req.headers.authorization.replace("Bearer ", ""), names = Object.keys(JSON.parse(body).queries);
    asked.push(user);
    const usual = Object.fromEntries(names.map((n) => [n, n === "no" && user === "partner" ? NO : VALUE])), results = { ...usual, ...change[user] };
    res.end(JSON.stringify(change[user] === "refused" ? { error: "no" } : { results }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
});
after(() => { server.close(); copy.remove(); });
const check = (what = {}) => new Promise((done) => {
  asked = []; change = what;
  execFile(process.execPath, [join(copy.root, "data-service/coverage.mjs"), `http://127.0.0.1:${server.address().port}`], (e, out) => done({ code: e?.code ?? 0, out }));
});

test("it asks as every role with figures, and is content when all is as it should be", async () => {
  const r = await check();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(new Set(asked), new Set(["national", "state", "state-2", "district", "supervisor", "analyst", "partner"]));
});
test("a missing coverage for one role is found", async () => {
  for (const ach of [NO, EMPTY, { ok: true, data: { rows: [] } }]) assert.deepEqual([(await check({ district: { ach } })).code, asked.length], [1, 7]);
  assert.equal((await check({ "state-2": { net: NO } })).code, 1, "the second state has bed nets only");
});
test("a partner who sees the treated without a target is found, and a role that no longer does", async () => {
  assert.match((await check({ partner: { no: VALUE } })).out, /1 wrong/);
  assert.equal((await check({ supervisor: { no: NO } })).code, 1);
});
test("a service that refuses everything isn't taken for a good one", async () => { assert.equal((await check({ state: "refused" })).code, 1); });
