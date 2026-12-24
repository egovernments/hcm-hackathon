// Without the files that decide dates the app doesn't start, and says in one line which one is missing.
import assert from "node:assert/strict"; import test from "node:test"; import { spawnSync } from "node:child_process"; import { mkdtempSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { firstBook, fixedNow } from "../server/settings.mjs"; import { isCatalogue, lastWhole, shut } from "../../../app/catalogue/settings.mjs";
const dir = mkdtempSync(join(tmpdir(), "settings-")), file = join(dir, "lenspack.yaml"), no = (why) => { throw new Error(why); }, line = '  - { pack: ./p.yaml, now: "2026-09-01T00:00:00Z", tenant: x }\n';
test("the date comes from LENS_NOW, then from the file, and never from the clock", () => {
  assert.equal(fixedNow(file, "2026-09-02T00:00:00Z", no), "2026-09-02T00:00:00Z"); assert.throws(() => fixedNow(file, "tomorrow", no), /LENS_NOW/);
  assert.throws(() => fixedNow(file, undefined, no), /lenspack\.yaml is missing/);
  for (const t of ["", "packs: []", "# now: \"2026-09-01T00:00:00Z\"", line.replace(/now[^,]*, /, "")]) { writeFileSync(file, t); assert.throws(() => fixedNow(file, undefined, no), /has no "now"/, t); }
  writeFileSync(file, line); assert.equal(fixedNow(file, undefined, no), "2026-09-01T00:00:00Z");
  assert.equal(fixedNow(new URL("../../../app/lenspack.yaml", import.meta.url), undefined, no), "2026-09-01T00:00:00Z", "the real file");
});
test("a missing catalogue stops the app too", () => { const c = join(dir, "catalogue.json"); assert.throws(() => firstBook(c, no), /catalogue\.json is missing/); for (const t of ["{}", "[]", "null", '{"periods":[]}']) { writeFileSync(c, t); assert.throws(() => firstBook(c, no), /catalogue\.json/, t); } writeFileSync(c, '{"measures":[],"entities":[],"reports":[]}'); assert.deepEqual(firstBook(c, no).reports, []); });
test("it ends with one plain line, and the pages and the model go through it", () => {
  const { LENS_NOW: _given, ...env } = process.env, r = spawnSync(process.execPath, ["-e", `import(${JSON.stringify(new URL("../server/settings.mjs", import.meta.url).href)}).then((m) => { m.fixedNow("/nowhere/lenspack.yaml"); console.log("went on"); })`], { env, encoding: "utf8" });
  assert.equal(r.status, 1); assert.equal(r.stdout, ""); assert.match(r.stderr, /^The app does not start: \/nowhere\/lenspack\.yaml is missing[^\n]*\n$/);
  const of = (f) => readFileSync(new URL(`../server/${f}`, import.meta.url), "utf8"); assert.match(of("guide-model.ts"), /NOW: string = fixedNow\(/); assert.doesNotMatch(of("guide-model.ts"), /\?\? new Date\(\)/); for (const f of ["read.mjs", "guide-model.ts", "server.mjs"]) { assert.match(of(f), /import \{[^}]*\bcatalogue\b[^}]*\} from "\.\/settings\.mjs"/, f); assert.doesNotMatch(of(f), /JSON\.parse\([^\n]*catalogue\.json/, f); } assert.doesNotMatch(of("server.mjs"), /now: new Date\(\)/);
});
test("a file that goes missing or breaks while the app runs: the last whole one stays, said once, and it comes back by itself", () => {
  const c = join(dir, "book.json"), said = [], put = (t, s) => { writeFileSync(c, t); utimesSync(c, s, s); }; put('{"v":1}', 1000); const read = lastWhole(c, { log: (x) => said.push(x) }); assert.equal(read().v, 1);
  for (const t of ["", "{ half", "null", "[]"]) { put(t, 2000 + t.length); assert.equal(read().v, 1, t); } unlinkSync(c); assert.equal(read().v, 1); assert.equal(said.length, 1); assert.match(said[0], /SETTINGS MISSING: .*book\.json/);
  put('{"v":2}', 3000); assert.equal(read().v, 2); assert.match(said[1], /back in use/); assert.deepEqual(lastWhole(join(dir, "never.json"), { first: { a: 1 }, log: () => {} })(), { a: 1 });
});
test("without the catalogue nobody can say whose data it is, so nothing is called made-up", () => {
  const { DATA_LABEL: _l, ...env } = process.env, label = (file) => spawnSync(process.execPath, ["-e", `import(${JSON.stringify(new URL("../server/label.mjs", import.meta.url).href)}).then((m) => console.log(m.dataLabel({ pack: "campaign", url: "http://127.0.0.1:8535", catalogue: ${JSON.stringify(file)} })))`], { env, encoding: "utf8" });
  const r = label(join(dir, "no-catalogue.json")); assert.equal(r.status, 1); assert.equal(r.stdout, ""); assert.match(r.stderr, /no-catalogue\.json is missing/); const c = join(dir, "ours.json"); writeFileSync(c, '{"measures":[],"entities":[],"reports":[]}'); assert.equal(label(c).stdout, "Made-up data\n");
});
test("closed to partners means false on every measure, field and part, and nothing else changes", () => {
  const real = JSON.parse(readFileSync(new URL("../../../app/catalogue/catalogue.json", import.meta.url), "utf8")), out = shut(real), marks = (b) => [...b.measures, ...b.entities.flatMap((e) => e.fields ?? []), ...b.reports.flatMap((r) => r.sections)].map((x) => x.partnerSafe);
  assert.ok(isCatalogue(real) && isCatalogue(out)); assert.ok(marks(real).filter((x) => x === true).length > 50); assert.ok(marks(out).every((x) => x === false)); assert.equal(marks(out).length, marks(real).length); const bare = (b) => JSON.stringify(b, (k, v) => (k === "partnerSafe" ? undefined : v)); assert.equal(bare(out), bare(real));
});
