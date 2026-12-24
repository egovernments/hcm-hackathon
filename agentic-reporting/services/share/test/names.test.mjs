import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./people-list.mjs";
import { accounts, learnName, makeNames, withoutNames } from "../names.mjs";

const places = ["Zemebodor/Belepim/Belozu", "Triavizu"];
test("a known name is replaced, however it is written; the rest of the text stays", () => {
  const n = makeNames(["Musa", "Adaeze Okoro-Bello", "Zoë"]);
  for (const [from, to] of [["Musa has the key", "[name] has the key"], ["ask MUSA, or musa's brother", "ask [name], or [name]'s brother"], ["Adaeze  Okoro Bello wrote", "[name] wrote"], ["Okoro-Bello wrote to Adaeze", "[name] wrote to [name]"], ["Zoe\u0308 wrote", "[name] wrote"],
    ["Musal and Amusa stay", "Musal and Amusa stay"], ["SPAQ is finished in Belozu", "SPAQ is finished in Belozu"]]) assert.equal(n.without(from, { places }), to);
});
test("places stay, because a request needs them, also where a person is called the same", () => {
  const n = makeNames(["Belozu", "Triavizu Kane"]);
  assert.equal(n.without("Belozu and Triavizu need medicine, says Kane", { places }), "Belozu and Triavizu need medicine, says [name]");
  assert.equal(n.without("Belozu called"), "[name] called");
});
test("an everyday word that is also a name goes only as part of the full name", () => {
  const n = makeNames(["May Achebe", "No Area"]);
  assert.equal(n.without("May Achebe comes in May, no area has two roles"), "[name] comes in May, no area has two roles");
  assert.equal(n.without("no area is left"), "no area is left"); assert.equal(n.without("Achebe comes in May"), "[name] comes in May");
});
test("a name in no list stays in the text: the limit we say openly", () => { assert.equal(makeNames(["Musa"]).without("Ibrahim has the key"), "Ibrahim has the key"); });
test("odd names break nothing", () => {
  const n = makeNames([null, undefined, "", "  ", "(.*)+", "a\\", "[name]", "\u0001", 7, "x".repeat(5000)]); assert.equal(n.without("SPAQ is finished here"), "SPAQ is finished here");
});
test("the accounts of every organisation are read, but not those that only test the sign-in; a missing folder, a broken file or an empty list is no list", (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "names-"))); assert.ok(dir.startsWith(realpathSync(tmpdir()))); t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "A.json"), JSON.stringify({ people: [{ name: "Aminata" }, { name: "Unknown Role", broken: "no such role" }] })); writeFileSync(join(dir, "B.json"), JSON.stringify({ people: [{ name: "Omar" }] })); writeFileSync(join(dir, "C.txt"), "no account file");
  assert.deepEqual(accounts(dir), ["Aminata", "Omar"]); assert.throws(() => accounts(join(dir, "missing"))); assert.throws(() => accounts(realpathSync(mkdtempSync(join(dir, "empty-")))));
  writeFileSync(join(dir, "D.json"), "{\"people\": [{"); assert.throws(() => accounts(dir), "half a list is none"); writeFileSync(join(dir, "D.json"), "{}"); assert.throws(() => accounts(dir), "a file without people is no list either");
});
test("whoever signs in is known from then on", () => {
  assert.equal(withoutNames("Qwentin has the key"), "Qwentin has the key"); learnName("Qwentin Zubiri"); assert.equal(withoutNames("Qwentin has the key"), "[name] has the key");
});
test("whoever has left is forgotten an hour after the last request; an account of the list stays", () => {
  let now = 0; const n = makeNames(["Aminata"], { clock: () => now }); n.learn("Qwentin Zubiri", 3_600_000); assert.equal(n.count(), 2);
  now = 3_000_000; n.learn("Qwentin Zubiri", 3_600_000); now = 6_000_000; assert.equal(n.without("Qwentin and Aminata"), "[name] and [name]");
  now = 6_600_000; assert.equal(n.without("Qwentin and Aminata"), "Qwentin and [name]"); assert.equal(n.count(), 1);
});
test("many names and a long text take no time worth mentioning", () => {
  const n = makeNames(Array.from({ length: 2000 }, (_, i) => `Nam${i.toString(36)}xq Fam${i.toString(36)}zz`)); n.without("warm");
  const at = performance.now(); n.without("one ".repeat(300)); assert.ok(performance.now() - at < 1000);
});
