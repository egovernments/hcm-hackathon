// A suggestion of the assistant takes the same named changes as a hand does, and its dates belong to the report. What the assistant answers
// here is written the way its applyChanges writes it (reports.ts): dates go into every part, a cycle chosen before goes away.
import assert from "node:assert/strict"; import test from "node:test"; import { build } from "esbuild";
const out = await build({ stdin: { contents: 'export { adopt } from "./src/adopt.ts"; export { alike, between, run } from "./src/ops.ts"; export { setDates } from "./src/dates.ts";', resolveDir: new URL("..", import.meta.url).pathname, loader: "ts" }, bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], resolveExtensions: [".ts", ".tsx", ".mjs", ".js", ".json"], alias: { react: "preact/compat", "react-dom": "preact/compat" }, logLevel: "error", absWorkingDir: new URL("..", import.meta.url).pathname });
globalThis.localStorage ??= { getItem: () => null, setItem() {} }; globalThis.location ??= { hash: "", search: "", origin: "http://x", pathname: "/" }; globalThis.document ??= { cookie: "", documentElement: { dataset: {} }, addEventListener() {} }; globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.setInterval = () => 0; globalThis.BroadcastChannel = class { postMessage() {} addEventListener() {} }; // both would keep this test open: the sign-in looks again every minute, and listens for other tabs
const { adopt, alike, between, run, setDates } = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
const P = (cycle, from, to) => ({ campaign: "C", cycle, from, to, main: { from, to } }), pack = { reports: [], periods: [P("Cycle 1", "2026-07-02", "2026-07-06"), P("Cycle 2", "2026-07-30", "2026-08-03")], asOf: { lastDay: "2026-08-03" }, entities: new Map([["visit", { key: "visit", hasTime: true }]]), measures: new Map(["treated", "refused"].map((k) => [k, { key: k, entity: "visit", overRange: "add" }])), dimensions: new Map() };
const part = (id, measure = "treated", x = {}) => ({ id, title: id, note: "", show: "bar", query: { kind: "breakdown", measure, dimension: "ward" }, ...x }), rep = (...sections) => ({ id: "r", title: "R", subtitle: "", campaign: "C", audience: "internal", filters: [], sections });
const T = (from, end) => ({ from: `${from}T00:00:00Z`, to: `${end}T00:00:00Z` }), dates = (s, time) => ({ ...s, sections: s.sections.map((x) => x.show === "text" ? x : { ...x, query: { ...x.query, filters: [], ...(time ? { time } : { time: undefined }) } }) });
let named = 0, whole = 0; const lead = (a, b) => { const l = between(a, b); if (!l) { whole++; return b; } named++; const r = l.reduce(run, a); assert.ok(alike(r, b)); return r; };

test("dates from the assistant become the report's own, exactly as when chosen by hand", () => {
  const plain = rep(part("a"), part("b", "refused"), { id: "t", title: "Note", note: "", show: "text", query: {}, text: "x" });
  for (const was of [plain, setDates(pack, plain, { from: "2026-07-30", to: "2026-08-03" })]) {
    const got = adopt(pack, was, dates(was, T("2026-07-02", "2026-07-05")), [{ op: "dates" }]), hand = setDates(pack, was, { from: "2026-07-02", to: "2026-07-04" });
    assert.deepEqual(got.range, { from: "2026-07-02", to: "2026-07-04" }); assert.ok(alike(got, hand)); lead(was, got);
    const back = adopt(pack, got, dates(got), [{ op: "dates" }]); assert.equal(back.range, undefined); assert.ok(alike(back, setDates(pack, got, undefined))); lead(got, back);
  }
});
test("a new part takes the report's dates; one that came with days of its own keeps them and says so", () => {
  const was = setDates(pack, rep(part("a")), { from: "2026-07-30", to: "2026-08-03" }), add = (x) => ({ ...was, sections: [...was.sections, x] });
  const free = adopt(pack, was, add(part("n", "refused")), [{ op: "add" }]).sections[1]; assert.equal(free.ownDates, undefined); assert.ok(alike(free.query.time, was.sections[0].query.time));
  const own = adopt(pack, was, add(part("n", "refused", { query: { kind: "breakdown", measure: "refused", dimension: "ward", time: T("2026-07-02", "2026-07-03") } })), [{ op: "add" }]).sections[1]; assert.equal(own.ownDates, true); assert.ok(alike(own.query.time, T("2026-07-02", "2026-07-03")));
});
test("what isn't touched stays the very same part", () => {
  const was = rep(part("a"), part("b"), part("c")), to = structuredClone({ ...was, sections: [was.sections[2], { ...was.sections[0], title: "New" }, part("n", "refused")] }), r = lead(was, to); assert.equal(r.sections[0], was.sections[2]); assert.equal(r.sections[1].title, "New"); assert.deepEqual(was.sections.map((s) => s.id), ["a", "b", "c"]);
});
test("any order, any mix: the named changes lead there", () => {
  let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let k = 0; k < 400; k++) { const was = rep(...Array.from({ length: rnd(7) }, (_, i) => part("p" + i))), l = [...was.sections].filter(() => rnd(4)).map((s) => rnd(3) ? s : { ...s, note: "n" + k }); for (let i = l.length - 1; i > 0; i--) { const j = rnd(i + 1); [l[i], l[j]] = [l[j], l[i]]; } if (rnd(2)) l.splice(rnd(l.length + 1), 0, part("new" + k)); lead(was, { ...was, ...(rnd(2) ? { title: "T" + k } : {}), ...(rnd(2) ? { filters: [{ dimension: "ward", op: "eq", value: "x" }] } : {}), sections: l }); }
});
test("two parts with one name can't be told apart: the report is taken whole, and that is the only time", () => { const before = whole; lead(rep(part("a")), rep(part("a"), part("a", "refused"))); assert.equal(whole - before, 1); assert.equal(whole, 1); assert.ok(named > 400); });
