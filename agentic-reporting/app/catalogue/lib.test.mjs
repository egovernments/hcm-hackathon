// node --test lib.test.mjs
// The catalogue marks something as working only after asking the data service. Here a small stand-in answers, on this machine only.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, beforeEach, test } from "node:test";

let answer, asked = [];
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x"), q = JSON.parse(u.searchParams.get("q") ?? "null"), what = u.pathname.split("/").at(-1); asked.push({ what, q, now: u.searchParams.get("now") });
  const [status, body] = answer(what, q); res.writeHead(status).end(typeof body === "string" ? body : JSON.stringify(body));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r)); after(() => { server.close(); server.closeAllConnections(); });
process.env.LENS_URL = `http://127.0.0.1:${server.address().port}/api/campaign`; process.env.LENS_NOW = "2026-09-01T00:00:00Z"; delete process.env.LENS_CAMPAIGN;
const { campaignFilterOf, explain, getPack, placeProblems, pool, replayFilters, run, runFor } = await import("./lib.mjs");
const PACK = { boards: [{ id: "board" }], catalogue: { entities: [{ key: "e" }], dimensions: [{ key: "d", type: "text" }], measures: [{ key: "m", entity: "e" }] } }, CAMPAIGNS = "type,campaign,n\nSMC,\"SMC, 2026\",9\nITN,ITN 2026,9";
/** The usual answers; `rows` says what an export gives for a query. */
const usual = (rows = () => [200, "n\n5"], ok = () => true) => (what, q) => (what === "campaign" ? [200, PACK] : what === "explain" ? [200, { ok: ok(q) }] : q.dimension === "campaign_type" ? [200, CAMPAIGNS] : rows(q));
const Q = { kind: "value", measure: "m" }, later = globalThis.setTimeout;
/** Leaves out the waits between two tries (150 ms, 300 ms and so on up to 2 s), and only those: fetch has clocks of its own. */
const fast = (t) => t.mock.method(globalThis, "setTimeout", (f, ms, ...more) => later(f, !more.length && (ms === 2000 || ms % 150 === 0) ? 0 : ms, ...more));
beforeEach(() => { asked = []; answer = usual(); });

test("the pack is read by key", async () => { const p = await getPack(); assert.equal(p.board, "board"); assert.equal(p.measures.get("m").entity, "e"); assert.equal(p.dimensions.get("d").type, "text"); assert.ok(p.entities.has("e")); assert.equal(p.measures.get("other"), undefined); });
test("a refused query never counts as an answer, and keeps the reason", async () => {
  for (const status of [400, 401, 403, 404]) {
    answer = usual(() => [status, { error: "not for you" }]); const r = await run(Q); assert.deepEqual([r.ok, r.rows, r.error], [false, 0, `${status} not for you`]); assert.equal(r.lines, undefined);
    assert.equal((await runFor(Q, ["SMC"], "campaign")).ok, false); assert.equal((await runFor(Q, ["SMC"], null)).ok, false);
    const part = await runFor({ kind: "breakdown", measure: "m", dimension: "d" }, ["SMC"], "campaign", { mayBeEmpty: true }); assert.deepEqual([part.ok, part.error], [false, `${status} not for you`], "refused is not the same as empty");
  }
  answer = usual(() => [403, "plain words"]); assert.equal((await run(Q)).error, "403 plain words");
});
test("an answer comes back as rows, asked for the fixed day", async () => {
  answer = usual(() => [200, "\uFEFFplace,n\nA,1\nB,2\n"]); const r = await run(Q); assert.deepEqual([r.ok, r.rows, r.header, r.first, r.lines], [true, 2, "place,n", "A,1", ["A,1", "B,2"]]);
  const last = asked.at(-1); assert.deepEqual([last.what, last.q, last.now], ["export", Q, "2026-09-01T00:00:00Z"]);
});
test("busy is asked again; still busy or broken in the end stops the build and is no refusal", async (t) => {
  fast(t); for (const status of [429, 503]) { let n = 0; answer = usual(() => (++n < 4 ? [status, "wait"] : [200, "n\n5"])); assert.equal((await run(Q)).ok, true); assert.equal(n, 4); }
  answer = usual(() => [500, "broken"]); await assert.rejects(run(Q), /still 500 after 80 tries: broken/); await assert.rejects(runFor(Q, ["SMC"], "campaign"), /still 500/);
});
test("a query is asked about without running it, and an answer nobody can read is a no", async () => {
  assert.equal((await explain(Q)).ok, true); assert.equal(asked.some((a) => a.what === "export"), false);
  answer = usual(undefined, () => false); assert.equal((await explain(Q)).ok, false); answer = () => [200, "<html>"]; assert.equal((await explain(Q)).ok, false);
});
test("narrowed to one campaign by the first split that is accepted, or not at all", async () => {
  const by = (list) => usual(undefined, (q) => list.includes(q.filters.at(-1).dimension)), f = [{ dimension: "d", op: "eq", value: "x" }];
  for (const [list, want] of [[["campaign", "area_campaign"], "campaign"], [["area_campaign"], "area_campaign"], [[], null]]) { answer = by(list); assert.equal(await campaignFilterOf({ ...Q, filters: f }), want); }
  assert.deepEqual(asked[0].q.filters, [...f, { dimension: "campaign", op: "eq", value: "x" }], "the query's own filters stay");
});
test("it works only if every campaign type it claims has rows and a headline figure", async () => {
  const forType = (smc, itn) => usual((q) => [200, q.filters.at(-1).value === "SMC, 2026" ? smc : itn]), both = ["SMC", "ITN"];
  answer = forType("n\n5", "n\n7"); assert.equal((await runFor(Q, both, "campaign")).ok, true); assert.deepEqual(asked.filter((a) => a.what === "export").map((a) => a.q.filters?.at(-1).value).filter(Boolean), ["SMC, 2026", "ITN 2026"]);
  answer = forType("n\n5", "n"); let r = await runFor(Q, both, "campaign"); assert.deepEqual([r.ok, r.error], [false, "no rows for ITN"]);
  const list = { kind: "breakdown", measure: "m", dimension: "d" }; assert.equal((await runFor(list, both, "campaign")).ok, false); assert.equal((await runFor(list, both, "campaign", { mayBeEmpty: true })).ok, true);
  for (const empty of ["", '""', ",3", '"",3']) { answer = forType("n\n5", `n,m\n${empty}\n1,1`); r = await runFor(Q, both, "campaign"); assert.deepEqual([r.ok, r.error], [false, "empty for ITN"]); assert.equal((await runFor(list, both, "campaign")).ok, true); }
  answer = forType("n\n0", "n\n0"); assert.equal((await runFor(Q, both, "campaign")).ok, true, "0 is a figure"); await assert.rejects(runFor(Q, ["Polio"], "campaign"), /no campaign of type Polio/);
  answer = usual(() => [200, "n"]); r = await runFor(Q, both, null); assert.deepEqual([r.ok, r.error], [false, "no rows"]);
});
test("a replayed day asks for its cycle and its days, and nothing later", () => {
  const at = { cycle: "Cycle 2", campaign_day: "Day 03" }, cycle = { dimension: "cycle", op: "eq", value: "Cycle 2" };
  assert.deepEqual(replayFilters("cycle", at), [cycle]); assert.deepEqual(replayFilters("day", at), [cycle, { dimension: "campaign_day", op: "eq", value: "Day 03" }]);
  assert.deepEqual(replayFilters("to date", at), [cycle, { dimension: "campaign_day", op: "in", value: ["Day 01", "Day 02", "Day 03"] }]); assert.deepEqual([replayFilters(undefined, at), replayFilters("day")], [[], []]);
});
test("a replayed section really asks with those filters", async () => {
  await runFor(Q, ["SMC"], "campaign", { replay: "day", days: { SMC: { cycle: "Cycle 1", campaign_day: "Day 02" } } }); assert.deepEqual(asked.at(-1).q.filters.map((f) => [f.dimension, f.value]), [["cycle", "Cycle 1"], ["campaign_day", "Day 02"], ["campaign", "SMC, 2026"]]);
});
test("two spellings of one place are found, and names that say nothing", () => {
  assert.deepEqual(placeProblems(["Belozu", "Belozu", "Triavizu"]), []); assert.deepEqual(placeProblems(["Bélozu", "belozu "]), ['"Bélozu" and "belozu " are one place']);
  for (const name of ["", "Unknown", "NULL", "n/a", "None"]) assert.match(placeProblems([name])[0], /is not a place/);
});
test("a pool keeps the order, does everything once and never more at a time than it may", async () => {
  let now = 0, most = 0; const out = await pool([5, 1, 3, 2, 4, 6], async (x) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, x)); now--; return x * 2; }, 2); assert.deepEqual(out, [10, 2, 6, 4, 8, 12]); assert.equal(most, 2);
});
