// A filter whose value the reader may not know comes without it: { dimension, op, closed: true }. It is said, kept, and never asked or guessed.
import assert from "node:assert/strict"; import { after, test } from "node:test"; import http from "node:http"; import path from "node:path"; import { mkdtempSync, readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { pathToFileURL } from "node:url"; import { build } from "esbuild";
const app = path.join(import.meta.dirname, ".."), shut = { dimension: "community", op: "eq", closed: true }, src = (f) => readFileSync(path.join(app, f), "utf8");
globalThis.localStorage ??= { getItem: () => null, setItem() {} }; globalThis.location ??= { hash: "", search: "", origin: "http://x", pathname: "/" }; globalThis.setInterval = () => ({ unref() {} }); delete globalThis.BroadcastChannel;
const out = path.join(mkdtempSync(path.join(tmpdir(), "closed-")), "m.mjs"); await build({ absWorkingDir: app, entryPoints: ["src/lib.ts"], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent", alias: { react: "preact/compat" } });
const lib = await import(pathToFileURL(out)), { closedSays, hasClosed } = await import("../src/closed.mjs"), pack = { dimensions: new Map([["community", { key: "community", label: "Community" }]]), measures: new Map(), entities: new Map() };
let stored; const share = http.createServer(async (req, res) => { let b = ""; for await (const c of req) b += c; if (req.method === "PUT") stored = JSON.parse(b).spec; res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ report: { id: "r_1", version: 2, spec: stored } })); });
await new Promise((r) => share.listen(0, "127.0.0.1", r)); after(() => share.close()); process.env.SHARE = `http://127.0.0.1:${share.address().port}`;

test("it is said in words, without 'undefined', and names no place", () => {
  assert.equal(lib.filterWords(pack, shut), "community is limited to a choice not open to you"); assert.deepEqual(lib.areaOf([{ dimension: "state", op: "eq", value: "Zemebodor" }, { dimension: "ward", op: "eq", closed: true }]), ["Zemebodor"]);
  assert.match(closedSays([shut, shut], () => "community"), /^This report is limited by community to a choice/); assert.equal(closedSays([{ dimension: "community", op: "eq", value: "x" }], String), ""); assert.equal(hasClosed(undefined), false);
});
test("a figure under it is refused, never asked without the filter", async () => {
  let asked = 0; const real = globalThis.fetch; globalThis.fetch = async () => { asked++; throw new Error("asked"); };
  for (const [own, all] of [[[shut], []], [[], [shut]]]) { const r = await lib.runSection(pack, { kind: "value", measure: "treated", filters: own }, all); assert.equal(r.result.code, "CLOSED"); assert.deepEqual(r.notNarrowed, []); }
  globalThis.fetch = real; assert.equal(asked, 0);
});
test("the servers' two ways to the data service refuse it as well, and the reading page doesn't take the report for the whole campaign", () => {
  assert.match(src("server/server.mjs"), /function ask\(who, q, now, urgent\) \{\n  if \(hasClosed\(q\?\.filters\)\) return/); const read = src("server/read.mjs");
  assert.match(read, /if \(shut\.length\) return \{ \.\.\.await questions\(/); assert.match(read, /const why = shut \|\|/); assert.match(read, /notes: \[about\.shut, /);
});
test("saving sends it back as it came, on the report and on a part", async () => {
  const { saveCopy } = await import("../server/setup/save.mjs"), { catalogue } = await import("../server/setup/dates.mjs"), campaign = catalogue().periods.find((p) => p.campaign)?.campaign, camp = { dimension: "campaign", op: "eq", value: campaign };
  const was = { title: "Mine", campaign, audience: "internal", filters: [camp, shut], sections: [{ id: "a", title: "Treated", show: "kpi", query: { kind: "value", measure: "treated", filters: [shut] } }] };
  for (const last of [undefined, 0, 7]) { stored = was; await saveCopy({ headers: {} }, {}, { saved: { id: "r_1", version: 1 }, changed: true, campaign, last, spec: { ...structuredClone(was), title: "New" } }); assert.deepEqual(stored.filters, [camp, shut], `last: ${last}`); assert.deepEqual(stored.sections[0].query.filters.filter((f) => f.dimension === "community"), [shut], `last: ${last}`); }
});
test("what the setup explains about a part says it too", async () => {
  const { explain } = await import("../server/setup/explain.mjs"), { catalogue } = await import("../server/setup/dates.mjs"), cat = catalogue(), q = { kind: "value", measure: "treated", filters: [] };
  const text = JSON.stringify(explain({ id: "a", title: "Treated", show: "kpi", query: q }, { cat, spec: { filters: [shut], sections: [] }, upTo: null })); assert.match(text, /limited to a choice not open to you/); assert.ok(!/undefined/.test(text), text.slice(0, 300));
});
test("without a Superset draft no hint says to change the dashboard", () => assert.match(src("src/superset/index.tsx"), /its = draftOf\(page\)\?\.head\.filters, loose = its && /));
// A place that isn't there equals a value that isn't there: such a filter was taken for the person's own area, and dropped.
test("it never counts as the person's own area: no rows are worked out without it, and a type made from the report keeps it", async () => {
  const { basis } = await import("../server/setup/rows.mjs"), camp = { dimension: "campaign", op: "eq", value: "SMC 2026" }, q = { kind: "value", measure: "target_achievement", filters: [camp] };
  for (const code of ["*", "Zemebodor", "Zemebodor|Belepim"]) { const me = { area: { code } }; assert.ok(basis({ query: q }, { filters: [] }, me), "without it there are rows"); for (const dimension of ["state", "lga", "ward", "facility", "community"]) assert.equal(basis({ query: q }, { filters: [{ dimension, op: "eq", closed: true }] }, me), null, `${code}, ${dimension}`); }
  assert.match(src("server/setup/types.mjs"), /mine = \(f\) => !isClosed\(f\) && /);
});
