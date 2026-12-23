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
