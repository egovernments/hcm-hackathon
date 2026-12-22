import test from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";

const ids = async (s, who) => (await s.call(who, "GET", "/options")).body.people.map((p) => p.id).sort();
test("everybody's list of people holds only whom they may send to; a partner's also whoever shared with them", async (t) => {
  const s = await setup(); t.after(s.stop);
  assert.deepEqual(await ids(s, "partner"), ["partner"]);
  const st = await s.make("state"), pv = await s.make("state", { audience: "partner" });
  assert.equal((await s.call("state", "POST", "/shares", { reportId: pv.id, channel: "app", with: [{ person: "partner" }] })).status, 201);
  assert.deepEqual(await ids(s, "partner"), ["partner", "state"]);
  assert.equal((await s.call("state", "DELETE", `/reports/${pv.id}`)).status, 200); assert.deepEqual(await ids(s, "partner"), ["partner"], "gone with the report");
  const all = await ids(s, "national"), state = await ids(s, "state"), district = await ids(s, "district"), sup = await ids(s, "supervisor");
  assert.ok(all.includes("state-2") && all.includes("district-2"));
  assert.ok(state.includes("district") && state.includes("partner") && !state.includes("state-2"));
  assert.ok(district.includes("state") && !district.includes("district-2") && !district.includes("partner"));
  assert.ok(sup.includes("district") && !sup.includes("state") && !sup.includes("district-2"));
  // ids that aren't on the list are answered like ids that don't exist
  for (const id of ["state-2", "nobody"]) for (const b of [{ channel: "app", with: [{ person: id }] }, { channel: "email", to: [id] }]) {
    const x = await s.call("state", "POST", "/shares", { reportId: st.id, ...b }); assert.equal(x.status, 422); assert.equal(x.body.error.message, `There is nobody called "${id}" you can send to.`); }
});
test("what is set up already stays, also for somebody who is not on the list any more", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state"), when = { type: "daily", time: "18:00" };
  const c = (await s.call("state", "POST", "/schedules", { reportId: r.id, when, channel: "email", to: ["me", "district"], format: "pdf" })).body.schedule;
  s.app.db.run("UPDATE schedules SET recipients = ? WHERE id = ?", JSON.stringify(["state", "state-2"]), c.id);
  s.app.db.run("INSERT INTO shares (id, item_id, channel, who_kind, who, right, by, at) VALUES ('s_old', ?, 'app', 'person', 'state-2', 'view', 'state', '2026-08-01T00:00:00Z')", r.id);
  assert.match(JSON.stringify((await s.call("state", "GET", "/schedules")).body), /state-2/);
  assert.equal((await s.call(["state", "state-2"], "GET", `/reports/${r.id}`)).status, 200);
  assert.equal((await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ person: "state-2" }] })).status, 200);
  assert.equal((await s.call(["state", "state-2"], "GET", `/reports/${r.id}`)).status, 200);
});
test("the menu of demo roles is a fixed list, only while demo roles are on; without a clear setting they are off", async (t) => {
  const { signInFrom } = await import("../config.mjs"), quiet = () => {};
  for (const x of [undefined, "", "BOTH", "on", "true", " both"]) assert.equal(signInFrom(x, quiet), "token"); for (const x of ["both", "token", "header"]) assert.equal(signInFrom(x, quiet), x);
  const nine = ["analyst", "district", "district-2", "national", "partner", "state", "state-2", "supervisor", "supervisor-2"];
  const real = { sub: "real-1", username: "state", email: "state@example.org", displayName: "Name-real (demo)", roles: ["state"], areas: ["Zemebodor"], campaigns: [] };
  const people = async () => ({ HCMDEMO: [real] }), verify = async () => { throw new Error("no token here"); };
  const list = async (s, headers) => { const r = await s.call(null, "GET", "/roles", undefined, headers), j = r.body; return { status: r.status, text: JSON.stringify(j), ids: j.roles.flatMap((x) => x.people.map((p) => p.id)).sort() }; };
  const on = await setup({ signIn: "both", verify, people }); t.after(on.stop);
  const a = await list(on, {}); assert.deepEqual(a.ids, nine); assert.doesNotMatch(a.text, /real-1|Name-|username|@/);
  assert.deepEqual((await list(on, { authorization: "Bearer x" })).ids, []);
  const off = await setup({ signIn: "token", verify, people }); t.after(off.stop);
  for (const h of [{}, { "x-demo-role": "national" }, { authorization: "Bearer x" }]) { const b = await list(off, h); assert.equal(b.status, 200); assert.deepEqual(b.ids, []); }
});
