// Without a last day of the data the page says so. Today's date never stands in for it: the last seven days before today hold nothing, and nobody would see why.
import assert from "node:assert/strict"; import test from "node:test"; import { spawn } from "node:child_process"; import http from "node:http"; import { copyFileSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path"; import { build } from "esbuild";
import { asOfFrom, countsBack } from "../server/settings.mjs";
globalThis.localStorage ??= { getItem: () => null, setItem() {} }; globalThis.location ??= { hash: "", search: "", origin: "http://x", pathname: "/" }; globalThis.document ??= { cookie: "", documentElement: { dataset: {} }, addEventListener() {} }; globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.setInterval = () => 0; globalThis.BroadcastChannel = class { postMessage() {} addEventListener() {} }; // both would keep this test open: the sign-in looks again every minute, and listens for other tabs
const app = path.join(import.meta.dirname, ".."), dir = mkdtempSync(path.join(tmpdir(), "last-day-")), day = new Date().toISOString().slice(0, 10);
const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s.address().port))), free = async () => { const s = http.createServer(), p = await listen(s); await new Promise((ok) => s.close(ok)); return p; };
/** The app itself over a stand-in data service. `it.days` is what that knows of days; every question it gets is kept. */
let n = 0;
async function start(t) {
  const it = { days: [], asked: [], book: path.join(dir, `book-${++n}.json`) }, json = (res, d) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(d)); };
  const share = http.createServer((q, res) => json(res, { me: { id: q.headers["x-demo-role"], role: q.headers["x-demo-role"], area: { code: "*" }, limits: {} } }));
  const data = http.createServer(async (q, res) => {
    let b = ""; for await (const c of q) b += c; if (!b) return json(res, { catalogue: { measures: [{ key: "tasks", label: "Visits", entity: "visit", nature: "adds" }], dimensions: [], entities: [{ key: "visit", hasTime: true }], reports: [] } });
    const { now, queries } = JSON.parse(b); it.asked.push(...Object.values(queries).map((x) => ({ now, who: q.headers["x-demo-role"], ...x }))); json(res, { results: Object.fromEntries(Object.entries(queries).map(([k, x]) => [k, { ok: true, data: { rows: x.kind === "series" ? it.days.map((d) => ({ group: d, value: 3, count: 3 })) : [{ group: "tasks", value: 7, count: 7 }] } }])) });
  });
  copyFileSync(path.join(app, "../../app/catalogue/catalogue.json"), it.book); assert.ok(realpathSync(it.book).startsWith(realpathSync(tmpdir()) + "/"), "a file of this test's own");
  const client = path.join(dir, "client.json"); writeFileSync(client, JSON.stringify({ client: "app", secret: "a test", issuers: [{ tenant: "HCMDEMO", issuer: "http://127.0.0.1:1/realms/none" }] }));
  const [s, d, port] = [await listen(share), await listen(data), await free()], { LENS_NOW: _n, ...env } = process.env;
  const p = spawn(process.execPath, ["server/server.mjs"], { cwd: app, stdio: ["ignore", "pipe", "pipe"], env: { ...env, HOST: "127.0.0.1", PORT: String(port), DATA_URL: `http://127.0.0.1:${d}`, SHARE: `http://127.0.0.1:${s}`, EXPORT: "http://127.0.0.1:1", BRIDGE: "http://127.0.0.1:1", DATA_LABEL: "Test data", IDENTITY_CLIENT: client, CATALOGUE: it.book, SIGN_IN: "both", DIST: dir, OPENED: path.join(dir, "opened"), PLACES_FILE: path.relative(app, path.join(dir, "places.json")), LEARNT_FILE: path.relative(app, path.join(dir, "learnt.json")) } });
  let said = ""; p.stderr.on("data", (x) => { said += x; }); t.after(() => { p.kill(); share.close(); data.close(); share.closeAllConnections(); data.closeAllConnections(); });
  await new Promise((ok, no) => { p.stdout.on("data", (x) => /Campaign reports on/.test(x) && ok()); p.on("exit", () => no(new Error(said))); });
  it.log = () => said; it.as = (who, u) => fetch(`http://127.0.0.1:${port}/${u}`, { headers: { "x-demo-role": who, "x-demo-person": who } }); it.post = async (who, u, b = {}) => (await fetch(`http://127.0.0.1:${port}/${u}`, { method: "POST", headers: { "content-type": "application/json", "x-demo-role": who, "x-demo-person": who }, body: JSON.stringify(b) })).status; it.get = async (u) => (await it.as("national", "studio/" + u)).json(); it.data = (q) => it.get("data?q=" + encodeURIComponent(JSON.stringify(q))); return it;
}
const Q = { kind: "value", measure: "tasks" };
test("no day known: the pack says so, the latest days are refused in plain words, and the rest is still answered", async (t) => {
  const it = await start(t); assert.deepEqual((await it.get("pack")).asOf, { now: null, lastDay: null, from: null }); it.asked.length = 0;
  for (const time of [{ last: "7d" }, { period: "week" }, { period: "week", offset: -1 }]) { const r = await it.data({ ...Q, time }); assert.equal(r.code, "NO_LAST_DAY"); assert.match(r.error, /last day of this data isn't known/); }
  assert.ok(!it.asked.some((x) => x.time), "a question about the latest days never leaves the app"); const r = await it.data(Q), d = await it.data({ ...Q, time: { from: "2026-08-01T00:00:00Z", to: "2026-08-08T00:00:00Z" } }); assert.ok(r.ok && d.ok, JSON.stringify([r, d]));
  assert.ok(!it.asked.some((x) => x.now?.startsWith(day)), "and today's date never goes along");
  assert.ok(it.asked.filter((x) => x.kind === "series").length <= 2, "a page full of questions doesn't look for the day each time");
  it.days = ["2026-08-30", "2026-08-31"]; for (let i = 0; i < 40 && !(await it.get("pack")).asOf.now; i++) await new Promise((ok) => setTimeout(ok, 200));
  assert.deepEqual((await it.get("pack")).asOf, { now: "2026-09-01T00:00:00.000Z", lastDay: "2026-08-31", from: "tasks" }, "known again without a restart"); assert.ok((await it.data({ ...Q, time: { last: "7d" } })).ok); assert.equal(it.asked.at(-1).now, "2026-09-01T00:00:00.000Z");
});
test("what counts back from the data's today", () => {
  assert.deepEqual(asOfFrom(null, "tasks"), { now: null, lastDay: null, from: null }); for (const [q, yes] of [[{}, false], [{ time: { from: "a", to: "b" } }, false], [{ time: { last: "1d" } }, true], [{ time: { period: "month" } }, true]]) assert.equal(countsBack(q), yes, JSON.stringify(q));
});
test("the page: dates, titles and saved parts without a last day never hold today's", async () => {
  const out = path.join(dir, "page.mjs"); await build({ stdin: { contents: 'export * from "./src/dates.ts"; export { friendly, periodDates } from "./src/lib.ts";', resolveDir: app, loader: "ts" }, bundle: true, format: "esm", platform: "node", outfile: out, jsx: "automatic", jsxImportSource: "preact", logLevel: "error" });
  const D = await import(out), m = { key: "tasks", label: "Visits", entity: "visit", overRange: "dates" }, pack = (lastDay) => ({ asOf: asOfFrom(lastDay, "tasks"), periods: [{ campaign: "SMC 2026", cycle: "Cycle 1", from: "2026-08-27", to: "2026-08-31", main: { from: "2026-08-27", to: "2026-08-30" } }], measures: new Map([["tasks", m]]), entities: new Map([["visit", { key: "visit", hasTime: true }]]), dimensions: new Map(), reports: [], campaigns: [] });
  const spec = { title: "T", campaign: "SMC 2026", filters: [], range: { last: 7 }, sections: [{ id: "a", title: "Visits", show: "kpi", query: Q }] }, none = pack(null), some = pack("2026-08-31");
  assert.equal(D.span(none, { last: 7 }), null); assert.deepEqual(D.span(some, { last: 7 }), { from: "2026-08-25", to: "2026-08-31" }); assert.deepEqual(D.saying(none, spec), { main: "The last 7 days", hint: "the last day of the data isn't known" });
  const next = D.setDates(none, spec, { last: 7 }); assert.deepEqual(next.sections[0].query.time, { last: "7d" }); assert.equal(next.sections[0].covers, undefined); assert.ok(!JSON.stringify(next).includes(day));
  assert.equal(D.periodDates({ last: "7d" }, none.asOf), null); assert.match(D.periodDates({ last: "7d" }, some.asOf), /25 Aug to 31 Aug 2026/);
  for (const f of ["Page.tsx", "Inspector.tsx", "dates.ts", "lib.ts"]) assert.doesNotMatch(readFileSync(path.join(app, "src", f), "utf8"), /"today"|new Date\(\)/, f);
});
test("the catalogue breaks while the app runs: our own people go on, partners get nothing until it is whole", async (t) => {
  const it = await start(t), whole = readFileSync(it.book, "utf8"), status = async (who, u) => (await it.as(who, u)).status, open = async () => { const c = await (await it.as("national", "studio/catalogue")).json(); return [...c.measures, ...c.entities.flatMap((e) => e.fields ?? []), ...c.reports.flatMap((r) => r.sections)].filter((x) => x.partnerSafe !== false).length; };
  const ways = ["studio/pack", "studio/data?q=" + encodeURIComponent(JSON.stringify(Q)), "lens/api/campaign", "guide/explain?q=x", "guide/q?q=" + encodeURIComponent(JSON.stringify(Q)), "r/r_abcdefgh", "setup/api/types", "setup/api/setup?type=t_partner-summary&campaign=SMC%202026", "setup/api/parts", "setup/api/campaigns", `setup/api/preview/${"a".repeat(24)}/file.pdf`], before = await open(); assert.ok(before > 50); assert.equal(await status("partner", "studio/pack"), 200);
  for (const text of [null, "", "{ half", "[]", "null", "{}"]) {
    if (text === null) unlinkSync(it.book); else writeFileSync(it.book, text); it.asked.length = 0;
    for (const u of ways) { const r = await it.as("partner", u); assert.equal(r.status, 503, `${text} ${u}`); await r.text(); } assert.ok(!it.asked.some((x) => x.who === "partner"), "nothing was asked for them"); for (const x of ["preview", "pageview", "explain", "rows", "save"]) assert.equal(await it.post("partner", "setup/api/" + x), 503, `${text} ${x}`); for (const x of ["preview", "pageview", "explain", "rows"]) { assert.equal(await it.post("national", "setup/api/" + x, { spec: { audience: "partner", sections: [] } }), 503, `${text} ${x}: no partner version either`); assert.notEqual(await it.post("national", "setup/api/" + x, { spec: { audience: "internal", sections: [] } }), 503, "their own goes on"); } assert.notEqual(await status("national", "setup/api/types"), 503, "our own people go on");
    assert.equal(await status("national", "studio/pack"), 200); assert.ok((await it.data(Q)).ok); assert.equal(await open(), 0, "every mark is closed in what the pages get");
    writeFileSync(it.book, whole); assert.equal(await status("partner", "studio/pack"), 200, "whole again"); assert.equal(await open(), before);
  }
  assert.equal(it.log().match(/SETTINGS MISSING/g).length, 6); assert.equal(it.log().match(/whole again/g).length, 6);
});
