// The editing page shows something early: the first page by itself, and no Home on the way to a report.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { atOnce, batches, picturesOf } from "../server/setup/pictures.mjs";
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), later = () => { let ok, no; const p = new Promise((a, b) => { ok = a; no = b; }); return { p, ok, no }; };
test("the first page alone, then the rest, every page once", () => {
  assert.deepEqual(batches(1), [[1, 1]]); assert.deepEqual(batches(2), [[1, 1], [2, 2]]); assert.deepEqual(batches(7), [[1, 1], [2, 4], [5, 7]]);
  for (let n = 1; n < 40; n++) assert.deepEqual(batches(n).flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)), Array.from({ length: n }, (_, i) => i + 1));
});
test("page 1 is there while the others are still being made, and nothing is made twice", async () => {
  const runs = [], hold = later(), run = (_, a) => { const from = a[a.indexOf("-f") + 1]; runs.push(from); return from === "1" ? Promise.resolve() : hold.p; }, p = picturesOf({ file: "r.pdf", dir: "/d" }, run);
  await p.first(); const rest = p.rest(12); assert.equal(await p.page(1, 12), "/d/p-01.jpg"); let seen = false; const nine = p.page(9, 12).then((x) => { seen = true; return x; }); await new Promise((r) => setTimeout(r, 10)); assert.equal(seen, false);
  hold.ok(); await rest; assert.equal(await nine, "/d/p-09.jpg"); assert.deepEqual(runs, ["1", "2", "8"]);
});
test("a failed picture is tried again when somebody asks", async () => { let n = 0; const p = picturesOf({ file: "r.pdf", dir: "/d" }, () => (n++ ? Promise.resolve() : Promise.reject(new Error("no")))); await assert.rejects(p.first()); assert.equal(await p.page(1, 3), "/d/p-1.jpg"); assert.equal(n, 2); });
test("never more at once than allowed, and everybody gets a turn", async () => {
  const turn = atOnce(3); let now = 0, most = 0, done = 0; await Promise.all(Array.from({ length: 20 }, (_, i) => turn(async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 2)); now--; done++; if (i % 4 === 0) throw new Error("one fails"); }).catch(() => {}))); assert.equal(most, 3); assert.equal(done, 20);
});
test("the page shows what is there before all pages are loaded", () => { const t = src("src/setup/preview.tsx"), i = t.indexOf("if (words && !desk && !c.signal.aborted) setMade(m);"); assert.ok(i > 0 && i < t.indexOf("await load(m, c.signal)")); });
test("a link to a report draws no Home first, and fetches the editing page's script at once", () => { const t = src("src/main.tsx"); assert.match(t, /if \(linked\(\)\) return "edit";/); assert.match(t, /void import\("\.\/setup\/setup"\)/); });
