import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../app.mjs";

const PUBLIC = "https://reports.example.org", INSIDE = "http://127.0.0.1:8518";
async function links(t, publicUrl) {
  const app = await makeApp({ signIn: "both", people: async () => [], verify: async () => null, dbPath: join(mkdtempSync(join(tmpdir(), "share-link-")), "t.db"), cataloguePath: "/none", ...(publicUrl && { publicUrl }), mailer: { async send() {} }, tickets: null, log: () => {} }); t.after(() => app.db.close());
  const made = (p) => app.store.create(p, "report", { spec: { title: "One", campaign: "SMC 2026", audience: "internal", sections: [{ title: "Text", show: "text", text: "Words" }] } }).link;
  const demo = { id: "state", role: "state", tenant: "demo", area: "Zemebodor", label: "State" }, real = { id: "HCMDEMO:1", role: "state", tenant: "HCMDEMO", area: "Zemebodor", label: "State", signedIn: true };
  return [made(demo), made(real)].map((x) => x.replace(/r_[a-z0-9]+$/, "ID"));
}
test("people with a real sign-in get the public address, made-up people the inside one", async (t) => { assert.deepEqual(await links(t, PUBLIC), [`${INSIDE}/r/ID`, `${PUBLIC}/r/ID`]); });
test("without a public address everybody has the inside one, as before", async (t) => { assert.deepEqual(await links(t), [`${INSIDE}/r/ID`, `${INSIDE}/r/ID`]); });
test("the old report address answers a browser that comes here itself, not one of our apps", async (t) => {
  const app = await makeApp({ signIn: "both", people: async () => [], verify: async () => null, dbPath: join(mkdtempSync(join(tmpdir(), "share-old-")), "t.db"), cataloguePath: "/none", mailer: { async send() {} }, tickets: null, log: () => {} });
  await new Promise((ok) => app.server.listen(0, "127.0.0.1", ok)); t.after(() => { app.server.close(); app.db.close(); });
  const get = (path, headers = {}) => fetch(`http://127.0.0.1:${app.server.address().port}${path}`, { headers, redirect: "manual" });
  const direct = await get("/r/r_12345678?v=2"); assert.equal(direct.status, 302); assert.equal(direct.headers.get("location"), `${INSIDE}/r/r_12345678?v=2`);
  for (const path of ["/r/r_12345678", "/r/r_12345678?as=state", "/%72/r_12345678/"]) for (const who of [{}, { "x-demo-role": "state" }]) {
    const r = await get(path, { "x-app": "v1", ...who }), text = await r.text(); assert.equal(r.status, who["x-demo-role"] ? 404 : 401, path); assert.equal(r.headers.get("location"), null); assert.doesNotMatch(text, /127\.0\.0\.1|:85\d\d/);
  }
});
