// node --test not-for-partners.test.mjs
// Runs the real build.mjs in a copy, against a small stand-in for the data service with the keys of the made-up campaign.
// Messages give numbers only, never which keys they are about.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const here = import.meta.dirname, read = (f) => JSON.parse(readFileSync(f, "utf8"));
const known = read(join(here, "catalogue.json")), decided = read(join(here, "../packs/campaign/visibility.json"));
const measures = known.measures.filter((m) => m.key in decided.measures).map(({ key, entity }) => ({ key, entity }));
const catalogue = { entities: known.entities.filter((e) => e.availability === "now").map(({ key }) => ({ key, hasTime: true })), dimensions: Object.keys(decided.dimensions).map((key) => ({ key, type: "text" })), measures };

const rows = (q) => (q.dimension === "campaign" ? [{ group: "SMC 2026", series: "SMC", value: 9 }, { group: "ITN 2026", series: "ITN", value: 9 }] : q.kind === "series" ? [{ time: "2026-07-01", value: 9 }] : [{ group: "Cycle 1", value: 9 }]);
const server = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"), json = (x) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(x));
  if (u.pathname.endsWith("/explain")) return json({ ok: true });
  if (u.pathname.endsWith("/export")) return res.end(JSON.parse(u.searchParams.get("q")).dimension === "campaign_type" ? "type,campaign,n\nSMC,SMC 2026,9\nITN,ITN 2026,9" : "name,n\nx,9");
  if (!u.pathname.endsWith("/query")) return json({ boards: [{ id: "one" }], catalogue });
  let body = ""; for await (const b of req) body += b;
  json({ results: { q: { ok: true, data: { rows: rows(JSON.parse(body).queries.q) } } } });
});
const dir = mkdtempSync(join(tmpdir(), "not-for-partners-"));
after(() => { server.close(); server.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); });

/** Builds the catalogue in a folder of its own. file: the text of the decisions, or null for no file at all. */
async function build(name, file) {
  const copy = join(dir, name, "catalogue"), packs = join(dir, name, "packs/campaign"); mkdirSync(copy, { recursive: true }); mkdirSync(packs, { recursive: true });
  for (const f of ["build.mjs", "lib.mjs", "settings.mjs", "ranges.mjs", "anomalies.mjs", "source"]) cpSync(join(here, f), join(copy, f), { recursive: true });
  cpSync(join(here, "../lenspack.yaml"), join(dir, name, "lenspack.yaml")); // the date of the data
  if (file !== null) writeFileSync(join(packs, "visibility.json"), file);
  const child = spawn(process.execPath, ["build.mjs"], { cwd: copy, env: { ...process.env, LENS_URL: `http://127.0.0.1:${server.address().port}/api/campaign`, LENS_CAMPAIGN: "" } });
  let said = ""; for (const s of [child.stdout, child.stderr]) s.on("data", (x) => { said += x; });
  const code = await new Promise((r) => child.on("close", r)), out = join(copy, "catalogue.json"); return { code, said, cat: existsSync(out) ? read(out) : null };
}
const fieldsOf = (cat) => cat.entities.flatMap((e) => e.fields.map((f) => ({ ...f, at: `${e.key}/${f.key}` }))), connected = (x) => x.availability === "now";
const keysOf = (q) => [q.measure, ...(q.measures ?? []), q.dimension, q.by, q.color, q.size, q.label, ...(q.columns ?? []), ...(q.filters ?? []).map((f) => f.dimension)].filter(Boolean);
/** How many entries break a rule. A number is all a failure may say. */
const none = (all, wrong, what) => { assert.ok(all.length, `${what}: nothing to look at`); assert.equal(all.filter(wrong).length, 0, what); };

// One measure and one split that are open today lose their decision, and one name that isn't connected yet gets one.
const M = known.reports.flatMap((r) => r.sections).find((s) => s.partnerSafe && s.query?.kind === "value" && decided.measures[s.query.measure] === true).query.measure, D = known.entities.flatMap((e) => e.fields).find((f) => connected(f) && f.partnerSafe).key;
const LATER = known.entities.flatMap((e) => e.fields).find((f) => !connected(f) && !f.sensitive && f.type === "number").key;
let today, less; before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const d = structuredClone(decided); delete d.measures[M]; delete d.dimensions[D]; d.dimensions[LATER] = true;
  [today, less] = await Promise.all([build("today", JSON.stringify(decided)), build("less", JSON.stringify(d))]);
  for (const b of [today, less]) assert.equal(b.code, 0, "the build failed");
});

test("everything decided is marked as decided: what is closed stays closed, what is allowed stays", () => {
  const m = today.cat.measures.filter((x) => x.key in decided.measures), f = fieldsOf(today.cat).filter((x) => x.key in decided.dimensions);
  for (const [all, answers, what] of [[m, decided.measures, "measures"], [f, decided.dimensions, "splits"]]) {
    none(all.filter((x) => answers[x.key] === false), (x) => x.partnerSafe !== false, `${what} open against the decision`); none(all.filter((x) => answers[x.key] === true), (x) => x.partnerSafe !== true, `${what} closed against the decision`);
  }
});
test("a measure or split without a decision stays closed, connected or not", () => {
  const at = (cat, k) => [...cat.measures, ...fieldsOf(cat)].filter((x) => x.key === k);
  for (const k of [M, D]) { none(at(today.cat, k), (x) => x.partnerSafe !== true, "it was open before"); none(at(less.cat, k), (x) => x.partnerSafe !== false, "open without a decision"); }
  none(today.cat.measures.filter((x) => !(x.key in decided.measures)), (x) => x.partnerSafe !== false, "measures open without a decision"); none(fieldsOf(today.cat).filter((x) => !(x.key in decided.dimensions)), (x) => x.partnerSafe !== false, "names open without a decision");
  none(at(less.cat, LATER), (x) => x.partnerSafe !== true, "a name that got its decision is still closed"); assert.ok(less.said.includes("closed for partners: "), "the build says so");
  const others = (cat) => [...cat.measures.map((x) => [x.key, x.partnerSafe]), ...fieldsOf(cat).map((x) => [x.at, x.partnerSafe, x.key])].filter(([k, , f]) => ![M, D, LATER].includes(f ?? k)); assert.ok(JSON.stringify(others(today.cat)) === JSON.stringify(others(less.cat)), "it changed other marks too");
});
test("a report's part is open only if everything in its question is", () => {
  for (const { cat } of [today, less]) {
    const open = new Map([...fieldsOf(cat), ...cat.measures].map((x) => [x.key, x.partnerSafe])), parts = cat.reports.flatMap((r) => r.sections).filter((s) => s.query?.kind);
    none(parts.filter((s) => s.partnerSafe), (s) => !keysOf(s.query).every((k) => open.get(k) === true), "parts open with something closed in them"); none(parts.filter((s) => keysOf(s.query).every((k) => open.get(k) === true)), (s) => !s.partnerSafe, "parts closed without need");
  }
  none(less.cat.reports.flatMap((r) => r.sections).filter((s) => s.query?.kind && keysOf(s.query).some((k) => k === M || k === D)), (s) => s.partnerSafe, "parts still open");
});
test("without decisions nothing is built", async () => {
  const some = { measures: decided.measures, dimensions: decided.dimensions };
  for (const file of [null, "{}", JSON.stringify({ ...some, measures: {} }), JSON.stringify({ ...some, dimensions: {} }), "not a file of decisions"]) { const b = await build(`none-${Math.random()}`, file); assert.notEqual(b.code, 0); assert.equal(b.cat, null, "a catalogue was written"); }
});
test("our own list opens nothing, and doesn't drift further from the decisions", () => {
  const said = [...today.said.matchAll(/^  \S+: pack (true|false), ours (true|false)$/gm)].map((m) => m[1]);
  assert.ok(said.filter((x) => x === "false").length <= 32, "more is closed by decision only: add it to source/not-for-partners.mjs"); assert.ok(said.filter((x) => x === "true").length <= 2, "the list closes more that is open by decision");
});
test("the catalogue in use has the same marks", () => {
  none(known.measures.filter(connected), (x) => x.partnerSafe !== (decided.measures[x.key] === true), "measures"); none(fieldsOf(known).filter(connected), (x) => x.partnerSafe !== (decided.dimensions[x.key] === true), "splits");
});
