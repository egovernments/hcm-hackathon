// The cut-outs of the PDF's pages: together they are the pages again, without a gap and without an overlap, and each part gets its own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardIn, inPiece, layOut, rowsNow } from "../src/edit/pdfRows.ts";

const sec = (id, show) => ({ id, show, title: id, query: {} }), spec = { title: "T", sections: [sec("a", "text"), sec("k1", "kpi"), sec("k2", "kpi"), sec("k3", "kpi"), sec("k4", "kpi"), sec("t", "table"), sec("gone", "bar"), sec("z", "bar")] };
const made = { id: "x", pages: 3, ratio: 0.7071, marks: { a: { page: 1, x: 0.0762, y: 0.3 }, k1: { page: 1, x: 0.1064, y: 0.5 }, k2: { page: 1, x: 0.3705, y: 0.501 }, k3: { page: 1, x: 0.653, y: 0.5 }, k4: { page: 1, x: 0.1064, y: 0.56 }, t: { page: 1, x: 0.0762, y: 0.7 }, z: { page: 3, x: 0.0762, y: 0.0603 } }, end: { page: 3, x: 0.0762, y: 0.5 } };

/** Everything on one page, as the reader meets it: strips over the whole width, tiles side by side count as one. */
const strips = (l) => { const out = [...l.rows.flatMap((r) => [...r.before, ...(r.left ? [{ ...r.left, x: 0, w: 1, row: r }] : r.ids.flatMap((id) => l.pieces[id]))]), ...l.rest]; return out; };
const whole = (m) => { const l = strips(layOut(spec, m)); let page = 1, y = 0; for (const p of l) { if (p.page !== page) { assert.ok(Math.abs(y - 1) < 0.002, `page ${page} ends at ${y}`); page++; y = 0; } assert.equal(p.page, page); assert.ok(Math.abs(p.y - y) < 0.002, `page ${page}: a gap at ${y}, next begins at ${p.y}`); y = p.y + p.h; } assert.equal(page, m.pages); assert.ok(Math.abs(y - 1) < 0.002); };

test("the cut-outs are the pages again", () => { whole(made); whole({ ...made, end: null }); whole({ ...made, ends: [0.8, 0.6, 0.9] }); });
test("key numbers side by side fill their row, and a short row keeps its width", () => {
  const l = layOut(spec, made); assert.deepEqual(l.rows.map((r) => r.ids), [["a"], ["k1", "k2", "k3"], ["k4"], ["t"], ["z"]]);
  const row = l.rows[1], sum = row.left.w + row.right.w + row.ids.reduce((n, id) => n + l.pieces[id][0].w, 0); assert.ok(Math.abs(sum - 1) < 1e-9); assert.ok(Math.abs(l.pieces.k1[0].w - l.pieces.k4[0].w) < 0.003);
});
test("a part over two pages keeps both, and the edges between two parts belong to nobody", () => {
  const l = layOut(spec, made); assert.deepEqual(l.pieces.t.filter((p) => !p.edge).map((p) => p.page), [1, 2]); assert.ok(!l.pieces.t.at(-1).edge); assert.ok(l.rows.at(-1).before.some((p) => p.edge === "top"));
  assert.equal(l.pieces.gone, undefined, "what isn't in the file has no place");
});
test("white below the last line is no part's", () => { const l = layOut(spec, { ...made, ends: [0.95, 0.4, 0.95] }), last = l.pieces.t.at(-1); assert.ok(last.y + last.h < 0.42); });
test("a change shows at once, three key numbers to a row", () => {
  const l = layOut(spec, made), next = { ...spec, sections: ["k4", "k1", "a", "k2", "z"].map((id) => spec.sections.find((s) => s.id === id)).concat(sec("new", "kpi")) }; assert.deepEqual(rowsNow(next, l), [["k4", "k1"], ["a"], ["k2"], ["z"], ["new"]]);
});
test("what the file left out stays out while the next one is made", () => { const l = layOut(spec, made), next = { ...spec, sections: [...spec.sections, sec("new", "bar")] }; assert.deepEqual(rowsNow(next, l, spec).flat(), ["a", "k1", "k2", "k3", "k4", "t", "z", "new"]); });
test("two layouts don't know of each other", () => { layOut(spec, made); const l = layOut({ ...spec, sections: spec.sections.slice(0, 2) }, made); assert.ok(l.rows[0].before.every((p) => p.page === 1)); });
test("a text is found in its own cut-out", () => { const p = layOut(spec, made).pieces.k2[0], o = inPiece({ "k2.title": [{ page: 1, x: 0.3705, y: 0.501, w: 0.1, h: 0.01, line: 0.01 }], "k1.title": [{ page: 1, x: 0.1064, y: 0.5, w: 0.1, h: 0.01, line: 0.01 }] }, p); assert.deepEqual(Object.keys(o), ["k2.title"]); assert.ok(o["k2.title"][0].x > 0 && o["k2.title"][0].x < 0.2); });
test("the frame of a key number lies round its box alone, and what follows the boxes is no part's", () => {
  const box = { k1: { x: 0.0762, y: 0.49, w: 0.2, h: 0.05 }, k2: { x: 0.29, y: 0.49, w: 0.2, h: 0.05 }, k3: { x: 0.504, y: 0.49, w: 0.2, h: 0.05 }, k4: { x: 0.0762, y: 0.55, w: 0.2, h: 0.05 } }, marks = { ...made.marks, k1: { page: 1, x: 0.0913, y: 0.5 }, k2: { page: 1, x: 0.305, y: 0.5 }, k3: { page: 1, x: 0.519, y: 0.5 }, k4: { page: 1, x: 0.0913, y: 0.56 } }, m = { ...made, marks, cards: box }, l = layOut(spec, m); whole(m);
  for (const [id, b] of Object.entries(box)) { const [p, ...more] = l.pieces[id]; assert.equal(more.length, 0); for (const d of [b.x - p.x, p.x + p.w - b.x - b.w, b.y - p.y, p.y + p.h - b.y - b.h]) assert.ok(d >= -1e-9 && d < 0.0075, `${id}: ${d}`); }
  const next = l.rows.find((r) => r.ids[0] === "t"); assert.ok(next.before.some((p) => !p.edge && p.y < 0.61 && p.y + p.h > 0.69), "the contents stand between the rows");
});
test("a box is found by its ground, and plain white has none", () => {
  const ink = (x, y) => x >= 76 && x < 276 && y >= 490 && y < 580; const b = cardIn(ink, 1000, 1000, { page: 1, x: 0.0913, y: 0.5 }); for (const [k, v] of Object.entries({ x: 0.076, y: 0.49, w: 0.2, h: 0.09 })) assert.ok(Math.abs(b[k] - v) < 0.002, `${k}: ${b[k]}`); assert.equal(cardIn(() => false, 1000, 1000, { page: 1, x: 0.0913, y: 0.5 }), null);
});
test("a key number with a heading and a table of its own has the whole width", () => {
  const m = { ...made, marks: { ...made.marks }, cards: {} }, l = layOut(spec, m); for (const s of spec.sections.filter((x) => x.show === "kpi" && Object.keys(m.marks).filter((i) => m.marks[i].page === m.marks[x.id]?.page && Math.abs(m.marks[i].y - m.marks[x.id].y) < 0.008).length === 1)) assert.equal(l.pieces[s.id][0].w, 1);
});
/** The places of a report made from the Superset dashboard "Campaign results": two titles were found in one box, one line apart. Opening it stopped the whole page. */
const fromSuperset = { sections: [sec("over", "text"), sec("a", "kpi"), sec("b", "kpi"), sec("c", "kpi"), sec("d", "kpi"), sec("how", "text")] };
const oneBox = { id: "x", pages: 1, ratio: 0.7071, end: null, marks: { over: { page: 1, x: 0.0762, y: 0.3537 }, a: { page: 1, x: 0.0913, y: 0.3922 }, b: { page: 1, x: 0.3066, y: 0.3922 }, c: { page: 1, x: 0.3066, y: 0.4041 }, d: { page: 1, x: 0.7371, y: 0.3922 }, how: { page: 1, x: 0.0762, y: 0.494 } }, cards: { a: { x: 0.0762, y: 0.382, w: 0.2, h: 0.09 }, b: { x: 0.2914, y: 0.382, w: 0.2, h: 0.09 }, c: { x: 0.2914, y: 0.382, w: 0.2, h: 0.09 }, d: { x: 0.722, y: 0.382, w: 0.2, h: 0.09 } } };
test("titles at different heights in boxes side by side are one row, and every part keeps a place", () => {
  const l = layOut(fromSuperset, oneBox); assert.deepEqual(l.rows.map((r) => [...r.ids].sort()), [["over"], ["a", "b", "c", "d"], ["how"]]);
  for (const s of fromSuperset.sections) { const [p] = l.pieces[s.id]; assert.ok(p.w > 0.05 && p.h > 0.02, `${s.id}: ${p.w} x ${p.h}`); }
});
test("whatever the places say, the pages are drawn", () => { // two parts at one spot, a box above the row before it, a part below the end
  const odd = [{ ...oneBox, cards: {} }, { ...oneBox, cards: { ...oneBox.cards, d: { x: 0.722, y: 0.2, w: 0.2, h: 0.09 } } }, { ...oneBox, end: { page: 1, x: 0.0762, y: 0.1 } }, { ...oneBox, marks: Object.fromEntries(Object.keys(oneBox.marks).map((k) => [k, oneBox.marks.over])) }];
  for (const [i, m] of odd.entries()) { const l = layOut(fromSuperset, m); for (const s of fromSuperset.sections) assert.ok(l.pieces[s.id]?.[0], `case ${i}: ${s.id}`); }
});
