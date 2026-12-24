// Integrations, for a visitor through the public name: the button leads to the reports app's Inbox, never to a private address. For the rehearsal copy.
import assert from "node:assert/strict"; import { request } from "node:http"; import { B, as, ok } from "./who.mjs";
const { OUTSIDE = "setup.trial.test", APP_OUTSIDE = "https://reports.trial.test" } = process.env;
const get = (who, path) => new Promise((done, no) => { const u = new URL(B + path); request({ host: u.hostname, port: u.port, path, headers: { ...as(who), host: OUTSIDE } }, (r) => { let t = ""; r.on("data", (c) => (t += c)).on("end", () => done({ status: r.statusCode, t })); }).on("error", no).end(); });
for (const who of ["state", "district"]) {
  const r = await get(who, "/api/channels"), d = JSON.parse(r.t); assert.equal(r.status, 200); const u = new URL(d.testInbox);
  assert.equal(u.origin, APP_OUTSIDE); assert.equal(u.searchParams.get("next"), "/r/inbox"); assert.equal(d.own, true); assert.doesNotMatch(r.t, /\b(?:100\.|127\.|10\.|localhost)/, "a private address");
  assert.equal((await ok(B, who, "/api/channels")).own, undefined, "inside, the test inbox itself");
}
console.log("from outside the Inbox of the reports app, no private address\nall passed");
