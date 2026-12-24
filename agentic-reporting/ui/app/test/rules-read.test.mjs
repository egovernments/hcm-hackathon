// Whoever publishes new access rules can ask whether this app reads them.
import test from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { answer, rulesRead } from "../server/rules-read.mjs"; import { loadPolicy, POLICY_FILE } from "../../../platform/access/lib/policy.mjs";
test("yes with the rules as they are; no with a broken file, another shape or none, and never the reason", () => {
  assert.deepEqual(rulesRead(), [200, { ok: true }]); const dir = mkdtempSync(join(tmpdir(), "rules-read-")), f = join(dir, "policy.yaml"), no = [503, { ok: false }];
  try {
    assert.deepEqual(rulesRead(() => loadPolicy(f)), no); const text = readFileSync(POLICY_FILE, "utf8");
    writeFileSync(f, text); assert.deepEqual(rulesRead(() => loadPolicy(f)), [200, { ok: true }]); // read afresh: no restart in between
    writeFileSync(f, `${text}\nsomething_new: true\n`); assert.deepEqual(rulesRead(() => loadPolicy(f)), no); writeFileSync(f, "roles: ["); assert.deepEqual(rulesRead(() => loadPolicy(f)), no);
  } finally { rmSync(dir, { recursive: true }); }
});
test("the server answers there", () => assert.match(readFileSync(new URL("../server/server.mjs", import.meta.url), "utf8"), /p === "\/healthz\/rules"\) return await part\(res, "rules-read", "answer", res\)/));
test("the answer carries the code and says nothing else", () => { const got = {}; answer({ writeHead: (c) => { got.code = c; }, end: (b) => { got.body = b; } }); assert.deepEqual(got, { code: 200, body: '{"ok":true}' }); });
test("roles go out without the people who hold them, in both places", async () => { const { noPeople } = await import("../server/ours.mjs");
  assert.deepEqual(noPeople([{ id: "state", people: ["a"] }]), [{ id: "state" }]); assert.equal(noPeople(undefined), undefined);
  assert.equal(readFileSync(new URL("../server/server.mjs", import.meta.url), "utf8").match(/roles: noPeople\(/g).length, 2); });
