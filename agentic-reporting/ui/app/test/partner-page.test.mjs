// A partner version on the reading page: whoever may share with partners reads the partner version there, never the internal one.
// services/share/for-file.mjs decides by the permission it is given, and server/from-template.mjs has to pass it on. A merge that brings the first
// without the second turns red here: national and state would silently read their partner versions as internal ones.
import assert from "node:assert/strict"; import http from "node:http"; import { readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { after, before, test } from "node:test";
import { POLICY_FILE } from "../../../platform/access/lib/policy.mjs"; import { describe, person } from "../../../services/share/policy.mjs"; import { useFiles } from "../../../services/share/rules.mjs";

const paper = JSON.parse(readFileSync(new URL("blocks.json", import.meta.url), "utf8")), asked = []; let files, laidOut;
before(async () => {
  useFiles({ policy: POLICY_FILE, applied: join(tmpdir(), "no-such-compiled-policy.json") }); // the policy in Git, never a compiled file that happens to lie here
  files = http.createServer(async (q, a) => { let b = ""; for await (const c of q) b += c; asked.push(JSON.parse(b)); a.end(JSON.stringify(paper)); }); await new Promise((ok) => files.listen(0, "127.0.0.1", ok));
  Object.assign(process.env, { PAGE_FROM_TEMPLATE: "1", EXPORT: `http://127.0.0.1:${files.address().port}` }); ({ laidOut } = await import("../server/from-template.mjs?partner-page"));
});
after(() => { files.close(); useFiles(); });

/** Which version the reading page asks the file service for, when this role opens a report of this audience. */
async function opened(role, audience) {
  const me = JSON.parse(JSON.stringify(describe(person(role)))); // as the sharing service's /me sends it
  const spec = { title: "R", subtitle: "", audience, campaign: "SMC 2026", filters: [], sections: [{ id: "a", title: "T", query: { kind: "value", measure: "m", filters: [] } }] };
  asked.length = 0; assert.ok(await laidOut({ spec, scoped: { spec, limits: [], covers: null } }, { who: { "x-demo-person": role }, me }), "the page came from the file service");
  assert.equal(asked.length, 1); assert.equal(asked[0].role, role); return asked[0].spec.audience;
}

for (const role of ["national", "state"]) test(`${role} opens a partner version and gets the partner version, never the internal one`, async () => assert.equal(await opened(role, "partner"), "partner"));
test("a partner gets the partner version", async () => assert.equal(await opened("partner", "partner"), "partner"));
for (const role of ["district", "supervisor", "analyst"]) test(`${role} may not share with partners and reads a partner version as an internal one`, async () => assert.equal(await opened(role, "partner"), "internal"));
for (const role of ["national", "state", "district"]) test(`${role} opens an internal report and it stays internal`, async () => assert.equal(await opened(role, "internal"), "internal"));
