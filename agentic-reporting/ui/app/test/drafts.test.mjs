// Unfinished reports: as many as somebody likes, and starting or throwing away one never touches another. On a folder of its own.
import assert from "node:assert/strict"; import test from "node:test"; import { Readable } from "node:stream"; import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { createHash } from "node:crypto";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "drafts-"))); assert.ok(dir.startsWith(realpathSync(tmpdir()))); process.env.MINE = dir;
const { changed, moved } = await import("../server/drafts.mjs"), { draftOf, mine } = await import("../server/mine.mjs");
const spec = (title, n, at = title) => ({ title, sections: Array.from({ length: n }, (_, i) => ({ id: `${at}${i}` })) });
const call = async (sub, method, key, body, more = {}) => { let status, out = ""; const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, person: { tenant: "T", sub }, headers: { "content-type": "application/json", "x-mine-for": `T:${sub}`, ...more } }); await mine(req, { writeHead: (s) => { status = s; }, end: (x) => { out = x; } }, key); return { status, ...JSON.parse(out) }; };
const fileOf = (sub) => join(dir, createHash("sha256").update(`T:${sub}`).digest("hex") + ".json"), titles = async (sub) => Object.values((await call(sub, "GET", "")).values.drafts ?? {}).map((d) => `${d.spec.title} ${d.spec.sections.length}`).sort();
test("a new report leaves the unfinished one from before as it was", async () => {
  writeFileSync(fileOf("a"), JSON.stringify({ draft: spec("A", 6), turns: [1] })); assert.deepEqual(await titles("a"), ["A 6"], "the one from before is in the list");
  assert.equal((await call("a", "PUT", "drafts/new-one", { value: { spec: spec("Untitled report", 1) } })).rev, 1); assert.deepEqual(await titles("a"), ["A 6", "Untitled report 1"]);
  const f = JSON.parse(readFileSync(fileOf("a"), "utf8")); assert.equal(f.draft.sections.length, 6, "the version before this one still finds it"); assert.deepEqual(f.turns, [1]); assert.ok(!("moved" in (await call("a", "GET", "")).values));
});
test("throwing one away leaves the other, and it doesn't come back", async () => {
  const id = Object.keys((await call("a", "GET", "")).values.drafts).find((x) => x.startsWith("moved-")); assert.equal((await call("a", "PUT", `drafts/${id}`, { value: null, rev: 1 })).status, 200); assert.deepEqual(await titles("a"), ["Untitled report 1"]); assert.deepEqual(await titles("a"), ["Untitled report 1"]);
});
test("a second tab can't undo what the first one wrote", async () => {
  assert.equal((await call("b", "PUT", "drafts/report-b", { value: { spec: spec("B", 2), saved: { id: "r_1", version: 3 } } })).rev, 1); assert.equal((await call("b", "PUT", "drafts/report-b", { value: { spec: spec("B", 3) }, rev: 1 })).rev, 2);
  const late = await call("b", "PUT", "drafts/report-b", { value: { spec: spec("B", 1) }, rev: 1 }); assert.deepEqual([late.status, late.code, late.rev], [409, "CHANGED", 2]); assert.equal((await call("b", "PUT", "drafts/report-b", { value: { spec: spec("B", 1) } })).status, 409, "nor a new one under the same id"); assert.deepEqual(await titles("b"), ["B 3"]);
});
test("both at once: each keeps its own", async () => { await Promise.all(["one", "two", "three"].map((x) => call("c", "PUT", `drafts/draft-${x}`, { value: { spec: spec(x, 1) } }))); assert.deepEqual(await titles("c"), ["one 1", "three 1", "two 1"]); });
test("a page left open from before goes on with its own report, and another report gets its own place", () => {
  let all = moved({ draft: spec("A", 2) }); const n = () => Object.values(all.drafts).map((d) => d.spec.title + d.spec.sections.length).sort(); assert.equal(moved(all), all);
  all = moved({ ...all, draft: spec("A", 3) }); assert.deepEqual(n(), ["A3"]); all = moved({ ...all, draft: spec("Z", 1) }); assert.deepEqual(n(), ["A3", "Z1"]); all = moved({ ...all, draft: null }); assert.deepEqual(n(), ["A3", "Z1"], "taking the old one away takes nothing here");
});
test("only this person, only a report, only a proper id", async () => {
  assert.equal(await draftOf({ tenant: "T", sub: "c" }, "report-b"), null); assert.equal((await draftOf({ tenant: "T", sub: "b" }, "report-b")).spec.title, "B");
  assert.equal((await call("c", "PUT", "drafts/draft-x", { value: { spec: spec("x", 1) } }, { "x-mine-for": "T:b" })).code, "OTHER_PERSON"); assert.equal((await call("c", "PUT", "drafts/draft-x", { value: { spec: {} } })).status, 400);
  for (const id of ["__proto__", "constructor", "a/b", "..", "x"]) assert.notEqual((await call("c", "PUT", `drafts/${id}`, { value: { spec: spec("x", 1) } })).status, 200, id);
  assert.throws(() => changed({}, "../../x", { value: null }), /no such draft/); assert.ok(readdirSync(dir).every((f) => /^[0-9a-f]{64}\.json$/.test(f)));
});
test("beside the app from before: its unfinished report is there too, and its folder is never written", async () => {
  const old = realpathSync(mkdtempSync(join(tmpdir(), "before-"))), own = realpathSync(mkdtempSync(join(tmpdir(), "own-"))), f = createHash("sha256").update("T:z").digest("hex") + ".json", was = JSON.stringify({ draft: spec("Old", 4), saved: [{ id: "local-1" }] }); writeFileSync(join(old, f), was);
  const { execFileSync } = await import("node:child_process"), code = `import { Readable } from "node:stream"; const { mine } = await import(${JSON.stringify(new URL("../server/mine.mjs", import.meta.url).href)});
    const call = async (method, key, body) => { let out; await mine(Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method, person: { tenant: "T", sub: "z" }, headers: { "content-type": "application/json", "x-mine-for": "T:z" } }), { writeHead() {}, end: (x) => { out = JSON.parse(x); } }, key); return out; };
    const [id] = Object.keys((await call("GET", "")).values.drafts); await call("PUT", "drafts/draft-n", { value: { spec: { title: "New", sections: [{ id: "n" }] } } }); await call("PUT", "drafts/" + id, { value: null, rev: 1 }); const v = (await call("GET", "")).values; console.log(JSON.stringify([Object.values(v.drafts).map((d) => d.spec.title), v.saved.length])); process.exit(0);`;
  assert.equal(execFileSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, MINE: own, MINE_OLD: old }, encoding: "utf8" }).trim(), '[["New"],1]'); assert.equal(readFileSync(join(old, f), "utf8"), was);
});
