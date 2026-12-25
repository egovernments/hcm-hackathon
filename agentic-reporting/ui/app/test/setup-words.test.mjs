// Where the texts stand on the pages, and what may be saved. No service needed: node --test test/words.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { seesLess } from "../../../services/share/said.mjs";
import { cantSave, placesOf } from "../server/setup/words.mjs";

const word = (t, x, y, w = t.length * 5, h = 10) => `<word xMin="${x}" yMin="${y}" xMax="${x + w}" yMax="${y + h}">${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</word>`;
/** One line of words from x, on a page of 500 by 1000. */
const line = (t, x, y) => { let at = x; return t.split(" ").map((s) => { const o = word(s, at, y); at += s.length * 5 + 5; return o; }).join(""); };
const page = (...l) => `<page width="500" height="1000">${l.join("")}</page>`;
const spec = { title: "Daily report", subtitle: "", sections: [{ id: "a", title: "Visits & days", show: "bar", note: "Ask <them> twice" }, { id: "b", title: "Visits", show: "text", text: "First **words** here.\n\n- Then more of them" }] };

test("a heading is found at its mark, not in the contents or in a longer heading", () => {
  const at = placesOf(page(line("Daily report", 50, 40), line("Visits & days 2", 50, 200), line("Visits 2", 50, 220)) + page(line("1. Visits & days", 50, 100), line("Ask <them> twice", 50, 120), line("2. Visits", 50, 500), line("First words here.", 50, 520), line("• Then more of them", 50, 540)), spec, { a: { page: 2, x: 0.1, y: 0.1 }, b: { page: 2, x: 0.1, y: 0.5 } });
  assert.deepEqual(at.title, [{ page: 1, x: 0.1, y: 0.04, w: 0.12, h: 0.01, line: 0.01 }]); assert.equal(at["a.title"][0].page, 2); assert.equal(at["a.title"][0].y, 0.1); assert.ok(at["a.title"][0].x > 0.1, "without its number"); assert.equal(at["b.title"][0].y, 0.5);
  assert.equal(at["a.note"][0].y, 0.12); assert.equal(at["b.text"][0].y, 0.52); assert.equal(at["b.text"][0].h, 0.03, "both lines"); assert.equal(at.subtitle, undefined);
});
test("the same note twice: each stands under its own heading", () => {
  const s = { title: "R", sections: [{ id: "a", title: "One part", note: "Read this" }, { id: "b", title: "Two parts", note: "Read this" }] }, at = placesOf(page(line("One part", 50, 100), line("Read this", 50, 120), line("Two parts", 50, 300), line("Read this", 50, 320)), s, { a: { page: 1, x: 0.1, y: 0.1 }, b: { page: 1, x: 0.1, y: 0.3 } });
  assert.equal(at["a.note"][0].y, 0.12); assert.equal(at["b.note"][0].y, 0.32);
});
test("a paragraph over two pages has two places; a shortened text has none", () => {
  const s = { title: "R", sections: [{ id: "a", title: "Words", show: "text", text: "These are the first words and these are the last" }, { id: "b", title: "A heading that is cut" }] }, at = placesOf(page(line("Words", 50, 900), line("These are the first words", 50, 920)) + page(line("and these are the last", 50, 50), line("A heading that…", 50, 300)), s, { a: { page: 1, x: 0.1, y: 0.9 }, b: { page: 2, x: 0.1, y: 0.3 } });
  assert.deepEqual(at["a.text"].map((x) => x.page), [1, 2]); assert.equal(at["b.title"], undefined);
});
test("only a changed text is checked, and the refusal names the part", () => {
  const long = { ...spec, sections: [{ ...spec.sections[0], note: `see www.example.org ${"x".repeat(1200)}` }, spec.sections[1]] }; assert.equal(cantSave(long, long), null, "what was there before stays fine"); assert.equal(cantSave(spec, spec), null);
  assert.match(cantSave({ ...long, sections: [{ ...long.sections[0], note: "see www.example.org" }, long.sections[1]] }, long), /“Visits & days”.*address/); assert.match(cantSave({ ...spec, title: "x".repeat(161) }, spec), /160/); assert.match(cantSave({ ...spec, sections: [{ ...spec.sections[0], note: { a: 1 } }] }, spec), /must be text/);
  assert.equal(cantSave({ ...spec, subtitle: "How was it on these dates?" }, { ...spec, subtitle: "How was it on this day?" }), null);
});
test("a part made for partners takes no typed number", () => {
  const open = { ...spec, sections: [{ ...spec.sections[0], internalOnly: false }] }, now = (note) => ({ ...open, sections: [{ ...open.sections[0], note }] }); assert.match(cantSave(now("About 81 children"), open), /Partners read this part/); assert.equal(cantSave(now("Seen in cycle 3"), open), null); const own = { ...spec, audience: "partner", internalOnly: false }; assert.match(cantSave({ ...own, subtitle: "81 left" }, own), /Partners read this report/); assert.equal(cantSave({ ...own, sections: [{ ...spec.sections[0], note: "81 left" }, spec.sections[1]] }, own), null, "partners never get the words of a part without the mark");
});
test("who may see less than the writer: their area doesn't hold the writer's whole area", () => {
  const s = "Zemebodor", d = `${s}|Belepim`, w = `${d}|Triavizu`;
  for (const [mine, theirs, asks] of [[d, d, 0], [d, s, 0], [d, "*", 0], ["*", "*", 0], [s, d, 1], [d, w, 1], ["*", s, 1], ["*", d, 1], [d, `${s}|Kelodor`, 1], [d, "Kelerizu", 1], [`${s}|Belepimo`, d, 1], [d, undefined, 1], [undefined, d, 1], [undefined, undefined, 1], [d, "", 1]]) assert.equal(seesLess(mine, theirs), !!asks, `${mine} to ${theirs}`);
});
test("a figure the file names itself has no title to type, and its name is said", async () => {
  const { named } = await import("../server/setup/preview.mjs"), k = { title: "T", subtitle: "", sections: [{ id: "k", show: "kpi", title: "Treated" }, { id: "o", show: "kpi", title: "Refused" }] }, name = "Treated, facilities with a target", at = { k: { page: 1, x: 0.1, y: 0.5 }, o: { page: 1, x: 0.6, y: 0.5 } }, other = (s) => (s.id === "k" ? [name] : []);
  const beside = named(page(line(name, 50, 500), line("Refused", 300, 500)), k, at, other); assert.deepEqual(beside.fixed, { k: name }); assert.deepEqual([!!beside.texts["k.title"], !!beside.texts["o.title"]], [false, true]);
  const alone = named(page(line("Treated", 50, 500), line("Refused", 300, 500)), k, at, other); assert.deepEqual(alone.fixed, {}); assert.ok(alone.texts["k.title"], "alone it keeps the person's title");
});
test("a figure the file names itself is found at its key number, not at a table's column of that name", async () => {
  const { marks } = await import("../server/setup/explain.mjs"), first = "Treated, facilities with a target", at = (t, x, y) => `<block xMin="${x}" yMin="${y}" xMax="400" yMax="${y + 10}"><line xMin="${x}" yMin="${y}" xMax="400" yMax="${y + 10}">${line(t, x, y)}</line></block>`;
  const html = page(at("Treated", 200, 300), at(first, 200, 320), at("15,191", 260, 340), at(first, 50, 500), at("75,195", 50, 540)), k = marks(html, [{ id: "k", show: "kpi", title: "Treated", first }]).k; assert.deepEqual([k.x, k.y], [0.1, 0.5]);
});
test("the second line of a title is no heading of its own", async () => { // "Target" was found in "Treated, facilities with a / target", the box beside it
  const { marks } = await import("../server/setup/explain.mjs"), block = (x, y, ...ls) => `<block xMin="${x}" yMin="${y}" xMax="400" yMax="${y + 10 * ls.length}">${ls.map((t, i) => `<line xMin="${x}" yMin="${y + 10 * i}" xMax="400" yMax="${y + 10 * i + 10}">${line(t, x, y + 10 * i)}</line>`).join("")}</block>`;
  const html = page(block(50, 392, "Target achievement"), block(150, 392, "Treated, facilities with a", "target", "Only where campaign is", "SMC 2026"), block(150, 440, "126,982"), block(260, 392, "Target"), block(260, 440, "149,040"), block(370, 392, "Treated where there is no", "target"), block(370, 440, "1,577"));
  const kpi = (id, title) => ({ id, show: "kpi", title }), at = marks(html, [kpi("a", "Target achievement"), kpi("b", "Treated, facilities with a target"), kpi("c", "Target"), kpi("d", "Treated where there is no target")]);
  assert.deepEqual(["a", "b", "c", "d"].map((k) => [at[k]?.x, at[k]?.y]), [[0.1, 0.392], [0.3, 0.392], [0.52, 0.392], [0.74, 0.392]]);
});
