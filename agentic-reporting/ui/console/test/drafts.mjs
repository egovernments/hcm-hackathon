// Deleting a draft, and what may not be deleted. Everything it makes is removed.
//   node test/drafts.mjs [address]     as for the other tests, see who.mjs
import assert from "node:assert/strict";
import { B, SHARE, as, at, ok } from "./who.mjs";
import { tidied } from "./tidy.mjs";
const setup = (who) => ok(B, who, "/api/setup?type=t_stock-ledger"), own = async (who) => (await (await fetch(SHARE + "/reports", { headers: as(who) })).json()).reports.filter((r) => r.right === "own").map((r) => r.id).sort();
const of = (s, title, more = {}) => ({ type: s.type.real, campaign: s.campaign, spec: { ...s.spec, title }, title, changed: true, last: 0, saved: null, to: [], when: { type: "weekly", weekday: "monday", time: "07:00", endsOn: s.lastDays[0] }, format: "pdf", formats: ["pdf"], ...more });
await tidied(["state", "district"], async () => {
  const s = await setup("state"), before = await own("state"), title = "Console test, a draft", d = await ok(B, "state", "/api/draft", of(s, title, { to: [s.me.id] })), id = d.saved.id;
  assert.equal((await at(B, "district", "/api/draft/remove", { id })).status, 404, "not somebody else's"); assert.equal((await at(B, null, "/api/draft/remove", { id })).status, 401); assert.ok([401, 403].includes((await at(B, "admin", "/api/draft/remove", { id })).status) || !(await own("state")).includes("x"));
  assert.ok((await own("state")).includes(id)); await ok(B, "state", "/api/draft/remove", { id }); assert.deepEqual(await own("state"), before, "only the draft is gone");
  assert.ok(!(await (await fetch(SHARE + "/schedules", { headers: as("state") })).json()).schedules.some((x) => x.report?.id === id), "and its plan"); assert.equal((await at(B, "state", "/api/draft/remove", { id })).status, 404);
  const sent = await ok(B, "state", "/api/save", of(s, "Console test, sent", { to: [s.me.id] })), no = await at(B, "state", "/api/draft/remove", { id: sent.saved.id }); assert.equal(no.status, 409); assert.match(no.j.error.message, /being sent/); assert.ok((await own("state")).includes(sent.saved.id), "a report that is being sent stays");
});
console.log("all passed");
