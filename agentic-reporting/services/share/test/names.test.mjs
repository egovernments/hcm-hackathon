import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./people-list.mjs";
import { healthOf } from "../health.mjs";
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

// A known person who says who is writing, or who has a thing. Everything else beside a name stays with people.
const WRITER = [
  "This is Musa, SPAQ is finished.",
  "This is Musa. SPAQ is finished here.",
  "This is Musa from Belozu, we have run out of medicine.",
  "Hello, this is Musa. The road is blocked.",
  "Hello this is Musa from Belozu. We need more SPAQ.",
  "Good morning, my name is Adaeze Okoro. The medicine is finished.",
  "Musa here, the medicine is finished in Triavizu.",
  "I am Musa from the second team. The app is slow.",
  "Musa has the key.",
  "Musa has the key to the store.",
  "Musa has the lists. The store is closed.",
  "Hello. This is Musa. SPAQ is finished, please.",
  "This is Musa from the second team, the bridge is blocked.",
  "This is Musa, SPAQ is finished in Belozu.",
  "No more nets. This is Musa from Belozu.",
];
const KEPT = [
  "This is Musa, he has collapsed.",
  "This is Musa. He has collapsed.",
  "This is Musa, he is not himself.",
  "This is Musa, since yesterday.",
  "This is Musa since yesterday.",
  "This is Musa, not good.",
  "This is Musa, again.",
  "This is Musa, no more.",
  "This is Musa, still there.",
  "This is Musa, after the medicine.",
  "This is Musa after the medicine.",
  "This is Musa, my son, he is hot.",
  "This is Musa's child.",
  "This is Musa and the small one is hot.",
  "Hello, this is Musa. She is not moving.",
  "Musa is down.",
  "Musa is gone.",
  "Musa is not here any more.",
  "Musa did not come back.",
  "Musa has it.",
  "Musa has it too.",
  "Musa has the same.",
  "Musa has spots.",
  "Musa has the medicine and is hot.",
  "Musa has the medicine.",
  "Musa took the tablets.",
  "Musa has the key but he is down.",
  "Musa has the key, he is on the floor.",
  "Musa has no more.",
  "Please look at Musa.",
  "We left Musa at the gate.",
  "Musa here, not right since noon.",
  "Musa here is not right.",
  "I am Musa and I need somebody now.",
  "It is Musa.. he is gone.",
  "It is Musa, down in Belozu.",
  "It is Musa again, three days now.",
  "Is Musa there? One is hot.",
  "I am Musa, two are not right.",
  "Musa speaking. One of them is different since the medicine.",
  // Beside a name these can tell how that person is, though they are ordinary alone.
  "Musa speaking. The team did not come today.",
  "I'm Musa, sixty children are waiting.",
  "This is Musa, the team is missing.",
  "This is Musa. The team is finished.",
  "This is Musa, the children are not here.",
  "It is Musa.",
  "Hello, this is Musa.",
  "This is Musa, no change.",
  "This is Musa, still no change.",
  "This is Musa, it is finished.",
  "This is Musa, all finished.",
  "This is Musa. No change.",
  "Musa here. It is finished.",
  "No change. This is Musa.",
  "Hello, this is Musa. Still the same.",
  "This is Musa, SPAQ is finished, no change.",
  "This is Musa. The road is blocked. No change.",
  "Musa has the key. No change.",
  "Musa has the lists, all finished.",
  "This is Musa, no change in Belozu.",
  "This is Musa, no change with the tablets.",
  "This is Musa from Belozu, it is over.",
];
test("a known name may stand where somebody says who is writing or who has something, and nowhere else", () => {
  const n = makeNames(["Musa", "Adaeze Okoro"]), at = { places: [...places, "Belozu"] }, sign = (t) => healthOf(n.without(t, at), at);
  for (const t of WRITER) { assert.equal(sign(t), "ordinary", t); assert.doesNotMatch(n.without(t, at), /Musa|Adaeze|Okoro/); assert.equal(healthOf(t, at), "doubtful", `a name in no list: ${t}`); }
  for (const t of KEPT) assert.notEqual(sign(t), "ordinary", t);
  assert.equal(sign("This is Musa, he has collapsed"), "health");
  // Short rests: after a comma, after "here", and as a sentence of their own, with a name and with "[name]" typed by hand
  for (const rest of ["no change", "still no change", "it is finished", "all finished", "missing", "empty", "two today", "not here", "no answer", "still here", "we wait", "nobody came", "in Belozu", "stuck", "open", "one more", "not ready", "since yesterday", "please come", "call me", "waiting", "again", "gone", "closed"])
    for (const who of ["Musa", "[name]"]) for (const t of [`This is ${who}, ${rest}`, `${who} here, ${rest}`, `This is ${who}. ${rest}.`, `${rest}. This is ${who}.`, `${who} has the key. ${rest}`]) assert.notEqual(sign(t), "ordinary", t);
  assert.equal(sign("No change"), "ordinary", "without a name nothing is different");
});
